import { Router } from 'express';
import type {
  PublicUser,
  SliceChatRequest,
  SliceChatResponse,
  SliceMediaAttachment,
  SliceReasoningMode,
} from '../../shared/types';
import {
  CREDIT_ACTION_COSTS,
  PRO_SLICE_FREE_DAILY_MESSAGES,
  chargeCreditsAtomic,
  getDbSnapshot,
  mutateDb,
  refundCreditsAtomic,
  resolveEffectivePlanTier,
  toPublicUser,
} from '../db';
import { generateSliceChatReply } from '../gemini';
import { optionalAuth, type AuthedRequest } from '../middleware/auth';
import { sliceChatRateLimiter } from '../middleware/rateLimit';
import {
  inspectSliceUserInput,
  stripServerEmojis,
  withUpstreamTimeout,
} from '../security/sliceGuard';
import { withUserCreditLock } from '../security/userMutex';

const FREE_SLICE_DAILY_LIMIT = 8;
const UNREGISTERED_DEMO_LIMIT = 2;
const MAX_ATTACHMENTS = 3;
const MAX_ATTACHMENT_BYTES = 18 * 1024 * 1024;
const ALLOWED_MIME_PREFIXES = ['image/', 'video/mp4', 'video/quicktime', 'video/webm', 'application/pdf'];
const DEFAULT_SLICE_TIMEOUT_MS = Number(process.env.SLICE_UPSTREAM_TIMEOUT_MS || 45_000);

// In-memory demo usage tracking for unauthenticated Landing Page queries
const demoVisitorUsage = new Map<string, { date: string; count: number }>();

function getUtcToday(): string {
  return new Date().toISOString().slice(0, 10);
}

function isAllowedAttachmentMime(mime: string): boolean {
  const clean = mime.trim().toLowerCase();
  return ALLOWED_MIME_PREFIXES.some((prefix) =>
    prefix.endsWith('/') ? clean.startsWith(prefix) : clean === prefix
  );
}

function normalizeAttachments(raw: unknown): {
  attachments: SliceMediaAttachment[];
  error?: string;
} {
  if (!Array.isArray(raw) || raw.length === 0) {
    return { attachments: [] };
  }
  const normalized: SliceMediaAttachment[] = [];
  for (const item of raw.slice(0, MAX_ATTACHMENTS)) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Partial<SliceMediaAttachment>;
    const mimeType = String(obj.mimeType || '').trim().toLowerCase();
    const dataBase64 = String(obj.dataBase64 || '').trim();
    const name =
      stripServerEmojis(String(obj.name || 'attachment').trim()).slice(0, 140) ||
      'attachment';
    if (!mimeType || !dataBase64) continue;
    if (!isAllowedAttachmentMime(mimeType)) {
      return {
        attachments: [],
        error: `Unsupported file type "${mimeType}". Attach an image, PDF, MP4, MOV, or WebM file.`,
      };
    }
    const approxBytes =
      typeof obj.sizeBytes === 'number' && Number.isFinite(obj.sizeBytes)
        ? obj.sizeBytes
        : Math.ceil((dataBase64.length * 3) / 4);
    if (approxBytes > MAX_ATTACHMENT_BYTES) {
      return {
        attachments: [],
        error: `Attachment "${name}" exceeds the 18 MB limit. Trim draft clips or compress screenshots first.`,
      };
    }
    const kind: SliceMediaAttachment['kind'] = mimeType.startsWith('video/')
      ? 'video'
      : mimeType === 'application/pdf'
      ? 'pdf'
      : 'image';
    normalized.push({
      id: typeof obj.id === 'string' ? obj.id : undefined,
      name,
      mimeType,
      dataBase64,
      kind,
      sizeBytes: approxBytes,
    });
  }
  return { attachments: normalized };
}

export function createSliceRouter(options?: {
  generateReplyFn?: typeof generateSliceChatReply;
  timeoutMs?: number;
}) {
  const router = Router();
  const generateReply = options?.generateReplyFn || generateSliceChatReply;
  const timeoutMs = options?.timeoutMs ?? DEFAULT_SLICE_TIMEOUT_MS;

  router.post('/chat', optionalAuth, sliceChatRateLimiter, async (req: AuthedRequest, res) => {
    const body = (req.body && typeof req.body === 'object'
      ? req.body
      : {}) as Partial<SliceChatRequest>;
    const rawMessage = typeof body.message === 'string' ? body.message.trim() : '';
    const { attachments, error: attachmentError } = normalizeAttachments(body?.attachments);

    if (attachmentError) {
      res.status(400).json({ ok: false, error: stripServerEmojis(attachmentError) });
      return;
    }

    const message =
      rawMessage ||
      (attachments.length > 0
        ? 'Audit the attached media against the active campaign rules.'
        : '');

    if (!message) {
      res.status(400).json({ ok: false, error: 'Message cannot be empty.' });
      return;
    }

    const mode: SliceReasoningMode =
      body?.mode === 'high_thinking' || body?.mode === 'strict_judge' ? body.mode : 'fast';

    const guard = inspectSliceUserInput({
      message,
      history: Array.isArray(body.history) ? body.history : [],
      studioContext: body.studioContext,
    });

    if (guard.blocked) {
      res.status(400).json({
        ok: false,
        blocked: true,
        code: 'PROMPT_INJECTION_BLOCKED',
        error:
          'Request blocked: SLICE only assists with campaign rules, hooks, and clipping strategy.',
        reply:
          'Request blocked: SLICE only assists with campaign rules, hooks, and clipping strategy.',
        mood: 'alert',
        modeUsed: mode,
      });
      return;
    }

    const sanitizedMessage = guard.sanitizedMessage;
    if (!sanitizedMessage) {
      res.status(400).json({ ok: false, error: 'Message cannot be empty.' });
      return;
    }

    const today = getUtcToday();
    const db = getDbSnapshot();
    const user = req.user;

    let isPro = false;
    let remainingDaily: number | null = null;
    let dailyLimit: number | null = null;
    let creditsCharged = 0;
    let updatedPublicUser: PublicUser | undefined;

    if (user) {
      const preCheck = await withUserCreditLock(user.id, async () => {
        const latestDb = getDbSnapshot();
        const latestUser = latestDb.users.find((u) => u.id === user.id) || user;
        const tierInfo = resolveEffectivePlanTier(latestDb, latestUser);
        const userIsPro = tierInfo.planTier !== 'free' || Boolean(latestUser.is_admin);
        const usedToday =
          latestUser.sliceChatUsageDate === today
            ? Math.max(0, Math.round(Number(latestUser.sliceChatUsageCount ?? 0) || 0))
            : 0;

        if (!userIsPro) {
          if (usedToday >= FREE_SLICE_DAILY_LIMIT) {
            return {
              kind: 'quota_exceeded' as const,
              userIsPro,
            };
          }
          const updated = await mutateDb((mDb) => {
            const target = mDb.users.find((u) => u.id === user.id);
            if (!target) return undefined;
            target.sliceChatUsageDate = today;
            target.sliceChatUsageCount = usedToday + 1;
            return toPublicUser(target, mDb);
          });
          return {
            kind: 'ok' as const,
            userIsPro,
            limit: FREE_SLICE_DAILY_LIMIT,
            remaining: Math.max(0, FREE_SLICE_DAILY_LIMIT - (usedToday + 1)),
            charged: 0,
            updatedUser: updated,
          };
        }

        if (usedToday < PRO_SLICE_FREE_DAILY_MESSAGES) {
          const updated = await mutateDb((mDb) => {
            const target = mDb.users.find((u) => u.id === user.id);
            if (!target) return undefined;
            target.sliceChatUsageDate = today;
            target.sliceChatUsageCount = usedToday + 1;
            return toPublicUser(target, mDb);
          });
          return {
            kind: 'ok' as const,
            userIsPro,
            limit: PRO_SLICE_FREE_DAILY_MESSAGES,
            remaining: Math.max(0, PRO_SLICE_FREE_DAILY_MESSAGES - (usedToday + 1)),
            charged: 0,
            updatedUser: updated,
          };
        }

        const chargeResult = await mutateDb((mDb) => {
          const target = mDb.users.find((u) => u.id === user.id);
          if (!target) {
            return {
              ok: false as const,
              code: 'INSUFFICIENT_CREDITS' as const,
              required: CREDIT_ACTION_COSTS.slice_chat_over_daily,
              balance: 0,
            };
          }
          const charge = chargeCreditsAtomic(mDb, {
            actorUserId: target.id,
            amount: CREDIT_ACTION_COSTS.slice_chat_over_daily,
            reason: 'SLICE AI Co-Pilot message (beyond 5 free daily Pro messages)',
          });
          if (!charge.ok) {
            return charge;
          }
          target.sliceChatUsageDate = today;
          target.sliceChatUsageCount = usedToday + 1;
          return {
            ok: true as const,
            user: toPublicUser(target, mDb),
          };
        });

        if (!chargeResult.ok) {
          return {
            kind: 'insufficient_credits' as const,
            required: chargeResult.required,
            balance: chargeResult.balance,
          };
        }

        return {
          kind: 'ok' as const,
          userIsPro,
          limit: PRO_SLICE_FREE_DAILY_MESSAGES,
          remaining: 0,
          charged: CREDIT_ACTION_COSTS.slice_chat_over_daily,
          updatedUser: chargeResult.user,
        };
      });

      if (preCheck.kind === 'quota_exceeded') {
        res.status(200).json({
          ok: false,
          quotaExceeded: true,
          reply:
            'Daily SLICE coaching quota reached (8/8 messages for Starter plan). Upgrade to Clipfy Pro for 5 daily free Pro messages plus credit-powered unlimited coaching.',
          mood: 'alert',
          modeUsed: mode,
          remainingDailyMessages: 0,
          dailyLimit: FREE_SLICE_DAILY_LIMIT,
          suggestedAction: {
            label: 'Upgrade to Clipfy Pro ->',
            targetTab: 'brief',
          },
        });
        return;
      }

      if (preCheck.kind === 'insufficient_credits') {
        res.status(402).json({
          ok: false,
          code: 'INSUFFICIENT_CREDITS',
          error: `Insufficient credits for SLICE AI Chat (${preCheck.required} Credit required after 5 daily free Pro messages; balance: ${preCheck.balance}).`,
          required: preCheck.required,
          balance: preCheck.balance,
        });
        return;
      }

      isPro = preCheck.userIsPro;
      dailyLimit = preCheck.limit;
      remainingDaily = preCheck.remaining;
      creditsCharged = preCheck.charged;
      updatedPublicUser = preCheck.updatedUser;
    } else {
      // Unauthenticated visitor (Landing Page interactive demo preview)
      dailyLimit = UNREGISTERED_DEMO_LIMIT;
      const clientIp =
        String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || 'visitor')
          .split(',')[0]
          .trim();

      const currentDemo = demoVisitorUsage.get(clientIp);
      const demoUsed = currentDemo?.date === today ? currentDemo.count : 0;

      if (demoUsed >= UNREGISTERED_DEMO_LIMIT) {
        res.status(200).json({
          ok: false,
          quotaExceeded: true,
          reply:
            'Interactive demo limit reached (2/2 preview queries). Start Free Calibration to unlock full SLICE co-pilot coaching and live brief audits.',
          mood: 'alert',
          modeUsed: mode,
          remainingDailyMessages: 0,
          dailyLimit: UNREGISTERED_DEMO_LIMIT,
          suggestedAction: {
            label: 'Start Free Calibration ->',
            targetTab: 'brief',
          },
        });
        return;
      }

      demoVisitorUsage.set(clientIp, { date: today, count: demoUsed + 1 });
      remainingDaily = Math.max(0, UNREGISTERED_DEMO_LIMIT - (demoUsed + 1));
    }

    try {
      const result = await withUpstreamTimeout(
        generateReply({
          message: sanitizedMessage,
          mode,
          attachments,
          history: guard.sanitizedHistory,
          studioContext: body.studioContext,
          isPro,
        }),
        timeoutMs,
        'SLICE AI Co-Pilot'
      );

      const responsePayload: SliceChatResponse = {
        ok: true,
        reply: stripServerEmojis(result.reply),
        mood: result.mood,
        modeUsed: result.modeUsed,
        suggestedAction: result.suggestedAction,
        uiAction: result.uiAction,
        remainingDailyMessages: remainingDaily,
        dailyLimit,
        creditsCharged,
        ...(updatedPublicUser ? { user: updatedPublicUser } : {}),
        modelUsed: result.modelUsed,
      };

      res.json(responsePayload);
    } catch (err) {
      if (user && creditsCharged > 0) {
        await withUserCreditLock(user.id, () =>
          refundCreditsAtomic({
            actorUserId: user.id,
            amount: creditsCharged,
            reason: 'CREDIT_REFUND: SLICE AI Co-Pilot request failed or timed out',
          })
        );
      }
      const errMsg = stripServerEmojis(
        err instanceof Error ? err.message : 'SLICE Co-Pilot processing failed.'
      );
      res.status(502).json({
        ok: false,
        error: errMsg || 'SLICE Co-Pilot processing failed.',
      });
    }
  });

  return router;
}

export const sliceRouter = createSliceRouter();

import { Router } from 'express';
import type { PublicUser, SliceChatRequest, SliceChatResponse } from '../../shared/types';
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

export const sliceRouter = Router();

const FREE_SLICE_DAILY_LIMIT = 8;
const UNREGISTERED_DEMO_LIMIT = 2;

// In-memory demo usage tracking for unauthenticated Landing Page queries
const demoVisitorUsage = new Map<string, { date: string; count: number }>();

function getUtcToday(): string {
  return new Date().toISOString().slice(0, 10);
}

sliceRouter.post('/chat', optionalAuth, sliceChatRateLimiter, async (req: AuthedRequest, res) => {
  const body = req.body as Partial<SliceChatRequest>;
  const message = (body?.message || '').trim();

  if (!message) {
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
    const tierInfo = resolveEffectivePlanTier(db, user);
    isPro = tierInfo.planTier !== 'free' || Boolean(user.is_admin);

    if (!isPro) {
      dailyLimit = FREE_SLICE_DAILY_LIMIT;
      const usedToday =
        user.sliceChatUsageDate === today
          ? Math.max(0, Math.round(Number(user.sliceChatUsageCount ?? 0) || 0))
          : 0;

      if (usedToday >= FREE_SLICE_DAILY_LIMIT) {
        res.status(200).json({
          ok: false,
          quotaExceeded: true,
          reply:
            'Daily SLICE coaching quota reached (8/8 messages for Starter plan). Upgrade to Clipfy Pro for 5 daily free Pro messages plus credit-powered unlimited coaching.',
          mood: 'alert',
          remainingDailyMessages: 0,
          dailyLimit: FREE_SLICE_DAILY_LIMIT,
          suggestedAction: {
            label: 'Upgrade to Clipfy Pro ->',
            targetTab: 'brief',
          },
        });
        return;
      }

      updatedPublicUser = await mutateDb((mDb) => {
        const target = mDb.users.find((u) => u.id === user.id);
        if (!target) return undefined;
        target.sliceChatUsageDate = today;
        target.sliceChatUsageCount = usedToday + 1;
        return toPublicUser(target, mDb);
      });

      remainingDaily = Math.max(0, FREE_SLICE_DAILY_LIMIT - (usedToday + 1));
    } else {
      dailyLimit = PRO_SLICE_FREE_DAILY_MESSAGES;
      const usedToday =
        user.sliceChatUsageDate === today
          ? Math.max(0, Math.round(Number(user.sliceChatUsageCount ?? 0) || 0))
          : 0;

      if (usedToday < PRO_SLICE_FREE_DAILY_MESSAGES) {
        updatedPublicUser = await mutateDb((mDb) => {
          const target = mDb.users.find((u) => u.id === user.id);
          if (!target) return undefined;
          target.sliceChatUsageDate = today;
          target.sliceChatUsageCount = usedToday + 1;
          return toPublicUser(target, mDb);
        });
        remainingDaily = Math.max(0, PRO_SLICE_FREE_DAILY_MESSAGES - (usedToday + 1));
      } else {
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
          res.status(402).json({
            ok: false,
            code: 'INSUFFICIENT_CREDITS',
            error: `Insufficient credits for SLICE AI Chat (${chargeResult.required} Credit required after 5 daily free Pro messages; balance: ${chargeResult.balance}).`,
            required: chargeResult.required,
            balance: chargeResult.balance,
          });
          return;
        }

        creditsCharged = CREDIT_ACTION_COSTS.slice_chat_over_daily;
        remainingDaily = 0;
        updatedPublicUser = chargeResult.user;
      }
    }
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
    const result = await generateSliceChatReply({
      message,
      history: body.history,
      studioContext: body.studioContext,
      isPro,
    });

    const responsePayload: SliceChatResponse = {
      ok: true,
      reply: result.reply,
      mood: result.mood,
      suggestedAction: result.suggestedAction,
      remainingDailyMessages: remainingDaily,
      dailyLimit,
      creditsCharged,
      ...(updatedPublicUser ? { user: updatedPublicUser } : {}),
      modelUsed: result.modelUsed,
    };

    res.json(responsePayload);
  } catch (err) {
    if (user && creditsCharged > 0) {
      await refundCreditsAtomic({
        actorUserId: user.id,
        amount: creditsCharged,
        reason: 'Refund: SLICE AI Co-Pilot response failed',
      });
    }
    res.status(500).json({
      ok: false,
      error: err instanceof Error ? err.message : 'SLICE Co-Pilot processing failed.',
    });
  }
});

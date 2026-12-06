import { Router } from 'express';
import type { ActivationStepId } from '../../shared/types';
import {
  CREDIT_ACTION_SCHEDULE,
  appendActivity,
  buildActivationChecklistSummary,
  completeActivationStep,
  getDbSnapshot,
  grantCreditsToWallet,
  mutateDb,
  normalizeActivationChecklist,
  reconcileActivationChecklistFromHistory,
  resolveCreditWalletOwner,
  syncUserCreditWallet,
  toPublicUser,
} from '../db';
import { requireAuth, type AuthedRequest } from '../middleware/auth';
import { withUserCreditLock } from '../security/userMutex';

export const creditsRouter = Router();

const DAILY_BONUS_AMOUNT = 5;
const DAILY_BONUS_COOLDOWN_MS = 24 * 60 * 60 * 1000;

function computeDailyClaimStatus(lastDailyClaimAt?: string, nowMs = Date.now()): {
  canClaimDaily: boolean;
  nextDailyClaimAt: string | null;
  retryAfterSeconds: number;
} {
  if (!lastDailyClaimAt) {
    return { canClaimDaily: true, nextDailyClaimAt: null, retryAfterSeconds: 0 };
  }
  const lastMs = Date.parse(lastDailyClaimAt);
  if (!Number.isFinite(lastMs)) {
    return { canClaimDaily: true, nextDailyClaimAt: null, retryAfterSeconds: 0 };
  }
  const nextMs = lastMs + DAILY_BONUS_COOLDOWN_MS;
  if (nowMs >= nextMs) {
    return { canClaimDaily: true, nextDailyClaimAt: null, retryAfterSeconds: 0 };
  }
  return {
    canClaimDaily: false,
    nextDailyClaimAt: new Date(nextMs).toISOString(),
    retryAfterSeconds: Math.max(1, Math.ceil((nextMs - nowMs) / 1000)),
  };
}

creditsRouter.get('/', requireAuth, (req: AuthedRequest, res) => {
  const db = getDbSnapshot();
  const user = db.users.find((u) => u.id === req.user!.id);
  if (!user) {
    res.status(404).json({ ok: false, error: 'User account not found.' });
    return;
  }

  const { owner, teamPoolOwnerEmail } = resolveCreditWalletOwner(db, user);
  const wallet = db.credits?.[owner.id] || owner.creditWallet || {
    balance: owner.credits,
    monthlyAllocation: 25,
    ledger: [],
  };
  const claim = computeDailyClaimStatus(wallet.lastDailyClaimAt);
  const activationChecklist = normalizeActivationChecklist(user.activationChecklist);
  const activationSummary = buildActivationChecklistSummary(user);

  res.json({
    ok: true,
    credits: {
      balance: wallet.balance,
      monthlyAllocation: wallet.monthlyAllocation,
      ...(wallet.lastDailyClaimAt ? { lastDailyClaimAt: wallet.lastDailyClaimAt } : {}),
      ledger: Array.isArray(wallet.ledger) ? wallet.ledger.slice(0, 50) : [],
    },
    costs: CREDIT_ACTION_SCHEDULE,
    teamPoolOwnerEmail,
    canClaimDaily: claim.canClaimDaily,
    nextDailyClaimAt: claim.nextDailyClaimAt,
    activationChecklist,
    activationSummary,
  });
});

creditsRouter.get('/activation', requireAuth, async (req: AuthedRequest, res) => {
  const result = await mutateDb((db) => {
    const user = db.users.find((u) => u.id === req.user!.id);
    if (!user) {
      return null;
    }
    reconcileActivationChecklistFromHistory(db, user.id);
    const checklist = normalizeActivationChecklist(user.activationChecklist);
    const summary = buildActivationChecklistSummary(user);
    const { owner } = resolveCreditWalletOwner(db, user);
    const wallet = syncUserCreditWallet(db, owner);
    return {
      ok: true as const,
      checklist,
      summary,
      credits: wallet,
      user: toPublicUser(user, db),
    };
  });

  if (!result) {
    res.status(404).json({ ok: false, error: 'User account not found.' });
    return;
  }
  res.json(result);
});

creditsRouter.post('/activation/dismiss', requireAuth, async (req: AuthedRequest, res) => {
  const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
    dismissed?: unknown;
  };
  const dismissed = typeof body.dismissed === 'boolean' ? body.dismissed : true;

  const result = await mutateDb((db) => {
    const user = db.users.find((u) => u.id === req.user!.id);
    if (!user) return null;
    const checklist = normalizeActivationChecklist(user.activationChecklist);
    checklist.dismissed = dismissed;
    checklist.updatedAt = new Date().toISOString();
    user.activationChecklist = checklist;
    return {
      ok: true as const,
      checklist,
      summary: buildActivationChecklistSummary(user),
      user: toPublicUser(user, db),
    };
  });

  if (!result) {
    res.status(404).json({ ok: false, error: 'User account not found.' });
    return;
  }
  res.json(result);
});

creditsRouter.post('/activation/step', requireAuth, async (req: AuthedRequest, res) => {
  const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
    stepId?: unknown;
  };
  const stepId = typeof body.stepId === 'string' ? body.stepId.trim() : '';

  if (stepId !== 'generate_hooks_or_srt') {
    res.status(400).json({
      ok: false,
      error: 'Step verification must occur via its corresponding studio action.',
    });
    return;
  }

  const snap = getDbSnapshot();
  const hasCampaign = snap.campaigns.some((c) => c.userId === req.user!.id);
  if (!hasCampaign) {
    res.status(400).json({
      ok: false,
      error: 'Analyze a campaign brief before exporting CapCut .SRT timelines.',
    });
    return;
  }

  const result = await mutateDb((db) => {
    const user = db.users.find((u) => u.id === req.user!.id);
    if (!user) return null;
    const outcome = completeActivationStep(db, user.id, stepId as ActivationStepId);
    return {
      ok: true as const,
      awarded: outcome.awarded,
      creditsGranted: outcome.creditsGranted,
      checklist: outcome.checklist,
      summary: outcome.summary,
      user: toPublicUser(user, db),
    };
  });

  if (!result) {
    res.status(404).json({ ok: false, error: 'User account not found.' });
    return;
  }
  res.json(result);
});

const handleDailyClaim = async (req: AuthedRequest, res: any) => {
  await withUserCreditLock(req.user!.id, async () => {
  const now = new Date();
  const nowMs = now.getTime();
  const nowIso = now.toISOString();

  const result = await mutateDb((db) => {
    const user = db.users.find((u) => u.id === req.user!.id);
    if (!user) {
      return { errorStatus: 404 as const, error: 'User account not found.' };
    }
    const { owner, teamPoolOwnerEmail } = resolveCreditWalletOwner(db, user);
    const wallet = syncUserCreditWallet(db, owner);
    const claim = computeDailyClaimStatus(wallet.lastDailyClaimAt, nowMs);

    if (!claim.canClaimDaily) {
      return {
        errorStatus: 429 as const,
        error: 'Daily bonus already claimed. Come back after the 24-hour cooldown.',
        retryAfterSeconds: claim.retryAfterSeconds,
        nextDailyClaimAt: claim.nextDailyClaimAt,
      };
    }

    wallet.lastDailyClaimAt = nowIso;
    const granted = grantCreditsToWallet(db, {
      targetUserId: owner.id,
      delta: DAILY_BONUS_AMOUNT,
      reason: 'Daily Studio Check-In Bonus',
      resolveTeamPool: false,
    });

    appendActivity(db, {
      userId: user.id,
      type: 'admin_adjustment',
      title: 'Claimed Daily Studio Bonus (+5 Credits)',
      detail: `Credited +${DAILY_BONUS_AMOUNT} bonus credits to ${teamPoolOwnerEmail ? `${teamPoolOwnerEmail} shared pool` : user.email}.`,
      creditsDelta: DAILY_BONUS_AMOUNT,
    });

    const nextDailyClaimAt = new Date(nowMs + DAILY_BONUS_COOLDOWN_MS).toISOString();
    return {
      ok: true as const,
      credits: granted?.wallet || wallet,
      user: toPublicUser(user, db),
      teamPoolOwnerEmail,
      nextDailyClaimAt,
    };
  });

  if ('errorStatus' in result) {
    res.status(typeof result.errorStatus === 'number' ? result.errorStatus : 400).json({
      ok: false,
      error: result.error,
      ...('retryAfterSeconds' in result
        ? {
            retryAfterSeconds: result.retryAfterSeconds,
            nextDailyClaimAt: result.nextDailyClaimAt,
          }
        : {}),
    });
    return;
  }

  res.json(result);
  });
};

creditsRouter.post('/claim-daily', requireAuth, handleDailyClaim);
creditsRouter.post('/daily-claim', requireAuth, handleDailyClaim);
creditsRouter.post('/daily-bonus', requireAuth, handleDailyClaim);


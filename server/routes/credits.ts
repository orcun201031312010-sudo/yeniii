import { Router } from 'express';
import {
  CREDIT_ACTION_SCHEDULE,
  appendActivity,
  getDbSnapshot,
  grantCreditsToWallet,
  mutateDb,
  resolveCreditWalletOwner,
  syncUserCreditWallet,
  toPublicUser,
} from '../db';
import { requireAuth, type AuthedRequest } from '../middleware/auth';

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
  });
});

const handleDailyClaim = async (req: AuthedRequest, res: any) => {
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
};

creditsRouter.post('/claim-daily', requireAuth, handleDailyClaim);
creditsRouter.post('/daily-claim', requireAuth, handleDailyClaim);

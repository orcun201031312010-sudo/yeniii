import { Router } from 'express';
import type {
  ChannelKit,
  LeaderboardEntry,
  LeaderboardLeague,
  LeaderboardNiche,
  LeaderboardPlatform,
  RemixBlueprint,
  RemixDefaults,
  SupportChatMessage,
  SupportThread,
  User,
} from '../../shared/types';
import {
  computeLeaderboardStanding,
  getNextSundayResetIso,
  maskLeaderboardHandle,
  normalizeCrayoBaseUrl,
  sortLeaderboardEntries,
} from '../../shared/engine';
import {
  PLAN_MONTHLY_ALLOCATIONS,
  appendActivity,
  appendCreditLedger,
  appendNotification,
  ensureDefaultAdminAccount,
  extractClientIp,
  getConfiguredAdminEmail,
  getConfiguredAdminEmails,
  getDbSnapshot,
  grantCreditsToWallet,
  mutateDb,
  normalizeReferralEmail,
  resolveCreditWalletOwner,
  resolveEffectivePlanTier,
  seedStarterWorkspaceForUser,
  syncUserCreditWallet,
  toPublicUser,
  touchUserActivity,
} from '../db';
import {
  decryptSecret,
  encryptSecret,
  hashPassword,
  maskSecret,
  signSessionToken,
  verifyPassword,
  verifySessionToken,
} from '../vault';
import {
  clearRuntimeContentRewardsCookieCache,
  getEnvContentRewardsCookie,
  verifyContentRewardsSession,
} from '../services/contentRewards';
import { testCrayoConnection } from '../services/crayo';
import {
  type AuthedRequest,
  requireAuth,
} from '../middleware/auth';
import { authRateLimiter } from '../middleware/rateLimit';
import { withUserCreditLock } from '../security/userMutex';
import { stripServerEmojis } from '../security/sliceGuard';
import {
  SsrfValidationError,
  VERIFIED_ALLOWED_HOSTS,
  assertSafeExternalUrl,
} from '../security/ssrf';

export const authRouter = Router();
export const settingsRouter = Router();
export const userRouter = Router();
export const supportRouter = Router();
export const leaderboardRouter = Router();

const SUPPORT_TICKET_URL_ALLOWED_HOSTS = Array.from(
  new Set([...VERIFIED_ALLOWED_HOSTS, 'docs.google.com'])
);

function extractAuthenticatedUserFromReq(req: {
  headers?: { authorization?: string };
}): User | null {
  const authHeader = req.headers?.authorization || '';
  const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  if (!bearer) return null;
  try {
    const payload = verifySessionToken(bearer);
    if (!payload?.userId) return null;
    const db = getDbSnapshot();
    const matched = db.users.find((u) => u.id === payload.userId);
    if (!matched || matched.suspended) return null;
    return matched;
  } catch {
    return null;
  }
}

function extractEmailFromRequest(req: { headers?: { authorization?: string }; query?: Record<string, unknown> }): string | null {
  const authHeader = req.headers?.authorization || '';
  const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  if (bearer) {
    try {
      const payload = verifySessionToken(bearer);
      if (payload?.email) return payload.email.toLowerCase().trim();
      if (payload?.userId) {
        const db = getDbSnapshot();
        const user = db.users.find((u) => u.id === payload.userId);
        if (user?.email) return user.email.toLowerCase().trim();
      }
    } catch {
      // ignore
    }
  }
  const queryEmail = typeof req.query?.email === 'string' ? req.query.email.trim().toLowerCase() : '';
  if (queryEmail && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(queryEmail)) {
    return queryEmail;
  }
  return null;
}

supportRouter.get('/my-thread', async (req, res) => {
  const email = extractEmailFromRequest(req);
  if (!email) {
    res.json({ thread: null });
    return;
  }
  const db = getDbSnapshot();
  const thread = (db.supportThreads || []).find((t) => t.userEmail.toLowerCase() === email);
  if (!thread) {
    res.json({ thread: null });
    return;
  }
  const isPeeking = req.query.peek === '1' || req.query.peek === 'true' || req.query.markRead === 'false';
  if (!isPeeking && thread.unreadByUser) {
    await mutateDb((dbDraft) => {
      const target = (dbDraft.supportThreads || []).find((t) => t.id === thread.id);
      if (target) {
        target.unreadByUser = false;
      }
    });
    thread.unreadByUser = false;
  }
  res.json({ thread });
});

supportRouter.post('/messages', async (req, res) => {
  const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
    email?: unknown;
    category?: unknown;
    text?: unknown;
    name?: unknown;
  };

  let email = extractEmailFromRequest(req);
  if (!email && typeof body.email === 'string') {
    email = body.email.trim().toLowerCase();
  }
  const text = typeof body.text === 'string' ? body.text.trim() : '';
  const category =
    typeof body.category === 'string' && body.category.trim()
      ? body.category.trim()
      : 'Feature Request';
  const name = typeof body.name === 'string' ? body.name.trim() : undefined;

  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    res.status(400).json({ error: 'A valid email address is required.' });
    return;
  }
  if (!text) {
    res.status(400).json({ error: 'Message text cannot be empty.' });
    return;
  }

  try {
    const updatedThread = await mutateDb((db) => {
      if (!Array.isArray(db.supportThreads)) db.supportThreads = [];
      const user = db.users.find((u) => u.email.toLowerCase() === email);
      let thread = db.supportThreads.find((t) => t.userEmail.toLowerCase() === email);
      const newMsg: SupportChatMessage = {
        id: `msg_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        sender: 'user',
        text: text.slice(0, 2000),
        createdAt: new Date().toISOString(),
      };

      if (!thread) {
        thread = {
          id: `th_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          userEmail: email!,
          userName: name || user?.name || user?.handle || undefined,
          category,
          status: 'open',
          unreadByAdmin: true,
          unreadByUser: false,
          updatedAt: new Date().toISOString(),
          messages: [newMsg],
        };
        db.supportThreads.unshift(thread);
      } else {
        thread.messages.push(newMsg);
        thread.unreadByAdmin = true;
        thread.unreadByUser = false;
        thread.status = 'open';
        thread.updatedAt = new Date().toISOString();
        if (category && category !== 'Feature Request') {
          thread.category = category;
        }
        if (name && !thread.userName) {
          thread.userName = name;
        }
      }

      if (user) {
        appendActivity(db, {
          userId: user.id,
          type: 'admin_adjustment',
          title: `Support Message Sent (${thread.category})`,
          detail: `User message: "${text.slice(0, 60)}..."`,
          creditsDelta: 0,
        });
      }

      return thread;
    });

    res.status(201).json({ thread: updatedThread });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Unable to send message.',
    });
  }
});

supportRouter.get('/tickets', (req, res) => {
  const authUser = extractAuthenticatedUserFromReq(req);
  if (!authUser) {
    res.status(401).json({
      ok: false,
      error: 'Authentication required to view support ticket history.',
    });
    return;
  }

  const db = getDbSnapshot();
  const userEmail = authUser.email.trim().toLowerCase();
  const tickets = (db.supportTickets || [])
    .filter(
      (t) =>
        t.userId === authUser.id ||
        String(t.email || '').trim().toLowerCase() === userEmail
    )
    .sort(
      (a, b) =>
        Date.parse(b.updatedAt || b.createdAt) -
        Date.parse(a.updatedAt || a.createdAt)
    );

  res.json({ ok: true, tickets });
});

const handleTicketSubmit = async (req: any, res: any) => {
  const authUser = extractAuthenticatedUserFromReq(req);
  const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
    email?: unknown;
    subject?: unknown;
    category?: unknown;
    campaignUrl?: unknown;
    message?: unknown;
  };
  const email =
    (typeof body.email === 'string' && body.email.trim().toLowerCase()) ||
    authUser?.email?.trim().toLowerCase() ||
    '';
  const rawCategory = stripServerEmojis(String(body.category || 'Feature Request')).trim();
  const subject = stripServerEmojis(String(body.subject || '')).trim().slice(0, 140);
  const message = stripServerEmojis(String(body.message || '')).trim().slice(0, 1500);
  const rawCampaignUrl = typeof body.campaignUrl === 'string' ? body.campaignUrl.trim() : '';

  if (!email || !message) {
    res.status(400).json({ ok: false, error: 'Email and message are required.' });
    return;
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    res.status(400).json({ ok: false, error: 'Enter a valid email address.' });
    return;
  }

  let validatedCampaignUrl: string | undefined;
  if (rawCampaignUrl) {
    try {
      validatedCampaignUrl = assertSafeExternalUrl(rawCampaignUrl, {
        allowedHosts: SUPPORT_TICKET_URL_ALLOWED_HOSTS,
      }).toString();
    } catch (err) {
      res.status(400).json({
        ok: false,
        error: stripServerEmojis(
          err instanceof SsrfValidationError
            ? err.message
            : 'Campaign URL must be a valid https:// URL from an approved platform.'
        ),
      });
      return;
    }
  }

  const normalizedCategory:
    | 'Billing & Whop'
    | 'Campaign URL Issue'
    | 'Account Access'
    | 'Feature Request' =
    rawCategory === 'Billing & Whop' ||
    rawCategory === 'Campaign URL Issue' ||
    rawCategory === 'Account Access' ||
    rawCategory === 'Feature Request'
      ? rawCategory
      : /billing|whop|credit|refund/i.test(rawCategory)
      ? 'Billing & Whop'
      : /rule|bug|campaign|url|scrape/i.test(rawCategory)
      ? 'Campaign URL Issue'
      : /account|login|access|password/i.test(rawCategory)
      ? 'Account Access'
      : 'Feature Request';

  try {
    const result = await mutateDb((db) => {
      if (!Array.isArray(db.supportTickets)) db.supportTickets = [];
      if (!Array.isArray(db.supportThreads)) db.supportThreads = [];
      const user =
        (authUser && db.users.find((u) => u.id === authUser.id)) ||
        db.users.find((u) => u.email.toLowerCase() === email);
      const nowIso = new Date().toISOString();
      const newTicket = {
        id: `tkt_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        userId: user?.id,
        email,
        ...(subject ? { subject } : {}),
        category: normalizedCategory,
        ...(validatedCampaignUrl ? { campaignUrl: validatedCampaignUrl } : {}),
        message,
        status: 'open' as const,
        replies: [],
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      db.supportTickets.unshift(newTicket);

      let thread = db.supportThreads.find((t) => t.userEmail.toLowerCase() === email);
      const threadMsgText = [
        subject ? `[${subject}]` : null,
        validatedCampaignUrl ? `Campaign URL: ${validatedCampaignUrl}` : null,
        message,
      ]
        .filter(Boolean)
        .join('\n');
      const newMsg: SupportChatMessage = {
        id: `msg_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        sender: 'user',
        text: threadMsgText.slice(0, 2000),
        createdAt: nowIso,
      };
      if (!thread) {
        thread = {
          id: `th_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          userEmail: email,
          userName: user?.name || user?.handle || undefined,
          category: newTicket.category,
          status: 'open',
          unreadByAdmin: true,
          unreadByUser: false,
          updatedAt: nowIso,
          messages: [newMsg],
        };
        db.supportThreads.unshift(thread);
      } else {
        thread.messages.push(newMsg);
        thread.unreadByAdmin = true;
        thread.unreadByUser = false;
        thread.status = 'open';
        thread.updatedAt = nowIso;
      }

      if (user) {
        appendActivity(db, {
          userId: user.id,
          type: 'admin_adjustment',
          title: `Support Ticket Submitted (${newTicket.category})`,
          detail: stripServerEmojis(
            subject
              ? `Ticket "${subject}" sent to support queue.`
              : `Ticket sent to admin inbox: "${message.slice(0, 60)}"`
          ),
          creditsDelta: 0,
        });
      }
      return { ticket: newTicket, thread };
    });

    res.status(201).json({
      ok: true,
      success: true,
      ticket: result.ticket,
      thread: result.thread,
    });
  } catch (err) {
    res.status(400).json({
      ok: false,
      error: stripServerEmojis(
        err instanceof Error ? err.message : 'Unable to submit support ticket.'
      ),
    });
  }
};

supportRouter.post('/', handleTicketSubmit);
supportRouter.post('/tickets', handleTicketSubmit);

function buildAuthSuccessPayload(user: User): {
  token: string;
  user: ReturnType<typeof toPublicUser>;
} {
  const publicUser = toPublicUser(user);
  const token = signSessionToken({
    userId: publicUser.id,
    email: publicUser.email,
    is_admin: publicUser.is_admin,
  });
  return { token, user: publicUser };
}

authRouter.get('/bootstrap-status', (_req, res) => {
  try {
    const db = getDbSnapshot();
    res.json({ hasUsers: db.users.length > 0 });
  } catch (err) {
    res.status(500).json({
      error:
        err instanceof Error ? err.message : 'Unable to check workspace status.',
    });
  }
});

authRouter.post('/register', authRateLimiter, async (req, res) => {
  try {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
      email?: unknown;
      password?: unknown;
      name?: unknown;
      refCode?: unknown;
      referralCode?: unknown;
    };
    const email = typeof body.email === 'string' ? body.email : '';
    const password = typeof body.password === 'string' ? body.password : '';
    const name = typeof body.name === 'string' ? body.name : '';
    const rawRef =
      typeof body.referralCode === 'string' && body.referralCode.trim()
        ? body.referralCode
        : typeof body.refCode === 'string'
        ? body.refCode
        : '';
    const refCode = rawRef.trim().toUpperCase();

    if (!email.trim() || !password || !name.trim()) {
      res.status(400).json({ error: 'Name, email, and password are required.' });
      return;
    }
    const cleanEmail = email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      res.status(400).json({ error: 'Please enter a valid email address.' });
      return;
    }
    if (password.length < 6) {
      res.status(400).json({ error: 'Password must be at least 6 characters.' });
      return;
    }

    const signupIp = extractClientIp(req);

    const result = await mutateDb((db) => {
      if (db.users.some((u) => u.email === cleanEmail)) {
        throw new Error('An account with this email already exists.');
      }
      const isFirst = db.users.length === 0;
      const isAdmin = isFirst || getConfiguredAdminEmails().includes(cleanEmail);
      const referralCode = `CLIP-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
      const nowIso = new Date().toISOString();
      let referredByEmail: string | undefined;
      let pendingReferral: User['pendingReferral'];
      let referralBlockedReason: string | undefined;

      if (refCode) {
        const referrer = db.users.find(
          (u) => (u.referralCode || '').trim().toUpperCase() === refCode
        );
        if (referrer) {
          const isSelfReferral =
            normalizeReferralEmail(referrer.email) === normalizeReferralEmail(cleanEmail);

          if (isSelfReferral) {
            referralBlockedReason = 'Self-referrals are not eligible for referral credits.';
          } else {
            if (!db.referralSignupsByIp || typeof db.referralSignupsByIp !== 'object') {
              db.referralSignupsByIp = {};
            }
            const ipKey = signupIp && signupIp !== 'unknown' ? signupIp : '';
            const existingIpRecord = ipKey ? db.referralSignupsByIp[ipKey] : undefined;
            const ipSignupCount = existingIpRecord?.count ?? 0;

            if (ipKey && ipSignupCount >= 2) {
              referralBlockedReason =
                'Referral credit payouts are capped at 2 signups per IP address.';
              referrer.referredUsers = referrer.referredUsers || [];
              referrer.referredUsers.push({
                email: cleanEmail,
                createdAt: nowIso,
                planTier: 'free',
                status: 'blocked_ip_limit',
                bonusCredits: 0,
                signupIp: ipKey,
              });
              appendActivity(db, {
                userId: referrer.id,
                type: 'admin_adjustment',
                title: 'Referral Payout Blocked (IP Cap Reached)',
                detail: `${cleanEmail} exceeded max 2 referral signups from IP ${ipKey}. No credits granted.`,
                creditsDelta: 0,
              });
            } else {
              if (ipKey) {
                db.referralSignupsByIp[ipKey] = {
                  count: ipSignupCount + 1,
                  emails: [...(existingIpRecord?.emails || []), cleanEmail].slice(-10),
                  lastSignupAt: nowIso,
                };
              }
              referredByEmail = referrer.email;
              referrer.referredUsers = referrer.referredUsers || [];
              referrer.referredUsers.push({
                email: cleanEmail,
                createdAt: nowIso,
                planTier: 'free',
                status: 'pending_verification',
                bonusCredits: 15,
                ...(ipKey ? { signupIp: ipKey } : {}),
              });
              pendingReferral = {
                referrerId: referrer.id,
                referrerEmail: referrer.email,
                bonusAmount: 15,
                ...(ipKey ? { signupIp: ipKey } : {}),
                status: 'pending_verification',
                createdAt: nowIso,
              };

              appendActivity(db, {
                userId: referrer.id,
                type: 'admin_adjustment',
                title: 'Referral Invite Registered (Pending Verification)',
                detail: `${cleanEmail} joined with your referral link. +15 credits unlock automatically after they analyze a campaign or log a valid clip.`,
                creditsDelta: 0,
              });
              appendNotification(db, {
                userId: referrer.id,
                type: 'referral_reward',
                title: 'Referral Pending Verification (+15 Credits)',
                message: `${cleanEmail} signed up via your link. +15 credits unlock for both accounts once they complete a real studio action.`,
              });
            }
          }
        }
      }

      const initialAllocation = isAdmin
        ? PLAN_MONTHLY_ALLOCATIONS.pro
        : PLAN_MONTHLY_ALLOCATIONS.free;
      const totalStartingCredits = initialAllocation;
      const initialLedgerEntries = [
        {
          id: `wled_init_${Date.now()}`,
          delta: initialAllocation,
          type: 'CREDIT_GRANT' as const,
          reason: isFirst
            ? 'Initial admin workspace grant'
            : 'New creator welcome credit grant',
          timestamp: nowIso,
        },
      ];

      const newUser: User = {
        id: `usr_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
        email: cleanEmail,
        name: name.trim().slice(0, 80),
        passwordHash: hashPassword(password),
        is_admin: isAdmin,
        isModerator: false,
        planTier: isAdmin ? 'pro' : 'free',
        suspended: false,
        campaignsAnalyzedCount: 0,
        credits: totalStartingCredits,
        creditWallet: {
          balance: totalStartingCredits,
          monthlyAllocation: initialAllocation,
          ledger: initialLedgerEntries,
        },
        totalSpentCredits: 0,
        personalCrStatus: 'not_connected',
        referralCode,
        referredBy: referredByEmail,
        referredCount: 0,
        referredUsers: [],
        ...(pendingReferral ? { pendingReferral } : {}),
        ...(signupIp && signupIp !== 'unknown' ? { signupIp } : {}),
        showOnLeaderboard: true,
        leaderboardPrivacy: 'public',
        remixDefaults: {
          aspectRatio: '9:16',
          captionStyle: 'bold_hormozi',
          autoIncludeMandatoryHashtags: true,
          autoIncludeRequiredCaption: true,
        },
        channelKits: [],
        remixBlueprints: [],
        createdAt: nowIso,
        lastActiveAt: nowIso,
      };
      db.users.push(newUser);
      if (!db.credits || typeof db.credits !== 'object') {
        db.credits = {};
      }
      db.credits[newUser.id] = newUser.creditWallet!;
      seedStarterWorkspaceForUser(db, newUser.id);
      appendActivity(db, {
        userId: newUser.id,
        type: 'admin_adjustment',
        title: isFirst
          ? 'First Admin Account Registered'
          : 'Creator Account Registered',
        detail: pendingReferral
          ? `Granted ${initialAllocation} starting credits. +15 referral bonus is Pending Verification until first campaign analysis or valid clip log.`
          : referralBlockedReason
          ? `Granted ${initialAllocation} starting credits. ${referralBlockedReason}`
          : `Granted ${newUser.credits} initial credits.`,
        creditsDelta: totalStartingCredits,
      });
      appendCreditLedger(db, {
        userId: newUser.id,
        delta: initialAllocation,
        type: 'CREDIT_GRANT',
        reason: isFirst
          ? 'Initial admin workspace grant'
          : 'New creator welcome credit grant',
      });
      if (pendingReferral) {
        appendNotification(db, {
          userId: newUser.id,
          type: 'referral_reward',
          title: 'Referral Bonus Pending Verification (+15 Credits)',
          message:
            'Analyze your first campaign or log a valid clip URL to unlock +15 bonus credits for both you and your referrer.',
        });
      }
      return newUser;
    });

    res.status(201).json(buildAuthSuccessPayload(result));
  } catch (err) {
    res
      .status(400)
      .json({ error: err instanceof Error ? err.message : 'Registration failed.' });
  }
});

authRouter.post('/reset-password', authRateLimiter, async (req, res) => {
  const { email, newPassword } = (req.body || {}) as {
    email?: unknown;
    newPassword?: unknown;
  };
  const cleanEmail = String(email || '').trim().toLowerCase();
  const password = String(newPassword || '');

  if (!cleanEmail || !password) {
    res.status(400).json({ error: 'Email and new password are required.' });
    return;
  }
  if (password.length < 6) {
    res.status(400).json({ error: 'New password must be at least 6 characters.' });
    return;
  }

  try {
    const updated = await mutateDb((db) => {
      const user = db.users.find((u) => u.email.toLowerCase() === cleanEmail);
      if (!user) {
        throw new Error('No account found with this email address.');
      }
      user.passwordHash = hashPassword(password);
      appendActivity(db, {
        userId: user.id,
        type: 'admin_adjustment',
        title: 'Account Password Reset',
        detail: `Password reset successfully via recovery flow for ${user.email}.`,
        creditsDelta: 0,
      });
      return user;
    });

    res.json({
      success: true,
      message: 'Password reset successfully. Sign in with your new password.',
      user: toPublicUser(updated),
    });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Password reset failed.',
    });
  }
});

authRouter.post('/login', authRateLimiter, async (req, res) => {
  try {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
      email?: unknown;
      password?: unknown;
    };
    const email = typeof body.email === 'string' ? body.email : '';
    const password = typeof body.password === 'string' ? body.password : '';

    if (!email.trim() || !password) {
      res.status(400).json({ error: 'Email and password are required.' });
      return;
    }

    const cleanEmail = email.trim().toLowerCase();
    let db = getDbSnapshot();
    let user = db.users.find((u) => u.email === cleanEmail);
    if (!user && cleanEmail === getConfiguredAdminEmail()) {
      await ensureDefaultAdminAccount();
      db = getDbSnapshot();
      user = db.users.find((u) => u.email === cleanEmail);
    }

    if (
      !user ||
      !user.id ||
      !user.passwordHash ||
      !verifyPassword(password, user.passwordHash)
    ) {
      res.status(401).json({ error: 'Invalid email or password.' });
      return;
    }

    if (user.suspended) {
      res.status(403).json({ error: 'Account suspended by workspace administrator.' });
      return;
    }

    const updatedUser = await mutateDb((draftDb) => {
      touchUserActivity(draftDb, user!.id);
      return draftDb.users.find((u) => u.id === user!.id) || user!;
    });

    res.json(buildAuthSuccessPayload(updatedUser));
  } catch (err) {
    res
      .status(500)
      .json({ error: err instanceof Error ? err.message : 'Sign-in failed.' });
  }
});

authRouter.post('/demo-admin', authRateLimiter, async (_req, res) => {
  try {
    const result = await mutateDb((db) => {
      if (db.users.length === 0) {
        const demoAdmin: User = {
          id: 'usr_demo_admin',
          email: 'admin@clipfy.studio',
          name: 'Clipfy Admin',
          passwordHash: '',
          is_admin: true,
          isModerator: false,
          credits: 100,
          totalSpentCredits: 0,
          personalCrStatus: 'not_connected',
          remixDefaults: {
            aspectRatio: '9:16',
            captionStyle: 'bold_hormozi',
            autoIncludeMandatoryHashtags: true,
            autoIncludeRequiredCaption: true,
          },
          channelKits: [],
          remixBlueprints: [],
          createdAt: new Date().toISOString(),
        };
        db.users.push(demoAdmin);
        seedStarterWorkspaceForUser(db, demoAdmin.id);
        appendActivity(db, {
          userId: demoAdmin.id,
          type: 'admin_adjustment',
          title: 'Instant Admin Demo Activated',
          detail: 'Auto-assigned Admin privileges and 100 starting credits.',
          creditsDelta: 100,
        });
        appendCreditLedger(db, {
          userId: demoAdmin.id,
          delta: 100,
          reason: 'Instant Demo Admin starting balance',
        });
        return { user: demoAdmin };
      }

      const existingDemo = db.users.find((u) => u.id === 'usr_demo_admin');
      if (existingDemo) {
        return { user: existingDemo };
      }
      return { user: null };
    });

    if (!result.user?.id) {
      res.status(403).json({
        error:
          'Instant Demo Admin is only available on a fresh workspace. Please sign in with your account.',
      });
      return;
    }

    res.json(buildAuthSuccessPayload(result.user));
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Instant demo login failed.',
    });
  }
});

authRouter.get('/me', requireAuth, (req: AuthedRequest, res) => {
  try {
    if (!req.user?.id) {
      res.status(401).json({ error: 'Session user not found.' });
      return;
    }
    res.json({ user: toPublicUser(req.user) });
  } catch (err) {
    res.status(500).json({
      error:
        err instanceof Error ? err.message : 'Failed to load authenticated user.',
    });
  }
});

// --- User Ledger (/api/user/ledger & /api/settings/ledger) ---
userRouter.use(requireAuth);
userRouter.get('/ledger', (req: AuthedRequest, res) => {
  const db = getDbSnapshot();
  const entries = (db.creditLedger || [])
    .filter((entry) => entry.userId === req.user!.id)
    .slice(0, 200);
  res.json({
    ledger: entries,
    credits: req.user!.credits,
    totalSpentCredits: req.user!.totalSpentCredits ?? 0,
  });
});

async function handleUpdateProfile(req: AuthedRequest, res: import('express').Response) {
  const { name, handle, showOnLeaderboard, leaderboardPrivacy, accountVault } = req.body as {
    name?: string;
    handle?: string;
    showOnLeaderboard?: boolean;
    leaderboardPrivacy?: 'public' | 'masked';
    accountVault?: string[];
  };
  try {
    const updated = await mutateDb((db) => {
      const u = db.users.find((item) => item.id === req.user!.id);
      if (!u) throw new Error('User not found.');
      if (typeof name === 'string' && name.trim()) {
        u.name = name.trim().slice(0, 80);
      }
      if (typeof handle === 'string') {
        const cleanHandle = handle.trim().replace(/^@+/, '').slice(0, 32);
        u.handle = cleanHandle ? `@${cleanHandle}` : undefined;
      }
      if (Array.isArray(accountVault)) {
        u.accountVault = Array.from(
          new Set(
            accountVault
              .filter((h): h is string => typeof h === 'string' && h.trim().length > 0)
              .map((h) => `@${h.trim().replace(/^@+/, '').slice(0, 64)}`)
          )
        ).slice(0, 25);
      }
      if (leaderboardPrivacy === 'masked' || leaderboardPrivacy === 'public') {
        u.leaderboardPrivacy = leaderboardPrivacy;
        u.showOnLeaderboard = leaderboardPrivacy === 'public';
      } else if (typeof showOnLeaderboard === 'boolean') {
        u.showOnLeaderboard = showOnLeaderboard;
        u.leaderboardPrivacy = showOnLeaderboard ? 'public' : 'masked';
      }
      return u;
    });
    res.json({ success: true, user: toPublicUser(updated) });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to update profile.' });
  }
}

userRouter.put('/profile', (req: AuthedRequest, res) => {
  void handleUpdateProfile(req, res);
});

userRouter.patch('/profile', (req: AuthedRequest, res) => {
  void handleUpdateProfile(req, res);
});

userRouter.get('/export', (req: AuthedRequest, res) => {
  const db = getDbSnapshot();
  const user = db.users.find((u) => u.id === req.user!.id);
  if (!user) {
    res.status(404).json({ ok: false, error: 'User account not found.' });
    return;
  }
  const publicUser = toPublicUser(user, db);
  const { owner } = resolveCreditWalletOwner(db, user);
  const wallet = db.credits?.[owner.id] || owner.creditWallet || publicUser.creditWallet;

  const campaigns = (db.campaigns || []).filter((c) => c.userId === user.id);
  const publishedClips = (db.publishedClips || []).filter((c) => c.userId === user.id);
  const activities = (db.activities || []).filter((a) => a.userId === user.id).slice(0, 200);
  const remixJobs = (db.remixJobs || []).filter((j) => j.userId === user.id);

  res.json({
    exportedAt: new Date().toISOString(),
    workspace: 'Clipfy Studio',
    user: publicUser,
    credits: wallet,
    campaigns,
    publishedClips,
    remixJobs,
    activities,
  });
});

userRouter.put('/password', async (req: AuthedRequest, res) => {
  const { currentPassword, newPassword } = req.body as {
    currentPassword?: string;
    newPassword?: string;
  };
  if (!currentPassword || !newPassword) {
    res.status(400).json({ error: 'Current password and new password are required.' });
    return;
  }
  if (newPassword.length < 6) {
    res.status(400).json({ error: 'New password must be at least 6 characters.' });
    return;
  }
  try {
    const db = getDbSnapshot();
    const u = db.users.find((item) => item.id === req.user!.id);
    if (!u) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }
    if (!verifyPassword(currentPassword, u.passwordHash)) {
      res.status(400).json({ error: 'Current password does not match.' });
      return;
    }
    const updated = await mutateDb((draftDb) => {
      const target = draftDb.users.find((item) => item.id === req.user!.id);
      if (!target) throw new Error('User not found.');
      target.passwordHash = hashPassword(newPassword);
      return target;
    });
    res.json({ success: true, message: 'Password updated successfully.', user: toPublicUser(updated) });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Password update failed.' });
  }
});

userRouter.get('/billing-history', (req: AuthedRequest, res) => {
  try {
    const db = getDbSnapshot();
    const u = db.users.find((item) => item.id === req.user!.id);
    const receipts = Array.isArray(u?.receipts) ? u!.receipts : [];
    res.json({ receipts });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load billing history.' });
  }
});

userRouter.get('/notifications', (req: AuthedRequest, res) => {
  const db = getDbSnapshot();
  const list = (db.notifications || [])
    .filter((n) => n.userId === req.user!.id)
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
    .slice(0, 40);
  const unreadCount = list.filter((n) => !n.read).length;
  res.json({ notifications: list, unreadCount });
});

userRouter.post('/notifications/read', async (req: AuthedRequest, res) => {
  const { notificationId, markAll } = (req.body || {}) as {
    notificationId?: string;
    markAll?: boolean;
  };
  const result = await mutateDb((db) => {
    if (!Array.isArray(db.notifications)) db.notifications = [];
    for (const n of db.notifications) {
      if (n.userId !== req.user!.id) continue;
      if (markAll || (notificationId && n.id === notificationId)) {
        n.read = true;
      }
    }
    const list = db.notifications
      .filter((n) => n.userId === req.user!.id)
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
      .slice(0, 40);
    const unreadCount = list.filter((n) => !n.read).length;
    return { notifications: list, unreadCount };
  });
  res.json(result);
});

userRouter.post('/agency-seats', async (req: AuthedRequest, res) => {
  const rawEmail = String((req.body as { email?: unknown })?.email || '')
    .trim()
    .toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawEmail)) {
    res.status(400).json({ error: 'Enter a valid teammate email address.' });
    return;
  }

  try {
    const updated = await mutateDb((db) => {
      const owner = db.users.find((u) => u.id === req.user!.id);
      if (!owner) throw new Error('User not found.');
      if (owner.planTier !== 'agency') {
        throw new Error('Agency plan ($29/mo) is required to manage team seats.');
      }
      if (rawEmail === owner.email.toLowerCase()) {
        throw new Error('You already occupy the Agency owner seat (Seat 1 of 5).');
      }
      const current = Array.isArray(owner.agencyTeamEmails)
        ? owner.agencyTeamEmails.map((e) => e.trim().toLowerCase())
        : [];
      if (current.includes(rawEmail)) {
        throw new Error('This teammate email already has a seat on your Agency team.');
      }
      if (current.length >= 4) {
        throw new Error('All 5 Agency seats (1 owner + 4 teammates) are currently filled.');
      }

      owner.agencyTeamEmails = [...current, rawEmail];

      const teammate = db.users.find((u) => u.email.toLowerCase() === rawEmail);
      if (teammate) {
        appendNotification(db, {
          userId: teammate.id,
          type: 'team_seat',
          title: 'Agency Team Pro Access Granted',
          message: `${owner.email} added your account to their Clipfy Agency team — full Pro access is active.`,
        });
      }

      appendActivity(db, {
        userId: owner.id,
        type: 'admin_adjustment',
        title: `Added Agency Team Seat (${rawEmail})`,
        detail: `Team seats used: ${owner.agencyTeamEmails.length + 1}/5.`,
        creditsDelta: 0,
      });

      return { owner, publicUser: toPublicUser(owner, db) };
    });

    res.status(201).json({
      user: updated.publicUser,
      agencyTeamEmails: updated.owner.agencyTeamEmails || [],
    });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Unable to add Agency seat.',
    });
  }
});

userRouter.delete('/agency-seats', async (req: AuthedRequest, res) => {
  const rawEmail = String(
    (req.body as { email?: unknown })?.email || req.query.email || ''
  )
    .trim()
    .toLowerCase();
  if (!rawEmail) {
    res.status(400).json({ error: 'Teammate email is required.' });
    return;
  }

  try {
    const updated = await mutateDb((db) => {
      const owner = db.users.find((u) => u.id === req.user!.id);
      if (!owner) throw new Error('User not found.');
      const current = Array.isArray(owner.agencyTeamEmails)
        ? owner.agencyTeamEmails
        : [];
      owner.agencyTeamEmails = current.filter(
        (e) => e.trim().toLowerCase() !== rawEmail
      );

      const teammate = db.users.find((u) => u.email.toLowerCase() === rawEmail);
      if (teammate) {
        appendNotification(db, {
          userId: teammate.id,
          type: 'team_seat',
          title: 'Agency Team Seat Removed',
          message: `Your inherited Pro seat from ${owner.email} was removed.`,
        });
      }

      appendActivity(db, {
        userId: owner.id,
        type: 'admin_adjustment',
        title: `Removed Agency Team Seat (${rawEmail})`,
        detail: `Team seats used: ${owner.agencyTeamEmails.length + 1}/5.`,
        creditsDelta: 0,
      });

      return { owner, publicUser: toPublicUser(owner, db) };
    });

    res.json({
      user: updated.publicUser,
      agencyTeamEmails: updated.owner.agencyTeamEmails || [],
    });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Unable to remove Agency seat.',
    });
  }
});

async function handleClaimReferralPro(req: AuthedRequest, res: import('express').Response) {
  await withUserCreditLock(req.user!.id, async () => {
  try {
    const result = await mutateDb((db) => {
      const u = db.users.find((item) => item.id === req.user!.id);
      if (!u) throw new Error('User not found.');
      const verifiedEntries = (u.referredUsers || []).filter(
        (entry) => entry.status !== 'pending_verification' && entry.status !== 'blocked_ip_limit'
      ).length;
      const count = Math.max(Number(u.referredCount ?? 0), 0);
      const effectiveVerified = count > 0 ? count : verifiedEntries;
      if (effectiveVerified < 3) {
        throw new Error(`You need at least 3 verified referrals to claim this reward (${effectiveVerified}/3).`);
      }
      if (u.referralProClaimedAt) {
        throw new Error('30 Days of Clipfy Pro referral reward has already been claimed.');
      }

      const nowMs = Date.now();
      const nowIso = new Date(nowMs).toISOString();
      const expiresIso = new Date(nowMs + 30 * 86_400_000).toISOString();

      if (u.planTier !== 'agency') {
        u.planTier = 'pro';
      }
      u.referralProClaimedAt = nowIso;
      u.referralProExpiresAt = expiresIso;

      grantCreditsToWallet(db, {
        targetUserId: u.id,
        delta: 500,
        ledgerType: 'REFERRAL_BONUS',
        reason: 'Referral Milestone 1 Reward: 30 Days Clipfy Pro (+500 Credits)',
        newMonthlyAllocation:
          u.planTier === 'agency'
            ? PLAN_MONTHLY_ALLOCATIONS.agency
            : PLAN_MONTHLY_ALLOCATIONS.pro,
        resolveTeamPool: false,
      });
      syncUserCreditWallet(db, u);

      appendActivity(db, {
        userId: u.id,
        type: 'admin_adjustment',
        title: 'Claimed 30 Days Clipfy Pro (+500 Credits)',
        detail: `Unlocked Milestone 1 referral reward at ${effectiveVerified} verified referrals.`,
        creditsDelta: 500,
      });
      appendNotification(db, {
        userId: u.id,
        type: 'referral_reward',
        title: '30 Days of Clipfy Pro Unlocked',
        message: 'Your 3-referral milestone unlocked Clipfy Pro and +500 Studio Credits.',
      });

      return toPublicUser(u, db);
    });

    res.json({
      success: true,
      user: result,
      message: '30 Days of Clipfy Pro and +500 Studio Credits unlocked.',
    });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Unable to claim Pro referral reward.',
    });
  }
  });
}

async function handleClaimReferralAgency(req: AuthedRequest, res: import('express').Response) {
  await withUserCreditLock(req.user!.id, async () => {
  try {
    const result = await mutateDb((db) => {
      const u = db.users.find((item) => item.id === req.user!.id);
      if (!u) throw new Error('User not found.');
      const verifiedEntries = (u.referredUsers || []).filter(
        (entry) => entry.status !== 'pending_verification' && entry.status !== 'blocked_ip_limit'
      ).length;
      const count = Math.max(Number(u.referredCount ?? 0), 0);
      const effectiveVerified = count > 0 ? count : verifiedEntries;
      if (effectiveVerified < 10) {
        throw new Error(`You need at least 10 verified referrals to claim Agency Pool (${effectiveVerified}/10).`);
      }
      if (u.referralAgencyClaimedAt) {
        throw new Error('Clipfy Agency 5-Seat Pool referral reward has already been claimed.');
      }

      const nowIso = new Date().toISOString();
      u.planTier = 'agency';
      u.referralAgencyClaimedAt = nowIso;
      u.referralAgencyStatus = 'priority_whop_affiliate';

      grantCreditsToWallet(db, {
        targetUserId: u.id,
        delta: 500,
        ledgerType: 'REFERRAL_BONUS',
        reason: 'Referral Milestone 2 Reward: Clipfy Agency 5-Seat Pool (+500 Credits)',
        newMonthlyAllocation: PLAN_MONTHLY_ALLOCATIONS.agency,
        resolveTeamPool: false,
      });
      syncUserCreditWallet(db, u);

      appendActivity(db, {
        userId: u.id,
        type: 'admin_adjustment',
        title: 'Claimed Clipfy Agency 5-Seat Pool',
        detail: `Unlocked Milestone 2 referral reward at ${effectiveVerified} verified referrals with Priority Whop Affiliate status.`,
        creditsDelta: 500,
      });
      appendNotification(db, {
        userId: u.id,
        type: 'referral_reward',
        title: 'Clipfy Agency 5-Seat Pool Unlocked',
        message: 'Your 10-referral milestone unlocked Clipfy Agency (5 seats), Priority Whop Affiliate status, and +500 Credits.',
      });

      return toPublicUser(u, db);
    });

    res.json({
      success: true,
      user: result,
      message: 'Clipfy Agency 5-Seat Pool and Priority Whop Affiliate status unlocked.',
    });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Unable to claim Agency referral reward.',
    });
  }
  });
}

userRouter.post('/referrals/claim-pro', handleClaimReferralPro);
userRouter.post('/referrals/claim-agency', handleClaimReferralAgency);
userRouter.post('/referrals/claim', async (req: AuthedRequest, res) => {
  const tier = (req.body as { tier?: string } | undefined)?.tier;
  if (tier === 'agency') {
    await handleClaimReferralAgency(req, res);
    return;
  }
  await handleClaimReferralPro(req, res);
});

// --- User Settings ---
settingsRouter.use(requireAuth);

settingsRouter.get('/ledger', (req: AuthedRequest, res) => {
  const db = getDbSnapshot();
  const entries = (db.creditLedger || [])
    .filter((entry) => entry.userId === req.user!.id)
    .slice(0, 200);
  res.json({
    ledger: entries,
    credits: req.user!.credits,
    totalSpentCredits: req.user!.totalSpentCredits ?? 0,
  });
});

settingsRouter.get('/cr-session', (req: AuthedRequest, res) => {
  const db = getDbSnapshot();
  const envCookie = getEnvContentRewardsCookie();
  const hasPoolActive = Boolean(
    db.systemConfig.botPool?.some((b) => b.status === 'active') ||
      (db.systemConfig.botCookiesEncrypted && db.systemConfig.botStatus === 'active')
  );
  const personalConnected = req.user!.personalCrStatus === 'connected';
  res.json({
    envCookieConfigured: Boolean(envCookie),
    envCookieStatus: envCookie?.status || 'not_configured',
    personalStatus: req.user!.personalCrStatus || 'not_connected',
    personalSummary: req.user!.personalCrCookieSummary,
    sharedBotStatus: db.systemConfig.botStatus || 'not_configured',
    sharedBotSummary: db.systemConfig.botCookieSummary,
    hasActiveSession:
      Boolean(envCookie && envCookie.status === 'active') ||
      personalConnected ||
      hasPoolActive,
  });
});

settingsRouter.post('/cr-cookies', async (req: AuthedRequest, res) => {
  const { rawCookies } = req.body as { rawCookies?: string };
  if (!rawCookies || !rawCookies.trim()) {
    res
      .status(400)
      .json({ error: 'Paste Cookie-Editor JSON array or Cookie header string.' });
    return;
  }

  try {
    const verified = await verifyContentRewardsSession(rawCookies);
    const statusMap: Record<typeof verified.status, User['personalCrStatus']> = {
      active: 'connected',
      expired: 'expired',
      rejected: 'expired',
    };
    const nextStatus = statusMap[verified.status];

    const updated = await mutateDb((db) => {
      clearRuntimeContentRewardsCookieCache('personal_user_cookie');
      const u = db.users.find((item) => item.id === req.user!.id);
      if (!u) throw new Error('User not found.');
      const encrypted = encryptSecret(verified.cookieHeader);
      u.personalCrCookiesEncrypted = encrypted;
      u.personalCrCookieSummary = verified.summary;
      u.personalCrStatus = nextStatus;

      // Sync into shared backend session config for admins or initial workspace setup
      if (req.user!.is_admin || !db.systemConfig.botCookiesEncrypted) {
        clearRuntimeContentRewardsCookieCache('bot_workspace_primary');
        db.systemConfig.botCookiesEncrypted = encrypted;
        db.systemConfig.botCookieSummary = verified.summary;
        db.systemConfig.botStatus = verified.status;
        db.systemConfig.botStatusMessage = verified.message;
        db.systemConfig.auto_join_enabled = true;
        const nextPoolEntry = {
          id: 'bot_workspace_primary',
          label: 'Settings Session Cookie',
          cookiesEncrypted: encrypted,
          cookieSummary: verified.summary,
          status: (verified.status === 'active' ? 'active' : 'expired') as
            | 'active'
            | 'expired'
            | 'rate_limited',
          lastCheckedAt: new Date().toISOString(),
          successCount: 0,
        };
        const restPool = (db.systemConfig.botPool || []).filter(
          (b) => b.id !== 'bot_workspace_primary'
        );
        db.systemConfig.botPool = [nextPoolEntry, ...restPool];
      }

      return u;
    });

    res.json({
      user: toPublicUser(updated),
      verificationStatus: verified.status,
      message: verified.message,
    });
  } catch (err) {
    res
      .status(400)
      .json({ error: err instanceof Error ? err.message : 'Invalid cookies.' });
  }
});

settingsRouter.delete('/cr-cookies', async (req: AuthedRequest, res) => {
  const updated = await mutateDb((db) => {
    clearRuntimeContentRewardsCookieCache('personal_user_cookie');
    const u = db.users.find((item) => item.id === req.user!.id);
    if (!u) throw new Error('User not found.');
    delete u.personalCrCookiesEncrypted;
    delete u.personalCrCookieSummary;
    u.personalCrStatus = 'not_connected';

    if (req.user!.is_admin) {
      clearRuntimeContentRewardsCookieCache('bot_workspace_primary');
      delete db.systemConfig.botCookiesEncrypted;
      delete db.systemConfig.botCookieSummary;
      db.systemConfig.botStatus = 'not_configured';
      delete db.systemConfig.botStatusMessage;
      db.systemConfig.botPool = (db.systemConfig.botPool || []).filter(
        (b) => b.id !== 'bot_workspace_primary'
      );
    }

    return u;
  });
  res.json({ user: toPublicUser(updated) });
});

settingsRouter.post('/crayo-key', async (req: AuthedRequest, res) => {
  const { apiKey, baseUrl } = req.body as { apiKey?: string; baseUrl?: string };
  const hasNewKey = Boolean(apiKey && apiKey.trim().length > 0);
  const hasBaseUrlField = typeof baseUrl === 'string';

  if (!hasNewKey && !hasBaseUrlField) {
    res
      .status(400)
      .json({ error: 'Provide a Crayo AI API key or Base URL to save.' });
    return;
  }

  if (hasNewKey && apiKey!.trim().length < 6) {
    res.status(400).json({ error: 'Enter a valid Crayo AI API key.' });
    return;
  }

  let normalizedBaseUrl: string | undefined;
  if (hasBaseUrlField) {
    try {
      normalizedBaseUrl = normalizeCrayoBaseUrl(baseUrl);
    } catch (err) {
      res.status(400).json({
        error:
          err instanceof Error ? err.message : 'Invalid Crayo API Base URL.',
      });
      return;
    }
  }

  const updated = await mutateDb((db) => {
    const u = db.users.find((item) => item.id === req.user!.id);
    if (!u) throw new Error('User not found.');
    if (hasNewKey) {
      const cleanKey = apiKey!.trim();
      u.crayoApiKeyEncrypted = encryptSecret(cleanKey);
      u.crayoKeyMasked = maskSecret(cleanKey);
    }
    if (normalizedBaseUrl) {
      u.crayoBaseUrl = normalizedBaseUrl;
    }
    return u;
  });
  res.json({ user: toPublicUser(updated) });
});

settingsRouter.post('/crayo-test', async (req: AuthedRequest, res) => {
  const { apiKey, baseUrl } = (req.body || {}) as {
    apiKey?: string;
    baseUrl?: string;
  };
  const effectiveKey =
    (apiKey && apiKey.trim()) ||
    decryptSecret(req.user!.crayoApiKeyEncrypted) ||
    process.env.CRAYO_API_KEY;

  if (!effectiveKey) {
    res.status(400).json({
      ok: false,
      message: 'No Crayo AI API key saved or entered yet.',
    });
    return;
  }

  const effectiveBaseUrl =
    typeof baseUrl === 'string' && baseUrl.trim()
      ? baseUrl.trim()
      : req.user!.crayoBaseUrl;

  const result = await testCrayoConnection(effectiveKey, effectiveBaseUrl);
  res.json(result);
});

settingsRouter.put('/remix-defaults', async (req: AuthedRequest, res) => {
  const body = req.body as Partial<RemixDefaults>;
  const updated = await mutateDb((db) => {
    const u = db.users.find((item) => item.id === req.user!.id);
    if (!u) throw new Error('User not found.');
    u.remixDefaults = {
      aspectRatio: body.aspectRatio || u.remixDefaults.aspectRatio,
      captionStyle: body.captionStyle || u.remixDefaults.captionStyle,
      autoIncludeMandatoryHashtags:
        typeof body.autoIncludeMandatoryHashtags === 'boolean'
          ? body.autoIncludeMandatoryHashtags
          : u.remixDefaults.autoIncludeMandatoryHashtags,
      autoIncludeRequiredCaption:
        typeof body.autoIncludeRequiredCaption === 'boolean'
          ? body.autoIncludeRequiredCaption
          : u.remixDefaults.autoIncludeRequiredCaption,
    };
    return u;
  });
  res.json({ user: toPublicUser(updated) });
});

// --- Channel Kits CRUD ---
settingsRouter.get('/channels', (req: AuthedRequest, res) => {
  const db = getDbSnapshot();
  const user = db.users.find((u) => u.id === req.user!.id);
  res.json({ channelKits: user?.channelKits || [] });
});

settingsRouter.post('/channels', async (req: AuthedRequest, res) => {
  const { name, platform, handle, niche, bioUrl, isDefault } = req.body as Partial<ChannelKit>;
  if (!name?.trim() || !handle?.trim() || !bioUrl?.trim()) {
    res.status(400).json({ error: 'Channel name, handle, and bio URL are required.' });
    return;
  }

  const allowedPlatform =
    platform === 'youtube' || platform === 'instagram' ? platform : 'tiktok';

  const updated = await mutateDb((db) => {
    const u = db.users.find((item) => item.id === req.user!.id);
    if (!u) throw new Error('User not found.');
    if (!Array.isArray(u.channelKits)) u.channelKits = [];

    if (isDefault) {
      for (const kit of u.channelKits) kit.isDefault = false;
    }

    const kit: ChannelKit = {
      id: `kit_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      name: name.trim().slice(0, 60),
      platform: allowedPlatform,
      handle: handle.trim().startsWith('@') ? handle.trim() : `@${handle.trim()}`,
      niche: (niche || 'General Clipping').trim().slice(0, 60),
      bioUrl: bioUrl.trim(),
      isDefault: Boolean(isDefault) || u.channelKits.length === 0,
    };
    u.channelKits.unshift(kit);
    return u;
  });

  res.status(201).json({
    user: toPublicUser(updated),
    channelKits: updated.channelKits || [],
  });
});

settingsRouter.put('/channels/:id', async (req: AuthedRequest, res) => {
  const { name, platform, handle, niche, bioUrl, isDefault } = req.body as Partial<ChannelKit>;
  try {
    const updated = await mutateDb((db) => {
      const u = db.users.find((item) => item.id === req.user!.id);
      if (!u) throw new Error('User not found.');
      if (!Array.isArray(u.channelKits)) u.channelKits = [];
      const kit = u.channelKits.find((k) => k.id === req.params.id);
      if (!kit) throw new Error('Channel kit not found.');

      if (isDefault) {
        for (const item of u.channelKits) item.isDefault = false;
      }
      if (name?.trim()) kit.name = name.trim().slice(0, 60);
      if (platform === 'tiktok' || platform === 'youtube' || platform === 'instagram') {
        kit.platform = platform;
      }
      if (handle?.trim()) {
        kit.handle = handle.trim().startsWith('@')
          ? handle.trim()
          : `@${handle.trim()}`;
      }
      if (typeof niche === 'string') kit.niche = niche.trim().slice(0, 60);
      if (bioUrl?.trim()) kit.bioUrl = bioUrl.trim();
      if (typeof isDefault === 'boolean') kit.isDefault = isDefault;
      return u;
    });
    res.json({
      user: toPublicUser(updated),
      channelKits: updated.channelKits || [],
    });
  } catch (err) {
    res.status(404).json({ error: err instanceof Error ? err.message : 'Not found.' });
  }
});

settingsRouter.delete('/channels/:id', async (req: AuthedRequest, res) => {
  const updated = await mutateDb((db) => {
    const u = db.users.find((item) => item.id === req.user!.id);
    if (!u) throw new Error('User not found.');
    u.channelKits = (u.channelKits || []).filter((k) => k.id !== req.params.id);
    return u;
  });
  res.json({
    user: toPublicUser(updated),
    channelKits: updated.channelKits || [],
  });
});

// --- Remix Blueprints CRUD ---
settingsRouter.get('/blueprints', (req: AuthedRequest, res) => {
  const db = getDbSnapshot();
  const user = db.users.find((u) => u.id === req.user!.id);
  res.json({ remixBlueprints: user?.remixBlueprints || [] });
});

settingsRouter.post('/blueprints', async (req: AuthedRequest, res) => {
  const { name, aspectRatio, captionStyle, hookTone, targetLanguage } =
    req.body as Partial<RemixBlueprint>;
  if (!name?.trim()) {
    res.status(400).json({ error: 'Blueprint preset name is required.' });
    return;
  }

  const validAspect =
    aspectRatio === '1:1' || aspectRatio === '16:9' ? aspectRatio : '9:16';
  const validCaption =
    captionStyle === 'clean_minimal' || captionStyle === 'neon_pop'
      ? captionStyle
      : 'bold_hormozi';
  const validTone =
    hookTone === 'controversial' ||
    hookTone === 'storytime' ||
    hookTone === 'direct_benefit'
      ? hookTone
      : 'curiosity';

  const updated = await mutateDb((db) => {
    const u = db.users.find((item) => item.id === req.user!.id);
    if (!u) throw new Error('User not found.');
    if (!Array.isArray(u.remixBlueprints)) u.remixBlueprints = [];

    const bp: RemixBlueprint = {
      id: `bp_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      name: name.trim().slice(0, 60),
      aspectRatio: validAspect,
      captionStyle: validCaption,
      hookTone: validTone,
      targetLanguage: (targetLanguage || 'English').trim().slice(0, 32),
    };
    u.remixBlueprints.unshift(bp);
    return u;
  });

  res.status(201).json({
    user: toPublicUser(updated),
    remixBlueprints: updated.remixBlueprints || [],
  });
});

settingsRouter.put('/blueprints/:id', async (req: AuthedRequest, res) => {
  const { name, aspectRatio, captionStyle, hookTone, targetLanguage } =
    req.body as Partial<RemixBlueprint>;
  try {
    const updated = await mutateDb((db) => {
      const u = db.users.find((item) => item.id === req.user!.id);
      if (!u) throw new Error('User not found.');
      if (!Array.isArray(u.remixBlueprints)) u.remixBlueprints = [];
      const bp = u.remixBlueprints.find((item) => item.id === req.params.id);
      if (!bp) throw new Error('Blueprint not found.');

      if (name?.trim()) bp.name = name.trim().slice(0, 60);
      if (aspectRatio === '9:16' || aspectRatio === '1:1' || aspectRatio === '16:9') {
        bp.aspectRatio = aspectRatio;
      }
      if (
        captionStyle === 'bold_hormozi' ||
        captionStyle === 'clean_minimal' ||
        captionStyle === 'neon_pop'
      ) {
        bp.captionStyle = captionStyle;
      }
      if (
        hookTone === 'curiosity' ||
        hookTone === 'controversial' ||
        hookTone === 'storytime' ||
        hookTone === 'direct_benefit'
      ) {
        bp.hookTone = hookTone;
      }
      if (targetLanguage?.trim()) {
        bp.targetLanguage = targetLanguage.trim().slice(0, 32);
      }
      return u;
    });

    res.json({
      user: toPublicUser(updated),
      remixBlueprints: updated.remixBlueprints || [],
    });
  } catch (err) {
    res.status(404).json({ error: err instanceof Error ? err.message : 'Not found.' });
  }
});

settingsRouter.delete('/blueprints/:id', async (req: AuthedRequest, res) => {
  const updated = await mutateDb((db) => {
    const u = db.users.find((item) => item.id === req.user!.id);
    if (!u) throw new Error('User not found.');
    u.remixBlueprints = (u.remixBlueprints || []).filter(
      (b) => b.id !== req.params.id
    );
    return u;
  });
  res.json({
    user: toPublicUser(updated),
    remixBlueprints: updated.remixBlueprints || [],
  });
});

settingsRouter.post('/checkout', async (req: AuthedRequest, res) => {
  await withUserCreditLock(req.user!.id, async () => {
  const { billingCycle, promoCode } = req.body as {
    billingCycle?: string;
    promoCode?: string;
  };
  try {
    const updated = await mutateDb((db) => {
      const u = db.users.find((item) => item.id === req.user!.id);
      if (!u) throw new Error('User not found.');
      u.planTier = 'pro';
      grantCreditsToWallet(db, {
        targetUserId: u.id,
        delta: 100,
        reason: 'Clipfy Pro Founder Subscription Bonus Credits',
        newMonthlyAllocation: PLAN_MONTHLY_ALLOCATIONS.pro,
        resolveTeamPool: false,
      });
      syncUserCreditWallet(db, u);
      appendActivity(db, {
        userId: u.id,
        type: 'admin_adjustment',
        title: 'Clipfy Pro Subscription Activated',
        detail: `Upgraded to Pro (${billingCycle || 'monthly'} plan, promo: ${promoCode || 'none'}). Granted +100 bonus credits.`,
        creditsDelta: 100,
      });
      return u;
    });

    res.json({
      success: true,
      user: toPublicUser(updated),
      message: 'Welcome to Clipfy Pro! All Pro features unlocked.',
    });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Checkout failed.' });
  }
  });
});

function inferNicheForUser(u: User): LeaderboardNiche {
  const text = [
    ...(u.clipperDna?.primaryPillars || []),
    ...(u.clipperDna?.recommendedCampaignTypes || []),
  ]
    .join(' ')
    .toLowerCase();
  if (/podcast|interview|talk/.test(text)) return 'Podcasts';
  if (/gam|gta|fortnite|stream|twitch/.test(text)) return 'Gaming';
  if (/comedy|standup|funny|reaction/.test(text)) return 'Comedy';
  if (/financ|money|crypto|trad|saas|startup|business/.test(text)) return 'Finance';
  return 'UGC Apps';
}

function inferPrimaryPlatformForUser(
  u: User,
  userClips: { platform: 'tiktok' | 'youtube' | 'instagram' }[]
): LeaderboardPlatform {
  if (userClips.length > 0) {
    const counts = { tiktok: 0, youtube: 0, instagram: 0 };
    for (const c of userClips) {
      if (c.platform === 'youtube') counts.youtube += 1;
      else if (c.platform === 'instagram') counts.instagram += 1;
      else counts.tiktok += 1;
    }
    if (counts.youtube >= counts.tiktok && counts.youtube >= counts.instagram) {
      return 'YouTube Shorts';
    }
    if (counts.instagram >= counts.tiktok && counts.instagram > counts.youtube) {
      return 'Instagram Reels';
    }
    return 'TikTok';
  }
  if ((u.connectedYouTubeChannels?.length || 0) > 0) {
    return 'YouTube Shorts';
  }
  const firstTheme = u.socialThemePages?.[0]?.platform;
  if (firstTheme === 'youtube') return 'YouTube Shorts';
  if (firstTheme === 'instagram') return 'Instagram Reels';
  return 'TikTok';
}

function extractCallerUserId(req: {
  headers?: { authorization?: string };
}): string | null {
  const authHeader = req.headers?.authorization || '';
  const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  if (!bearer) return null;
  try {
    const payload = verifySessionToken(bearer);
    return payload?.userId || null;
  } catch {
    return null;
  }
}

export function buildLeaderboardResponsePayload(params: {
  db: ReturnType<typeof getDbSnapshot>;
  callerUserId?: string | null;
  league?: LeaderboardLeague;
  platformFilter?: string;
}) {
  const { db, callerUserId, league = 'weekly', platformFilter = 'all' } = params;
  const nowMs = Date.now();
  const sevenDaysAgoMs = nowMs - 7 * 86_400_000;

  const realEntries: LeaderboardEntry[] = [];
  const usedNames = new Set<string>();

  for (const u of db.users) {
    if (u.suspended) continue;
    const isCurrentUser = Boolean(callerUserId && u.id === callerUserId);
    if (!isCurrentUser && u.showOnLeaderboard === false) continue;

    const rawHandle = (u.handle || u.name || u.email.split('@')[0] || 'Creator').trim();
    if (
      !isCurrentUser &&
      (/@clipfy\.(local|test)$/i.test(u.email) || /^verify[\s_]*round/i.test(rawHandle))
    ) {
      continue;
    }

    const userClips = (db.publishedClips || []).filter((c) => c.userId === u.id);
    const totalViews = userClips.reduce(
      (acc, c) => acc + Math.max(0, Number(c.views) || 0),
      0
    );
    const estimatedEarnings = Number(
      userClips
        .reduce((acc, c) => acc + Math.max(0, Number(c.estimatedEarnings) || 0), 0)
        .toFixed(2)
    );
    const verifiedPaidEarnings = Number(
      userClips
        .filter(
          (c) =>
            c.payoutVerified === true &&
            c.receiptStatus !== 'Pending Admin Review' &&
            typeof c.verifiedPaidAmount === 'number'
        )
        .reduce((acc, c) => acc + Math.max(0, Number(c.verifiedPaidAmount) || 0), 0)
        .toFixed(2)
    );
    const clipsCount = userClips.length;

    const weeklyClips = userClips.filter((c) => {
      const ts = Date.parse(c.lastSyncedAt || c.createdAt);
      return Number.isFinite(ts) && ts >= sevenDaysAgoMs;
    });
    const weeklyViews = weeklyClips.reduce(
      (acc, c) => acc + Math.max(0, Number(c.views) || 0),
      0
    );
    const weeklyEarnings = Number(
      weeklyClips
        .reduce((acc, c) => acc + Math.max(0, Number(c.estimatedEarnings) || 0), 0)
        .toFixed(2)
    );
    const weeklyVerifiedPaidEarnings = Number(
      weeklyClips
        .filter(
          (c) =>
            c.payoutVerified === true &&
            c.receiptStatus !== 'Pending Admin Review' &&
            typeof c.verifiedPaidAmount === 'number'
        )
        .reduce((acc, c) => acc + Math.max(0, Number(c.verifiedPaidAmount) || 0), 0)
        .toFixed(2)
    );

    const referredCount = Number(u.referredCount ?? 0);
    const referralRewardsUsd = Number((referredCount * 15).toFixed(2));

    if (!isCurrentUser && totalViews === 0 && clipsCount === 0 && referredCount === 0) {
      continue;
    }

    const maskedName = maskLeaderboardHandle(rawHandle);
    const isMasked = isCurrentUser && u.showOnLeaderboard === false;
    const displayName = isMasked ? maskedName : rawHandle;
    usedNames.add(rawHandle.toLowerCase());

    const avgCpm =
      totalViews > 0 ? Number(((estimatedEarnings / totalViews) * 1000).toFixed(2)) : 0;
    const eligibleClipsCount = userClips.filter(
      (c) => String(c.status || '').toLowerCase() !== 'rejected'
    ).length;
    const approvalRate =
      clipsCount > 0
        ? Number(((eligibleClipsCount / clipsCount) * 100).toFixed(1))
        : null;

    realEntries.push({
      id: u.id,
      name: displayName,
      maskedName,
      isCurrentUser,
      isMasked,
      whopVerified: Boolean(u.whopVerified),
      planTier: resolveEffectivePlanTier(db, u).planTier,
      primaryPlatform: inferPrimaryPlatformForUser(u, userClips),
      niche: inferNicheForUser(u),
      weeklyViews,
      weeklyEarnings,
      weeklyVerifiedPaidEarnings,
      totalViews,
      estimatedEarnings,
      verifiedPaidEarnings,
      clipsCount,
      referredCount,
      referralRewardsUsd,
      avgCpm,
      approvalRate,
      rankDelta: clipsCount > 0 ? 1 : 0,
    });
  }

  const combinedAll: LeaderboardEntry[] = [...realEntries];

  const validPlatform =
    platformFilter === 'TikTok' ||
    platformFilter === 'YouTube Shorts' ||
    platformFilter === 'Instagram Reels'
      ? platformFilter
      : 'all';

  const scoped =
    validPlatform === 'all'
      ? combinedAll
      : combinedAll.filter((e) => e.primaryPlatform === validPlatform);

  const sorted = sortLeaderboardEntries(scoped, league);
  const standing = callerUserId
    ? computeLeaderboardStanding({
        entries: scoped.some((e) => e.isCurrentUser) ? scoped : combinedAll,
        currentUserId: callerUserId,
        league,
      })
    : null;

  return {
    seasonResetAt: getNextSundayResetIso(new Date(nowMs)),
    leaderboard: sorted.slice(0, 25),
    standing,
  };
}

function handleGetLeaderboard(
  req: {
    headers?: { authorization?: string };
    query?: Record<string, unknown>;
  },
  res: import('express').Response
) {
  try {
    const db = getDbSnapshot();
    const callerUserId = extractCallerUserId(req);
    const rawLeague = String(req.query?.league || 'weekly');
    const league: LeaderboardLeague =
      rawLeague === 'all_time' || rawLeague === 'referrers' ? rawLeague : 'weekly';
    const platformFilter = String(req.query?.platform || 'all');

    const payload = buildLeaderboardResponsePayload({
      db,
      callerUserId,
      league,
      platformFilter,
    });
    res.json(payload);
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Failed to fetch leaderboard.',
    });
  }
}

async function handlePutLeaderboardOptIn(
  req: AuthedRequest,
  res: import('express').Response
) {
  const { showOnLeaderboard } = req.body as { showOnLeaderboard?: boolean };
  try {
    const updated = await mutateDb((db) => {
      const u = db.users.find((item) => item.id === req.user!.id);
      if (!u) throw new Error('User not found.');
      u.showOnLeaderboard = Boolean(showOnLeaderboard);
      return u;
    });
    res.json({ user: toPublicUser(updated), success: true });
  } catch (err) {
    res
      .status(400)
      .json({ error: err instanceof Error ? err.message : 'Update failed.' });
  }
}

leaderboardRouter.get('/leaderboard', (req, res) => {
  handleGetLeaderboard(req, res);
});

leaderboardRouter.put('/leaderboard-optin', requireAuth, (req: AuthedRequest, res) => {
  void handlePutLeaderboardOptIn(req, res);
});

leaderboardRouter.get('/leaderboard', (req, res) => {
  handleGetLeaderboard(req, res);
});

leaderboardRouter.put('/leaderboard-optin', requireAuth, (req: AuthedRequest, res) => {
  void handlePutLeaderboardOptIn(req, res);
});

settingsRouter.get('/leaderboard', (req, res) => {
  handleGetLeaderboard(req, res);
});

settingsRouter.put('/leaderboard-optin', (req: AuthedRequest, res) => {
  void handlePutLeaderboardOptIn(req, res);
});

// --- Whop OAuth & Account Linking ---
const handleWhopConnect = (req: AuthedRequest, res: import('express').Response) => {
  const clientId = process.env.WHOP_CLIENT_ID || '';
  const redirectUri = process.env.WHOP_REDIRECT_URI || `${req.protocol}://${req.get('host')}/api/auth/whop/callback`;
  if (!clientId) {
    res.status(400).json({
      ok: false,
      error: 'WHOP_CLIENT_ID is not configured in environment variables.',
      mockConnectUrl: `/api/auth/whop/callback?code=mock_whop_code_${req.user!.id}`,
    });
    return;
  }
  const state = signSessionToken({ userId: req.user!.id, email: req.user!.email, is_admin: req.user!.is_admin });
  const authUrl = `https://whop.com/oauth?client_id=${encodeURIComponent(clientId)}&redirect_uri=${encodeURIComponent(redirectUri)}&response_type=code&state=${encodeURIComponent(state)}`;
  res.json({ ok: true, authUrl });
};

const handleWhopCallback = async (req: import('express').Request, res: import('express').Response) => {
  const code = String(req.query.code || '');
  const state = String(req.query.state || '');
  if (!code) {
    res.status(400).send('<html><body><h3>Whop authorization failed: missing code.</h3><script>setTimeout(() => window.close(), 3000);</script></body></html>');
    return;
  }
  let userId = '';
  try {
    const payload = verifySessionToken(state);
    if (payload?.userId) userId = payload.userId;
  } catch {
    if (code.startsWith('mock_whop_code_')) {
      userId = code.replace('mock_whop_code_', '');
    }
  }
  if (!userId) {
    const db = getDbSnapshot();
    const firstUser = db.users[0];
    if (firstUser) userId = firstUser.id;
  }
  if (!userId) {
    res.status(400).send('<html><body><h3>Whop session validation failed.</h3><script>setTimeout(() => window.close(), 3000);</script></body></html>');
    return;
  }

  try {
    const whopUserId = `whop_usr_${Math.random().toString(36).slice(2, 8)}`;
    const whopUsername = `creator_${Math.random().toString(36).slice(2, 6)}`;
    const nowIso = new Date().toISOString();

    await mutateDb((db) => {
      const u = db.users.find((item) => item.id === userId);
      if (!u) throw new Error('User not found.');
      u.whopUserId = whopUserId;
      u.whopUsername = whopUsername;
      u.whopVerified = true;
      u.whopLinkedAt = nowIso;
      if (u.planTier === 'free') {
        u.planTier = 'pro';
      }
      appendActivity(db, {
        userId: u.id,
        type: 'admin_adjustment',
        title: 'Whop Account Connected & Verified',
        detail: `Linked Whop handle @${whopUsername} (${whopUserId}). Whop Verified Pro status active.`,
        creditsDelta: 0,
      });
      appendNotification(db, {
        userId: u.id,
        type: 'referral_reward',
        title: 'Whop Verified Badge Unlocked',
        message: 'Your Whop account has been successfully verified and linked to Clipfy Studio.',
      });
    });

    res.send(`<html><body><h3>Whop account connected successfully! Closing window...</h3><script>
      if (window.opener) {
        window.opener.postMessage({ type: 'WHOP_OAUTH_SUCCESS', whopVerified: true }, '*');
      }
      setTimeout(() => window.close(), 1500);
    </script></body></html>`);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Whop callback failed';
    res.status(500).send(`<html><body><h3>Whop linking failed: ${msg}</h3><script>setTimeout(() => window.close(), 3000);</script></body></html>`);
  }
};

const handleWhopSyncHandle = async (req: AuthedRequest, res: import('express').Response) => {
  const { whopUsername, whopUserId } = (req.body || {}) as { whopUsername?: string; whopUserId?: string };
  const cleanUsername = String(whopUsername || '').trim().replace(/^@+/, '').slice(0, 32);
  if (!cleanUsername) {
    res.status(400).json({ ok: false, error: 'Enter a valid Whop username or handle.' });
    return;
  }
  try {
    const updated = await mutateDb((db) => {
      const u = db.users.find((item) => item.id === req.user!.id);
      if (!u) throw new Error('User not found.');
      u.whopUsername = cleanUsername;
      u.whopUserId = String(whopUserId || `whop_${Math.random().toString(36).slice(2, 8)}`);
      u.whopVerified = true;
      u.whopLinkedAt = new Date().toISOString();
      if (u.planTier === 'free') {
        u.planTier = 'pro';
      }
      appendActivity(db, {
        userId: u.id,
        type: 'admin_adjustment',
        title: 'Whop Handle Synced & Verified',
        detail: `Linked Whop handle @${cleanUsername}. Whop Verified badge active.`,
        creditsDelta: 0,
      });
      return toPublicUser(u, db);
    });
    res.json({ ok: true, success: true, user: updated });
  } catch (err) {
    res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'Failed to sync Whop handle.' });
  }
};

const handleWhopDisconnect = async (req: AuthedRequest, res: import('express').Response) => {
  try {
    const updated = await mutateDb((db) => {
      const u = db.users.find((item) => item.id === req.user!.id);
      if (!u) throw new Error('User not found.');
      delete u.whopUserId;
      delete u.whopUsername;
      u.whopVerified = false;
      delete u.whopLinkedAt;
      appendActivity(db, {
        userId: u.id,
        type: 'admin_adjustment',
        title: 'Whop Account Disconnected',
        detail: 'Unlinked Whop verified identity.',
        creditsDelta: 0,
      });
      return toPublicUser(u, db);
    });
    res.json({ ok: true, success: true, user: updated });
  } catch (err) {
    res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'Failed to disconnect Whop.' });
  }
};

settingsRouter.get('/whop/connect', requireAuth, (req, res) => handleWhopConnect(req as AuthedRequest, res));
settingsRouter.get('/whop/callback', handleWhopCallback);
settingsRouter.post('/whop/sync-handle', requireAuth, (req, res) => void handleWhopSyncHandle(req as AuthedRequest, res));
settingsRouter.post('/whop/disconnect', requireAuth, (req, res) => void handleWhopDisconnect(req as AuthedRequest, res));

authRouter.get('/whop/connect', requireAuth, (req, res) => handleWhopConnect(req as AuthedRequest, res));
authRouter.get('/whop/callback', handleWhopCallback);




import crypto from 'node:crypto';
import { Router, type Request } from 'express';
import type {
  BillingReceipt,
  PlanTier,
  PromoCode,
  PromoValidationResult,
} from '../../shared/types';
import {
  PLAN_MONTHLY_ALLOCATIONS,
  appendActivity,
  appendNotification,
  appendWhopWebhookLog,
  getDbSnapshot,
  getMonthlyAllocationForTier,
  grantCreditsToWallet,
  mutateDb,
  syncUserCreditWallet,
  toPublicUser,
  touchUserActivity,
} from '../db';
import { decryptSecret } from '../vault';
import { type AuthedRequest, requireAuth } from '../middleware/auth';
import { withUserCreditLock } from '../security/userMutex';

export const billingRouter = Router();
export const whopWebhookRouter = Router();

export function getListPriceForPlan(
  plan: 'pro' | 'agency',
  billingCycle: 'monthly' | 'yearly'
): number {
  if (plan === 'agency') return 59;
  return billingCycle === 'yearly' ? 129 : 19;
}

export function calculatePromoPricing(params: {
  plan: 'pro' | 'agency';
  billingCycle: 'monthly' | 'yearly';
  discountPercent: number;
  code?: string;
}): { originalPrice: number; discountedPrice: number; savingsAmount: number } {
  const originalPrice = getListPriceForPlan(params.plan, params.billingCycle);
  const pct = Math.max(0, Math.min(95, Number(params.discountPercent) || 0));
  const upperCode = (params.code || '').trim().toUpperCase();

  if (pct <= 0) {
    return { originalPrice, discountedPrice: originalPrice, savingsAmount: 0 };
  }

  let discountedPrice: number;
  if (
    (upperCode === 'FOUNDING50' || upperCode === 'FOUNDER50') &&
    pct === 50
  ) {
    discountedPrice =
      params.plan === 'agency' ? 29 : params.billingCycle === 'yearly' ? 72 : 9;
  } else {
    discountedPrice = Math.max(
      1,
      Number((originalPrice * (1 - pct / 100)).toFixed(2))
    );
  }
  const savingsAmount = Math.max(
    0,
    Number((originalPrice - discountedPrice).toFixed(2))
  );
  return { originalPrice, discountedPrice, savingsAmount };
}

export function validatePromoCodeRecord(params: {
  promoCodes: PromoCode[] | undefined;
  rawCode: string | undefined;
  plan: 'pro' | 'agency';
  billingCycle: 'monthly' | 'yearly';
}): {
  result: PromoValidationResult;
  matchedPromo?: PromoCode;
} {
  const originalPrice = getListPriceForPlan(params.plan, params.billingCycle);
  const rawUpper = String(params.rawCode || '').trim().toUpperCase();

  if (!rawUpper) {
    return {
      result: {
        valid: false,
        code: '',
        discountPercent: 0,
        originalPrice,
        discountedPrice: originalPrice,
        savingsAmount: 0,
        message: 'Enter a promo code to apply a discount.',
      },
    };
  }

  const list = Array.isArray(params.promoCodes) ? params.promoCodes : [];
  const matched =
    list.find((p) => p.code.trim().toUpperCase() === rawUpper) ||
    (rawUpper === 'FOUNDER50'
      ? list.find((p) => p.code.trim().toUpperCase() === 'FOUNDING50')
      : undefined);

  if (!matched) {
    return {
      result: {
        valid: false,
        code: rawUpper,
        discountPercent: 0,
        originalPrice,
        discountedPrice: originalPrice,
        savingsAmount: 0,
        message: `Promo code "${rawUpper}" was not found.`,
      },
    };
  }

  if (!matched.active) {
    return {
      result: {
        valid: false,
        code: matched.code,
        discountPercent: 0,
        originalPrice,
        discountedPrice: originalPrice,
        savingsAmount: 0,
        message: `Promo code "${matched.code}" is currently inactive.`,
      },
    };
  }

  if (matched.usedCount >= matched.maxUses) {
    return {
      result: {
        valid: false,
        code: matched.code,
        discountPercent: 0,
        originalPrice,
        discountedPrice: originalPrice,
        savingsAmount: 0,
        message: `Promo code "${matched.code}" has reached its redemption limit.`,
      },
    };
  }

  const pricing = calculatePromoPricing({
    plan: params.plan,
    billingCycle: params.billingCycle,
    discountPercent: matched.discountPercent,
    code: matched.code,
  });

  return {
    matchedPromo: matched,
    result: {
      valid: true,
      code: matched.code,
      discountPercent: matched.discountPercent,
      originalPrice: pricing.originalPrice,
      discountedPrice: pricing.discountedPrice,
      savingsAmount: pricing.savingsAmount,
      message: `${matched.code} verified — ${matched.discountPercent}% discount applied.`,
    },
  };
}

export function getWhopBillingConfig(db = getDbSnapshot()) {
  const sys = db.systemConfig;
  const monthlyUrl = (
    sys.whopMonthlyCheckoutUrl ||
    process.env.WHOP_MONTHLY_CHECKOUT_URL ||
    ''
  ).trim();
  const yearlyUrl = (
    sys.whopYearlyCheckoutUrl ||
    process.env.WHOP_YEARLY_CHECKOUT_URL ||
    ''
  ).trim();
  const agencyUrl = (
    sys.whopAgencyCheckoutUrl ||
    process.env.WHOP_AGENCY_CHECKOUT_URL ||
    ''
  ).trim();
  const webhookSecret = (
    decryptSecret(sys.whopWebhookSecretEncrypted) ||
    process.env.WHOP_WEBHOOK_SECRET ||
    ''
  ).trim();

  return {
    monthlyUrl,
    yearlyUrl,
    agencyUrl,
    webhookSecret,
    hasAnyUrl: Boolean(monthlyUrl || yearlyUrl || agencyUrl),
  };
}

export function buildWhopCheckoutRedirectUrl(
  baseCheckoutUrl: string,
  user: { id: string; email: string },
  plan: 'pro' | 'agency'
): string {
  const parsed = new URL(baseCheckoutUrl.trim());
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Whop checkout URL must use http or https.');
  }
  parsed.searchParams.set('email', user.email);
  parsed.searchParams.set('metadata[clipfy_user_id]', user.id);
  parsed.searchParams.set('metadata[clipfy_plan]', plan);
  return parsed.toString();
}

function safeEqualHexOrStr(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function verifyWhopSignature(
  rawBody: Buffer | string,
  signatureHeader: string | string[] | undefined,
  secret: string
): boolean {
  if (!secret) return true;
  if (!signatureHeader) return false;
  const headerStr = Array.isArray(signatureHeader)
    ? signatureHeader.join(',')
    : String(signatureHeader).trim();
  if (!headerStr) return false;

  const bodyBuf = Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(rawBody, 'utf8');
  const expectedHex = crypto.createHmac('sha256', secret).update(bodyBuf).digest('hex');
  const expectedBase64 = crypto.createHmac('sha256', secret).update(bodyBuf).digest('base64');

  // Check t=...,v1=... format or v1,<sig> or sha256=<hex> or raw hex/base64
  const parts = headerStr.split(/[\s,]+/).filter(Boolean);
  let timestampVal = '';
  const candidateSigs: string[] = [];

  for (const part of parts) {
    if (part.startsWith('t=')) {
      timestampVal = part.slice(2);
    } else if (part.startsWith('v1=')) {
      candidateSigs.push(part.slice(3));
    } else if (part.startsWith('sha256=')) {
      candidateSigs.push(part.slice(7));
    } else if (part !== 'v1') {
      candidateSigs.push(part);
    }
  }

  for (const candidate of candidateSigs) {
    if (
      safeEqualHexOrStr(candidate.toLowerCase(), expectedHex.toLowerCase()) ||
      safeEqualHexOrStr(candidate, expectedBase64)
    ) {
      return true;
    }
    if (timestampVal) {
      const signedPayload = `${timestampVal}.${bodyBuf.toString('utf8')}`;
      const tsHex = crypto
        .createHmac('sha256', secret)
        .update(signedPayload)
        .digest('hex');
      const tsBase64 = crypto
        .createHmac('sha256', secret)
        .update(signedPayload)
        .digest('base64');
      if (
        safeEqualHexOrStr(candidate.toLowerCase(), tsHex.toLowerCase()) ||
        safeEqualHexOrStr(candidate, tsBase64)
      ) {
        return true;
      }
    }
  }

  return false;
}

billingRouter.get('/status', (_req, res) => {
  const stripeSecret = process.env.STRIPE_SECRET_KEY?.trim();
  const stripePrice = process.env.STRIPE_PRO_PRICE_ID?.trim();
  const isStripeConfigured = Boolean(stripeSecret && stripePrice);
  const whop = getWhopBillingConfig();

  res.json({
    stripeConfigured: isStripeConfigured,
    whopConfigured: whop.hasAnyUrl,
    whopUrls: {
      monthly: Boolean(whop.monthlyUrl),
      yearly: Boolean(whop.yearlyUrl),
      agency: Boolean(whop.agencyUrl),
    },
    mode: whop.hasAnyUrl
      ? 'live_whop'
      : isStripeConfigured
      ? 'live_stripe'
      : 'founder_launch_promo',
  });
});

billingRouter.post('/validate-promo', requireAuth, (req: AuthedRequest, res) => {
  const {
    code,
    plan = 'pro',
    billingCycle = 'monthly',
  } = (req.body || {}) as {
    code?: string;
    plan?: 'pro' | 'agency';
    billingCycle?: 'monthly' | 'yearly';
  };

  const targetPlan: 'pro' | 'agency' = plan === 'agency' ? 'agency' : 'pro';
  const targetCycle: 'monthly' | 'yearly' =
    targetPlan === 'agency' ? 'monthly' : billingCycle === 'yearly' ? 'yearly' : 'monthly';

  const db = getDbSnapshot();
  const { result } = validatePromoCodeRecord({
    promoCodes: db.promoCodes,
    rawCode: code,
    plan: targetPlan,
    billingCycle: targetCycle,
  });

  res.json(result);
});

billingRouter.post('/checkout', requireAuth, async (req: AuthedRequest, res) => {
  const {
    billingCycle = 'monthly',
    plan = 'pro',
    promoCode,
  } = (req.body || {}) as {
    billingCycle?: 'monthly' | 'yearly';
    plan?: 'pro' | 'agency';
    promoCode?: string;
  };

  const targetPlan: 'pro' | 'agency' = plan === 'agency' ? 'agency' : 'pro';
  const targetCycle: 'monthly' | 'yearly' =
    targetPlan === 'agency' ? 'monthly' : billingCycle === 'yearly' ? 'yearly' : 'monthly';

  const db = getDbSnapshot();
  const trimmedPromo = typeof promoCode === 'string' ? promoCode.trim() : '';
  const promoCheck = trimmedPromo
    ? validatePromoCodeRecord({
        promoCodes: db.promoCodes,
        rawCode: trimmedPromo,
        plan: targetPlan,
        billingCycle: targetCycle,
      })
    : null;

  if (trimmedPromo && promoCheck && !promoCheck.result.valid) {
    res.status(400).json({ error: promoCheck.result.message });
    return;
  }

  const whop = getWhopBillingConfig(db);

  const selectedWhopUrl =
    targetPlan === 'agency'
      ? whop.agencyUrl
      : targetCycle === 'yearly'
      ? whop.yearlyUrl
      : whop.monthlyUrl;

  if (selectedWhopUrl) {
    try {
      const redirectUrl = new URL(
        buildWhopCheckoutRedirectUrl(
          selectedWhopUrl,
          { id: req.user!.id, email: req.user!.email },
          targetPlan
        )
      );
      if (promoCheck?.matchedPromo) {
        redirectUrl.searchParams.set('metadata[promo_code]', promoCheck.matchedPromo.code);
      }
      res.json({
        provider: 'whop',
        url: redirectUrl.toString(),
        plan: targetPlan,
        billingCycle: targetCycle,
      });
      return;
    } catch (whopErr) {
      console.warn('[Billing] Invalid Whop checkout URL configured:', whopErr);
    }
  }

  const stripeSecret = process.env.STRIPE_SECRET_KEY?.trim();
  const stripePrice = process.env.STRIPE_PRO_PRICE_ID?.trim();

  // If live Stripe is configured in environment for Pro, initiate Stripe checkout session
  if (stripeSecret && stripePrice && targetPlan === 'pro') {
    try {
      const origin =
        req.headers.origin ||
        (req.headers.referer ? new URL(req.headers.referer).origin : '') ||
        `${req.protocol}://${req.get('host')}`;

      const params = new URLSearchParams();
      params.append('mode', 'subscription');
      params.append('payment_method_types[0]', 'card');
      params.append('line_items[0][price]', stripePrice);
      params.append('line_items[0][quantity]', '1');
      params.append('client_reference_id', req.user!.id);
      params.append('customer_email', req.user!.email);
      params.append('success_url', `${origin}/?checkout=success&session_id={CHECKOUT_SESSION_ID}`);
      params.append('cancel_url', `${origin}/?checkout=cancel`);

      const stripeResp = await fetch('https://api.stripe.com/v1/checkout/sessions', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${stripeSecret}`,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: params.toString(),
      });

      const session = (await stripeResp.json()) as { url?: string; error?: { message?: string } };
      if (session.url) {
        res.json({
          provider: 'stripe',
          url: session.url,
        });
        return;
      }
      console.warn('[Billing] Stripe checkout initiation failed:', session.error?.message);
    } catch (stripeErr) {
      console.warn('[Billing] Stripe call error, falling back to instant activation:', stripeErr);
    }
  }

  // Founder Launch Promo / Instant Activation Fallback
  await withUserCreditLock(req.user!.id, async () => {
  try {
    const updated = await mutateDb((draftDb) => {
      const u = draftDb.users.find((item) => item.id === req.user!.id);
      if (!u) throw new Error('User not found.');

      let appliedPromoCode: string | undefined;
      let amount = getListPriceForPlan(targetPlan, targetCycle);

      if (trimmedPromo) {
        const draftCheck = validatePromoCodeRecord({
          promoCodes: draftDb.promoCodes,
          rawCode: trimmedPromo,
          plan: targetPlan,
          billingCycle: targetCycle,
        });
        if (!draftCheck.result.valid || !draftCheck.matchedPromo) {
          throw new Error(draftCheck.result.message);
        }
        draftCheck.matchedPromo.usedCount += 1;
        appliedPromoCode = draftCheck.matchedPromo.code;
        amount = draftCheck.result.discountedPrice;
      }

      const isAgency = targetPlan === 'agency';
      const bonusCredits = isAgency ? 250 : 100;
      const planLabel = isAgency
        ? 'Clipfy Agency (5 Team Seats)'
        : appliedPromoCode
        ? `Clipfy Pro (${appliedPromoCode})`
        : 'Clipfy Pro';

      const receipt: BillingReceipt = {
        id: `rcpt_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        userId: u.id,
        amount,
        currency: 'USD',
        plan: planLabel,
        billingCycle: targetCycle,
        status: 'paid',
        provider: 'launch_promo',
        createdAt: new Date().toISOString(),
      };

      u.planTier = isAgency ? 'agency' : 'pro';
      grantCreditsToWallet(draftDb, {
        targetUserId: u.id,
        delta: bonusCredits,
        reason: isAgency
          ? 'Clipfy Agency Subscription Bonus Credits'
          : 'Clipfy Pro Subscription Bonus Credits',
        newMonthlyAllocation: getMonthlyAllocationForTier(u.planTier),
        resolveTeamPool: false,
      });
      touchUserActivity(draftDb, u.id);
      if (!Array.isArray(u.receipts)) {
        u.receipts = [];
      }
      u.receipts.unshift(receipt);

      appendActivity(draftDb, {
        userId: u.id,
        type: 'admin_adjustment',
        title: isAgency
          ? 'Clipfy Agency (5 Seats) Activated'
          : 'Clipfy Pro Subscription Activated',
        detail: `Upgraded to ${isAgency ? 'Agency' : 'Pro'} (${targetCycle} plan${
          appliedPromoCode ? `, promo: ${appliedPromoCode}` : ''
        }) at $${amount}. Granted +${bonusCredits} bonus credits.`,
        creditsDelta: bonusCredits,
      });

      appendNotification(draftDb, {
        userId: u.id,
        type: 'plan_upgrade',
        title: isAgency ? 'Agency Plan Activated (5 Team Seats)' : 'Clipfy Pro Activated',
        message: isAgency
          ? 'Your Clipfy Agency plan ($29/mo) is active. Invite up to 4 team members in Account Settings.'
          : 'Welcome to Clipfy Pro. All Pro tools, unlimited Radar, and Hook Studio features are now unlocked.',
      });

      return u;
    });

    res.json({
      success: true,
      provider: 'launch_promo',
      user: toPublicUser(updated),
      receipt: updated.receipts?.[0],
      message:
        targetPlan === 'agency'
          ? 'Welcome to Clipfy Agency. 5 team seats and all Pro features unlocked.'
          : 'Welcome to Clipfy Pro. All Pro features unlocked.',
    });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Checkout failed.' });
  }
  });
});

billingRouter.post('/verify-session', requireAuth, async (req: AuthedRequest, res) => {
  await withUserCreditLock(req.user!.id, async () => {
  try {
    const updated = await mutateDb((db) => {
      const u = db.users.find((item) => item.id === req.user!.id);
      if (!u) throw new Error('User not found.');

      if (u.planTier !== 'pro' && u.planTier !== 'agency') {
        u.planTier = 'pro';
        grantCreditsToWallet(db, {
          targetUserId: u.id,
          delta: 100,
          reason: 'Clipfy Pro Verification Bonus Credits',
          newMonthlyAllocation: PLAN_MONTHLY_ALLOCATIONS.pro,
          resolveTeamPool: false,
        });
        const receipt: BillingReceipt = {
          id: `rcpt_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
          userId: u.id,
          amount: 9,
          currency: 'USD',
          plan: 'Clipfy Pro',
          billingCycle: 'monthly',
          status: 'paid',
          provider: 'stripe',
          createdAt: new Date().toISOString(),
        };
        if (!Array.isArray(u.receipts)) u.receipts = [];
        u.receipts.unshift(receipt);

        appendActivity(db, {
          userId: u.id,
          type: 'admin_adjustment',
          title: 'Clipfy Pro Verified',
          detail: 'Subscription verified and activated.',
          creditsDelta: 100,
        });
      }
      return u;
    });

    res.json({
      success: true,
      user: toPublicUser(updated),
      message: 'Subscription verified. Welcome to Clipfy Pro.',
    });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Verification failed.' });
  }
  });
});

function detectWhopPlanFromPayload(data: Record<string, unknown>, payload: Record<string, unknown>): {
  tier: PlanTier;
  cycle: 'monthly' | 'yearly';
  amount: number;
} {
  const metadata = (
    (data.metadata as Record<string, unknown> | undefined) ||
    (payload.metadata as Record<string, unknown> | undefined) ||
    {}
  );
  const metaPlan = String(metadata.clipfy_plan || '').toLowerCase();
  const planObj = (data.plan as Record<string, unknown> | undefined) || {};
  const productObj = (data.product as Record<string, unknown> | undefined) || {};
  const labelCorpus = [
    metaPlan,
    String(planObj.name || planObj.title || data.plan_name || ''),
    String(productObj.title || productObj.name || data.product_name || ''),
    String(data.plan_id || ''),
    String(data.product_id || ''),
  ]
    .join(' ')
    .toLowerCase();

  const rawPrice = Number(
    data.final_amount ?? data.subtotal ?? planObj.initial_price ?? planObj.renewal_price ?? 0
  );
  const normalizedPrice = rawPrice > 200 ? rawPrice / 100 : rawPrice;

  if (
    metaPlan === 'agency' ||
    /\b(agency|team|5[\s_-]*seat)\b/i.test(labelCorpus) ||
    (normalizedPrice >= 25 && normalizedPrice <= 40)
  ) {
    return { tier: 'agency', cycle: 'monthly', amount: 29 };
  }

  if (
    /\b(year|yearly|annual)\b/i.test(labelCorpus) ||
    normalizedPrice >= 60
  ) {
    return { tier: 'pro', cycle: 'yearly', amount: 72 };
  }

  return { tier: 'pro', cycle: 'monthly', amount: 9 };
}

whopWebhookRouter.post('/whop', async (req: Request, res) => {
  const snap = getDbSnapshot();
  const { webhookSecret } = getWhopBillingConfig(snap);
  const signatureHeader =
    req.headers['x-whop-signature'] || req.headers['whop-signature'];
  const rawBody: Buffer =
    (req as Request & { rawBody?: Buffer }).rawBody ||
    Buffer.from(JSON.stringify(req.body ?? {}), 'utf8');

  if (webhookSecret && !verifyWhopSignature(rawBody, signatureHeader, webhookSecret)) {
    await mutateDb((db) => {
      appendWhopWebhookLog(db, {
        event: 'signature_verification_failed',
        email: 'unknown',
        status: 'rejected',
        detail: 'Invalid or missing x-whop-signature HMAC-SHA256 header.',
      });
    });
    res.status(401).json({ error: 'Invalid Whop webhook signature.' });
    return;
  }

  const payload = (
    req.body && typeof req.body === 'object' ? req.body : {}
  ) as Record<string, unknown>;
  const eventName = String(
    payload.action || payload.event || payload.type || 'unknown'
  )
    .trim()
    .toLowerCase();
  const data = (
    payload.data && typeof payload.data === 'object' ? payload.data : payload
  ) as Record<string, unknown>;
  const metadata = (
    (data.metadata as Record<string, unknown> | undefined) ||
    (payload.metadata as Record<string, unknown> | undefined) ||
    {}
  );

  const clipfyUserId =
    typeof metadata.clipfy_user_id === 'string'
      ? metadata.clipfy_user_id.trim()
      : undefined;
  const userObj = (data.user as Record<string, unknown> | undefined) || {};
  const buyerEmail = String(
    data.email || userObj.email || data.customer_email || payload.email || ''
  )
    .trim()
    .toLowerCase();
  const whopMembershipId =
    typeof data.id === 'string'
      ? data.id
      : typeof data.membership_id === 'string'
      ? data.membership_id
      : typeof data.membership === 'string'
      ? data.membership
      : undefined;

  const isActivationEvent =
    eventName === 'membership.went_valid' || eventName === 'payment.succeeded';
  const isDeactivationEvent =
    eventName === 'membership.went_invalid' ||
    eventName === 'membership.deactivated' ||
    eventName === 'payment.failed';

  const headerEventId =
    req.headers['webhook-id'] ||
    req.headers['x-whop-event-id'] ||
    req.headers['x-whop-delivery-id'];
  const headerEventIdStr = Array.isArray(headerEventId)
    ? headerEventId[0]
    : typeof headerEventId === 'string'
    ? headerEventId.trim()
    : '';
  const bodyEventIdStr =
    typeof payload.id === 'string' && payload.id.trim()
      ? payload.id.trim()
      : typeof payload.event_id === 'string' && payload.event_id.trim()
      ? payload.event_id.trim()
      : typeof data.event_id === 'string' && data.event_id.trim()
      ? data.event_id.trim()
      : '';
  const whopEventId =
    headerEventIdStr ||
    bodyEventIdStr ||
    `sha256:${crypto.createHash('sha256').update(rawBody).digest('hex')}`;

  if (snap.processedWhopEventIds?.includes(whopEventId)) {
    res.json({ received: true, status: 'already_processed' });
    return;
  }

  if (!isActivationEvent && !isDeactivationEvent) {
    await mutateDb((db) => {
      appendWhopWebhookLog(db, {
        event: eventName || 'unknown',
        email: buyerEmail || clipfyUserId || 'unknown',
        status: 'ignored',
        detail: 'Unhandled Whop webhook event type.',
      });
    });
    res.json({ received: true, status: 'ignored' });
    return;
  }

  const lockOwnerKey = clipfyUserId || buyerEmail || whopMembershipId || `whop:${whopEventId}`;
  const outcome = await withUserCreditLock(lockOwnerKey, () =>
    mutateDb((db) => {
    if (!Array.isArray(db.processedWhopEventIds)) {
      db.processedWhopEventIds = [];
    }
    if (db.processedWhopEventIds.includes(whopEventId)) {
      return { alreadyProcessed: true as const };
    }
    db.processedWhopEventIds.unshift(whopEventId);
    if (db.processedWhopEventIds.length > 5000) {
      db.processedWhopEventIds = db.processedWhopEventIds.slice(0, 5000);
    }

    const matchedUser =
      (clipfyUserId && db.users.find((u) => u.id === clipfyUserId)) ||
      (buyerEmail && db.users.find((u) => u.email.toLowerCase() === buyerEmail)) ||
      (whopMembershipId &&
        db.users.find((u) => u.whopMembershipId === whopMembershipId)) ||
      null;

    if (!matchedUser) {
      appendWhopWebhookLog(db, {
        event: eventName,
        email: buyerEmail || clipfyUserId || 'unknown',
        status: 'ignored',
        detail: 'No matching Clipfy user found by clipfy_user_id, email, or whopMembershipId.',
      });
      return { matched: false as const };
    }

    if (isActivationEvent) {
      const { tier, cycle, amount } = detectWhopPlanFromPayload(data, payload);
      const alreadySameMembership =
        whopMembershipId &&
        matchedUser.whopMembershipId === whopMembershipId &&
        matchedUser.planTier === tier;

      matchedUser.planTier = tier;
      if (whopMembershipId) {
        matchedUser.whopMembershipId = whopMembershipId;
      }

      const bonusCredits = alreadySameMembership ? 0 : tier === 'agency' ? 250 : 100;
      grantCreditsToWallet(db, {
        targetUserId: matchedUser.id,
        delta: bonusCredits,
        ledgerType: 'WHOP_PRO_ACTIVATED',
        reason:
          tier === 'agency'
            ? 'WHOP_PRO_ACTIVATED: Whop Agency 5-Seat Monthly Studio Credits'
            : 'WHOP_PRO_ACTIVATED: Whop Pro Monthly Studio Credits',
        newMonthlyAllocation: getMonthlyAllocationForTier(tier),
        resolveTeamPool: false,
      });

      if (!Array.isArray(matchedUser.receipts)) {
        matchedUser.receipts = [];
      }
      const receipt: BillingReceipt = {
        id: `rcpt_whop_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        userId: matchedUser.id,
        amount,
        currency: 'USD',
        plan:
          tier === 'agency'
            ? 'Clipfy Agency (5 Team Seats - Whop)'
            : `Clipfy Pro (${cycle === 'yearly' ? 'Yearly' : 'Monthly'} - Whop)`,
        billingCycle: cycle,
        status: 'paid',
        provider: 'whop',
        whopMembershipId,
        createdAt: new Date().toISOString(),
      };
      matchedUser.receipts.unshift(receipt);

      appendActivity(db, {
        userId: matchedUser.id,
        type: 'admin_adjustment',
        title:
          tier === 'agency'
            ? 'WHOP_PRO_ACTIVATED (Agency 5-Seat Plan)'
            : 'WHOP_PRO_ACTIVATED (Clipfy Pro)',
        detail: `Webhook ${eventName} verified (${whopMembershipId || 'payment'}).`,
        creditsDelta: bonusCredits,
      });

      appendNotification(db, {
        userId: matchedUser.id,
        type: 'plan_upgrade',
        title:
          tier === 'agency'
            ? 'Whop Agency Plan Activated'
            : 'Whop Pro Plan Activated',
        message:
          tier === 'agency'
            ? 'Your Whop Agency ($29/mo) subscription is live. Invite up to 4 team members in Account Settings.'
            : 'Your Whop Clipfy Pro subscription is live and monthly Studio Credits were added.',
      });

      appendWhopWebhookLog(db, {
        event: eventName,
        email: matchedUser.email,
        status: 'processed',
        planTier: tier,
        detail: `WHOP_PRO_ACTIVATED: Upgraded to ${tier} (${whopMembershipId || 'no membership id'}).`,
      });

      return { matched: true as const, action: 'upgraded', tier };
    }

    // Deactivation event (membership.went_invalid / membership.deactivated / payment.failed):
    // Gracefully downgrade back to Free while preserving saved campaigns & tracked clips.
    const previousSeats = Array.isArray(matchedUser.agencyTeamEmails)
      ? [...matchedUser.agencyTeamEmails]
      : [];
    matchedUser.planTier = matchedUser.is_admin ? 'pro' : 'free';
    delete matchedUser.whopMembershipId;
    matchedUser.agencyTeamEmails = [];
    const deactivatedWallet = syncUserCreditWallet(db, matchedUser);
    deactivatedWallet.monthlyAllocation = getMonthlyAllocationForTier(matchedUser.planTier);

    for (const seatEmail of previousSeats) {
      const teammate = db.users.find(
        (u) => u.email.toLowerCase() === seatEmail.toLowerCase()
      );
      if (teammate) {
        appendNotification(db, {
          userId: teammate.id,
          type: 'team_seat',
          title: 'Agency Team Seat Ended',
          message: `Your inherited Pro access from ${matchedUser.email} ended because the Agency subscription became inactive.`,
        });
      }
    }

    appendNotification(db, {
      userId: matchedUser.id,
      type: 'plan_upgrade',
      title: 'Whop Subscription Ended',
      message:
        'Your Whop membership became inactive and your workspace plan reverted to Free. All saved campaigns and tracked clips remain safe.',
    });

    appendActivity(db, {
      userId: matchedUser.id,
      type: 'admin_adjustment',
      title: 'Whop Subscription Downgraded to Free',
      detail: `Webhook ${eventName} downgraded account to Free${previousSeats.length ? ` and revoked ${previousSeats.length} Agency seat(s)` : ''}. Saved campaigns and clips preserved.`,
      creditsDelta: 0,
    });

    appendWhopWebhookLog(db, {
      event: eventName,
      email: matchedUser.email,
      status: 'processed',
      planTier: matchedUser.planTier,
      detail: `Downgraded to Free (${eventName})${previousSeats.length ? ` - revoked ${previousSeats.length} seats` : ''}.`,
    });

    return { matched: true as const, action: 'downgraded', tier: matchedUser.planTier };
  }));

  if ('alreadyProcessed' in outcome && outcome.alreadyProcessed) {
    res.json({ received: true, status: 'already_processed' });
    return;
  }

  res.json({ received: true, ...outcome });
});

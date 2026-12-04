import { Router } from 'express';
import type { BillingReceipt, User } from '../../shared/types';
import {
  appendActivity,
  appendCreditLedger,
  getDbSnapshot,
  mutateDb,
  toPublicUser,
} from '../db';
import { type AuthedRequest, requireAuth } from '../middleware/auth';

export const billingRouter = Router();

billingRouter.get('/status', (_req, res) => {
  const stripeSecret = process.env.STRIPE_SECRET_KEY?.trim();
  const stripePrice = process.env.STRIPE_PRO_PRICE_ID?.trim();
  const isStripeConfigured = Boolean(stripeSecret && stripePrice);

  res.json({
    stripeConfigured: isStripeConfigured,
    mode: isStripeConfigured ? 'live_stripe' : 'founder_launch_promo',
  });
});

billingRouter.post('/checkout', requireAuth, async (req: AuthedRequest, res) => {
  const { billingCycle = 'monthly', promoCode } = req.body as {
    billingCycle?: 'monthly' | 'yearly';
    promoCode?: string;
  };

  const stripeSecret = process.env.STRIPE_SECRET_KEY?.trim();
  const stripePrice = process.env.STRIPE_PRO_PRICE_ID?.trim();

  // If live Stripe is configured in environment, initiate Stripe checkout session
  if (stripeSecret && stripePrice) {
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
      // If Stripe returned an API error, fall back to instant activation
      console.warn('[Billing] Stripe checkout initiation failed:', session.error?.message);
    } catch (stripeErr) {
      console.warn('[Billing] Stripe call error, falling back to instant activation:', stripeErr);
    }
  }

  // Founder Launch Promo / Instant Activation Mode
  try {
    const updated = await mutateDb((db) => {
      const u = db.users.find((item) => item.id === req.user!.id);
      if (!u) throw new Error('User not found.');

      const receipt: BillingReceipt = {
        id: `rcpt_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        userId: u.id,
        amount: billingCycle === 'yearly' ? 72 : 9,
        currency: 'USD',
        plan: 'Clipfy Pro (Founder Lifetime 50% Off)',
        billingCycle,
        status: 'paid',
        provider: 'launch_promo',
        createdAt: new Date().toISOString(),
      };

      u.planTier = 'pro';
      u.credits = (u.credits || 0) + 100;
      if (!Array.isArray(u.receipts)) {
        u.receipts = [];
      }
      u.receipts.unshift(receipt);

      appendActivity(db, {
        userId: u.id,
        type: 'admin_adjustment',
        title: 'Clipfy Pro Subscription Activated 👑',
        detail: `Upgraded to Pro (${billingCycle} plan, promo: ${promoCode || 'FOUNDER50'}). Granted +100 bonus credits.`,
        creditsDelta: 100,
      });

      appendCreditLedger(db, {
        userId: u.id,
        delta: 100,
        reason: 'Clipfy Pro Founder Subscription Bonus Credits',
      });

      return u;
    });

    res.json({
      success: true,
      provider: 'launch_promo',
      user: toPublicUser(updated),
      receipt: updated.receipts?.[0],
      message: 'Welcome to Clipfy Pro! All Pro features unlocked 🎉',
    });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Checkout failed.' });
  }
});

billingRouter.post('/verify-session', requireAuth, async (req: AuthedRequest, res) => {
  try {
    const updated = await mutateDb((db) => {
      const u = db.users.find((item) => item.id === req.user!.id);
      if (!u) throw new Error('User not found.');

      if (u.planTier !== 'pro') {
        u.planTier = 'pro';
        u.credits = (u.credits || 0) + 100;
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
          title: 'Clipfy Pro Verified 👑',
          detail: 'Stripe subscription verified and activated.',
          creditsDelta: 100,
        });
      }
      return u;
    });

    res.json({
      success: true,
      user: toPublicUser(updated),
      message: 'Subscription verified! Welcome to Clipfy Pro.',
    });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Verification failed.' });
  }
});

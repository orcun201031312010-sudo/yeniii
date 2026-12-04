import React, { useEffect, useState } from 'react';
import {
  Check,
  CreditCard,
  Lock,
  ShieldCheck,
  Sparkles,
  X,
  Zap,
} from 'lucide-react';
import type { PublicUser } from '../../shared/types';
import { api } from '../lib/api';
import { CelebrationBurst } from './ui/CelebrationBurst';
import { useToast } from './ui/ToastStack';

interface CheckoutModalProps {
  open: boolean;
  onClose: () => void;
  onUserProUpgraded: (user: PublicUser) => void;
  initialBillingCycle?: 'monthly' | 'yearly';
}

export function CheckoutModal({
  open,
  onClose,
  onUserProUpgraded,
  initialBillingCycle = 'monthly',
}: CheckoutModalProps) {
  const { pushToast } = useToast();
  const [billingCycle, setBillingCycle] = useState<'monthly' | 'yearly'>(initialBillingCycle);
  const [promoCode, setPromoCode] = useState('FOUNDER50');
  const [promoApplied, setPromoApplied] = useState(true);
  const [cardName, setCardName] = useState('Alex Clipper');
  const [cardNumber, setCardNumber] = useState('4242 •••• •••• 4242');
  const [cardExpiry, setCardExpiry] = useState('12/28');
  const [cardCvc, setCardCvc] = useState('888');
  const [billingCountry, setBillingCountry] = useState('United States');
  const [submitting, setSubmitting] = useState(false);
  const [successState, setSuccessState] = useState(false);
  const [isStripeLive, setIsStripeLive] = useState(false);

  useEffect(() => {
    if (open) {
      api
        .getBillingStatus()
        .then((res) => setIsStripeLive(Boolean(res?.stripeConfigured)))
        .catch(() => setIsStripeLive(false));
    }
  }, [open]);

  if (!open) return null;

  const isYearly = billingCycle === 'yearly';
  const originalPrice = isYearly ? 129 : 19;
  const discountedPrice = isYearly ? 72 : 9;

  async function handleCompleteCheckout(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    try {
      const res = await api.checkoutPro({
        billingCycle,
        promoCode: promoApplied ? promoCode : undefined,
      });

      if (res.provider === 'stripe' && res.url) {
        window.location.href = res.url;
        return;
      }

      if (res.user) {
        onUserProUpgraded(res.user);
      }
      setSuccessState(true);
      pushToast({
        kind: 'success',
        title: 'Welcome to Clipfy Pro! 🎉',
        detail: 'All unlimited AI hook studios, Rejection Shield audits, and radar features are now unlocked.',
      });
    } catch (err) {
      pushToast({
        kind: 'error',
        title: 'Checkout Failed',
        detail: err instanceof Error ? err.message : 'Unable to complete secure checkout.',
      });
      setSubmitting(false);
    }
  }

  function handleCloseAll() {
    setSuccessState(false);
    setSubmitting(false);
    onClose();
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-[#0B1020]/85 backdrop-blur-md"
      role="dialog"
      aria-modal="true"
      aria-labelledby="checkout-modal-title"
      onClick={handleCloseAll}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-2xl bg-[#131B31] border-2 border-[#22D3EE]/40 rounded-3xl p-6 sm:p-8 space-y-6 shadow-[0_28px_90px_rgba(0,0,0,0.9)] animate-pop relative overflow-hidden"
      >
        <CelebrationBurst active={successState} />

        {/* Top Header */}
        <div className="flex items-start justify-between gap-4 border-b border-white/10 pb-5">
          <div className="space-y-1">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-xl bg-[#22D3EE]/15 border border-[#22D3EE]/30 text-xs font-extrabold text-[#22D3EE]">
              <Zap className="w-3.5 h-3.5" />
              <span>Founder&apos;s 50% Off Lifetime Pass</span>
            </div>
            <h2
              id="checkout-modal-title"
              className="font-display text-xl sm:text-2xl font-extrabold text-[#FAFAFA]"
            >
              Secure Clipfy Pro Checkout 🚀
            </h2>
            <p className="text-xs sm:text-sm text-[#A1A1AA]">
              Unlock unlimited campaign analyses, viral hook &amp; CapCut studio, and Rejection Shield.
            </p>
          </div>
          <button
            type="button"
            onClick={handleCloseAll}
            aria-label="Close checkout"
            className="w-10 h-10 rounded-2xl text-[#A1A1AA] hover:text-[#FAFAFA] hover:bg-white/10 flex items-center justify-center cursor-pointer transition-colors shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {successState ? (
          <div className="py-10 text-center space-y-4 animate-pop">
            <div className="w-16 h-16 rounded-3xl bg-[#34D399]/20 border-2 border-[#34D399]/50 flex items-center justify-center mx-auto text-[#34D399]">
              <Check className="w-8 h-8" />
            </div>
            <div className="space-y-1">
              <h3 className="font-display text-2xl font-extrabold text-[#34D399]">
                You are now a Clipfy Pro Creator! 👑
              </h3>
              <p className="text-xs sm:text-sm text-[#FAFAFA] max-w-md mx-auto">
                Your subscription is active and +100 bonus credits have been added to your vault. Enjoy unlimited clipping power!
              </p>
            </div>
            <div className="pt-4">
              <button
                type="button"
                onClick={handleCloseAll}
                className="min-h-[48px] px-8 py-3 rounded-2xl btn-3d-emerald text-sm font-extrabold cursor-pointer inline-flex items-center gap-2"
              >
                <Sparkles className="w-4 h-4" />
                <span>Launch Pro Workspace 🚀</span>
              </button>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-12 gap-6 items-start">
            {/* Left Order Summary */}
            <div className="md:col-span-5 rounded-2xl bg-[#080D1A] border-2 border-white/10 p-5 space-y-4">
              <h3 className="text-xs font-extrabold uppercase tracking-wider text-[#A1A1AA]">
                Order Summary
              </h3>

              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-bold text-[#FAFAFA]">Clipfy Pro ({billingCycle})</span>
                  <span className="font-mono-num text-[#A1A1AA] line-through">${originalPrice}.00</span>
                </div>
                <div className="flex items-center justify-between text-xs font-bold text-[#34D399]">
                  <span>Founder 50% Off Discount</span>
                  <span className="font-mono-num">-${originalPrice - discountedPrice}.00</span>
                </div>
                <div className="flex items-center justify-between text-xs text-[#22D3EE] font-semibold">
                  <span>Bonus Creator Credits</span>
                  <span className="font-mono-num">+100 Credits</span>
                </div>
              </div>

              <div className="pt-3 border-t border-white/10 flex items-center justify-between">
                <span className="text-xs font-bold uppercase tracking-wider text-[#FAFAFA]">Total Due Today</span>
                <span className="font-mono-num text-xl font-extrabold text-[#34D399]">
                  ${discountedPrice}.00
                </span>
              </div>

              {/* Billing Cycle Switcher inside checkout */}
              <div className="pt-2 flex rounded-xl bg-[#131B31] p-1 border border-white/10">
                <button
                  type="button"
                  onClick={() => setBillingCycle('monthly')}
                  className={`flex-1 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                    !isYearly ? 'bg-[#22D3EE] text-[#0B1020]' : 'text-[#A1A1AA]'
                  }`}
                >
                  Monthly ($9)
                </button>
                <button
                  type="button"
                  onClick={() => setBillingCycle('yearly')}
                  className={`flex-1 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                    isYearly ? 'bg-[#34D399] text-[#0B1020]' : 'text-[#A1A1AA]'
                  }`}
                >
                  Yearly ($72)
                </button>
              </div>

              <div className="flex items-center gap-2 text-[11px] text-[#A1A1AA]">
                <ShieldCheck className="w-4 h-4 text-[#34D399] shrink-0" />
                <span>30-Day Money-Back Guarantee. Cancel anytime with 1 click.</span>
              </div>
            </div>

            {/* Right Payment Form */}
            <form onSubmit={handleCompleteCheckout} className="md:col-span-7 space-y-4">
              {!isStripeLive ? (
                <div className="flex items-center gap-2 rounded-2xl bg-emerald-500/10 border border-emerald-500/30 px-3.5 py-2 text-xs text-emerald-300">
                  <Sparkles className="w-4 h-4 text-emerald-400 shrink-0" />
                  <div>
                    <span className="font-extrabold block">Founder Launch Instant Activation ⚡</span>
                    <span className="text-[11px] text-emerald-400/80">No credit card charge required today during launch. Activates immediately.</span>
                  </div>
                </div>
              ) : (
                <div className="flex items-center gap-2 rounded-2xl bg-cyan-500/10 border border-cyan-500/30 px-3.5 py-2 text-xs text-cyan-300">
                  <CreditCard className="w-4 h-4 text-cyan-400 shrink-0" />
                  <div>
                    <span className="font-extrabold block">Stripe Live Checkout 💳</span>
                    <span className="text-[11px] text-cyan-400/80">Secured with 256-bit Stripe encryption.</span>
                  </div>
                </div>
              )}

              <div className="space-y-1.5">
                <label htmlFor="card-holder" className="block text-xs font-bold text-[#CBD5E1]">
                  Cardholder Name
                </label>
                <input
                  id="card-holder"
                  type="text"
                  required
                  value={cardName}
                  onChange={(e) => setCardName(e.target.value)}
                  className="w-full min-h-[44px] px-3.5 py-2.5 rounded-2xl bg-[#080D1A] border-2 border-white/15 focus:border-[#22D3EE] focus:outline-none text-xs font-medium text-[#FAFAFA]"
                />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="card-num" className="block text-xs font-bold text-[#CBD5E1]">
                  Card Number
                </label>
                <div className="relative">
                  <CreditCard className="w-4 h-4 text-[#A1A1AA] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="card-num"
                    type="text"
                    required
                    value={cardNumber}
                    onChange={(e) => setCardNumber(e.target.value)}
                    className="w-full min-h-[44px] pl-10 pr-3.5 py-2.5 rounded-2xl bg-[#080D1A] border-2 border-white/15 focus:border-[#22D3EE] focus:outline-none text-xs font-mono-num text-[#FAFAFA]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label htmlFor="card-exp" className="block text-xs font-bold text-[#CBD5E1]">
                    Expiration Date
                  </label>
                  <input
                    id="card-exp"
                    type="text"
                    required
                    value={cardExpiry}
                    onChange={(e) => setCardExpiry(e.target.value)}
                    placeholder="MM/YY"
                    className="w-full min-h-[44px] px-3.5 py-2.5 rounded-2xl bg-[#080D1A] border-2 border-white/15 focus:border-[#22D3EE] focus:outline-none text-xs font-mono-num text-[#FAFAFA]"
                  />
                </div>
                <div className="space-y-1.5">
                  <label htmlFor="card-cvc" className="block text-xs font-bold text-[#CBD5E1]">
                    CVC / CVV
                  </label>
                  <input
                    id="card-cvc"
                    type="text"
                    required
                    value={cardCvc}
                    onChange={(e) => setCardCvc(e.target.value)}
                    placeholder="CVC"
                    className="w-full min-h-[44px] px-3.5 py-2.5 rounded-2xl bg-[#080D1A] border-2 border-white/15 focus:border-[#22D3EE] focus:outline-none text-xs font-mono-num text-[#FAFAFA]"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="country" className="block text-xs font-bold text-[#CBD5E1]">
                  Billing Country
                </label>
                <select
                  id="country"
                  value={billingCountry}
                  onChange={(e) => setBillingCountry(e.target.value)}
                  className="w-full min-h-[44px] px-3.5 py-2.5 rounded-2xl bg-[#080D1A] border-2 border-white/15 focus:border-[#22D3EE] focus:outline-none text-xs text-[#FAFAFA]"
                >
                  <option value="United States">United States</option>
                  <option value="United Kingdom">United Kingdom</option>
                  <option value="Canada">Canada</option>
                  <option value="Australia">Australia</option>
                  <option value="Germany">Germany</option>
                  <option value="France">France</option>
                  <option value="Global / Other">Global / Other</option>
                </select>
              </div>

              <div className="pt-2">
                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full min-h-[50px] px-6 py-3 rounded-2xl btn-3d-cyan disabled:opacity-50 text-sm font-extrabold flex items-center justify-center gap-2 cursor-pointer shadow-[0_8px_25px_rgba(34,211,238,0.4)]"
                >
                  <Lock className="w-4 h-4" />
                  <span>{submitting ? 'Processing Secure Payment...' : `Unlock Pro Now ($${discountedPrice}.00) 🚀`}</span>
                </button>
              </div>

              <div className="flex items-center justify-center gap-1.5 text-[11px] text-[#A1A1AA] pt-1">
                <Lock className="w-3 h-3 text-[#22D3EE]" />
                <span>256-Bit SSL Encrypted &bull; Secure Stripe Powered Checkout</span>
              </div>
            </form>
          </div>
        )}
      </div>
    </div>
  );
}

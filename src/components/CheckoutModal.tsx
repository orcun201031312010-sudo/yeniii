import React, { useEffect, useState } from 'react';
import {
  Check,
  CheckCircle2,
  CreditCard,
  ExternalLink,
  Lock,
  ShieldCheck,
  Tag,
  Users,
  X,
} from 'lucide-react';
import type { PromoValidationResult, PublicUser } from '../../shared/types';
import { api } from '../lib/api';
import { useToast } from './ui/ToastStack';
import { trackEvent } from '../utils/telemetry';

interface CheckoutModalProps {
  open: boolean;
  onClose: () => void;
  onUserProUpgraded: (user: PublicUser) => void;
  initialBillingCycle?: 'monthly' | 'yearly';
  initialPlan?: 'pro' | 'agency';
  user?: PublicUser | null;
}

export function CheckoutModal({
  open,
  onClose,
  onUserProUpgraded,
  initialBillingCycle = 'monthly',
  initialPlan = 'pro',
  user,
}: CheckoutModalProps) {
  const { pushToast } = useToast();
  const [selectedPlan, setSelectedPlan] = useState<'pro' | 'agency'>(initialPlan);
  const [billingCycle, setBillingCycle] = useState<'monthly' | 'yearly'>(initialBillingCycle);

  // Promo code state (server-validated)
  const [promoInput, setPromoInput] = useState('FOUNDING50');
  const [appliedPromo, setAppliedPromo] = useState('FOUNDING50');
  const [promoValidation, setPromoValidation] = useState<PromoValidationResult | null>(null);
  const [promoError, setPromoError] = useState<string | null>(null);
  const [validatingPromo, setValidatingPromo] = useState(false);

  // Clean Founding Launch billing fields
  const [cardName, setCardName] = useState('Alex Clipper');
  const [cardNumber, setCardNumber] = useState('4242 4242 4242 4242');
  const [cardExpiry, setCardExpiry] = useState('12/28');
  const [cardCvc, setCardCvc] = useState('888');
  const [billingCountry, setBillingCountry] = useState('United States');

  const [submitting, setSubmitting] = useState(false);
  const [successState, setSuccessState] = useState(false);
  const [whopUrls, setWhopUrls] = useState<{
    monthly: boolean;
    yearly: boolean;
    agency: boolean;
  }>({ monthly: false, yearly: false, agency: false });

  useEffect(() => {
    if (open) {
      setSelectedPlan(initialPlan);
      setBillingCycle(initialPlan === 'agency' ? 'monthly' : initialBillingCycle);
      setSuccessState(false);
      setSubmitting(false);
      setPromoInput('FOUNDING50');
      setAppliedPromo('FOUNDING50');
      setPromoValidation(null);
      setPromoError(null);
      if (user?.name) {
        setCardName(user.name);
      }
      api
        .getBillingStatus()
        .then((res) => {
          if (res?.whopUrls) {
            setWhopUrls(res.whopUrls);
          }
        })
        .catch(() => {
          setWhopUrls({ monthly: false, yearly: false, agency: false });
        });
    }
  }, [open, initialBillingCycle, initialPlan, user?.name]);

  useEffect(() => {
    if (!open || !appliedPromo) {
      if (!appliedPromo) setPromoValidation(null);
      return;
    }
    let cancelled = false;
    api
      .validatePromo({
        code: appliedPromo,
        plan: selectedPlan,
        billingCycle: selectedPlan === 'agency' ? 'monthly' : billingCycle,
      })
      .then((res) => {
        if (cancelled) return;
        if (res.valid) {
          setPromoValidation(res);
          setPromoError(null);
        } else {
          setPromoValidation(null);
          setAppliedPromo('');
          setPromoError(res.message);
        }
      })
      .catch(() => {
        // Keep fallback calculation if unauthenticated or transient error
      });
    return () => {
      cancelled = true;
    };
  }, [open, appliedPromo, selectedPlan, billingCycle]);

  if (!open) return null;

  const isAgency = selectedPlan === 'agency';
  const isYearly = !isAgency && billingCycle === 'yearly';

  const fallbackListPrice = isAgency ? 59 : isYearly ? 129 : 19;
  const fallbackDiscounted = isAgency ? 29 : isYearly ? 72 : 9;

  const originalPrice = promoValidation?.originalPrice ?? fallbackListPrice;
  const discountedPrice = appliedPromo
    ? promoValidation?.discountedPrice ?? fallbackDiscounted
    : fallbackListPrice;
  const savingsAmount = Number((originalPrice - discountedPrice).toFixed(2));
  const periodLabel = isYearly ? '/yr' : '/mo';

  const isWhopActiveForSelection = isAgency
    ? whopUrls.agency
    : isYearly
    ? whopUrls.yearly
    : whopUrls.monthly;

  async function handleApplyPromo() {
    const cleaned = promoInput.trim().toUpperCase();
    if (!cleaned) {
      setAppliedPromo('');
      setPromoValidation(null);
      setPromoError(null);
      return;
    }
    setValidatingPromo(true);
    setPromoError(null);
    try {
      const res = await api.validatePromo({
        code: cleaned,
        plan: selectedPlan,
        billingCycle: isAgency ? 'monthly' : billingCycle,
      });
      if (res.valid) {
        setAppliedPromo(res.code);
        setPromoValidation(res);
        setPromoError(null);
      } else {
        setAppliedPromo('');
        setPromoValidation(null);
        setPromoError(res.message);
      }
    } catch (err) {
      setPromoError(err instanceof Error ? err.message : 'Unable to validate promo code.');
    } finally {
      setValidatingPromo(false);
    }
  }

  async function handleCompleteCheckout(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    trackEvent('pro_checkout_clicked', {
      page: '/checkout',
      metadata: {
        source: 'checkout_submit',
        cycle: isAgency ? 'monthly' : billingCycle,
        plan: selectedPlan,
      },
    });
    try {
      const res = await api.checkoutPro({
        billingCycle: isAgency ? 'monthly' : billingCycle,
        plan: selectedPlan,
        promoCode: appliedPromo || undefined,
      });

      if ((res.provider === 'whop' || res.provider === 'stripe') && res.url) {
        window.location.href = res.url;
        return;
      }

      if (res.user) {
        onUserProUpgraded(res.user);
      }
      setSuccessState(true);
      setSubmitting(false);
      pushToast({
        kind: 'success',
        title: isAgency ? 'Clipfy Agency Activated' : 'Clipfy Pro Activated',
        detail: isAgency
          ? '5 team seats and full workspace capabilities are now unlocked.'
          : 'Unlimited campaign audits, AI Hook Studio, and Rejection Shield are unlocked.',
      });
    } catch (err) {
      pushToast({
        kind: 'error',
        title: 'Checkout Failed',
        detail: err instanceof Error ? err.message : 'Unable to complete checkout.',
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
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/75 backdrop-blur-md"
      role="dialog"
      aria-modal="true"
      aria-labelledby="checkout-modal-title"
      onClick={handleCloseAll}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-2xl bg-[#111113] border border-zinc-800 rounded-xl p-6 sm:p-7 space-y-5 shadow-[inset_0_1px_0_0_rgba(255,255,255,0.06),0_28px_90px_rgba(0,0,0,0.9)] animate-studio-modal relative overflow-y-auto max-h-[92vh]"
      >
        {/* Top Header */}
        <div className="flex items-start justify-between gap-4 border-b border-zinc-800/80 pb-4">
          <div className="space-y-1">
            <div className="text-xs font-medium text-zinc-400">
              {isAgency ? 'Clipfy Agency — 5 Team Seats' : 'Founding Access Checkout'}
            </div>
            <h2
              id="checkout-modal-title"
              className="text-xl font-semibold text-zinc-50 tracking-tight"
            >
              {isAgency ? 'Activate Clipfy Agency' : 'Activate Clipfy Pro'}
            </h2>
          </div>
          <button
            type="button"
            onClick={handleCloseAll}
            aria-label="Close checkout"
            className="w-8 h-8 rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800 flex items-center justify-center cursor-pointer transition-colors shrink-0"
          >
            <X className="w-4 h-4" strokeWidth={1.75} />
          </button>
        </div>

        {successState ? (
          <div className="py-8 px-4 rounded-xl bg-[#09090B] border border-zinc-800 text-center space-y-4 animate-studio-enter">
            <div className="w-11 h-11 rounded-lg bg-emerald-500/10 border border-emerald-500/25 flex items-center justify-center mx-auto text-emerald-400">
              <CheckCircle2 className="w-6 h-6" strokeWidth={1.75} />
            </div>
            <div className="space-y-1.5">
              <h3 className="text-lg font-semibold text-zinc-50 tracking-tight">
                {isAgency ? 'Clipfy Agency Verified & Active' : 'Clipfy Pro Verified & Active'}
              </h3>
              <p className="text-xs sm:text-sm text-zinc-400 max-w-md mx-auto leading-relaxed">
                {user?.email ? `Account ${user.email} has been upgraded.` : 'Your workspace has been upgraded.'}{' '}
                {isAgency
                  ? 'You can invite up to 4 team clippers from Account Settings immediately.'
                  : 'Unlimited brief auditing, YouTube Timestamp Finder, and Rejection Shield are unlocked.'}
              </p>
            </div>
            <div className="pt-2">
              <button
                type="button"
                onClick={handleCloseAll}
                className="h-10 px-6 rounded-lg bg-zinc-100 text-zinc-950 hover:bg-white text-xs sm:text-sm font-medium shadow-sm cursor-pointer inline-flex items-center gap-2 transition-colors"
              >
                <span>{isAgency ? 'Return to Agency Workspace' : 'Return to Pro Workspace'}</span>
              </button>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-12 gap-5 items-start">
            {/* Left Column: Order Summary & Plan Switcher */}
            <div className="md:col-span-5 rounded-xl bg-[#09090B] border border-zinc-800 p-4 sm:p-5 space-y-4">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-zinc-200">
                  {isAgency ? 'Clipfy Agency' : 'Clipfy Pro'}
                </span>
                <span className="text-[11px] font-medium text-zinc-400 inline-flex items-center gap-1">
                  {isAgency && <Users className="w-3 h-3" strokeWidth={1.75} />}
                  <span>{isAgency ? '5 Seats' : isYearly ? 'Yearly' : 'Monthly'}</span>
                </span>
              </div>

              {/* Inline Plan & Billing Cycle Switcher */}
              <div className="space-y-2">
                <div className="inline-flex w-full rounded-lg bg-[#111113] p-1 border border-zinc-800">
                  <button
                    type="button"
                    onClick={() => setSelectedPlan('pro')}
                    className={`flex-1 py-1.5 rounded-md text-[11px] font-medium transition-colors cursor-pointer ${
                      !isAgency ? 'bg-zinc-800 text-zinc-100' : 'text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    Pro ($9/mo)
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedPlan('agency');
                      setBillingCycle('monthly');
                    }}
                    className={`flex-1 py-1.5 rounded-md text-[11px] font-medium transition-colors cursor-pointer ${
                      isAgency ? 'bg-zinc-800 text-zinc-100' : 'text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    Agency ($29)
                  </button>
                </div>

                {!isAgency && (
                  <div className="inline-flex w-full rounded-lg bg-[#111113] p-1 border border-zinc-800">
                    <button
                      type="button"
                      onClick={() => setBillingCycle('monthly')}
                      className={`flex-1 py-1.5 rounded-md text-[11px] font-medium transition-colors cursor-pointer ${
                        !isYearly ? 'bg-zinc-800 text-zinc-100' : 'text-zinc-400 hover:text-zinc-200'
                      }`}
                    >
                      Monthly
                    </button>
                    <button
                      type="button"
                      onClick={() => setBillingCycle('yearly')}
                      className={`flex-1 py-1.5 rounded-md text-[11px] font-medium transition-colors cursor-pointer ${
                        isYearly ? 'bg-zinc-800 text-zinc-100' : 'text-zinc-400 hover:text-zinc-200'
                      }`}
                    >
                      Yearly (-33%)
                    </button>
                  </div>
                )}
              </div>

              {/* Itemized Breakdown */}
              <div className="space-y-2.5 text-xs pt-2 border-t border-zinc-800/80">
                <div className="flex items-center justify-between">
                  <span className="text-zinc-400">Subtotal</span>
                  <span className="font-mono-num text-zinc-300">
                    ${originalPrice.toFixed(2)}{periodLabel}
                  </span>
                </div>
                {appliedPromo && savingsAmount > 0 ? (
                  <div className="flex items-center justify-between text-emerald-400 font-medium">
                    <span>
                      {appliedPromo} ({promoValidation?.discountPercent ?? 50}% off)
                    </span>
                    <span className="font-mono-num">
                      -${savingsAmount.toFixed(2)}{periodLabel}
                    </span>
                  </div>
                ) : (
                  <div className="flex items-center justify-between text-zinc-500">
                    <span>Promo Discount</span>
                    <span className="font-mono-num">$0.00</span>
                  </div>
                )}
                {isAgency && (
                  <div className="flex items-center justify-between text-zinc-400">
                    <span>Seat Allocation</span>
                    <span className="font-mono-num text-zinc-200">1 Owner + 4 Clippers</span>
                  </div>
                )}
              </div>

              <div className="pt-3 border-t border-zinc-800/80 flex items-center justify-between">
                <span className="text-xs font-medium text-zinc-200">Total due today</span>
                <span className="font-mono-num text-xl font-semibold text-zinc-50">
                  ${discountedPrice.toFixed(2)}
                </span>
              </div>

              {/* Dynamic Promo Code Input */}
              <div className="pt-2 border-t border-zinc-800/80 space-y-1.5">
                <div className="flex items-center justify-between">
                  <label htmlFor="checkout-promo" className="block text-[11px] text-zinc-400">
                    Promo Code
                  </label>
                  {appliedPromo && (
                    <button
                      type="button"
                      onClick={() => {
                        setPromoInput('');
                        setAppliedPromo('');
                        setPromoValidation(null);
                        setPromoError(null);
                      }}
                      className="text-[11px] text-zinc-500 hover:text-zinc-300 cursor-pointer"
                    >
                      Remove
                    </button>
                  )}
                </div>
                <div className="flex gap-1.5">
                  <div className="relative flex-1">
                    <Tag
                      className="w-3.5 h-3.5 text-zinc-500 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
                      strokeWidth={1.75}
                    />
                    <input
                      id="checkout-promo"
                      type="text"
                      value={promoInput}
                      onChange={(e) => setPromoInput(e.target.value)}
                      placeholder="FOUNDING50"
                      className="w-full h-8 pl-8 pr-2.5 rounded-lg bg-[#111113] border border-zinc-800 focus:border-zinc-600 focus:outline-none text-xs font-code text-zinc-100 uppercase"
                    />
                  </div>
                  <button
                    type="button"
                    disabled={validatingPromo}
                    onClick={() => void handleApplyPromo()}
                    className="h-8 px-3 rounded-lg bg-[#18181B] border border-zinc-700 hover:border-zinc-500 disabled:opacity-50 text-xs font-medium text-zinc-200 cursor-pointer transition-colors"
                  >
                    {validatingPromo ? 'Checking...' : 'Apply'}
                  </button>
                </div>
                {promoError && (
                  <p className="text-[11px] text-rose-400">{promoError}</p>
                )}
                {!promoError && promoValidation?.valid && (
                  <p className="text-[11px] text-emerald-400">{promoValidation.message}</p>
                )}
              </div>
            </div>

            {/* Right Column: Whop Checkout / Founding Launch Access */}
            <form onSubmit={handleCompleteCheckout} className="md:col-span-7 space-y-4">
              {isWhopActiveForSelection ? (
                <div className="rounded-xl bg-[#09090B] border border-zinc-800 p-5 space-y-5">
                  <div className="space-y-2">
                    <div className="text-xs font-medium text-zinc-100">Whop Verified Checkout</div>
                    <p className="text-xs text-zinc-400 leading-relaxed">
                      Instant activation via Whop. Pay with card or Whop balance. Your Clipfy account email
                      {user?.email ? ` (${user.email})` : ''} is pre-linked for automatic webhook unlock.
                    </p>
                  </div>

                  {user?.email && (
                    <div className="rounded-lg bg-[#111113] border border-zinc-800/80 px-3.5 py-2.5 flex items-center justify-between text-xs">
                      <span className="text-zinc-400">Account Email</span>
                      <span className="font-code text-zinc-100 truncate max-w-[200px]">{user.email}</span>
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={submitting}
                    className="w-full h-11 px-5 rounded-lg bg-zinc-100 text-zinc-950 hover:bg-white disabled:opacity-50 text-xs sm:text-sm font-medium inline-flex items-center justify-center gap-2 shadow-sm cursor-pointer transition-colors"
                  >
                    <span>
                      {submitting ? 'Redirecting to Whop...' : 'Continue to Whop Checkout'}
                    </span>
                    <ExternalLink className="w-4 h-4" strokeWidth={1.75} />
                  </button>
                </div>
              ) : (
                <div className="rounded-xl bg-[#09090B] border border-zinc-800 p-4 sm:p-5 space-y-4">
                  <div className="flex items-start justify-between gap-3 border-b border-zinc-800/80 pb-3">
                    <div className="space-y-0.5">
                      <div className="text-xs font-medium text-zinc-100">Founding Launch Access</div>
                      <p className="text-[11px] text-zinc-400">
                        Confirm account details to activate your {isAgency ? 'Agency' : 'Pro'} workspace immediately.
                      </p>
                    </div>
                    <span className="px-2 py-0.5 rounded bg-emerald-500/10 border border-emerald-500/25 text-[10px] font-medium text-emerald-400 shrink-0">
                      Instant Unlock
                    </span>
                  </div>

                  {user?.email && (
                    <div className="rounded-lg bg-[#111113] border border-zinc-800/80 px-3 py-2 flex items-center justify-between text-xs">
                      <span className="text-zinc-400">Account Email</span>
                      <span className="font-code text-zinc-100 truncate max-w-[210px]">
                        {user.email}
                      </span>
                    </div>
                  )}

                  <div className="space-y-1.5">
                    <label htmlFor="card-holder" className="block text-xs font-medium text-zinc-300">
                      Cardholder Name
                    </label>
                    <input
                      id="card-holder"
                      type="text"
                      required
                      value={cardName}
                      onChange={(e) => setCardName(e.target.value)}
                      className="w-full h-9 px-3 rounded-lg bg-[#111113] border border-zinc-800 focus:border-zinc-500 focus:outline-none text-xs text-zinc-100 transition-colors"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <label htmlFor="card-num" className="block text-xs font-medium text-zinc-300">
                      Card Number
                    </label>
                    <div className="relative">
                      <CreditCard
                        className="w-4 h-4 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                        strokeWidth={1.75}
                      />
                      <input
                        id="card-num"
                        type="text"
                        required
                        value={cardNumber}
                        onChange={(e) => setCardNumber(e.target.value)}
                        className="w-full h-9 pl-9 pr-3 rounded-lg bg-[#111113] border border-zinc-800 focus:border-zinc-500 focus:outline-none text-xs font-mono-num text-zinc-100 transition-colors"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1.5">
                      <label htmlFor="card-exp" className="block text-xs font-medium text-zinc-300">
                        Expiration
                      </label>
                      <input
                        id="card-exp"
                        type="text"
                        required
                        value={cardExpiry}
                        onChange={(e) => setCardExpiry(e.target.value)}
                        placeholder="MM/YY"
                        className="w-full h-9 px-3 rounded-lg bg-[#111113] border border-zinc-800 focus:border-zinc-500 focus:outline-none text-xs font-mono-num text-zinc-100 transition-colors"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <label htmlFor="card-cvc" className="block text-xs font-medium text-zinc-300">
                        CVC
                      </label>
                      <input
                        id="card-cvc"
                        type="text"
                        required
                        value={cardCvc}
                        onChange={(e) => setCardCvc(e.target.value)}
                        placeholder="CVC"
                        className="w-full h-9 px-3 rounded-lg bg-[#111113] border border-zinc-800 focus:border-zinc-500 focus:outline-none text-xs font-mono-num text-zinc-100 transition-colors"
                      />
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <label htmlFor="country" className="block text-xs font-medium text-zinc-300">
                      Billing Country
                    </label>
                    <select
                      id="country"
                      value={billingCountry}
                      onChange={(e) => setBillingCountry(e.target.value)}
                      className="w-full h-9 px-3 rounded-lg bg-[#111113] border border-zinc-800 focus:border-zinc-500 focus:outline-none text-xs text-zinc-100 transition-colors"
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

                  <button
                    type="submit"
                    disabled={submitting}
                    className="w-full h-10 px-5 rounded-lg bg-zinc-100 text-zinc-950 hover:bg-white disabled:opacity-50 text-xs sm:text-sm font-medium inline-flex items-center justify-center gap-2 shadow-sm cursor-pointer transition-colors"
                  >
                    <Lock className="w-3.5 h-3.5" strokeWidth={1.75} />
                    <span>
                      {submitting
                        ? 'Activating Access...'
                        : isAgency
                        ? 'Activate Agency Access'
                        : 'Activate Pro Access'}
                    </span>
                  </button>
                </div>
              )}
            </form>
          </div>
        )}

        {/* Subtle Bottom Trust Bar */}
        <div className="pt-2 border-t border-zinc-800/80 flex items-center justify-center gap-2 text-xs text-zinc-500">
          <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" strokeWidth={1.75} />
          <span>Cancel anytime in one click &middot; Instant workspace unlock</span>
        </div>
      </div>
    </div>
  );
}

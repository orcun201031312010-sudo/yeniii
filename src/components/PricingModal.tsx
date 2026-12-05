import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  BadgeCheck,
  Check,
  Clock,
  Minus,
  RotateCcw,
  ShieldCheck,
  Users,
  X,
} from 'lucide-react';
import {
  AnimatedStrikethroughPrice,
  OdometerPrice,
  TiltSpotlightCard,
} from './MotionPrimitives';
import { formatLaunchCountdown, getOrInitLaunchWindowEndMs } from '../lib/growthPack';
import { trackEvent } from '../utils/telemetry';

interface PricingModalProps {
  open: boolean;
  onClose: () => void;
  onSelectPlan: (billingCycle: 'monthly' | 'yearly', plan?: 'pro' | 'agency') => void;
}

export function PricingModal({ open, onClose, onSelectPlan }: PricingModalProps) {
  const [billingCycle, setBillingCycle] = useState<'monthly' | 'yearly'>('monthly');
  const [pricesRevealed, setPricesRevealed] = useState(false);
  const [launchWindowEndMs, setLaunchWindowEndMs] = useState<number>(() =>
    getOrInitLaunchWindowEndMs()
  );
  const [countdownNowMs, setCountdownNowMs] = useState<number>(() => Date.now());

  const billingPillRef = useRef<HTMLDivElement>(null);
  const monthlyBtnRef = useRef<HTMLButtonElement>(null);
  const yearlyBtnRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) {
      setPricesRevealed(false);
      return;
    }
    const raf = window.requestAnimationFrame(() => {
      setPricesRevealed(true);
    });
    return () => window.cancelAnimationFrame(raf);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const timer = window.setInterval(() => {
      const now = Date.now();
      if (now >= launchWindowEndMs) {
        setLaunchWindowEndMs(getOrInitLaunchWindowEndMs(now));
      }
      setCountdownNowMs(now);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [open, launchWindowEndMs]);

  useEffect(() => {
    if (!open) return;
    const updatePill = () => {
      const pill = billingPillRef.current;
      const btn = billingCycle === 'yearly' ? yearlyBtnRef.current : monthlyBtnRef.current;
      if (!pill || !btn) return;
      pill.style.setProperty('--pill-x', `${btn.offsetLeft}px`);
      pill.style.setProperty('--pill-w', `${btn.offsetWidth}px`);
    };
    const raf = window.requestAnimationFrame(updatePill);
    window.addEventListener('resize', updatePill);
    return () => {
      window.cancelAnimationFrame(raf);
      window.removeEventListener('resize', updatePill);
    };
  }, [billingCycle, open]);

  if (!open) return null;

  const isYearly = billingCycle === 'yearly';
  const remainingSeconds = Math.max(
    0,
    Math.floor((launchWindowEndMs - countdownNowMs) / 1000)
  );
  const countdownText = formatLaunchCountdown(remainingSeconds);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/75 backdrop-blur-md"
      role="dialog"
      aria-modal="true"
      aria-labelledby="pricing-modal-title"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="relative w-full max-w-5xl bg-[#111113] border border-white/[0.08] rounded-xl p-6 sm:p-8 space-y-6 shadow-[inset_0_1px_0_0_rgba(255,255,255,0.06),0_28px_90px_rgba(0,0,0,0.9)] animate-studio-modal overflow-y-auto overflow-x-hidden max-h-[92vh]"
      >
        {/* Subtle 3D Studio Backdrop */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 h-[360px] overflow-hidden"
        >
          <div className="absolute inset-0 bg-[radial-gradient(ellipse_62%_50%_at_50%_0%,rgba(16,185,129,0.10),transparent_72%)]" />
          <div className="pricing-perspective-grid absolute inset-x-[-10%] top-0 h-[340px] opacity-60" />
        </div>

        {/* Header */}
        <div className="relative z-10 flex items-start justify-between gap-4 border-b border-zinc-800/80 pb-5">
          <div className="space-y-1">
            <div className="text-xs font-medium text-emerald-400">
              Founding Rate Lock — Lock in $9/mo before standard $19/mo public pricing activates
            </div>
            <h2
              id="pricing-modal-title"
              className="text-xl sm:text-2xl font-semibold text-zinc-50 tracking-tight"
            >
              Upgrade Your Clipping Workspace
            </h2>
            <p className="text-xs sm:text-sm text-zinc-400">
              Scale campaign audits, AI Hook &amp; Winner X-Ray workflows, and 5-seat team pools with Whop Verified Checkout.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close pricing modal"
            className="w-8 h-8 rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800 flex items-center justify-center cursor-pointer transition-colors shrink-0"
          >
            <X className="w-4 h-4" strokeWidth={1.75} />
          </button>
        </div>

        {/* Pulsing Launch Window Urgency Strip */}
        <div className="relative z-10 bg-[#111113] border border-emerald-500/30 rounded-2xl px-5 py-3.5 flex flex-col sm:flex-row items-center justify-between gap-3">
          <div className="flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-3 text-center sm:text-left">
            <span className="inline-flex items-center justify-center gap-2 px-2.5 py-1 rounded-md bg-emerald-500/15 border border-emerald-500/35 text-[11px] font-mono-num font-semibold tracking-wide text-emerald-300 self-center sm:self-auto shrink-0">
              <span className="relative flex h-2 w-2 shrink-0" aria-hidden="true">
                <span className="absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75 animate-ping" />
                <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-400" />
              </span>
              <span>FOUNDING RATE LOCK ACTIVE</span>
            </span>
            <p className="text-xs text-zinc-300">
              Lock in $9/mo for life before standard $19/mo public pricing activates.
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2 shrink-0">
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[#09090B] border border-zinc-800 text-xs font-mono-num tabular-nums font-medium text-emerald-300">
              <Clock className="w-3.5 h-3.5 text-emerald-400 shrink-0" strokeWidth={1.75} />
              <span>{countdownText}</span>
            </span>
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-emerald-500/10 border border-emerald-500/25 text-[11px] font-medium text-emerald-300">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-400 shrink-0" strokeWidth={1.75} />
              <span>1-Clip Break-Even Guarantee</span>
            </span>
          </div>
        </div>

        {/* Animated Sliding Billing Switcher */}
        <div className="relative z-10 flex justify-center">
          <div
            role="tablist"
            aria-label="Billing cycle"
            className="relative inline-flex items-center rounded-lg bg-[#09090B] p-1 border border-zinc-800 shadow-[inset_0_1px_0_0_rgba(255,255,255,0.05)]"
          >
            <div
              ref={billingPillRef}
              aria-hidden="true"
              className="studio-sliding-pill pointer-events-none absolute top-1 bottom-1 left-0 rounded-md bg-zinc-800 shadow-sm transition-transform duration-300 ease-out"
            />
            <button
              ref={monthlyBtnRef}
              type="button"
              role="tab"
              aria-selected={!isYearly}
              onClick={() => setBillingCycle('monthly')}
              className={`relative z-10 px-4 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                !isYearly ? 'text-zinc-100' : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              Monthly
            </button>
            <button
              ref={yearlyBtnRef}
              type="button"
              role="tab"
              aria-selected={isYearly}
              onClick={() => setBillingCycle('yearly')}
              className={`relative z-10 px-4 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer inline-flex items-center gap-2 whitespace-nowrap shrink-0 ${
                isYearly ? 'text-zinc-100' : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              <span>Yearly</span>
              <span className="text-[11px] font-medium text-emerald-400 drop-shadow-[0_0_8px_rgba(52,211,153,0.45)]">
                Save 33%
              </span>
            </button>
          </div>
        </div>

        {/* 3-Tier Architectural 3D Tilt Plans Grid */}
        <div className="relative z-10 grid grid-cols-1 md:grid-cols-3 gap-4 items-stretch pt-1">
          {/* Starter Plan */}
          <TiltSpotlightCard
            tone="neutral"
            maxTiltDeg={4}
            className="group/card rounded-xl bg-[#09090B] border border-white/[0.08] p-6 animate-row-stagger [animation-delay:0ms]"
          >
            <div className="h-full flex flex-col justify-between space-y-6">
              <div className="space-y-4">
                <div className="space-y-1">
                  <span className="text-xs font-medium text-zinc-400">Starter</span>
                  <div className="text-3xl font-semibold font-mono-num text-zinc-100 flex items-baseline gap-1.5">
                    <OdometerPrice
                      value={0}
                      prefix="$"
                      active={pricesRevealed}
                      cycleKey={billingCycle}
                      emeraldFlash={false}
                    />
                    <span className="text-xs font-normal text-zinc-500">/ forever</span>
                  </div>
                  <p className="text-xs text-zinc-400">
                    For clippers auditing initial campaign briefs and testing compliance.
                  </p>
                </div>

                <ul className="space-y-2.5 text-xs border-t border-zinc-800/80 pt-4">
                  <li className="flex items-center gap-2 text-zinc-200 transition-colors group-hover/card:text-white">
                    <Check
                      className="w-4 h-4 text-emerald-400 shrink-0 transition-all group-hover/card:drop-shadow-[0_0_6px_rgba(52,211,153,0.6)]"
                      strokeWidth={1.75}
                    />
                    <span>3 campaign analyses per day</span>
                  </li>
                  <li className="flex items-center gap-2 text-zinc-200 transition-colors group-hover/card:text-white">
                    <Check
                      className="w-4 h-4 text-emerald-400 shrink-0 transition-all group-hover/card:drop-shadow-[0_0_6px_rgba(52,211,153,0.6)]"
                      strokeWidth={1.75}
                    />
                    <span>Top 5 Viral Videos &amp; Start-Date Filter</span>
                  </li>
                  <li className="flex items-center gap-2 text-zinc-200 transition-colors group-hover/card:text-white">
                    <Check
                      className="w-4 h-4 text-emerald-400 shrink-0 transition-all group-hover/card:drop-shadow-[0_0_6px_rgba(52,211,153,0.6)]"
                      strokeWidth={1.75}
                    />
                    <span>Track up to 3 clips in My Clips</span>
                  </li>
                  <li className="flex items-center gap-2 text-zinc-500">
                    <Minus className="w-4 h-4 text-zinc-600 shrink-0" strokeWidth={1.75} />
                    <span>AI Hook Studio &amp; YouTube Timestamps</span>
                  </li>
                  <li className="flex items-center gap-2 text-zinc-500">
                    <Minus className="w-4 h-4 text-zinc-600 shrink-0" strokeWidth={1.75} />
                    <span>5-seat team pool &amp; CSV payout exports</span>
                  </li>
                </ul>
              </div>

              <button
                type="button"
                onClick={onClose}
                className="w-full h-10 px-4 rounded-lg bg-[#18181B] border border-zinc-800 hover:border-zinc-700 text-xs font-medium text-zinc-200 cursor-pointer transition-colors"
              >
                Current Free Plan
              </button>
            </div>
          </TiltSpotlightCard>

          {/* Elevated Flagship Clipfy Pro Plan with Perimeter Beam */}
          <TiltSpotlightCard
            tone="emerald"
            maxTiltDeg={4.5}
            className="group/card relative rounded-xl bg-gradient-to-b from-zinc-800/60 via-[#131317] to-[#111113] border border-emerald-500/35 p-6 md:-translate-y-2 shadow-[inset_0_1px_0_0_rgba(255,255,255,0.14),0_28px_70px_rgba(16,185,129,0.14)] animate-row-stagger [animation-delay:80ms]"
          >
            <div className="pointer-events-none absolute inset-0 rounded-[inherit] overflow-hidden">
              <div aria-hidden="true" className="pricing-pro-beam" />
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-emerald-400 to-transparent animate-pro-glow"
              />
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-6 -top-12 h-24 rounded-full bg-emerald-500/20 blur-2xl animate-pro-glow"
              />
            </div>

            <div className="relative h-full flex flex-col justify-between space-y-6">
              <div className="space-y-4">
                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-zinc-100">Clipfy Pro</span>
                    <span className="px-2 py-0.5 rounded-md bg-emerald-500/15 border border-emerald-500/35 text-[10px] font-mono-num font-semibold tracking-wide text-emerald-300">
                      MOST POPULAR &middot; LIFETIME PRICE LOCK
                    </span>
                  </div>
                  <div className="flex items-baseline gap-2 pt-0.5">
                    <span className="text-3xl font-semibold font-mono-num text-zinc-50">
                      <OdometerPrice
                        value={isYearly ? 6 : 9}
                        prefix="$"
                        active={pricesRevealed}
                        cycleKey={billingCycle}
                      />
                    </span>
                    <AnimatedStrikethroughPrice
                      text={`$${isYearly ? '12' : '19'}/mo`}
                      active={pricesRevealed}
                      cycleKey={billingCycle}
                      className="text-xs"
                    />
                    <span className="text-xs text-zinc-400">
                      / month {isYearly ? '(billed $72/yr)' : ''}
                    </span>
                  </div>
                  <div className="text-xs font-medium text-emerald-400">
                    Pays for itself with a single 4,500-view clip
                  </div>
                  <p className="text-xs text-zinc-400 pt-0.5">
                    For solo clippers running full daily volume across campaigns.
                  </p>
                </div>

                <ul className="space-y-2.5 text-xs border-t border-zinc-800/80 pt-4">
                  <li className="flex items-center gap-2 text-zinc-100 transition-colors group-hover/card:text-white">
                    <Check
                      className="w-4 h-4 text-emerald-400 shrink-0 transition-all group-hover/card:drop-shadow-[0_0_6px_rgba(52,211,153,0.75)]"
                      strokeWidth={1.75}
                    />
                    <span>Unlimited campaign &amp; Google Doc analyses</span>
                  </li>
                  <li className="flex items-center gap-2 text-zinc-100 transition-colors group-hover/card:text-white">
                    <Check
                      className="w-4 h-4 text-emerald-400 shrink-0 transition-all group-hover/card:drop-shadow-[0_0_6px_rgba(52,211,153,0.75)]"
                      strokeWidth={1.75}
                    />
                    <span>AI Hook, Winner X-Ray &amp; CapCut Studio</span>
                  </li>
                  <li className="flex items-center gap-2 text-zinc-100 transition-colors group-hover/card:text-white">
                    <Check
                      className="w-4 h-4 text-emerald-400 shrink-0 transition-all group-hover/card:drop-shadow-[0_0_6px_rgba(52,211,153,0.75)]"
                      strokeWidth={1.75}
                    />
                    <span>YouTube Channel Auto-Sync &amp; Timestamps</span>
                  </li>
                  <li className="flex items-center gap-2 text-zinc-100 transition-colors group-hover/card:text-white">
                    <Check
                      className="w-4 h-4 text-emerald-400 shrink-0 transition-all group-hover/card:drop-shadow-[0_0_6px_rgba(52,211,153,0.75)]"
                      strokeWidth={1.75}
                    />
                    <span>Unlimited Rejection Shield &amp; Burn Alerts</span>
                  </li>
                  <li className="flex items-center gap-2 text-zinc-500">
                    <Minus className="w-4 h-4 text-zinc-600 shrink-0" strokeWidth={1.75} />
                    <span>5-seat team pool &amp; unified CSV exports</span>
                  </li>
                </ul>
              </div>

              <button
                type="button"
                onClick={() => {
                  trackEvent('pro_checkout_clicked', {
                    page: '/pricing',
                    metadata: { source: 'pricing_modal', cycle: billingCycle, plan: 'pro' },
                  });
                  onSelectPlan(billingCycle, 'pro');
                }}
                className="studio-cta-sheen studio-cta-sheen-auto relative w-full py-3 px-4 rounded-lg bg-white text-zinc-950 hover:bg-zinc-100 text-xs sm:text-sm font-semibold cursor-pointer shadow-lg transition-colors inline-flex items-center justify-center gap-2"
              >
                <span>
                  {isYearly ? 'Lock In $6/mo Founding Rate' : 'Lock In $9/mo Founding Rate'}
                </span>
                <ArrowRight className="w-4 h-4" strokeWidth={2} />
              </button>
            </div>
          </TiltSpotlightCard>

          {/* Clipfy Agency Plan (5 Seats) */}
          <TiltSpotlightCard
            tone="indigo"
            maxTiltDeg={4}
            className="group/card relative rounded-xl bg-[#09090B] border border-white/[0.08] p-6 animate-row-stagger [animation-delay:160ms]"
          >
            <div className="h-full flex flex-col justify-between space-y-6">
              <div className="space-y-4">
                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-zinc-300">Clipfy Agency</span>
                    <span className="text-[11px] font-medium text-zinc-400 inline-flex items-center gap-1">
                      <Users className="w-3 h-3" strokeWidth={1.75} />
                      <span>5 Seats</span>
                    </span>
                  </div>
                  <div className="flex items-baseline gap-2">
                    <span className="text-3xl font-semibold font-mono-num text-zinc-50">
                      <OdometerPrice
                        value={isYearly ? 19 : 29}
                        prefix="$"
                        active={pricesRevealed}
                        cycleKey={billingCycle}
                      />
                    </span>
                    <AnimatedStrikethroughPrice
                      text={`$${isYearly ? '39' : '59'}/mo`}
                      active={pricesRevealed}
                      cycleKey={billingCycle}
                      className="text-xs"
                    />
                    <span className="text-xs text-zinc-400">
                      / month {isYearly ? '(billed $228/yr)' : ''}
                    </span>
                  </div>
                  <p className="text-xs text-zinc-400">
                    For clipping pods and editor teams sharing one billing seat pool.
                  </p>
                </div>

                <ul className="space-y-2.5 text-xs border-t border-zinc-800/80 pt-4">
                  <li className="flex items-center gap-2 text-zinc-100 transition-colors group-hover/card:text-white">
                    <Check
                      className="w-4 h-4 text-emerald-400 shrink-0 transition-all group-hover/card:drop-shadow-[0_0_6px_rgba(52,211,153,0.65)]"
                      strokeWidth={1.75}
                    />
                    <span>Everything in Clipfy Pro</span>
                  </li>
                  <li className="flex items-center gap-2 text-zinc-100 transition-colors group-hover/card:text-white">
                    <Check
                      className="w-4 h-4 text-emerald-400 shrink-0 transition-all group-hover/card:drop-shadow-[0_0_6px_rgba(52,211,153,0.65)]"
                      strokeWidth={1.75}
                    />
                    <span>5 Pro seats (1 owner + 4 team clippers)</span>
                  </li>
                  <li className="flex items-center gap-2 text-zinc-100 transition-colors group-hover/card:text-white">
                    <Check
                      className="w-4 h-4 text-emerald-400 shrink-0 transition-all group-hover/card:drop-shadow-[0_0_6px_rgba(52,211,153,0.65)]"
                      strokeWidth={1.75}
                    />
                    <span>Instant seat assignment &amp; revocation by email</span>
                  </li>
                  <li className="flex items-center gap-2 text-zinc-100 transition-colors group-hover/card:text-white">
                    <Check
                      className="w-4 h-4 text-emerald-400 shrink-0 transition-all group-hover/card:drop-shadow-[0_0_6px_rgba(52,211,153,0.65)]"
                      strokeWidth={1.75}
                    />
                    <span>Automated Whop team billing &amp; seat sync</span>
                  </li>
                  <li className="flex items-center gap-2 text-zinc-100 transition-colors group-hover/card:text-white">
                    <Check
                      className="w-4 h-4 text-emerald-400 shrink-0 transition-all group-hover/card:drop-shadow-[0_0_6px_rgba(52,211,153,0.65)]"
                      strokeWidth={1.75}
                    />
                    <span>Shared team campaign watchlist &amp; unified CSV payout exports</span>
                  </li>
                </ul>
              </div>

              <button
                type="button"
                onClick={() => {
                  trackEvent('pro_checkout_clicked', {
                    page: '/pricing',
                    metadata: { source: 'pricing_modal', cycle: billingCycle, plan: 'agency' },
                  });
                  onSelectPlan(billingCycle, 'agency');
                }}
                className="w-full h-10 px-4 rounded-lg bg-[#18181B] border border-zinc-700 hover:border-zinc-500 hover:bg-zinc-800 text-zinc-100 text-xs sm:text-sm font-medium cursor-pointer transition-colors"
              >
                Get Agency (5 Seats)
              </button>
            </div>
          </TiltSpotlightCard>
        </div>

        {/* 3-Item Risk-Reversal Trust Strip */}
        <div className="relative z-10 rounded-xl bg-[#09090B] border border-zinc-800/90 px-4 py-3 flex flex-wrap items-center justify-center sm:justify-between gap-4 text-xs text-zinc-300">
          <div className="inline-flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" strokeWidth={1.75} />
            <span>Whop Verified Checkout</span>
          </div>
          <div className="inline-flex items-center gap-2">
            <RotateCcw className="w-4 h-4 text-emerald-400 shrink-0" strokeWidth={1.75} />
            <span>Cancel in 1 Click Anytime</span>
          </div>
          <div className="inline-flex items-center gap-2">
            <BadgeCheck className="w-4 h-4 text-emerald-400 shrink-0" strokeWidth={1.75} />
            <span>7-Day Satisfaction Guarantee</span>
          </div>
        </div>
      </div>
    </div>
  );
}

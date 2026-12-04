import React, { useState } from 'react';
import {
  Check,
  Minus,
  ShieldCheck,
  Users,
  X,
} from 'lucide-react';

interface PricingModalProps {
  open: boolean;
  onClose: () => void;
  onSelectPlan: (billingCycle: 'monthly' | 'yearly', plan?: 'pro' | 'agency') => void;
}

export function PricingModal({ open, onClose, onSelectPlan }: PricingModalProps) {
  const [billingCycle, setBillingCycle] = useState<'monthly' | 'yearly'>('monthly');

  if (!open) return null;

  const isYearly = billingCycle === 'yearly';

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
        className="w-full max-w-5xl bg-[#111113] border border-white/[0.08] rounded-xl p-6 sm:p-8 space-y-6 shadow-[inset_0_1px_0_0_rgba(255,255,255,0.06),0_28px_90px_rgba(0,0,0,0.9)] animate-studio-modal overflow-y-auto max-h-[92vh]"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-4 border-b border-zinc-800/80 pb-5">
          <div className="space-y-1">
            <div className="text-xs font-medium text-zinc-400">
              Founding Access — 50% off standard pricing
            </div>
            <h2
              id="pricing-modal-title"
              className="text-xl sm:text-2xl font-semibold text-zinc-50 tracking-tight"
            >
              Upgrade Your Clipping Workspace
            </h2>
            <p className="text-xs sm:text-sm text-zinc-400">
              Scale campaign audits, AI Hook &amp; Timestamp workflows, and 5-seat team pools with Whop Verified Checkout.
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

        {/* Billing Switcher */}
        <div className="flex justify-center">
          <div className="inline-flex rounded-lg bg-[#09090B] p-1 border border-zinc-800">
            <button
              type="button"
              onClick={() => setBillingCycle('monthly')}
              className={`px-4 py-1.5 rounded-md text-xs font-medium transition-all cursor-pointer ${
                !isYearly ? 'bg-zinc-800 text-zinc-100 shadow-sm' : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              Monthly
            </button>
            <button
              type="button"
              onClick={() => setBillingCycle('yearly')}
              className={`px-4 py-1.5 rounded-md text-xs font-medium transition-all cursor-pointer inline-flex items-center gap-2 ${
                isYearly ? 'bg-zinc-800 text-zinc-100 shadow-sm' : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              <span>Yearly</span>
              <span className="text-[11px] font-medium text-emerald-400">Save 33%</span>
            </button>
          </div>
        </div>

        {/* 3-Tier Architectural Plans Grid */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 items-stretch">
          {/* Starter Plan */}
          <div className="rounded-xl bg-[#09090B] border border-white/[0.08] p-6 flex flex-col justify-between space-y-6">
            <div className="space-y-4">
              <div className="space-y-1">
                <span className="text-xs font-medium text-zinc-400">Starter</span>
                <div className="text-3xl font-semibold font-mono-num text-zinc-100">
                  $0 <span className="text-xs font-normal text-zinc-500">/ forever</span>
                </div>
                <p className="text-xs text-zinc-400">
                  For clippers auditing initial campaign briefs and testing compliance.
                </p>
              </div>

              <ul className="space-y-2.5 text-xs border-t border-zinc-800/80 pt-4">
                <li className="flex items-center gap-2 text-zinc-200">
                  <Check className="w-4 h-4 text-emerald-400 shrink-0" strokeWidth={1.75} />
                  <span>3 campaign analyses per day</span>
                </li>
                <li className="flex items-center gap-2 text-zinc-200">
                  <Check className="w-4 h-4 text-emerald-400 shrink-0" strokeWidth={1.75} />
                  <span>Top 5 Viral Videos &amp; Start-Date Filter</span>
                </li>
                <li className="flex items-center gap-2 text-zinc-200">
                  <Check className="w-4 h-4 text-emerald-400 shrink-0" strokeWidth={1.75} />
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

          {/* Clipfy Pro Plan */}
          <div className="relative rounded-xl bg-gradient-to-b from-zinc-800/40 to-[#111113] border border-zinc-500/60 p-6 flex flex-col justify-between space-y-6 shadow-[inset_0_1px_0_0_rgba(255,255,255,0.1)]">
            <div className="space-y-4">
              <div className="space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-zinc-100">Clipfy Pro</span>
                  <span className="px-2 py-0.5 rounded-md bg-zinc-100/10 border border-zinc-500/40 text-[10px] font-medium text-zinc-200">
                    Founding Rate
                  </span>
                </div>
                <div className="flex items-baseline gap-2">
                  <span className="text-3xl font-semibold font-mono-num text-zinc-50">
                    ${isYearly ? '6' : '9'}
                  </span>
                  <span className="text-xs text-zinc-500 line-through font-mono-num">
                    ${isYearly ? '12' : '19'}/mo
                  </span>
                  <span className="text-xs text-zinc-400">
                    / month {isYearly ? '(billed $72/yr)' : ''}
                  </span>
                </div>
                <p className="text-xs text-zinc-400">
                  For solo clippers running full daily volume across campaigns.
                </p>
              </div>

              <ul className="space-y-2.5 text-xs border-t border-zinc-800/80 pt-4">
                <li className="flex items-center gap-2 text-zinc-100">
                  <Check className="w-4 h-4 text-emerald-400 shrink-0" strokeWidth={1.75} />
                  <span>Unlimited campaign &amp; Google Doc analyses</span>
                </li>
                <li className="flex items-center gap-2 text-zinc-100">
                  <Check className="w-4 h-4 text-emerald-400 shrink-0" strokeWidth={1.75} />
                  <span>AI Hook &amp; CapCut Blueprint Studio</span>
                </li>
                <li className="flex items-center gap-2 text-zinc-100">
                  <Check className="w-4 h-4 text-emerald-400 shrink-0" strokeWidth={1.75} />
                  <span>YouTube Viral Timestamp Finder</span>
                </li>
                <li className="flex items-center gap-2 text-zinc-100">
                  <Check className="w-4 h-4 text-emerald-400 shrink-0" strokeWidth={1.75} />
                  <span>Unlimited Rejection Shield &amp; Watchlist alerts</span>
                </li>
                <li className="flex items-center gap-2 text-zinc-500">
                  <Minus className="w-4 h-4 text-zinc-600 shrink-0" strokeWidth={1.75} />
                  <span>5-seat team pool &amp; unified CSV exports</span>
                </li>
              </ul>
            </div>

            <button
              type="button"
              onClick={() => onSelectPlan(billingCycle, 'pro')}
              className="w-full h-10 px-4 rounded-lg bg-zinc-100 text-zinc-950 hover:bg-white text-xs sm:text-sm font-medium cursor-pointer shadow-sm transition-colors"
            >
              Upgrade to Pro
            </button>
          </div>

          {/* Clipfy Agency Plan (5 Seats) */}
          <div className="relative rounded-xl bg-[#09090B] border border-white/[0.08] p-6 flex flex-col justify-between space-y-6">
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
                  <span className="text-3xl font-semibold font-mono-num text-zinc-50">$29</span>
                  <span className="text-xs text-zinc-500 line-through font-mono-num">$59/mo</span>
                  <span className="text-xs text-zinc-400">/ month</span>
                </div>
                <p className="text-xs text-zinc-400">
                  For clipping pods and editor teams sharing one billing seat pool.
                </p>
              </div>

              <ul className="space-y-2.5 text-xs border-t border-zinc-800/80 pt-4">
                <li className="flex items-center gap-2 text-zinc-100">
                  <Check className="w-4 h-4 text-emerald-400 shrink-0" strokeWidth={1.75} />
                  <span>Everything in Clipfy Pro</span>
                </li>
                <li className="flex items-center gap-2 text-zinc-100">
                  <Check className="w-4 h-4 text-emerald-400 shrink-0" strokeWidth={1.75} />
                  <span>5 Pro seats (1 owner + 4 team clippers)</span>
                </li>
                <li className="flex items-center gap-2 text-zinc-100">
                  <Check className="w-4 h-4 text-emerald-400 shrink-0" strokeWidth={1.75} />
                  <span>Instant seat assignment &amp; revocation by email</span>
                </li>
                <li className="flex items-center gap-2 text-zinc-100">
                  <Check className="w-4 h-4 text-emerald-400 shrink-0" strokeWidth={1.75} />
                  <span>Automated Whop team billing &amp; seat sync</span>
                </li>
                <li className="flex items-center gap-2 text-zinc-100">
                  <Check className="w-4 h-4 text-emerald-400 shrink-0" strokeWidth={1.75} />
                  <span>Shared team campaign watchlist &amp; unified CSV payout exports</span>
                </li>
              </ul>
            </div>

            <button
              type="button"
              onClick={() => onSelectPlan('monthly', 'agency')}
              className="w-full h-10 px-4 rounded-lg bg-[#18181B] border border-zinc-700 hover:border-zinc-500 hover:bg-zinc-800 text-zinc-100 text-xs sm:text-sm font-medium cursor-pointer transition-colors"
            >
              Get Agency (5 Seats)
            </button>
          </div>
        </div>

        {/* Trust Footer */}
        <div className="pt-1 text-center text-xs text-zinc-500 flex items-center justify-center gap-2 flex-wrap">
          <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" strokeWidth={1.75} />
          <span>Cancel anytime in one click</span>
          <span>&middot;</span>
          <span>Instant workspace unlock</span>
        </div>
      </div>
    </div>
  );
}

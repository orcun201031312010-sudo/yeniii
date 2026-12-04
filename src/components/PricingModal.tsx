import React, { useState } from 'react';
import {
  Check,
  Crown,
  Sparkles,
  X,
  Zap,
} from 'lucide-react';

interface PricingModalProps {
  open: boolean;
  onClose: () => void;
  onSelectPlan: (billingCycle: 'monthly' | 'yearly') => void;
}

export function PricingModal({ open, onClose, onSelectPlan }: PricingModalProps) {
  const [billingCycle, setBillingCycle] = useState<'monthly' | 'yearly'>('monthly');

  if (!open) return null;

  const isYearly = billingCycle === 'yearly';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-[#0B1020]/85 backdrop-blur-md"
      role="dialog"
      aria-modal="true"
      aria-labelledby="pricing-modal-title"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-4xl bg-[#131B31] border-2 border-white/15 rounded-3xl p-6 sm:p-8 space-y-6 shadow-[0_28px_90px_rgba(0,0,0,0.9)] animate-pop overflow-y-auto max-h-[92vh]"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-4 border-b border-white/10 pb-5">
          <div className="space-y-1.5 text-center sm:text-left">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-xl bg-[#FBBF24]/15 border border-[#FBBF24]/35 text-xs font-extrabold text-[#FBBF24]">
              <Crown className="w-3.5 h-3.5" />
              <span>Founder&apos;s Launch Special — 50% Off For Life</span>
            </div>
            <h2
              id="pricing-modal-title"
              className="font-display text-xl sm:text-2xl font-extrabold text-[#FAFAFA]"
            >
              Choose Your Clipper Superpowers ⚡
            </h2>
            <p className="text-xs sm:text-sm text-[#A1A1AA]">
              Join top Content Rewards earners who clip smarter and scale faster with AI automation.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close pricing modal"
            className="w-10 h-10 rounded-2xl text-[#A1A1AA] hover:text-[#FAFAFA] hover:bg-white/10 flex items-center justify-center cursor-pointer transition-colors shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Billing Switcher */}
        <div className="flex justify-center">
          <div className="inline-flex rounded-2xl bg-[#080D1A] p-1.5 border-2 border-white/10">
            <button
              type="button"
              onClick={() => setBillingCycle('monthly')}
              className={`px-5 py-2.5 rounded-xl text-xs sm:text-sm font-bold transition-all cursor-pointer ${
                !isYearly ? 'bg-[#22D3EE] text-[#0B1020] shadow-md' : 'text-[#A1A1AA] hover:text-[#FAFAFA]'
              }`}
            >
              Monthly Billing
            </button>
            <button
              type="button"
              onClick={() => setBillingCycle('yearly')}
              className={`px-5 py-2.5 rounded-xl text-xs sm:text-sm font-bold transition-all cursor-pointer flex items-center gap-1.5 ${
                isYearly ? 'bg-[#34D399] text-[#0B1020] shadow-md' : 'text-[#A1A1AA] hover:text-[#FAFAFA]'
              }`}
            >
              <span>Yearly Billed</span>
              <span className="px-2 py-0.5 rounded-lg bg-[#0B1020]/25 text-[10px] font-extrabold uppercase">
                Save 40% 🎉
              </span>
            </button>
          </div>
        </div>

        {/* Plans Grid */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6 items-stretch">
          {/* Starter Plan */}
          <div className="rounded-2xl bg-[#080D1A] border-2 border-white/10 p-6 flex flex-col justify-between space-y-6">
            <div className="space-y-4">
              <div className="space-y-1">
                <span className="text-xs font-bold uppercase tracking-wider text-[#A1A1AA]">Starter Clipper</span>
                <div className="text-3xl font-extrabold font-mono-num text-[#FAFAFA]">
                  $0 <span className="text-xs font-normal text-[#A1A1AA]">/ forever</span>
                </div>
                <p className="text-xs text-[#A1A1AA]">Essential tools to explore campaigns and log your first clips.</p>
              </div>

              <ul className="space-y-2.5 text-xs text-[#FAFAFA]">
                <li className="flex items-center gap-2">
                  <Check className="w-4 h-4 text-[#34D399] shrink-0" />
                  <span>3 campaign analyses per day</span>
                </li>
                <li className="flex items-center gap-2">
                  <Check className="w-4 h-4 text-[#34D399] shrink-0" />
                  <span>Top 5 Viral Videos &amp; Start-Date Filter</span>
                </li>
                <li className="flex items-center gap-2">
                  <Check className="w-4 h-4 text-[#34D399] shrink-0" />
                  <span>Basic rule &amp; hashtag extraction</span>
                </li>
                <li className="flex items-center gap-2">
                  <Check className="w-4 h-4 text-[#34D399] shrink-0" />
                  <span>1-Click Ready-to-Post Caption Copy</span>
                </li>
                <li className="flex items-center gap-2">
                  <Check className="w-4 h-4 text-[#34D399] shrink-0" />
                  <span>Track up to 3 clips in My Clips</span>
                </li>
              </ul>
            </div>

            <button
              type="button"
              onClick={onClose}
              className="w-full min-h-[44px] px-4 py-2.5 rounded-2xl btn-3d-surface text-xs font-bold text-[#FAFAFA] cursor-pointer"
            >
              Current Free Plan
            </button>
          </div>

          {/* Clipfy Pro Plan */}
          <div className="relative rounded-2xl bg-[#131B31] border-2 border-[#22D3EE] p-6 flex flex-col justify-between space-y-6 shadow-[0_12px_40px_rgba(34,211,238,0.25)]">
            <div className="absolute -top-3.5 right-6 px-3 py-1 rounded-full bg-[#22D3EE] text-[#0B1020] text-[11px] font-extrabold uppercase tracking-wider shadow-md">
              MOST POPULAR 🔥
            </div>

            <div className="space-y-4">
              <div className="space-y-1">
                <span className="text-xs font-bold uppercase tracking-wider text-[#22D3EE]">Clipfy Pro Founder Pass</span>
                <div className="flex items-baseline gap-2">
                  <span className="text-3xl font-extrabold font-mono-num text-[#34D399]">
                    ${isYearly ? '6' : '9'}
                  </span>
                  <span className="text-xs text-[#A1A1AA] line-through">${isYearly ? '12' : '19'}/mo</span>
                  <span className="text-xs text-[#A1A1AA]">/ month {isYearly ? '(billed yearly)' : ''}</span>
                </div>
                <p className="text-xs text-[#FAFAFA]">Built for clippers who treat Content Rewards as a serious income stream.</p>
              </div>

              <ul className="space-y-2.5 text-xs text-[#FAFAFA]">
                <li className="flex items-center gap-2">
                  <Sparkles className="w-4 h-4 text-[#22D3EE] shrink-0" />
                  <span className="font-bold">Unlimited</span> campaign &amp; Google Doc analyses
                </li>
                <li className="flex items-center gap-2">
                  <Sparkles className="w-4 h-4 text-[#22D3EE] shrink-0" />
                  <span className="font-bold">Unlimited</span> AI Viral Hooks &amp; 30–45s CapCut Blueprints
                </li>
                <li className="flex items-center gap-2">
                  <Sparkles className="w-4 h-4 text-[#22D3EE] shrink-0" />
                  <span className="font-bold">Unlimited</span> AI Rejection Shield pre-post audits
                </li>
                <li className="flex items-center gap-2">
                  <Check className="w-4 h-4 text-[#34D399] shrink-0" />
                  <span>Full Opportunity Radar &amp; Views/Day velocity metrics</span>
                </li>
                <li className="flex items-center gap-2">
                  <Check className="w-4 h-4 text-[#34D399] shrink-0" />
                  <span>Unlimited My Clips earnings portfolio + 1-click CSV export</span>
                </li>
                <li className="flex items-center gap-2">
                  <Check className="w-4 h-4 text-[#34D399] shrink-0" />
                  <span>Instant access to Admin Hot Campaigns &amp; priority updates</span>
                </li>
              </ul>
            </div>

            <button
              type="button"
              onClick={() => onSelectPlan(billingCycle)}
              className="w-full min-h-[48px] px-6 py-3 rounded-2xl btn-3d-cyan text-sm font-extrabold cursor-pointer inline-flex items-center justify-center gap-2 shadow-[0_6px_20px_rgba(34,211,238,0.4)]"
            >
              <Zap className="w-4 h-4" />
              <span>Unlock Pro Now 🚀</span>
            </button>
          </div>
        </div>

        {/* Trust Footer */}
        <div className="pt-2 text-center text-xs text-[#A1A1AA] flex items-center justify-center gap-2 flex-wrap">
          <span>Cancel anytime in 1 click</span>
          <span>&middot;</span>
          <span>Instant Pro activation</span>
          <span>&middot;</span>
          <span>Built for Content Rewards clippers</span>
        </div>
      </div>
    </div>
  );
}

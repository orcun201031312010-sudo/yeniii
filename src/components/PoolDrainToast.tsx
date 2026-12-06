import React from 'react';
import { ArrowRight, Radar, X } from 'lucide-react';
import type { Campaign } from '../../shared/types';
import { getCampaignPoolStatus } from '../../shared/engine';

interface PoolDrainToastProps {
  campaign: Campaign | null;
  onAuditNow: (campaign: Campaign) => void;
  onDismiss: (campaign: Campaign) => void;
}

export function PoolDrainToast({
  campaign,
  onAuditNow,
  onDismiss,
}: PoolDrainToastProps) {
  if (!campaign) return null;

  const poolStatus = getCampaignPoolStatus({
    budgetRemaining: campaign.budgetRemaining,
    budgetRemainingPercent: campaign.budgetRemainingPercent,
    totalBudget: campaign.totalBudget,
  });

  const remainingDollars =
    poolStatus.remainingUsd !== null
      ? `$${poolStatus.remainingUsd.toLocaleString('en-US')}`
      : campaign.adminBudgetStatus?.trim() || 'Low pool liquidity';

  const thresholdLabel =
    poolStatus.percent !== null
      ? 'Watched pool under 25% threshold'
      : 'Watched pool at $50 or less';

  return (
    <aside
      role="status"
      aria-label="Watched campaign pool drain alert"
      className="fixed top-16 right-4 z-40 w-[348px] max-w-[calc(100vw-24px)] rounded-xl bg-[#111113]/95 border border-amber-500/40 shadow-[0_20px_50px_rgba(0,0,0,0.8)] backdrop-blur-xl p-3.5 space-y-2.5 animate-studio-enter"
    >
      <div className="flex items-start justify-between gap-2.5">
        <div className="flex items-start gap-2.5 min-w-0">
          <div className="relative w-8 h-8 rounded-lg bg-amber-500/10 border border-amber-500/30 flex items-center justify-center text-amber-400 shrink-0">
            <Radar className="w-4 h-4" strokeWidth={1.85} />
            <span
              aria-hidden="true"
              className="absolute -top-0.5 -right-0.5 flex h-2 w-2"
            >
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-amber-400 opacity-75" />
              <span className="relative inline-flex rounded-full h-2 w-2 bg-amber-400" />
            </span>
          </div>

          <div className="min-w-0 space-y-0.5">
            <div className="text-[10px] font-mono-num font-semibold uppercase tracking-wider text-amber-400">
              POOL DRAIN ALERT
            </div>
            <div className="text-xs font-semibold text-zinc-100 truncate">
              {campaign.title}
            </div>
            <div className="text-[11px] font-mono-num text-zinc-400">
              {poolStatus.label} &middot; {remainingDollars} remaining
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={() => onDismiss(campaign)}
          aria-label="Dismiss pool drain alert"
          className="p-1 rounded-md text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800 cursor-pointer shrink-0 transition-colors"
        >
          <X className="w-3.5 h-3.5" strokeWidth={1.75} />
        </button>
      </div>

      <div className="flex items-center justify-between gap-2 pt-0.5">
        <span className="text-[11px] text-zinc-500">
          {thresholdLabel}
        </span>
        <button
          type="button"
          onClick={() => onAuditNow(campaign)}
          className="h-7 px-2.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-zinc-950 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0 transition-colors"
        >
          <span>Audit / Submit Now</span>
          <ArrowRight className="w-3 h-3" strokeWidth={2} />
        </button>
      </div>
    </aside>
  );
}

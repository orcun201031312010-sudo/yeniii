import React, { useEffect, useRef, useState } from 'react';
import {
  Coins,
  Sparkles,
  Zap,
  Clock,
  ArrowUpRight,
  CheckCircle2,
  ChevronDown,
  Info,
  Gift,
  ShieldCheck,
  Flame,
  X,
} from 'lucide-react';
import type {
  CreditActionScheduleItem,
  CreditWallet,
  CreditWalletLedgerEntry,
  PublicUser,
  UserCreditsResponse,
} from '../../shared/types';
import { api } from '../lib/api';
import { useToast } from './ui/ToastStack';
import { playCreditChime } from '../utils/soundFx';

interface CreditsPopoverProps {
  user: PublicUser;
  onUserUpdated?: (user: PublicUser) => void;
  onOpenPricing: () => void;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}

export function CreditsPopover({
  user,
  onUserUpdated,
  onOpenPricing,
  open: controlledOpen,
  onOpenChange,
}: CreditsPopoverProps) {
  const { pushToast } = useToast();
  const [internalOpen, setInternalOpen] = useState(false);
  const open = typeof controlledOpen === 'boolean' ? controlledOpen : internalOpen;
  const setOpen = (next: boolean | ((prev: boolean) => boolean)) => {
    const resolved = typeof next === 'function' ? next(open) : next;
    if (typeof controlledOpen !== 'boolean') {
      setInternalOpen(resolved);
    }
    onOpenChange?.(resolved);
  };
  const [loading, setLoading] = useState(false);
  const [claiming, setClaiming] = useState(false);
  const [wallet, setWallet] = useState<CreditWallet | null>(user.creditWallet || null);
  const [costs, setCosts] = useState<CreditActionScheduleItem[]>([]);
  const [teamPoolOwner, setTeamPoolOwner] = useState<string | null>(null);
  const [canClaimDaily, setCanClaimDaily] = useState<boolean>(true);
  const [nextDailyClaimAt, setNextDailyClaimAt] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<'overview' | 'costs' | 'history'>('overview');

  const containerRef = useRef<HTMLDivElement>(null);

  // Sync initial user balance
  const currentBalance = wallet?.balance ?? user.credits ?? 0;
  const creditDollarValue = (currentBalance * 0.2).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  const isPaid = user.planTier === 'pro' || user.planTier === 'agency' || Boolean(user.agencyOwnerEmail);

  const fetchCredits = async () => {
    try {
      setLoading(true);
      const res = await api.getCredits();
      if (res?.credits) {
        setWallet(res.credits);
      }
      if (Array.isArray(res?.costs)) {
        setCosts(res.costs);
      }
      if (typeof res?.canClaimDaily === 'boolean') {
        setCanClaimDaily(res.canClaimDaily);
      }
      if (res?.nextDailyClaimAt) {
        setNextDailyClaimAt(res.nextDailyClaimAt);
      }
      if (res?.teamPoolOwnerEmail) {
        setTeamPoolOwner(res.teamPoolOwnerEmail);
      }
    } catch {
      // Fallback silently if offline or token pending
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (open) {
      void fetchCredits();
    }
  }, [open]);

  // Click outside to close
  useEffect(() => {
    if (!open) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  const handleClaimDaily = async () => {
    if (claiming || !canClaimDaily) return;
    setClaiming(true);
    try {
      const res = await api.claimDailyCredits();
      if (res?.credits) {
        setWallet(res.credits);
      }
      setCanClaimDaily(false);
      if (res?.nextDailyClaimAt) {
        setNextDailyClaimAt(res.nextDailyClaimAt);
      }
      if (res?.user && onUserUpdated) {
        onUserUpdated(res.user);
      }
      playCreditChime();
      pushToast({
        kind: 'success',
        title: 'Daily Bonus Claimed (+5 Credits)',
        detail: 'Credited 5 daily studio bonus credits to your wallet.',
      });
    } catch (err) {
      pushToast({
        kind: 'error',
        title: 'Check-In Unavailable',
        detail: err instanceof Error ? err.message : 'Could not claim daily bonus.',
      });
    } finally {
      setClaiming(false);
    }
  };

  const getCooldownLabel = () => {
    if (!nextDailyClaimAt) return 'Tomorrow';
    try {
      const diffMs = Date.parse(nextDailyClaimAt) - Date.now();
      if (diffMs <= 0) return 'Ready to claim';
      const hours = Math.floor(diffMs / (1000 * 60 * 60));
      const mins = Math.floor((diffMs % (1000 * 60 * 60)) / (1000 * 60));
      return `Ready in ${hours}h ${mins}m`;
    } catch {
      return 'Tomorrow';
    }
  };

  return (
    <div className="relative inline-block" ref={containerRef}>
      {/* Trigger Pill */}
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-expanded={open}
        aria-haspopup="dialog"
        title="Creator Credits & Daily Check-In"
        className={`group relative flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium transition-all duration-150 border cursor-pointer select-none shrink-0 ${
          open
            ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300 shadow-[0_0_12px_rgba(16,185,129,0.2)]'
            : currentBalance > 0
            ? 'bg-white/[0.04] hover:bg-white/[0.08] border-white/[0.08] hover:border-white/20 text-zinc-200'
            : 'bg-rose-500/10 hover:bg-rose-500/15 border-rose-500/25 text-rose-300'
        }`}
      >
        <span className="flex items-center justify-center text-emerald-400 group-hover:scale-110 transition-transform">
          <Coins className="w-3.5 h-3.5" strokeWidth={1.8} />
        </span>

        <span className="font-code font-semibold tracking-tight text-zinc-100 tabular-nums">
          {currentBalance} Cr
        </span>
        <span className="text-[11px] font-mono-num text-emerald-400/90 hidden sm:inline tabular-nums">
          (${creditDollarValue})
        </span>

        {/* Daily claim available notification pip */}
        {canClaimDaily && (
          <span
            className="w-1.5 h-1.5 rounded-full bg-emerald-400 ring-2 ring-[#09090B] animate-pulse"
            title="Daily bonus available!"
          />
        )}

        <ChevronDown
          className={`w-3 h-3 text-zinc-400 transition-transform duration-150 ${
            open ? 'rotate-180 text-emerald-300' : ''
          }`}
          strokeWidth={1.75}
        />
      </button>

      {/* Popover Card */}
      {open && (
        <div
          role="dialog"
          aria-label="Creator Credits and Check-in"
          className="absolute right-0 top-full mt-2 w-[340px] max-w-[calc(100vw-24px)] rounded-xl border border-white/[0.1] bg-[#111113] p-4 text-zinc-100 shadow-[0_20px_60px_rgba(0,0,0,0.85),0_0_0_1px_rgba(255,255,255,0.06)] z-50 animate-studio-modal overflow-hidden backdrop-blur-xl"
        >
          {/* Header */}
          <div className="flex items-start justify-between pb-3 border-b border-zinc-800/80">
            <div>
              <div className="flex items-center gap-1.5">
                <span className="p-1 rounded bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
                  <Coins className="w-3.5 h-3.5" strokeWidth={2} />
                </span>
                <h3 className="text-sm font-semibold text-zinc-100">Studio Credits</h3>
              </div>
              <p className="text-[11px] text-zinc-400 mt-0.5">
                Power AI Hook generation, viral X-rays &amp; audits
              </p>
            </div>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="p-1 rounded-md text-zinc-400 hover:text-zinc-200 hover:bg-zinc-800 transition-colors"
              aria-label="Close credits dialog"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* Balance Spotlight Box */}
          <div className="mt-3.5 p-3 rounded-lg bg-gradient-to-br from-emerald-950/30 to-zinc-900 border border-emerald-500/20 relative overflow-hidden">
            <div className="flex items-center justify-between">
              <div>
                <span className="text-[10px] uppercase font-semibold tracking-wider text-emerald-400/90 block">
                  Available Balance
                </span>
                <div className="flex items-baseline gap-2 mt-0.5">
                  <span className="text-2xl font-bold font-code text-zinc-50 tracking-tight tabular-nums">
                    {currentBalance} Cr
                  </span>
                  <span className="text-xs font-mono-num text-emerald-400 tabular-nums">
                    ${creditDollarValue} value
                  </span>
                </div>
                <span className="text-[10px] text-zinc-500 block mt-0.5">
                  Non-cash studio credits for audits &amp; AI tools
                </span>
              </div>

              <div className="text-right">
                <span className="text-[10px] uppercase font-medium text-zinc-400 block">
                  Plan Tier
                </span>
                <span
                  className={`inline-flex items-center gap-1 mt-0.5 px-2 py-0.5 rounded text-[10px] font-semibold uppercase tracking-wider ${
                    isPaid
                      ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                      : 'bg-zinc-800 text-zinc-300 border border-zinc-700'
                  }`}
                >
                  {isPaid ? 'Pro Access' : 'Free Tier'}
                </span>
              </div>
            </div>

            {teamPoolOwner && (
              <div className="mt-2.5 pt-2 border-t border-emerald-500/15 text-[11px] text-emerald-300/90 flex items-center gap-1">
                <ShieldCheck className="w-3 h-3 shrink-0" />
                <span className="truncate">Shared pool from {teamPoolOwner}</span>
              </div>
            )}
          </div>

          {/* Daily Studio Check-in Banner */}
          <div className="mt-3 p-3 rounded-lg bg-zinc-900/80 border border-zinc-800/80">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <div className="p-1.5 rounded-lg bg-indigo-500/10 border border-indigo-500/20 text-indigo-400 shrink-0">
                  <Gift className="w-3.5 h-3.5" strokeWidth={1.8} />
                </div>
                <div className="min-w-0">
                  <div className="text-xs font-medium text-zinc-200">Daily Studio Bonus</div>
                  <div className="text-[10px] text-zinc-400 truncate">
                    +5 free credits every 24h
                  </div>
                </div>
              </div>

              {canClaimDaily ? (
                <button
                  type="button"
                  onClick={handleClaimDaily}
                  disabled={claiming}
                  className="px-2.5 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-zinc-950 font-semibold text-xs transition-colors shadow-sm disabled:opacity-50 inline-flex items-center gap-1 shrink-0 cursor-pointer"
                >
                  <Sparkles className="w-3 h-3" />
                  <span>{claiming ? 'Claiming...' : 'Claim +5'}</span>
                </button>
              ) : (
                <span className="px-2 py-1 rounded bg-zinc-800 text-zinc-400 text-[10px] font-medium flex items-center gap-1 shrink-0">
                  <Clock className="w-3 h-3 text-zinc-500" />
                  <span>{getCooldownLabel()}</span>
                </span>
              )}
            </div>
          </div>

          {/* Tabs */}
          <div className="mt-3 flex border-b border-zinc-800/80 text-xs">
            <button
              type="button"
              onClick={() => setActiveTab('overview')}
              className={`pb-1.5 px-1 font-medium transition-colors cursor-pointer border-b-2 -mb-px ${
                activeTab === 'overview'
                  ? 'border-emerald-400 text-zinc-100'
                  : 'border-transparent text-zinc-400 hover:text-zinc-300'
              }`}
            >
              Cost Matrix
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('history')}
              className={`pb-1.5 px-3 font-medium transition-colors cursor-pointer border-b-2 -mb-px ${
                activeTab === 'history'
                  ? 'border-emerald-400 text-zinc-100'
                  : 'border-transparent text-zinc-400 hover:text-zinc-300'
              }`}
            >
              Recent Ledger
            </button>
          </div>

          {/* Tab Content */}
          <div className="mt-2.5 max-h-36 overflow-y-auto pr-1 text-xs">
            {activeTab === 'overview' ? (
              <div className="space-y-1.5">
                {(costs.length > 0
                  ? costs
                  : [
                      { action: 'ai_hook_studio', cost: 1, label: 'AI Hook Generation' },
                      { action: 'rejection_shield_deep', cost: 2, label: 'Rejection Shield Audit' },
                      { action: 'winner_xray_scan', cost: 2, label: 'Viral Video X-Ray Scan' },
                      { action: 'timestamp_generation', cost: 1, label: 'Timestamp Extraction' },
                      { action: 'brief_audit_batch', cost: 3, label: 'Competitor Brief Audit' },
                    ]
                ).map((c) => (
                  <div
                    key={c.action}
                    className="flex items-center justify-between py-1 px-2 rounded bg-zinc-900/50 border border-white/[0.03] text-[11px]"
                  >
                    <span className="text-zinc-300 truncate">{c.label}</span>
                    <span className="font-code font-medium text-emerald-400 shrink-0">
                      {c.cost} credit{c.cost > 1 ? 's' : ''}
                    </span>
                  </div>
                ))}
              </div>
            ) : (
              <div className="space-y-1.5">
                {wallet?.ledger && wallet.ledger.length > 0 ? (
                  wallet.ledger.slice(0, 8).map((item: CreditWalletLedgerEntry) => (
                    <div
                      key={item.id}
                      className="flex items-center justify-between py-1 px-2 rounded bg-zinc-900/50 border border-white/[0.03] text-[11px]"
                    >
                      <div className="truncate pr-2">
                        <span className="text-zinc-300 block truncate">{item.reason}</span>
                        <span className="text-[10px] text-zinc-500 font-mono-num">
                          {new Date(item.timestamp).toLocaleTimeString([], {
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </span>
                      </div>
                      <span
                        className={`font-code font-medium shrink-0 ${
                          item.delta > 0 ? 'text-emerald-400' : 'text-zinc-400'
                        }`}
                      >
                        {item.delta > 0 ? `+${item.delta}` : item.delta}
                      </span>
                    </div>
                  ))
                ) : (
                  <p className="text-[11px] text-zinc-500 text-center py-4">
                    No transactions recorded yet.
                  </p>
                )}
              </div>
            )}
          </div>

          {/* Footer Upgrade Prompt */}
          <div className="mt-3 pt-3 border-t border-zinc-800/80 flex items-center justify-between">
            <span className="text-[11px] text-zinc-400">Want unlimited access?</span>
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                onOpenPricing();
              }}
              className="text-xs font-semibold text-emerald-400 hover:text-emerald-300 inline-flex items-center gap-1 transition-colors cursor-pointer"
            >
              <span>Upgrade to Pro</span>
              <ArrowUpRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export default CreditsPopover;

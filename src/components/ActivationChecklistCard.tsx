import React, { useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Circle,
  Gift,
  Sparkles,
  X,
} from 'lucide-react';
import type {
  ActivationChecklistState,
  ActivationStepId,
  PublicUser,
} from '../../shared/types';
import { api } from '../lib/api';
import { playCreditChime } from '../utils/soundFx';
import type { SidebarTabId } from './WorkspaceSidebar';

interface ActivationChecklistCardProps {
  user: PublicUser;
  sidebarCollapsed: boolean;
  onNavigateTab: (tab: SidebarTabId) => void;
  onUserUpdated: (user: PublicUser) => void;
  hideFloatingTrigger?: boolean;
  expanded?: boolean;
  onExpandedChange?: (open: boolean) => void;
}

interface StepDefinition {
  id: ActivationStepId;
  label: string;
  estimatedTime: string;
  rewardLabel: string;
  targetTab: SidebarTabId;
}

export const CHECKLIST_STEPS: StepDefinition[] = [
  {
    id: 'audit_first_brief',
    label: 'Audit your first campaign brief',
    estimatedTime: '10s',
    rewardLabel: '+$1.00 Credit',
    targetTab: 'brief',
  },
  {
    id: 'connect_channel',
    label: 'Connect a YouTube or theme page',
    estimatedTime: '15s',
    rewardLabel: '+$1.00 Credit',
    targetTab: 'channels',
  },
  {
    id: 'verify_rejection_shield',
    label: 'Verify a caption in Rejection Shield',
    estimatedTime: '10s',
    rewardLabel: '+$1.00 Credit',
    targetTab: 'shield',
  },
  {
    id: 'generate_hooks_or_srt',
    label: 'Generate viral hooks or CapCut .SRT',
    estimatedTime: '15s',
    rewardLabel: '+$1.00 Credit',
    targetTab: 'studio',
  },
  {
    id: 'log_first_clip',
    label: 'Log your first tracked clip',
    estimatedTime: '10s',
    rewardLabel: '+$1.00 Credit',
    targetTab: 'my_clips',
  },
];

export function ActivationChecklistCard({
  user,
  sidebarCollapsed,
  onNavigateTab,
  onUserUpdated,
  hideFloatingTrigger = false,
  expanded: controlledExpanded,
  onExpandedChange,
}: ActivationChecklistCardProps) {
  const [internalExpanded, setInternalExpanded] = useState(false);
  const isControlled = typeof controlledExpanded === 'boolean';
  const expanded = isControlled ? controlledExpanded : internalExpanded;
  const setExpanded = (next: boolean | ((prev: boolean) => boolean)) => {
    const resolved = typeof next === 'function' ? next(expanded) : next;
    if (!isControlled) {
      setInternalExpanded(resolved);
    }
    onExpandedChange?.(resolved);
  };
  const [dismissing, setDismissing] = useState(false);

  const checklist: ActivationChecklistState = user.activationChecklist || {
    completedSteps: {},
    awardedSteps: {},
    dismissed: false,
  };

  const completedCount = CHECKLIST_STEPS.filter((step) =>
    Boolean(checklist.completedSteps?.[step.id])
  ).length;
  const totalSteps = CHECKLIST_STEPS.length;
  const earnedUsd = Math.min(5, completedCount);
  const allCompleted = completedCount >= totalSteps;

  const prevUserIdRef = useRef<string | undefined>(user.id);
  const prevCompletedCountRef = useRef<number>(completedCount);

  useEffect(() => {
    if (prevUserIdRef.current !== user.id) {
      prevUserIdRef.current = user.id;
      prevCompletedCountRef.current = completedCount;
      return;
    }
    if (completedCount > prevCompletedCountRef.current) {
      playCreditChime();
    }
    prevCompletedCountRef.current = completedCount;
  }, [user.id, completedCount]);

  if (checklist.dismissed) {
    return null;
  }

  // Compact circular SVG ring
  const ringSize = 26;
  const strokeWidth = 2.5;
  const radius = (ringSize - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const progressRatio = completedCount / totalSteps;
  const dashOffset = circumference * (1 - progressRatio);

  const desktopLeftClass = sidebarCollapsed ? 'md:left-[80px]' : 'md:left-[256px]';

  async function handleDismiss(e: React.MouseEvent) {
    e.stopPropagation();
    if (dismissing) return;
    setDismissing(true);
    try {
      const res = await api.dismissActivationChecklist(true);
      if (res?.user?.id) {
        onUserUpdated(res.user);
      }
    } catch {
      // Ignore dismiss error
    } finally {
      setDismissing(false);
    }
  }

  if (hideFloatingTrigger && !expanded) {
    return null;
  }

  return (
    <div
      className={`fixed bottom-3 left-3 sm:bottom-4 sm:left-4 ${desktopLeftClass} z-50 transition-all duration-200`}
    >
      {expanded && (
        <div
          role="dialog"
          aria-label="Earn $5 in Studio Credits activation checklist"
          className="mb-2.5 w-[332px] max-w-[calc(100vw-24px)] rounded-xl bg-[#111113]/98 border border-zinc-800 shadow-[0_24px_60px_rgba(0,0,0,0.85)] backdrop-blur-xl overflow-hidden animate-studio-enter"
        >
          {/* Header */}
          <div className="px-4 py-3.5 border-b border-zinc-800/80 bg-[#09090B]/80 space-y-2.5">
            <div className="flex items-start justify-between gap-2">
              <div className="space-y-0.5 min-w-0">
                <div className="flex items-center gap-2">
                  <span className="w-6 h-6 rounded-md bg-emerald-500/10 border border-emerald-500/25 flex items-center justify-center text-emerald-400 shrink-0">
                    <Gift className="w-3.5 h-3.5" strokeWidth={1.8} />
                  </span>
                  <h3 className="text-xs sm:text-sm font-semibold text-zinc-100 truncate">
                    Earn $5 in Studio Credits
                  </h3>
                </div>
                <p className="text-[11px] text-zinc-400 pl-8">
                  Non-cash studio credits for live campaign audits &amp; AI hooks
                </p>
              </div>

              <div className="flex items-center gap-1 shrink-0">
                {allCompleted && (
                  <button
                    type="button"
                    disabled={dismissing}
                    onClick={(e) => void handleDismiss(e)}
                    title="Dismiss completed checklist"
                    aria-label="Dismiss completed checklist"
                    className="p-1 rounded-md text-zinc-500 hover:text-zinc-200 hover:bg-zinc-800 cursor-pointer transition-colors"
                  >
                    <X className="w-3.5 h-3.5" strokeWidth={1.75} />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setExpanded(false)}
                  aria-label="Collapse checklist"
                  className="p-1 rounded-md text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800 cursor-pointer transition-colors"
                >
                  <ChevronDown className="w-4 h-4" strokeWidth={1.75} />
                </button>
              </div>
            </div>

            {/* 5-segment emerald bar + progress summary */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[11px] font-mono-num">
                <span className="text-zinc-400">
                  Unlocked{' '}
                  <span className="text-zinc-100 font-semibold">
                    ${earnedUsd.toFixed(2)} / $5.00
                  </span>{' '}
                  <span className="text-zinc-500">({completedCount * 5} / 25 Cr)</span>
                </span>
                <span className="text-emerald-400 font-semibold">
                  {completedCount}/{totalSteps}
                </span>
              </div>
              <div className="grid grid-cols-5 gap-1.5" aria-hidden="true">
                {CHECKLIST_STEPS.map((step, idx) => {
                  const done = idx < completedCount;
                  return (
                    <div
                      key={step.id}
                      className={`h-1.5 rounded-full transition-colors ${
                        done ? 'bg-emerald-500' : 'bg-zinc-800'
                      }`}
                    />
                  );
                })}
              </div>
            </div>
          </div>

          {/* 5 Checklist Rows */}
          <div className="p-2 space-y-1 max-h-72 overflow-y-auto">
            {CHECKLIST_STEPS.map((step) => {
              const isDone = Boolean(checklist.completedSteps?.[step.id]);
              return (
                <button
                  key={step.id}
                  type="button"
                  onClick={() => {
                    onNavigateTab(step.targetTab);
                    if (typeof window !== 'undefined' && window.innerWidth < 640) {
                      setExpanded(false);
                    }
                  }}
                  className={`w-full px-2.5 py-2 rounded-lg text-left flex items-center justify-between gap-2.5 transition-colors cursor-pointer border ${
                    isDone
                      ? 'bg-[#09090B]/60 border-zinc-800/60 text-zinc-400'
                      : 'bg-[#141417] hover:bg-zinc-800/80 border-zinc-800/80 hover:border-zinc-700 text-zinc-100'
                  }`}
                >
                  <div className="flex items-start gap-2.5 min-w-0">
                    {isDone ? (
                      <CheckCircle2
                        className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5"
                        strokeWidth={2}
                      />
                    ) : (
                      <Circle
                        className="w-4 h-4 text-zinc-600 shrink-0 mt-0.5"
                        strokeWidth={1.75}
                      />
                    )}
                    <div className="min-w-0">
                      <div
                        className={`text-xs font-medium leading-snug ${
                          isDone ? 'line-through text-zinc-500' : 'text-zinc-100'
                        }`}
                      >
                        {step.label}
                      </div>
                      <div className="text-[10px] font-mono-num text-zinc-500 mt-0.5">
                        Est. {step.estimatedTime}
                      </div>
                    </div>
                  </div>

                  <span
                    className={`px-2 py-0.5 rounded-md font-mono-num text-[10px] font-medium whitespace-nowrap shrink-0 ${
                      isDone
                        ? 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/20'
                        : 'bg-zinc-900 text-emerald-400 border border-zinc-800'
                    }`}
                  >
                    {isDone ? 'Claimed 5 Cr' : `${step.rewardLabel} (5 Cr)`}
                  </span>
                </button>
              );
            })}
          </div>

          {/* Footer Note */}
          <div className="px-4 py-2.5 border-t border-zinc-800/80 bg-[#09090B]/80 flex items-center justify-between text-[10px] text-zinc-500">
            <span className="inline-flex items-center gap-1">
              <Sparkles className="w-3 h-3 text-emerald-400" strokeWidth={1.75} />
              <span>Non-cash platform credits</span>
            </span>
            <span className="font-mono-num text-zinc-400">
              {allCompleted ? 'All $5.00 unlocked' : 'Auto-verified on completion'}
            </span>
          </div>
        </div>
      )}

      {/* Collapsed Bottom Pill (only rendered when not docked in sidebar) */}
      {!hideFloatingTrigger && (
        <button
          type="button"
          onClick={() => setExpanded((prev) => !prev)}
          aria-expanded={expanded}
          className="group inline-flex items-center gap-2.5 pl-3 pr-3 py-1.5 rounded-full bg-[#111113]/95 border border-zinc-800 hover:border-emerald-500/45 shadow-2xl backdrop-blur-md text-xs font-medium text-zinc-100 cursor-pointer transition-all"
        >
          <span className="w-6 h-6 rounded-full bg-emerald-500/10 border border-emerald-500/25 flex items-center justify-center text-emerald-400 shrink-0">
            <Gift className="w-3.5 h-3.5" strokeWidth={1.8} />
          </span>

          <span className="whitespace-nowrap tracking-tight">
            {allCompleted ? '$5 Studio Credits Earned' : 'Earn $5 in Studio Credits'}
          </span>

          {/* Circular SVG Ring Progress */}
          <span className="relative inline-flex items-center justify-center shrink-0" style={{ width: ringSize, height: ringSize }}>
            <svg
              width={ringSize}
              height={ringSize}
              viewBox={`0 0 ${ringSize} ${ringSize}`}
              className="-rotate-90"
              aria-hidden="true"
            >
              <circle
                cx={ringSize / 2}
                cy={ringSize / 2}
                r={radius}
                fill="none"
                stroke="rgba(255,255,255,0.1)"
                strokeWidth={strokeWidth}
              />
              <circle
                cx={ringSize / 2}
                cy={ringSize / 2}
                r={radius}
                fill="none"
                stroke="#10B981"
                strokeWidth={strokeWidth}
                strokeLinecap="round"
                strokeDasharray={circumference}
                strokeDashoffset={dashOffset}
                style={{ transition: 'stroke-dashoffset 450ms ease' }}
              />
            </svg>
            <span className="absolute inset-0 flex items-center justify-center text-[9px] font-mono-num font-semibold text-zinc-100 tabular-nums">
              {completedCount}/{totalSteps}
            </span>
          </span>

          {expanded ? (
            <ChevronDown className="w-3.5 h-3.5 text-zinc-400 shrink-0" strokeWidth={1.75} />
          ) : (
            <ChevronUp className="w-3.5 h-3.5 text-zinc-400 group-hover:text-emerald-400 shrink-0 transition-colors" strokeWidth={1.75} />
          )}
        </button>
      )}
    </div>
  );
}

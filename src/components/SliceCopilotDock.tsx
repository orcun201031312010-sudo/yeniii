import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  CalendarCheck,
  Crown,
  Loader2,
  Minimize2,
  RotateCcw,
  Send,
  ShieldCheck,
  Wand2,
} from 'lucide-react';
import type {
  Campaign,
  PublicUser,
  SliceChatMessage,
  SliceMascotMood,
  SliceOnboardingProfile,
  SliceSuggestedAction,
} from '../../shared/types';
import { resolveCampaignBioRequirement } from '../../shared/engine';
import { SliceMascot3D } from './BrandMark';
import { api, type TrackerPayload } from '../lib/api';
import { playCopyTick } from '../utils/studioSound';
import { playSliceTick } from '../utils/soundFx';
import { trackEvent } from '../utils/telemetry';

import type { SidebarTabId } from './WorkspaceSidebar';

export interface SliceCopilotDockProps {
  user: PublicUser | null;
  activeTab: SidebarTabId;
  activeCampaign: Campaign | null;
  trackerPayload?: TrackerPayload | null;
  onNavigateTab: (tabId: SidebarTabId) => void;
  onRunAuditQuick?: () => void;
  onGenerateHooksQuick?: () => void;
  onOpenPricing?: () => void;
}

const CHAT_STORAGE_KEY_PREFIX = 'clipfy_slice_chat_history_v2';

const QUICK_PROMPTS = [
  'Plan my daily sprint for my monthly goal',
  'How do I beat Top #1 on this campaign?',
  'Write a 3-second hook for my niche',
  'Audit my caption for hidden dealbreakers',
];

function stripSliceEmojis(text: string): string {
  return text
    .replace(
      /([\u2700-\u27BF]|[\uE000-\uF8FF]|\uD83C[\uDC00-\uDFFF]|\uD83D[\uDC00-\uDFFF]|[\u2011-\u26FF]|\uD83E[\uDD10-\uDDFF])/g,
      ''
    )
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function readLocalOnboardingProfile(): SliceOnboardingProfile | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem('clipfy_onboarding_profile');
    if (raw) {
      return JSON.parse(raw) as SliceOnboardingProfile;
    }
  } catch {
    // Ignore storage errors
  }
  return null;
}

function formatStudioTimestamp(): string {
  return new Date().toLocaleTimeString('en-US', {
    hour: '2-digit',
    minute: '2-digit',
  });
}

function buildPersonalizedGreeting(params: {
  displayName: string;
  monthlyGoal: string;
  streakDays: number;
  niche: string;
  activeCampaign: Campaign | null;
}): string {
  const { displayName, monthlyGoal, streakDays, niche, activeCampaign } = params;
  const calibrationSignals: string[] = [];

  if (monthlyGoal) {
    calibrationSignals.push(`${monthlyGoal} target`);
  }
  if (streakDays > 0) {
    calibrationSignals.push(`${streakDays.toLocaleString('en-US')}-day streak`);
  }
  if (niche) {
    calibrationSignals.push(`${niche} DNA`);
  }

  const profileSentence =
    calibrationSignals.length > 0
      ? `Your ${calibrationSignals.join(' · ')} ${
          calibrationSignals.length > 1 ? 'are' : 'is'
        } active.`
      : 'Your Content Rewards studio profile is calibrated.';

  const campaignSentence = activeCampaign
    ? ` Active brief: ${activeCampaign.title}${
        typeof activeCampaign.cpmRate === 'number' && activeCampaign.cpmRate > 0
          ? ` ($${activeCampaign.cpmRate.toLocaleString('en-US', {
              minimumFractionDigits: 2,
              maximumFractionDigits: 2,
            })} CPM)`
          : ''
      }.`
    : ' Select or paste a campaign brief to calibrate hooks and compliance rules.';

  return `Welcome back, ${displayName}. ${profileSentence}${campaignSentence}`;
}

export function SliceCopilotDock({
  user,
  activeTab,
  activeCampaign,
  trackerPayload,
  onNavigateTab,
  onRunAuditQuick,
  onGenerateHooksQuick,
  onOpenPricing,
}: SliceCopilotDockProps) {
  const [minimized, setMinimized] = useState(false);

  const displayName = useMemo(() => {
    return (
      user?.name?.trim() ||
      user?.handle?.trim() ||
      user?.email?.split('@')[0]?.trim() ||
      'Creator'
    );
  }, [user?.name, user?.handle, user?.email]);

  const localProfile = useMemo(() => {
    return user?.onboardingProfile || readLocalOnboardingProfile();
  }, [user?.onboardingProfile]);

  const monthlyGoalLabel = useMemo(() => {
    const fromProfile = localProfile?.monthlyGoal?.trim();
    if (fromProfile) return fromProfile;
    if (typeof user?.monthlyGoalUsd === 'number' && user.monthlyGoalUsd > 0) {
      return `$${user.monthlyGoalUsd.toLocaleString('en-US')}/mo`;
    }
    return '';
  }, [localProfile?.monthlyGoal, user?.monthlyGoalUsd]);

  const streakDays = useMemo(() => {
    return typeof user?.streakDays === 'number' && user.streakDays > 0
      ? Math.round(user.streakDays)
      : 0;
  }, [user?.streakDays]);

  const primaryNiche = useMemo(() => {
    return (
      user?.clipperDna?.primaryPillars?.[0]?.trim() ||
      localProfile?.niches?.[0]?.trim() ||
      ''
    );
  }, [user?.clipperDna?.primaryPillars, localProfile?.niches]);

  const greetingContent = useMemo(
    () =>
      buildPersonalizedGreeting({
        displayName,
        monthlyGoal: monthlyGoalLabel,
        streakDays,
        niche: primaryNiche,
        activeCampaign,
      }),
    [displayName, monthlyGoalLabel, streakDays, primaryNiche, activeCampaign]
  );

  const storageKey = user?.id
    ? `${CHAT_STORAGE_KEY_PREFIX}_${user.id}`
    : CHAT_STORAGE_KEY_PREFIX;

  const [messages, setMessages] = useState<SliceChatMessage[]>(() => {
    try {
      if (typeof window !== 'undefined') {
        const saved = window.sessionStorage.getItem(storageKey);
        if (saved) {
          const parsed = JSON.parse(saved);
          if (Array.isArray(parsed) && parsed.length > 0) {
            return parsed;
          }
        }
      }
    } catch {
      // Ignore storage errors
    }
    return [
      {
        id: 'init_welcome',
        role: 'assistant',
        content: greetingContent,
        mood: 'verified',
        timestamp: formatStudioTimestamp(),
      },
    ];
  });

  // Keep the initial greeting fresh with live workspace context before user starts chatting
  useEffect(() => {
    setMessages((prev) => {
      if (prev.length === 1 && prev[0].id.startsWith('init_')) {
        if (prev[0].content === greetingContent) return prev;
        return [
          {
            ...prev[0],
            content: greetingContent,
          },
        ];
      }
      return prev;
    });
  }, [greetingContent]);

  const [input, setInput] = useState('');
  const [isThinking, setIsThinking] = useState(false);
  const [activeMood, setActiveMood] = useState<SliceMascotMood>('verified');
  const [remainingDaily, setRemainingDaily] = useState<number | null>(() => {
    if (!user) return null;
    const today = new Date().toISOString().slice(0, 10);
    const used =
      user.sliceChatUsageDate === today
        ? Math.max(0, Math.round(Number(user.sliceChatUsageCount ?? 0) || 0))
        : 0;
    return Math.max(0, 8 - used);
  });
  const [quotaExceeded, setQuotaExceeded] = useState(false);

  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const isPro =
    user?.planTier === 'pro' ||
    user?.planTier === 'agency' ||
    Boolean(user?.is_admin);

  useEffect(() => {
    try {
      if (typeof window !== 'undefined') {
        window.sessionStorage.setItem(storageKey, JSON.stringify(messages));
      }
    } catch {
      // Ignore storage errors
    }
  }, [messages, storageKey]);

  useEffect(() => {
    if (!minimized && scrollContainerRef.current) {
      scrollContainerRef.current.scrollTop =
        scrollContainerRef.current.scrollHeight;
    }
  }, [messages, isThinking, minimized]);

  const handleClearChat = () => {
    playCopyTick();
    const resetList: SliceChatMessage[] = [
      {
        id: `init_${Date.now()}`,
        role: 'assistant',
        content: greetingContent,
        mood: 'verified',
        timestamp: formatStudioTimestamp(),
      },
    ];
    setMessages(resetList);
    setActiveMood('verified');
    setQuotaExceeded(false);
  };

  const handleSendMessage = async (textToSend: string) => {
    const text = stripSliceEmojis(textToSend);
    if (!text || isThinking) return;

    playCopyTick();
    setInput('');
    setIsThinking(true);
    setActiveMood('thinking');

    const userMessage: SliceChatMessage = {
      id: `user_${Date.now()}`,
      role: 'user',
      content: text,
      timestamp: formatStudioTimestamp(),
    };

    setMessages((prev) => [...prev, userMessage]);
    trackEvent('slice_chat_sent', {
      page: `/workspace/${activeTab}`,
      metadata: {
        tab: activeTab,
        hasCampaign: Boolean(activeCampaign),
      },
    });

    const resolvedProfile =
      user?.onboardingProfile || readLocalOnboardingProfile();

    const campaignSummary = activeCampaign
      ? {
          title: activeCampaign.title,
          cpm: activeCampaign.cpmRate,
          remainingBudget: activeCampaign.budgetRemaining,
          budgetRemainingPercent: activeCampaign.budgetRemainingPercent,
          cutoffDate: activeCampaign.startDate,
          rules: activeCampaign.rules
            ? [
                ...(activeCampaign.rules.contentRules?.map((r) => r.text) || []),
                ...(activeCampaign.rules.prohibitedContent?.map((r) => r.text) ||
                  []),
                ...(activeCampaign.rules.aiBanReasons || []),
              ].filter(Boolean)
            : [],
          requiredTags: activeCampaign.rules?.mandatoryHashtags || [],
          bioUrl: resolveCampaignBioRequirement(activeCampaign).bioUrl || undefined,
        }
      : null;

    const clipsSummary = trackerPayload
      ? {
          totalClips: trackerPayload.clips?.length || 0,
          totalViews: trackerPayload.totalViews || 0,
          totalEarnings: trackerPayload.totalEstimatedEarnings || 0,
        }
      : null;

    try {
      const historyPayload = messages.slice(-6).map((m) => ({
        role: m.role,
        content: m.content,
      }));

      const res = await api.sliceChat({
        message: text,
        history: historyPayload,
        studioContext: {
          onboardingProfile: resolvedProfile,
          clipperDna: user?.clipperDna || null,
          activeCampaign: campaignSummary,
          myClipsSummary: clipsSummary,
          currentTab: activeTab,
        },
      });

      if (res.quotaExceeded) {
        setQuotaExceeded(true);
        setActiveMood('alert');
      } else {
        setActiveMood(res.mood || 'verified');
      }

      if (typeof res.remainingDailyMessages === 'number') {
        setRemainingDaily(res.remainingDailyMessages);
      }

      const assistantMessage: SliceChatMessage = {
        id: `asst_${Date.now()}`,
        role: 'assistant',
        content: stripSliceEmojis(res.reply),
        mood: res.mood,
        suggestedAction: res.suggestedAction
          ? {
              ...res.suggestedAction,
              label: stripSliceEmojis(res.suggestedAction.label),
            }
          : undefined,
        timestamp: formatStudioTimestamp(),
      };

      setMessages((prev) => [...prev, assistantMessage]);
      playSliceTick();
    } catch (err) {
      setActiveMood('alert');
      const errMessage: SliceChatMessage = {
        id: `err_${Date.now()}`,
        role: 'assistant',
        content:
          err instanceof Error
            ? stripSliceEmojis(err.message)
            : 'Unable to communicate with SLICE co-pilot. Check network connection.',
        mood: 'alert',
        timestamp: formatStudioTimestamp(),
      };
      setMessages((prev) => [...prev, errMessage]);
    } finally {
      setIsThinking(false);
    }
  };

  const handleExecuteAction = (action?: SliceSuggestedAction) => {
    if (!action) return;
    playCopyTick();
    onNavigateTab(action.targetTab);
    if (action.targetTab === 'studio' && onGenerateHooksQuick) {
      onGenerateHooksQuick();
    } else if (action.targetTab === 'shield' && onRunAuditQuick) {
      onRunAuditQuick();
    }
  };

  const handleQuickAuditDraft = () => {
    playCopyTick();
    onNavigateTab('shield');
    onRunAuditQuick?.();
  };

  const handleQuickGenerateHooks = () => {
    playCopyTick();
    onNavigateTab('studio');
    onGenerateHooksQuick?.();
  };

  const handleQuickPlanDailySprint = () => {
    const goalPart = monthlyGoalLabel
      ? `for my ${monthlyGoalLabel} target`
      : 'for my monthly payout goal';
    const campaignPart = activeCampaign
      ? ` on ${activeCampaign.title} ($${(activeCampaign.cpmRate || 0).toLocaleString(
          'en-US',
          { minimumFractionDigits: 2, maximumFractionDigits: 2 }
        )} CPM)`
      : '';
    void handleSendMessage(`Plan my daily sprint ${goalPart}${campaignPart}.`);
  };

  return (
    <aside
      aria-label="SLICE Studio Co-Pilot"
      className={
        minimized
          ? 'fixed bottom-16 right-3 sm:bottom-4 sm:right-[126px] z-40 flex flex-col items-end gap-2 pointer-events-auto select-none'
          : 'fixed inset-x-3 bottom-3 z-[10000] sm:inset-auto sm:bottom-4 sm:right-[126px] sm:z-40 flex flex-col items-stretch sm:items-end gap-2 pointer-events-auto select-none'
      }
    >
      {minimized ? (
        <button
          type="button"
          onClick={() => {
            playCopyTick();
            setMinimized(false);
          }}
          className="group flex items-center gap-2.5 px-3 py-2 sm:px-3.5 sm:py-2.5 rounded-2xl bg-[#111113]/95 border border-zinc-800 hover:border-emerald-500/40 shadow-2xl backdrop-blur-md transition-all cursor-pointer"
        >
          <SliceMascot3D
            mood={activeMood}
            size="sm"
            interactive={false}
            hideSpeechBubble={true}
          />
          <div className="flex flex-col items-start leading-none pr-1">
            <span className="text-xs font-semibold text-zinc-100 group-hover:text-emerald-400 transition-colors flex items-center gap-1.5">
              <span>SLICE Co-Pilot</span>
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
            </span>
            <span className="text-[10px] text-zinc-400 mt-1 max-w-[160px] sm:max-w-[180px] truncate">
              {isThinking
                ? 'Thinking...'
                : `Welcome back, ${displayName}`}
            </span>
          </div>
        </button>
      ) : (
        <div className="w-full max-h-[75vh] h-[75vh] sm:w-[400px] sm:h-[540px] sm:max-h-[540px] rounded-2xl bg-[#111113]/95 border border-zinc-800 shadow-2xl backdrop-blur-xl flex flex-col overflow-hidden animate-studio-enter">
          {/* Header */}
          <div className="px-4 py-3 border-b border-zinc-800/80 bg-[#09090B]/80 flex items-center justify-between gap-2 shrink-0">
            <div className="flex items-center gap-2.5 min-w-0">
              <SliceMascot3D
                mood={activeMood}
                size="sm"
                interactive={false}
                hideSpeechBubble={true}
              />
              <div className="min-w-0">
                <h4 className="text-xs font-semibold text-zinc-100 flex items-center gap-1.5">
                  <span>SLICE Co-Pilot</span>
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                </h4>
                <div className="flex items-center gap-2 text-[10px] text-zinc-400 font-mono-num mt-0.5 truncate">
                  <span className="capitalize">
                    {activeTab.replace('_', ' ')} context
                  </span>
                  <span className="text-zinc-600">/</span>
                  <span>
                    {isPro
                      ? 'Pro Unlimited'
                      : `${remainingDaily ?? 8}/8 daily`}
                  </span>
                </div>
              </div>
            </div>

            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={handleClearChat}
                title="Clear chat history"
                aria-label="Clear chat"
                className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800/80 transition-colors cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" strokeWidth={1.75} />
              </button>
              <button
                type="button"
                onClick={() => setMinimized(true)}
                title="Minimize drawer"
                aria-label="Minimize co-pilot"
                className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800/80 transition-colors cursor-pointer"
              >
                <Minimize2 className="w-3.5 h-3.5" strokeWidth={1.75} />
              </button>
            </div>
          </div>

          {/* Quick-Prompt Chips Strip */}
          <div className="px-3 py-2 border-b border-zinc-800/60 bg-[#111113] overflow-x-auto flex items-center gap-1.5 shrink-0 scrollbar-none">
            {QUICK_PROMPTS.map((promptText, i) => (
              <button
                key={i}
                type="button"
                disabled={isThinking}
                onClick={() => void handleSendMessage(promptText)}
                className="px-2.5 py-1 rounded-lg bg-zinc-900/90 hover:bg-zinc-800 border border-zinc-800 hover:border-zinc-700 text-[11px] text-zinc-300 hover:text-zinc-100 whitespace-nowrap cursor-pointer transition-colors disabled:opacity-50 shrink-0 font-medium"
              >
                {promptText}
              </button>
            ))}
          </div>

          {/* Message List */}
          <div
            ref={scrollContainerRef}
            className="flex-1 p-4 overflow-y-auto space-y-3.5 select-text"
          >
            {messages.map((msg) => {
              const isUser = msg.role === 'user';
              const isInitialWelcome = !isUser && msg.id.startsWith('init_');

              return (
                <div
                  key={msg.id}
                  className={`flex flex-col ${
                    isUser ? 'items-end' : 'items-start'
                  } space-y-1.5`}
                >
                  <div
                    className={`max-w-[92%] rounded-xl px-3.5 py-2.5 text-xs leading-relaxed ${
                      isUser
                        ? 'bg-zinc-800 text-zinc-100 border border-zinc-700/60'
                        : 'bg-[#18181B] text-zinc-200 border border-zinc-800 shadow-sm'
                    }`}
                  >
                    <p className="whitespace-pre-line break-words">
                      {msg.content}
                    </p>

                    {/* 1-Click Actionable Studio Buttons on Initial Welcome */}
                    {isInitialWelcome && (
                      <div className="mt-3 pt-2.5 border-t border-zinc-800/80 flex flex-wrap gap-1.5">
                        <button
                          type="button"
                          onClick={handleQuickAuditDraft}
                          className="px-2.5 py-1.5 rounded-lg bg-[#09090B] hover:bg-zinc-900 border border-zinc-800 hover:border-emerald-500/40 text-[11px] font-medium text-zinc-200 hover:text-emerald-300 inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                        >
                          <ShieldCheck
                            className="w-3 h-3 text-emerald-400"
                            strokeWidth={1.75}
                          />
                          <span>Audit Draft</span>
                        </button>
                        <button
                          type="button"
                          onClick={handleQuickGenerateHooks}
                          className="px-2.5 py-1.5 rounded-lg bg-[#09090B] hover:bg-zinc-900 border border-zinc-800 hover:border-emerald-500/40 text-[11px] font-medium text-zinc-200 hover:text-emerald-300 inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                        >
                          <Wand2
                            className="w-3 h-3 text-emerald-400"
                            strokeWidth={1.75}
                          />
                          <span>Generate Hooks</span>
                        </button>
                        <button
                          type="button"
                          disabled={isThinking}
                          onClick={handleQuickPlanDailySprint}
                          className="px-2.5 py-1.5 rounded-lg bg-emerald-500/10 hover:bg-emerald-500/20 border border-emerald-500/30 text-[11px] font-semibold text-emerald-300 hover:text-emerald-200 inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
                        >
                          <CalendarCheck
                            className="w-3 h-3 text-emerald-400"
                            strokeWidth={1.75}
                          />
                          <span>Plan Daily Sprint</span>
                        </button>
                      </div>
                    )}

                    {/* 1-Click Executable Action Button inside SLICE Message */}
                    {msg.suggestedAction && (
                      <div className="mt-2.5 pt-2 border-t border-zinc-800/80">
                        <button
                          type="button"
                          onClick={() =>
                            handleExecuteAction(msg.suggestedAction)
                          }
                          className="w-full text-left px-2.5 py-1.5 rounded-lg bg-emerald-500/10 hover:bg-emerald-500/20 border border-emerald-500/25 text-[11px] font-semibold text-emerald-300 hover:text-emerald-200 inline-flex items-center justify-between gap-1.5 transition-colors cursor-pointer"
                        >
                          <span className="truncate">
                            {msg.suggestedAction.label}
                          </span>
                          <ArrowRight
                            className="w-3 h-3 shrink-0"
                            strokeWidth={2}
                          />
                        </button>
                      </div>
                    )}
                  </div>

                  <span className="text-[10px] font-mono-num text-zinc-500 px-1">
                    {msg.timestamp}
                  </span>
                </div>
              );
            })}

            {isThinking && (
              <div className="flex items-center gap-2 p-3 rounded-xl bg-[#18181B] border border-zinc-800 text-xs text-zinc-400 animate-pulse">
                <Loader2
                  className="w-3.5 h-3.5 animate-spin text-emerald-400 shrink-0"
                  strokeWidth={2}
                />
                <span>SLICE is computing algorithmic breakdown...</span>
              </div>
            )}

            {quotaExceeded && !isPro && (
              <div className="p-3.5 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs space-y-2 text-amber-200">
                <p className="font-semibold text-amber-300">
                  Starter Daily Quota Reached (8/8)
                </p>
                <p className="text-[11px] text-amber-200/80 leading-relaxed">
                  Unlock unlimited 24/7 SLICE co-pilot coaching, real-time
                  CapCut pacing blueprints, and priority brief audits on Clipfy
                  Pro.
                </p>
                {onOpenPricing && (
                  <button
                    type="button"
                    onClick={() => {
                      playCopyTick();
                      onOpenPricing();
                    }}
                    className="w-full h-8 rounded-lg bg-amber-500 hover:bg-amber-400 text-zinc-950 font-semibold text-xs inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                  >
                    <Crown className="w-3.5 h-3.5" strokeWidth={2} />
                    <span>Upgrade to Pro ($9/mo)</span>
                  </button>
                )}
              </div>
            )}
          </div>

          {/* Chat Input Bar */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleSendMessage(input);
            }}
            className="p-3 border-t border-zinc-800/80 bg-[#09090B]/90 flex items-center gap-2 shrink-0"
          >
            <input
              type="text"
              value={input}
              disabled={isThinking}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Ask SLICE about sprint math, hooks, or rules..."
              className="flex-1 h-9 px-3 rounded-lg bg-[#111113] border border-zinc-800 focus:border-zinc-600 text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none transition-colors"
            />
            <button
              type="submit"
              disabled={isThinking || !input.trim()}
              aria-label="Send message to SLICE"
              className="h-9 px-3 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-zinc-950 disabled:opacity-40 text-xs font-semibold inline-flex items-center justify-center gap-1 cursor-pointer transition-colors shrink-0 shadow-sm shadow-emerald-500/20"
            >
              <Send className="w-3.5 h-3.5" strokeWidth={2} />
            </button>
          </form>
        </div>
      )}
    </aside>
  );
}

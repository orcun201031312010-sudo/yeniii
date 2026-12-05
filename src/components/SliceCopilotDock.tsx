import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  Bot,
  Crown,
  Maximize2,
  Minimize2,
  RotateCcw,
  Send,
  Sparkles,
  Zap,
  Loader2,
} from 'lucide-react';
import type { Campaign, PublicUser, SliceChatMessage, SliceMascotMood } from '../../shared/types';
import { SliceMascot3D } from './BrandMark';
import { api, type TrackerPayload } from '../lib/api';
import { playCopyTick, playScanComplete } from '../utils/studioSound';

export interface SliceCopilotDockProps {
  user: PublicUser | null;
  activeTab: 'brief' | 'studio' | 'shield' | 'radar' | 'channels' | 'my_clips';
  activeCampaign: Campaign | null;
  trackerPayload?: TrackerPayload | null;
  onNavigateTab: (tabId: 'brief' | 'studio' | 'shield' | 'radar' | 'channels' | 'my_clips') => void;
  onRunAuditQuick?: () => void;
  onGenerateHooksQuick?: () => void;
  onOpenPricing?: () => void;
}

const CHAT_STORAGE_KEY = 'clipfy_slice_chat_history_v1';

const QUICK_PROMPTS = [
  'Plan my daily sprint for my monthly goal',
  'How do I beat Top #1 on this campaign?',
  'Write a 3-second hook for my niche',
  'Audit my caption for hidden dealbreakers',
];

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
  const [messages, setMessages] = useState<SliceChatMessage[]>(() => {
    try {
      if (typeof window !== 'undefined') {
        const saved = sessionStorage.getItem(CHAT_STORAGE_KEY);
        if (saved) {
          const parsed = JSON.parse(saved);
          if (Array.isArray(parsed) && parsed.length > 0) return parsed;
        }
      }
    } catch {
      // Ignore storage errors
    }
    return [
      {
        id: 'init_1',
        role: 'assistant',
        content: 'SLICE Studio Co-Pilot online. Calibrated for Content Rewards payouts, high-retention hooks, and algorithmic compliance. Ask me anything or select a sprint prompt below.',
        mood: 'verified',
        timestamp: new Date().toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' }),
      },
    ];
  });

  const [input, setInput] = useState('');
  const [isThinking, setIsThinking] = useState(false);
  const [activeMood, setActiveMood] = useState<SliceMascotMood>('idle');
  const [remainingDaily, setRemainingDaily] = useState<number | null>(null);
  const [quotaExceeded, setQuotaExceeded] = useState(false);

  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const isPro = user?.planTier === 'pro' || user?.planTier === 'agency' || Boolean(user?.is_admin);

  // Sync message history to sessionStorage
  useEffect(() => {
    try {
      if (typeof window !== 'undefined') {
        sessionStorage.setItem(CHAT_STORAGE_KEY, JSON.stringify(messages));
      }
    } catch {
      // Ignore
    }
  }, [messages]);

  // Auto-scroll to bottom of chat
  useEffect(() => {
    if (!minimized && scrollContainerRef.current) {
      scrollContainerRef.current.scrollTop = scrollContainerRef.current.scrollHeight;
    }
  }, [messages, isThinking, minimized]);

  const handleClearChat = () => {
    playCopyTick();
    const resetList: SliceChatMessage[] = [
      {
        id: `init_${Date.now()}`,
        role: 'assistant',
        content: 'Studio conversation cleared. Ready for your next sprint analysis or hook breakdown.',
        mood: 'idle',
        timestamp: new Date().toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' }),
      },
    ];
    setMessages(resetList);
    setActiveMood('idle');
    setQuotaExceeded(false);
  };

  const handleSendMessage = async (textToSend: string) => {
    const text = textToSend.trim();
    if (!text || isThinking) return;

    playCopyTick();
    setInput('');
    setIsThinking(true);
    setActiveMood('thinking');

    const userMessage: SliceChatMessage = {
      id: `user_${Date.now()}`,
      role: 'user',
      content: text,
      timestamp: new Date().toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' }),
    };

    setMessages((prev) => [...prev, userMessage]);

    // Build rich studio context
    let localProfile = user?.onboardingProfile || null;
    if (!localProfile && typeof window !== 'undefined') {
      try {
        const raw = localStorage.getItem('clipfy_onboarding_profile');
        if (raw) localProfile = JSON.parse(raw);
      } catch {
        // Ignore
      }
    }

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
                ...(activeCampaign.rules.prohibitedContent?.map((r) => r.text) || []),
                ...(activeCampaign.rules.aiBanReasons || []),
              ].filter(Boolean)
            : [],
          requiredTags: activeCampaign.rules?.mandatoryHashtags || [],
          bioUrl: activeCampaign.rules?.requiredBioUrls?.[0]?.url,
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
          onboardingProfile: localProfile,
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
        content: res.reply,
        mood: res.mood,
        suggestedAction: res.suggestedAction,
        timestamp: new Date().toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' }),
      };

      setMessages((prev) => [...prev, assistantMessage]);
      playScanComplete();
    } catch (err) {
      setActiveMood('alert');
      const errMessage: SliceChatMessage = {
        id: `err_${Date.now()}`,
        role: 'assistant',
        content:
          err instanceof Error
            ? err.message
            : 'Unable to communicate with SLICE co-pilot. Check network connection.',
        mood: 'alert',
        timestamp: new Date().toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' }),
      };
      setMessages((prev) => [...prev, errMessage]);
    } finally {
      setIsThinking(false);
    }
  };

  const handleExecuteAction = (action?: { label: string; targetTab: any; payload?: string }) => {
    if (!action) return;
    playCopyTick();
    onNavigateTab(action.targetTab);
    if (action.targetTab === 'studio' && onGenerateHooksQuick) {
      onGenerateHooksQuick();
    } else if (action.targetTab === 'shield' && onRunAuditQuick) {
      onRunAuditQuick();
    }
  };

  return (
    <aside
      aria-label="SLICE Studio Co-Pilot"
      className="fixed bottom-4 right-4 z-40 flex flex-col items-end gap-2 pointer-events-auto select-none"
    >
      {minimized ? (
        <button
          type="button"
          onClick={() => {
            playCopyTick();
            setMinimized(false);
          }}
          className="group flex items-center gap-2.5 px-3.5 py-2.5 rounded-2xl bg-[#111113]/95 border border-zinc-800 hover:border-emerald-500/40 shadow-2xl backdrop-blur-md transition-all cursor-pointer"
        >
          <SliceMascot3D mood={activeMood} size="sm" interactive={false} />
          <div className="flex flex-col items-start leading-none pr-1">
            <span className="text-xs font-semibold text-zinc-100 group-hover:text-emerald-400 transition-colors flex items-center gap-1.5">
              <span>SLICE Co-Pilot</span>
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
            </span>
            <span className="text-[10px] text-zinc-400 mt-1">
              {isThinking ? 'Thinking...' : 'Click to expand studio chat'}
            </span>
          </div>
        </button>
      ) : (
        <div className="w-[360px] sm:w-[400px] h-[540px] rounded-2xl bg-[#111113]/95 border border-zinc-800 shadow-2xl backdrop-blur-xl flex flex-col overflow-hidden animate-studio-enter">
          {/* Header */}
          <div className="px-4 py-3 border-b border-zinc-800/80 bg-[#09090B]/80 flex items-center justify-between gap-2 shrink-0">
            <div className="flex items-center gap-2.5">
              <SliceMascot3D mood={activeMood} size="sm" interactive={false} />
              <div>
                <h4 className="text-xs font-semibold text-zinc-100 flex items-center gap-1.5">
                  <span>SLICE Co-Pilot</span>
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                </h4>
                <div className="flex items-center gap-2 text-[10px] text-zinc-400 font-mono-num mt-0.5">
                  <span className="capitalize">{activeTab.replace('_', ' ')} context</span>
                  <span className="text-zinc-600">/</span>
                  <span>{isPro ? 'Pro Unlimited' : `${remainingDaily ?? 8}/8 daily`}</span>
                </div>
              </div>
            </div>

            <div className="flex items-center gap-1">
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
                onClick={() => handleSendMessage(promptText)}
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
              return (
                <div
                  key={msg.id}
                  className={`flex flex-col ${isUser ? 'items-end' : 'items-start'} space-y-1.5`}
                >
                  <div
                    className={`max-w-[88%] rounded-xl px-3.5 py-2.5 text-xs leading-relaxed ${
                      isUser
                        ? 'bg-zinc-800 text-zinc-100 border border-zinc-700/60'
                        : 'bg-[#18181B] text-zinc-200 border border-zinc-800 shadow-sm'
                    }`}
                  >
                    <p className="whitespace-pre-line break-words">{msg.content}</p>

                    {/* 1-Click Executable Action Button inside SLICE Message */}
                    {msg.suggestedAction && (
                      <div className="mt-2.5 pt-2 border-t border-zinc-800/80">
                        <button
                          type="button"
                          onClick={() => handleExecuteAction(msg.suggestedAction)}
                          className="w-full text-left px-2.5 py-1.5 rounded-lg bg-emerald-500/10 hover:bg-emerald-500/20 border border-emerald-500/25 text-[11px] font-semibold text-emerald-300 hover:text-emerald-200 inline-flex items-center justify-between gap-1.5 transition-colors cursor-pointer"
                        >
                          <span className="truncate">{msg.suggestedAction.label}</span>
                          <ArrowRight className="w-3 h-3 shrink-0" strokeWidth={2} />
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
                <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-400 shrink-0" strokeWidth={2} />
                <span>SLICE is computing algorithmic breakdown...</span>
              </div>
            )}

            {quotaExceeded && !isPro && (
              <div className="p-3.5 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs space-y-2 text-amber-200">
                <p className="font-semibold text-amber-300">
                  Starter Daily Quota Reached (8/8)
                </p>
                <p className="text-[11px] text-amber-200/80 leading-relaxed">
                  Unlock unlimited 24/7 SLICE co-pilot coaching, real-time CapCut pacing blueprints, and priority brief audits on Clipfy Pro.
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
              handleSendMessage(input);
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

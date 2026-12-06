import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  Calculator,
  Check,
  ChevronDown,
  ChevronUp,
  Crown,
  ExternalLink,
  FileText,
  Film,
  Image as ImageIcon,
  Layers,
  Loader2,
  Mic,
  MicOff,
  Minimize2,
  Plus,
  RotateCcw,
  Send,
  Sparkles,
  X,
} from 'lucide-react';
import type {
  Campaign,
  PublicUser,
  SliceChatAttachmentSummary,
  SliceChatMessage,
  SliceExtractedRulesPayload,
  SliceMediaAttachment,
  SliceOnboardingProfile,
  SliceReasoningMode,
  SliceSuggestedAction,
  SliceUiAction,
} from '../../shared/types';
import { resolveCampaignBioRequirement } from '../../shared/engine';
import { api, type TrackerPayload } from '../lib/api';
import {
  buildSliceBubbleLine,
  buildSliceCampaignContextPayload,
  computePayoutSimulation,
  deriveSliceMood,
  SLICE_QUICK_ACTIONS,
  stripSliceEmojis,
  type SliceEdgeMood,
} from '../lib/sliceCompanionHelpers';
import { playCopyTick } from '../utils/studioSound';
import { playSliceTick } from '../utils/soundFx';
import { trackEvent } from '../utils/telemetry';
import type { SidebarTabId } from './WorkspaceSidebar';

export interface SliceEdgeCompanionProps {
  user: PublicUser | null;
  activeTab?: SidebarTabId;
  isLandingView?: boolean;
  activeCampaign: Campaign | null;
  trackerPayload?: TrackerPayload | null;
  isAnalyzing?: boolean;
  onNavigateTab?: (tabId: SidebarTabId) => void;
  onOpenStudio?: () => void;
  onApplyCaption?: (caption: string) => void;
  onOpenSourceFolder?: (sourceUrl?: string) => void;
  onSyncExtractedRules?: (rules: SliceExtractedRulesPayload) => void;
  onOpenPricing?: () => void;
  onOpenAuth?: (mode: 'login' | 'register') => void;
}

const EDGE_CHAT_STORAGE_PREFIX = 'clipfy_slice_edge_chat_v2';
const SLICE_BUBBLES_MUTED_KEY = 'sliceBubblesMuted';
const AUTO_ALERT_DISMISS_MS = 5_000;
const MAX_LOCAL_ATTACHMENTS = 3;
const MAX_LOCAL_ATTACHMENT_BYTES = 18 * 1024 * 1024;

function readSessionBubblesMuted(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.sessionStorage.getItem(SLICE_BUBBLES_MUTED_KEY) === 'true';
  } catch {
    return false;
  }
}

function writeSessionBubblesMuted(muted: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.setItem(SLICE_BUBBLES_MUTED_KEY, muted ? 'true' : 'false');
  } catch {
    // Ignore storage restrictions
  }
}

function hasCriticalCampaignAlert(campaign: Campaign | null): boolean {
  if (!campaign) return false;
  const pct =
    typeof campaign.budgetRemainingPercent === 'number' &&
    Number.isFinite(campaign.budgetRemainingPercent)
      ? campaign.budgetRemainingPercent
      : null;
  if (pct !== null && pct <= 15) return true;

  const bioReq = resolveCampaignBioRequirement(campaign);
  if (bioReq.mode !== 'none') return true;

  if (
    campaign.rules?.pinnedCommentRule &&
    campaign.rules.pinnedCommentRule.trim().length > 0
  ) {
    return true;
  }

  const corpus = [
    campaign.summary || '',
    ...(campaign.rules?.contentRules || []).map((r) => r.text),
    ...(campaign.rules?.prohibitedContent || []).map((r) => r.text),
    ...(campaign.rules?.otherRequirements || []).map((r) => r.text),
    ...(campaign.rules?.aiBanReasons || []),
  ].join('\n');

  return /\b(hidden\s+likes?|hide\s+(?:your\s+)?likes?|likes?\s+(?:cannot|must\s+not|not)\s+be\s+hidden|visible\s+likes?|do\s+not\s+hide\s+likes?)\b/i.test(
    corpus
  );
}

interface StagedAttachment extends SliceMediaAttachment {
  id: string;
  previewUrl?: string;
}

interface SpeechRecognitionAlternativeLike {
  transcript?: string;
}

interface SpeechRecognitionResultLike {
  isFinal?: boolean;
  0?: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike {
  results?: ArrayLike<SpeechRecognitionResultLike>;
}

interface SpeechRecognitionLike {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((ev: SpeechRecognitionEventLike) => void) | null;
  onerror: ((ev: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

const MODE_OPTIONS: Array<{
  id: SliceReasoningMode;
  label: string;
  hint: string;
}> = [
  { id: 'fast', label: 'Fast', hint: 'Instant brief & tag checks' },
  { id: 'high_thinking', label: 'High Thinking', hint: 'CPM, burn, velocity & DNA plan' },
  { id: 'strict_judge', label: 'Strict Judge', hint: 'Zero-payout trap audit' },
];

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

function formatTime(): string {
  return new Date().toLocaleTimeString('en-US', {
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatBytesCompact(bytes: number): string {
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function buildInitialGreeting(params: {
  displayName: string;
  activeCampaign: Campaign | null;
  isLandingView?: boolean;
}): string {
  const { displayName, activeCampaign, isLandingView } = params;
  if (activeCampaign) {
    const cpm =
      typeof activeCampaign.cpmRate === 'number' && activeCampaign.cpmRate > 0
        ? ` ($${activeCampaign.cpmRate.toFixed(2)} CPM)`
        : '';
    const pct =
      typeof activeCampaign.budgetRemainingPercent === 'number'
        ? ` with ${Math.round(activeCampaign.budgetRemainingPercent)}% pool left`
        : '';
    return `SLICE online in Clipfy Studio for ${stripSliceEmojis(activeCampaign.title)}${cpm}${pct}. Switch modes above or drop a screenshot, PDF, or draft clip to audit.`;
  }
  if (isLandingView) {
    return 'Welcome to Clipfy Studio. Ask how Content Rewards brief audits work, simulate payouts, or paste a campaign URL to begin.';
  }
  return `Ready, ${displayName}. Select or analyze a Content Rewards campaign to audit rules, verify screenshots, or build a posting strategy.`;
}

function getMoodMeta(mood: SliceEdgeMood): {
  label: string;
  accentHex: string;
  secondaryHex: string;
  shellBorder: string;
  shellGlow: string;
  labelColor: string;
} {
  switch (mood) {
    case 'hyped':
      return {
        label: 'High Opportunity',
        accentHex: '#34D399',
        secondaryHex: '#2DD4BF',
        shellBorder: 'border-emerald-400/60',
        shellGlow: 'shadow-[0_0_26px_rgba(52,211,153,0.34)]',
        labelColor: 'text-emerald-400',
      };
    case 'warning':
      return {
        label: 'Rule or Budget Alert',
        accentHex: '#F59E0B',
        secondaryHex: '#F43F5E',
        shellBorder: 'border-rose-500/60',
        shellGlow: 'shadow-[0_0_26px_rgba(244,63,94,0.3)]',
        labelColor: 'text-amber-400',
      };
    case 'thinking':
      return {
        label: 'Scanning',
        accentHex: '#06B6D4',
        secondaryHex: '#22D3EE',
        shellBorder: 'border-cyan-400/65',
        shellGlow: 'shadow-[0_0_28px_rgba(6,182,212,0.36)]',
        labelColor: 'text-cyan-400',
      };
    case 'idle':
    default:
      return {
        label: 'Studio Ready',
        accentHex: '#10B981',
        secondaryHex: '#34D399',
        shellBorder: 'border-zinc-700/90',
        shellGlow: 'shadow-[0_10px_28px_rgba(0,0,0,0.75)]',
        labelColor: 'text-emerald-400',
      };
  }
}

interface SliceCyberPodSvgProps {
  mood: SliceEdgeMood;
  compact?: boolean;
  eyeOffsetX?: number;
  eyeOffsetY?: number;
}

function SliceCyberPodSvg({
  mood,
  compact = false,
  eyeOffsetX = -2.2,
  eyeOffsetY = 0,
}: SliceCyberPodSvgProps) {
  const uid = useId().replace(/:/g, '');
  const meta = getMoodMeta(mood);
  const shellGrad = `slice-shell-${uid}`;
  const visorGrad = `slice-visor-${uid}`;
  const eyeGlow = `slice-eye-glow-${uid}`;

  const w = compact ? 36 : 58;
  const h = compact ? 36 : 62;

  return (
    <svg
      width={w}
      height={h}
      viewBox="0 0 64 68"
      fill="none"
      aria-hidden="true"
      className="shrink-0"
    >
      <defs>
        <linearGradient id={shellGrad} x1="12" y1="8" x2="54" y2="62" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#27272A" />
          <stop offset="52%" stopColor="#141417" />
          <stop offset="100%" stopColor="#09090B" />
        </linearGradient>
        <linearGradient id={visorGrad} x1="14" y1="22" x2="50" y2="46" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#050507" />
          <stop offset="100%" stopColor="#0C0C10" />
        </linearGradient>
        <filter id={eyeGlow} x="-35%" y="-35%" width="170%" height="170%">
          <feDropShadow
            dx="0"
            dy="0"
            stdDeviation="1.8"
            floodColor={meta.accentHex}
            floodOpacity="0.85"
          />
        </filter>
      </defs>

      <path
        d="M27 11 L30 5 L34 5 L37 11"
        stroke="#3F3F46"
        strokeWidth="1.5"
        fill="#18181B"
      />
      <rect
        x="30"
        y="3"
        width="4"
        height="3"
        rx="1.5"
        fill={meta.accentHex}
      />

      <rect
        x="8"
        y="11"
        width="48"
        height="50"
        rx="15"
        fill={`url(#${shellGrad})`}
        stroke={meta.accentHex}
        strokeOpacity={mood === 'idle' ? 0.35 : 0.72}
        strokeWidth="1.5"
      />

      <path
        d="M14 21 L26 13"
        stroke="#FFFFFF"
        strokeOpacity="0.14"
        strokeWidth="1.6"
        strokeLinecap="round"
      />

      <rect
        x="13"
        y="22"
        width="38"
        height="25"
        rx="8"
        fill={`url(#${visorGrad})`}
        stroke="#27272A"
        strokeWidth="1.2"
      />

      {mood === 'thinking' && (
        <rect
          x="15"
          y="25"
          width="34"
          height="19"
          rx="6"
          stroke={meta.secondaryHex}
          strokeOpacity="0.45"
          strokeWidth="1"
          strokeDasharray="6 4"
        />
      )}

      <g
        transform={`translate(${eyeOffsetX.toFixed(2)}, ${eyeOffsetY.toFixed(2)})`}
        filter={`url(#${eyeGlow})`}
        className={mood === 'thinking' ? '' : 'slice-eye-blink'}
      >
        {mood === 'hyped' ? (
          <>
            <path
              d="M19 36 Q23.5 29 28 36"
              stroke={meta.accentHex}
              strokeWidth="3.2"
              strokeLinecap="round"
            />
            <path
              d="M34 36 Q38.5 29 43 36"
              stroke={meta.secondaryHex}
              strokeWidth="3.2"
              strokeLinecap="round"
            />
          </>
        ) : mood === 'warning' ? (
          <>
            <path
              d="M18.5 29.5 L27.5 32.5"
              stroke={meta.secondaryHex}
              strokeWidth="2.4"
              strokeLinecap="round"
            />
            <path
              d="M43.5 29.5 L34.5 32.5"
              stroke={meta.secondaryHex}
              strokeWidth="2.4"
              strokeLinecap="round"
            />
            <rect
              x="20"
              y="33"
              width="6.5"
              height="7"
              rx="2.5"
              fill={meta.accentHex}
            />
            <rect
              x="35.5"
              y="33"
              width="6.5"
              height="7"
              rx="2.5"
              fill={meta.secondaryHex}
            />
          </>
        ) : mood === 'thinking' ? (
          <>
            <rect
              x="19"
              y="31"
              width="5.5"
              height="9"
              rx="2.5"
              fill={meta.accentHex}
            />
            <rect
              x="28.5"
              y="28.5"
              width="5.5"
              height="14"
              rx="2.5"
              fill={meta.secondaryHex}
            />
            <rect
              x="38"
              y="31"
              width="5.5"
              height="9"
              rx="2.5"
              fill={meta.accentHex}
            />
          </>
        ) : (
          <>
            <rect
              x="20"
              y="30"
              width="6.5"
              height="10.5"
              rx="3.2"
              fill={meta.accentHex}
            />
            <rect
              x="35"
              y="30"
              width="6.5"
              height="10.5"
              rx="3.2"
              fill={meta.secondaryHex}
            />
          </>
        )}
      </g>

      <line
        x1="24"
        y1="53.5"
        x2="40"
        y2="53.5"
        stroke={meta.accentHex}
        strokeOpacity="0.45"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
    </svg>
  );
}

function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const idx = result.indexOf('base64,');
      resolve(idx >= 0 ? result.slice(idx + 7) : result);
    };
    reader.onerror = () => reject(new Error(`Unable to read ${file.name}`));
    reader.readAsDataURL(file);
  });
}

export function SliceEdgeCompanion({
  user,
  activeTab = 'brief',
  isLandingView = false,
  activeCampaign,
  trackerPayload,
  isAnalyzing = false,
  onNavigateTab,
  onOpenStudio,
  onApplyCaption,
  onOpenSourceFolder,
  onSyncExtractedRules,
  onOpenPricing,
  onOpenAuth,
}: SliceEdgeCompanionProps) {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [autoBubbleVisible, setAutoBubbleVisible] = useState(false);
  const [hoverBubbleVisible, setHoverBubbleVisible] = useState(false);
  const [bubblesMuted, setBubblesMuted] = useState<boolean>(() => readSessionBubblesMuted());
  const [unreadAlert, setUnreadAlert] = useState(false);
  const [input, setInput] = useState('');
  const [mode, setMode] = useState<SliceReasoningMode>('fast');
  const [isChatThinking, setIsChatThinking] = useState(false);
  const [quotaExceeded, setQuotaExceeded] = useState(false);
  const [stagedAttachments, setStagedAttachments] = useState<StagedAttachment[]>([]);
  const [attachmentNotice, setAttachmentNotice] = useState<string | null>(null);
  const [isDraggingFiles, setIsDraggingFiles] = useState(false);
  const [appliedActionIds, setAppliedActionIds] = useState<Record<string, boolean>>({});

  // Payout Simulator state
  const [simulatorOpen, setSimulatorOpen] = useState(false);
  const [simAccounts, setSimAccounts] = useState(1);
  const [simClipsPerDay, setSimClipsPerDay] = useState(2);
  const [simAvgViews, setSimAvgViews] = useState(15000);

  // Voice-to-Hook Mic state
  const [isListening, setIsListening] = useState(false);
  const [voiceNotice, setVoiceNotice] = useState<string | null>(null);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);

  const [eyeOffset, setEyeOffset] = useState<{ x: number; y: number }>({
    x: -2.2,
    y: 0,
  });

  const scrollRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const hoverCloseTimerRef = useRef<number | null>(null);
  const lastAutoAlertMarkerRef = useRef<string | null>(
    activeCampaign ? `${activeCampaign.id}:${activeCampaign.updatedAt || ''}` : null
  );
  const wasAnalyzingRef = useRef<boolean>(isAnalyzing);

  const displayName = useMemo(
    () =>
      user?.name?.trim() ||
      user?.handle?.trim() ||
      user?.email?.split('@')[0]?.trim() ||
      'Creator',
    [user?.name, user?.handle, user?.email]
  );

  const isPro = Boolean(
    user?.planTier === 'pro' ||
      user?.planTier === 'agency' ||
      user?.ownPlanTier === 'agency' ||
      user?.is_admin
  );

  const [remainingDaily, setRemainingDaily] = useState<number | null>(() => {
    if (!user) return 2;
    const today = new Date().toISOString().slice(0, 10);
    const used =
      user.sliceChatUsageDate === today
        ? Math.max(0, Math.round(Number(user.sliceChatUsageCount ?? 0) || 0))
        : 0;
    const limit = isPro ? 5 : 8;
    return Math.max(0, limit - used);
  });

  useEffect(() => {
    if (!user) {
      setRemainingDaily(2);
      return;
    }
    const today = new Date().toISOString().slice(0, 10);
    const used =
      user.sliceChatUsageDate === today
        ? Math.max(0, Math.round(Number(user.sliceChatUsageCount ?? 0) || 0))
        : 0;
    const limit = isPro ? 5 : 8;
    setRemainingDaily(Math.max(0, limit - used));
  }, [user, isPro]);

  const storageKey = user?.id
    ? `${EDGE_CHAT_STORAGE_PREFIX}_${user.id}`
    : `${EDGE_CHAT_STORAGE_PREFIX}_guest`;

  const greetingText = useMemo(
    () =>
      buildInitialGreeting({
        displayName,
        activeCampaign,
        isLandingView,
      }),
    [displayName, activeCampaign, isLandingView]
  );

  const [messages, setMessages] = useState<SliceChatMessage[]>(() => {
    try {
      if (typeof window !== 'undefined') {
        const raw = window.sessionStorage.getItem(storageKey);
        if (raw) {
          const parsed = JSON.parse(raw);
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
        id: 'init_edge_welcome',
        role: 'assistant',
        content: greetingText,
        mood: 'idle',
        timestamp: formatTime(),
      },
    ];
  });

  useEffect(() => {
    try {
      if (typeof window !== 'undefined') {
        const raw = window.sessionStorage.getItem(storageKey);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed) && parsed.length > 0) {
            setMessages(parsed);
            return;
          }
        }
      }
    } catch {
      // Ignore storage errors
    }
    setMessages([
      {
        id: 'init_edge_welcome',
        role: 'assistant',
        content: greetingText,
        mood: 'idle',
        timestamp: formatTime(),
      },
    ]);
  }, [storageKey]);

  useEffect(() => {
    setMessages((prev) => {
      if (prev.length === 1 && prev[0].id.startsWith('init_')) {
        if (prev[0].content === greetingText) return prev;
        return [{ ...prev[0], content: greetingText }];
      }
      return prev;
    });
  }, [greetingText]);

  useEffect(() => {
    try {
      if (typeof window !== 'undefined') {
        // Persist lightweight metadata only (strip ephemeral blob preview URLs)
        const compact = messages.slice(-30).map((m) => ({
          ...m,
          attachments: m.attachments?.map(({ name, mimeType, kind }) => ({
            name,
            mimeType,
            kind,
          })),
        }));
        window.sessionStorage.setItem(storageKey, JSON.stringify(compact));
      }
    } catch {
      // Ignore storage errors
    }
  }, [messages, storageKey]);

  // Clean up speech recognition on unmount
  useEffect(() => {
    return () => {
      try {
        recognitionRef.current?.stop();
      } catch {
        // Ignore cleanup failure
      }
    };
  }, []);

  const mood = useMemo(
    () =>
      deriveSliceMood({
        activeCampaign,
        isAnalyzing,
        isChatThinking,
      }),
    [activeCampaign, isAnalyzing, isChatThinking]
  );

  const moodMeta = useMemo(() => getMoodMeta(mood), [mood]);

  const bubbleText = useMemo(() => {
    if (activeCampaign) {
      const pct =
        typeof activeCampaign.budgetRemainingPercent === 'number' &&
        Number.isFinite(activeCampaign.budgetRemainingPercent)
          ? Math.max(0, Math.round(activeCampaign.budgetRemainingPercent))
          : null;
      const bioReq = resolveCampaignBioRequirement(activeCampaign);
      if (pct !== null && pct <= 15) {
        return buildSliceBubbleLine({
          activeCampaign,
          mood,
          rotationIndex: 0,
        });
      }
      if (bioReq.mode === 'mention' && bioReq.bioMentions.length > 0 && !bioReq.bioUrl) {
        return stripSliceEmojis(
          `Watch out: this brief requires ${bioReq.bioMentions.join(' ')} in your profile bio. Click to review rules.`
        );
      }
    }
    return buildSliceBubbleLine({
      activeCampaign,
      mood,
      rotationIndex: 0,
    });
  }, [activeCampaign, mood]);

  const simCpm =
    typeof activeCampaign?.cpmRate === 'number' && activeCampaign.cpmRate > 0
      ? activeCampaign.cpmRate
      : 2.5;
  const simMaxClip =
    typeof activeCampaign?.maxPayoutPerClip === 'number' && activeCampaign.maxPayoutPerClip > 0
      ? activeCampaign.maxPayoutPerClip
      : undefined;
  const simBudgetRem =
    typeof activeCampaign?.budgetRemaining === 'number' && activeCampaign.budgetRemaining > 0
      ? activeCampaign.budgetRemaining
      : undefined;

  const simResult = useMemo(
    () =>
      computePayoutSimulation({
        accounts: simAccounts,
        clipsPerDay: simClipsPerDay,
        avgViewsPerClip: simAvgViews,
        cpmRate: simCpm,
        maxPayoutPerClip: simMaxClip,
        remainingBudget: simBudgetRem,
      }),
    [simAccounts, simClipsPerDay, simAvgViews, simCpm, simMaxClip, simBudgetRem]
  );

  // Subtle pointer gaze tracking biased leftward so SLICE looks into the active page
  useEffect(() => {
    if (typeof window === 'undefined' || drawerOpen) return;
    const reduced =
      window.matchMedia &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduced) return;

    let rafId = 0;
    const handlePointerMove = (e: MouseEvent) => {
      if (rafId) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = 0;
        const normX = (e.clientX / Math.max(1, window.innerWidth)) * 2 - 1;
        const normY = (e.clientY / Math.max(1, window.innerHeight)) * 2 - 1;
        const nextX = Math.max(-3.6, Math.min(-0.6, -2.4 + normX * 1.4));
        const nextY = Math.max(-2.2, Math.min(2.2, normY * 2.0));
        setEyeOffset({ x: nextX, y: nextY });
      });
    };

    window.addEventListener('mousemove', handlePointerMove, { passive: true });
    return () => {
      window.removeEventListener('mousemove', handlePointerMove);
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [drawerOpen]);

  // Clean up hover close timer on unmount
  useEffect(() => {
    return () => {
      if (hoverCloseTimerRef.current !== null) {
        window.clearTimeout(hoverCloseTimerRef.current);
      }
    };
  }, []);

  // Trigger brief auto-callout ONLY once when a newly analyzed campaign finishes loading with a critical alert
  useEffect(() => {
    if (isAnalyzing) {
      wasAnalyzingRef.current = true;
      setAutoBubbleVisible(false);
      return;
    }

    const finishedAnalyzing = wasAnalyzingRef.current;
    wasAnalyzingRef.current = false;

    if (!activeCampaign || !hasCriticalCampaignAlert(activeCampaign)) {
      setUnreadAlert(false);
      setAutoBubbleVisible(false);
      return;
    }

    if (!finishedAnalyzing) {
      return;
    }

    const marker = `${activeCampaign.id}:${activeCampaign.updatedAt || ''}`;
    if (marker === lastAutoAlertMarkerRef.current) {
      return;
    }
    lastAutoAlertMarkerRef.current = marker;
    setUnreadAlert(true);

    if (isLandingView) {
      setAutoBubbleVisible(false);
      return;
    }

    const isDesktop =
      typeof window !== 'undefined' && window.innerWidth >= 1024;
    if (!bubblesMuted && !drawerOpen && isDesktop) {
      setAutoBubbleVisible(true);
    }
  }, [activeCampaign, isAnalyzing, bubblesMuted, drawerOpen, isLandingView]);

  // Auto-dismiss any automatically opened campaign alert bubble after 5 seconds
  useEffect(() => {
    if (!autoBubbleVisible) return;
    const timer = window.setTimeout(() => {
      setAutoBubbleVisible(false);
    }, AUTO_ALERT_DISMISS_MS);
    return () => window.clearTimeout(timer);
  }, [autoBubbleVisible]);

  useEffect(() => {
    if (drawerOpen && scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [drawerOpen, messages, isChatThinking, simulatorOpen]);

  useEffect(() => {
    if (!drawerOpen) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setDrawerOpen(false);
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [drawerOpen]);

  const cancelHoverClose = () => {
    if (hoverCloseTimerRef.current !== null) {
      window.clearTimeout(hoverCloseTimerRef.current);
      hoverCloseTimerRef.current = null;
    }
  };

  const handleMascotOrBubbleEnter = () => {
    cancelHoverClose();
    if (typeof window !== 'undefined' && window.innerWidth < 1024) return;
    setHoverBubbleVisible(true);
  };

  const handleMascotOrBubbleLeave = () => {
    cancelHoverClose();
    hoverCloseTimerRef.current = window.setTimeout(() => {
      setHoverBubbleVisible(false);
      hoverCloseTimerRef.current = null;
    }, 140);
  };

  const handleDismissBubble = (e: React.MouseEvent) => {
    e.stopPropagation();
    cancelHoverClose();
    setAutoBubbleVisible(false);
    setHoverBubbleVisible(false);
    setBubblesMuted(true);
    writeSessionBubblesMuted(true);
  };

  const handleToggleAutoAlerts = () => {
    playCopyTick();
    setBubblesMuted((prev) => {
      const nextMuted = !prev;
      writeSessionBubblesMuted(nextMuted);
      if (nextMuted) {
        setAutoBubbleVisible(false);
      }
      return nextMuted;
    });
  };

  const handleOpenDrawer = () => {
    playCopyTick();
    cancelHoverClose();
    setAutoBubbleVisible(false);
    setHoverBubbleVisible(false);
    setUnreadAlert(false);
    setDrawerOpen(true);
  };

  const handleResetChat = () => {
    playCopyTick();
    setQuotaExceeded(false);
    setStagedAttachments([]);
    setAttachmentNotice(null);
    setMessages([
      {
        id: `init_edge_${Date.now()}`,
        role: 'assistant',
        content: greetingText,
        mood: 'idle',
        timestamp: formatTime(),
      },
    ]);
  };

  const ingestFiles = async (fileList: FileList | File[]) => {
    const files = Array.from(fileList || []);
    if (files.length === 0) return;
    setAttachmentNotice(null);

    const remainingSlots = MAX_LOCAL_ATTACHMENTS - stagedAttachments.length;
    if (remainingSlots <= 0) {
      setAttachmentNotice(`Maximum ${MAX_LOCAL_ATTACHMENTS} files per message.`);
      return;
    }

    const nextItems: StagedAttachment[] = [];
    for (const file of files.slice(0, remainingSlots)) {
      const mime = (file.type || '').toLowerCase();
      const allowed =
        mime.startsWith('image/') ||
        mime === 'application/pdf' ||
        mime === 'video/mp4' ||
        mime === 'video/quicktime' ||
        mime === 'video/webm';
      if (!allowed) {
        setAttachmentNotice(
          `Skipped ${file.name}: attach PNG/JPG/WebP, PDF, or MP4/MOV/WebM clips.`
        );
        continue;
      }
      if (file.size > MAX_LOCAL_ATTACHMENT_BYTES) {
        setAttachmentNotice(
          `${file.name} exceeds 18 MB. Trim draft clips or compress screenshots first.`
        );
        continue;
      }
      try {
        const dataBase64 = await readFileAsBase64(file);
        const kind: SliceMediaAttachment['kind'] = mime.startsWith('video/')
          ? 'video'
          : mime === 'application/pdf'
          ? 'pdf'
          : 'image';
        const previewUrl =
          kind === 'image' ? URL.createObjectURL(file) : undefined;
        nextItems.push({
          id: `att_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
          name: stripSliceEmojis(file.name) || 'attachment',
          mimeType: mime,
          dataBase64,
          kind,
          sizeBytes: file.size,
          previewUrl,
        });
      } catch {
        setAttachmentNotice(`Unable to read ${file.name}.`);
      }
    }

    if (nextItems.length > 0) {
      setStagedAttachments((prev) => [...prev, ...nextItems].slice(0, MAX_LOCAL_ATTACHMENTS));
    }
  };

  const handlePasteInInput = (e: React.ClipboardEvent) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    const files: File[] = [];
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (item.kind === 'file') {
        const f = item.getAsFile();
        if (f) files.push(f);
      }
    }
    if (files.length > 0) {
      e.preventDefault();
      void ingestFiles(files);
    }
  };

  const handleToggleVoice = () => {
    setVoiceNotice(null);
    if (isListening) {
      try {
        recognitionRef.current?.stop();
      } catch {
        // Ignore stop errors
      }
      setIsListening(false);
      return;
    }

    const win =
      typeof window !== 'undefined'
        ? (window as unknown as {
            SpeechRecognition?: SpeechRecognitionCtor;
            webkitSpeechRecognition?: SpeechRecognitionCtor;
          })
        : null;
    const Ctor = win?.SpeechRecognition || win?.webkitSpeechRecognition;
    if (!Ctor) {
      setVoiceNotice('Voice dictation requires a Chromium or Safari SpeechRecognition browser.');
      return;
    }

    try {
      const recognition = new Ctor();
      recognition.continuous = true;
      recognition.interimResults = true;
      recognition.lang = 'en-US';
      const baseText = input.trim();

      recognition.onresult = (event) => {
        if (!event.results) return;
        let spoken = '';
        for (let i = 0; i < event.results.length; i++) {
          const piece = event.results[i]?.[0]?.transcript || '';
          if (piece) spoken += `${piece} `;
        }
        const cleaned = stripSliceEmojis(spoken);
        if (cleaned) {
          setInput(baseText ? `${baseText} ${cleaned}` : cleaned);
        }
      };
      recognition.onerror = () => {
        setIsListening(false);
        setVoiceNotice('Microphone input stopped or permission was denied.');
      };
      recognition.onend = () => {
        setIsListening(false);
      };

      recognitionRef.current = recognition;
      recognition.start();
      setIsListening(true);
    } catch {
      setIsListening(false);
      setVoiceNotice('Unable to start microphone input right now.');
    }
  };

  const handleSendMessage = async (
    rawPrompt: string,
    overrideMode?: SliceReasoningMode
  ) => {
    const activeMode = overrideMode || mode;
    const cleanPrompt = stripSliceEmojis(rawPrompt);
    const hasFiles = stagedAttachments.length > 0;
    if ((!cleanPrompt && !hasFiles) || isChatThinking) return;

    if (isListening) {
      try {
        recognitionRef.current?.stop();
      } catch {
        // Ignore
      }
      setIsListening(false);
    }

    playCopyTick();
    setInput('');
    setAttachmentNotice(null);
    setVoiceNotice(null);
    setIsChatThinking(true);

    const outgoingAttachments = stagedAttachments;
    setStagedAttachments([]);

    const attachmentSummaries: SliceChatAttachmentSummary[] = outgoingAttachments.map((a) => ({
      name: a.name,
      mimeType: a.mimeType,
      kind: a.kind,
      previewUrl: a.previewUrl,
    }));

    const userDisplayText =
      cleanPrompt ||
      `Audit ${outgoingAttachments.map((a) => a.name).join(', ')} against active brief rules.`;

    const userMsg: SliceChatMessage = {
      id: `user_${Date.now()}`,
      role: 'user',
      content: userDisplayText,
      mode: activeMode,
      attachments: attachmentSummaries.length > 0 ? attachmentSummaries : undefined,
      timestamp: formatTime(),
    };
    setMessages((prev) => [...prev, userMsg]);

    trackEvent('slice_chat_sent', {
      page: isLandingView ? '/' : `/workspace/${activeTab}`,
      metadata: {
        surface: 'edge_companion',
        mode: activeMode,
        hasCampaign: Boolean(activeCampaign),
        attachmentsCount: outgoingAttachments.length,
      },
    });

    const profile = user?.onboardingProfile || readLocalOnboardingProfile();
    const campaignPayload = buildSliceCampaignContextPayload(activeCampaign);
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
        message: userDisplayText,
        mode: activeMode,
        attachments: outgoingAttachments.map(({ id, name, mimeType, dataBase64, kind, sizeBytes }) => ({
          id,
          name,
          mimeType,
          dataBase64,
          kind,
          sizeBytes,
        })),
        history: historyPayload,
        studioContext: {
          onboardingProfile: profile,
          clipperDna: user?.clipperDna || null,
          activeCampaign: campaignPayload,
          myClipsSummary: clipsSummary,
          currentTab: isLandingView ? 'landing' : activeTab,
        },
      });

      if (res.quotaExceeded) {
        setQuotaExceeded(true);
      }
      if (typeof res.remainingDailyMessages === 'number') {
        setRemainingDaily(res.remainingDailyMessages);
      }

      const assistantMsg: SliceChatMessage = {
        id: `asst_${Date.now()}`,
        role: 'assistant',
        content: stripSliceEmojis(res.reply),
        mood: res.mood,
        mode: res.modeUsed || activeMode,
        suggestedAction: res.suggestedAction
          ? {
              ...res.suggestedAction,
              label: stripSliceEmojis(res.suggestedAction.label),
            }
          : undefined,
        uiAction: res.uiAction,
        timestamp: formatTime(),
      };
      setMessages((prev) => [...prev, assistantMsg]);
      playSliceTick();
    } catch (err) {
      const msg =
        err instanceof Error
          ? stripSliceEmojis(err.message)
          : 'Unable to reach SLICE right now. Please try again.';
      setMessages((prev) => [
        ...prev,
        {
          id: `err_${Date.now()}`,
          role: 'assistant',
          content: msg,
          mood: 'alert',
          mode: activeMode,
          timestamp: formatTime(),
        },
      ]);
    } finally {
      setIsChatThinking(false);
    }
  };

  const handleOpenStudioAction = () => {
    playCopyTick();
    if (onOpenStudio) {
      onOpenStudio();
    } else if (onNavigateTab) {
      onNavigateTab('brief');
    } else if (onOpenAuth) {
      onOpenAuth('register');
    }
  };

  const handleUiAction = (msgId: string, action: SliceUiAction) => {
    playCopyTick();
    if (action.type === 'APPLY_CAPTION' && action.caption) {
      if (!user?.id && onOpenAuth) {
        onOpenAuth('register');
        return;
      }
      onApplyCaption?.(action.caption);
      setAppliedActionIds((prev) => ({ ...prev, [msgId]: true }));
      return;
    }

    if (action.type === 'SYNC_EXTRACTED_RULES' && action.extractedRules) {
      if (!user?.id && onOpenAuth) {
        onOpenAuth('register');
        return;
      }
      onSyncExtractedRules?.(action.extractedRules);
      setAppliedActionIds((prev) => ({ ...prev, [msgId]: true }));
      return;
    }

    if (action.type === 'NAVIGATE_VIEW') {
      if (!user?.id && onOpenAuth) {
        onOpenAuth('register');
        return;
      }
      if (action.actionKind === 'studio') {
        handleOpenStudioAction();
      } else if (action.actionKind === 'source_folder') {
        onOpenSourceFolder?.(action.sourceUrl);
      } else if (action.targetTab && onNavigateTab) {
        onNavigateTab(action.targetTab);
      }
      setAppliedActionIds((prev) => ({ ...prev, [msgId]: true }));
    }
  };

  const handleSuggestedAction = (action?: SliceSuggestedAction) => {
    if (!action) return;
    playCopyTick();
    if (action.targetTab === 'studio' || action.targetTab === 'brief') {
      handleOpenStudioAction();
      return;
    }
    if (onNavigateTab) {
      onNavigateTab(action.targetTab);
    } else if (onOpenAuth) {
      onOpenAuth('register');
    }
  };

  const handleStressTestPlan = () => {
    setMode('high_thinking');
    const prompt = `Stress-test my simulated posting plan on ${
      activeCampaign ? stripSliceEmojis(activeCampaign.title) : 'this campaign'
    }: ${simAccounts} account(s), ${simClipsPerDay} clips/day (${simResult.totalDailyClips} total/day), averaging ${simAvgViews.toLocaleString(
      'en-US'
    )} views/clip at $${simCpm.toFixed(2)} CPM (est. $${simResult.dailyEarningsUsd.toFixed(
      2
    )}/day, $${simResult.monthlyEarningsUsd.toFixed(
      2
    )}/30d). Compare this against the pool burn rate and Top 5 clip velocity.`;
    void handleSendMessage(prompt, 'high_thinking');
  };

  const contextSubtitle = activeCampaign
    ? stripSliceEmojis(activeCampaign.title)
    : isLandingView
    ? 'Landing Guide'
    : `${activeTab.replace('_', ' ')}`;

  const isFloatingBubbleShown = (!isLandingView && autoBubbleVisible) || hoverBubbleVisible;

  if (!drawerOpen) {
    return (
      <div
        aria-label="SLICE Right-Edge Studio Companion"
        className="fixed right-0 top-[58%] -translate-y-1/2 z-50 flex items-center justify-end pointer-events-none select-none"
      >
        <div
          role={isFloatingBubbleShown ? 'status' : undefined}
          aria-hidden={!isFloatingBubbleShown}
          onMouseEnter={handleMascotOrBubbleEnter}
          onMouseLeave={handleMascotOrBubbleLeave}
          className={`hidden lg:block mr-3 max-w-[260px] rounded-xl bg-zinc-950/95 border border-zinc-800 shadow-2xl backdrop-blur-xl px-3.5 py-2.5 transition-all duration-300 ${
            isFloatingBubbleShown
              ? 'opacity-100 translate-x-0 pointer-events-auto visible'
              : 'opacity-0 translate-x-2 pointer-events-none invisible'
          }`}
        >
          <div className="flex items-start justify-between gap-2 mb-1">
            <span
              className={`text-[10px] font-semibold tracking-wide uppercase ${moodMeta.labelColor}`}
            >
              SLICE · {moodMeta.label}
            </span>
            <button
              type="button"
              tabIndex={isFloatingBubbleShown ? 0 : -1}
              onClick={handleDismissBubble}
              aria-label="Dismiss and mute SLICE auto-alerts for this session"
              className="p-0.5 -mr-1 -mt-0.5 rounded text-zinc-500 hover:text-zinc-200 hover:bg-zinc-800/80 transition-colors cursor-pointer"
            >
              <X className="w-3.5 h-3.5" strokeWidth={1.75} />
            </button>
          </div>
          <button
            type="button"
            tabIndex={isFloatingBubbleShown ? 0 : -1}
            onClick={handleOpenDrawer}
            className="text-left text-xs leading-relaxed text-zinc-200 hover:text-white transition-colors cursor-pointer block w-full"
          >
            {bubbleText}
          </button>
        </div>

        <button
          type="button"
          onClick={handleOpenDrawer}
          onMouseEnter={handleMascotOrBubbleEnter}
          onMouseLeave={handleMascotOrBubbleLeave}
          aria-label={
            unreadAlert
              ? `Open SLICE Bot (${moodMeta.label}, unread brief alert)`
              : `Open SLICE Bot (${moodMeta.label})`
          }
          title={
            unreadAlert
              ? `Open SLICE Bot (${moodMeta.label} — unread alert)`
              : `Open SLICE Bot (${moodMeta.label})`
          }
          className={`pointer-events-auto group relative flex items-center justify-center p-1.5 pr-2.5 rounded-l-2xl bg-[#111113]/95 border border-r-0 ${moodMeta.shellBorder} ${moodMeta.shellGlow} backdrop-blur-xl translate-x-[26%] hover:translate-x-[4%] focus-visible:translate-x-[4%] transition-transform duration-300 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400`}
        >
          {unreadAlert && (
            <span
              aria-hidden="true"
              className="absolute top-1.5 left-1.5 w-2 h-2 rounded-full bg-amber-400 shadow-[0_0_8px_rgba(251,191,36,0.85)]"
            />
          )}
          <div
            className={
              mood === 'thinking'
                ? 'slice-mascot-float slice-visor-scanning rounded-xl'
                : 'slice-mascot-float'
            }
          >
            <SliceCyberPodSvg
              mood={mood}
              eyeOffsetX={eyeOffset.x}
              eyeOffsetY={eyeOffset.y}
            />
          </div>
        </button>
      </div>
    );
  }

  return (
    <aside
      aria-label="SLICE Bot Assistant Drawer"
      onDragOver={(e) => {
        e.preventDefault();
        setIsDraggingFiles(true);
      }}
      onDragLeave={() => setIsDraggingFiles(false)}
      onDrop={(e) => {
        e.preventDefault();
        setIsDraggingFiles(false);
        if (e.dataTransfer?.files?.length) {
          void ingestFiles(e.dataTransfer.files);
        }
      }}
      className={`fixed right-3 sm:right-5 top-1/2 -translate-y-1/2 z-[60] w-[410px] max-w-[94vw] h-[610px] max-h-[88vh] rounded-2xl bg-[#111113]/95 border shadow-2xl backdrop-blur-xl flex flex-col overflow-hidden animate-studio-enter select-none transition-colors ${
        isDraggingFiles ? 'border-emerald-400 ring-2 ring-emerald-400/30' : 'border-zinc-800'
      }`}
    >
      {/* Header */}
      <div className="px-3.5 py-2.5 border-b border-zinc-800/80 bg-[#09090B]/95 space-y-2 shrink-0">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-[#141417] border border-zinc-800 flex items-center justify-center shrink-0">
              <SliceCyberPodSvg
                mood={mood}
                compact
                eyeOffsetX={0}
                eyeOffsetY={0}
              />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 text-xs font-semibold text-zinc-100">
                <span>SLICE</span>
                <span className={`text-[11px] font-medium truncate ${moodMeta.labelColor}`}>
                  {moodMeta.label}
                </span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={handleOpenStudioAction}
              className="h-7 px-2.5 rounded-lg bg-[#18181B] hover:bg-zinc-800 border border-zinc-700/80 text-[11px] font-medium text-zinc-100 whitespace-nowrap shrink-0 inline-flex items-center gap-1 cursor-pointer transition-colors"
              title="Jump to Instant Studio Actions & Ready-to-Post Compliance Kit"
            >
              <Layers className="w-3 h-3 text-emerald-400" strokeWidth={1.75} />
              <span>Open Studio</span>
            </button>
            <button
              type="button"
              onClick={() => setSimulatorOpen((v) => !v)}
              aria-label="Toggle Payout Simulator"
              aria-pressed={simulatorOpen}
              title="Toggle Payout Simulator"
              className={`w-7 h-7 rounded-lg inline-flex items-center justify-center transition-colors cursor-pointer ${
                simulatorOpen
                  ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                  : 'text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800/80'
              }`}
            >
              <Calculator className="w-3.5 h-3.5" strokeWidth={1.75} />
            </button>
            <button
              type="button"
              onClick={handleResetChat}
              aria-label="Reset SLICE chat"
              title="Reset conversation"
              className="w-7 h-7 rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800/80 inline-flex items-center justify-center transition-colors cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" strokeWidth={1.75} />
            </button>
            <button
              type="button"
              onClick={() => setDrawerOpen(false)}
              aria-label="Minimize SLICE Bot"
              title="Minimize to edge"
              className="w-7 h-7 rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800/80 inline-flex items-center justify-center transition-colors cursor-pointer"
            >
              <Minimize2 className="w-3.5 h-3.5" strokeWidth={1.75} />
            </button>
          </div>
        </div>

        <div className="flex items-center justify-between gap-2 text-[11px]">
          <div className="text-zinc-400 truncate min-w-0">
            <span>{contextSubtitle}</span>
            <span className="mx-1.5 text-zinc-600">/</span>
            <span className="font-mono-num">
              {!user
                ? `${remainingDaily ?? 2}/2 demo`
                : isPro
                ? 'Pro'
                : `${remainingDaily ?? 8}/8 daily`}
            </span>
          </div>
          <button
            type="button"
            onClick={handleToggleAutoAlerts}
            aria-pressed={!bubblesMuted}
            aria-label={`Toggle automatic SLICE alerts (currently ${bubblesMuted ? 'Off' : 'On'})`}
            title="Toggle automatic desktop alerts when a newly analyzed brief has critical dealbreakers or <= 15% pool"
            className={`h-6 px-2 rounded-md border text-[10px] font-medium whitespace-nowrap shrink-0 inline-flex items-center cursor-pointer transition-colors ${
              !bubblesMuted
                ? 'bg-emerald-500/10 border-emerald-500/25 text-emerald-300 hover:bg-emerald-500/15'
                : 'bg-[#18181B] border-zinc-800 text-zinc-400 hover:text-zinc-200 hover:border-zinc-700'
            }`}
          >
            Auto-Alerts: {!bubblesMuted ? 'On' : 'Off'}
          </button>
        </div>
      </div>

      {/* Reasoning Mode Selector */}
      <div className="px-3 py-2 border-b border-zinc-800/70 bg-[#0C0C0F] flex items-center justify-between gap-2 shrink-0">
        <div
          role="tablist"
          aria-label="SLICE reasoning mode"
          className="grid grid-cols-3 gap-1 w-full rounded-lg bg-[#09090B] border border-zinc-800 p-0.5"
        >
          {MODE_OPTIONS.map((opt) => {
            const active = mode === opt.id;
            const activeClass =
              opt.id === 'high_thinking'
                ? 'bg-cyan-500/15 text-cyan-200 border border-cyan-500/30'
                : opt.id === 'strict_judge'
                ? 'bg-amber-500/15 text-amber-200 border border-amber-500/30'
                : 'bg-zinc-800 text-zinc-100 border border-zinc-700';
            return (
              <button
                key={opt.id}
                type="button"
                role="tab"
                aria-selected={active}
                title={opt.hint}
                onClick={() => {
                  playCopyTick();
                  setMode(opt.id);
                }}
                className={`h-7 px-2 rounded-md text-[11px] font-medium whitespace-nowrap transition-colors cursor-pointer ${
                  active
                    ? activeClass
                    : 'text-zinc-400 hover:text-zinc-200 border border-transparent'
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Collapsible Interactive Payout Simulator */}
      {simulatorOpen && (
        <div
          aria-label="Interactive Payout Simulator"
          className="px-3.5 py-2.5 border-b border-zinc-800/80 bg-[#09090B] space-y-2.5 shrink-0"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold text-zinc-200">
              Payout Simulator ·{' '}
              <span className="font-mono-num text-emerald-400">
                ${simCpm.toFixed(2)} CPM
              </span>
            </span>
            <button
              type="button"
              onClick={() => setSimulatorOpen(false)}
              className="text-[11px] text-zinc-400 hover:text-zinc-200 inline-flex items-center gap-0.5 cursor-pointer"
            >
              <span>Hide</span>
              <ChevronUp className="w-3 h-3" strokeWidth={1.75} />
            </button>
          </div>

          <div className="grid grid-cols-3 gap-2">
            <label className="space-y-1 block">
              <span className="text-[10px] text-zinc-400 block">Accounts</span>
              <input
                type="number"
                min={1}
                max={50}
                value={simAccounts}
                onChange={(e) =>
                  setSimAccounts(Math.max(1, Math.min(50, Number(e.target.value) || 1)))
                }
                aria-label="Simulator Accounts"
                className="w-full h-7 px-2 rounded-md bg-[#111113] border border-zinc-800 text-xs font-mono-num text-zinc-100 focus:outline-none focus:border-zinc-600"
              />
            </label>
            <label className="space-y-1 block">
              <span className="text-[10px] text-zinc-400 block">Clips / Day</span>
              <input
                type="number"
                min={1}
                max={20}
                value={simClipsPerDay}
                onChange={(e) =>
                  setSimClipsPerDay(Math.max(1, Math.min(20, Number(e.target.value) || 1)))
                }
                aria-label="Simulator Clips Per Day"
                className="w-full h-7 px-2 rounded-md bg-[#111113] border border-zinc-800 text-xs font-mono-num text-zinc-100 focus:outline-none focus:border-zinc-600"
              />
            </label>
            <label className="space-y-1 block">
              <span className="text-[10px] text-zinc-400 block">Avg Views / Clip</span>
              <input
                type="number"
                min={500}
                step={1000}
                value={simAvgViews}
                onChange={(e) =>
                  setSimAvgViews(Math.max(0, Math.round(Number(e.target.value) || 0)))
                }
                aria-label="Simulator Average Views Per Clip"
                className="w-full h-7 px-2 rounded-md bg-[#111113] border border-zinc-800 text-xs font-mono-num text-zinc-100 focus:outline-none focus:border-zinc-600"
              />
            </label>
          </div>

          <div className="flex items-center justify-between gap-2 pt-0.5 text-[11px]">
            <div className="flex items-center gap-3 font-mono-num">
              <span className="text-zinc-400">
                Daily:{' '}
                <strong className="text-zinc-100">
                  ${simResult.dailyEarningsUsd.toLocaleString('en-US', {
                    minimumFractionDigits: 2,
                    maximumFractionDigits: 2,
                  })}
                </strong>
              </span>
              <span className="text-zinc-400">
                30d:{' '}
                <strong className="text-emerald-400">
                  ${simResult.monthlyEarningsUsd.toLocaleString('en-US', {
                    minimumFractionDigits: 2,
                    maximumFractionDigits: 2,
                  })}
                </strong>
                {simResult.poolCappedMonthly && (
                  <span className="text-amber-400 ml-1">(Pool Cap)</span>
                )}
                {simResult.perClipCapped && !simResult.poolCappedMonthly && (
                  <span className="text-amber-400 ml-1">(Clip Cap)</span>
                )}
              </span>
            </div>
            <button
              type="button"
              disabled={isChatThinking}
              onClick={handleStressTestPlan}
              className="h-7 px-2.5 rounded-md bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 text-[11px] font-medium text-emerald-300 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-40 transition-colors"
            >
              Stress-Test Plan
            </button>
          </div>
        </div>
      )}

      {/* Quick Action Prompts */}
      <div className="px-3 py-2 border-b border-zinc-800/60 bg-[#0D0D10] flex items-center gap-1.5 overflow-x-auto shrink-0">
        {!simulatorOpen && (
          <button
            type="button"
            onClick={() => setSimulatorOpen(true)}
            className="h-7 px-2.5 rounded-lg bg-[#18181B] hover:bg-zinc-800 border border-zinc-800 hover:border-zinc-700 text-[11px] font-medium text-emerald-300 whitespace-nowrap shrink-0 inline-flex items-center gap-1 transition-colors cursor-pointer"
          >
            <Calculator className="w-3 h-3" strokeWidth={1.75} />
            <span>Simulator</span>
            <ChevronDown className="w-3 h-3" strokeWidth={1.75} />
          </button>
        )}
        {SLICE_QUICK_ACTIONS.map((promptLabel) => (
          <button
            key={promptLabel}
            type="button"
            disabled={isChatThinking}
            onClick={() => {
              const targetMode: SliceReasoningMode | undefined =
                promptLabel === 'Burn & velocity plan'
                  ? 'high_thinking'
                  : promptLabel === 'Check if my idea fits rules'
                  ? 'strict_judge'
                  : undefined;
              if (targetMode) setMode(targetMode);
              void handleSendMessage(promptLabel, targetMode);
            }}
            className="h-7 px-2.5 rounded-lg bg-[#18181B] hover:bg-zinc-800 border border-zinc-800 hover:border-zinc-700 text-[11px] font-medium text-zinc-200 hover:text-white whitespace-nowrap shrink-0 transition-colors cursor-pointer disabled:opacity-50"
          >
            {promptLabel}
          </button>
        ))}
      </div>

      {/* Chat Messages */}
      <div
        ref={scrollRef}
        className="flex-1 p-3.5 overflow-y-auto space-y-3 select-text"
      >
        {messages.map((msg) => {
          const isUser = msg.role === 'user';
          const uiAct = msg.uiAction;
          const isActionDone = Boolean(appliedActionIds[msg.id]);
          const showSuggestedFallback =
            Boolean(msg.suggestedAction) &&
            (!uiAct ||
              (uiAct.type === 'NAVIGATE_VIEW' &&
                uiAct.targetTab !== msg.suggestedAction?.targetTab));

          return (
            <div
              key={msg.id}
              className={`flex flex-col ${
                isUser ? 'items-end' : 'items-start'
              } space-y-1`}
            >
              <div
                className={`max-w-[92%] rounded-xl px-3.5 py-2.5 text-xs leading-relaxed ${
                  isUser
                    ? 'bg-zinc-800 text-zinc-100 border border-zinc-700/60'
                    : 'bg-[#18181B] text-zinc-200 border border-zinc-800'
                }`}
              >
                {msg.attachments && msg.attachments.length > 0 && (
                  <div className="mb-2 flex flex-wrap gap-1.5">
                    {msg.attachments.map((att, idx) => (
                      <div
                        key={`${att.name}-${idx}`}
                        className="inline-flex items-center gap-1.5 px-2 py-1 rounded-md bg-[#09090B] border border-zinc-700/70 text-[11px] text-zinc-300 max-w-full"
                      >
                        {att.kind === 'image' ? (
                          <ImageIcon className="w-3 h-3 text-emerald-400 shrink-0" strokeWidth={1.75} />
                        ) : att.kind === 'video' ? (
                          <Film className="w-3 h-3 text-cyan-400 shrink-0" strokeWidth={1.75} />
                        ) : (
                          <FileText className="w-3 h-3 text-amber-400 shrink-0" strokeWidth={1.75} />
                        )}
                        <span className="truncate max-w-[170px]">{att.name}</span>
                      </div>
                    ))}
                  </div>
                )}

                <p className="whitespace-pre-line break-words">{msg.content}</p>

                {uiAct && (
                  <div className="mt-2.5 pt-2 border-t border-zinc-800/80 flex flex-wrap gap-1.5">
                    {uiAct.type === 'NAVIGATE_VIEW' &&
                    uiAct.actionKind === 'source_folder' &&
                    uiAct.sourceUrl ? (
                      <>
                        <button
                          type="button"
                          onClick={() => handleUiAction(msg.id, uiAct)}
                          className="flex-1 px-2.5 py-1.5 rounded-lg bg-emerald-500/10 hover:bg-emerald-500/20 border border-emerald-500/25 text-[11px] font-semibold text-emerald-300 inline-flex items-center justify-between gap-2 transition-colors cursor-pointer"
                        >
                          <span className="truncate">{uiAct.label}</span>
                          <ArrowRight className="w-3.5 h-3.5 shrink-0" strokeWidth={2} />
                        </button>
                        <a
                          href={uiAct.sourceUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="px-2.5 py-1.5 rounded-lg bg-[#09090B] hover:bg-zinc-800 border border-zinc-700 text-[11px] font-medium text-zinc-200 inline-flex items-center gap-1 whitespace-nowrap"
                        >
                          <span>External</span>
                          <ExternalLink className="w-3 h-3 shrink-0" strokeWidth={1.75} />
                        </a>
                      </>
                    ) : (
                      <button
                        type="button"
                        onClick={() => handleUiAction(msg.id, uiAct)}
                        className={`w-full px-2.5 py-1.5 rounded-lg border text-[11px] font-semibold inline-flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                          isActionDone
                            ? 'bg-emerald-500/20 border-emerald-400/50 text-emerald-200'
                            : uiAct.type === 'SYNC_EXTRACTED_RULES'
                            ? 'bg-indigo-500/15 hover:bg-indigo-500/25 border-indigo-500/35 text-indigo-200'
                            : 'bg-emerald-500/10 hover:bg-emerald-500/20 border-emerald-500/25 text-emerald-300 hover:text-emerald-200'
                        }`}
                      >
                        <span className="inline-flex items-center gap-1.5 truncate">
                          {isActionDone ? (
                            <Check className="w-3.5 h-3.5 shrink-0" strokeWidth={2} />
                          ) : (
                            <Sparkles className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} />
                          )}
                          <span className="truncate">
                            {isActionDone
                              ? uiAct.type === 'APPLY_CAPTION'
                                ? 'Applied to Compliance Kit'
                                : uiAct.type === 'SYNC_EXTRACTED_RULES'
                                ? 'Rules Synced to Brief'
                                : uiAct.label
                              : uiAct.label}
                          </span>
                        </span>
                        <ArrowRight className="w-3.5 h-3.5 shrink-0" strokeWidth={2} />
                      </button>
                    )}
                  </div>
                )}

                {showSuggestedFallback && msg.suggestedAction && (onNavigateTab || onOpenAuth) && (
                  <div className="mt-2.5 pt-2 border-t border-zinc-800/80">
                    <button
                      type="button"
                      onClick={() => handleSuggestedAction(msg.suggestedAction)}
                      className="w-full px-2.5 py-1.5 rounded-lg bg-emerald-500/10 hover:bg-emerald-500/20 border border-emerald-500/25 text-[11px] font-semibold text-emerald-300 hover:text-emerald-200 inline-flex items-center justify-between gap-2 transition-colors cursor-pointer"
                    >
                      <span className="truncate">{msg.suggestedAction.label}</span>
                      <ArrowRight className="w-3.5 h-3.5 shrink-0" strokeWidth={2} />
                    </button>
                  </div>
                )}
              </div>
              <div className="flex items-center gap-2 px-1 text-[10px] font-mono-num text-zinc-500">
                <span>{msg.timestamp}</span>
                {!isUser && msg.mode && msg.mode !== 'fast' && (
                  <span className="text-zinc-400">
                    {msg.mode === 'high_thinking' ? 'High Thinking' : 'Strict Judge'}
                  </span>
                )}
              </div>
            </div>
          );
        })}

        {isChatThinking && (
          <div className="flex items-center gap-2 p-3 rounded-xl bg-[#18181B] border border-zinc-800 text-xs text-zinc-400">
            <Loader2
              className="w-3.5 h-3.5 animate-spin text-cyan-400 shrink-0"
              strokeWidth={2}
            />
            <span>
              {mode === 'high_thinking'
                ? 'SLICE is cross-analyzing burn rate, Top 5 velocity, and DNA...'
                : mode === 'strict_judge'
                ? 'SLICE Strict Judge is auditing every dealbreaker...'
                : 'SLICE is evaluating campaign brief and media...'}
            </span>
          </div>
        )}

        {quotaExceeded && !isPro && (
          <div className="p-3.5 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs space-y-2 text-amber-200">
            <p className="font-semibold text-amber-300">
              {!user ? 'Guest Preview Limit Reached' : 'Daily Message Limit Reached'}
            </p>
            <p className="text-[11px] text-amber-200/85 leading-relaxed">
              {!user
                ? 'Sign in or create a free studio account to unlock full campaign-aware SLICE coaching.'
                : 'Upgrade to Clipfy Pro for continuous SLICE coaching, High Thinking strategy, and unlimited audits.'}
            </p>
            {!user && onOpenAuth ? (
              <button
                type="button"
                onClick={() => {
                  setDrawerOpen(false);
                  onOpenAuth('register');
                }}
                className="w-full h-9 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-zinc-950 font-semibold text-xs inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
              >
                <span>Create Free Account</span>
              </button>
            ) : (
              onOpenPricing && (
                <button
                  type="button"
                  onClick={() => {
                    setDrawerOpen(false);
                    onOpenPricing();
                  }}
                  className="w-full h-9 rounded-lg bg-amber-500 hover:bg-amber-400 text-zinc-950 font-semibold text-xs inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                >
                  <Crown className="w-3.5 h-3.5" strokeWidth={2} />
                  <span>Upgrade to Pro</span>
                </button>
              )
            )}
          </div>
        )}
      </div>

      {/* Multimodal Attachment Strip & Notices */}
      {(stagedAttachments.length > 0 || attachmentNotice || voiceNotice || isListening) && (
        <div className="px-3 py-2 border-t border-zinc-800/70 bg-[#0B0B0E] space-y-1.5 shrink-0">
          {isListening && (
            <div className="flex items-center justify-between text-[11px] text-rose-300">
              <span className="inline-flex items-center gap-1.5 font-medium">
                <span className="w-2 h-2 rounded-full bg-rose-500 animate-pulse" />
                <span>Listening — speak your hook idea hands-free</span>
              </span>
              <button
                type="button"
                onClick={handleToggleVoice}
                className="text-zinc-300 hover:text-white underline cursor-pointer"
              >
                Stop
              </button>
            </div>
          )}
          {(attachmentNotice || voiceNotice) && (
            <div className="text-[11px] text-amber-300">
              {attachmentNotice || voiceNotice}
            </div>
          )}
          {stagedAttachments.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {stagedAttachments.map((att) => (
                <div
                  key={att.id}
                  className="inline-flex items-center gap-1.5 pl-1.5 pr-1 py-1 rounded-lg bg-[#18181B] border border-zinc-700 text-[11px] text-zinc-200"
                >
                  {att.previewUrl ? (
                    <img
                      src={att.previewUrl}
                      alt={att.name}
                      className="w-5 h-5 rounded object-cover"
                    />
                  ) : att.kind === 'video' ? (
                    <Film className="w-3.5 h-3.5 text-cyan-400 shrink-0" strokeWidth={1.75} />
                  ) : (
                    <FileText className="w-3.5 h-3.5 text-amber-400 shrink-0" strokeWidth={1.75} />
                  )}
                  <span className="max-w-[110px] truncate">{att.name}</span>
                  <span className="text-[10px] font-mono-num text-zinc-400">
                    {formatBytesCompact(att.sizeBytes)}
                  </span>
                  <button
                    type="button"
                    aria-label={`Remove ${att.name}`}
                    onClick={() =>
                      setStagedAttachments((prev) =>
                        prev.filter((item) => item.id !== att.id)
                      )
                    }
                    className="p-0.5 rounded text-zinc-400 hover:text-zinc-100 cursor-pointer"
                  >
                    <X className="w-3 h-3" strokeWidth={1.75} />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Multimodal Input Form */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void handleSendMessage(input);
        }}
        onPaste={handlePasteInInput}
        className="p-2.5 border-t border-zinc-800/80 bg-[#09090B]/95 flex items-center gap-1.5 shrink-0"
      >
        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept="image/*,application/pdf,video/mp4,video/quicktime,video/webm"
          aria-label="Attach screenshot, PDF, or draft video"
          className="sr-only"
          onChange={(e) => {
            if (e.target.files?.length) {
              void ingestFiles(e.target.files);
            }
            e.currentTarget.value = '';
          }}
        />
        <button
          type="button"
          disabled={isChatThinking || stagedAttachments.length >= MAX_LOCAL_ATTACHMENTS}
          onClick={() => fileInputRef.current?.click()}
          aria-label="Attach screenshot, PDF, or draft clip"
          title="Attach screenshot, PDF rule doc, or draft clip"
          className="w-9 h-9 rounded-lg bg-[#111113] hover:bg-zinc-800 border border-zinc-800 hover:border-zinc-700 disabled:opacity-40 text-zinc-300 hover:text-white inline-flex items-center justify-center shrink-0 cursor-pointer transition-colors"
        >
          <Plus className="w-4 h-4" strokeWidth={1.75} />
        </button>

        <input
          type="text"
          value={input}
          disabled={isChatThinking}
          onChange={(e) => setInput(e.target.value)}
          placeholder={
            stagedAttachments.length > 0
              ? 'Add note or send to audit attached file...'
              : activeCampaign
              ? 'Ask SLICE, paste screenshot, or dictate hook...'
              : 'Ask SLICE anything about Content Rewards...'
          }
          aria-label="Ask SLICE Bot"
          className="flex-1 min-w-0 h-9 px-3 rounded-lg bg-[#111113] border border-zinc-800 focus:border-zinc-600 text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none transition-colors"
        />

        <button
          type="button"
          disabled={isChatThinking}
          onClick={handleToggleVoice}
          aria-label={isListening ? 'Stop voice dictation' : 'Voice to hook microphone'}
          aria-pressed={isListening}
          title={isListening ? 'Stop recording' : 'Voice-to-Hook dictation'}
          className={`w-9 h-9 rounded-lg border inline-flex items-center justify-center shrink-0 cursor-pointer transition-colors ${
            isListening
              ? 'bg-rose-500/20 border-rose-500/50 text-rose-300'
              : 'bg-[#111113] hover:bg-zinc-800 border-zinc-800 hover:border-zinc-700 text-zinc-300 hover:text-white'
          }`}
        >
          {isListening ? (
            <MicOff className="w-4 h-4" strokeWidth={1.75} />
          ) : (
            <Mic className="w-4 h-4" strokeWidth={1.75} />
          )}
        </button>

        <button
          type="submit"
          disabled={isChatThinking || (!input.trim() && stagedAttachments.length === 0)}
          aria-label="Send message to SLICE Bot"
          className="h-9 px-3 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-zinc-950 disabled:opacity-40 text-xs font-semibold inline-flex items-center justify-center cursor-pointer transition-colors shrink-0"
        >
          <Send className="w-3.5 h-3.5" strokeWidth={2} />
        </button>
      </form>
    </aside>
  );
}


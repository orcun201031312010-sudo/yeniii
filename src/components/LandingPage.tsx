import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  ArrowRight,
  ArrowUpRight,
  BadgeCheck,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Copy,
  EyeOff,
  FileText,
  Flame,
  Link2,
  Loader2,
  Lock,
  MessageSquarePlus,
  Minus,
  PlaySquare,
  RotateCcw,
  Scissors,
  Search,
  Send,
  ShieldCheck,
  Sparkles,
  Star,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import type { PublicAuditFeedItem, PublicUser, PublicVerifiedReview } from '../../shared/types';
import { api } from '../lib/api';
import { playCopyTick, playScanComplete } from '../utils/studioSound';
import { ClipfyLogo, SliceMascot3D, type SliceMascotMood } from './BrandMark';
import { PricingModal } from './PricingModal';
import { CheckoutModal } from './CheckoutModal';
import { ReferralModal } from './ReferralModal';
import { LeaderboardModal } from './LeaderboardModal';
import { LegalModal } from './LegalModal';
import { PWAInstallBanner } from './PWAInstallBanner';
import { AnimatedNumber, TiltSpotlightCard } from './MotionPrimitives';

interface LandingPageProps {
  user: PublicUser | null;
  initialHeroUrl?: string;
  onOpenAuth: (mode: 'login' | 'register', pendingUrl?: string) => void;
  onAnalyzeFromHero: (url: string) => void;
  onEnterWorkspace: () => void;
  onSignOut: () => void;
  onUserProUpgraded: (user: PublicUser) => void;
}

interface ShowcaseClipRow {
  rank: string;
  platform: string;
  handle: string;
  views: string;
  velocity: string;
  estPayout: string;
}

interface ShowcaseCampaignDetail {
  budgetPercent: number;
  budgetRemaining: string;
  cutoffDate: string;
  requiredMention: string;
  mandatoryHashtags: string;
  opportunityScore: number;
  opportunityLabel: string;
  peakVelocityLabel: string;
  sparkPoints: number[];
  topClips: ShowcaseClipRow[];
}

const SHOWCASE_DETAILS_BY_SLUG: Record<string, ShowcaseCampaignDetail> = {
  'gta-6-x-foltyn': {
    budgetPercent: 84,
    budgetRemaining: '$29,400',
    cutoffDate: 'Post-May 14 Uploads',
    requiredMention: '@foltyn',
    mandatoryHashtags: '#foltyn #gta6 #gamingclips',
    opportunityScore: 95,
    opportunityLabel: 'High Velocity',
    peakVelocityLabel: '+215.4K views/day',
    sparkPoints: [18, 29, 44, 52, 68, 86, 98],
    topClips: [
      { rank: '#1', platform: 'YouTube Shorts', handle: '@foltyn_archive', views: '1,940,000', velocity: '215.4K/day', estPayout: '$4,850.00' },
      { rank: '#2', platform: 'TikTok', handle: '@vice_clipper', views: '1,280,500', velocity: '164.0K/day', estPayout: '$3,201.25' },
      { rank: '#3', platform: 'Instagram Reels', handle: '@lobby_moments', views: '865,200', velocity: '108.2K/day', estPayout: '$2,163.00' },
      { rank: '#4', platform: 'TikTok', handle: '@speedrun_cuts', views: '612,900', velocity: '81.7K/day', estPayout: '$1,532.25' },
      { rank: '#5', platform: 'YouTube Shorts', handle: '@pixel_bounty', views: '448,100', velocity: '64.0K/day', estPayout: '$1,120.25' },
    ],
  },
  'tom-segura-preposterous': {
    budgetPercent: 74,
    budgetRemaining: '$18,400',
    cutoffDate: 'Post-May 08 Uploads',
    requiredMention: '@tomsegura',
    mandatoryHashtags: '#tomsegura #preposterous #standup',
    opportunityScore: 92,
    opportunityLabel: 'High Velocity',
    peakVelocityLabel: '+142.1K views/day',
    sparkPoints: [22, 34, 39, 58, 72, 81, 93],
    topClips: [
      { rank: '#1', platform: 'TikTok', handle: '@studio_cuts', views: '1,420,500', velocity: '142.1K/day', estPayout: '$2,841.00' },
      { rank: '#2', platform: 'YouTube Shorts', handle: '@daily_pods', views: '890,200', velocity: '98.9K/day', estPayout: '$1,780.40' },
      { rank: '#3', platform: 'Instagram Reels', handle: '@clip_house', views: '614,800', velocity: '76.8K/day', estPayout: '$1,229.60' },
      { rank: '#4', platform: 'TikTok', handle: '@midnight_edits', views: '482,100', velocity: '61.3K/day', estPayout: '$964.20' },
      { rank: '#5', platform: 'YouTube Shorts', handle: '@frame_vault', views: '319,400', velocity: '45.6K/day', estPayout: '$638.80' },
    ],
  },
  'creator-podcast-highlights': {
    budgetPercent: 62,
    budgetRemaining: '$9,300',
    cutoffDate: 'Post-May 11 Uploads',
    requiredMention: '@creatorpod',
    mandatoryHashtags: '#creatorpod #founderclips #shorts',
    opportunityScore: 86,
    opportunityLabel: 'Steady Scale',
    peakVelocityLabel: '+118.6K views/day',
    sparkPoints: [16, 24, 37, 49, 61, 74, 88],
    topClips: [
      { rank: '#1', platform: 'YouTube Shorts', handle: '@founder_vault', views: '1,105,000', velocity: '118.6K/day', estPayout: '$1,657.50' },
      { rank: '#2', platform: 'Instagram Reels', handle: '@alpha_snippets', views: '742,800', velocity: '89.4K/day', estPayout: '$1,114.20' },
      { rank: '#3', platform: 'TikTok', handle: '@pod_distilled', views: '530,400', velocity: '71.2K/day', estPayout: '$795.60' },
      { rank: '#4', platform: 'YouTube Shorts', handle: '@minute_signal', views: '398,000', velocity: '52.8K/day', estPayout: '$597.00' },
      { rank: '#5', platform: 'TikTok', handle: '@desk_cutdowns', views: '286,500', velocity: '41.0K/day', estPayout: '$429.75' },
    ],
  },
  'kai-cenat-marathon': {
    budgetPercent: 49,
    budgetRemaining: '$14,700',
    cutoffDate: 'Post-May 16 Uploads',
    requiredMention: '@kaicenat',
    mandatoryHashtags: '#kaicenat #streamclips #amp',
    opportunityScore: 94,
    opportunityLabel: 'Fast Burn',
    peakVelocityLabel: '+284.0K views/day',
    sparkPoints: [26, 42, 64, 59, 82, 91, 99],
    topClips: [
      { rank: '#1', platform: 'TikTok', handle: '@amp_archive', views: '2,310,000', velocity: '284.0K/day', estPayout: '$5,197.50' },
      { rank: '#2', platform: 'YouTube Shorts', handle: '@marathon_cuts', views: '1,540,200', velocity: '192.5K/day', estPayout: '$3,465.45' },
      { rank: '#3', platform: 'Instagram Reels', handle: '@stream_pulse', views: '980,400', velocity: '124.8K/day', estPayout: '$2,205.90' },
      { rank: '#4', platform: 'TikTok', handle: '@latenight_vods', views: '710,000', velocity: '91.2K/day', estPayout: '$1,597.50' },
      { rank: '#5', platform: 'YouTube Shorts', handle: '@hook_radar', views: '528,600', velocity: '68.4K/day', estPayout: '$1,189.35' },
    ],
  },
  'impaulsive-guest-clips': {
    budgetPercent: 68,
    budgetRemaining: '$11,900',
    cutoffDate: 'Post-May 12 Uploads',
    requiredMention: '@impaulsive',
    mandatoryHashtags: '#impaulsive #podcastclips #viral',
    opportunityScore: 89,
    opportunityLabel: 'High Velocity',
    peakVelocityLabel: '+132.4K views/day',
    sparkPoints: [19, 28, 45, 51, 67, 79, 91],
    topClips: [
      { rank: '#1', platform: 'YouTube Shorts', handle: '@maverick_cuts', views: '1,180,000', velocity: '132.4K/day', estPayout: '$2,065.00' },
      { rank: '#2', platform: 'TikTok', handle: '@tabletalk_edits', views: '842,000', velocity: '96.5K/day', estPayout: '$1,473.50' },
      { rank: '#3', platform: 'Instagram Reels', handle: '@guest_reacts', views: '594,200', velocity: '74.1K/day', estPayout: '$1,039.85' },
      { rank: '#4', platform: 'TikTok', handle: '@clip_matrix', views: '416,800', velocity: '55.9K/day', estPayout: '$729.40' },
      { rank: '#5', platform: 'YouTube Shorts', handle: '@shortform_ops', views: '309,500', velocity: '42.3K/day', estPayout: '$541.63' },
    ],
  },
};

function parseVelocityMetric(raw: string): number {
  const num = parseFloat(raw.replace(/[^0-9.]/g, '')) || 0;
  if (/m/i.test(raw)) return num * 1000;
  return num;
}

function buildSparkGeometry(points: number[], width = 320, height = 74) {
  const safePoints = points.length >= 2 ? points : [20, 40, 60, 80];
  const padX = 6;
  const padY = 8;
  const innerW = width - padX * 2;
  const innerH = height - padY * 2;

  const coords = safePoints.map((val, idx) => {
    const clamped = Math.max(4, Math.min(100, val));
    const x = padX + (idx / (safePoints.length - 1)) * innerW;
    const y = padY + (1 - clamped / 100) * innerH;
    return { x, y };
  });

  const linePath = coords
    .map((pt, idx) => `${idx === 0 ? 'M' : 'L'} ${pt.x.toFixed(1)} ${pt.y.toFixed(1)}`)
    .join(' ');
  const last = coords[coords.length - 1];
  const first = coords[0];
  const areaPath = `${linePath} L ${last.x.toFixed(1)} ${height} L ${first.x.toFixed(1)} ${height} Z`;

  return { linePath, areaPath, endX: last.x, endY: last.y };
}

function getShowcaseDetailForItem(item: PublicAuditFeedItem): ShowcaseCampaignDetail {
  const preset = SHOWCASE_DETAILS_BY_SLUG[item.campaignSlug];
  if (preset) return preset;

  const cleanSlug = (item.campaignSlug || 'campaign').replace(/[^a-z0-9-]/gi, '').toLowerCase() || 'campaign';
  const mentionSlug = cleanSlug.split('-')[0] || 'creator';
  const seed = cleanSlug.split('').reduce((acc, ch) => acc + ch.charCodeAt(0), 0);
  const budgetPercent = 52 + (seed % 36);
  const budgetDollars = 8500 + (seed % 18) * 1150;
  const cpm = Math.max(1, item.cpmRate || 1.75);
  const baseViews = [1340000, 912000, 648000, 445000, 312000];
  const platforms = ['TikTok', 'YouTube Shorts', 'Instagram Reels', 'TikTok', 'YouTube Shorts'];
  const handles = [
    `@${mentionSlug}_vault`,
    '@velocity_cuts',
    '@retention_lab',
    '@bounty_frames',
    '@shortform_desk',
  ];

  const topClips = baseViews.map((views, idx) => {
    const scaled = views + ((seed * (idx + 3)) % 95) * 1000;
    const velocity = `${(scaled / 9800).toFixed(1)}K/day`;
    const payout = ((scaled / 1000) * cpm).toLocaleString('en-US', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
    return {
      rank: `#${idx + 1}`,
      platform: platforms[idx],
      handle: handles[idx],
      views: scaled.toLocaleString('en-US'),
      velocity,
      estPayout: `$${payout}`,
    };
  });

  const opportunityScore = 82 + (seed % 15);
  const sparkPoints = [
    16 + (seed % 10),
    28 + (seed % 12),
    40 + (seed % 10),
    51 + (seed % 11),
    65 + (seed % 9),
    78 + (seed % 8),
    90 + (seed % 8),
  ];

  return {
    budgetPercent,
    budgetRemaining: `$${budgetDollars.toLocaleString('en-US')}`,
    cutoffDate: 'Post-Launch Uploads',
    requiredMention: `@${mentionSlug}`,
    mandatoryHashtags: `#${mentionSlug} #${cleanSlug.replace(/-/g, '')} #clips`,
    opportunityScore,
    opportunityLabel: opportunityScore >= 90 ? 'High Velocity' : 'Strong Momentum',
    peakVelocityLabel: `+${topClips[0].velocity.replace('/day', ' views/day')}`,
    sparkPoints,
    topClips,
  };
}

function buildCuratedAuditFallback(): PublicAuditFeedItem[] {
  const now = Date.now();
  return [
    {
      id: 'curated_segura',
      campaignSlug: 'tom-segura-preposterous',
      campaignTitle: 'Tom Segura Preposterous',
      campaignUrl: 'https://contentrewards.com/c/campaigns/tom-segura-preposterous',
      cpmRate: 2.0,
      rulesCount: 9,
      analyzedAt: new Date(now - 3 * 60 * 1000).toISOString(),
      isFeatured: true,
      maskedUser: 'o****',
      actionType: 'audited',
    },
    {
      id: 'curated_payout_1',
      campaignSlug: 'tom-segura-preposterous',
      campaignTitle: 'Tom Segura Preposterous',
      campaignUrl: 'https://contentrewards.com/c/campaigns/tom-segura-preposterous',
      cpmRate: 2.0,
      rulesCount: 9,
      analyzedAt: new Date(now - 8 * 60 * 1000).toISOString(),
      isFeatured: false,
      maskedUser: 'm****',
      actionType: 'tracked_payout',
      payoutAmount: 142.0,
    },
    {
      id: 'curated_foltyn',
      campaignSlug: 'gta-6-x-foltyn',
      campaignTitle: 'GTA 6 x Foltyn',
      campaignUrl: 'https://contentrewards.com/c/campaigns/gta-6-x-foltyn',
      cpmRate: 2.5,
      rulesCount: 5,
      analyzedAt: new Date(now - 14 * 60 * 1000).toISOString(),
      isFeatured: true,
      maskedUser: 'k****',
      actionType: 'audited',
    },
    {
      id: 'curated_podcast',
      campaignSlug: 'creator-podcast-highlights',
      campaignTitle: 'Creator Economy Podcast',
      campaignUrl: 'https://contentrewards.com/c/campaigns/creator-podcast-highlights',
      cpmRate: 1.5,
      rulesCount: 6,
      analyzedAt: new Date(now - 19 * 60 * 1000).toISOString(),
      isFeatured: false,
      maskedUser: 'e****',
      actionType: 'audited',
    },
    {
      id: 'curated_payout_2',
      campaignSlug: 'gta-6-x-foltyn',
      campaignTitle: 'GTA 6 x Foltyn',
      campaignUrl: 'https://contentrewards.com/c/campaigns/gta-6-x-foltyn',
      cpmRate: 2.5,
      rulesCount: 5,
      analyzedAt: new Date(now - 27 * 60 * 1000).toISOString(),
      isFeatured: false,
      maskedUser: 'a****',
      actionType: 'tracked_payout',
      payoutAmount: 88.5,
    },
    {
      id: 'curated_kai',
      campaignSlug: 'kai-cenat-marathon',
      campaignTitle: 'Kai Cenat Stream Marathon',
      campaignUrl: 'https://contentrewards.com/c/campaigns/kai-cenat-marathon',
      cpmRate: 2.25,
      rulesCount: 7,
      analyzedAt: new Date(now - 34 * 60 * 1000).toISOString(),
      isFeatured: false,
      maskedUser: 'r****',
      actionType: 'audited',
    },
    {
      id: 'curated_impaulsive',
      campaignSlug: 'impaulsive-guest-clips',
      campaignTitle: 'Impaulsive Guest Clips',
      campaignUrl: 'https://contentrewards.com/c/campaigns/impaulsive-guest-clips',
      cpmRate: 1.75,
      rulesCount: 8,
      analyzedAt: new Date(now - 51 * 60 * 1000).toISOString(),
      isFeatured: false,
      maskedUser: 'j****',
      actionType: 'audited',
    },
  ];
}

function formatRelativeAuditTime(iso: string, nowMs: number): string {
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return '2m ago';
  const diffSec = Math.max(0, Math.floor((nowMs - ts) / 1000));
  if (diffSec < 60) return 'Just now';
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  return `${days}d ago`;
}

const MANUAL_FRUSTRATIONS = [
  'Guessing rules behind locked campaign walls',
  'Scrubbing 2-hour podcasts manually for 1 clip',
  'Losing payouts over missed @mentions or date cutoffs',
  'Posting identical captions across pages and getting throttled',
];

const CLIPFY_SOLUTIONS = [
  'Instant brief, Google Doc & CPM extraction',
  'AI viral timestamps + ready-to-paste CapCut hooks',
  'Pre-submit Rejection Shield before you publish',
  'Live YouTube auto-sync & anti-shadowban caption variations',
];

const RETENTION_BARS = [
  24, 32, 28, 41, 38, 62, 88, 96, 91, 76, 48, 39, 54, 44, 31, 26,
];

const CURATED_REVIEWS_FALLBACK: PublicVerifiedReview[] = [
  {
    id: 'curated_rev_studio_cuts',
    displayName: '@studio_cuts',
    monogram: 'SC',
    planTier: 'pro',
    rating: 5,
    platformNiche: 'YouTube Shorts · Podcast Clipping',
    quote:
      'YouTube Timestamp Finder slices 2-hour podcasts into four high-retention hooks in under 3 minutes. Pair that with CapCut SRT exports and my daily output tripled.',
    resultTag: 'Saved 2.5 hrs / brief',
    verifiedAt: new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString(),
    relativeTimeLabel: 'Verified 2d ago',
    source: 'curated',
  },
  {
    id: 'curated_rev_k_masked',
    displayName: 'k****',
    monogram: 'KV',
    planTier: 'pro',
    rating: 5,
    platformNiche: 'TikTok · UGC App Campaigns',
    quote:
      'Clipfy pulled a hidden primary bio-link requirement and two mandatory hashtags buried on page 3 of a linked Google Doc before I uploaded a single clip.',
    resultTag: '+$420.00 Verified Payout',
    verifiedAt: new Date(Date.now() - 3 * 24 * 60 * 60 * 1000).toISOString(),
    relativeTimeLabel: 'Verified 3d ago',
    source: 'curated',
  },
  {
    id: 'curated_rev_sarah_viral',
    displayName: 'Sarah Viral',
    monogram: 'SV',
    planTier: 'agency',
    rating: 5,
    platformNiche: 'Multi-Platform · Comedy & Pods',
    quote:
      'We run 4 editors inside the 5-seat Agency plan using Share Brief links. Everyone gets the exact post-cutoff winners, required mentions, and CapCut pacing without Slack back-and-forth.',
    resultTag: '5-Seat Agency Pod',
    verifiedAt: new Date(Date.now() - 4 * 24 * 60 * 60 * 1000).toISOString(),
    relativeTimeLabel: 'Verified 4d ago',
    source: 'curated',
  },
  {
    id: 'curated_rev_devon_cuts',
    displayName: 'Devon Cuts',
    monogram: 'DC',
    planTier: 'pro',
    rating: 5,
    platformNiche: 'Instagram Reels · Creator Clips',
    quote:
      'Posting identical captions across three theme pages used to tank reach. The Anti-Shadowban Caption Spinner rewrites fresh angles while locking mandatory tags in place.',
    resultTag: '41 Clips · 0 Rejections',
    verifiedAt: new Date(Date.now() - 5 * 24 * 60 * 60 * 1000).toISOString(),
    relativeTimeLabel: 'Verified 5d ago',
    source: 'curated',
  },
  {
    id: 'curated_rev_amp_archive',
    displayName: '@amp_archive',
    monogram: 'AA',
    planTier: 'pro',
    rating: 5,
    platformNiche: 'TikTok · Streamer Marathons',
    quote:
      'Winner X-Ray broke down the exact 2-second visual hook on a #1 leaderboard clip, and Rejection Shield caught a missed @mention before I submitted for payout.',
    resultTag: '+$1,180.00 Verified Payout',
    verifiedAt: new Date(Date.now() - 6 * 24 * 60 * 60 * 1000).toISOString(),
    relativeTimeLabel: 'Verified 6d ago',
    source: 'curated',
  },
  {
    id: 'curated_rev_m_masked',
    displayName: 'm****',
    monogram: 'MC',
    planTier: 'agency',
    rating: 5,
    platformNiche: 'YouTube Shorts · Brand Bounties',
    quote:
      'Campaign Radar burn velocity alerts warn our pod whenever a pool drops under 25% remaining so editors never waste a full render on an almost-empty campaign.',
    resultTag: '98.6% Approval Rate',
    verifiedAt: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString(),
    relativeTimeLabel: 'Verified 1w ago',
    source: 'curated',
  },
];

function maskPreviewHandle(raw?: string | null): string {
  const cleaned = String(raw || '').trim();
  const match = cleaned.match(/[a-zA-Z0-9]/);
  const first = match ? match[0].toLowerCase() : 'c';
  return `${first}****`;
}

function stripLandingEmojis(text: string): string {
  return text
    .replace(
      /([\u2700-\u27BF]|[\uE000-\uF8FF]|\uD83C[\uDC00-\uDFFF]|\uD83D[\uDC00-\uDFFF]|[\u2011-\u26FF]|\uD83E[\uDD10-\uDDFF])/g,
      ''
    )
    .replace(/\s{2,}/g, ' ')
    .trim();
}

export function LandingPage({
  user,
  initialHeroUrl = '',
  onOpenAuth,
  onAnalyzeFromHero,
  onEnterWorkspace,
  onSignOut,
  onUserProUpgraded,
}: LandingPageProps) {
  const [heroUrl, setHeroUrl] = useState(initialHeroUrl);
  const [heroSliceMood, setHeroSliceMood] = useState<SliceMascotMood>('idle');
  const [heroSliceSpeech, setHeroSliceSpeech] = useState(
    'Ready to audit Content Rewards rules, CPM rates, and Top 5 matching clips...'
  );
  const [heroError, setHeroError] = useState<string | null>(null);

  // Interactive "Ask SLICE Live" Co-Pilot state
  const [sliceHeroMood, setSliceHeroMood] = useState<SliceMascotMood>('idle');
  const [sliceHeroSpeech, setSliceHeroSpeech] = useState<string>(
    'Ask me any question about Content Rewards rules, viral hooks, or calculating your target CPM earnings.'
  );
  const [sliceHeroInput, setSliceHeroInput] = useState<string>('');
  const [sliceHeroLoading, setSliceHeroLoading] = useState<boolean>(false);
  const [sliceHeroCount, setSliceHeroCount] = useState<number>(() => {
    if (typeof window === 'undefined') return 0;
    try {
      const stored = window.sessionStorage.getItem('clipfy_landing_slice_demo_count');
      return stored ? Math.min(2, Math.max(0, parseInt(stored, 10) || 0)) : 0;
    } catch {
      return 0;
    }
  });
  const [sliceHeroQuotaReached, setSliceHeroQuotaReached] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    try {
      const stored = window.sessionStorage.getItem('clipfy_landing_slice_demo_count');
      return (stored ? parseInt(stored, 10) || 0 : 0) >= 2;
    } catch {
      return false;
    }
  });
  const [sliceHeroSuggestedAction, setSliceHeroSuggestedAction] = useState<{
    label: string;
    targetTab: string;
  } | null>(null);

  const handleAskSliceHero = async (question: string) => {
    const text = question.trim();
    if (!text || sliceHeroLoading || sliceHeroQuotaReached) return;

    playCopyTick();
    setSliceHeroLoading(true);
    setSliceHeroMood('thinking');
    setSliceHeroSpeech('Processing studio intelligence...');

    try {
      const res = await api.sliceChat({
        message: text,
      });

      if (res.ok) {
        const cleanReply = stripLandingEmojis(res.reply);
        setSliceHeroSpeech(cleanReply);
        setSliceHeroMood(res.mood || 'verified');
        setSliceHeroSuggestedAction(res.suggestedAction || null);
        playScanComplete();

        const newCount = sliceHeroCount + 1;
        setSliceHeroCount(newCount);
        try {
          window.sessionStorage.setItem('clipfy_landing_slice_demo_count', String(newCount));
        } catch {
          // ignore session errors
        }
        if (newCount >= 2 || res.remainingDailyMessages === 0) {
          setSliceHeroQuotaReached(true);
        }
      } else {
        setSliceHeroSpeech(stripLandingEmojis(res.reply || res.error || 'Failed to query SLICE.'));
        setSliceHeroMood(res.mood || 'alert');
        if (res.quotaExceeded) {
          setSliceHeroQuotaReached(true);
        }
        if (res.suggestedAction) {
          setSliceHeroSuggestedAction(res.suggestedAction);
        }
      }
    } catch (err) {
      setSliceHeroSpeech(
        err instanceof Error
          ? stripLandingEmojis(err.message)
          : 'Unable to connect to SLICE studio intelligence.'
      );
      setSliceHeroMood('alert');
    } finally {
      setSliceHeroLoading(false);
    }
  };

  const handleCustomHeroSliceSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!sliceHeroInput.trim()) return;
    const q = sliceHeroInput.trim();
    setSliceHeroInput('');
    void handleAskSliceHero(q);
  };
  const [pricingOpen, setPricingOpen] = useState(false);
  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const [checkoutCycle, setCheckoutCycle] = useState<'monthly' | 'yearly'>('monthly');
  const [checkoutPlan, setCheckoutPlan] = useState<'pro' | 'agency'>('pro');

  const [referralOpen, setReferralOpen] = useState(false);
  const [leaderboardOpen, setLeaderboardOpen] = useState(false);
  const [legalType, setLegalType] = useState<'terms' | 'privacy' | 'refund' | null>(null);

  // Live Public Audit Feed state (15s polling)
  const [liveAuditFeed, setLiveAuditFeed] = useState<PublicAuditFeedItem[]>([]);
  const [nowTick, setNowTick] = useState(() => Date.now());
  const [highlightAnalyze, setHighlightAnalyze] = useState(false);

  const heroInputRef = useRef<HTMLInputElement>(null);
  const highlightTimerRef = useRef<number | null>(null);

  // 5.5s Continuous auto-advancing workspace carousel state (no hover freeze)
  const [showcaseIndex, setShowcaseIndex] = useState(0);
  const [copiedShowcaseKey, setCopiedShowcaseKey] = useState<string | null>(null);

  // Pricing 3D & ROI Simulator state
  const foundingSpotsClaimed = 38;
  const foundingSpotsTotal = 50;
  const foundingClaimedPct = Math.round((foundingSpotsClaimed / foundingSpotsTotal) * 100);
  const [roiMonthlyViews, setRoiMonthlyViews] = useState<number>(75000);
  const [pricingInView, setPricingInView] = useState<boolean>(false);

  const pricingSectionRef = useRef<HTMLElement>(null);
  const batchFillRef = useRef<HTMLDivElement>(null);
  const roiSliderRef = useRef<HTMLInputElement>(null);
  const roiFillRef = useRef<HTMLDivElement>(null);
  const billingPillRef = useRef<HTMLDivElement>(null);
  const monthlyBtnRef = useRef<HTMLButtonElement>(null);
  const yearlyBtnRef = useRef<HTMLButtonElement>(null);

  const roiAvgCpm = 2.0;
  const roiEstimatedPayout = (roiMonthlyViews / 1000) * roiAvgCpm;
  const proSoftwareCost = checkoutCycle === 'yearly' ? 6 : 9;
  const roiKeptPct =
    roiEstimatedPayout > 0
      ? Math.max(
          0,
          Math.min(99.9, ((roiEstimatedPayout - proSoftwareCost) / roiEstimatedPayout) * 100)
        )
      : 0;
  const roiBreakEvenViews = Math.round((proSoftwareCost / roiAvgCpm) * 1000);
  const roiSliderPct = ((roiMonthlyViews - 10000) / (500000 - 10000)) * 100;

  useEffect(() => {
    const node = pricingSectionRef.current;
    if (!node) return;
    if (typeof IntersectionObserver === 'undefined') {
      setPricingInView(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            setPricingInView(true);
            observer.disconnect();
            break;
          }
        }
      },
      { threshold: 0.12 }
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (batchFillRef.current) {
      batchFillRef.current.style.setProperty(
        '--batch-scale',
        pricingInView ? String(foundingClaimedPct / 100) : '0'
      );
    }
  }, [pricingInView, foundingClaimedPct]);

  useEffect(() => {
    if (roiSliderRef.current) {
      roiSliderRef.current.style.setProperty('--roi-pct', `${roiSliderPct.toFixed(2)}%`);
    }
    if (roiFillRef.current) {
      roiFillRef.current.style.setProperty('--roi-scale', `${(roiKeptPct / 100).toFixed(4)}`);
    }
  }, [roiSliderPct, roiKeptPct]);

  // Wall of Proof (Verified Reviews) state
  const [reviews, setReviews] = useState<PublicVerifiedReview[]>(CURATED_REVIEWS_FALLBACK);
  const [reviewsInView, setReviewsInView] = useState<boolean>(false);
  const reviewsSectionRef = useRef<HTMLElement>(null);
  const [reviewGateNoticeOpen, setReviewGateNoticeOpen] = useState<boolean>(false);
  const [reviewModalOpen, setReviewModalOpen] = useState<boolean>(false);
  const [reviewRating, setReviewRating] = useState<number>(5);
  const [reviewPlatform, setReviewPlatform] = useState<string>('YouTube Shorts');
  const [reviewNiche, setReviewNiche] = useState<string>('Podcast Clipping');
  const [reviewQuote, setReviewQuote] = useState<string>('');
  const [reviewResultTag, setReviewResultTag] = useState<string>('');
  const [reviewPrivacyMode, setReviewPrivacyMode] = useState<'public' | 'masked'>('public');
  const [reviewSubmitting, setReviewSubmitting] = useState<boolean>(false);
  const [reviewError, setReviewError] = useState<string | null>(null);
  const [reviewSuccessNotice, setReviewSuccessNotice] = useState<string | null>(null);

  useEffect(() => {
    const node = reviewsSectionRef.current;
    if (!node) return;
    if (typeof IntersectionObserver === 'undefined') {
      setReviewsInView(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            setReviewsInView(true);
            observer.disconnect();
            break;
          }
        }
      },
      { threshold: 0.1 }
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    let active = true;
    api
      .getPublicReviews()
      .then((res) => {
        if (active && Array.isArray(res?.reviews) && res.reviews.length > 0) {
          setReviews(res.reviews);
        }
      })
      .catch(() => {
        // Keep curated studio fallback reviews if offline
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const updatePill = () => {
      const pill = billingPillRef.current;
      const btn = checkoutCycle === 'yearly' ? yearlyBtnRef.current : monthlyBtnRef.current;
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
  }, [checkoutCycle]);

  const displayAuditFeed = useMemo(() => {
    const fallback = buildCuratedAuditFallback();
    if (liveAuditFeed.length >= 6) {
      return liveAuditFeed;
    }
    const existingKeys = new Set(
      liveAuditFeed.map(
        (item) => `${item.actionType || 'audited'}:${item.campaignSlug}`
      )
    );
    const curated = fallback.filter(
      (item) => !existingKeys.has(`${item.actionType || 'audited'}:${item.campaignSlug}`)
    );
    return [...liveAuditFeed, ...curated];
  }, [liveAuditFeed]);

  const auditOnlyFeed = useMemo(() => {
    const fallbackAudits = buildCuratedAuditFallback().filter(
      (item) => item.actionType !== 'tracked_payout'
    );
    const liveAudits = liveAuditFeed.filter((item) => item.actionType !== 'tracked_payout');
    if (liveAudits.length >= 5) {
      return liveAudits;
    }
    const existingSlugs = new Set(liveAudits.map((item) => item.campaignSlug));
    const curated = fallbackAudits.filter((item) => !existingSlugs.has(item.campaignSlug));
    return [...liveAudits, ...curated];
  }, [liveAuditFeed]);

  const showcaseItems = useMemo(() => auditOnlyFeed.slice(0, 5), [auditOnlyFeed]);
  const quickTryChips = useMemo(
    () => auditOnlyFeed.filter((item) => Boolean(item.campaignUrl)).slice(0, 3),
    [auditOnlyFeed]
  );
  const activeShowcaseIndex = showcaseItems.length > 0 ? showcaseIndex % showcaseItems.length : 0;
  const currentShowcase = showcaseItems[activeShowcaseIndex] || showcaseItems[0];

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const refCode = params.get('ref');
    if (refCode) {
      try {
        localStorage.setItem('clipfy_ref', refCode.trim());
      } catch {
        // Ignore storage error
      }
    }
  }, []);

  // Poll GET /api/public/audit-feed every 15s and keep relative timestamps fresh
  useEffect(() => {
    let active = true;
    const loadFeed = () => {
      api
        .getPublicAuditFeed()
        .then((res) => {
          if (active && Array.isArray(res?.feed)) {
            setLiveAuditFeed(res.feed);
            setNowTick(Date.now());
          }
        })
        .catch(() => {
          // Silently retain fallback studio campaigns if offline
        });
    };
    loadFeed();
    const feedInterval = window.setInterval(loadFeed, 15000);
    const clockInterval = window.setInterval(() => setNowTick(Date.now()), 15000);
    return () => {
      active = false;
      window.clearInterval(feedInterval);
      window.clearInterval(clockInterval);
      if (highlightTimerRef.current) {
        window.clearTimeout(highlightTimerRef.current);
      }
    };
  }, []);

  // Continuous 5.5s auto-advancing showcase (resets cleanly on manual navigation)
  useEffect(() => {
    if (showcaseItems.length <= 1) return;
    const interval = window.setInterval(() => {
      setShowcaseIndex((prev) => (prev + 1) % showcaseItems.length);
    }, 5500);
    return () => window.clearInterval(interval);
  }, [showcaseIndex, showcaseItems.length]);

  function handlePrevSlide() {
    if (showcaseItems.length <= 1) return;
    setShowcaseIndex((prev) => (prev - 1 + showcaseItems.length) % showcaseItems.length);
  }

  function handleNextSlide() {
    if (showcaseItems.length <= 1) return;
    setShowcaseIndex((prev) => (prev + 1) % showcaseItems.length);
  }

  function handleCopyShowcaseTag(key: string, value: string) {
    try {
      navigator.clipboard?.writeText(value);
    } catch {
      // Ignore clipboard failure
    }
    setCopiedShowcaseKey(key);
    window.setTimeout(() => {
      setCopiedShowcaseKey((prev) => (prev === key ? null : prev));
    }, 1600);
  }

  function handleSelectAuditedCampaign(item: PublicAuditFeedItem) {
    setHeroUrl(item.campaignUrl);
    setHeroError(null);
    setHighlightAnalyze(true);
    if (highlightTimerRef.current) {
      window.clearTimeout(highlightTimerRef.current);
    }
    highlightTimerRef.current = window.setTimeout(() => {
      setHighlightAnalyze(false);
    }, 2000);
    window.scrollTo({ top: 0, behavior: 'smooth' });
    heroInputRef.current?.focus({ preventScroll: true });
  }

  function handleHeroSubmit(e: React.FormEvent) {
    e.preventDefault();
    const cleaned = heroUrl.trim();
    if (!cleaned) {
      setHeroError('Paste a contentrewards.com campaign link to continue.');
      return;
    }
    try {
      const parsed = new URL(cleaned);
      if (!/^https?:$/i.test(parsed.protocol)) {
        throw new Error('Invalid URL protocol');
      }
    } catch {
      setHeroError('Enter a valid URL starting with https://');
      return;
    }

    setHeroError(null);
    if (user?.id) {
      onAnalyzeFromHero(cleaned);
    } else {
      onOpenAuth('register', cleaned);
    }
  }

  function handleQuickTryChip(item: PublicAuditFeedItem) {
    const targetUrl = item.campaignUrl;
    setHeroUrl(targetUrl);
    setHeroError(null);
    if (user?.id) {
      onAnalyzeFromHero(targetUrl);
    } else {
      onOpenAuth('register', targetUrl);
    }
  }

  function openCheckout(cycle: 'monthly' | 'yearly', plan: 'pro' | 'agency') {
    if (!user?.id) {
      onOpenAuth('register');
      return;
    }
    setCheckoutCycle(cycle);
    setCheckoutPlan(plan);
    setCheckoutOpen(true);
  }

  const isAgencyOwner = user?.ownPlanTier === 'agency' || user?.planTier === 'agency';
  const isPro = user?.planTier === 'pro' || isAgencyOwner;

  const publicPreviewName =
    (user?.handle || '').trim() ||
    (user?.name || '').trim() ||
    maskPreviewHandle(user?.email);
  const maskedPreviewName = maskPreviewHandle(
    (user?.handle || '').trim() || (user?.name || '').trim() || user?.email
  );

  function handleOpenSubmitReview() {
    setReviewError(null);
    setReviewSuccessNotice(null);
    if (!user?.id || !isPro) {
      setReviewGateNoticeOpen((prev) => !prev);
      return;
    }
    setReviewGateNoticeOpen(false);
    setReviewModalOpen(true);
  }

  async function handleSubmitVerifiedReview(e: React.FormEvent) {
    e.preventDefault();
    setReviewError(null);
    const trimmedQuote = reviewQuote.replace(/\s+/g, ' ').trim();
    const trimmedNiche = reviewNiche.replace(/\s+/g, ' ').trim();
    if (!trimmedNiche) {
      setReviewError('Enter your primary content niche (e.g., Podcast Clipping).');
      return;
    }
    if (trimmedQuote.length < 10) {
      setReviewError('Please write at least 10 characters sharing your Clipfy workflow.');
      return;
    }
    if (trimmedQuote.length > 240) {
      setReviewError('Review text cannot exceed 240 characters.');
      return;
    }

    const platformNiche = `${reviewPlatform} · ${trimmedNiche}`.slice(0, 70);
    setReviewSubmitting(true);
    try {
      const res = await api.submitVerifiedReview({
        rating: reviewRating,
        platformNiche,
        quote: trimmedQuote,
        resultTag: reviewResultTag.trim() || undefined,
        privacyMode: reviewPrivacyMode,
      });
      if (Array.isArray(res.reviews) && res.reviews.length > 0) {
        setReviews(res.reviews);
      }
      setReviewQuote('');
      setReviewResultTag('');
      setReviewRating(5);
      setReviewModalOpen(false);
      setReviewSuccessNotice('Your verified review is now live on the Wall of Proof.');
    } catch (err) {
      setReviewError(
        err instanceof Error ? err.message : 'Unable to submit verified review right now.'
      );
    } finally {
      setReviewSubmitting(false);
    }
  }

  return (
    <div className="relative min-h-screen bg-[#09090B] text-zinc-100 flex flex-col overflow-x-hidden">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 h-[620px] studio-spotlight"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 h-[540px] studio-grid-bg"
      />
      <PWAInstallBanner />

      {/* Refined 1px Studio Announcement Strip */}
      <div className="relative bg-[#111113] border-b border-white/[0.08] px-4 py-2 text-xs text-zinc-300 flex flex-wrap items-center justify-center gap-3 z-40">
        <button
          type="button"
          onClick={() => setPricingOpen(true)}
          className="inline-flex items-center gap-2 px-2.5 py-0.5 rounded-md bg-[#18181B] border border-zinc-800 hover:border-zinc-600 text-[11px] font-medium text-zinc-200 transition-colors cursor-pointer"
        >
          <span>Founding Member Batch — 38 / 50 Spots Claimed ($9/mo Lock)</span>
          <ArrowUpRight className="w-3.5 h-3.5 text-zinc-400" strokeWidth={1.75} />
        </button>
        <span className="hidden sm:inline text-zinc-500">
          Whop verified checkout &amp; 5-seat Agency plans active
        </span>
      </div>

      {/* Live Masked Community Activity Marquee Ticker */}
      <div className="relative bg-[#09090B] border-b border-zinc-800/80 overflow-hidden py-2 text-xs text-zinc-400 z-30">
        <div className="absolute left-0 top-0 bottom-0 w-16 bg-gradient-to-r from-[#09090B] to-transparent z-10 pointer-events-none" />
        <div className="absolute right-0 top-0 bottom-0 w-16 bg-gradient-to-l from-[#09090B] to-transparent z-10 pointer-events-none" />
        <div className="flex w-max animate-marquee hover:[animation-play-state:paused] whitespace-nowrap">
          {[0, 1].map((loopIdx) => (
            <div key={loopIdx} className="flex items-center gap-6 pr-6">
              {displayAuditFeed.slice(0, 8).map((item) => {
                const actor = item.maskedUser || 'c****';
                const relTime = formatRelativeAuditTime(item.analyzedAt, nowTick);
                const isPayoutEvent =
                  item.actionType === 'tracked_payout' &&
                  typeof item.payoutAmount === 'number' &&
                  item.payoutAmount > 0;

                return (
                  <button
                    key={`${loopIdx}-${item.id}`}
                    type="button"
                    onClick={() => handleSelectAuditedCampaign(item)}
                    className="inline-flex items-center gap-2 text-xs hover:text-zinc-100 transition-colors cursor-pointer"
                  >
                    <Activity className="w-3.5 h-3.5 text-emerald-400 shrink-0" strokeWidth={1.75} />
                    <span className="font-mono-num font-medium text-zinc-200">{actor}</span>
                    {isPayoutEvent ? (
                      <>
                        <span className="text-zinc-400">verified a</span>
                        <span className="font-mono-num font-semibold text-emerald-400">
                          ${item.payoutAmount!.toFixed(2)}
                        </span>
                        <span className="text-zinc-400">clip payout</span>
                      </>
                    ) : (
                      <>
                        <span className="text-zinc-400">audited</span>
                        <span className="font-medium text-zinc-100 max-w-[210px] truncate">
                          {item.campaignTitle}
                        </span>
                        <span className="font-mono-num font-semibold text-emerald-400">
                          (${item.cpmRate.toFixed(2)} CPM)
                        </span>
                      </>
                    )}
                    <span className="text-zinc-600">&middot;</span>
                    <span className="text-zinc-500 font-mono-num">{relTime}</span>
                    <span className="text-zinc-700 pl-2">/</span>
                  </button>
                );
              })}
            </div>
          ))}
        </div>
      </div>

      {/* Slim 56px Studio Header */}
      <header className="relative h-14 border-b border-zinc-800/80 bg-[#09090B]/90 backdrop-blur-md sticky top-0 z-40">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-full flex items-center justify-between gap-6">
          <a
            href="#top"
            onClick={(e) => {
              e.preventDefault();
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
            className="focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-emerald-400 rounded-lg shrink-0"
          >
            <ClipfyLogo size="sm" showStoryPopover />
          </a>

          <nav className="hidden md:flex items-center gap-7 text-xs font-medium text-zinc-400">
            <a
              href="#preview"
              className="hover:text-zinc-100 transition-colors whitespace-nowrap shrink-0"
            >
              Preview
            </a>
            <a
              href="#workflow"
              className="hover:text-zinc-100 transition-colors whitespace-nowrap shrink-0"
            >
              Workflow
            </a>
            <a
              href="#compare"
              className="hover:text-zinc-100 transition-colors whitespace-nowrap shrink-0"
            >
              Why Clipfy
            </a>
            <a
              href="#pricing"
              className="hover:text-zinc-100 transition-colors whitespace-nowrap shrink-0"
            >
              Pricing
            </a>
            <button
              type="button"
              onClick={() => setLeaderboardOpen(true)}
              className="hover:text-zinc-100 transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              Leaderboard
            </button>
            {user?.id && (
              <button
                type="button"
                onClick={() => setReferralOpen(true)}
                className="hover:text-zinc-100 transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                Referrals
              </button>
            )}
          </nav>

          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => {
                const trig = document.getElementById('studio-command-palette-trigger');
                trig?.click();
              }}
              className="h-9 px-2.5 rounded-lg bg-[#111113] border border-zinc-800 hover:border-zinc-600 text-xs font-medium text-zinc-400 hover:text-zinc-200 inline-flex items-center gap-1.5 cursor-pointer transition-colors"
              title="Open Command Palette (⌘K)"
            >
              <Search className="w-3.5 h-3.5" strokeWidth={1.75} />
              <span className="hidden sm:inline">Search ⌘K</span>
            </button>

            {user?.id ? (
              <>
                {isPro ? (
                  <span className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-emerald-500/10 border border-emerald-500/20 text-xs font-medium text-emerald-400 whitespace-nowrap">
                    <CheckCircle2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                    <span>{isAgencyOwner ? 'Agency (5 Seats)' : 'Pro'}</span>
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={() => setPricingOpen(true)}
                    className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[#111113] border border-zinc-800 hover:border-zinc-700 text-xs font-medium text-zinc-300 hover:text-zinc-100 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <span>Upgrade</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={onEnterWorkspace}
                  className="h-9 px-3.5 rounded-lg bg-zinc-100 text-zinc-950 hover:bg-white text-xs font-medium inline-flex items-center gap-1.5 shadow-sm transition-colors cursor-pointer whitespace-nowrap"
                >
                  <span>Open Workspace</span>
                  <ArrowRight className="w-3.5 h-3.5" strokeWidth={1.75} />
                </button>
                <button
                  type="button"
                  onClick={onSignOut}
                  className="hidden sm:inline-flex h-9 px-3 rounded-lg bg-[#111113] border border-zinc-800 hover:border-zinc-700 text-xs font-medium text-zinc-300 hover:text-zinc-100 transition-colors cursor-pointer whitespace-nowrap"
                >
                  Sign Out
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => onOpenAuth('login')}
                  className="h-9 px-3.5 rounded-lg text-xs font-medium text-zinc-300 hover:text-zinc-100 hover:bg-zinc-900 transition-colors cursor-pointer whitespace-nowrap"
                >
                  Sign In
                </button>
                <button
                  type="button"
                  onClick={() => onOpenAuth('register')}
                  className="h-9 px-3.5 rounded-lg bg-zinc-100 text-zinc-950 hover:bg-white text-xs font-medium inline-flex items-center gap-1.5 shadow-sm transition-colors cursor-pointer whitespace-nowrap"
                >
                  <span>Get Started</span>
                  <ArrowRight className="w-3.5 h-3.5" strokeWidth={1.75} />
                </button>
              </>
            )}
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main id="top" className="relative flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 pt-14 sm:pt-20 pb-20">
        {/* Subtle Architectural Hero */}
        <section className="max-w-3xl mx-auto text-center space-y-5 animate-studio-enter">
          <div className="flex flex-col items-center">
            <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-[#111113] border border-zinc-800 text-xs text-zinc-300 mb-5 shadow-[inset_0_1px_0_0_rgba(255,255,255,0.05)]">
              <span className="relative flex h-1.5 w-1.5 shrink-0" aria-hidden="true">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
                <span className="relative inline-flex rounded-full h-1.5 w-1.5 bg-emerald-400" />
              </span>
              <span>
                Built for <span className="font-mono text-zinc-100 font-medium">contentrewards.com</span>{' '}
                <span className="text-zinc-600 mx-0.5">&middot;</span> Powered by{' '}
                <span className="text-emerald-400 font-medium">Whop</span>
              </span>
            </div>

            <h1 className="text-4xl sm:text-5xl lg:text-[54px] font-semibold tracking-tight text-zinc-50 leading-[1.08] [text-wrap:balance]">
              Unlock campaign rules. Model the top 5 viral clips.
            </h1>
          </div>

          <p className="text-sm sm:text-base text-zinc-400 max-w-xl mx-auto leading-relaxed">
            Audit Content Rewards briefs, surface post-cutoff winners, pinpoint YouTube timestamps, and verify caption compliance before you publish.
          </p>

          {/* Integrated Command-Style URL Input Bar */}
          <div className="pt-2 max-w-2xl mx-auto">
            <form
              onSubmit={handleHeroSubmit}
              className="flex flex-col sm:flex-row gap-1.5 bg-[#111113] border border-zinc-800 focus-within:border-zinc-600 rounded-xl p-1.5 shadow-[inset_0_1px_0_0_rgba(255,255,255,0.06),0_20px_50px_rgba(0,0,0,0.45)] transition-colors"
            >
              <div className="relative flex-1">
                <Link2
                  className="w-4 h-4 text-zinc-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                  strokeWidth={1.75}
                />
                <input
                  ref={heroInputRef}
                  type="url"
                  required
                  value={heroUrl}
                  onChange={(e) => setHeroUrl(e.target.value)}
                  placeholder="https://contentrewards.com/c/campaigns/..."
                  aria-label="Content Rewards campaign URL"
                  className="w-full h-11 pl-10 pr-3.5 rounded-lg bg-transparent text-sm text-zinc-100 placeholder:text-zinc-500 focus:outline-none"
                />
              </div>
              <button
                type="submit"
                className={`h-11 px-5 rounded-lg text-sm font-medium inline-flex items-center justify-center gap-2 shadow-sm transition-all cursor-pointer whitespace-nowrap shrink-0 ${
                  highlightAnalyze
                    ? 'bg-white text-zinc-950 ring-2 ring-emerald-400/75 ring-offset-2 ring-offset-[#111113]'
                    : 'bg-zinc-100 text-zinc-950 hover:bg-white'
                }`}
              >
                <span>Analyze Campaign</span>
                <ArrowRight className="w-4 h-4" strokeWidth={1.75} />
              </button>
            </form>

            {heroError && (
              <p role="alert" className="mt-2.5 text-xs font-medium text-rose-400">
                {heroError}
              </p>
            )}

            {/* Scrollbar-Free 3-Chip Quick-Try Bar */}
            {quickTryChips.length > 0 && (
              <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                <span className="text-xs text-zinc-500">Try a live brief:</span>
                {quickTryChips.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleQuickTryChip(item)}
                    className="bg-[#111113] border border-zinc-800 hover:border-zinc-600 rounded-full px-3 py-1.5 text-xs text-zinc-300 hover:text-zinc-100 inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <span className="max-w-[175px] truncate">{item.campaignTitle}</span>
                    <span className="font-mono-num font-medium text-emerald-400">
                      ${item.cpmRate.toFixed(2)} CPM
                    </span>
                    <ArrowUpRight className="w-3 h-3 text-zinc-400 shrink-0" strokeWidth={1.75} />
                  </button>
                ))}
              </div>
            )}
          </div>
        </section>

        {/* 2. Endless Live Audit Stream Showcase Window */}
        <section id="preview" aria-label="Interactive Workspace Preview" className="mt-10 max-w-5xl mx-auto">
          {/* Ask SLICE Live Interactive Card */}
          <div className="mb-6 rounded-xl bg-[#111113] border border-zinc-800 shadow-[inset_0_1px_0_0_rgba(255,255,255,0.06),0_24px_60px_rgba(0,0,0,0.5)] p-4 sm:p-5 transition-all">
            {/* Header: 3D Mascot + Eyebrow + Live Indicator */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3.5 border-b border-zinc-800/80">
              <div className="flex items-center gap-3">
                <SliceMascot3D
                  size="sm"
                  mood={sliceHeroLoading ? 'thinking' : sliceHeroMood}
                  speechText={sliceHeroSpeech}
                />
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-[11px] font-mono uppercase tracking-wider text-emerald-400 font-semibold">
                      Ask SLICE Live
                    </span>
                    <span className="px-1.5 py-0.5 rounded text-[10px] font-mono bg-emerald-500/10 text-emerald-300 border border-emerald-500/20">
                      Co-Pilot v1.0
                    </span>
                  </div>
                  <p className="text-xs text-zinc-400 mt-0.5">
                    Live studio intelligence for Content Rewards rules, CPM payouts, and hook blueprints
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2 self-start sm:self-center">
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[#09090B] border border-zinc-800 text-[11px] font-mono text-zinc-400">
                  <span
                    className={`w-1.5 h-1.5 rounded-full ${
                      sliceHeroQuotaReached ? 'bg-amber-400' : 'bg-emerald-400 animate-pulse'
                    }`}
                  />
                  <span>
                    {sliceHeroQuotaReached
                      ? 'Demo Limit (2/2 Used)'
                      : `${2 - sliceHeroCount}/2 Demo Questions Left`}
                  </span>
                </span>
              </div>
            </div>

            {/* SLICE Speech / Reply Display */}
            <div className="my-3.5 p-3 rounded-lg bg-[#09090B]/90 border border-zinc-800/80 text-xs sm:text-sm">
              <div className="flex items-start gap-2.5">
                <div className="w-5 h-5 rounded-md bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-center shrink-0 mt-0.5">
                  <Sparkles className="w-3 h-3 text-emerald-400" />
                </div>
                <div className="flex-1 space-y-1.5 min-w-0">
                  <div className="text-[11px] font-mono text-zinc-400 uppercase tracking-wider">
                    {sliceHeroLoading ? 'Analyzing campaign intelligence...' : 'SLICE Co-Pilot Reply'}
                  </div>
                  <p className="leading-relaxed text-zinc-200 whitespace-pre-line text-xs sm:text-sm">
                    {sliceHeroSpeech}
                  </p>
                  {sliceHeroSuggestedAction && (
                    <div className="pt-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          playCopyTick();
                          onOpenAuth('register');
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-emerald-500/10 hover:bg-emerald-500/20 border border-emerald-500/30 text-xs font-medium text-emerald-300 transition-colors cursor-pointer"
                      >
                        <span>{sliceHeroSuggestedAction.label}</span>
                        <ArrowRight className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* Quick Demo Question Chips & Interactive Input Form */}
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[11px] font-mono text-zinc-500">Try a demo question:</span>
                <button
                  type="button"
                  disabled={sliceHeroLoading || sliceHeroQuotaReached}
                  onClick={() => handleAskSliceHero('How much can I make at $2.50 CPM?')}
                  className="px-2.5 py-1 rounded-md bg-[#09090B] hover:bg-zinc-800 border border-zinc-800 hover:border-zinc-700 text-xs text-zinc-300 hover:text-zinc-100 transition-colors disabled:opacity-50 disabled:cursor-not-allowed inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <span>"How much can I make at $2.50 CPM?"</span>
                </button>
                <button
                  type="button"
                  disabled={sliceHeroLoading || sliceHeroQuotaReached}
                  onClick={() => handleAskSliceHero('How does Rejection Shield stop denials?')}
                  className="px-2.5 py-1 rounded-md bg-[#09090B] hover:bg-zinc-800 border border-zinc-800 hover:border-zinc-700 text-xs text-zinc-300 hover:text-zinc-100 transition-colors disabled:opacity-50 disabled:cursor-not-allowed inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <span>"How does Rejection Shield stop denials?"</span>
                </button>
              </div>

              {/* Input Form or Quota Banner */}
              {sliceHeroQuotaReached ? (
                <div className="p-3 rounded-lg bg-emerald-950/20 border border-emerald-500/30 flex flex-col sm:flex-row items-center justify-between gap-3">
                  <div className="text-xs text-zinc-300">
                    <span className="font-semibold text-emerald-400">Demo preview complete.</span> Unlock unlimited personalized SLICE co-pilot coaching with your custom monthly earnings goal.
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      playCopyTick();
                      onOpenAuth('register');
                    }}
                    className="h-8 px-4 rounded-md bg-emerald-500 hover:bg-emerald-400 text-zinc-950 font-medium text-xs inline-flex items-center gap-1.5 transition-colors shrink-0 shadow-sm cursor-pointer"
                  >
                    <span>Start Free Calibration</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              ) : (
                <form onSubmit={handleCustomHeroSliceSubmit} className="flex gap-2">
                  <input
                    type="text"
                    value={sliceHeroInput}
                    onChange={(e) => setSliceHeroInput(e.target.value)}
                    placeholder="Ask SLICE anything about CPM rates, rules, or clipping strategies..."
                    disabled={sliceHeroLoading}
                    className="flex-1 h-9 px-3 rounded-md bg-[#09090B] border border-zinc-800 focus:border-emerald-500/50 text-xs text-zinc-200 placeholder:text-zinc-500 focus:outline-none transition-colors"
                  />
                  <button
                    type="submit"
                    disabled={sliceHeroLoading || !sliceHeroInput.trim()}
                    className="h-9 px-3.5 rounded-md bg-zinc-100 hover:bg-white text-zinc-950 font-medium text-xs inline-flex items-center gap-1.5 transition-colors disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer shrink-0"
                  >
                    {sliceHeroLoading ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Send className="w-3.5 h-3.5" />
                    )}
                    <span className="hidden sm:inline">Ask</span>
                  </button>
                </form>
              )}
            </div>
          </div>

          <div className="relative rounded-xl bg-[#111113] border border-zinc-800/90 shadow-[inset_0_1px_0_0_rgba(255,255,255,0.06),0_32px_90px_rgba(0,0,0,0.65)] overflow-hidden">
            {/* Synchronized 5.5s Progress Bar */}
            <div className="absolute top-0 inset-x-0 h-0.5 bg-zinc-800 z-20 overflow-hidden">
              <div
                key={activeShowcaseIndex}
                className="h-full bg-emerald-400 animate-progress-5500"
              />
            </div>

            {/* Studio Window Top Bar (No Slide Counts) */}
            <div className="px-4 py-2.5 border-b border-zinc-800/80 bg-[#09090B]/85 flex flex-wrap items-center justify-between gap-3 text-xs">
              <div className="flex items-center gap-3">
                <div className="flex items-center gap-1.5" aria-hidden="true">
                  <span className="w-2.5 h-2.5 rounded-full bg-zinc-700" />
                  <span className="w-2.5 h-2.5 rounded-full bg-zinc-700" />
                  <span className="w-2.5 h-2.5 rounded-full bg-zinc-700" />
                </div>
                <span className="font-code text-[11px] text-zinc-400 bg-[#111113] border border-zinc-800/80 rounded-md px-2.5 py-0.5">
                  clipfy.app/workspace
                </span>
              </div>

              <div className="flex items-center gap-3 text-[11px] text-zinc-400">
                <span className="inline-flex items-center gap-2 text-emerald-400 font-medium">
                  <span className="relative flex h-2 w-2" aria-hidden="true">
                    <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
                    <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-400" />
                  </span>
                  <span>Live Audit Stream</span>
                </span>
                <span className="text-zinc-700">|</span>
                <span className="font-mono-num">
                  Audited {formatRelativeAuditTime(currentShowcase.analyzedAt, nowTick)}
                </span>
                <div className="flex items-center gap-1 ml-1">
                  <button
                    type="button"
                    onClick={handlePrevSlide}
                    aria-label="Previous live audit"
                    className="w-6 h-6 rounded border border-zinc-800 bg-[#111113] hover:border-zinc-600 text-zinc-400 hover:text-zinc-100 flex items-center justify-center transition-colors cursor-pointer"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" strokeWidth={1.75} />
                  </button>
                  <button
                    type="button"
                    onClick={handleNextSlide}
                    aria-label="Next live audit"
                    className="w-6 h-6 rounded border border-zinc-800 bg-[#111113] hover:border-zinc-600 text-zinc-400 hover:text-zinc-100 flex items-center justify-center transition-colors cursor-pointer"
                  >
                    <ChevronRight className="w-3.5 h-3.5" strokeWidth={1.75} />
                  </button>
                </div>
              </div>
            </div>

            {/* Horizontal Sliding Track (translateX + opacity) */}
            <div className="overflow-hidden">
              <div
                className="flex transition-transform duration-500 ease-[cubic-bezier(0.16,1,0.3,1)]"
                style={{ transform: `translateX(-${activeShowcaseIndex * 100}%)` }}
              >
                {showcaseItems.map((item, idx) => {
                  const detail = getShowcaseDetailForItem(item);
                  const isActiveSlide = idx === activeShowcaseIndex;
                  const sparkGeom = buildSparkGeometry(detail.sparkPoints);
                  const topVelocityNum = Math.max(
                    1,
                    parseVelocityMetric(detail.topClips[0]?.velocity || '100K/day')
                  );
                  const slideAnimKey = isActiveSlide
                    ? `active-${activeShowcaseIndex}`
                    : `idle-${item.id}`;

                  return (
                    <div
                      key={item.id}
                      aria-hidden={!isActiveSlide}
                      className={`w-full shrink-0 p-5 sm:p-6 space-y-5 transition-opacity duration-500 ${
                        isActiveSlide ? 'opacity-100' : 'opacity-35'
                      }`}
                    >
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-zinc-800/80">
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-2 text-xs font-mono-num text-emerald-400">
                            <span>Campaign Brief Audit</span>
                            <span className="text-zinc-700">&middot;</span>
                            <span className="text-zinc-400">{detail.cutoffDate}</span>
                            <span className="text-zinc-700">&middot;</span>
                            <span className="text-zinc-400">{item.rulesCount} Rules Parsed</span>
                          </div>
                          <h3 className="text-lg font-semibold text-zinc-100">{item.campaignTitle}</h3>
                        </div>
                        <button
                          type="button"
                          tabIndex={isActiveSlide ? 0 : -1}
                          onClick={() => handleSelectAuditedCampaign(item)}
                          className="h-9 px-4 rounded-lg bg-zinc-100 text-zinc-950 hover:bg-white text-xs font-medium inline-flex items-center gap-1.5 shadow-sm transition-colors cursor-pointer self-start sm:self-auto"
                        >
                          <span>Audit This Campaign</span>
                          <ArrowRight className="w-3.5 h-3.5" strokeWidth={1.75} />
                        </button>
                      </div>

                      {/* Dynamic Metrics Row */}
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                        <div className="rounded-lg bg-[#09090B] border border-zinc-800/80 px-4 py-3 flex items-center justify-between">
                          <span className="text-xs text-zinc-400">Verified CPM Rate</span>
                          <span className="text-sm font-semibold font-mono-num text-emerald-400">
                            ${item.cpmRate.toFixed(2)} CPM
                          </span>
                        </div>

                        <div className="rounded-lg bg-[#09090B] border border-zinc-800/80 px-4 py-3 space-y-2">
                          <div className="flex items-center justify-between text-xs">
                            <span className="text-zinc-400">Budget Remaining</span>
                            <span className="font-semibold font-mono-num text-zinc-100">
                              {detail.budgetPercent}%{' '}
                              <span className="text-emerald-400 text-[11px]">({detail.budgetRemaining})</span>
                            </span>
                          </div>
                          <div className="h-1.5 w-full rounded-full bg-zinc-800 overflow-hidden">
                            <div
                              key={`budget-${slideAnimKey}`}
                              className={`h-full bg-emerald-400 rounded-full ${
                                isActiveSlide ? 'animate-bar-grow' : ''
                              }`}
                              style={{ width: `${detail.budgetPercent}%` }}
                            />
                          </div>
                        </div>

                        <div className="rounded-lg bg-[#09090B] border border-zinc-800/80 px-4 py-3 flex items-center justify-between gap-2">
                          <span className="text-xs text-zinc-400">Opportunity Score</span>
                          <span className="text-xs font-semibold font-mono-num text-emerald-400">
                            {detail.opportunityScore} / 100 &middot; {detail.opportunityLabel}
                          </span>
                        </div>
                      </div>

                      {/* Animated Studio Analytics + Top 5 Ranked Clips */}
                      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                        <div className="lg:col-span-5 space-y-4">
                          {/* Campaign Velocity & Budget Burn SVG Area Sparkline */}
                          <div className="rounded-lg bg-[#09090B] border border-zinc-800/80 p-4 space-y-3">
                            <div className="flex items-center justify-between gap-2 text-xs">
                              <span className="font-medium text-zinc-200">
                                7-Day View Velocity &amp; Budget Burn
                              </span>
                              <span className="font-mono-num text-[11px] font-semibold text-emerald-400">
                                {detail.peakVelocityLabel}
                              </span>
                            </div>

                            <div className="relative pt-1">
                              <svg
                                key={`spark-${slideAnimKey}`}
                                viewBox="0 0 320 74"
                                className="w-full h-[74px] overflow-visible"
                                aria-label="7-day campaign view velocity curve"
                              >
                                <defs>
                                  <linearGradient id={`showcaseGrad-${idx}`} x1="0" y1="0" x2="0" y2="1">
                                    <stop offset="0%" stopColor="rgba(16, 185, 129, 0.32)" />
                                    <stop offset="100%" stopColor="rgba(16, 185, 129, 0.0)" />
                                  </linearGradient>
                                </defs>
                                {/* Subtle horizontal reference guides */}
                                <line x1="6" y1="18" x2="314" y2="18" stroke="rgba(255,255,255,0.05)" strokeDasharray="3 3" />
                                <line x1="6" y1="44" x2="314" y2="44" stroke="rgba(255,255,255,0.05)" strokeDasharray="3 3" />

                                <path
                                  d={sparkGeom.areaPath}
                                  fill={`url(#showcaseGrad-${idx})`}
                                  className={isActiveSlide ? 'animate-area-fade' : ''}
                                />
                                <path
                                  d={sparkGeom.linePath}
                                  fill="none"
                                  stroke="#10B981"
                                  strokeWidth="2.2"
                                  strokeLinecap="round"
                                  strokeLinejoin="round"
                                  className={isActiveSlide ? 'animate-svg-draw-once' : ''}
                                />
                                {/* Glowing Live Endpoint Dot */}
                                <circle
                                  cx={sparkGeom.endX}
                                  cy={sparkGeom.endY}
                                  r="6.5"
                                  fill="rgba(16, 185, 129, 0.22)"
                                  className={isActiveSlide ? 'animate-ping' : ''}
                                  style={{ transformOrigin: `${sparkGeom.endX}px ${sparkGeom.endY}px` }}
                                />
                                <circle
                                  cx={sparkGeom.endX}
                                  cy={sparkGeom.endY}
                                  r="3.2"
                                  fill="#34D399"
                                  stroke="#09090B"
                                  strokeWidth="1.5"
                                />
                              </svg>

                              <div className="mt-1 flex items-center justify-between text-[10px] font-mono-num text-zinc-500">
                                <span>Day -6</span>
                                <span>Day -3</span>
                                <span className="text-emerald-400">Live Now</span>
                              </div>
                            </div>
                          </div>

                          {/* Mandatory Tags & Shield Ready Status */}
                          <div className="rounded-lg bg-[#09090B] border border-zinc-800/80 p-4 space-y-3">
                            <div className="flex items-center justify-between text-xs">
                              <span className="font-medium text-zinc-200">Mandatory Tags &amp; Mentions</span>
                              <span className="inline-flex items-center gap-1.5 text-[11px] font-mono-num text-emerald-400">
                                <ShieldCheck className="w-3.5 h-3.5 animate-pulse" strokeWidth={1.75} />
                                <span>Shield Ready</span>
                              </span>
                            </div>
                            <div className="space-y-2">
                              <div className="flex items-center justify-between gap-2 rounded-lg bg-[#111113] border border-zinc-800/80 px-3 py-2">
                                <div className="min-w-0">
                                  <div className="text-[11px] text-zinc-500">Required @Mention</div>
                                  <div className="font-code text-xs text-zinc-100 truncate">
                                    {detail.requiredMention}
                                  </div>
                                </div>
                                <button
                                  type="button"
                                  tabIndex={isActiveSlide ? 0 : -1}
                                  onClick={() => handleCopyShowcaseTag(`${item.id}-mention`, detail.requiredMention)}
                                  className="px-2 py-1 rounded bg-[#18181B] border border-zinc-800 hover:border-zinc-600 text-[11px] font-medium text-zinc-300 hover:text-zinc-100 inline-flex items-center gap-1 transition-colors cursor-pointer shrink-0"
                                >
                                  {copiedShowcaseKey === `${item.id}-mention` ? (
                                    <>
                                      <Check className="w-3 h-3 text-emerald-400" strokeWidth={2} />
                                      <span className="text-emerald-400">Copied</span>
                                    </>
                                  ) : (
                                    <>
                                      <Copy className="w-3 h-3" strokeWidth={1.75} />
                                      <span>Copy</span>
                                    </>
                                  )}
                                </button>
                              </div>

                              <div className="flex items-center justify-between gap-2 rounded-lg bg-[#111113] border border-zinc-800/80 px-3 py-2">
                                <div className="min-w-0">
                                  <div className="text-[11px] text-zinc-500">Mandatory #Hashtags</div>
                                  <div className="font-code text-xs text-zinc-100 truncate">
                                    {detail.mandatoryHashtags}
                                  </div>
                                </div>
                                <button
                                  type="button"
                                  tabIndex={isActiveSlide ? 0 : -1}
                                  onClick={() => handleCopyShowcaseTag(`${item.id}-tags`, detail.mandatoryHashtags)}
                                  className="px-2 py-1 rounded bg-[#18181B] border border-zinc-800 hover:border-zinc-600 text-[11px] font-medium text-zinc-300 hover:text-zinc-100 inline-flex items-center gap-1 transition-colors cursor-pointer shrink-0"
                                >
                                  {copiedShowcaseKey === `${item.id}-tags` ? (
                                    <>
                                      <Check className="w-3 h-3 text-emerald-400" strokeWidth={2} />
                                      <span className="text-emerald-400">Copied</span>
                                    </>
                                  ) : (
                                    <>
                                      <Copy className="w-3 h-3" strokeWidth={1.75} />
                                      <span>Copy</span>
                                    </>
                                  )}
                                </button>
                              </div>
                            </div>
                          </div>
                        </div>

                        {/* Ranked Top 5 Matching Clips with Velocity Momentum Bars */}
                        <div className="lg:col-span-7 rounded-lg bg-[#09090B] border border-zinc-800/80 p-4 space-y-2.5 flex flex-col justify-between">
                          <div className="flex items-center justify-between text-xs">
                            <span className="font-medium text-zinc-200">Ranked Top 5 Matching Clips</span>
                            <span className="text-zinc-500 font-code text-[11px]">Post-cutoff velocity</span>
                          </div>
                          <div
                            key={`clips-${slideAnimKey}`}
                            className="divide-y divide-zinc-800/70 text-xs flex-1 flex flex-col justify-between"
                          >
                            {detail.topClips.map((row, rowIdx) => {
                              const velocityVal = parseVelocityMetric(row.velocity);
                              const momentumPct = Math.max(
                                18,
                                Math.min(100, Math.round((velocityVal / topVelocityNum) * 100))
                              );
                              return (
                                <div
                                  key={`${item.id}-${row.rank}`}
                                  className={`py-2.5 flex items-center justify-between gap-3 ${
                                    isActiveSlide ? 'animate-row-stagger' : ''
                                  }`}
                                  style={
                                    isActiveSlide
                                      ? { animationDelay: `${(rowIdx + 1) * 55}ms` }
                                      : undefined
                                  }
                                >
                                  <div className="flex items-center gap-2.5 min-w-0 flex-1">
                                    <span className="font-mono-num text-zinc-500 w-5 shrink-0">{row.rank}</span>
                                    <span className="font-medium text-zinc-100 truncate">{row.handle}</span>
                                    <span className="text-zinc-500 hidden sm:inline truncate">&middot; {row.platform}</span>
                                  </div>

                                  <div className="flex items-center gap-3.5 shrink-0 font-mono-num">
                                    {/* Proportional Velocity Bar + Rate */}
                                    <div className="hidden md:flex items-center gap-2 w-36 justify-end">
                                      <div className="w-16 h-1.5 rounded-full bg-zinc-800/90 overflow-hidden">
                                        <div
                                          className={`h-full rounded-full ${
                                            rowIdx === 0 ? 'bg-emerald-400' : 'bg-zinc-500'
                                          } ${isActiveSlide ? 'animate-bar-grow' : ''}`}
                                          style={{ width: `${momentumPct}%` }}
                                        />
                                      </div>
                                      <span className="text-zinc-400 text-[11px] w-[70px] text-right">
                                        {row.velocity}
                                      </span>
                                    </div>

                                    <span className="text-zinc-200 w-[72px] text-right">{row.views}</span>
                                    <span className="text-emerald-400 font-medium w-[74px] text-right">{row.estPayout}</span>
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </section>

        {/* 2B. Animated 5-Node Clipper Stack & Ecosystem Strip */}
        <section
          aria-label="Works Natively With Your Clipping Stack"
          className="max-w-5xl mx-auto mt-10 bg-[#111113]/80 border border-zinc-800 rounded-2xl p-4 sm:p-5 shadow-[inset_0_1px_0_0_rgba(255,255,255,0.05)]"
        >
          <div className="text-center mb-4 space-y-1">
            <div className="text-[11px] uppercase tracking-widest text-zinc-500">
              END-TO-END ECOSYSTEM COMPATIBILITY
            </div>
            <h3 className="text-sm font-medium text-zinc-200">
              Works Natively With Your Clipping Stack
            </h3>
          </div>

          <div className="relative grid grid-cols-2 sm:grid-cols-5 gap-3">
            {/* Animated Dashed Flow Connector Line (Desktop) */}
            <svg
              aria-hidden="true"
              viewBox="0 0 1000 4"
              preserveAspectRatio="none"
              className="hidden sm:block pointer-events-none absolute left-[10%] right-[10%] top-[28px] w-[80%] h-1 z-0 overflow-visible"
            >
              <line
                x1="0"
                y1="2"
                x2="1000"
                y2="2"
                stroke="rgba(63, 63, 70, 0.55)"
                strokeWidth="1.5"
              />
              <line
                x1="0"
                y1="2"
                x2="1000"
                y2="2"
                stroke="rgba(52, 211, 153, 0.5)"
                strokeWidth="1.5"
                strokeDasharray="6 6"
                className="animate-ecosystem-dash"
              />
            </svg>

            {[
              {
                title: 'Content Rewards',
                detail: 'contentrewards.com/c/* brief & cookie bridge',
                Icon: Link2,
              },
              {
                title: 'Google Docs',
                detail: 'Auto-extracted rules & bio links',
                Icon: FileText,
              },
              {
                title: 'YouTube API',
                detail: 'Live Shorts sync & timestamps',
                Icon: PlaySquare,
              },
              {
                title: 'CapCut Studio',
                detail: '.SRT captions & beat-sync hooks',
                Icon: Scissors,
              },
              {
                title: 'Whop Billing',
                detail: 'Verified checkout & 5-seat pods',
                Icon: ShieldCheck,
              },
            ].map((node, nodeIdx) => {
              const IconComp = node.Icon;
              return (
                <div
                  key={node.title}
                  className={`relative z-10 flex flex-col items-center text-center gap-2 rounded-xl bg-[#09090B]/95 border border-zinc-800/90 hover:border-zinc-700 px-3 py-3 transition-colors ${
                    nodeIdx === 4 ? 'col-span-2 sm:col-span-1' : ''
                  }`}
                >
                  <div className="w-8 h-8 rounded-lg bg-[#111113] border border-zinc-800 flex items-center justify-center shrink-0">
                    <IconComp className="w-4 h-4 text-emerald-400" strokeWidth={1.75} />
                  </div>
                  <div className="space-y-0.5">
                    <div className="text-xs font-semibold text-zinc-100">{node.title}</div>
                    <div className="text-[11px] text-zinc-400 leading-snug">{node.detail}</div>
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        {/* 3. Animated Visual Schematics — "Built for repeatable short-form execution" */}
        <section id="workflow" className="mt-20 space-y-6">
          <div className="max-w-xl space-y-1.5">
            <h2 className="text-2xl sm:text-3xl font-semibold tracking-tight text-zinc-100">
              Built for repeatable short-form execution
            </h2>
            <p className="text-sm text-zinc-400 leading-relaxed">
              Every campaign brief, timestamp scan, and pre-submit audit runs inside one disciplined studio interface.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {/* Card 01: Ingest Briefs & Linked Docs */}
            <div className="bg-[#111113] border border-zinc-800 hover:border-zinc-600 rounded-xl p-6 transition-all duration-300 hover:-translate-y-1 shadow-xl flex flex-col justify-between space-y-5">
              {/* Animated Mini Node Schematic */}
              <div className="rounded-lg bg-[#09090B] border border-zinc-800/80 p-3.5 space-y-3">
                <div className="flex items-center justify-between gap-2 text-[11px]">
                  <div className="space-y-1.5 shrink-0">
                    <div className="px-2 py-1 rounded bg-[#18181B] border border-zinc-800 text-zinc-300 font-code flex items-center gap-1.5">
                      <Link2 className="w-3 h-3 text-indigo-400" strokeWidth={1.75} />
                      <span>contentrewards.com</span>
                    </div>
                    <div className="px-2 py-1 rounded bg-[#18181B] border border-zinc-800 text-zinc-300 font-code flex items-center gap-1.5">
                      <FileText className="w-3 h-3 text-zinc-400" strokeWidth={1.75} />
                      <span>Google Doc</span>
                    </div>
                  </div>

                  {/* Animated Connector Track */}
                  <div className="relative flex-1 h-px bg-zinc-800 mx-1 overflow-visible">
                    <span className="absolute -top-[3px] left-0 w-2 h-2 rounded-full bg-emerald-400 animate-packet-flow" />
                  </div>

                  {/* Verified Output Chips */}
                  <div className="space-y-1.5 shrink-0 text-right">
                    <div className="px-2 py-0.5 rounded bg-emerald-500/10 border border-emerald-500/30 text-emerald-400 font-mono-num font-medium">
                      $2.00 CPM
                    </div>
                    <div className="px-2 py-0.5 rounded bg-emerald-500/10 border border-emerald-500/30 text-emerald-400 font-code">
                      #mandatory
                    </div>
                    <div className="px-2 py-0.5 rounded bg-emerald-500/10 border border-emerald-500/30 text-emerald-400 font-mono-num">
                      Cutoff Date
                    </div>
                  </div>
                </div>
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-mono-num font-medium text-indigo-400">01</span>
                  <span className="text-[11px] font-mono-num text-zinc-500">Brief Parser</span>
                </div>
                <h3 className="text-base font-semibold text-zinc-100">
                  Ingest Briefs &amp; Linked Docs
                </h3>
                <p className="text-xs sm:text-sm text-zinc-400 leading-relaxed">
                  Extracts Content Rewards pages and Google Docs to isolate hashtags, bio links, CPM rates, and start-date cutoffs.
                </p>
              </div>
            </div>

            {/* Card 02: Pinpoint Viral Cuts & Hooks */}
            <div className="bg-[#111113] border border-zinc-800 hover:border-zinc-600 rounded-xl p-6 transition-all duration-300 hover:-translate-y-1 shadow-xl flex flex-col justify-between space-y-5">
              {/* Animated Mini Video-Timeline Scrubber */}
              <div className="rounded-lg bg-[#09090B] border border-zinc-800/80 p-3.5 space-y-3">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="font-code text-zinc-200 flex items-center gap-1.5">
                    <Scissors className="w-3 h-3 text-indigo-400" strokeWidth={1.75} />
                    <span>14:22 — 15:08</span>
                  </span>
                  <span className="px-2 py-0.5 rounded bg-emerald-500/10 border border-emerald-500/30 font-mono-num font-semibold text-emerald-400">
                    94/100 Hook Score
                  </span>
                </div>

                {/* Retention Waveform + Moving Playhead */}
                <div className="relative h-12 rounded bg-[#141417] border border-zinc-800/70 px-2 py-1.5 flex items-end gap-1 overflow-hidden">
                  {RETENTION_BARS.map((height, idx) => {
                    const isPeak = idx >= 5 && idx <= 9;
                    return (
                      <div
                        key={idx}
                        className={`flex-1 rounded-t-sm transition-colors ${
                          isPeak ? 'bg-emerald-400/80' : 'bg-zinc-700/70'
                        }`}
                        style={{ height: `${height}%` }}
                      />
                    );
                  })}
                  <div className="absolute inset-y-0 left-0 right-0 pointer-events-none">
                    <div className="h-full w-full animate-playhead-sweep">
                      <div className="w-0.5 h-full bg-white shadow-[0_0_8px_rgba(255,255,255,0.9)]" />
                    </div>
                  </div>
                </div>
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-mono-num font-medium text-indigo-400">02</span>
                  <span className="text-[11px] font-mono-num text-zinc-500">Retention Scan</span>
                </div>
                <h3 className="text-base font-semibold text-zinc-100">
                  Pinpoint Viral Cuts &amp; Hooks
                </h3>
                <p className="text-xs sm:text-sm text-zinc-400 leading-relaxed">
                  Scan long YouTube podcasts and VODs for 4–5 high-retention timestamps, paired with CapCut beat-sync blueprints.
                </p>
              </div>
            </div>

            {/* Card 03: Track Payouts & Budget Burn */}
            <div className="bg-[#111113] border border-zinc-800 hover:border-zinc-600 rounded-xl p-6 transition-all duration-300 hover:-translate-y-1 shadow-xl flex flex-col justify-between space-y-5">
              {/* Animated Live Budget Burn + Climbing Sparkline */}
              <div className="rounded-lg bg-[#09090B] border border-zinc-800/80 p-3.5 space-y-2.5">
                <div className="flex items-center justify-between text-[11px] font-mono-num">
                  <span className="text-emerald-400 font-semibold">+$420.00 Verified</span>
                  <span className="text-amber-400 inline-flex items-center gap-1 animate-burn-pulse">
                    <Flame className="w-3 h-3" strokeWidth={1.75} />
                    <span>-$380/hr Burn</span>
                  </span>
                </div>

                {/* Climbing Emerald Sparkline */}
                <svg
                  viewBox="0 0 220 44"
                  className="w-full h-10 overflow-visible"
                  aria-hidden="true"
                >
                  <defs>
                    <linearGradient id="clipfySparkFill" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="rgba(16, 185, 129, 0.25)" />
                      <stop offset="100%" stopColor="rgba(16, 185, 129, 0)" />
                    </linearGradient>
                  </defs>
                  <path
                    d="M0 38 L32 34 L62 35 L92 25 L125 27 L158 14 L188 16 L220 4 L220 44 L0 44 Z"
                    fill="url(#clipfySparkFill)"
                  />
                  <path
                    d="M0 38 L32 34 L62 35 L92 25 L125 27 L158 14 L188 16 L220 4"
                    fill="none"
                    stroke="#34D399"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    className="animate-spark-draw"
                  />
                </svg>

                {/* Live Budget Burn Progress Track */}
                <div className="space-y-1">
                  <div className="h-1.5 w-full rounded-full bg-zinc-800 overflow-hidden">
                    <div className="h-full w-[68%] rounded-full bg-gradient-to-r from-emerald-400 to-amber-400 animate-burn-pulse" />
                  </div>
                </div>
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-mono-num font-medium text-indigo-400">03</span>
                  <span className="text-[11px] font-mono-num text-zinc-500">Burn Predictor</span>
                </div>
                <h3 className="text-base font-semibold text-zinc-100">
                  Track Payouts &amp; Budget Burn
                </h3>
                <p className="text-xs sm:text-sm text-zinc-400 leading-relaxed">
                  Monitor live earnings across published clips and get watchlist alerts when campaign pools burn fast or drop below 25%.
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* 4. Two-Column Comparison Block: Manual Grind vs. Clipfy Pro */}
        <section id="compare" className="mt-20 space-y-8">
          <div className="max-w-2xl space-y-1.5">
            <h2 className="text-2xl sm:text-3xl font-semibold tracking-tight text-zinc-100">
              Stop guessing rules. Start scaling verified payouts.
            </h2>
            <p className="text-sm text-zinc-400 leading-relaxed">
              Replace hours of manual podcast scrubbing and rejected submissions with an end-to-end clipping workflow built for speed and compliance.
            </p>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 items-stretch">
            {/* Left Column: Without Clipfy */}
            <div className="rounded-xl bg-zinc-900/50 border border-zinc-800 p-6 sm:p-7 flex flex-col justify-between space-y-6">
              <div className="space-y-5">
                <div className="flex items-center justify-between gap-3 pb-4 border-b border-zinc-800/80">
                  <div>
                    <span className="text-[11px] font-mono-num uppercase tracking-wider text-zinc-500">
                      Without Clipfy
                    </span>
                    <h3 className="text-lg font-semibold text-zinc-200 mt-0.5">
                      Manual Clipping — Slow &amp; Risky
                    </h3>
                  </div>
                  <span className="px-2.5 py-1 rounded-md bg-rose-500/10 border border-rose-500/20 text-[11px] font-medium text-rose-400">
                    High Rejection Risk
                  </span>
                </div>

                <ul className="space-y-3.5 text-sm">
                  {MANUAL_FRUSTRATIONS.map((item) => (
                    <li key={item} className="flex items-start gap-3 text-zinc-400">
                      <span className="w-5 h-5 rounded-md bg-rose-500/10 border border-rose-500/20 flex items-center justify-center shrink-0 mt-0.5">
                        <X className="w-3.5 h-3.5 text-rose-400" strokeWidth={2} />
                      </span>
                      <span className="leading-relaxed">{item}</span>
                    </li>
                  ))}
                </ul>
              </div>

              <div className="pt-4 border-t border-zinc-800/70 text-xs text-zinc-500">
                Average manual workflow burns 2–3 hours per brief before a single Short goes live.
              </div>
            </div>

            {/* Right Column: With Clipfy Pro */}
            <div className="rounded-xl bg-[#111113] border border-emerald-500/40 p-6 sm:p-7 flex flex-col justify-between space-y-6 shadow-[inset_0_1px_0_0_rgba(16,185,129,0.16),0_20px_50px_rgba(0,0,0,0.45)]">
              <div className="space-y-5">
                <div className="flex items-center justify-between gap-3 pb-4 border-b border-zinc-800/80">
                  <div>
                    <span className="text-[11px] font-mono-num uppercase tracking-wider text-emerald-400">
                      With Clipfy Pro
                    </span>
                    <h3 className="text-lg font-semibold text-zinc-50 mt-0.5">
                      Clipfy Pro Studio — Built to Scale
                    </h3>
                  </div>
                  <span className="px-2.5 py-1 rounded-md bg-emerald-500/10 border border-emerald-500/30 text-[11px] font-medium text-emerald-400">
                    Compliance First
                  </span>
                </div>

                <ul className="space-y-3.5 text-sm">
                  {CLIPFY_SOLUTIONS.map((item) => (
                    <li key={item} className="flex items-start gap-3 text-zinc-100">
                      <span className="w-5 h-5 rounded-md bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center shrink-0 mt-0.5">
                        <Check className="w-3.5 h-3.5 text-emerald-400" strokeWidth={2} />
                      </span>
                      <span className="leading-relaxed">{item}</span>
                    </li>
                  ))}
                </ul>
              </div>

              <div className="pt-4 border-t border-zinc-800/80 flex flex-wrap items-center justify-between gap-3">
                <span className="text-xs text-zinc-400">
                  Go from campaign link to verified, ready-to-post Short in under 3 minutes.
                </span>
                <button
                  type="button"
                  onClick={() => openCheckout('monthly', 'pro')}
                  className="text-xs font-semibold text-emerald-400 hover:text-emerald-300 inline-flex items-center gap-1 cursor-pointer transition-colors"
                >
                  <span>Lock In $9/mo Founding Rate</span>
                  <ArrowRight className="w-3.5 h-3.5" strokeWidth={1.75} />
                </button>
              </div>
            </div>
          </div>
        </section>

        {/* 4B. Verified Clipper Reviews & Studio Trust ("Wall of Proof") */}
        <section
          ref={reviewsSectionRef}
          id="reviews"
          aria-label="Verified Clipper Reviews and Studio Trust"
          className="mt-20 space-y-6"
        >
          <div className="max-w-2xl space-y-2">
            <div className="text-xs uppercase tracking-wider text-emerald-400 font-medium">
              VERIFIED STUDIO PROOF
            </div>
            <h2 className="text-2xl sm:text-3xl font-semibold tracking-tight text-zinc-100 [text-wrap:balance]">
              Trusted by high-volume clippers and agency pods.
            </h2>
          </div>

          {/* 3-Column Trust Metrics Strip */}
          <div className="bg-[#111113] border border-zinc-800 rounded-2xl p-4 sm:p-5 grid grid-cols-1 sm:grid-cols-3 gap-4 shadow-[inset_0_1px_0_0_rgba(255,255,255,0.05)]">
            <div className="flex flex-col justify-between gap-1.5 sm:pr-4 sm:border-r sm:border-zinc-800/80">
              <div className="flex items-center justify-between gap-2">
                <div className="text-xl sm:text-2xl font-semibold font-mono-num text-zinc-100">
                  <AnimatedNumber
                    value={reviewsInView ? 4.9 : 0}
                    minimumFractionDigits={1}
                    maximumFractionDigits={1}
                  />{' '}
                  <span className="text-sm font-normal text-zinc-400">/ 5.0</span>
                </div>
                <div className="flex items-center gap-0.5" aria-label="4.9 out of 5 stars">
                  {[0, 1, 2, 3, 4].map((starIdx) => (
                    <Star
                      key={starIdx}
                      className="w-3.5 h-3.5 fill-emerald-400 text-emerald-400"
                      strokeWidth={1.75}
                    />
                  ))}
                </div>
              </div>
              <div className="text-xs text-zinc-400">
                Studio Rating &middot; Verified via Whop Reviews
              </div>
            </div>

            <div className="flex flex-col justify-between gap-1.5 sm:px-2 sm:border-r sm:border-zinc-800/80">
              <div className="text-xl sm:text-2xl font-semibold font-mono-num text-emerald-400">
                <AnimatedNumber
                  value={reviewsInView ? 99.4 : 0}
                  minimumFractionDigits={1}
                  maximumFractionDigits={1}
                  suffix="%"
                />
              </div>
              <div className="text-xs text-zinc-400">
                Pre-Submit Pass Rate &middot; Rejection Shield compliance accuracy
              </div>
            </div>

            <div className="flex flex-col justify-between gap-1.5 sm:pl-2">
              <div className="text-xl sm:text-2xl font-semibold font-mono-num text-zinc-100">
                <AnimatedNumber
                  value={reviewsInView ? 148400 : 0}
                  prefix="$"
                  suffix="+"
                />
              </div>
              <div className="text-xs text-zinc-400">
                Tracked Payouts &middot; Verified across TikTok, Shorts &amp; Reels
              </div>
            </div>
          </div>

          {/* 6-Card 3D Bento Wall of Proof */}
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 items-stretch">
            {reviews.map((review, idx) => {
              const isAgencyReview = review.planTier === 'agency';
              const relLabel =
                review.relativeTimeLabel ||
                `Verified ${formatRelativeAuditTime(review.verifiedAt, nowTick)}`;

              return (
                <TiltSpotlightCard
                  key={review.id}
                  tone={isAgencyReview ? 'indigo' : 'emerald'}
                  maxTiltDeg={3.5}
                  className={`rounded-xl bg-[#111113] border border-zinc-800 hover:border-zinc-700 p-5 shadow-[inset_0_1px_0_0_rgba(255,255,255,0.05)] ${
                    reviewsInView ? 'animate-row-stagger' : ''
                  }`}
                >
                  <article
                    style={{ animationDelay: `${Math.min(idx, 5) * 60}ms` }}
                    className="h-full flex flex-col justify-between space-y-4"
                  >
                    <div className="space-y-3">
                      {/* Card Header */}
                      <div className="flex items-start justify-between gap-2.5">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <div className="w-9 h-9 rounded-full bg-[#18181B] border border-zinc-700 text-xs font-semibold text-zinc-200 flex items-center justify-center shrink-0">
                            {review.monogram}
                          </div>
                          <div className="min-w-0 space-y-0.5">
                            <div className="flex items-center gap-1.5 min-w-0">
                              <span className="text-sm font-semibold text-zinc-100 truncate">
                                {review.displayName}
                              </span>
                              <span
                                className={`px-1.5 py-0.5 rounded text-[10px] font-mono-num font-semibold uppercase tracking-wide shrink-0 ${
                                  isAgencyReview
                                    ? 'bg-indigo-500/15 border border-indigo-500/35 text-indigo-300'
                                    : 'bg-emerald-500/10 border border-emerald-500/30 text-emerald-400'
                                }`}
                              >
                                {isAgencyReview ? 'AGENCY' : 'PRO'}
                              </span>
                            </div>
                            <div className="text-xs text-zinc-500 truncate">
                              {review.platformNiche}
                            </div>
                          </div>
                        </div>

                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-500/10 border border-emerald-500/20 text-[10px] font-medium text-emerald-400 whitespace-nowrap shrink-0">
                          <ShieldCheck className="w-3 h-3 shrink-0" strokeWidth={1.75} />
                          <span>Whop Verified</span>
                        </span>
                      </div>

                      {/* Star Rating Row */}
                      <div className="flex items-center gap-1" aria-label={`${review.rating} out of 5 stars`}>
                        {[1, 2, 3, 4, 5].map((starNum) => (
                          <Star
                            key={starNum}
                            className={`w-3.5 h-3.5 ${
                              starNum <= review.rating
                                ? 'fill-emerald-400 text-emerald-400'
                                : 'text-zinc-700'
                            }`}
                            strokeWidth={1.75}
                          />
                        ))}
                      </div>

                      {/* Feature-Specific Quote */}
                      <p className="text-sm text-zinc-300 leading-relaxed">
                        &ldquo;{review.quote}&rdquo;
                      </p>
                    </div>

                    {/* Verified Outcome Footer Pill */}
                    <div className="pt-3 border-t border-zinc-800/80 flex items-center justify-between gap-2 text-xs">
                      <span className="px-2.5 py-1 rounded-md bg-[#18181B] border border-zinc-800 font-mono-num text-[11px] font-medium text-emerald-400 truncate">
                        {review.resultTag || 'Verified Studio Member'}
                      </span>
                      <span className="text-[11px] font-mono-num text-zinc-500 whitespace-nowrap shrink-0">
                        {relLabel}
                      </span>
                    </div>
                  </article>
                </TiltSpotlightCard>
              );
            })}
          </div>

          {/* Submit Verified Review Action Row */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1">
            <p className="text-xs text-zinc-500">
              All reviews are verified against active Clipfy Pro or Agency Whop memberships.
            </p>
            <button
              type="button"
              onClick={handleOpenSubmitReview}
              className="bg-[#111113] border border-zinc-800 hover:border-zinc-600 text-zinc-200 hover:text-white rounded-lg px-4 py-2 text-xs font-medium inline-flex items-center justify-center gap-2 transition-colors cursor-pointer whitespace-nowrap shrink-0 self-start sm:self-auto"
            >
              <MessageSquarePlus className="w-3.5 h-3.5 text-emerald-400" strokeWidth={1.75} />
              <span>Submit Verified Review</span>
            </button>
          </div>

          {/* Inline Gating Prompt for Visitors / Free Users */}
          {reviewGateNoticeOpen && (!user?.id || !isPro) && (
            <div className="rounded-xl bg-[#111113] border border-zinc-800 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4 animate-studio-enter">
              <div className="flex items-start gap-3">
                <div className="w-8 h-8 rounded-lg bg-[#18181B] border border-zinc-800 flex items-center justify-center shrink-0 mt-0.5">
                  <Lock className="w-4 h-4 text-emerald-400" strokeWidth={1.75} />
                </div>
                <div className="space-y-0.5">
                  <div className="text-xs font-semibold text-zinc-100">
                    Verified Subscriber Reviews Only
                  </div>
                  <p className="text-xs text-zinc-400">
                    {!user?.id
                      ? 'Sign in with an active Clipfy Pro or Agency account to publish a verified review.'
                      : 'Your account is currently on the Starter Free plan. Upgrade to Clipfy Pro or Agency to post a verified review.'}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {!user?.id ? (
                  <>
                    <button
                      type="button"
                      onClick={() => onOpenAuth('login')}
                      className="px-3.5 py-2 rounded-lg bg-[#18181B] border border-zinc-700 hover:border-zinc-500 text-xs font-medium text-zinc-200 transition-colors cursor-pointer whitespace-nowrap"
                    >
                      Sign In
                    </button>
                    <button
                      type="button"
                      onClick={() => setPricingOpen(true)}
                      className="px-3.5 py-2 rounded-lg bg-zinc-100 hover:bg-white text-zinc-950 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
                    >
                      Upgrade to Pro
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    onClick={() => openCheckout('monthly', 'pro')}
                    className="px-3.5 py-2 rounded-lg bg-zinc-100 hover:bg-white text-zinc-950 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <span>Upgrade to Pro ($9/mo)</span>
                    <ArrowRight className="w-3.5 h-3.5" strokeWidth={1.75} />
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Confirmation Toast after Publishing a Verified Review */}
          {reviewSuccessNotice && (
            <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/30 px-4 py-3 flex items-center justify-between gap-3 text-xs text-emerald-300 animate-studio-enter">
              <div className="flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" strokeWidth={1.75} />
                <span>{reviewSuccessNotice}</span>
              </div>
              <button
                type="button"
                onClick={() => setReviewSuccessNotice(null)}
                aria-label="Dismiss notice"
                className="text-emerald-300/80 hover:text-emerald-200 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" strokeWidth={1.75} />
              </button>
            </div>
          )}
        </section>

        {/* 5. High-Converting Persuasive Pricing Section */}
        <section
          ref={pricingSectionRef}
          id="pricing"
          className="relative mt-20 py-4 space-y-6"
        >
          {/* Ambient 3D Perspective Studio Floor Backdrop */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -inset-x-6 sm:-inset-x-10 -top-10 -bottom-6 overflow-hidden"
          >
            <div className="absolute inset-0 bg-[radial-gradient(ellipse_62%_45%_at_50%_18%,rgba(16,185,129,0.13),transparent_72%)]" />
            <div className="pricing-perspective-grid absolute inset-x-[-10%] top-2 h-[540px] opacity-75" />
          </div>

          <div className="relative z-10 flex flex-col sm:flex-row sm:items-end justify-between gap-4">
            <div className="space-y-1.5 max-w-xl">
              <h2 className="text-2xl sm:text-3xl font-semibold tracking-tight text-zinc-100">
                Lock in founding studio pricing
              </h2>
              <p className="text-sm text-zinc-400">
                Start free or claim one of the remaining Founding Member spots before standard $19/mo pricing activates.
              </p>
            </div>

            {/* Animated Monthly / Yearly Segmented Toggle */}
            <div
              role="tablist"
              aria-label="Billing cycle"
              className="relative inline-flex items-center rounded-lg bg-[#111113] border border-zinc-800 p-1 self-start shadow-[inset_0_1px_0_0_rgba(255,255,255,0.05)]"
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
                aria-selected={checkoutCycle === 'monthly'}
                onClick={() => setCheckoutCycle('monthly')}
                className={`relative z-10 px-3.5 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  checkoutCycle === 'monthly'
                    ? 'text-zinc-100'
                    : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                Monthly
              </button>
              <button
                ref={yearlyBtnRef}
                type="button"
                role="tab"
                aria-selected={checkoutCycle === 'yearly'}
                onClick={() => setCheckoutCycle('yearly')}
                className={`relative z-10 px-3.5 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer inline-flex items-center gap-2 whitespace-nowrap shrink-0 ${
                  checkoutCycle === 'yearly'
                    ? 'text-zinc-100'
                    : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                <span>Yearly</span>
                <span className="text-[11px] font-medium text-emerald-400 drop-shadow-[0_0_8px_rgba(52,211,153,0.45)]">
                  Save 33%
                </span>
              </button>
            </div>
          </div>

          {/* Animated Founding Member Batch Progress Bar */}
          <div className="relative z-10 rounded-xl bg-[#111113]/95 border border-emerald-500/30 p-4 sm:px-6 flex flex-col md:flex-row md:items-center justify-between gap-4 shadow-[inset_0_1px_0_0_rgba(16,185,129,0.12)]">
            <div className="space-y-1">
              <div className="flex items-center gap-2.5 text-xs sm:text-sm font-semibold text-zinc-100 font-mono-num">
                <span className="relative flex h-2 w-2 shrink-0" aria-hidden="true">
                  <span className="absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75 animate-ping" />
                  <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-400" />
                </span>
                <span>
                  Founding Member Batch:{' '}
                  <AnimatedNumber value={pricingInView ? foundingSpotsClaimed : 0} /> / {foundingSpotsTotal} Spots Claimed
                </span>
              </div>
              <p className="text-xs text-zinc-400">
                Lock in $9/mo for life before standard $19/mo pricing activates.
              </p>
            </div>
            <div className="w-full md:w-72 space-y-1.5 shrink-0">
              <div className="flex items-center justify-between text-[11px] font-mono-num">
                <span className="text-zinc-400">Batch Allocation</span>
                <span className="text-emerald-400 font-semibold">
                  <AnimatedNumber value={pricingInView ? foundingClaimedPct : 0} suffix="% Claimed" /> ({foundingSpotsTotal - foundingSpotsClaimed} Left)
                </span>
              </div>
              <div className="h-2 w-full rounded-full bg-zinc-800 overflow-hidden">
                <div
                  ref={batchFillRef}
                  className="pricing-batch-fill h-full w-full rounded-full bg-gradient-to-r from-emerald-500 to-emerald-400 shadow-[0_0_12px_rgba(16,185,129,0.45)]"
                />
              </div>
            </div>
          </div>

          {/* Interactive Clipper ROI & Break-Even Simulator Strip */}
          <div
            aria-label="Clipper ROI and Break-Even Simulator"
            className="relative z-10 rounded-2xl bg-[#111113]/90 border border-zinc-800 p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-5 shadow-[inset_0_1px_0_0_rgba(255,255,255,0.05)]"
          >
            <div className="flex-1 min-w-0 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-zinc-200">
                  Clipper ROI &amp; Break-Even Simulator
                </span>
                <div className="text-xs font-mono-num text-zinc-400">
                  <AnimatedNumber
                    value={roiMonthlyViews}
                    suffix=" views/mo"
                    className="text-zinc-100 font-semibold"
                  />
                  <span className="text-zinc-600 mx-1.5">&middot;</span>
                  <span>$2.00 avg CPM</span>
                </div>
              </div>

              <input
                ref={roiSliderRef}
                type="range"
                min={10000}
                max={500000}
                step={5000}
                value={roiMonthlyViews}
                onChange={(e) => setRoiMonthlyViews(Number(e.target.value))}
                aria-label="Monthly clip views"
                className="w-full clipfy-slider-emerald"
              />

              <div className="flex items-center justify-between text-[11px] font-mono-num text-zinc-500">
                <span>10,000 views</span>
                <span>250,000 views</span>
                <span>500,000 views</span>
              </div>
            </div>

            <div className="lg:w-[410px] shrink-0 rounded-xl bg-[#09090B]/95 border border-zinc-800/90 px-4 py-3.5 space-y-2.5">
              <div className="flex items-center justify-between gap-4">
                <div className="space-y-0.5">
                  <div className="text-[11px] text-zinc-400">Est. Monthly Clip Payout</div>
                  <div className="tabular-nums text-lg font-semibold text-emerald-400">
                    <AnimatedNumber
                      value={roiEstimatedPayout}
                      prefix="$"
                      minimumFractionDigits={2}
                      maximumFractionDigits={2}
                    />
                  </div>
                </div>
                <div className="text-right space-y-0.5">
                  <div className="text-[11px] text-zinc-400">Pro Software Cost</div>
                  <div className="tabular-nums text-sm font-semibold text-zinc-200">
                    <AnimatedNumber
                      value={proSoftwareCost}
                      prefix="$"
                      suffix="/mo"
                      minimumFractionDigits={2}
                      maximumFractionDigits={2}
                    />
                  </div>
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="h-1.5 w-full rounded-full bg-zinc-800 overflow-hidden">
                  <div
                    ref={roiFillRef}
                    className="pricing-roi-fill h-full w-full rounded-full bg-gradient-to-r from-emerald-500 to-teal-400"
                  />
                </div>
                <div className="text-[11px] font-mono-num text-zinc-400">
                  <AnimatedNumber
                    value={roiKeptPct}
                    minimumFractionDigits={1}
                    maximumFractionDigits={1}
                    suffix="% kept by you"
                    className="text-emerald-400 font-medium"
                  />
                  <span className="text-zinc-600 mx-1.5">&middot;</span>
                  <span>
                    Break-even at{' '}
                    <AnimatedNumber value={roiBreakEvenViews} suffix=" views" className="text-zinc-200" />
                  </span>
                </div>
              </div>
            </div>
          </div>

          {/* 3-Tier 3D Tilt Pricing Cards */}
          <div className="relative z-10 grid grid-cols-1 md:grid-cols-3 gap-4 items-stretch pt-2">
            {/* Starter */}
            <TiltSpotlightCard
              tone="neutral"
              maxTiltDeg={4}
              className={`group/card rounded-xl bg-[#111113] border border-white/[0.08] shadow-[inset_0_1px_0_0_rgba(255,255,255,0.06)] p-6 ${
                pricingInView ? 'animate-row-stagger [animation-delay:0ms]' : 'opacity-0 translate-y-2'
              }`}
            >
              <div className="h-full flex flex-col justify-between space-y-6">
                <div className="space-y-4">
                  <div className="space-y-1">
                    <div className="text-xs font-medium text-zinc-400">Starter</div>
                    <div className="text-3xl font-semibold font-mono-num text-zinc-100">
                      <AnimatedNumber value={0} prefix="$" />{' '}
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
                  onClick={() => (user?.id ? onEnterWorkspace() : onOpenAuth('register'))}
                  className="w-full h-10 px-4 rounded-lg bg-[#18181B] border border-zinc-800 hover:border-zinc-700 text-xs font-medium text-zinc-200 transition-colors cursor-pointer"
                >
                  {user?.id ? 'Open Free Workspace' : 'Start Free'}
                </button>
              </div>
            </TiltSpotlightCard>

            {/* Elevated Flagship Clipfy Pro Card with Perimeter Light Beam */}
            <TiltSpotlightCard
              tone="emerald"
              maxTiltDeg={4.5}
              className={`group/card relative rounded-xl bg-gradient-to-b from-zinc-800/60 via-[#131317] to-[#111113] border border-emerald-500/35 shadow-[inset_0_1px_0_0_rgba(255,255,255,0.14),0_28px_80px_rgba(16,185,129,0.14)] p-6 md:-translate-y-2 overflow-hidden ${
                pricingInView ? 'animate-row-stagger [animation-delay:90ms]' : 'opacity-0 translate-y-2'
              }`}
            >
              {/* Animated 1px Rotating Conic-Gradient Perimeter Beam */}
              <div aria-hidden="true" className="pricing-pro-beam" />
              {/* Soft Top Emerald Radial Glow */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-emerald-400 to-transparent animate-pro-glow"
              />
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-6 -top-12 h-24 rounded-full bg-emerald-500/20 blur-2xl animate-pro-glow"
              />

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
                        <AnimatedNumber value={checkoutCycle === 'yearly' ? 6 : 9} prefix="$" />
                      </span>
                      <span className="text-xs text-zinc-500 line-through font-mono-num">
                        ${checkoutCycle === 'yearly' ? '12' : '19'}/mo
                      </span>
                      <span className="text-xs text-zinc-400">
                        / month {checkoutCycle === 'yearly' ? '(billed $72/yr)' : ''}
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
                  onClick={() => openCheckout(checkoutCycle, 'pro')}
                  className="studio-cta-sheen relative w-full py-3 px-4 rounded-lg bg-white text-zinc-950 hover:bg-zinc-100 text-xs sm:text-sm font-semibold shadow-lg transition-colors cursor-pointer inline-flex items-center justify-center gap-2"
                >
                  <span>
                    {checkoutCycle === 'yearly'
                      ? 'Lock In $6/mo Founding Rate'
                      : 'Lock In $9/mo Founding Rate'}
                  </span>
                  <ArrowRight className="w-4 h-4" strokeWidth={2} />
                </button>
              </div>
            </TiltSpotlightCard>

            {/* Agency */}
            <TiltSpotlightCard
              tone="indigo"
              maxTiltDeg={4}
              className={`group/card rounded-xl bg-[#111113] border border-white/[0.08] shadow-[inset_0_1px_0_0_rgba(255,255,255,0.06)] p-6 ${
                pricingInView ? 'animate-row-stagger [animation-delay:180ms]' : 'opacity-0 translate-y-2'
              }`}
            >
              <div className="h-full flex flex-col justify-between space-y-6">
                <div className="space-y-4">
                  <div className="space-y-1">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-medium text-zinc-300">Clipfy Agency</span>
                      <span className="text-[11px] font-medium text-zinc-400 inline-flex items-center gap-1">
                        <Users className="w-3 h-3" strokeWidth={1.75} />
                        <span>5 Seats</span>
                      </span>
                    </div>
                    <div className="flex items-baseline gap-2">
                      <span className="text-3xl font-semibold font-mono-num text-zinc-100">
                        <AnimatedNumber value={checkoutCycle === 'yearly' ? 19 : 29} prefix="$" />
                      </span>
                      <span className="text-xs text-zinc-500 line-through font-mono-num">
                        ${checkoutCycle === 'yearly' ? '39' : '59'}/mo
                      </span>
                      <span className="text-xs text-zinc-400">
                        / month {checkoutCycle === 'yearly' ? '(billed $228/yr)' : ''}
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
                  onClick={() => openCheckout('monthly', 'agency')}
                  className="w-full h-10 px-4 rounded-lg bg-[#18181B] border border-zinc-700 hover:border-zinc-500 hover:bg-zinc-800 text-zinc-100 text-xs font-medium transition-colors cursor-pointer"
                >
                  Get Agency (5 Seats)
                </button>
              </div>
            </TiltSpotlightCard>
          </div>

          {/* 3-Item Risk-Reversal Trust Strip */}
          <div className="relative z-10 rounded-xl bg-[#111113] border border-zinc-800/90 px-5 py-3.5 flex flex-wrap items-center justify-center sm:justify-between gap-4 text-xs text-zinc-300">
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
            <div className="hidden lg:inline-flex items-center gap-2 text-zinc-500">
              <Lock className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} />
              <span>Instant workspace unlock</span>
            </div>
          </div>
        </section>

        {/* FAQ Accordion Section */}
        <section aria-label="Frequently Asked Questions" className="mt-20 max-w-3xl mx-auto space-y-6">
          <div className="text-center space-y-2">
            <h2 className="text-2xl sm:text-3xl font-semibold tracking-tight text-zinc-100">
              Frequently Asked Questions
            </h2>
            <p className="text-sm text-zinc-400">
              Everything you need to know about Clipfy briefs, YouTube auto-sync, Winner X-Ray, and Whop billing.
            </p>
          </div>

          <div className="space-y-3">
            {[
              {
                q: 'How does Clipfy extract locked Content Rewards briefs and linked Google Docs?',
                a: 'Clipfy connects securely to Content Rewards campaign URLs, parsing rules, CPM rates, budgets, and embedded Google Doc URLs via our automated extraction engine and optional secure cookie bridge.',
              },
              {
                q: 'What is the mobile workflow and how do CapCut .SRT and hook exports work?',
                a: 'You can paste campaign links instantly on mobile or desktop, copy ready-to-paste viral hooks, generate CapCut SRT timecodes, and export compliant caption variations straight from your workspace.',
              },
              {
                q: 'How do Winner X-Ray and YouTube Channel Auto-Sync work?',
                a: 'Winner X-Ray reverse-engineers top-performing competitor clips to uncover viral hooks and retention pacing, while YouTube Channel Auto-Sync links your verified channel to track views, earnings, and engagement automatically.',
              },
              {
                q: 'How does Whop billing work and what is the lifetime $9/mo Founding Member price lock?',
                a: 'All checkouts are securely processed via Whop. Founding Member spots lock in your $9/mo Pro rate for life before standard $19/mo pricing activates, with 1-click cancellation anytime.',
              },
              {
                q: 'How does the 5-seat Clipfy Agency pool work?',
                a: 'The Agency plan grants 5 Pro seats (1 workspace owner plus 4 team clippers) with unified billing, shared campaign watchlists, and team invitation controls.',
              },
            ].map((faq, idx) => (
              <details
                key={idx}
                className="group rounded-xl bg-[#111113] border border-zinc-800/90 p-5 open:border-emerald-500/40 transition-colors"
              >
                <summary className="flex items-center justify-between gap-4 text-sm font-medium text-zinc-200 cursor-pointer list-none select-none">
                  <span>{faq.q}</span>
                  <span className="text-zinc-500 group-open:text-emerald-400 font-mono text-base transition-transform group-open:rotate-45">
                    +
                  </span>
                </summary>
                <p className="mt-3 text-xs sm:text-sm text-zinc-400 leading-relaxed border-t border-zinc-800/60 pt-3">
                  {faq.a}
                </p>
              </details>
            ))}
          </div>
        </section>
      </main>

      {/* Quiet Studio Footer */}
      <footer className="relative border-t border-zinc-800/80 bg-[#09090B]">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-8 space-y-4 text-xs text-zinc-500">
          <div className="flex flex-col sm:flex-row items-center justify-between gap-4">
            <div className="flex flex-wrap items-center justify-center sm:justify-start gap-3">
              <ClipfyLogo size="sm" showStoryPopover={false} />
              <span>&copy; 2026 Clipfy. All rights reserved.</span>
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[#111113] border border-zinc-800 text-[11px] text-zinc-300">
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-400 shrink-0" strokeWidth={1.75} />
                <span>Whop Verified Billing &middot; Built for Content Rewards Creators</span>
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-6">
              <button
                type="button"
                onClick={() => setLegalType('terms')}
                className="hover:text-zinc-200 transition-colors cursor-pointer"
              >
                Terms
              </button>
              <button
                type="button"
                onClick={() => setLegalType('privacy')}
                className="hover:text-zinc-200 transition-colors cursor-pointer"
              >
                Privacy
              </button>
              <button
                type="button"
                onClick={() => setLegalType('refund')}
                className="hover:text-zinc-200 transition-colors cursor-pointer"
              >
                Refunds
              </button>
              <button
                type="button"
                onClick={() => setPricingOpen(true)}
                className="text-zinc-300 hover:text-zinc-100 font-medium transition-colors cursor-pointer"
              >
                Pricing
              </button>
            </div>
          </div>

          <div className="pt-3 border-t border-zinc-800/60 text-center sm:text-left text-[11px] text-zinc-600">
            Independent creator software &mdash; not affiliated with or endorsed by Content Rewards or Whop.
          </div>
        </div>
      </footer>

      {/* Modals */}
      <PricingModal
        open={pricingOpen}
        onClose={() => setPricingOpen(false)}
        onSelectPlan={(cycle, plan = 'pro') => {
          setPricingOpen(false);
          if (!user?.id) {
            onOpenAuth('register');
            return;
          }
          setCheckoutCycle(cycle);
          setCheckoutPlan(plan);
          setCheckoutOpen(true);
        }}
      />

      <CheckoutModal
        open={checkoutOpen}
        onClose={() => setCheckoutOpen(false)}
        onUserProUpgraded={(u) => {
          onUserProUpgraded(u);
          setCheckoutOpen(false);
        }}
        initialBillingCycle={checkoutCycle}
        initialPlan={checkoutPlan}
        user={user}
      />

      {user && (
        <ReferralModal
          user={user}
          isOpen={referralOpen}
          onClose={() => setReferralOpen(false)}
        />
      )}

      <LeaderboardModal
        user={user}
        isOpen={leaderboardOpen}
        onClose={() => setLeaderboardOpen(false)}
        onUserUpdated={onUserProUpgraded}
      />

      <LegalModal
        type={legalType}
        isOpen={Boolean(legalType)}
        onClose={() => setLegalType(null)}
      />

      {/* Submit Verified Review Modal (Pro / Agency Subscribers) */}
      {reviewModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="submit-review-modal-title"
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget && !reviewSubmitting) {
              setReviewModalOpen(false);
            }
          }}
        >
          <div className="w-full max-w-lg rounded-2xl bg-[#111113] border border-zinc-800 shadow-[0_30px_90px_rgba(0,0,0,0.75)] overflow-hidden animate-studio-modal">
            <div className="px-5 py-4 border-b border-zinc-800 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-lg bg-emerald-500/10 border border-emerald-500/25 flex items-center justify-center">
                  <ShieldCheck className="w-4 h-4 text-emerald-400" strokeWidth={1.75} />
                </div>
                <div>
                  <h3 id="submit-review-modal-title" className="text-sm font-semibold text-zinc-100">
                    Submit Verified Studio Review
                  </h3>
                  <p className="text-[11px] text-zinc-400">
                    Whop Verified &middot; {isAgencyOwner ? 'Agency (5 Seats)' : 'Clipfy Pro'} Member
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={reviewSubmitting}
                onClick={() => setReviewModalOpen(false)}
                aria-label="Close review modal"
                className="w-8 h-8 rounded-lg bg-[#18181B] border border-zinc-800 hover:border-zinc-600 text-zinc-400 hover:text-zinc-100 flex items-center justify-center transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" strokeWidth={1.75} />
              </button>
            </div>

            <form onSubmit={handleSubmitVerifiedReview} className="p-5 space-y-4">
              {/* 1-5 Star Rating */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <label className="font-medium text-zinc-200">Studio Rating</label>
                  <span className="font-mono-num text-emerald-400 font-medium">
                    {reviewRating}.0 / 5.0
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  {[1, 2, 3, 4, 5].map((num) => (
                    <button
                      key={num}
                      type="button"
                      onClick={() => setReviewRating(num)}
                      aria-label={`Rate ${num} star${num === 1 ? '' : 's'}`}
                      className={`w-10 h-10 rounded-lg border flex items-center justify-center transition-colors cursor-pointer ${
                        num <= reviewRating
                          ? 'bg-emerald-500/10 border-emerald-500/40 text-emerald-400'
                          : 'bg-[#18181B] border-zinc-800 text-zinc-600 hover:border-zinc-700'
                      }`}
                    >
                      <Star
                        className={`w-4 h-4 ${num <= reviewRating ? 'fill-emerald-400' : ''}`}
                        strokeWidth={1.75}
                      />
                    </button>
                  ))}
                </div>
              </div>

              {/* Primary Platform / Niche */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label htmlFor="review-platform" className="block text-xs font-medium text-zinc-200">
                    Primary Platform
                  </label>
                  <select
                    id="review-platform"
                    value={reviewPlatform}
                    onChange={(e) => setReviewPlatform(e.target.value)}
                    className="w-full h-10 px-3 rounded-lg bg-[#09090B] border border-zinc-800 focus:border-zinc-600 text-xs text-zinc-100 focus:outline-none"
                  >
                    <option value="YouTube Shorts">YouTube Shorts</option>
                    <option value="TikTok">TikTok</option>
                    <option value="Instagram Reels">Instagram Reels</option>
                    <option value="Multi-Platform">Multi-Platform</option>
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="review-niche" className="block text-xs font-medium text-zinc-200">
                    Primary Niche
                  </label>
                  <input
                    id="review-niche"
                    type="text"
                    required
                    maxLength={40}
                    value={reviewNiche}
                    onChange={(e) => setReviewNiche(e.target.value)}
                    placeholder="e.g., Podcast Clipping"
                    className="w-full h-10 px-3 rounded-lg bg-[#09090B] border border-zinc-800 focus:border-zinc-600 text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none"
                  />
                </div>
              </div>

              {/* Short Review Text (max 240 chars) */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <label htmlFor="review-quote" className="font-medium text-zinc-200">
                    Your Review
                  </label>
                  <span
                    className={`font-mono-num text-[11px] ${
                      reviewQuote.length >= 230 ? 'text-amber-400' : 'text-zinc-500'
                    }`}
                  >
                    {reviewQuote.length.toLocaleString('en-US')} / 240
                  </span>
                </div>
                <textarea
                  id="review-quote"
                  required
                  rows={3}
                  maxLength={240}
                  value={reviewQuote}
                  onChange={(e) => setReviewQuote(e.target.value)}
                  placeholder="Share how Clipfy helps with Google Doc rules, YouTube Timestamps, Rejection Shield, or agency workflows..."
                  className="w-full px-3 py-2.5 rounded-lg bg-[#09090B] border border-zinc-800 focus:border-zinc-600 text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none resize-none leading-relaxed"
                />
              </div>

              {/* Optional Verified Result Tag */}
              <div className="space-y-1.5">
                <label htmlFor="review-result-tag" className="block text-xs font-medium text-zinc-200">
                  Verified Result Tag <span className="text-zinc-500 font-normal">(Optional)</span>
                </label>
                <input
                  id="review-result-tag"
                  type="text"
                  maxLength={48}
                  value={reviewResultTag}
                  onChange={(e) => setReviewResultTag(e.target.value)}
                  placeholder="e.g., +$420.00 Verified Payout or 41 Clips · 0 Rejections"
                  className="w-full h-10 px-3 rounded-lg bg-[#09090B] border border-zinc-800 focus:border-zinc-600 text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none"
                />
              </div>

              {/* Privacy Display Toggle */}
              <div className="rounded-xl bg-[#09090B] border border-zinc-800 p-3 space-y-2.5">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="font-medium text-zinc-200">Display Privacy</span>
                  <span className="font-mono-num text-[11px] text-zinc-400">
                    Shown as:{' '}
                    <span className="text-zinc-100 font-medium">
                      {reviewPrivacyMode === 'masked' ? maskedPreviewName : publicPreviewName}
                    </span>
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setReviewPrivacyMode('public')}
                    className={`h-9 px-3 rounded-lg border text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                      reviewPrivacyMode === 'public'
                        ? 'bg-[#18181B] border-emerald-500/45 text-zinc-100'
                        : 'bg-[#111113] border-zinc-800 text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    <UserCheck className="w-3.5 h-3.5 text-emerald-400" strokeWidth={1.75} />
                    <span>Public Handle</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setReviewPrivacyMode('masked')}
                    className={`h-9 px-3 rounded-lg border text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                      reviewPrivacyMode === 'masked'
                        ? 'bg-[#18181B] border-emerald-500/45 text-zinc-100'
                        : 'bg-[#111113] border-zinc-800 text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    <EyeOff className="w-3.5 h-3.5 text-zinc-400" strokeWidth={1.75} />
                    <span>Masked ({maskedPreviewName})</span>
                  </button>
                </div>
              </div>

              {reviewError && (
                <p role="alert" className="text-xs font-medium text-rose-400">
                  {reviewError}
                </p>
              )}

              <div className="pt-2 flex items-center justify-end gap-2.5 border-t border-zinc-800/80">
                <button
                  type="button"
                  disabled={reviewSubmitting}
                  onClick={() => setReviewModalOpen(false)}
                  className="h-9 px-4 rounded-lg bg-[#18181B] border border-zinc-800 hover:border-zinc-600 text-xs font-medium text-zinc-300 transition-colors cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={reviewSubmitting}
                  className="h-9 px-4 rounded-lg bg-zinc-100 hover:bg-white disabled:opacity-60 text-zinc-950 text-xs font-semibold inline-flex items-center gap-2 transition-colors cursor-pointer"
                >
                  {reviewSubmitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>{reviewSubmitting ? 'Publishing...' : 'Publish Verified Review'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

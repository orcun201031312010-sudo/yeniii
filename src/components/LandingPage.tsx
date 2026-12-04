import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  ArrowUpRight,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Film,
  Hash,
  Link2,
  Minus,
  Radio,
  Scissors,
  Search,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  TrendingUp,
  Users,
  Wand2,
} from 'lucide-react';
import type { PublicAuditFeedItem, PublicUser } from '../../shared/types';
import { api } from '../lib/api';
import { ClipfyLogo } from './ui/ClipfyLogo';
import { PricingModal } from './PricingModal';
import { CheckoutModal } from './CheckoutModal';
import { ReferralModal } from './ReferralModal';
import { LeaderboardModal } from './LeaderboardModal';
import { LegalModal } from './LegalModal';
import { PWAInstallBanner } from './PWAInstallBanner';

interface LandingPageProps {
  user: PublicUser | null;
  initialHeroUrl?: string;
  onOpenAuth: (mode: 'login' | 'register', pendingUrl?: string) => void;
  onAnalyzeFromHero: (url: string) => void;
  onEnterWorkspace: () => void;
  onSignOut: () => void;
  onUserProUpgraded: (user: PublicUser) => void;
}

const SAMPLE_CAMPAIGN_URL =
  'https://contentrewards.com/c/campaigns/tom-segura-preposterous';

type ShowcaseTab = 'rules' | 'hooks' | 'shield';

const PREVIEW_TOP_CLIPS = [
  { rank: '#1', platform: 'TikTok', handle: '@studio_cuts', views: '1,420,500', velocity: '142.1K/day', estPayout: '$2,841.00' },
  { rank: '#2', platform: 'YouTube Shorts', handle: '@daily_pods', views: '890,200', velocity: '98.9K/day', estPayout: '$1,780.40' },
  { rank: '#3', platform: 'Instagram Reels', handle: '@clip_house', views: '614,800', velocity: '76.8K/day', estPayout: '$1,229.60' },
  { rank: '#4', platform: 'TikTok', handle: '@midnight_edits', views: '482,100', velocity: '61.3K/day', estPayout: '$964.20' },
  { rank: '#5', platform: 'YouTube Shorts', handle: '@frame_vault', views: '319,400', velocity: '45.6K/day', estPayout: '$638.80' },
];

const PREVIEW_HOOKS = [
  {
    id: 'h1',
    angle: 'Pattern Interrupt',
    hook: 'He paused for two seconds before dropping the most expensive confession on the tour.',
    retention: '0:00 - 0:03',
  },
  {
    id: 'h2',
    angle: 'Contrarian Frame',
    hook: 'Everyone laughed at the opener, until they realized he actually paid the arena fine.',
    retention: '0:00 - 0:03',
  },
];

const PREVIEW_TIMESTAMPS = [
  { id: 't1', range: '14:22 — 15:08', title: 'Backstage Security Confrontation', score: '94 / 100' },
  { id: 't2', range: '28:10 — 28:54', title: 'Unscripted Crowd Heckler Turnaround', score: '91 / 100' },
  { id: 't3', range: '41:05 — 41:49', title: 'Private Jet Rider Punchline', score: '88 / 100' },
];

function buildCuratedAuditFallback(): PublicAuditFeedItem[] {
  const now = Date.now();
  return [
    {
      id: 'curated_segura',
      campaignSlug: 'tom-segura-preposterous',
      campaignTitle: 'Tom Segura — Preposterous Clips Bounty',
      campaignUrl: 'https://contentrewards.com/c/campaigns/tom-segura-preposterous',
      cpmRate: 2.0,
      rulesCount: 9,
      analyzedAt: new Date(now - 4 * 60 * 1000).toISOString(),
      isFeatured: true,
    },
    {
      id: 'curated_foltyn',
      campaignSlug: 'gta-6-x-foltyn',
      campaignTitle: 'GTA 6 x Foltyn Creator Clips',
      campaignUrl: 'https://contentrewards.com/c/campaigns/gta-6-x-foltyn',
      cpmRate: 2.5,
      rulesCount: 4,
      analyzedAt: new Date(now - 19 * 60 * 1000).toISOString(),
      isFeatured: false,
    },
    {
      id: 'curated_podcast',
      campaignSlug: 'creator-podcast-highlights',
      campaignTitle: 'Creator Economy Podcast Highlights',
      campaignUrl: 'https://contentrewards.com/c/campaigns/creator-podcast-highlights',
      cpmRate: 1.5,
      rulesCount: 6,
      analyzedAt: new Date(now - 42 * 60 * 1000).toISOString(),
      isFeatured: false,
    },
  ];
}

function formatRelativeAuditTime(iso: string): string {
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return 'Just now';
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return 'Just now';
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  return `${days}d ago`;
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
  const [heroError, setHeroError] = useState<string | null>(null);
  const [pricingOpen, setPricingOpen] = useState(false);
  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const [checkoutCycle, setCheckoutCycle] = useState<'monthly' | 'yearly'>('monthly');
  const [checkoutPlan, setCheckoutPlan] = useState<'pro' | 'agency'>('pro');

  const [referralOpen, setReferralOpen] = useState(false);
  const [leaderboardOpen, setLeaderboardOpen] = useState(false);
  const [legalType, setLegalType] = useState<'terms' | 'privacy' | 'refund' | null>(null);

  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [shieldFixed, setShieldFixed] = useState(false);

  // Interactive Clipper ROI Calculator state
  const [monthlyViews, setMonthlyViews] = useState<number>(150000);
  const [averageCpm, setAverageCpm] = useState<number>(1.5);

  // Live Public Audit Feed state
  const [liveAuditFeed, setLiveAuditFeed] = useState<PublicAuditFeedItem[]>([]);
  const [highlightAnalyze, setHighlightAnalyze] = useState(false);
  const heroInputRef = useRef<HTMLInputElement>(null);
  const highlightTimerRef = useRef<number | null>(null);

  // Auto-rotating live audit showcase state
  const [showcaseIndex, setShowcaseIndex] = useState(0);
  const [showcasePaused, setShowcasePaused] = useState(false);
  const showcaseItems = useMemo(() => {
    if (liveAuditFeed.length >= 2) return liveAuditFeed.slice(0, 5);
    return buildCuratedAuditFallback();
  }, [liveAuditFeed]);

  useEffect(() => {
    if (showcasePaused || showcaseItems.length <= 1) return;
    const interval = window.setInterval(() => {
      setShowcaseIndex((prev) => (prev + 1) % showcaseItems.length);
    }, 6500);
    return () => window.clearInterval(interval);
  }, [showcasePaused, showcaseItems.length]);

  const currentShowcase = showcaseItems[showcaseIndex % showcaseItems.length] || showcaseItems[0];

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

  useEffect(() => {
    let active = true;
    const loadFeed = () => {
      api
        .getPublicAuditFeed()
        .then((res) => {
          if (active && Array.isArray(res?.feed)) {
            setLiveAuditFeed(res.feed);
          }
        })
        .catch(() => {
          // Fallback to curated examples silently when offline or unavailable
        });
    };
    loadFeed();
    const interval = window.setInterval(loadFeed, 60000);
    return () => {
      active = false;
      window.clearInterval(interval);
      if (highlightTimerRef.current) {
        window.clearTimeout(highlightTimerRef.current);
      }
    };
  }, []);

  const displayAuditFeed = useMemo(() => {
    if (liveAuditFeed.length >= 3) {
      return liveAuditFeed;
    }
    const existingSlugs = new Set(liveAuditFeed.map((item) => item.campaignSlug));
    const curated = buildCuratedAuditFallback().filter(
      (item) => !existingSlugs.has(item.campaignSlug)
    );
    return [...liveAuditFeed, ...curated];
  }, [liveAuditFeed]);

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

  function triggerPreviewCopy(id: string, value: string) {
    try {
      navigator.clipboard?.writeText(value);
    } catch {
      // Ignore clipboard permission failure in preview
    }
    setCopiedId(id);
    window.setTimeout(() => {
      setCopiedId((prev) => (prev === id ? null : prev));
    }, 1600);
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

  function handleSampleClick() {
    setHeroUrl(SAMPLE_CAMPAIGN_URL);
    setHeroError(null);
    if (user?.id) {
      onAnalyzeFromHero(SAMPLE_CAMPAIGN_URL);
    } else {
      onOpenAuth('register', SAMPLE_CAMPAIGN_URL);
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

  // ROI Calculator computations
  const proCost = 9;
  const estimatedEarnings = (monthlyViews / 1000) * averageCpm;
  const netGain = Math.max(0, estimatedEarnings - proCost);
  const returnMultiplier = estimatedEarnings / proCost;

  const draftPreviewCaption = shieldFixed
    ? 'He paused right before the funniest line on tour @tomsegura #tomsegura #preposterous'
    : 'He paused right before the funniest line on tour #tomsegura #preposterous';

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
          <span>Founding Access — 50% off Pro ($9/mo)</span>
          <ArrowUpRight className="w-3.5 h-3.5 text-zinc-400" strokeWidth={1.75} />
        </button>
        <span className="hidden sm:inline text-zinc-500">
          Whop verified checkout &amp; 5-seat Agency plans active
        </span>
      </div>

      {/* Live Public Audit Stream Marquee Ticker */}
      <div className="relative bg-[#09090B] border-b border-zinc-800/80 overflow-hidden py-2 text-xs text-zinc-400 z-30">
        <div className="absolute left-0 top-0 bottom-0 w-16 bg-gradient-to-r from-[#09090B] to-transparent z-10 pointer-events-none" />
        <div className="absolute right-0 top-0 bottom-0 w-16 bg-gradient-to-l from-[#09090B] to-transparent z-10 pointer-events-none" />
        <div className="flex w-max animate-marquee hover:[animation-play-state:paused] whitespace-nowrap">
          {[...Array(2)].map((_, loopIdx) => (
            <div key={loopIdx} className="flex items-center gap-6 pr-6">
              {displayAuditFeed.slice(0, 8).map((item) => (
                <button
                  key={`${loopIdx}-${item.id}`}
                  type="button"
                  onClick={() => handleSelectAuditedCampaign(item)}
                  className="inline-flex items-center gap-2 text-xs hover:text-zinc-100 transition-colors cursor-pointer"
                >
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0" />
                  <span className="font-medium text-zinc-200 max-w-[200px] truncate">
                    {item.campaignTitle}
                  </span>
                  <span className="font-mono-num text-emerald-400">
                    ${item.cpmRate.toFixed(2)} / 1K
                  </span>
                  <span className="text-zinc-500 font-mono-num">
                    Analyzed {formatRelativeAuditTime(item.analyzedAt)}
                  </span>
                  <span className="text-zinc-700 pl-2">/</span>
                </button>
              ))}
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
            className="focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-indigo-400 rounded-lg shrink-0"
          >
            <ClipfyLogo size="sm" />
          </a>

          <nav className="hidden md:flex items-center gap-7 text-xs font-medium text-zinc-400">
            <a
              href="#preview"
              className="hover:text-zinc-100 transition-colors whitespace-nowrap shrink-0"
            >
              Preview
            </a>
            <a
              href="#roi"
              className="hover:text-zinc-100 transition-colors whitespace-nowrap shrink-0"
            >
              ROI Estimator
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
          <h1 className="text-4xl sm:text-5xl lg:text-[54px] font-semibold tracking-tight text-zinc-50 leading-[1.08] [text-wrap:balance]">
            Unlock campaign rules. Model the top 5 viral clips.
          </h1>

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

            <div className="mt-3 flex flex-wrap items-center justify-center gap-2 text-xs text-zinc-500">
              <span>Want to inspect a real brief?</span>
              <button
                type="button"
                onClick={handleSampleClick}
                className="font-medium text-zinc-300 hover:text-zinc-100 inline-flex items-center gap-1 cursor-pointer transition-colors"
              >
                <span>Load Sample Campaign</span>
                <ArrowRight className="w-3 h-3" strokeWidth={1.75} />
              </button>
            </div>
          </div>

          {/* Recently Audited Campaigns Interactive Strip */}
          <div className="pt-5 max-w-4xl mx-auto">
            <div className="flex items-center justify-center gap-2 text-[11px] font-medium text-zinc-400 mb-3">
              <Radio className="w-3.5 h-3.5 text-emerald-400" strokeWidth={1.75} />
              <span>Recently Audited Campaigns</span>
              <span className="text-zinc-600">&middot;</span>
              <span className="text-zinc-500">Select a brief to populate</span>
            </div>

            <div className="flex flex-wrap items-center justify-center gap-2">
              {displayAuditFeed.slice(0, 4).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleSelectAuditedCampaign(item)}
                  className="bg-[#111113] border border-zinc-800 hover:border-zinc-600 rounded-lg px-3 py-1.5 inline-flex items-center gap-2.5 text-xs transition-colors cursor-pointer group max-w-full"
                >
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0" />
                  <span className="font-medium text-zinc-200 group-hover:text-zinc-50 truncate max-w-[170px] sm:max-w-[210px]">
                    {item.campaignTitle}
                  </span>
                  <span className="font-mono-num text-[11px] font-medium text-emerald-400 shrink-0">
                    ${item.cpmRate.toFixed(2)} / 1K
                  </span>
                  <span className="text-[11px] font-mono-num text-zinc-500 shrink-0 hidden sm:inline">
                    {formatRelativeAuditTime(item.analyzedAt)}
                  </span>
                  <span className="inline-flex items-center gap-0.5 text-[11px] text-zinc-400 group-hover:text-zinc-100 shrink-0">
                    <span className="hidden md:inline">Audit yours</span>
                    <ArrowUpRight className="w-3.5 h-3.5" strokeWidth={1.75} />
                  </span>
                </button>
              ))}
            </div>
          </div>
        </section>

        {/* Auto-Rotating Live Audit Showcase & Standalone Studio Cards */}
        <section id="preview" aria-label="Interactive Workspace Preview" className="mt-14 max-w-5xl mx-auto space-y-8">
          <div
            onMouseEnter={() => setShowcasePaused(true)}
            onMouseLeave={() => setShowcasePaused(false)}
            className="relative rounded-xl bg-[#111113] border border-zinc-800/90 shadow-[inset_0_1px_0_0_rgba(255,255,255,0.06),0_32px_90px_rgba(0,0,0,0.65)] overflow-hidden"
          >
            {/* Top 2px Progress Bar */}
            <div className="absolute top-0 inset-x-0 h-0.5 bg-zinc-800 z-20">
              <div
                key={showcaseIndex}
                className="h-full bg-emerald-400 animate-progress-bar"
                style={{ animationDuration: '6.5s', animationTimingFunction: 'linear' }}
              />
            </div>

            {/* macOS Top Window Bar */}
            <div className="px-4 py-2.5 border-b border-zinc-800/80 bg-[#09090B]/80 flex flex-wrap items-center justify-between gap-3 text-xs">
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
                <span className="inline-flex items-center gap-1 text-emerald-400">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                  <span>Live Auto-Rotating Audit ({showcaseIndex + 1}/{showcaseItems.length})</span>
                </span>
                <span className="text-zinc-600">|</span>
                <span>Audited {formatRelativeAuditTime(currentShowcase.analyzedAt)}</span>
              </div>
            </div>

            {/* Showcase Body */}
            <div className="p-5 sm:p-6 space-y-5 animate-studio-enter">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-zinc-800/80">
                <div className="space-y-1">
                  <div className="text-xs font-mono-num text-emerald-400">Campaign Brief Audit</div>
                  <h3 className="text-lg font-semibold text-zinc-100">{currentShowcase.campaignTitle}</h3>
                </div>
                <button
                  type="button"
                  onClick={() => handleSelectAuditedCampaign(currentShowcase)}
                  className="h-9 px-4 rounded-lg bg-zinc-100 text-zinc-950 hover:bg-white text-xs font-medium inline-flex items-center gap-1.5 shadow-sm transition-colors cursor-pointer self-start sm:self-auto"
                >
                  <span>Audit This Campaign</span>
                  <ArrowRight className="w-3.5 h-3.5" strokeWidth={1.75} />
                </button>
              </div>

              {/* Metrics */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="rounded-lg bg-[#09090B] border border-zinc-800/80 px-4 py-3 flex items-center justify-between">
                  <span className="text-xs text-zinc-400">Verified CPM Rate</span>
                  <span className="text-sm font-semibold font-mono-num text-emerald-400">
                    ${currentShowcase.cpmRate.toFixed(2)} CPM
                  </span>
                </div>

                <div className="rounded-lg bg-[#09090B] border border-zinc-800/80 px-4 py-3 space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-zinc-400">Budget Remaining</span>
                    <span className="font-semibold font-mono-num text-zinc-100">
                      74% <span className="text-emerald-400 text-[11px]">($18,400)</span>
                    </span>
                  </div>
                  <div className="h-1.5 w-full rounded-full bg-zinc-800 overflow-hidden">
                    <div className="h-full w-[74%] bg-emerald-400 rounded-full" />
                  </div>
                </div>

                <div className="rounded-lg bg-[#09090B] border border-zinc-800/80 px-4 py-3 flex items-center justify-between">
                  <span className="text-xs text-zinc-400">Rules Extracted</span>
                  <span className="text-sm font-semibold font-mono-num text-zinc-100">
                    {currentShowcase.rulesCount} Rules Parsed
                  </span>
                </div>
              </div>

              {/* Two Column details */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                <div className="lg:col-span-5 rounded-lg bg-[#09090B] border border-zinc-800/80 p-4 space-y-3">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-zinc-200">Mandatory Tags &amp; Mentions</span>
                    <span className="text-[11px] text-zinc-500">1-Tap Copy</span>
                  </div>
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2 rounded-lg bg-[#111113] border border-zinc-800/80 px-3 py-2">
                      <div className="min-w-0">
                        <div className="text-[11px] text-zinc-500">Required @Mention</div>
                        <div className="font-code text-xs text-zinc-100 truncate">@{currentShowcase.campaignSlug || 'creator'}</div>
                      </div>
                    </div>
                    <div className="flex items-center justify-between gap-2 rounded-lg bg-[#111113] border border-zinc-800/80 px-3 py-2">
                      <div className="min-w-0">
                        <div className="text-[11px] text-zinc-500">Mandatory #Hashtags</div>
                        <div className="font-code text-xs text-zinc-100 truncate">#{currentShowcase.campaignSlug || 'campaign'} #clips</div>
                      </div>
                    </div>
                  </div>
                </div>

                <div className="lg:col-span-7 rounded-lg bg-[#09090B] border border-zinc-800/80 p-4 space-y-2.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-zinc-200">Ranked Top 5 Matching Clips</span>
                    <span className="text-zinc-500 font-code text-[11px]">Post-cutoff verified</span>
                  </div>
                  <div className="divide-y divide-zinc-800/70 text-xs">
                    {PREVIEW_TOP_CLIPS.map((row) => (
                      <div key={row.rank} className="py-2 flex items-center justify-between gap-3">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span className="font-mono-num text-zinc-500 w-5 shrink-0">{row.rank}</span>
                          <span className="font-medium text-zinc-100 truncate">{row.handle}</span>
                          <span className="text-zinc-500 hidden sm:inline truncate">&middot; {row.platform}</span>
                        </div>
                        <div className="flex items-center gap-4 shrink-0 font-mono-num">
                          <span className="text-zinc-400 hidden md:inline">{row.velocity}</span>
                          <span className="text-zinc-200">{row.views}</span>
                          <span className="text-emerald-400 font-medium w-20 text-right">{row.estPayout}</span>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* 2-Column Bento Grid of Standalone Studio Cards */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* AI Hook & Timestamp Studio Card */}
            <div className="rounded-xl bg-[#111113] border border-zinc-800 hover:border-zinc-700 p-6 space-y-4 shadow-[inset_0_1px_0_0_rgba(255,255,255,0.06)]">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 text-xs font-semibold text-indigo-400">
                  <Wand2 className="w-4 h-4" strokeWidth={1.75} />
                  <span>AI Hook &amp; Timestamp Studio</span>
                </div>
                <span className="px-2 py-0.5 rounded bg-indigo-500/10 border border-indigo-500/25 text-[10px] font-mono-num text-indigo-300">
                  .SRT Export Active
                </span>
              </div>
              <div className="space-y-1">
                <h3 className="text-base font-semibold text-zinc-100">Pinpoint Viral Cuts in Seconds</h3>
                <p className="text-xs text-zinc-400 leading-relaxed">
                  Scans long YouTube podcasts and VODs for 4-5 high-retention 0:00-0:03 hooks with exact timestamp ranges and CapCut beat-sync formatting.
                </p>
              </div>
              <div className="rounded-lg bg-[#09090B] border border-zinc-800/80 p-3 space-y-2 text-xs">
                {PREVIEW_TIMESTAMPS.map((ts) => (
                  <div key={ts.id} className="flex items-center justify-between gap-2 py-1 border-b border-zinc-800/50 last:border-0">
                    <span className="font-code text-emerald-400">{ts.range}</span>
                    <span className="text-zinc-300 truncate max-w-[180px]">{ts.title}</span>
                    <span className="text-zinc-500 font-mono-num">{ts.score}</span>
                  </div>
                ))}
              </div>
            </div>

            {/* Pre-Submit Rejection Shield Card */}
            <div className="rounded-xl bg-[#111113] border border-zinc-800 hover:border-zinc-700 p-6 space-y-4 shadow-[inset_0_1px_0_0_rgba(255,255,255,0.06)]">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 text-xs font-semibold text-amber-400">
                  <ShieldCheck className="w-4 h-4" strokeWidth={1.75} />
                  <span>Pre-Submit Rejection Shield</span>
                </div>
                <span className="px-2 py-0.5 rounded bg-emerald-500/10 border border-emerald-500/25 text-[10px] font-mono-num text-emerald-400">
                  Compliant Ready
                </span>
              </div>
              <div className="space-y-1">
                <h3 className="text-base font-semibold text-zinc-100">Zero Rejection Guarantee</h3>
                <p className="text-xs text-zinc-400 leading-relaxed">
                  Automatically audits your caption draft against mandatory brief requirements, hashtag filters, and start-date cutoffs before you upload.
                </p>
              </div>
              <div className="rounded-lg bg-[#09090B] border border-zinc-800/80 p-3 space-y-2.5 text-xs">
                <div className="flex items-center justify-between">
                  <span className="text-zinc-400">Hashtags (#tomsegura)</span>
                  <span className="text-emerald-400 font-medium inline-flex items-center gap-1">
                    <Check className="w-3.5 h-3.5" strokeWidth={1.75} />
                    <span>Passed</span>
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-zinc-400">Required @Mention (@tomsegura)</span>
                  <span className="text-emerald-400 font-medium inline-flex items-center gap-1">
                    <Check className="w-3.5 h-3.5" strokeWidth={1.75} />
                    <span>Passed</span>
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-zinc-400">AI Footage Policy Check</span>
                  <span className="text-emerald-400 font-medium inline-flex items-center gap-1">
                    <Check className="w-3.5 h-3.5" strokeWidth={1.75} />
                    <span>Original Creator Match</span>
                  </span>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* 3-Column Workflow Section */}
        <section id="workflow" className="mt-20 space-y-6">
          <div className="max-w-xl space-y-1.5">
            <h2 className="text-2xl sm:text-3xl font-semibold tracking-tight text-zinc-100">
              Built for repeatable short-form execution
            </h2>
            <p className="text-sm text-zinc-400 leading-relaxed">
              Every campaign brief, timestamp scan, and pre-submit audit lives inside one disciplined studio interface.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="rounded-xl bg-[#111113] border border-white/[0.08] shadow-[inset_0_1px_0_0_rgba(255,255,255,0.06)] p-6 space-y-2.5">
              <div className="text-xs font-mono-num font-medium text-indigo-400">01</div>
              <h3 className="text-base font-semibold text-zinc-100">
                Ingest Briefs &amp; Linked Docs
              </h3>
              <p className="text-xs sm:text-sm text-zinc-400 leading-relaxed">
                Extracts Content Rewards pages and Google Docs to isolate hashtags, bio links, CPM rates, and start-date cutoffs.
              </p>
            </div>

            <div className="rounded-xl bg-[#111113] border border-white/[0.08] shadow-[inset_0_1px_0_0_rgba(255,255,255,0.06)] p-6 space-y-2.5">
              <div className="text-xs font-mono-num font-medium text-indigo-400">02</div>
              <h3 className="text-base font-semibold text-zinc-100">
                Pinpoint Viral Cuts &amp; Hooks
              </h3>
              <p className="text-xs sm:text-sm text-zinc-400 leading-relaxed">
                Scan long YouTube podcasts and VODs for 4–5 high-retention timestamps, paired with CapCut beat-sync blueprints.
              </p>
            </div>

            <div className="rounded-xl bg-[#111113] border border-white/[0.08] shadow-[inset_0_1px_0_0_rgba(255,255,255,0.06)] p-6 space-y-2.5">
              <div className="text-xs font-mono-num font-medium text-indigo-400">03</div>
              <h3 className="text-base font-semibold text-zinc-100">
                Track Payouts &amp; Budget Burn
              </h3>
              <p className="text-xs sm:text-sm text-zinc-400 leading-relaxed">
                Monitor live earnings across published clips and get watchlist alerts when campaign budgets drop below 25%.
              </p>
            </div>
          </div>
        </section>

        {/* Interactive Clipper ROI Calculator (Directly Above Pricing) */}
        <section id="roi" className="mt-20">
          <div className="rounded-xl bg-[#111113] border border-zinc-800 shadow-[inset_0_1px_0_0_rgba(255,255,255,0.06)] p-6 sm:p-8 grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
            <div className="lg:col-span-7 space-y-6">
              <div className="space-y-1.5">
                <div className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-400">
                  <TrendingUp className="w-3.5 h-3.5" strokeWidth={1.75} />
                  <span>Earnings &amp; ROI Estimator</span>
                </div>
                <h2 className="text-2xl font-semibold tracking-tight text-zinc-100">
                  Calculate your monthly clipping upside
                </h2>
                <p className="text-xs sm:text-sm text-zinc-400">
                  Adjust your monthly views and average campaign CPM to project earnings against Clipfy Pro&apos;s $9/mo founding rate.
                </p>
              </div>

              <div className="space-y-5">
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <label htmlFor="roi-views" className="font-medium text-zinc-300">
                      Monthly Clip Views
                    </label>
                    <span className="font-mono-num font-semibold text-zinc-100">
                      {monthlyViews.toLocaleString()} views
                    </span>
                  </div>
                  <input
                    id="roi-views"
                    type="range"
                    min={25000}
                    max={1000000}
                    step={25000}
                    value={monthlyViews}
                    onChange={(e) => setMonthlyViews(Number(e.target.value))}
                    className="w-full clipfy-slider"
                  />
                  <div className="flex items-center justify-between text-[11px] font-mono-num text-zinc-500">
                    <span>25,000</span>
                    <span>500,000</span>
                    <span>1,000,000</span>
                  </div>
                </div>

                <div className="space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <label htmlFor="roi-cpm" className="font-medium text-zinc-300">
                      Average Campaign CPM
                    </label>
                    <span className="font-mono-num font-semibold text-emerald-400">
                      ${averageCpm.toFixed(2)} / 1K views
                    </span>
                  </div>
                  <input
                    id="roi-cpm"
                    type="range"
                    min={1}
                    max={3.5}
                    step={0.1}
                    value={averageCpm}
                    onChange={(e) => setAverageCpm(Number(e.target.value))}
                    className="w-full clipfy-slider"
                  />
                  <div className="flex items-center justify-between text-[11px] font-mono-num text-zinc-500">
                    <span>$1.00</span>
                    <span>$2.25</span>
                    <span>$3.50</span>
                  </div>
                </div>
              </div>
            </div>

            <div className="lg:col-span-5 rounded-xl bg-[#09090B] border border-zinc-800/90 p-5 sm:p-6 space-y-4">
              <div className="flex items-center justify-between pb-3 border-b border-zinc-800/80">
                <span className="text-xs text-zinc-400">Estimated Monthly Clip Earnings</span>
                <span className="text-2xl font-semibold font-mono-num text-emerald-400">
                  ${estimatedEarnings.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </span>
              </div>

              <div className="space-y-2.5 text-xs">
                <div className="flex items-center justify-between">
                  <span className="text-zinc-400">Clipfy Pro Cost</span>
                  <span className="font-mono-num text-zinc-200">$9.00/mo</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-zinc-400">Projected Net Profit</span>
                  <span className="font-mono-num font-medium text-zinc-100">
                    ${netGain.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  </span>
                </div>
              </div>

              <div className="pt-3 border-t border-zinc-800/80 flex items-center justify-between">
                <span className="text-xs font-medium text-zinc-300">Net Return Multiplier</span>
                <span className="px-2.5 py-1 rounded-md bg-emerald-500/10 border border-emerald-500/25 font-mono-num text-sm font-semibold text-emerald-400">
                  {returnMultiplier.toFixed(1)}x ROI
                </span>
              </div>
            </div>
          </div>
        </section>

        {/* Architectural 3-Tier Pricing Matrix */}
        <section id="pricing" className="mt-20 space-y-8">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
            <div className="space-y-1.5 max-w-xl">
              <h2 className="text-2xl sm:text-3xl font-semibold tracking-tight text-zinc-100">
                Transparent studio pricing
              </h2>
              <p className="text-sm text-zinc-400">
                Start free or unlock full capacity with Whop Verified Checkout. Cancel anytime in one click.
              </p>
            </div>

            <div className="inline-flex rounded-lg bg-[#111113] border border-zinc-800 p-1 self-start">
              <button
                type="button"
                onClick={() => setCheckoutCycle('monthly')}
                className={`px-3.5 py-1.5 rounded-md text-xs font-medium transition-all cursor-pointer ${
                  checkoutCycle === 'monthly'
                    ? 'bg-zinc-800 text-zinc-100 shadow-sm'
                    : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                Monthly
              </button>
              <button
                type="button"
                onClick={() => setCheckoutCycle('yearly')}
                className={`px-3.5 py-1.5 rounded-md text-xs font-medium transition-all cursor-pointer inline-flex items-center gap-2 ${
                  checkoutCycle === 'yearly'
                    ? 'bg-zinc-800 text-zinc-100 shadow-sm'
                    : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                <span>Yearly</span>
                <span className="text-[11px] font-medium text-emerald-400">Save 33%</span>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 items-stretch">
            {/* Starter */}
            <div className="rounded-xl bg-[#111113] border border-white/[0.08] shadow-[inset_0_1px_0_0_rgba(255,255,255,0.06)] p-6 flex flex-col justify-between space-y-6">
              <div className="space-y-4">
                <div className="space-y-1">
                  <div className="text-xs font-medium text-zinc-400">Starter</div>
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
                onClick={() => (user?.id ? onEnterWorkspace() : onOpenAuth('register'))}
                className="w-full h-10 px-4 rounded-lg bg-[#18181B] border border-zinc-800 hover:border-zinc-700 text-xs font-medium text-zinc-200 transition-colors cursor-pointer"
              >
                {user?.id ? 'Open Free Workspace' : 'Start Free'}
              </button>
            </div>

            {/* Pro */}
            <div className="rounded-xl bg-gradient-to-b from-zinc-800/40 to-[#111113] border border-zinc-500/60 shadow-[inset_0_1px_0_0_rgba(255,255,255,0.1)] p-6 flex flex-col justify-between space-y-6">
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
                      ${checkoutCycle === 'yearly' ? '6' : '9'}
                    </span>
                    <span className="text-xs text-zinc-500 line-through font-mono-num">
                      ${checkoutCycle === 'yearly' ? '12' : '19'}/mo
                    </span>
                    <span className="text-xs text-zinc-400">
                      / month {checkoutCycle === 'yearly' ? '(billed $72/yr)' : ''}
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
                onClick={() => openCheckout(checkoutCycle, 'pro')}
                className="w-full h-10 px-4 rounded-lg bg-zinc-100 text-zinc-950 hover:bg-white text-xs font-medium shadow-sm transition-colors cursor-pointer"
              >
                Upgrade to Pro
              </button>
            </div>

            {/* Agency */}
            <div className="rounded-xl bg-[#111113] border border-white/[0.08] shadow-[inset_0_1px_0_0_rgba(255,255,255,0.06)] p-6 flex flex-col justify-between space-y-6">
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
                    <span className="text-3xl font-semibold font-mono-num text-zinc-100">$29</span>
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
                onClick={() => openCheckout('monthly', 'agency')}
                className="w-full h-10 px-4 rounded-lg bg-[#18181B] border border-zinc-700 hover:border-zinc-500 hover:bg-zinc-800 text-zinc-100 text-xs font-medium transition-colors cursor-pointer"
              >
                Get Agency (5 Seats)
              </button>
            </div>
          </div>
        </section>
      </main>

      {/* Quiet Studio Footer */}
      <footer className="relative border-t border-zinc-800/80 bg-[#09090B]">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-8 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-zinc-500">
          <div className="flex items-center gap-3">
            <ClipfyLogo size="sm" />
            <span>&copy; 2026 Clipfy. All rights reserved.</span>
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
    </div>
  );
}

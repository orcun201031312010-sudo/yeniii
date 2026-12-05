import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  ArrowRight,
  ArrowUpRight,
  BadgeCheck,
  Calculator,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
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
  ShieldAlert,
  ShieldCheck,
  Star,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import type { PublicAuditFeedItem, PublicUser, PublicVerifiedReview } from '../../shared/types';
import { api } from '../lib/api';
import { playCopyTick } from '../utils/studioSound';
import { trackEvent } from '../utils/telemetry';
import { ClipfyLogo, SliceMascot3D, type SliceMascotMood } from './BrandMark';
import { PricingModal } from './PricingModal';
import { CheckoutModal } from './CheckoutModal';
import { ReferralModal } from './ReferralModal';
import { LeaderboardModal } from './LeaderboardModal';
import { LegalModal } from './LegalModal';
import { PWAInstallBanner } from './PWAInstallBanner';
import {
  AnimatedNumber,
  AnimatedStrikethroughPrice,
  InteractiveAreaChart,
  OdometerPrice,
  RadialScoreRing,
  TiltSpotlightCard,
} from './MotionPrimitives';
import {
  buildCuratedAuditFallback,
  getShowcaseDetailForItem,
  parseVelocityMetric,
  type ShowcaseViewTab,
} from '../lib/landingShowcase';
import {
  calculateCpmViewTarget,
  captureReferralCodeFromUrl,
  formatLaunchCountdown,
  getOrInitLaunchWindowEndMs,
  getStoredReferralCode,
  runQuickCaptionPreCheck,
} from '../lib/growthPack';

interface LandingPageProps {
  user: PublicUser | null;
  initialHeroUrl?: string;
  onOpenAuth: (mode: 'login' | 'register', pendingUrl?: string) => void;
  onAnalyzeFromHero: (url: string) => void;
  onEnterWorkspace: () => void;
  onSignOut: () => void;
  onUserProUpgraded: (user: PublicUser) => void;
}

// Curated showcase presets, distinct 7-day curves & Winner X-Ray metadata live in src/lib/landingShowcase.ts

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

const COMPANION_PREVIEW_INSIGHTS = [
  {
    label: 'Brief Intelligence',
    text: 'Paste any Content Rewards link — SLICE extracts hidden Google Doc bio rules in 3 seconds.',
  },
  {
    label: 'Rejection Shield',
    text: 'Rejection Shield verifies mandatory @mentions and #hashtags before you submit.',
  },
  {
    label: 'Winner X-Ray',
    text: 'Top 5 Winner X-Ray reverse-engineers the exact hook structure of #1 viral clips.',
  },
  {
    label: 'Sprint Calibration',
    text: 'Set your monthly payout target in 45 seconds — SLICE calibrates your daily view velocity.',
  },
] as const;

interface QuickTryCompanionPreview {
  slug: string;
  title: string;
  cpmRate: number;
  budgetRemaining: string;
  budgetPercent: number;
  rulesCount: number;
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
  const [companionInsightIdx, setCompanionInsightIdx] = useState<number>(0);
  const [quickTryCompanionPreview, setQuickTryCompanionPreview] =
    useState<QuickTryCompanionPreview | null>(null);

  useEffect(() => {
    trackEvent('landing_view', { page: '/' });
  }, []);

  useEffect(() => {
    if (user?.id || quickTryCompanionPreview) return;
    const interval = window.setInterval(() => {
      setCompanionInsightIdx((prev) => (prev + 1) % COMPANION_PREVIEW_INSIGHTS.length);
    }, 4500);
    return () => window.clearInterval(interval);
  }, [user?.id, quickTryCompanionPreview]);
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

  // 5.5s Continuous auto-advancing workspace showcase + laser/mascot transitions
  const [showcaseIndex, setShowcaseIndex] = useState(0);
  const [showcaseTab, setShowcaseTab] = useState<ShowcaseViewTab>('brief');
  const [activeShowcaseClipIdx, setActiveShowcaseClipIdx] = useState(0);
  const [laserScanKey, setLaserScanKey] = useState(0);
  const [showcaseMascotMood, setShowcaseMascotMood] = useState<SliceMascotMood>('verified');
  const [copiedShowcaseKey, setCopiedShowcaseKey] = useState<string | null>(null);
  const laserTimerRef = useRef<number | null>(null);

  // Pricing 3D & Live Launch Window state
  const [pricingInView, setPricingInView] = useState<boolean>(false);
  const [storedRefCode, setStoredRefCode] = useState<string | null>(() =>
    getStoredReferralCode()
  );
  const [launchWindowEndMs, setLaunchWindowEndMs] = useState<number>(() =>
    getOrInitLaunchWindowEndMs()
  );
  const [countdownNowMs, setCountdownNowMs] = useState<number>(() => Date.now());

  // Free Clipper Mini-Tools state
  const [miniToolTab, setMiniToolTab] = useState<'cpm' | 'precheck'>('cpm');
  const [toolTargetPayout, setToolTargetPayout] = useState<string>('500');
  const [toolCpmRate, setToolCpmRate] = useState<string>('2.00');
  const [toolCaptionDraft, setToolCaptionDraft] = useState<string>(
    'Watch how this mindset shift works @cashonlyjon #CrawfordLegacyGroup'
  );
  const [toolRequiredTags, setToolRequiredTags] = useState<string>(
    '@cashonlyjon #CrawfordLegacyGroup'
  );

  const pricingSectionRef = useRef<HTMLElement>(null);
  const billingPillRef = useRef<HTMLDivElement>(null);
  const monthlyBtnRef = useRef<HTMLButtonElement>(null);
  const yearlyBtnRef = useRef<HTMLButtonElement>(null);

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
    const timer = window.setInterval(() => {
      const now = Date.now();
      if (now >= launchWindowEndMs) {
        setLaunchWindowEndMs(getOrInitLaunchWindowEndMs(now));
      }
      setCountdownNowMs(now);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [launchWindowEndMs]);

  const launchCountdownText = formatLaunchCountdown(
    Math.max(0, Math.floor((launchWindowEndMs - countdownNowMs) / 1000))
  );

  const cpmCalcResult = useMemo(
    () =>
      calculateCpmViewTarget({
        targetPayoutUsd: Number(toolTargetPayout),
        cpmUsd: Number(toolCpmRate),
      }),
    [toolTargetPayout, toolCpmRate]
  );

  const preCheckResult = useMemo(
    () =>
      runQuickCaptionPreCheck({
        draftCaption: toolCaptionDraft,
        requiredTagsInput: toolRequiredTags,
      }),
    [toolCaptionDraft, toolRequiredTags]
  );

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
    const captured = captureReferralCodeFromUrl();
    if (captured) {
      setStoredRefCode(captured);
    } else {
      setStoredRefCode(getStoredReferralCode());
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
      if (laserTimerRef.current) {
        window.clearTimeout(laserTimerRef.current);
      }
    };
  }, []);

  function triggerShowcaseTransition() {
    setLaserScanKey((prev) => prev + 1);
    setActiveShowcaseClipIdx(0);
    setShowcaseMascotMood('scanning');
    if (laserTimerRef.current) {
      window.clearTimeout(laserTimerRef.current);
    }
    laserTimerRef.current = window.setTimeout(() => {
      setShowcaseMascotMood('verified');
    }, 480);
  }

  // Continuous 5.5s auto-advancing showcase (pauses while inspecting AI Hook/CapCut or Rejection Shield tabs)
  useEffect(() => {
    if (showcaseItems.length <= 1 || showcaseTab !== 'brief') return;
    const interval = window.setInterval(() => {
      setShowcaseIndex((prev) => (prev + 1) % showcaseItems.length);
      triggerShowcaseTransition();
    }, 5500);
    return () => window.clearInterval(interval);
  }, [showcaseIndex, showcaseItems.length, showcaseTab]);

  function handlePrevSlide() {
    if (showcaseItems.length <= 1) return;
    setShowcaseIndex((prev) => (prev - 1 + showcaseItems.length) % showcaseItems.length);
    triggerShowcaseTransition();
  }

  function handleNextSlide() {
    if (showcaseItems.length <= 1) return;
    setShowcaseIndex((prev) => (prev + 1) % showcaseItems.length);
    triggerShowcaseTransition();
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
    playCopyTick();
    trackEvent('quick_try_clicked', {
      page: '/',
      metadata: {
        slug: item.campaignSlug,
        title: item.campaignTitle,
      },
    });
    const targetUrl = item.campaignUrl;
    const detail = getShowcaseDetailForItem(item);
    setHeroUrl(targetUrl);
    setHeroError(null);
    setQuickTryCompanionPreview({
      slug: item.campaignSlug,
      title: item.campaignTitle,
      cpmRate: item.cpmRate,
      budgetRemaining: detail.budgetRemaining,
      budgetPercent: detail.budgetPercent,
      rulesCount: item.rulesCount,
    });
    const matchingShowcaseIdx = showcaseItems.findIndex(
      (s) => s.campaignSlug === item.campaignSlug || s.id === item.id
    );
    if (matchingShowcaseIdx >= 0) {
      setShowcaseIndex(matchingShowcaseIdx);
    }
    triggerShowcaseTransition();
    setHighlightAnalyze(true);
    if (highlightTimerRef.current) {
      window.clearTimeout(highlightTimerRef.current);
    }
    highlightTimerRef.current = window.setTimeout(() => {
      setHighlightAnalyze(false);
    }, 2000);
    if (user?.id) {
      onAnalyzeFromHero(targetUrl);
    }
  }

  function openCheckout(cycle: 'monthly' | 'yearly', plan: 'pro' | 'agency') {
    trackEvent('pro_checkout_clicked', {
      page: '/',
      metadata: { source: 'landing', cycle, plan },
    });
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

  const loggedInDisplayName =
    user?.name?.trim() ||
    user?.handle?.trim() ||
    user?.email?.split('@')[0]?.trim() ||
    'Creator';

  const loggedInPlanLabel = isAgencyOwner ? 'Agency' : isPro ? 'Pro' : 'Starter';

  const loggedInGoalLabel = useMemo(() => {
    const profileGoal = user?.onboardingProfile?.monthlyGoal?.trim();
    if (profileGoal) return profileGoal;
    if (typeof user?.monthlyGoalUsd === 'number' && user.monthlyGoalUsd > 0) {
      return `$${user.monthlyGoalUsd.toLocaleString('en-US')}/mo`;
    }
    if (typeof window !== 'undefined' && user?.id) {
      try {
        const raw = window.localStorage.getItem('clipfy_onboarding_profile');
        if (raw) {
          const parsed = JSON.parse(raw) as { monthlyGoal?: string };
          if (parsed?.monthlyGoal?.trim()) return parsed.monthlyGoal.trim();
        }
      } catch {
        // Ignore storage errors
      }
    }
    return '';
  }, [user]);

  const loggedInCompanionLine = loggedInGoalLabel
    ? `Your ${loggedInPlanLabel} studio and ${loggedInGoalLabel} pipeline are active — jump back into your workspace.`
    : `Your ${loggedInPlanLabel} studio pipeline is active — jump back into your workspace.`;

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
          <span>Founding Rate Lock Active — Lock in $9/mo for life ($19/mo standard)</span>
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
                {quickTryChips.map((item) => {
                  const isPreviewSelected =
                    quickTryCompanionPreview?.slug === item.campaignSlug;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => handleQuickTryChip(item)}
                      className={`bg-[#111113] border rounded-full px-3 py-1.5 text-xs inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
                        isPreviewSelected
                          ? 'border-emerald-500/60 text-zinc-100'
                          : 'border-zinc-800 hover:border-zinc-600 text-zinc-300 hover:text-zinc-100'
                      }`}
                    >
                      <span className="max-w-[175px] truncate">{item.campaignTitle}</span>
                      <span className="font-mono-num font-medium text-emerald-400">
                        ${item.cpmRate.toFixed(2)} CPM
                      </span>
                      <ArrowUpRight className="w-3 h-3 text-zinc-400 shrink-0" strokeWidth={1.75} />
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Compact Single-Row SLICE Studio Companion Bar */}
          <div
            aria-label="SLICE Studio Companion"
            className="max-w-2xl mx-auto mt-5 bg-[#111113]/90 border border-zinc-800 rounded-2xl px-4 py-3 flex items-center justify-between gap-4 shadow-[inset_0_1px_0_0_rgba(255,255,255,0.05)] text-left"
          >
            <div className="shrink-0">
              <SliceMascot3D
                size="sm"
                mood={
                  user?.id
                    ? 'verified'
                    : quickTryCompanionPreview
                    ? 'scanning'
                    : storedRefCode
                    ? 'verified'
                    : 'idle'
                }
                hideSpeechBubble={true}
                interactive={true}
              />
            </div>

            {user?.id ? (
              <div className="flex-1 min-w-0 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 text-[11px] font-mono uppercase tracking-wider text-emerald-400 font-semibold">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0" />
                    <span className="truncate">Welcome back, {loggedInDisplayName}</span>
                  </div>
                  <p className="text-xs text-zinc-300 truncate mt-0.5">
                    {loggedInCompanionLine}
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    playCopyTick();
                    onEnterWorkspace();
                  }}
                  className="h-8 px-3 rounded-lg bg-emerald-500/10 hover:bg-emerald-500/20 border border-emerald-500/30 text-xs font-medium text-emerald-300 hover:text-emerald-200 inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  <span>Open Studio</span>
                  <ArrowRight className="w-3.5 h-3.5" strokeWidth={1.75} />
                </button>
              </div>
            ) : storedRefCode && !quickTryCompanionPreview ? (
              <div className="flex-1 min-w-0 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                <div className="min-w-0 flex-1 animate-studio-enter">
                  <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono uppercase tracking-wider text-emerald-400 font-semibold">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0" />
                    <span>SLICE Studio Partner Invite</span>
                    <span className="px-1.5 py-0.5 rounded bg-emerald-500/10 border border-emerald-500/25 text-[10px] text-emerald-300 font-code">
                      {storedRefCode}
                    </span>
                  </div>
                  <p className="text-xs text-zinc-200 leading-snug mt-0.5">
                    Invited via Studio Partner — Complete calibration to unlock +15 Bonus Credits
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    playCopyTick();
                    onOpenAuth('register');
                  }}
                  className="h-8 px-3 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/35 text-xs font-medium text-emerald-300 hover:text-emerald-200 inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  <span>Claim +15 Bonus</span>
                  <ArrowRight className="w-3.5 h-3.5" strokeWidth={1.75} />
                </button>
              </div>
            ) : (
              <div className="flex-1 min-w-0 flex items-center justify-between gap-3">
                <div
                  key={
                    quickTryCompanionPreview
                      ? `brief-${quickTryCompanionPreview.slug}`
                      : `insight-${companionInsightIdx}`
                  }
                  className="min-w-0 flex-1 animate-studio-enter"
                >
                  <div className="flex items-center gap-2 text-[11px] font-mono uppercase tracking-wider text-emerald-400 font-semibold">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0" />
                    <span className="truncate">
                      {quickTryCompanionPreview
                        ? `SLICE Brief Preview · ${quickTryCompanionPreview.title}`
                        : `SLICE · ${COMPANION_PREVIEW_INSIGHTS[companionInsightIdx].label}`}
                    </span>
                  </div>
                  <p className="text-xs text-zinc-300 leading-snug mt-0.5 line-clamp-2 sm:line-clamp-1">
                    {quickTryCompanionPreview
                      ? `$${quickTryCompanionPreview.cpmRate.toLocaleString('en-US', {
                          minimumFractionDigits: 2,
                          maximumFractionDigits: 2,
                        })} CPM · ${quickTryCompanionPreview.budgetRemaining} (${quickTryCompanionPreview.budgetPercent}%) budget remaining · ${quickTryCompanionPreview.rulesCount} brief rules ready to audit.`
                      : COMPANION_PREVIEW_INSIGHTS[companionInsightIdx].text}
                  </p>
                </div>

                <div
                  className="flex items-center gap-1.5 shrink-0"
                  role="tablist"
                  aria-label="SLICE preview insights"
                >
                  {COMPANION_PREVIEW_INSIGHTS.map((insight, idx) => {
                    const isActive =
                      !quickTryCompanionPreview && companionInsightIdx === idx;
                    return (
                      <button
                        key={insight.label}
                        type="button"
                        role="tab"
                        aria-selected={isActive}
                        aria-label={`Show insight ${idx + 1}: ${insight.label}`}
                        onClick={() => {
                          playCopyTick();
                          setQuickTryCompanionPreview(null);
                          setCompanionInsightIdx(idx);
                        }}
                        className={`h-1.5 rounded-full transition-all cursor-pointer ${
                          isActive
                            ? 'w-4 bg-emerald-400'
                            : 'w-1.5 bg-zinc-700 hover:bg-zinc-500'
                        }`}
                      />
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </section>

        {/* 2. 3D Interactive Live Audit Stream Showcase Window */}
        <section
          id="preview"
          aria-label="Interactive Workspace Preview"
          className="relative mt-10 max-w-5xl mx-auto showcase-perspective-stage"
        >
          {/* Ambient Emerald Backlight Halo */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -inset-x-6 -top-6 bottom-6 rounded-3xl bg-[radial-gradient(ellipse_65%_50%_at_50%_20%,rgba(16,185,129,0.16),transparent_75%)] blur-2xl"
          />

          <div className="showcase-perspective-frame relative rounded-xl bg-[#111113] border border-zinc-800/90 shadow-[inset_0_1px_0_0_rgba(255,255,255,0.06),0_32px_90px_rgba(0,0,0,0.65)] overflow-hidden">
            {/* Synchronized 5.5s Progress Bar */}
            <div className="absolute top-0 inset-x-0 h-0.5 bg-zinc-800 z-20 overflow-hidden">
              {showcaseTab === 'brief' ? (
                <div
                  key={`progress-${activeShowcaseIndex}`}
                  className="h-full bg-emerald-400 animate-progress-5500"
                />
              ) : (
                <div className="h-full w-full bg-emerald-500/40" />
              )}
            </div>

            {/* 450ms Horizontal Emerald Laser Scan Sweep on Campaign Switch */}
            {laserScanKey > 0 && (
              <div
                key={`laser-${laserScanKey}`}
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 z-30 overflow-hidden"
              >
                <div className="w-full h-16 bg-gradient-to-b from-transparent via-emerald-400/15 to-emerald-400/55 border-b-2 border-emerald-300 shadow-[0_0_24px_rgba(52,211,153,0.75)] animate-showcase-laser" />
              </div>
            )}

            {/* Studio Window Top Chrome Bar */}
            <div className="px-4 py-2 border-b border-zinc-800/80 bg-[#09090B]/90 flex flex-wrap items-center justify-between gap-3 text-xs">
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
                <div className="hidden sm:flex items-center -my-2.5 scale-[0.68] origin-center">
                  <SliceMascot3D
                    size="sm"
                    mood={showcaseMascotMood}
                    hideSpeechBubble={true}
                    interactive={true}
                  />
                </div>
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

            {(() => {
              const detail = getShowcaseDetailForItem(currentShowcase);
              const slideAnimKey = `active-${currentShowcase.id}-${activeShowcaseIndex}`;
              const cpmStrengthPct = Math.min(
                100,
                Math.max(24, Math.round((currentShowcase.cpmRate / 3.0) * 100))
              );
              const topVelocityNum = Math.max(
                1,
                parseVelocityMetric(detail.topClips[0]?.velocity || '100K/day')
              );
              const safeClipIdx =
                activeShowcaseClipIdx < detail.topClips.length ? activeShowcaseClipIdx : 0;
              const selectedClip = detail.topClips[safeClipIdx] || detail.topClips[0];

              return (
                <div className="p-5 sm:p-6 space-y-5">
                  {/* Showcase Campaign Header + Compact 3-View Preview Switcher */}
                  <div className="space-y-3.5 pb-4 border-b border-zinc-800/80">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="space-y-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-2 text-xs font-mono-num text-emerald-400">
                          <span>Campaign Brief Audit</span>
                          <span className="text-zinc-700">&middot;</span>
                          <span className="text-zinc-400">{detail.cutoffDate}</span>
                          <span className="text-zinc-700">&middot;</span>
                          <span className="text-zinc-400">{currentShowcase.rulesCount} Rules Parsed</span>
                        </div>
                        <h3 className="text-lg font-semibold text-zinc-100 truncate">
                          {currentShowcase.campaignTitle}
                        </h3>
                      </div>

                      <button
                        type="button"
                        onClick={() => handleSelectAuditedCampaign(currentShowcase)}
                        className="h-9 px-4 rounded-lg bg-zinc-100 text-zinc-950 hover:bg-white text-xs font-medium inline-flex items-center gap-1.5 shadow-sm transition-colors cursor-pointer self-start sm:self-auto whitespace-nowrap shrink-0"
                      >
                        <span>Audit This Campaign</span>
                        <ArrowRight className="w-3.5 h-3.5" strokeWidth={1.75} />
                      </button>
                    </div>

                    {/* 3-View Studio Preview Tabs */}
                    <div
                      role="tablist"
                      aria-label="Showcase workspace views"
                      className="inline-flex flex-wrap items-center gap-1 p-1 rounded-lg bg-[#09090B] border border-zinc-800/90"
                    >
                      {(
                        [
                          { id: 'brief', label: 'Brief & Top 5' },
                          { id: 'hooks', label: 'AI Hook & CapCut' },
                          { id: 'shield', label: 'Rejection Shield' },
                        ] as const
                      ).map((tab) => {
                        const isSelected = showcaseTab === tab.id;
                        return (
                          <button
                            key={tab.id}
                            type="button"
                            role="tab"
                            aria-selected={isSelected}
                            onClick={() => {
                              playCopyTick();
                              setShowcaseTab(tab.id);
                            }}
                            className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                              isSelected
                                ? 'bg-[#18181B] text-zinc-100 border border-zinc-700/90 shadow-[inset_0_1px_0_0_rgba(255,255,255,0.06)]'
                                : 'text-zinc-400 hover:text-zinc-200 border border-transparent'
                            }`}
                          >
                            {tab.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {showcaseTab === 'brief' && (
                    <div className="space-y-4">
                      {/* 3 TiltSpotlightCard KPI Modules */}
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                        <TiltSpotlightCard
                          tone="emerald"
                          maxTiltDeg={3.5}
                          className="rounded-xl bg-[#09090B] border border-zinc-800/90 px-4 py-3.5"
                        >
                          <div className="flex flex-col justify-between h-full gap-2.5">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-xs text-zinc-400">Verified CPM Rate</span>
                              <AnimatedNumber
                                value={currentShowcase.cpmRate}
                                prefix="$"
                                suffix=" CPM"
                                minimumFractionDigits={2}
                                maximumFractionDigits={2}
                                className="text-sm font-semibold text-emerald-400"
                              />
                            </div>
                            <div className="space-y-1">
                              <div className="h-1.5 w-full rounded-full bg-zinc-800/90 overflow-hidden">
                                <div
                                  className="h-full rounded-full emerald-liquid-bar transition-[width] duration-500 ease-[cubic-bezier(0.16,1,0.3,1)]"
                                  style={{ width: `${cpmStrengthPct}%` }}
                                />
                              </div>
                              <div className="flex items-center justify-between text-[10px] font-mono-num text-zinc-500">
                                <span>Verified payout rate</span>
                                <span className="text-emerald-400/90">Tier Active</span>
                              </div>
                            </div>
                          </div>
                        </TiltSpotlightCard>

                        <TiltSpotlightCard
                          tone="emerald"
                          maxTiltDeg={3.5}
                          className="rounded-xl bg-[#09090B] border border-zinc-800/90 px-4 py-3.5"
                        >
                          <div className="flex flex-col justify-between h-full gap-2.5">
                            <div className="flex items-center justify-between gap-2 text-xs">
                              <span className="text-zinc-400">Budget Remaining</span>
                              <span className="font-semibold font-mono-num text-zinc-100">
                                <AnimatedNumber
                                  value={detail.budgetPercent}
                                  suffix="%"
                                />{' '}
                                <span className="text-emerald-400 text-[11px]">
                                  (
                                  <AnimatedNumber
                                    value={detail.budgetDollars}
                                    prefix="$"
                                  />
                                  )
                                </span>
                              </span>
                            </div>
                            <div className="space-y-1">
                              <div className="h-1.5 w-full rounded-full bg-zinc-800/90 overflow-hidden">
                                <div
                                  className="h-full rounded-full emerald-liquid-bar transition-[width] duration-500 ease-[cubic-bezier(0.16,1,0.3,1)]"
                                  style={{ width: `${detail.budgetPercent}%` }}
                                />
                              </div>
                              <div className="flex items-center justify-between text-[10px] font-mono-num text-zinc-500">
                                <span>Live pool liquidity</span>
                                <span className="text-zinc-400">{detail.cutoffDate}</span>
                              </div>
                            </div>
                          </div>
                        </TiltSpotlightCard>

                        <TiltSpotlightCard
                          tone="emerald"
                          maxTiltDeg={3.5}
                          className="rounded-xl bg-[#09090B] border border-zinc-800/90 px-4 py-3"
                        >
                          <div className="flex items-center justify-between gap-3 h-full">
                            <div className="space-y-0.5 min-w-0">
                              <div className="text-xs text-zinc-400">Opportunity Score</div>
                              <div className="text-xs font-semibold text-emerald-400 truncate">
                                {detail.opportunityLabel}
                              </div>
                              <div className="text-[10px] font-mono-num text-zinc-500 truncate">
                                {detail.peakVelocityLabel}
                              </div>
                            </div>
                            <RadialScoreRing
                              score={detail.opportunityScore}
                              size={54}
                              strokeWidth={5}
                              valueClassName="text-xs font-semibold"
                            />
                          </div>
                        </TiltSpotlightCard>
                      </div>

                      {/* Interactive 7-Day Curve + Mandatory Tags + Top 5 Winner X-Ray */}
                      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                        <div className="lg:col-span-5 space-y-4">
                          {/* Unique 7-Day Interactive Velocity & Burn Chart */}
                          <div className="rounded-xl bg-[#09090B] border border-zinc-800/90 p-4 space-y-2.5">
                            <div className="flex items-center justify-between gap-2 text-xs">
                              <span className="font-medium text-zinc-200">
                                7-Day View Velocity &amp; Budget Burn
                              </span>
                              <span className="font-mono-num text-[11px] font-semibold text-emerald-400">
                                {detail.peakVelocityLabel}
                              </span>
                            </div>

                            <InteractiveAreaChart
                              key={`area-${slideAnimKey}`}
                              data={detail.velocityChart}
                              tone="emerald"
                              valueFormat="compact"
                              valueSuffix=" views"
                              height={144}
                              showLiveEndpointPulse={true}
                            />
                          </div>

                          {/* Mandatory Tags & Shield Ready Status */}
                          <div className="rounded-xl bg-[#09090B] border border-zinc-800/90 p-4 space-y-3">
                            <div className="flex items-center justify-between text-xs">
                              <span className="font-medium text-zinc-200">
                                Mandatory Tags &amp; Mentions
                              </span>
                              <span className="inline-flex items-center gap-1.5 text-[11px] font-mono-num text-emerald-400">
                                <ShieldCheck className="w-3.5 h-3.5" strokeWidth={1.75} />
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
                                  onClick={() =>
                                    handleCopyShowcaseTag(
                                      `${currentShowcase.id}-mention`,
                                      detail.requiredMention
                                    )
                                  }
                                  className="px-2 py-1 rounded bg-[#18181B] border border-zinc-800 hover:border-zinc-600 text-[11px] font-medium text-zinc-300 hover:text-zinc-100 inline-flex items-center gap-1 transition-colors cursor-pointer shrink-0"
                                >
                                  {copiedShowcaseKey === `${currentShowcase.id}-mention` ? (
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
                                  onClick={() =>
                                    handleCopyShowcaseTag(
                                      `${currentShowcase.id}-tags`,
                                      detail.mandatoryHashtags
                                    )
                                  }
                                  className="px-2 py-1 rounded bg-[#18181B] border border-zinc-800 hover:border-zinc-600 text-[11px] font-medium text-zinc-300 hover:text-zinc-100 inline-flex items-center gap-1 transition-colors cursor-pointer shrink-0"
                                >
                                  {copiedShowcaseKey === `${currentShowcase.id}-tags` ? (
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

                        {/* Interactive Top 5 Matching Clips + Inline Winner X-Ray Hook Breakdown */}
                        <div className="lg:col-span-7 rounded-xl bg-[#09090B] border border-zinc-800/90 p-4 flex flex-col justify-between gap-3">
                          <div className="flex items-center justify-between gap-2 text-xs">
                            <span className="font-medium text-zinc-200">
                              Ranked Top 5 Matching Clips
                            </span>
                            <span className="text-zinc-500 font-code text-[11px]">
                              Inspect row for Winner X-Ray
                            </span>
                          </div>

                          <div
                            key={`clips-${slideAnimKey}`}
                            className="space-y-1 text-xs flex-1"
                          >
                            {detail.topClips.map((row, rowIdx) => {
                              const velocityVal = parseVelocityMetric(row.velocity);
                              const momentumPct = Math.max(
                                18,
                                Math.min(100, Math.round((velocityVal / topVelocityNum) * 100))
                              );
                              const isSelectedClip = safeClipIdx === rowIdx;

                              return (
                                <button
                                  key={`${currentShowcase.id}-${row.rank}`}
                                  type="button"
                                  aria-pressed={isSelectedClip}
                                  onMouseEnter={() => setActiveShowcaseClipIdx(rowIdx)}
                                  onClick={() => setActiveShowcaseClipIdx(rowIdx)}
                                  className={`w-full text-left px-2.5 py-2 rounded-lg border flex items-center justify-between gap-3 transition-colors cursor-pointer animate-row-stagger ${
                                    isSelectedClip
                                      ? 'bg-[#18181B] border-emerald-500/45 shadow-[inset_0_1px_0_0_rgba(52,211,153,0.12)]'
                                      : 'bg-transparent border-transparent hover:bg-[#111113] hover:border-zinc-800/80'
                                  }`}
                                  style={{ animationDelay: `${rowIdx * 28}ms` }}
                                >
                                  <div className="flex items-center gap-2 min-w-0 flex-1">
                                    <span
                                      className={`font-mono-num w-5 shrink-0 ${
                                        isSelectedClip
                                          ? 'text-emerald-400 font-semibold'
                                          : 'text-zinc-500'
                                      }`}
                                    >
                                      {row.rank}
                                    </span>
                                    <span className="font-medium text-zinc-100 truncate">
                                      {row.handle}
                                    </span>
                                    <span className="text-zinc-500 hidden sm:inline shrink-0 text-[11px]">
                                      &middot;{' '}
                                      {row.platform === 'YouTube Shorts'
                                        ? 'YT Shorts'
                                        : row.platform === 'Instagram Reels'
                                        ? 'IG Reels'
                                        : row.platform}
                                    </span>
                                  </div>

                                  <div className="flex items-center gap-2.5 shrink-0 font-mono-num">
                                    <div className="hidden md:flex items-center gap-1.5 w-[118px] justify-end">
                                      <div className="w-12 h-1.5 rounded-full bg-zinc-800/90 overflow-hidden shrink-0">
                                        <div
                                          className={`h-full rounded-full transition-[width] duration-400 ease-[cubic-bezier(0.16,1,0.3,1)] ${
                                            isSelectedClip || rowIdx === 0
                                              ? 'bg-emerald-400'
                                              : 'bg-zinc-500'
                                          }`}
                                          style={{ width: `${momentumPct}%` }}
                                        />
                                      </div>
                                      <span className="text-zinc-400 text-[11px] w-[62px] text-right">
                                        {row.velocity}
                                      </span>
                                    </div>

                                    <span className="text-zinc-200 w-[68px] text-right">
                                      {row.views}
                                    </span>
                                    <span className="text-emerald-400 font-medium w-[66px] text-right">
                                      {row.estPayout}
                                    </span>
                                  </div>
                                </button>
                              );
                            })}
                          </div>

                          {/* Inline Winner X-Ray Hook Breakdown Bar */}
                          {selectedClip && (
                            <div
                              aria-label="Winner X-Ray Hook Breakdown"
                              className="rounded-lg bg-[#111113] border border-zinc-800 px-3.5 py-3 space-y-2"
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                                <div className="flex items-center gap-2">
                                  <span className="font-semibold uppercase tracking-wider text-emerald-400">
                                    Winner X-Ray
                                  </span>
                                  <span className="text-zinc-600">&middot;</span>
                                  <span className="font-mono-num text-zinc-200 font-medium">
                                    {selectedClip.rank} {selectedClip.handle}
                                  </span>
                                </div>
                                <span className="font-code text-zinc-400">
                                  {selectedClip.xray.cutCadence}
                                </span>
                              </div>
                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-[11px] leading-snug">
                                <div className="min-w-0">
                                  <span className="text-zinc-500 block">3s Hook Formula</span>
                                  <span className="text-zinc-200">{selectedClip.xray.hookFormula}</span>
                                </div>
                                <div className="min-w-0">
                                  <span className="text-zinc-500 block">Caption Placement</span>
                                  <span className="text-zinc-200">
                                    {selectedClip.xray.captionPlacement}
                                  </span>
                                </div>
                              </div>
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  )}

                  {showcaseTab === 'hooks' && (
                    <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                      <div className="lg:col-span-6 rounded-xl bg-[#09090B] border border-zinc-800/90 p-4 space-y-3">
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-medium text-zinc-200 inline-flex items-center gap-1.5">
                            <Flame className="w-3.5 h-3.5 text-emerald-400" strokeWidth={1.75} />
                            <span>AI Opening Hooks (0 - 3s)</span>
                          </span>
                          <span className="font-code text-[11px] text-zinc-500">
                            Modeled from Top 5
                          </span>
                        </div>

                        <div className="space-y-2.5">
                          {detail.hooksPreview.map((hook) => {
                            const copyId = `${currentShowcase.id}-${hook.id}`;
                            return (
                              <div
                                key={hook.id}
                                className="rounded-lg bg-[#111113] border border-zinc-800/80 p-3 space-y-2"
                              >
                                <div className="flex items-center justify-between gap-2 text-[11px]">
                                  <div className="flex items-center gap-2">
                                    <span className="font-medium text-emerald-400">
                                      {hook.angle}
                                    </span>
                                    <span className="text-zinc-600">&middot;</span>
                                    <span className="font-mono-num text-zinc-400">
                                      {hook.holdRate}
                                    </span>
                                    <span className="text-zinc-600">&middot;</span>
                                    <span className="font-mono-num text-zinc-400">
                                      {hook.targetDuration}
                                    </span>
                                  </div>
                                  <button
                                    type="button"
                                    onClick={() => handleCopyShowcaseTag(copyId, hook.hookScript)}
                                    className="px-2 py-0.5 rounded bg-[#18181B] border border-zinc-800 hover:border-zinc-600 text-[11px] font-medium text-zinc-300 hover:text-zinc-100 inline-flex items-center gap-1 transition-colors cursor-pointer shrink-0"
                                  >
                                    {copiedShowcaseKey === copyId ? (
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
                                <p className="text-xs text-zinc-200 leading-relaxed">
                                  &ldquo;{hook.hookScript}&rdquo;
                                </p>
                              </div>
                            );
                          })}
                        </div>
                      </div>

                      <div className="lg:col-span-6 rounded-xl bg-[#09090B] border border-zinc-800/90 p-4 flex flex-col justify-between gap-4">
                        <div className="space-y-3">
                          <div className="flex items-center justify-between text-xs">
                            <span className="font-medium text-zinc-200 inline-flex items-center gap-1.5">
                              <Scissors className="w-3.5 h-3.5 text-emerald-400" strokeWidth={1.75} />
                              <span>CapCut Timeline Blueprint</span>
                            </span>
                            <span className="font-code text-[11px] text-emerald-400">
                              .SRT &amp; Beat Spec
                            </span>
                          </div>

                          <div className="grid grid-cols-2 gap-2.5 text-xs">
                            <div className="rounded-lg bg-[#111113] border border-zinc-800/80 p-3">
                              <div className="text-[11px] text-zinc-500">Frame Spec</div>
                              <div className="text-zinc-100 font-medium mt-0.5">
                                {detail.capCutBlueprint.aspectRatio}
                              </div>
                            </div>
                            <div className="rounded-lg bg-[#111113] border border-zinc-800/80 p-3">
                              <div className="text-[11px] text-zinc-500">Cut Cadence</div>
                              <div className="font-mono-num text-emerald-400 font-medium mt-0.5">
                                {detail.capCutBlueprint.cutInterval}
                              </div>
                            </div>
                            <div className="rounded-lg bg-[#111113] border border-zinc-800/80 p-3 col-span-2">
                              <div className="text-[11px] text-zinc-500">Caption &amp; Audio Layer</div>
                              <div className="text-zinc-200 mt-0.5">
                                {detail.capCutBlueprint.captionStyle} &middot;{' '}
                                <span className="text-zinc-400">
                                  {detail.capCutBlueprint.audioLayer}
                                </span>
                              </div>
                            </div>
                          </div>
                        </div>

                        {/* Simulated Multi-Beat CapCut Track */}
                        <div className="rounded-lg bg-[#111113] border border-zinc-800/80 p-3.5 space-y-2.5">
                          <div className="flex items-center justify-between text-[11px] text-zinc-400">
                            <span>Timeline Beat Structure</span>
                            <span className="font-code text-emerald-400">9:16 Ready</span>
                          </div>
                          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                            {detail.capCutBlueprint.segments.map((seg, segIdx) => (
                              <div
                                key={seg.window}
                                className={`rounded-md p-2.5 border min-w-0 ${
                                  segIdx === 0
                                    ? 'bg-emerald-500/12 border-emerald-500/40'
                                    : 'bg-[#18181B] border-zinc-800'
                                }`}
                              >
                                <div className="font-mono-num text-[10px] text-emerald-400">
                                  {seg.window}
                                </div>
                                <div className="text-[11px] font-medium text-zinc-100 mt-0.5">
                                  {seg.label}
                                </div>
                                <div className="text-[10px] text-zinc-400 leading-snug mt-0.5">
                                  {seg.cue}
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      </div>
                    </div>
                  )}

                  {showcaseTab === 'shield' && (
                    <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                      <div className="lg:col-span-5 rounded-xl bg-[#09090B] border border-zinc-800/90 p-4 flex flex-col justify-between gap-4">
                        <div className="flex items-center justify-between gap-3">
                          <div className="space-y-1">
                            <div className="text-xs font-medium text-zinc-200 inline-flex items-center gap-1.5">
                              <ShieldCheck
                                className="w-3.5 h-3.5 text-emerald-400"
                                strokeWidth={1.75}
                              />
                              <span>Pre-Submit Rejection Shield</span>
                            </div>
                            <p className="text-[11px] text-zinc-400 leading-snug">
                              Verifies mandatory tags, handles, and cutoff rules before Whop payout review.
                            </p>
                          </div>
                          <RadialScoreRing
                            score={detail.shieldScore}
                            size={58}
                            strokeWidth={5}
                            suffix="%"
                            valueClassName="text-xs font-semibold"
                          />
                        </div>

                        <div className="rounded-lg bg-[#111113] border border-zinc-800/80 p-3 space-y-2">
                          <div className="flex items-center justify-between text-[11px]">
                            <span className="text-zinc-400 font-medium">
                              Verified Submission Caption
                            </span>
                            <button
                              type="button"
                              onClick={() =>
                                handleCopyShowcaseTag(
                                  `${currentShowcase.id}-shield-caption`,
                                  detail.shieldSampleCaption
                                )
                              }
                              className="px-2 py-0.5 rounded bg-[#18181B] border border-zinc-800 hover:border-zinc-600 text-[11px] font-medium text-zinc-300 hover:text-zinc-100 inline-flex items-center gap-1 transition-colors cursor-pointer"
                            >
                              {copiedShowcaseKey === `${currentShowcase.id}-shield-caption` ? (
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
                          <p className="font-code text-xs text-zinc-100 leading-relaxed">
                            {detail.shieldSampleCaption}
                          </p>
                        </div>
                      </div>

                      <div className="lg:col-span-7 rounded-xl bg-[#09090B] border border-zinc-800/90 p-4 space-y-2.5">
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-medium text-zinc-200">
                            Automated Compliance Checklist
                          </span>
                          <span className="font-code text-[11px] text-emerald-400">
                            4 / 4 Rules Checked
                          </span>
                        </div>
                        <div className="space-y-2">
                          {detail.shieldChecks.map((check) => (
                            <div
                              key={check.id}
                              className="rounded-lg bg-[#111113] border border-zinc-800/80 px-3.5 py-2.5 flex items-center justify-between gap-3"
                            >
                              <div className="min-w-0">
                                <div className="text-xs font-medium text-zinc-100">
                                  {check.ruleName}
                                </div>
                                <div className="text-[11px] text-zinc-400 truncate">
                                  {check.detail}
                                </div>
                              </div>
                              <span className="px-2 py-0.5 rounded bg-emerald-500/10 border border-emerald-500/30 font-mono-num text-[10px] font-semibold text-emerald-400 shrink-0">
                                {check.status}
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              );
            })()}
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
                Start free or lock in $9/mo for life before standard $19/mo public pricing activates.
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

          {/* Pulsing Live Launch Window & Price-Lock Banner */}
          <div className="relative z-10 bg-[#111113] border border-emerald-500/30 rounded-2xl px-5 py-3.5 flex flex-col sm:flex-row items-center justify-between gap-3 shadow-[inset_0_1px_0_0_rgba(16,185,129,0.12)]">
            <div className="flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-3 text-center sm:text-left">
              <span className="inline-flex items-center justify-center gap-2 px-2.5 py-1 rounded-md bg-emerald-500/15 border border-emerald-500/35 text-[11px] font-mono-num font-semibold tracking-wide text-emerald-300 self-center sm:self-auto shrink-0">
                <span className="relative flex h-2 w-2 shrink-0" aria-hidden="true">
                  <span className="absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75 animate-ping" />
                  <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-400" />
                </span>
                <span>FOUNDING RATE LOCK ACTIVE</span>
              </span>
              <p className="text-xs sm:text-sm text-zinc-300">
                Lock in $9/mo for life before standard $19/mo public pricing activates.
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2 shrink-0">
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[#09090B] border border-zinc-800 text-xs font-mono-num tabular-nums font-medium text-emerald-300">
                <Clock className="w-3.5 h-3.5 text-emerald-400 shrink-0" strokeWidth={1.75} />
                <span>{launchCountdownText}</span>
              </span>
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-emerald-500/10 border border-emerald-500/25 text-[11px] font-medium text-emerald-300">
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-400 shrink-0" strokeWidth={1.75} />
                <span>1-Clip Break-Even Guarantee</span>
              </span>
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
                    <div className="text-3xl font-semibold font-mono-num text-zinc-100 flex items-baseline gap-1.5">
                      <OdometerPrice
                        value={0}
                        prefix="$"
                        active={pricingInView}
                        cycleKey={checkoutCycle}
                        emeraldFlash={false}
                      />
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
              className={`group/card relative rounded-xl bg-gradient-to-b from-zinc-800/60 via-[#131317] to-[#111113] border border-emerald-500/35 shadow-[inset_0_1px_0_0_rgba(255,255,255,0.14),0_28px_80px_rgba(16,185,129,0.14)] p-6 md:-translate-y-2 ${
                pricingInView ? 'animate-row-stagger [animation-delay:90ms]' : 'opacity-0 translate-y-2'
              }`}
            >
              <div className="pointer-events-none absolute inset-0 rounded-[inherit] overflow-hidden">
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
              </div>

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
                        <OdometerPrice
                          value={checkoutCycle === 'yearly' ? 6 : 9}
                          prefix="$"
                          active={pricingInView}
                          cycleKey={checkoutCycle}
                        />
                      </span>
                      <AnimatedStrikethroughPrice
                        text={`$${checkoutCycle === 'yearly' ? '12' : '19'}/mo`}
                        active={pricingInView}
                        cycleKey={checkoutCycle}
                        className="text-xs"
                      />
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
                  className="studio-cta-sheen studio-cta-sheen-auto relative w-full py-3 px-4 rounded-lg bg-white text-zinc-950 hover:bg-zinc-100 text-xs sm:text-sm font-semibold shadow-lg transition-colors cursor-pointer inline-flex items-center justify-center gap-2"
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
                        <OdometerPrice
                          value={checkoutCycle === 'yearly' ? 19 : 29}
                          prefix="$"
                          active={pricingInView}
                          cycleKey={checkoutCycle}
                        />
                      </span>
                      <AnimatedStrikethroughPrice
                        text={`$${checkoutCycle === 'yearly' ? '39' : '59'}/mo`}
                        active={pricingInView}
                        cycleKey={checkoutCycle}
                        className="text-xs"
                      />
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
                  onClick={() => openCheckout(checkoutCycle, 'agency')}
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

        {/* Free Public Clipper Mini-Tools Section */}
        <section
          id="mini-tools"
          aria-label="Free Clipper Mini-Tools"
          className="mt-20 max-w-4xl mx-auto space-y-5"
        >
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
            <div className="space-y-1.5">
              <div className="text-[11px] font-mono uppercase tracking-wider text-emerald-400 font-semibold">
                Zero-Cost Studio Utilities
              </div>
              <h2 className="text-2xl sm:text-3xl font-semibold tracking-tight text-zinc-100">
                Free Clipper Mini-Tools
              </h2>
              <p className="text-sm text-zinc-400">
                Model your Content Rewards view targets or pre-check required @mentions and #hashtags before uploading.
              </p>
            </div>

            <div
              role="tablist"
              aria-label="Clipper mini tools"
              className="inline-flex items-center rounded-lg bg-[#111113] border border-zinc-800 p-1 self-start shrink-0"
            >
              <button
                type="button"
                role="tab"
                aria-selected={miniToolTab === 'cpm'}
                onClick={() => {
                  playCopyTick();
                  setMiniToolTab('cpm');
                }}
                className={`px-3.5 py-1.5 rounded-md text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
                  miniToolTab === 'cpm'
                    ? 'bg-zinc-800 text-zinc-100 shadow-sm'
                    : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                <Calculator className="w-3.5 h-3.5 text-emerald-400 shrink-0" strokeWidth={1.75} />
                <span>CPM &amp; View Calculator</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={miniToolTab === 'precheck'}
                onClick={() => {
                  playCopyTick();
                  setMiniToolTab('precheck');
                }}
                className={`px-3.5 py-1.5 rounded-md text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
                  miniToolTab === 'precheck'
                    ? 'bg-zinc-800 text-zinc-100 shadow-sm'
                    : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-400 shrink-0" strokeWidth={1.75} />
                <span>Bio &amp; Tag Pre-Check</span>
              </button>
            </div>
          </div>

          <div className="rounded-xl bg-[#111113] border border-zinc-800 p-5 sm:p-6 shadow-[inset_0_1px_0_0_rgba(255,255,255,0.06)]">
            {miniToolTab === 'cpm' ? (
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
                <div className="lg:col-span-5 space-y-4">
                  <div className="space-y-1.5">
                    <label
                      htmlFor="mini-tool-payout"
                      className="block text-xs font-medium text-zinc-300"
                    >
                      Target Payout Goal (USD)
                    </label>
                    <div className="relative flex items-center">
                      <span className="absolute left-3.5 text-xs font-mono-num text-zinc-500">
                        $
                      </span>
                      <input
                        id="mini-tool-payout"
                        type="number"
                        min={1}
                        step={50}
                        value={toolTargetPayout}
                        onChange={(e) => setToolTargetPayout(e.target.value)}
                        className="w-full h-10 pl-7 pr-3 rounded-lg bg-[#09090B] border border-zinc-800 focus:border-emerald-500/60 text-sm font-mono-num text-zinc-100 focus:outline-none"
                      />
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <label
                      htmlFor="mini-tool-cpm"
                      className="block text-xs font-medium text-zinc-300"
                    >
                      Campaign CPM Rate ($ per 1,000 views)
                    </label>
                    <div className="relative flex items-center">
                      <span className="absolute left-3.5 text-xs font-mono-num text-zinc-500">
                        $
                      </span>
                      <input
                        id="mini-tool-cpm"
                        type="number"
                        min={0.1}
                        step={0.25}
                        value={toolCpmRate}
                        onChange={(e) => setToolCpmRate(e.target.value)}
                        className="w-full h-10 pl-7 pr-3 rounded-lg bg-[#09090B] border border-zinc-800 focus:border-emerald-500/60 text-sm font-mono-num text-zinc-100 focus:outline-none"
                      />
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => (user?.id ? onEnterWorkspace() : onOpenAuth('register'))}
                    className="w-full h-10 px-4 rounded-lg bg-zinc-100 hover:bg-white text-zinc-950 text-xs font-semibold inline-flex items-center justify-center gap-2 shadow-sm transition-colors cursor-pointer"
                  >
                    <span>Find Matching CPM Campaigns</span>
                    <ArrowRight className="w-3.5 h-3.5" strokeWidth={2} />
                  </button>
                </div>

                <div className="lg:col-span-7 grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="rounded-xl bg-[#09090B] border border-zinc-800 p-4 space-y-1">
                    <div className="text-[11px] text-zinc-400">Required Qualified Views</div>
                    <div className="text-2xl font-semibold font-mono-num tabular-nums text-emerald-400">
                      {cpmCalcResult.valid
                        ? cpmCalcResult.requiredViews.toLocaleString('en-US')
                        : '0'}
                    </div>
                    <div className="text-[11px] text-zinc-500 font-mono-num">
                      At ${cpmCalcResult.cpmUsd.toLocaleString('en-US', {
                        minimumFractionDigits: 2,
                        maximumFractionDigits: 2,
                      })}{' '}
                      CPM
                    </div>
                  </div>

                  <div className="rounded-xl bg-[#09090B] border border-zinc-800 p-4 space-y-1">
                    <div className="text-[11px] text-zinc-400">Estimated Clips Needed</div>
                    <div className="text-2xl font-semibold font-mono-num tabular-nums text-zinc-100">
                      {cpmCalcResult.valid
                        ? cpmCalcResult.clipsNeededAtAvg.toLocaleString('en-US')
                        : '0'}{' '}
                      <span className="text-xs font-normal text-zinc-500">clips</span>
                    </div>
                    <div className="text-[11px] text-zinc-500">
                      Assuming 15,000 avg views/clip
                    </div>
                  </div>

                  <div className="rounded-xl bg-[#09090B] border border-zinc-800 p-4 space-y-1">
                    <div className="text-[11px] text-zinc-400">30-Day Daily Pace</div>
                    <div className="text-lg font-semibold font-mono-num tabular-nums text-zinc-100">
                      {cpmCalcResult.valid
                        ? `${cpmCalcResult.dailyViews30d.toLocaleString('en-US')} views/day`
                        : '0 views/day'}
                    </div>
                    <div className="text-[11px] text-zinc-500 font-mono-num">
                      ~{cpmCalcResult.dailyClips30d} clips/day average
                    </div>
                  </div>

                  <div className="rounded-xl bg-[#09090B] border border-zinc-800 p-4 space-y-1">
                    <div className="text-[11px] text-zinc-400">7-Day Sprint Pace</div>
                    <div className="text-lg font-semibold font-mono-num tabular-nums text-zinc-100">
                      {cpmCalcResult.valid
                        ? `${cpmCalcResult.dailyViews7d.toLocaleString('en-US')} views/day`
                        : '0 views/day'}
                    </div>
                    <div className="text-[11px] text-zinc-500 font-mono-num">
                      ~{cpmCalcResult.dailyClips7d} clips/day sprint
                    </div>
                  </div>
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
                <div className="lg:col-span-6 space-y-3.5">
                  <div className="space-y-1.5">
                    <label
                      htmlFor="mini-tool-required-tags"
                      className="block text-xs font-medium text-zinc-300"
                    >
                      Required @mentions &amp; #hashtags
                    </label>
                    <input
                      id="mini-tool-required-tags"
                      type="text"
                      value={toolRequiredTags}
                      onChange={(e) => setToolRequiredTags(e.target.value)}
                      placeholder="@cashonlyjon #CrawfordLegacyGroup"
                      className="w-full h-10 px-3 rounded-lg bg-[#09090B] border border-zinc-800 focus:border-emerald-500/60 text-xs font-code text-zinc-100 placeholder:text-zinc-600 focus:outline-none"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <label
                      htmlFor="mini-tool-caption"
                      className="block text-xs font-medium text-zinc-300"
                    >
                      Draft Clip Caption
                    </label>
                    <textarea
                      id="mini-tool-caption"
                      rows={3}
                      value={toolCaptionDraft}
                      onChange={(e) => setToolCaptionDraft(e.target.value)}
                      placeholder="Paste your TikTok, Reels, or Shorts caption..."
                      className="w-full p-3 rounded-lg bg-[#09090B] border border-zinc-800 focus:border-emerald-500/60 text-xs text-zinc-100 placeholder:text-zinc-600 focus:outline-none resize-none"
                    />
                  </div>

                  <button
                    type="button"
                    onClick={() => (user?.id ? onEnterWorkspace() : onOpenAuth('register'))}
                    className="w-full h-10 px-4 rounded-lg bg-zinc-100 hover:bg-white text-zinc-950 text-xs font-semibold inline-flex items-center justify-center gap-2 shadow-sm transition-colors cursor-pointer"
                  >
                    <span>Run Full AI Rejection Shield</span>
                    <ArrowRight className="w-3.5 h-3.5" strokeWidth={2} />
                  </button>
                </div>

                <div className="lg:col-span-6 rounded-xl bg-[#09090B] border border-zinc-800 p-4 space-y-4">
                  <div className="flex items-center justify-between gap-3">
                    <div className="inline-flex items-center gap-2">
                      {preCheckResult.status === 'pass' ? (
                        <CheckCircle2
                          className="w-4 h-4 text-emerald-400 shrink-0"
                          strokeWidth={1.75}
                        />
                      ) : (
                        <ShieldAlert
                          className="w-4 h-4 text-amber-400 shrink-0"
                          strokeWidth={1.75}
                        />
                      )}
                      <span className="text-xs font-semibold text-zinc-100">
                        Instant Compliance Verdict
                      </span>
                    </div>
                    <span
                      className={`px-2 py-0.5 rounded text-[11px] font-mono-num font-semibold ${
                        preCheckResult.status === 'pass'
                          ? 'bg-emerald-500/15 border border-emerald-500/35 text-emerald-300'
                          : preCheckResult.status === 'needs_fixes'
                          ? 'bg-amber-500/15 border border-amber-500/35 text-amber-300'
                          : 'bg-zinc-800 border border-zinc-700 text-zinc-400'
                      }`}
                    >
                      {preCheckResult.status === 'pass'
                        ? 'PASS'
                        : preCheckResult.status === 'needs_fixes'
                        ? 'MISSING TAGS'
                        : 'WAITING'}
                    </span>
                  </div>

                  <p className="text-xs text-zinc-300 leading-relaxed">
                    {preCheckResult.summary}
                  </p>

                  {preCheckResult.requiredTokens.length > 0 && (
                    <div className="flex flex-wrap gap-2">
                      {preCheckResult.requiredTokens.map((tok) => {
                        const matched = preCheckResult.matchedTokens.includes(tok);
                        return (
                          <span
                            key={tok}
                            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-[11px] font-code ${
                              matched
                                ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                                : 'bg-rose-500/10 border-rose-500/30 text-rose-300'
                            }`}
                          >
                            {matched ? (
                              <Check className="w-3 h-3 shrink-0" strokeWidth={2} />
                            ) : (
                              <X className="w-3 h-3 shrink-0" strokeWidth={2} />
                            )}
                            <span>{tok}</span>
                          </span>
                        );
                      })}
                    </div>
                  )}

                  <div className="pt-2 border-t border-zinc-800/80 flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono-num text-zinc-500">
                    <span>{preCheckResult.captionLength} chars</span>
                    <span>{preCheckResult.mentionsCount} @mentions</span>
                    <span>{preCheckResult.hashtagsCount} #hashtags</span>
                  </div>
                </div>
              </div>
            )}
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
                q: 'How does Whop billing work and what is the lifetime $9/mo Founding Rate lock?',
                a: 'All checkouts are securely processed via Whop. The Founding Rate Lock secures your $9/mo Pro rate for life before standard $19/mo public pricing activates, with 1-click cancellation anytime.',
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
          onUserUpdated={onUserProUpgraded}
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

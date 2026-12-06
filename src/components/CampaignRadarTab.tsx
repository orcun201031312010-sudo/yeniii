import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowDown,
  ArrowRight,
  ArrowUp,
  ArrowUpDown,
  Award,
  Bell,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Clock,
  Columns3,
  ExternalLink,
  Flame,
  Layers,
  Loader2,
  Radar,
  RefreshCw,
  Search,
  Sparkles,
  Square,
  Star,
  TrendingUp,
  X,
} from 'lucide-react';
import type {
  AllowedPlatform,
  BatchScanResponse,
  Campaign,
  ClipperDNA,
  DiscoveredCatalogCampaign,
  FeaturedCampaignItem,
  PublicUser,
  SliceOnboardingProfile,
} from '../../shared/types';
import {
  computeCampaignRulesCount,
  computeEnhancedOpportunityScore,
  getCampaignPoolStatus,
  normalizeCampaignSlug,
  resolveCampaignBioRequirement,
  scoreDiscoveredCampaignDnaMatch,
} from '../../shared/engine';
import { api } from '../lib/api';
import { useToast } from './ui/ToastStack';
import {
  AnimatedNumber,
  RadialScoreRing,
  TiltSpotlightCard,
} from './MotionPrimitives';

interface CampaignRadarTabProps {
  campaigns: Campaign[];
  featuredCampaigns: FeaturedCampaignItem[];
  activeCampaign: Campaign | null;
  watchedSlugs: string[];
  clipperDna?: ClipperDNA | null;
  onboardingProfile?: SliceOnboardingProfile | null;
  isAdmin?: boolean;
  analyzing: boolean;
  onOpenBrief: (campaign: Campaign) => void;
  onAnalyzeUrl: (url: string) => void;
  onBatchCampaignsAnalyzed?: (campaigns: Campaign[]) => void;
  onUserUpdated?: (user: PublicUser) => void;
}

type SortField = 'score' | 'cpm' | 'budget' | 'velocity' | 'payout';
type RadarFilter = 'all' | 'analyzed' | 'watched' | 'featured';
type RadarViewMode = 'live' | 'personal';
type LiveSortMode = 'dna' | 'cpm' | 'budget';
type LivePlatformFilter = 'all' | AllowedPlatform;

function formatLastSyncedRelative(iso?: string | null): string {
  if (!iso) return 'Not synced yet';
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return 'Synced recently';
  const diffMin = Math.max(0, Math.floor((Date.now() - ts) / 60_000));
  if (diffMin === 0) return 'Last synced just now';
  return `Last synced ${diffMin}m ago`;
}

function formatPlatformPillLabel(platform: AllowedPlatform): string {
  if (platform === 'tiktok') return 'TikTok';
  if (platform === 'youtube') return 'Shorts';
  return 'Reels';
}

interface RadarRow {
  key: string;
  title: string;
  url: string;
  campaign: Campaign | null;
  featuredItem: FeaturedCampaignItem | null;
  isWatched: boolean;
  isActive: boolean;
  isFeatured: boolean;
  cpmRate: number | null;
  cpmDisplay: string;
  budgetPercent: number | null;
  budgetRemaining: number | null;
  opportunityScore: number | null;
  tier: 'High Opportunity' | 'Competitive' | 'Low Budget' | null;
  avgViewsPerDay: number | null;
  maxPayoutPerClip: number | null;
  rulesCount: number | null;
}

function extractSlugFromUrl(rawUrl: string): string {
  const m = (rawUrl || '').match(/\/campaigns\/([a-zA-Z0-9_-]+)/i);
  return normalizeCampaignSlug(m?.[1] || rawUrl || '');
}

function parseCpmBadgeValue(badge?: string): number | null {
  if (!badge) return null;
  const m = badge.match(/(\d+(?:\.\d+)?)/);
  if (!m?.[1]) return null;
  const val = Number(m[1]);
  return Number.isFinite(val) ? val : null;
}

interface TrendingNicheItem {
  id: string;
  label: string;
  deltaPct: number;
  keywords: RegExp;
}

const TRENDING_NICHES: TrendingNicheItem[] = [
  {
    id: 'podcasts',
    label: 'Podcasts & Interviews',
    deltaPct: 34.2,
    keywords: /podcast|interview|talk|show|episode|clip|debate|react/i,
  },
  {
    id: 'gaming',
    label: 'Gaming & GTA Clips',
    deltaPct: 28.5,
    keywords: /gaming|gta|fortnite|roblox|minecraft|stream|twitch|kick|esport|valorant/i,
  },
  {
    id: 'ugc',
    label: 'UGC Mobile Apps',
    deltaPct: 19.4,
    keywords: /ugc|app|mobile|ios|android|saas|ai|software|tool|tracker|fitness/i,
  },
  {
    id: 'finance',
    label: 'Finance & Business',
    deltaPct: 15.8,
    keywords: /finance|business|money|trading|crypto|ecom|marketing|founder|wealth|agency/i,
  },
];

function getCampaignMonogram(title: string): string {
  const words = (title || 'CL')
    .replace(/[^a-zA-Z0-9\s]/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (words.length >= 2) {
    return `${words[0][0]}${words[1][0]}`.toUpperCase();
  }
  const single = words[0] || 'CL';
  return single.slice(0, 2).toUpperCase();
}

function getTreemapSpanClass(rankIndex: number, totalCount: number): string {
  if (totalCount <= 2) {
    return 'col-span-12 sm:col-span-6 lg:col-span-6 lg:row-span-2';
  }
  if (totalCount === 3) {
    if (rankIndex === 0) return 'col-span-12 sm:col-span-6 lg:col-span-6 lg:row-span-2';
    return 'col-span-12 sm:col-span-6 lg:col-span-6';
  }
  if (rankIndex === 0) {
    return 'col-span-12 sm:col-span-6 lg:col-span-5 lg:row-span-2';
  }
  if (rankIndex === 1) {
    return 'col-span-12 sm:col-span-6 lg:col-span-4';
  }
  if (rankIndex === 2) {
    return 'col-span-12 sm:col-span-6 lg:col-span-3';
  }
  if (rankIndex === 3 || rankIndex === 4) {
    return 'col-span-12 sm:col-span-6 lg:col-span-3';
  }
  if (rankIndex === 5) {
    return 'col-span-12 sm:col-span-6 lg:col-span-4';
  }
  return 'col-span-12 sm:col-span-6 lg:col-span-4';
}

function buildSparklinePoints(values: number[]): { line: string; area: string } {
  const safe = values.length >= 2 ? values : [32, 44, 39, 58, 52, 74, 86];
  const min = Math.min(...safe);
  const max = Math.max(...safe);
  const span = Math.max(1, max - min);
  const coords = safe.map((v, i) => {
    const x = (i / Math.max(1, safe.length - 1)) * 600;
    const y = 62 - ((v - min) / span) * 44;
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });
  const line = `M ${coords.join(' L ')}`;
  const area = `${line} L 600,72 L 0,72 Z`;
  return { line, area };
}

export function CampaignRadarTab({
  campaigns,
  featuredCampaigns,
  activeCampaign,
  watchedSlugs,
  clipperDna,
  onboardingProfile,
  isAdmin = false,
  analyzing,
  onOpenBrief,
  onAnalyzeUrl,
  onBatchCampaignsAnalyzed,
  onUserUpdated,
}: CampaignRadarTabProps) {
  const { pushToast } = useToast();
  const [radarViewMode, setRadarViewMode] = useState<RadarViewMode>('live');

  // Live Content Rewards Discovery Feed state
  const [liveCampaigns, setLiveCampaigns] = useState<DiscoveredCatalogCampaign[]>([]);
  const [liveLoading, setLiveLoading] = useState(false);
  const [liveRefreshing, setLiveRefreshing] = useState(false);
  const [liveLastSyncedAt, setLiveLastSyncedAt] = useState<string | null>(null);
  const [liveCookieNeedsRefresh, setLiveCookieNeedsRefresh] = useState(false);
  const [liveError, setLiveError] = useState<string | null>(null);
  const [liveSearchQuery, setLiveSearchQuery] = useState('');
  const [liveSortMode, setLiveSortMode] = useState<LiveSortMode>('dna');
  const [livePlatformFilter, setLivePlatformFilter] = useState<LivePlatformFilter>('all');
  const [selectedNicheId, setSelectedNicheId] = useState<string>('all');
  const [marketPulseOpen, setMarketPulseOpen] = useState(true);
  const [watchBusySlug, setWatchBusySlug] = useState<string | null>(null);
  const [liveTick, setLiveTick] = useState(0);

  // Personal Analyzed & Watched state
  const [searchQuery, setSearchQuery] = useState('');
  const [filterMode, setFilterMode] = useState<RadarFilter>('all');
  const [sortField, setSortField] = useState<SortField>('score');
  const [sortDir, setSortDir] = useState<'desc' | 'asc'>('desc');
  const [selectedCompareIds, setSelectedCompareIds] = useState<string[]>([]);
  const [showCompareDrawer, setShowCompareDrawer] = useState(false);

  const loadLiveFeed = useCallback(
    async (refresh = false) => {
      if (refresh) {
        setLiveRefreshing(true);
      } else {
        setLiveLoading(true);
      }
      setLiveError(null);
      try {
        const res = await api.discoverCampaigns(refresh);
        setLiveCampaigns(Array.isArray(res.campaigns) ? res.campaigns : []);
        setLiveLastSyncedAt(res.lastSyncedAt || new Date().toISOString());
        setLiveCookieNeedsRefresh(Boolean(res.cookieNeedsRefresh));
        if (refresh) {
          pushToast({
            kind: res.cookieNeedsRefresh ? 'info' : 'success',
            title: res.cookieNeedsRefresh
              ? 'Showing Fallback Catalog'
              : 'Live Content Rewards Synced',
            detail: res.cookieNeedsRefresh
              ? 'Update CONTENTREWARDS_COOKIE in Settings to pull fresh live listings.'
              : `Loaded ${res.campaigns.length} active campaigns directly from Content Rewards.`,
          });
        }
      } catch (err) {
        const typed = err as Error & { status?: number; retryAfterSeconds?: number };
        const msg =
          err instanceof Error
            ? err.message
            : 'Unable to load Live Content Rewards Feed.';
        if (typed?.status === 429) {
          pushToast({
            kind: 'info',
            title: 'Refresh Cooldown Active',
            detail: msg,
          });
        } else {
          setLiveError(msg);
          if (refresh) {
            pushToast({
              kind: 'error',
              title: 'Live Feed Sync Failed',
              detail: msg,
            });
          }
        }
      } finally {
        setLiveLoading(false);
        setLiveRefreshing(false);
      }
    },
    [pushToast]
  );

  useEffect(() => {
    void loadLiveFeed(false);
  }, [loadLiveFeed]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      setLiveTick((t) => t + 1);
    }, 60_000);
    return () => window.clearInterval(timer);
  }, []);

  // Batch Scan (Multi-URL) state
  const [showBatchScanner, setShowBatchScanner] = useState(false);
  const [batchUrlsText, setBatchUrlsText] = useState('');
  const [batchScanning, setBatchScanning] = useState(false);
  const [batchResult, setBatchResult] = useState<BatchScanResponse | null>(null);
  const [batchError, setBatchError] = useState<string | null>(null);

  const parsedBatchUrls = useMemo(() => {
    const raw = batchUrlsText
      .split(/[\r\n,]+/)
      .map((u) => u.trim())
      .filter(Boolean);
    const unique: string[] = [];
    const seen = new Set<string>();
    for (const u of raw) {
      const k = u.toLowerCase().replace(/\/+$/, '');
      if (seen.has(k)) continue;
      seen.add(k);
      unique.push(u);
      if (unique.length >= 6) break;
    }
    return unique;
  }, [batchUrlsText]);

  async function handleRunBatchScan(e: React.FormEvent) {
    e.preventDefault();
    if (parsedBatchUrls.length === 0 || batchScanning) return;
    setBatchScanning(true);
    setBatchError(null);
    try {
      const res = await api.analyzeBatch(parsedBatchUrls);
      setBatchResult(res);
      const scannedCampaigns = (res.items || [])
        .map((item) => item.campaign)
        .filter((c): c is Campaign => Boolean(c?.id));
      if (scannedCampaigns.length > 0) {
        onBatchCampaignsAnalyzed?.(scannedCampaigns);
      }
      pushToast({
        kind: 'success',
        title: 'Batch Scan Complete',
        detail: `Ranked ${res.items.length} campaign(s) by ROI Opportunity Score.`,
      });
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Unable to complete batch scan.';
      setBatchError(msg);
      pushToast({
        kind: 'error',
        title: 'Batch Scan Failed',
        detail: msg,
      });
    } finally {
      setBatchScanning(false);
    }
  }

  const watchedSet = useMemo(
    () => new Set((watchedSlugs || []).map((s) => normalizeCampaignSlug(s))),
    [watchedSlugs]
  );

  const scoredLiveCampaigns = useMemo(() => {
    const q = liveSearchQuery.trim().toLowerCase();
    const enriched = liveCampaigns
      .map((item) => {
        const slug = normalizeCampaignSlug(item.id || item.url);
        const dnaMatch = scoreDiscoveredCampaignDnaMatch({
          campaign: item,
          clipperDna,
          onboardingProfile,
        });
        return {
          item,
          slug,
          dnaMatch,
          isWatched: Boolean(slug && watchedSet.has(slug)),
        };
      })
      .filter(({ item }) => {
        if (livePlatformFilter !== 'all') {
          const allowed =
            Array.isArray(item.allowedPlatforms) && item.allowedPlatforms.length > 0
              ? item.allowedPlatforms
              : (['tiktok', 'youtube', 'instagram'] as AllowedPlatform[]);
          if (!allowed.includes(livePlatformFilter)) return false;
        }
        if (selectedNicheId !== 'all') {
          const preset = TRENDING_NICHES.find((n) => n.id === selectedNicheId);
          const hay = [
            item.title,
            item.categoryTag,
            item.summary || '',
            ...(item.mandatoryHashtags || []),
          ].join(' ');
          if (preset) {
            if (!preset.keywords.test(hay)) return false;
          } else if (
            !hay.toLowerCase().includes(selectedNicheId.toLowerCase())
          ) {
            return false;
          }
        }
        if (q) {
          const hay = [
            item.title,
            item.categoryTag,
            item.summary || '',
            item.id,
            ...(item.mandatoryHashtags || []),
          ]
            .join(' ')
            .toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });

    return enriched.sort((a, b) => {
      if (liveSortMode === 'cpm') {
        const diff = (b.item.cpmRate || 0) - (a.item.cpmRate || 0);
        if (diff !== 0) return diff;
        return b.dnaMatch.score - a.dnaMatch.score;
      }
      if (liveSortMode === 'budget') {
        const pctDiff = (b.item.budgetLeftPct || 0) - (a.item.budgetLeftPct || 0);
        if (pctDiff !== 0) return pctDiff;
        return (b.item.remainingBudget || 0) - (a.item.remainingBudget || 0);
      }
      const dnaDiff = b.dnaMatch.score - a.dnaMatch.score;
      if (dnaDiff !== 0) return dnaDiff;
      return (b.item.cpmRate || 0) - (a.item.cpmRate || 0);
    });
  }, [
    liveCampaigns,
    clipperDna,
    onboardingProfile,
    watchedSet,
    livePlatformFilter,
    selectedNicheId,
    liveSearchQuery,
    liveSortMode,
  ]);

  const activeNicheMeta = useMemo(() => {
    const preset = TRENDING_NICHES.find((n) => n.id === selectedNicheId);
    if (preset) {
      return { label: preset.label, deltaPct: preset.deltaPct };
    }
    return { label: 'All Active Pools', deltaPct: 24.8 };
  }, [selectedNicheId]);

  const marketPulseStats = useMemo(() => {
    const sourceList =
      scoredLiveCampaigns.length > 0
        ? scoredLiveCampaigns.map((entry) => entry.item)
        : liveCampaigns;
    const totalLiquidity = sourceList.reduce(
      (sum, item) => sum + Math.max(0, Number(item.remainingBudget) || 0),
      0
    );
    const avgCpm =
      sourceList.length > 0
        ? sourceList.reduce((sum, item) => sum + Math.max(0, Number(item.cpmRate) || 0), 0) /
          sourceList.length
        : 0;
    const treemapItems = [...sourceList]
      .sort((a, b) => {
        const budgetDiff = (b.remainingBudget || 0) - (a.remainingBudget || 0);
        if (budgetDiff !== 0) return budgetDiff;
        return (b.cpmRate || 0) - (a.cpmRate || 0);
      })
      .slice(0, 7);

    const sparkValues =
      treemapItems.length >= 2
        ? [
            Math.max(12, avgCpm * 16),
            ...treemapItems
              .slice()
              .reverse()
              .map(
                (item, idx) =>
                  Math.max(
                    14,
                    (Number(item.cpmRate) || 1) * 18 +
                      (item.budgetLeftPct > 0 ? item.budgetLeftPct : 0) * 0.4 +
                      idx * 5
                  )
              ),
          ]
        : [24, 34, 30, 48, 45, 62, 74];

    return {
      totalLiquidity,
      avgCpm,
      treemapItems,
      sparkPaths: buildSparklinePoints(sparkValues),
    };
  }, [scoredLiveCampaigns, liveCampaigns]);

  function handleFeelingLuckyPick() {
    const pool = liveCampaigns.filter(
      (item) =>
        (typeof item.remainingBudget === 'number' && item.remainingBudget > 0) ||
        (typeof item.budgetLeftPct === 'number' && item.budgetLeftPct > 0)
    );
    const candidates = pool.length > 0 ? pool : liveCampaigns;
    if (candidates.length === 0) {
      pushToast({
        kind: 'info',
        title: 'No Active Campaigns Ready',
        detail: 'Click Scan Live Feed to load active pools first.',
      });
      return;
    }

    const ranked = candidates
      .map((item) => {
        const dna = scoreDiscoveredCampaignDnaMatch({
          campaign: item,
          clipperDna,
          onboardingProfile,
        }).score;
        const cpmWeight = Math.min(25, (Number(item.cpmRate) || 0) * 8);
        const budgetWeight = Math.min(25, (Number(item.budgetLeftPct) || 50) * 0.25);
        return {
          item,
          composite: dna + cpmWeight + budgetWeight,
        };
      })
      .sort((a, b) => b.composite - a.composite);

    const winner = ranked[0]?.item;
    if (!winner) return;
    pushToast({
      kind: 'success',
      title: 'SLICE Feeling Lucky Pick',
      detail: `Launching brief audit for ${winner.title}.`,
    });
    onAnalyzeUrl(winner.url);
  }

  const syncedRelativeLabel = useMemo(() => {
    void liveTick;
    return formatLastSyncedRelative(liveLastSyncedAt);
  }, [liveLastSyncedAt, liveTick]);

  async function handleToggleLiveWatch(item: DiscoveredCatalogCampaign) {
    const slug = normalizeCampaignSlug(item.id || item.url);
    if (!slug || watchBusySlug) return;
    setWatchBusySlug(slug);
    try {
      const res = await api.toggleWatchSlug(slug);
      if (res?.user?.id) {
        onUserUpdated?.(res.user);
      }
      pushToast({
        kind: res.watched ? 'success' : 'info',
        title: res.watched ? 'Campaign Starred' : 'Removed From Watchlist',
        detail: res.watched
          ? `Watching ${item.title} for budget drops and updates.`
          : `Stopped watching ${item.title}.`,
      });
    } catch (err) {
      pushToast({
        kind: 'error',
        title: 'Watch Toggle Failed',
        detail: err instanceof Error ? err.message : 'Unable to update watchlist.',
      });
    } finally {
      setWatchBusySlug(null);
    }
  }

  const featuredSlugMap = useMemo(() => {
    const map = new Map<string, FeaturedCampaignItem>();
    for (const item of featuredCampaigns) {
      map.set(extractSlugFromUrl(item.url), item);
    }
    return map;
  }, [featuredCampaigns]);

  const rows = useMemo<RadarRow[]>(() => {
    const out: RadarRow[] = [];
    const seenSlugs = new Set<string>();

    for (const c of campaigns) {
      const slug = normalizeCampaignSlug(c.campaignSlug || c.crCampaignId || extractSlugFromUrl(c.url));
      if (slug) seenSlugs.add(slug);

      const videos =
        Array.isArray(c.topVideos) && c.topVideos.length > 0
          ? c.topVideos
          : c.videos || [];
      const opp = computeEnhancedOpportunityScore({
        budgetRemaining: c.budgetRemaining,
        budgetRemainingPercent: c.budgetRemainingPercent,
        cpmRate: c.cpmRate,
        startDate: c.startDate,
        videos,
        viewsToBeatTop5: c.viewsToBeatTop5 ?? c.kpis?.viewsToBeat5th,
        aiBanned: Boolean(c.rules?.aiBanned),
      });
      const featuredMatch = slug ? featuredSlugMap.get(slug) || null : null;
      const cpmRate = typeof c.cpmRate === 'number' ? c.cpmRate : null;

      out.push({
        key: c.id,
        title: c.title,
        url: c.url,
        campaign: c,
        featuredItem: featuredMatch,
        isWatched: Boolean(slug && watchedSet.has(slug)),
        isActive: activeCampaign?.id === c.id,
        isFeatured: Boolean(featuredMatch),
        cpmRate,
        cpmDisplay:
          cpmRate !== null && cpmRate > 0
            ? `$${cpmRate.toLocaleString('en-US', {
                minimumFractionDigits: 2,
                maximumFractionDigits: 2,
              })} / 1K`
            : 'Not stated',
        budgetPercent:
          typeof c.budgetRemainingPercent === 'number'
            ? c.budgetRemainingPercent
            : null,
        budgetRemaining:
          typeof c.budgetRemaining === 'number' ? c.budgetRemaining : null,
        opportunityScore: opp.score,
        tier: opp.tier,
        avgViewsPerDay: opp.avgViewsPerDay,
        maxPayoutPerClip:
          typeof c.maxPayoutPerClip === 'number' ? c.maxPayoutPerClip : null,
        rulesCount: computeCampaignRulesCount(c),
      });
    }

    for (const feat of featuredCampaigns) {
      const slug = extractSlugFromUrl(feat.url);
      if (slug && seenSlugs.has(slug)) continue;
      if (slug) seenSlugs.add(slug);
      const parsedCpm = parseCpmBadgeValue(feat.cpmBadge);

      out.push({
        key: `feat_${feat.id}`,
        title: feat.title,
        url: feat.url,
        campaign: null,
        featuredItem: feat,
        isWatched: Boolean(slug && watchedSet.has(slug)),
        isActive: false,
        isFeatured: true,
        cpmRate: parsedCpm,
        cpmDisplay: feat.cpmBadge || 'Featured',
        budgetPercent: null,
        budgetRemaining: null,
        opportunityScore: null,
        tier: null,
        avgViewsPerDay: null,
        maxPayoutPerClip: null,
        rulesCount: null,
      });
    }

    return out;
  }, [campaigns, featuredCampaigns, featuredSlugMap, watchedSet, activeCampaign?.id]);

  const highestRoiCampaignId = useMemo(() => {
    const analyzedRows = rows.filter(
      (r): r is RadarRow & { campaign: Campaign; opportunityScore: number } =>
        Boolean(r.campaign && typeof r.opportunityScore === 'number')
    );
    if (analyzedRows.length === 0) return null;
    const sorted = [...analyzedRows].sort((a, b) => {
      if (b.opportunityScore !== a.opportunityScore) {
        return b.opportunityScore - a.opportunityScore;
      }
      if ((b.cpmRate ?? 0) !== (a.cpmRate ?? 0)) {
        return (b.cpmRate ?? 0) - (a.cpmRate ?? 0);
      }
      return (b.budgetPercent ?? 0) - (a.budgetPercent ?? 0);
    });
    return sorted[0]?.campaign.id || null;
  }, [rows]);

  const filteredAndSortedRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const filtered = rows.filter((r) => {
      if (filterMode === 'analyzed' && !r.campaign) return false;
      if (filterMode === 'watched' && !r.isWatched) return false;
      if (filterMode === 'featured' && !r.isFeatured) return false;
      if (q) {
        const hay = `${r.title} ${r.url} ${r.featuredItem?.tag || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const getSortVal = (row: RadarRow): number => {
      switch (sortField) {
        case 'score':
          return row.opportunityScore ?? -1;
        case 'cpm':
          return row.cpmRate ?? -1;
        case 'budget':
          return row.budgetPercent ?? -1;
        case 'velocity':
          return row.avgViewsPerDay ?? -1;
        case 'payout':
          return row.maxPayoutPerClip ?? -1;
      }
    };

    return [...filtered].sort((a, b) => {
      const av = getSortVal(a);
      const bv = getSortVal(b);
      if (av === -1 && bv !== -1) return 1;
      if (bv === -1 && av !== -1) return -1;
      const diff = sortDir === 'desc' ? bv - av : av - bv;
      if (diff !== 0) return diff;
      return a.title.localeCompare(b.title);
    });
  }, [rows, searchQuery, filterMode, sortField, sortDir]);

  const compareRows = useMemo(() => {
    return selectedCompareIds
      .map((id) => rows.find((r) => r.campaign?.id === id))
      .filter((r): r is RadarRow & { campaign: Campaign } => Boolean(r && r.campaign))
      .slice(0, 3);
  }, [selectedCompareIds, rows]);

  const compareWinnerId = useMemo(() => {
    if (compareRows.length < 2) return null;
    const sorted = [...compareRows].sort((a, b) => {
      const scoreDiff = (b.opportunityScore ?? 0) - (a.opportunityScore ?? 0);
      if (scoreDiff !== 0) return scoreDiff;
      return (b.cpmRate ?? 0) - (a.cpmRate ?? 0);
    });
    return sorted[0]?.campaign.id || null;
  }, [compareRows]);

  function handleSort(field: SortField) {
    if (sortField === field) {
      setSortDir((prev) => (prev === 'desc' ? 'asc' : 'desc'));
    } else {
      setSortField(field);
      setSortDir('desc');
    }
  }

  function toggleCompare(campaignId: string) {
    setSelectedCompareIds((prev) => {
      if (prev.includes(campaignId)) {
        const next = prev.filter((id) => id !== campaignId);
        if (next.length < 2) setShowCompareDrawer(false);
        return next;
      }
      if (prev.length >= 3) {
        pushToast({
          kind: 'info',
          title: 'Maximum 3 Campaigns Selected',
          detail: 'Uncheck one campaign before adding another side-by-side column.',
        });
        return prev;
      }
      const next = [...prev, campaignId];
      if (next.length >= 2) {
        setShowCompareDrawer(true);
      }
      return next;
    });
  }

  function renderSortIcon(field: SortField) {
    if (sortField !== field) {
      return <ArrowUpDown className="w-3 h-3 text-zinc-500" strokeWidth={1.75} />;
    }
    return sortDir === 'desc' ? (
      <ArrowDown className="w-3 h-3 text-indigo-400" strokeWidth={1.75} />
    ) : (
      <ArrowUp className="w-3 h-3 text-indigo-400" strokeWidth={1.75} />
    );
  }

  const highestRoiRow = rows.find(
    (r) => r.campaign && r.campaign.id === highestRoiCampaignId
  );

  return (
    <div className="space-y-6 min-w-0">
      {/* Header & Top ROI Highlight */}
      <section className="rounded-xl studio-card p-4 sm:p-6 space-y-5 min-w-0 overflow-hidden">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2.5">
              <Radar className="w-4 h-4 text-emerald-400 shrink-0" strokeWidth={1.75} />
              <h2 className="text-base sm:text-lg font-semibold text-zinc-100 tracking-tight">
                Campaign Arbitrage Radar
              </h2>
              {radarViewMode === 'live' && (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md bg-[#09090B] border border-zinc-800 text-[11px] font-mono-num text-zinc-400">
                  <Clock className="w-3 h-3 text-emerald-400" strokeWidth={1.75} />
                  <span>{syncedRelativeLabel}</span>
                </span>
              )}
            </div>
            <p className="text-xs sm:text-sm text-zinc-400 max-w-2xl">
              {radarViewMode === 'live'
                ? 'Browse live active Content Rewards campaigns automatically ranked by your SLICE Clipper DNA, CPM rate, remaining budget, and allowed platforms.'
                : 'Compare CPM rate, remaining budget, opportunity score, and Top-5 view velocity across campaigns you have analyzed, watched, or loaded from featured briefs.'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {radarViewMode === 'live' ? (
              <button
                type="button"
                disabled={liveRefreshing || liveLoading}
                onClick={() => void loadLiveFeed(true)}
                className="h-9 px-3.5 rounded-lg bg-emerald-500/15 border border-emerald-500/35 text-emerald-300 hover:bg-emerald-500/25 disabled:opacity-50 text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${liveRefreshing ? 'animate-spin' : ''}`}
                  strokeWidth={1.75}
                />
                <span>
                  {liveRefreshing ? 'Scanning Feed...' : 'Scan Live Feed'}
                </span>
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => setShowBatchScanner((v) => !v)}
                  className={`h-9 px-3.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    showBatchScanner
                      ? 'bg-indigo-500 text-white shadow-sm'
                      : 'bg-indigo-500/15 border border-indigo-500/35 text-indigo-300 hover:bg-indigo-500/25'
                  }`}
                >
                  <Layers className="w-3.5 h-3.5" strokeWidth={1.75} />
                  <span>{showBatchScanner ? 'Close Batch Scan' : 'Batch Scan (Multi-URL)'}</span>
                </button>

                {campaigns.length >= 2 && (
                  <button
                    type="button"
                    disabled={selectedCompareIds.length < 2}
                    onClick={() => setShowCompareDrawer((v) => !v)}
                    className={`h-9 px-3.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 ${
                      selectedCompareIds.length >= 2
                        ? showCompareDrawer
                          ? 'bg-indigo-500 text-white cursor-pointer'
                          : 'bg-zinc-100 text-zinc-950 hover:bg-white cursor-pointer shadow-sm'
                        : 'bg-[#18181B] border border-zinc-800 text-zinc-500 cursor-not-allowed'
                    }`}
                  >
                    <Columns3 className="w-3.5 h-3.5" strokeWidth={1.75} />
                    <span>
                      {showCompareDrawer
                        ? 'Hide Comparison'
                        : `Compare (${selectedCompareIds.length}/3)`}
                    </span>
                  </button>
                )}
              </>
            )}
          </div>
        </div>

        {/* Content Rewards Market Pulse & Heatmap (Whop Trends-Inspired) */}
        <div className="rounded-xl bg-[#09090B] border border-zinc-800 overflow-hidden">
          <div className="px-4 py-3 border-b border-zinc-800/80 bg-[#111113] flex items-center justify-between gap-3">
            <div className="flex items-center gap-2 min-w-0">
              <TrendingUp className="w-4 h-4 text-emerald-400 shrink-0" strokeWidth={1.75} />
              <span className="text-xs font-semibold text-zinc-100 truncate">
                Content Rewards Market Pulse &amp; Heatmap
              </span>
              <span className="hidden sm:inline text-[11px] font-mono-num text-zinc-500">
                {liveCampaigns.length.toLocaleString('en-US')} active pools
              </span>
            </div>

            <button
              type="button"
              onClick={() => setMarketPulseOpen((v) => !v)}
              aria-expanded={marketPulseOpen}
              className="h-7 px-2.5 rounded-md bg-[#09090B] border border-zinc-800 hover:border-zinc-700 text-[11px] font-medium text-zinc-300 inline-flex items-center gap-1 cursor-pointer transition-colors whitespace-nowrap shrink-0"
            >
              <span>{marketPulseOpen ? 'Collapse' : 'Expand'}</span>
              {marketPulseOpen ? (
                <ChevronUp className="w-3.5 h-3.5" strokeWidth={1.75} />
              ) : (
                <ChevronDown className="w-3.5 h-3.5" strokeWidth={1.75} />
              )}
            </button>
          </div>

          {marketPulseOpen && (
            <div className="p-4 sm:p-5 space-y-4">
              {/* Full-Width Niche Velocity Header + Glowing Emerald Area Sparkline */}
              <div className="relative rounded-xl bg-[#111113] border border-zinc-800/90 overflow-hidden p-4 sm:p-5">
                <svg
                  viewBox="0 0 600 72"
                  preserveAspectRatio="none"
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-x-0 bottom-0 w-full h-20 opacity-75"
                >
                  <defs>
                    <linearGradient id="radarPulseGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#10B981" stopOpacity="0.28" />
                      <stop offset="100%" stopColor="#10B981" stopOpacity="0.0" />
                    </linearGradient>
                  </defs>
                  <path d={marketPulseStats.sparkPaths.area} fill="url(#radarPulseGrad)" />
                  <path
                    d={marketPulseStats.sparkPaths.line}
                    fill="none"
                    stroke="#34D399"
                    strokeWidth="2"
                  />
                </svg>

                <div className="relative flex flex-col sm:flex-row sm:items-end justify-between gap-4">
                  <div className="space-y-1.5">
                    <div className="text-[11px] font-medium text-zinc-400">
                      Niche Velocity &amp; Liquidity
                    </div>
                    <div className="flex flex-wrap items-center gap-2.5">
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedNicheId('all');
                          setRadarViewMode('live');
                        }}
                        className="text-lg sm:text-xl font-semibold text-zinc-100 tracking-tight inline-flex items-center gap-1 hover:text-white cursor-pointer"
                      >
                        <span>{activeNicheMeta.label}</span>
                        <ChevronRight className="w-4 h-4 text-zinc-500" strokeWidth={1.75} />
                      </button>
                      <span className="font-mono-num text-xs font-semibold text-emerald-400 inline-flex items-center gap-0.5">
                        <span>▲ +</span>
                        <AnimatedNumber
                          value={activeNicheMeta.deltaPct}
                          minimumFractionDigits={1}
                          maximumFractionDigits={1}
                          suffix="%"
                        />
                      </span>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-5 sm:text-right">
                    <div>
                      <div className="text-[10px] font-medium uppercase tracking-wider text-zinc-500">
                        Active Pool Liquidity
                      </div>
                      <div className="text-lg sm:text-xl font-semibold font-mono-num text-zinc-100">
                        <AnimatedNumber
                          value={Math.round(marketPulseStats.totalLiquidity)}
                          prefix="$"
                        />
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] font-medium uppercase tracking-wider text-zinc-500">
                        Avg Market CPM
                      </div>
                      <div className="text-lg sm:text-xl font-semibold font-mono-num text-emerald-400">
                        <AnimatedNumber
                          value={marketPulseStats.avgCpm}
                          prefix="$"
                          minimumFractionDigits={2}
                          maximumFractionDigits={2}
                        />
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              {/* Multi-Row Trending Niches Ticker + Feeling Lucky Auto-Picker */}
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    aria-pressed={selectedNicheId === 'all'}
                    onClick={() => {
                      setSelectedNicheId('all');
                      setRadarViewMode('live');
                    }}
                    className={`h-8 px-3 rounded-lg border text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                      selectedNicheId === 'all'
                        ? 'bg-zinc-100 text-zinc-950 border-zinc-100'
                        : 'bg-[#111113] border-zinc-800 text-zinc-300 hover:border-zinc-700'
                    }`}
                  >
                    All Niches
                  </button>
                  {TRENDING_NICHES.map((niche) => {
                    const active = selectedNicheId === niche.id;
                    return (
                      <button
                        key={niche.id}
                        type="button"
                        aria-pressed={active}
                        onClick={() => {
                          setSelectedNicheId(active ? 'all' : niche.id);
                          setRadarViewMode('live');
                        }}
                        className={`h-8 px-3 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
                          active
                            ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                            : 'bg-[#111113] border-zinc-800 text-zinc-300 hover:border-zinc-700 hover:text-zinc-100'
                        }`}
                      >
                        <span>{niche.label}</span>
                        <span className="font-mono-num text-[11px] text-emerald-400">
                          ▲ +{niche.deltaPct.toFixed(1)}%
                        </span>
                      </button>
                    );
                  })}
                </div>

                <button
                  type="button"
                  disabled={analyzing || liveCampaigns.length === 0}
                  onClick={handleFeelingLuckyPick}
                  className="h-8 px-3.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-zinc-950 text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap shrink-0 self-start lg:self-auto"
                >
                  <Sparkles className="w-3.5 h-3.5" strokeWidth={2} />
                  <span>Feeling Lucky</span>
                </button>
              </div>

              {/* Interactive Color-Coded Campaign Treemap (Market Heatmap) */}
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-zinc-400">
                  <span className="font-medium text-zinc-300">
                    Market Heatmap (Area = Remaining Pool, Click Block to Audit)
                  </span>
                  <div className="flex flex-wrap items-center gap-3">
                    <span className="text-emerald-400">Healthy / High CPM</span>
                    <span className="text-zinc-700">/</span>
                    <span className="text-amber-300">Fast Burn (20-44%)</span>
                    <span className="text-zinc-700">/</span>
                    <span className="text-rose-400">Low Budget (&lt;20%)</span>
                  </div>
                </div>

                {marketPulseStats.treemapItems.length === 0 ? (
                  <div className="rounded-lg bg-[#111113] border border-zinc-800/80 p-6 text-center text-xs text-zinc-500">
                    No active pools match this niche filter yet. Clear the niche filter or scan live campaigns.
                  </div>
                ) : (
                  <div className="grid grid-cols-12 auto-rows-[minmax(92px,auto)] gap-2.5">
                    {marketPulseStats.treemapItems.map((item, idx) => {
                      const poolStatus = getCampaignPoolStatus({
                        budgetRemaining: item.remainingBudget > 0 ? item.remainingBudget : null,
                        budgetRemainingPercent: item.budgetLeftPct > 0 ? item.budgetLeftPct : null,
                      });
                      const toneClasses =
                        poolStatus.tone === 'rose'
                          ? 'bg-rose-500/[0.08] border-rose-500/40 hover:border-rose-400/75 hover:shadow-[0_14px_30px_-12px_rgba(244,63,94,0.35)]'
                          : poolStatus.tone === 'amber'
                          ? 'bg-amber-500/[0.08] border-amber-500/40 hover:border-amber-400/75 hover:shadow-[0_14px_30px_-12px_rgba(245,158,11,0.32)]'
                          : poolStatus.tone === 'emerald'
                          ? 'bg-emerald-500/[0.08] border-emerald-500/40 hover:border-emerald-400/80 hover:shadow-[0_14px_32px_-12px_rgba(16,185,129,0.38)]'
                          : 'bg-zinc-900/60 border-zinc-800 hover:border-zinc-600 hover:shadow-[0_12px_26px_-12px_rgba(255,255,255,0.12)]';
                      const statusColor =
                        poolStatus.tone === 'rose'
                          ? 'text-rose-400'
                          : poolStatus.tone === 'amber'
                          ? 'text-amber-300'
                          : poolStatus.tone === 'emerald'
                          ? 'text-emerald-400'
                          : 'text-zinc-400';

                      return (
                        <button
                          key={`treemap_${item.id}`}
                          type="button"
                          disabled={analyzing}
                          onClick={() => onAnalyzeUrl(item.url)}
                          className={`${getTreemapSpanClass(
                            idx,
                            marketPulseStats.treemapItems.length
                          )} rounded-xl border p-3.5 text-left flex flex-col justify-between gap-2 shadow-[inset_0_1px_0_0_rgba(255,255,255,0.06)] hover:-translate-y-0.5 transition-all duration-200 cursor-pointer disabled:opacity-50 min-w-0 ${toneClasses}`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <span className="text-xs font-semibold text-zinc-100 line-clamp-2 leading-snug">
                              {item.title}
                            </span>
                            <span className={`text-[10px] font-medium shrink-0 ${statusColor}`}>
                              {poolStatus.label}
                            </span>
                          </div>

                          <div className="flex flex-wrap items-baseline justify-between gap-2 text-xs font-mono-num">
                            <span className="font-semibold text-zinc-100">
                              {item.remainingBudget > 0
                                ? `$${Math.round(Number(item.remainingBudget)).toLocaleString('en-US')}`
                                : 'Open Pool'}
                            </span>
                            <span className="text-[11px] text-zinc-300">
                              {item.cpmRate > 0
                                ? `$${Number(item.cpmRate).toLocaleString('en-US', {
                                    minimumFractionDigits: 2,
                                    maximumFractionDigits: 2,
                                  })}/1K`
                                : 'CPM N/A'}
                              {poolStatus.percent !== null ? ` · ${poolStatus.percent}% left` : ''}
                            </span>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Mode Toggle: Live Content Rewards Feed vs My Analyzed & Watched */}
        <div className="flex flex-wrap items-center gap-2 p-1 rounded-xl bg-[#09090B] border border-zinc-800 w-fit max-w-full">
          <button
            type="button"
            onClick={() => setRadarViewMode('live')}
            className={`h-8 px-3.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
              radarViewMode === 'live'
                ? 'bg-[#18181B] text-emerald-300 border border-emerald-500/30 shadow-sm'
                : 'text-zinc-400 hover:text-zinc-200 border border-transparent'
            }`}
          >
            <Sparkles className="w-3.5 h-3.5" strokeWidth={1.75} />
            <span>Live Content Rewards Feed</span>
            {liveCampaigns.length > 0 && (
              <span className="font-mono-num text-[11px] text-zinc-400">
                ({liveCampaigns.length})
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => setRadarViewMode('personal')}
            className={`h-8 px-3.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
              radarViewMode === 'personal'
                ? 'bg-[#18181B] text-zinc-100 border border-zinc-700 shadow-sm'
                : 'text-zinc-400 hover:text-zinc-200 border border-transparent'
            }`}
          >
            <Layers className="w-3.5 h-3.5" strokeWidth={1.75} />
            <span>My Analyzed &amp; Watched</span>
            <span className="font-mono-num text-[11px] text-zinc-400">
              ({rows.length})
            </span>
          </button>
        </div>

        {radarViewMode === 'live' ? (
          <div className="space-y-4">
            {liveCookieNeedsRefresh && (
              <div className="rounded-lg bg-amber-500/10 border border-amber-500/25 px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-amber-200">
                <div className="flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 text-amber-400 shrink-0" strokeWidth={1.75} />
                  <span>
                    Content Rewards session cookie needs refresh — showing cached or saved workspace campaigns. Update your session cookie in Settings to sync live active listings.
                  </span>
                </div>
              </div>
            )}

            {liveError && (
              <div className="rounded-lg bg-rose-500/10 border border-rose-500/25 px-3.5 py-2.5 flex items-center gap-2 text-xs text-rose-300">
                <AlertCircle className="w-4 h-4 shrink-0" strokeWidth={1.75} />
                <span>{liveError}</span>
              </div>
            )}

            {/* Quick Sort & Platform Filter Pills + Search */}
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  {(
                    [
                      { id: 'dna', label: 'Best DNA Fit' },
                      { id: 'cpm', label: 'Highest CPM' },
                      { id: 'budget', label: 'Most Budget Left' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setLiveSortMode(opt.id)}
                      className={`h-8 px-3 rounded-lg text-xs font-medium border transition-colors cursor-pointer whitespace-nowrap ${
                        liveSortMode === opt.id
                          ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                          : 'bg-[#09090B] border-zinc-800 text-zinc-400 hover:text-zinc-200 hover:border-zinc-700'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>

                <span className="hidden sm:inline-block h-4 w-px bg-zinc-800" />

                <div className="flex flex-wrap items-center gap-1.5">
                  {(
                    [
                      { id: 'all', label: 'All' },
                      { id: 'tiktok', label: 'TikTok' },
                      { id: 'youtube', label: 'Shorts' },
                      { id: 'instagram', label: 'Reels' },
                    ] as const
                  ).map((plat) => (
                    <button
                      key={plat.id}
                      type="button"
                      onClick={() => setLivePlatformFilter(plat.id)}
                      className={`h-8 px-2.5 rounded-lg text-xs font-medium border transition-colors cursor-pointer whitespace-nowrap ${
                        livePlatformFilter === plat.id
                          ? 'bg-zinc-100 text-zinc-950 border-zinc-100'
                          : 'bg-[#09090B] border-zinc-800 text-zinc-400 hover:text-zinc-200 hover:border-zinc-700'
                      }`}
                    >
                      {plat.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="relative w-full lg:w-72">
                <Search
                  className="w-4 h-4 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                  strokeWidth={1.75}
                />
                <input
                  type="text"
                  value={liveSearchQuery}
                  onChange={(e) => setLiveSearchQuery(e.target.value)}
                  placeholder="Search live campaigns, niche, or tags..."
                  aria-label="Search live Content Rewards campaigns"
                  className="w-full h-9 pl-9 pr-3 rounded-lg bg-[#09090B] border border-zinc-800 focus:border-zinc-500 focus:outline-none text-xs text-zinc-100 placeholder:text-zinc-600 transition-colors"
                />
              </div>
            </div>

            {liveLoading && liveCampaigns.length === 0 ? (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                {[0, 1, 2, 3].map((idx) => (
                  <div
                    key={idx}
                    className="rounded-xl bg-[#09090B] border border-zinc-800/80 p-4 space-y-3 animate-pulse"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="h-4 w-28 rounded bg-zinc-800" />
                      <div className="h-5 w-24 rounded bg-zinc-800" />
                    </div>
                    <div className="h-5 w-3/4 rounded bg-zinc-800" />
                    <div className="h-3 w-full rounded bg-zinc-900" />
                    <div className="flex items-center justify-between pt-2">
                      <div className="h-7 w-28 rounded bg-zinc-800" />
                      <div className="h-8 w-28 rounded bg-zinc-800" />
                    </div>
                  </div>
                ))}
              </div>
            ) : scoredLiveCampaigns.length === 0 ? (
              <div className="rounded-lg bg-[#09090B] border border-zinc-800/80 p-8 text-center space-y-2">
                <p className="text-xs sm:text-sm font-medium text-zinc-300">
                  {liveCampaigns.length === 0
                    ? 'No live active campaigns discovered yet.'
                    : 'No discovered campaigns match your current platform filter or search query.'}
                </p>
                <p className="text-xs text-zinc-500">
                  Click Scan Live Feed to pull active opportunities from Content Rewards or switch to My Analyzed &amp; Watched.
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {scoredLiveCampaigns.map(({ item, slug, dnaMatch, isWatched }) => {
                  const platforms =
                    Array.isArray(item.allowedPlatforms) && item.allowedPlatforms.length > 0
                      ? item.allowedPlatforms
                      : (['tiktok', 'youtube', 'instagram'] as AllowedPlatform[]);
                  const hasCpm = typeof item.cpmRate === 'number' && item.cpmRate > 0;
                  const estTenKUsd = hasCpm ? Number(item.cpmRate) * 10 : null;
                  const hasBudget =
                    typeof item.remainingBudget === 'number' && item.remainingBudget > 0;
                  const monogram = getCampaignMonogram(item.title);
                  const dnaToneClass =
                    dnaMatch.score >= 78
                      ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-300'
                      : dnaMatch.score >= 62
                      ? 'bg-indigo-500/15 border-indigo-500/35 text-indigo-300'
                      : 'bg-zinc-900 border-zinc-700 text-zinc-300';

                  return (
                    <div
                      key={item.id}
                      className="rounded-xl bg-[#09090B] border border-zinc-800 hover:border-emerald-500/35 hover:-translate-y-0.5 hover:shadow-[0_14px_30px_-14px_rgba(16,185,129,0.22)] overflow-hidden flex flex-col justify-between transition-all duration-200"
                    >
                      <div>
                        {/* Subtle Dark Header Strip + Top-Right Watch & DNA Match */}
                        <div className="h-14 bg-gradient-to-r from-[#16161B] via-[#121216] to-[#0D0D10] border-b border-zinc-800/80 px-4 pt-3 flex items-start justify-end gap-1.5">
                          <span
                            className={`inline-flex items-center px-2 py-0.5 rounded-md border text-[11px] font-mono-num font-semibold ${dnaToneClass}`}
                          >
                            {dnaMatch.score}% DNA Match
                          </span>
                          <button
                            type="button"
                            disabled={watchBusySlug === slug}
                            onClick={() => void handleToggleLiveWatch(item)}
                            aria-label={isWatched ? `Stop watching ${item.title}` : `Watch ${item.title}`}
                            aria-pressed={isWatched}
                            className={`h-6 px-2.5 rounded-md border text-[11px] font-medium inline-flex items-center gap-1 transition-colors cursor-pointer shrink-0 ${
                              isWatched
                                ? 'bg-amber-500/15 border-amber-500/35 text-amber-300'
                                : 'bg-[#09090B] border-zinc-800 text-zinc-400 hover:text-zinc-200 hover:border-zinc-700'
                            }`}
                          >
                            {watchBusySlug === slug ? (
                              <Loader2 className="w-3 h-3 animate-spin" strokeWidth={1.75} />
                            ) : (
                              <Star
                                className={`w-3 h-3 ${isWatched ? 'fill-amber-400 text-amber-400' : ''}`}
                                strokeWidth={1.75}
                              />
                            )}
                            <span>{isWatched ? 'Watched' : 'Watch'}</span>
                          </button>
                        </div>

                        {/* Overlapping Square Monogram + Card Body */}
                        <div className="px-4 pb-4 space-y-3">
                          <div className="flex items-end justify-between gap-2 -mt-5">
                            <div className="w-10 h-10 rounded-xl bg-[#111113] border border-zinc-700 shadow-md flex items-center justify-center font-semibold text-xs text-zinc-100 shrink-0">
                              {monogram}
                            </div>
                            <div className="flex items-center gap-2 text-[11px] text-zinc-400 pb-0.5">
                              <span>{item.categoryTag || 'Creator Clips'}</span>
                              {item.aiBanned && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span className="text-rose-300 font-medium">No AI</span>
                                </>
                              )}
                            </div>
                          </div>

                          <div className="space-y-1">
                            <h3 className="text-sm font-semibold text-zinc-100 leading-snug line-clamp-2">
                              {item.title}
                            </h3>
                            {item.summary && (
                              <p className="text-xs text-zinc-400 line-clamp-2 leading-relaxed">
                                {item.summary}
                              </p>
                            )}
                          </div>

                          <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-zinc-400">
                            <span>{platforms.map(formatPlatformPillLabel).join(' · ')}</span>
                            {hasBudget && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="font-mono-num text-zinc-300">
                                  ${Math.round(Number(item.remainingBudget)).toLocaleString('en-US')} left
                                  {item.budgetLeftPct > 0 ? ` (${item.budgetLeftPct}%)` : ''}
                                </span>
                              </>
                            )}
                            {item.startDateCutoff && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="font-mono-num text-zinc-500">
                                  Since {item.startDateCutoff}
                                </span>
                              </>
                            )}
                          </div>

                          {item.budgetLeftPct > 0 && (
                            <div className="h-1 w-full rounded-full bg-zinc-900 overflow-hidden">
                              <div
                                className={`h-full rounded-full transition-all ${
                                  item.budgetLeftPct < 20
                                    ? 'bg-rose-500'
                                    : item.budgetLeftPct < 45
                                    ? 'bg-amber-400'
                                    : 'bg-emerald-500'
                                }`}
                                style={{ width: `${Math.max(4, Math.min(100, item.budgetLeftPct))}%` }}
                              />
                            </div>
                          )}
                        </div>
                      </div>

                      {/* Whop-Style 2-Column Metric Footer + Audit Brief CTA */}
                      <div className="border-t border-zinc-800/80 bg-[#0D0D10]">
                        <div className="grid grid-cols-2 divide-x divide-zinc-800/80 border-b border-zinc-800/80">
                          <div className="px-4 py-2.5">
                            <div className="text-[10px] uppercase tracking-wider text-zinc-500 font-medium">
                              CPM Rate
                            </div>
                            <div className="font-mono-num text-xs font-semibold text-emerald-400 mt-0.5">
                              {hasCpm
                                ? `$${Number(item.cpmRate).toLocaleString('en-US', {
                                    minimumFractionDigits: 2,
                                    maximumFractionDigits: 2,
                                  })} / 1K`
                                : 'Unstated'}
                            </div>
                          </div>

                          <div className="px-4 py-2.5">
                            <div className="text-[10px] uppercase tracking-wider text-zinc-500 font-medium">
                              Est. 10K-View Payout
                            </div>
                            <div className="font-mono-num text-xs font-semibold text-zinc-100 mt-0.5">
                              {estTenKUsd !== null
                                ? `$${estTenKUsd.toLocaleString('en-US', {
                                    minimumFractionDigits: 2,
                                    maximumFractionDigits: 2,
                                  })}`
                                : 'Varies'}
                            </div>
                          </div>
                        </div>

                        <div className="px-4 py-3">
                          <button
                            type="button"
                            disabled={analyzing}
                            onClick={() => onAnalyzeUrl(item.url)}
                            className="w-full h-9 px-3.5 rounded-lg bg-zinc-100 text-zinc-950 hover:bg-white disabled:opacity-50 text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap"
                          >
                            {analyzing ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" strokeWidth={1.75} />
                            ) : null}
                            <span>Audit Brief</span>
                            <ArrowRight className="w-3.5 h-3.5" strokeWidth={1.75} />
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        ) : (
          <div className="space-y-5">

        {/* Inline Multi-URL Batch Scanner */}
        {showBatchScanner && (
          <div className="rounded-xl bg-[#0D0D10] border border-zinc-800 p-4 sm:p-5 space-y-4">
            <form onSubmit={handleRunBatchScan} className="space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <h3 className="text-xs sm:text-sm font-semibold text-zinc-100">
                    Multi-Campaign Batch ROI Scanner
                  </h3>
                  <p className="text-xs text-zinc-400">
                    Paste up to 6 Content Rewards campaign URLs (one per line or comma-separated) to scan and rank them by Opportunity Score.
                  </p>
                </div>
                <span className="text-[11px] font-mono-num text-zinc-400 whitespace-nowrap">
                  {parsedBatchUrls.length}/6 URLs ready
                </span>
              </div>

              <textarea
                value={batchUrlsText}
                onChange={(e) => setBatchUrlsText(e.target.value)}
                rows={4}
                placeholder={`https://contentrewards.com/c/campaigns/campaign-one\nhttps://contentrewards.com/c/campaigns/campaign-two`}
                className="w-full rounded-lg bg-[#111113] border border-zinc-800 px-3 py-2.5 text-xs text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-indigo-500/60 font-mono-num"
              />

              {batchError && (
                <div className="rounded-lg bg-rose-500/10 border border-rose-500/25 px-3 py-2 text-xs text-rose-300 flex items-center gap-2">
                  <AlertCircle className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} />
                  <span>{batchError}</span>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] text-zinc-500">
                  Freshly cached briefs (&lt;6h) resolve instantly; new URLs are audited in parallel.
                </span>
                <button
                  type="submit"
                  disabled={parsedBatchUrls.length === 0 || batchScanning}
                  className="h-9 px-4 rounded-lg bg-zinc-100 text-zinc-950 hover:bg-white disabled:opacity-50 disabled:cursor-not-allowed text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                >
                  {batchScanning ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" strokeWidth={1.75} />
                      <span>Scanning {parsedBatchUrls.length} Campaign(s)...</span>
                    </>
                  ) : (
                    <>
                      <Layers className="w-3.5 h-3.5" strokeWidth={1.75} />
                      <span>Run Batch Scan</span>
                    </>
                  )}
                </button>
              </div>
            </form>

            {batchResult && (
              <div className="pt-3 border-t border-zinc-800/80 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-medium text-zinc-200">
                    Ranked Batch Results ({batchResult.items.length} scanned)
                  </span>
                  <span className="text-[11px] text-zinc-500">
                    Sorted descending by ROI Opportunity Score
                  </span>
                </div>

                {batchResult.items.length === 0 ? (
                  <p className="text-xs text-zinc-400">
                    No valid campaigns could be extracted from those URLs.
                  </p>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    {batchResult.items.map((item, idx) => (
                      <TiltSpotlightCard
                        key={item.campaign.id}
                        tone={item.isTopRoiPick ? 'emerald' : 'indigo'}
                        className={`rounded-lg p-3.5 border ${
                          item.isTopRoiPick
                            ? 'bg-emerald-500/[0.06] border-emerald-500/30'
                            : 'bg-[#111113] border-zinc-800'
                        }`}
                      >
                        <div className="h-full flex flex-col justify-between gap-3">
                          <div className="flex items-start justify-between gap-3">
                            <div className="space-y-1.5 min-w-0 flex-1">
                              <span className="text-[11px] font-mono-num text-zinc-400">
                                #{idx + 1}
                                {item.isTopRoiPick ? ' · Top ROI Pick' : ''}
                              </span>
                              <div className="text-xs sm:text-sm font-semibold text-zinc-100 truncate">
                                {item.campaign.title}
                              </div>
                              <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] text-zinc-400 font-mono-num">
                                <span className="text-emerald-400">
                                  {typeof item.campaign.cpmRate === 'number' && item.campaign.cpmRate > 0 ? (
                                    <AnimatedNumber
                                      value={item.campaign.cpmRate}
                                      prefix="$"
                                      suffix=" / 1K"
                                      minimumFractionDigits={2}
                                      maximumFractionDigits={2}
                                    />
                                  ) : (
                                    'CPM unstated'
                                  )}
                                </span>
                                {(() => {
                                  const pool = getCampaignPoolStatus({
                                    budgetRemaining: item.campaign.budgetRemaining,
                                    budgetRemainingPercent: item.campaign.budgetRemainingPercent,
                                    totalBudget: item.campaign.totalBudget,
                                  });
                                  return pool.percent !== null || pool.remainingUsd !== null ? (
                                    <span>{pool.label}</span>
                                  ) : null;
                                })()}
                                {typeof item.estimatedHoursToEmpty === 'number' && (
                                  <span>~{item.estimatedHoursToEmpty}h runway</span>
                                )}
                                {item.channelFitTier && (
                                  <span className="text-indigo-300">{item.channelFitTier}</span>
                                )}
                              </div>
                            </div>

                            <RadialScoreRing
                              score={item.opportunityScore}
                              max={100}
                              size={46}
                              strokeWidth={4}
                              valueClassName="text-[11px] font-semibold"
                            />
                          </div>

                          <div className="flex items-center justify-end">
                            <button
                              type="button"
                              onClick={() => onOpenBrief(item.campaign)}
                              className="h-8 px-3 rounded-lg bg-zinc-100 text-zinc-950 hover:bg-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                            >
                              <span>Open Brief</span>
                            </button>
                          </div>
                        </div>
                      </TiltSpotlightCard>
                    ))}
                  </div>
                )}

                {batchResult.errors && batchResult.errors.length > 0 && (
                  <div className="rounded-lg bg-amber-500/10 border border-amber-500/25 p-3 space-y-1">
                    <div className="text-[11px] font-medium text-amber-300">
                      Skipped URLs ({batchResult.errors.length})
                    </div>
                    {batchResult.errors.map((errItem) => (
                      <div key={errItem.url} className="text-[11px] text-zinc-400 truncate">
                        {errItem.url}: {errItem.error}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* Highest ROI Callout Strip */}
        {highestRoiRow && highestRoiRow.campaign && (
          <TiltSpotlightCard
            tone="emerald"
            className="rounded-lg bg-emerald-500/[0.06] border border-emerald-500/25 px-4 py-3"
          >
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-3.5 min-w-0">
                <RadialScoreRing
                  score={highestRoiRow.opportunityScore ?? 0}
                  max={100}
                  size={46}
                  strokeWidth={4}
                  valueClassName="text-[11px] font-semibold"
                />
                <div className="flex flex-wrap items-center gap-2 text-xs min-w-0">
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-500/15 border border-emerald-500/30 text-[11px] font-medium text-emerald-400">
                    <Award className="w-3.5 h-3.5" strokeWidth={1.75} />
                    <span>Highest ROI Pick</span>
                  </span>
                  <span className="font-semibold text-zinc-100 truncate">
                    {highestRoiRow.title}
                  </span>
                  <span className="text-zinc-500">&middot;</span>
                  <span className="font-mono-num text-emerald-400 font-medium">
                    {highestRoiRow.cpmDisplay}
                  </span>
                  {(() => {
                    const pool = getCampaignPoolStatus({
                      budgetRemaining: highestRoiRow.budgetRemaining,
                      budgetRemainingPercent: highestRoiRow.budgetPercent,
                      totalBudget: highestRoiRow.campaign?.totalBudget,
                    });
                    if (pool.percent === null && pool.remainingUsd === null) return null;
                    return (
                      <>
                        <span className="text-zinc-500">&middot;</span>
                        <span className="font-mono-num text-zinc-300">{pool.label}</span>
                      </>
                    );
                  })()}
                </div>
              </div>

              <button
                type="button"
                onClick={() => onOpenBrief(highestRoiRow.campaign!)}
                className="h-8 px-3 rounded-lg bg-zinc-100 text-zinc-950 hover:bg-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 self-start sm:self-auto transition-colors"
              >
                <span>Open Brief</span>
              </button>
            </div>
          </TiltSpotlightCard>
        )}

        {/* Filter & Search Bar */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: 'all', label: `All (${rows.length})` },
                { id: 'analyzed', label: `Analyzed (${campaigns.length})` },
                {
                  id: 'watched',
                  label: `Watched (${rows.filter((r) => r.isWatched).length})`,
                },
                {
                  id: 'featured',
                  label: `Featured (${rows.filter((r) => r.isFeatured).length})`,
                },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilterMode(tab.id)}
                className={`h-8 px-3 rounded-lg text-xs font-medium border transition-colors cursor-pointer whitespace-nowrap ${
                  filterMode === tab.id
                    ? 'bg-zinc-100 text-zinc-950 border-zinc-100'
                    : 'bg-[#09090B] border-zinc-800 text-zinc-400 hover:text-zinc-200 hover:border-zinc-700'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="relative w-full sm:w-72">
            <Search
              className="w-4 h-4 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
              strokeWidth={1.75}
            />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filter campaigns or tags..."
              aria-label="Filter radar campaigns"
              className="w-full h-9 pl-9 pr-3 rounded-lg bg-[#09090B] border border-zinc-800 focus:border-zinc-500 focus:outline-none text-xs text-zinc-100 placeholder:text-zinc-600 transition-colors"
            />
          </div>
        </div>

        {/* Side-by-Side Comparison Matrix (2-3 Selected Analyzed Campaigns) */}
        {showCompareDrawer && compareRows.length >= 2 && (
          <div className="rounded-xl bg-[#09090B] border border-zinc-800 overflow-hidden animate-studio-enter">
            <div className="px-4 py-3 border-b border-zinc-800/80 bg-[#111113] flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-xs font-semibold text-zinc-100">
                <Columns3 className="w-4 h-4 text-indigo-400" strokeWidth={1.75} />
                <span>Side-by-Side Brief Comparison ({compareRows.length} Selected)</span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setSelectedCompareIds([]);
                    setShowCompareDrawer(false);
                  }}
                  className="text-[11px] font-medium text-zinc-400 hover:text-zinc-200 cursor-pointer"
                >
                  Clear
                </button>
                <button
                  type="button"
                  onClick={() => setShowCompareDrawer(false)}
                  aria-label="Close comparison drawer"
                  className="p-1 rounded-md text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800 cursor-pointer"
                >
                  <X className="w-4 h-4" strokeWidth={1.75} />
                </button>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-zinc-800/80 bg-[#09090B]">
                    <th className="py-3 px-4 font-medium text-zinc-400 w-44">
                      Rule &amp; Payout Metric
                    </th>
                    {compareRows.map((row) => {
                      const isWinner = row.campaign.id === compareWinnerId;
                      return (
                        <th
                          key={row.campaign.id}
                          className={`py-3 px-4 font-semibold align-top min-w-[200px] ${
                            isWinner ? 'bg-emerald-500/[0.04]' : ''
                          }`}
                        >
                          <div className="space-y-1.5">
                            {isWinner && (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-500/10 border border-emerald-500/25 text-[10px] font-medium text-emerald-400">
                                <Award className="w-3 h-3" strokeWidth={1.75} />
                                <span>Highest ROI Pick</span>
                              </span>
                            )}
                            <div className="text-zinc-100 truncate max-w-[240px]">
                              {row.title}
                            </div>
                          </div>
                        </th>
                      );
                    })}
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-800/70">
                  <tr>
                    <td className="py-2.5 px-4 text-zinc-400 font-medium">CPM Rate</td>
                    {compareRows.map((row) => (
                      <td
                        key={row.campaign.id}
                        className={`py-2.5 px-4 font-mono-num font-semibold text-emerald-400 ${
                          row.campaign.id === compareWinnerId ? 'bg-emerald-500/[0.04]' : ''
                        }`}
                      >
                        {row.cpmDisplay}
                      </td>
                    ))}
                  </tr>
                  <tr>
                    <td className="py-2.5 px-4 text-zinc-400 font-medium">Max Payout / Clip</td>
                    {compareRows.map((row) => (
                      <td
                        key={row.campaign.id}
                        className={`py-2.5 px-4 font-mono-num text-zinc-200 ${
                          row.campaign.id === compareWinnerId ? 'bg-emerald-500/[0.04]' : ''
                        }`}
                      >
                        {row.maxPayoutPerClip && row.maxPayoutPerClip > 0
                          ? `$${Number(row.maxPayoutPerClip).toLocaleString('en-US')}`
                          : 'Uncapped'}
                      </td>
                    ))}
                  </tr>
                  <tr>
                    <td className="py-2.5 px-4 text-zinc-400 font-medium">Remaining Budget</td>
                    {compareRows.map((row) => {
                      const pool = getCampaignPoolStatus({
                        budgetRemaining: row.budgetRemaining,
                        budgetRemainingPercent: row.budgetPercent,
                        totalBudget: row.campaign.totalBudget,
                      });
                      return (
                        <td
                          key={row.campaign.id}
                          className={`py-2.5 px-4 font-mono-num text-zinc-200 ${
                            row.campaign.id === compareWinnerId ? 'bg-emerald-500/[0.04]' : ''
                          }`}
                        >
                          {pool.label}
                          {pool.remainingUsd !== null
                            ? ` ($${pool.remainingUsd.toLocaleString('en-US')})`
                            : ''}
                        </td>
                      );
                    })}
                  </tr>
                  <tr>
                    <td className="py-2.5 px-4 text-zinc-400 font-medium">Opportunity Score</td>
                    {compareRows.map((row) => (
                      <td
                        key={row.campaign.id}
                        className={`py-2.5 px-4 font-mono-num font-semibold ${
                          row.campaign.id === compareWinnerId
                            ? 'bg-emerald-500/[0.04] text-emerald-400'
                            : 'text-zinc-100'
                        }`}
                      >
                        {row.opportunityScore ?? '--'} / 100
                      </td>
                    ))}
                  </tr>
                  <tr>
                    <td className="py-2.5 px-4 text-zinc-400 font-medium">Top-5 Avg Views/Day</td>
                    {compareRows.map((row) => (
                      <td
                        key={row.campaign.id}
                        className={`py-2.5 px-4 font-mono-num text-zinc-200 ${
                          row.campaign.id === compareWinnerId ? 'bg-emerald-500/[0.04]' : ''
                        }`}
                      >
                        {row.avgViewsPerDay !== null
                          ? `${Number(row.avgViewsPerDay).toLocaleString('en-US')} / day`
                          : '--'}
                      </td>
                    ))}
                  </tr>
                  <tr>
                    <td className="py-2.5 px-4 text-zinc-400 font-medium align-top">
                      Mandatory Hashtags
                    </td>
                    {compareRows.map((row) => {
                      const tags =
                        row.campaign.adminOverrideHashtags &&
                        row.campaign.adminOverrideHashtags.length > 0
                          ? row.campaign.adminOverrideHashtags
                          : row.campaign.rules?.mandatoryHashtags || [];
                      return (
                        <td
                          key={row.campaign.id}
                          className={`py-2.5 px-4 align-top ${
                            row.campaign.id === compareWinnerId ? 'bg-emerald-500/[0.04]' : ''
                          }`}
                        >
                          {tags.length > 0 ? (
                            <div className="flex flex-wrap gap-1">
                              {tags.slice(0, 6).map((t) => (
                                <span
                                  key={t}
                                  className="px-1.5 py-0.5 rounded bg-zinc-900 border border-zinc-800 font-code text-[11px] text-indigo-300"
                                >
                                  {t}
                                </span>
                              ))}
                              {tags.length > 6 && (
                                <span className="text-[11px] text-zinc-500">
                                  +{tags.length - 6} more
                                </span>
                              )}
                            </div>
                          ) : (
                            <span className="text-zinc-500">None specified</span>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                  <tr>
                    <td className="py-2.5 px-4 text-zinc-400 font-medium align-top">
                      Bio Requirement
                    </td>
                    {compareRows.map((row) => {
                      const bioReq = resolveCampaignBioRequirement(row.campaign);
                      return (
                        <td
                          key={row.campaign.id}
                          className={`py-2.5 px-4 align-top ${
                            row.campaign.id === compareWinnerId ? 'bg-emerald-500/[0.04]' : ''
                          }`}
                        >
                          {bioReq.mode === 'url' ? (
                            <div className="font-code text-[11px] text-amber-300 break-all">
                              {bioReq.bioUrl || bioReq.badgeLabel}
                            </div>
                          ) : bioReq.mode === 'mention' ? (
                            <div className="font-code text-[11px] text-amber-300 break-all">
                              {bioReq.bioMentions.join(' ')}
                            </div>
                          ) : bioReq.mode === 'text' ? (
                            <div className="font-code text-[11px] text-amber-300 break-all">
                              {bioReq.bioText}
                            </div>
                          ) : (
                            <span className="text-zinc-500">{bioReq.badgeLabel}</span>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                  <tr>
                    <td className="py-2.5 px-4 text-zinc-400 font-medium">AI Footage Policy</td>
                    {compareRows.map((row) => (
                      <td
                        key={row.campaign.id}
                        className={`py-2.5 px-4 ${
                          row.campaign.id === compareWinnerId ? 'bg-emerald-500/[0.04]' : ''
                        }`}
                      >
                        <span
                          className={`px-2 py-0.5 rounded-md text-[11px] font-medium border ${
                            row.campaign.rules?.aiBanned
                              ? 'bg-rose-500/10 border-rose-500/20 text-rose-300'
                              : 'bg-zinc-900 border-zinc-800 text-zinc-300'
                          }`}
                        >
                          {row.campaign.rules?.aiBanned
                            ? 'Original Footage Only (No AI)'
                            : `${row.rulesCount ?? 0} total rules`}
                        </span>
                      </td>
                    ))}
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* Arbitrage Matrix Table */}
        {filteredAndSortedRows.length === 0 ? (
          <div className="rounded-lg bg-[#09090B] border border-zinc-800/80 p-8 text-center space-y-2">
            <p className="text-xs sm:text-sm font-medium text-zinc-300">
              {rows.length === 0
                ? 'Analyze a Content Rewards campaign URL above to populate your arbitrage matrix.'
                : 'No campaigns match your current search or filter.'}
            </p>
            <p className="text-xs text-zinc-500">
              Analyzed, watched, and featured briefs automatically appear here so you can rank CPM, budget left, and view velocity side by side.
            </p>
          </div>
        ) : (
          <div className="rounded-lg bg-[#09090B] border border-zinc-800/80 overflow-x-auto max-w-full">
            <table className="w-full min-w-[760px] text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-zinc-800/80 bg-[#111113]/60 text-zinc-400">
                  <th className="py-3 px-3 w-9 text-center font-medium">
                    <span className="sr-only">Compare</span>
                  </th>
                  <th className="py-3 px-3 font-medium min-w-[220px]">Campaign</th>
                  <th className="py-3 px-3 font-medium whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => handleSort('cpm')}
                      className="inline-flex items-center gap-1 hover:text-zinc-100 cursor-pointer"
                    >
                      <span>CPM Rate</span>
                      {renderSortIcon('cpm')}
                    </button>
                  </th>
                  <th className="py-3 px-3 font-medium whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => handleSort('budget')}
                      className="inline-flex items-center gap-1 hover:text-zinc-100 cursor-pointer"
                    >
                      <span>Budget Left</span>
                      {renderSortIcon('budget')}
                    </button>
                  </th>
                  <th className="py-3 px-3 font-medium whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => handleSort('score')}
                      className="inline-flex items-center gap-1 hover:text-zinc-100 cursor-pointer"
                    >
                      <span>Opp. Score</span>
                      {renderSortIcon('score')}
                    </button>
                  </th>
                  <th className="py-3 px-3 font-medium whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => handleSort('velocity')}
                      className="inline-flex items-center gap-1 hover:text-zinc-100 cursor-pointer"
                    >
                      <span>Top-5 Views/Day</span>
                      {renderSortIcon('velocity')}
                    </button>
                  </th>
                  <th className="py-3 px-3 font-medium whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => handleSort('payout')}
                      className="inline-flex items-center gap-1 hover:text-zinc-100 cursor-pointer"
                    >
                      <span>Max/Clip</span>
                      {renderSortIcon('payout')}
                    </button>
                  </th>
                  <th className="py-3 px-3 font-medium text-right whitespace-nowrap">
                    Action
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-800/70">
                {filteredAndSortedRows.map((row) => {
                  const isHighestRoi =
                    Boolean(row.campaign && row.campaign.id === highestRoiCampaignId);
                  const isSelectedCompare = Boolean(
                    row.campaign && selectedCompareIds.includes(row.campaign.id)
                  );
                  return (
                    <tr
                      key={row.key}
                      className={`transition-colors hover:bg-[#151518] ${
                        isHighestRoi ? 'bg-emerald-500/[0.03]' : ''
                      }`}
                    >
                      <td className="py-3 px-3 text-center align-middle">
                        {row.campaign ? (
                          <button
                            type="button"
                            onClick={() => toggleCompare(row.campaign!.id)}
                            aria-label={`Select ${row.title} to compare`}
                            aria-pressed={isSelectedCompare}
                            title="Select 2-3 campaigns to compare side by side"
                            className="text-zinc-500 hover:text-zinc-100 cursor-pointer inline-flex items-center justify-center"
                          >
                            {isSelectedCompare ? (
                              <CheckSquare
                                className="w-4 h-4 text-indigo-400"
                                strokeWidth={1.75}
                              />
                            ) : (
                              <Square className="w-4 h-4" strokeWidth={1.75} />
                            )}
                          </button>
                        ) : (
                          <span className="text-zinc-700" title="Analyze brief first to compare rules">
                            --
                          </span>
                        )}
                      </td>

                      <td className="py-3 px-3 align-middle">
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-medium text-zinc-100">
                              {row.title}
                            </span>
                            {isHighestRoi && (
                              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/30 text-[10px] font-medium text-emerald-400">
                                <Award className="w-3 h-3" strokeWidth={1.75} />
                                <span>Highest ROI Pick</span>
                              </span>
                            )}
                            {row.isActive && (
                              <span className="px-1.5 py-0.5 rounded bg-indigo-500/15 border border-indigo-500/25 text-[10px] font-medium text-indigo-300">
                                Active
                              </span>
                            )}
                            {row.isWatched && (
                              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-amber-500/10 border border-amber-500/25 text-[10px] font-medium text-amber-300">
                                <Bell className="w-2.5 h-2.5" strokeWidth={1.75} />
                                <span>Watched</span>
                              </span>
                            )}
                            {row.isFeatured && (
                              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-zinc-800 text-[10px] font-medium text-zinc-300">
                                <Flame className="w-2.5 h-2.5 text-amber-400" strokeWidth={1.75} />
                                <span>{row.featuredItem?.tag || 'Featured'}</span>
                              </span>
                            )}
                          </div>
                          <a
                            href={row.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-[11px] font-code text-zinc-500 hover:text-zinc-300 truncate max-w-[280px]"
                          >
                            <span className="truncate">{row.url}</span>
                            <ExternalLink className="w-2.5 h-2.5 shrink-0" strokeWidth={1.75} />
                          </a>
                        </div>
                      </td>

                      <td className="py-3 px-3 align-middle font-mono-num font-semibold text-emerald-400 whitespace-nowrap">
                        {row.cpmDisplay}
                      </td>

                      <td className="py-3 px-3 align-middle font-mono-num whitespace-nowrap">
                        {row.campaign ? (() => {
                          const pool = getCampaignPoolStatus({
                            budgetRemaining: row.budgetRemaining,
                            budgetRemainingPercent: row.budgetPercent,
                            totalBudget: row.campaign.totalBudget,
                          });
                          return (
                            <div className="space-y-1">
                              <span
                                className={
                                  pool.tone === 'rose'
                                    ? 'text-rose-400 font-medium'
                                    : pool.tone === 'amber'
                                    ? 'text-amber-300'
                                    : pool.tone === 'emerald'
                                    ? 'text-emerald-400'
                                    : 'text-zinc-400'
                                }
                              >
                                {pool.label}
                              </span>
                              {pool.remainingUsd !== null && (
                                <div className="text-[10px] text-zinc-500">
                                  ${pool.remainingUsd.toLocaleString('en-US')} left
                                </div>
                              )}
                            </div>
                          );
                        })() : (
                          <span className="text-zinc-500">Analyze brief</span>
                        )}
                      </td>

                      <td className="py-3 px-3 align-middle font-mono-num whitespace-nowrap">
                        {row.opportunityScore !== null ? (
                          <div className="flex items-center gap-2">
                            <span
                              className={`font-semibold ${
                                row.opportunityScore >= 70
                                  ? 'text-emerald-400'
                                  : row.opportunityScore >= 45
                                  ? 'text-zinc-100'
                                  : 'text-amber-300'
                              }`}
                            >
                              {row.opportunityScore}/100
                            </span>
                          </div>
                        ) : (
                          <span className="text-zinc-500">--</span>
                        )}
                      </td>

                      <td className="py-3 px-3 align-middle font-mono-num text-zinc-200 whitespace-nowrap">
                        {row.avgViewsPerDay !== null
                          ? `${Number(row.avgViewsPerDay).toLocaleString('en-US')}/d`
                          : '--'}
                      </td>

                      <td className="py-3 px-3 align-middle font-mono-num text-zinc-300 whitespace-nowrap">
                        {row.maxPayoutPerClip !== null
                          ? row.maxPayoutPerClip > 0
                            ? `$${Number(row.maxPayoutPerClip).toLocaleString('en-US')}`
                            : 'Uncapped'
                          : '--'}
                      </td>

                      <td className="py-3 px-3 align-middle text-right whitespace-nowrap">
                        {row.campaign ? (
                          <button
                            type="button"
                            onClick={() => onOpenBrief(row.campaign!)}
                            className="h-8 px-3 rounded-lg bg-zinc-100 text-zinc-950 hover:bg-white text-xs font-medium shadow-sm cursor-pointer transition-colors"
                          >
                            Open Brief
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled={analyzing}
                            onClick={() => onAnalyzeUrl(row.url)}
                            className="h-8 px-3 rounded-lg bg-[#18181B] border border-zinc-700 hover:border-zinc-500 hover:bg-zinc-800 disabled:opacity-50 text-xs font-medium text-zinc-100 inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                          >
                            {analyzing && <Loader2 className="w-3 h-3 animate-spin" />}
                            <span>Analyze Brief</span>
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
          </div>
        )}
      </section>
    </div>
  );
}

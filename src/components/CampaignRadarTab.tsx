import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Award,
  Bell,
  CheckSquare,
  Columns3,
  ExternalLink,
  Flame,
  Layers,
  Loader2,
  Radar,
  Search,
  Square,
  X,
} from 'lucide-react';
import type {
  BatchScanResponse,
  Campaign,
  FeaturedCampaignItem,
} from '../../shared/types';
import {
  computeCampaignRulesCount,
  computeEnhancedOpportunityScore,
  normalizeCampaignSlug,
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
  analyzing: boolean;
  onOpenBrief: (campaign: Campaign) => void;
  onAnalyzeUrl: (url: string) => void;
  onBatchCampaignsAnalyzed?: (campaigns: Campaign[]) => void;
}

type SortField = 'score' | 'cpm' | 'budget' | 'velocity' | 'payout';
type RadarFilter = 'all' | 'analyzed' | 'watched' | 'featured';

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

export function CampaignRadarTab({
  campaigns,
  featuredCampaigns,
  activeCampaign,
  watchedSlugs,
  analyzing,
  onOpenBrief,
  onAnalyzeUrl,
  onBatchCampaignsAnalyzed,
}: CampaignRadarTabProps) {
  const { pushToast } = useToast();
  const [searchQuery, setSearchQuery] = useState('');
  const [filterMode, setFilterMode] = useState<RadarFilter>('all');
  const [sortField, setSortField] = useState<SortField>('score');
  const [sortDir, setSortDir] = useState<'desc' | 'asc'>('desc');
  const [selectedCompareIds, setSelectedCompareIds] = useState<string[]>([]);
  const [showCompareDrawer, setShowCompareDrawer] = useState(false);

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
    <div className="space-y-6">
      {/* Header & Top ROI Highlight */}
      <section className="rounded-xl studio-card p-5 sm:p-6 space-y-5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <Radar className="w-4 h-4 text-indigo-400 shrink-0" strokeWidth={1.75} />
              <h2 className="text-base sm:text-lg font-semibold text-zinc-100 tracking-tight">
                Campaign Arbitrage Radar
              </h2>
            </div>
            <p className="text-xs sm:text-sm text-zinc-400 max-w-2xl">
              Compare CPM rate, remaining budget, opportunity score, and Top-5 view velocity across campaigns you have analyzed, watched, or loaded from featured briefs.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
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
          </div>
        </div>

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
                                {typeof item.campaign.budgetRemainingPercent === 'number' && (
                                  <span>{item.campaign.budgetRemainingPercent}% budget left</span>
                                )}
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
                  {highestRoiRow.budgetPercent !== null && (
                    <>
                      <span className="text-zinc-500">&middot;</span>
                      <span className="font-mono-num text-zinc-300">
                        <AnimatedNumber value={highestRoiRow.budgetPercent} suffix="% budget left" />
                      </span>
                    </>
                  )}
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
                    {compareRows.map((row) => (
                      <td
                        key={row.campaign.id}
                        className={`py-2.5 px-4 font-mono-num text-zinc-200 ${
                          row.campaign.id === compareWinnerId ? 'bg-emerald-500/[0.04]' : ''
                        }`}
                      >
                        {row.budgetPercent !== null ? `${row.budgetPercent}%` : 'N/A'}
                        {row.budgetRemaining !== null
                          ? ` ($${Math.round(Number(row.budgetRemaining)).toLocaleString('en-US')})`
                          : ''}
                      </td>
                    ))}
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
                      Bio Link Rules
                    </td>
                    {compareRows.map((row) => {
                      const bioUrls = row.campaign.rules?.requiredBioUrls || [];
                      return (
                        <td
                          key={row.campaign.id}
                          className={`py-2.5 px-4 align-top ${
                            row.campaign.id === compareWinnerId ? 'bg-emerald-500/[0.04]' : ''
                          }`}
                        >
                          {bioUrls.length > 0 ? (
                            <div className="space-y-1">
                              {bioUrls.map((b, idx) => (
                                <div
                                  key={`${b.url}_${idx}`}
                                  className="font-code text-[11px] text-amber-300 break-all"
                                >
                                  {b.url}
                                </div>
                              ))}
                            </div>
                          ) : (
                            <span className="text-zinc-500">No bio link required</span>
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
          <div className="rounded-lg bg-[#09090B] border border-zinc-800/80 overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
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
                        {row.budgetPercent !== null ? (
                          <div className="space-y-1">
                            <span
                              className={
                                row.budgetPercent < 20
                                  ? 'text-rose-400 font-medium'
                                  : row.budgetPercent < 40
                                  ? 'text-amber-300'
                                  : 'text-zinc-200'
                              }
                            >
                              {row.budgetPercent}%
                            </span>
                            {row.budgetRemaining !== null && (
                              <div className="text-[10px] text-zinc-500">
                                ${Math.round(Number(row.budgetRemaining)).toLocaleString('en-US')} left
                              </div>
                            )}
                          </div>
                        ) : (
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
      </section>
    </div>
  );
}

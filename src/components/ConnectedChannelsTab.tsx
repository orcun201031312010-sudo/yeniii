import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  ExternalLink,
  Fingerprint,
  Link2,
  Loader2,
  Plus,
  Radio,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Trash2,
  Users,
  Video,
  Youtube,
} from 'lucide-react';
import type {
  Campaign,
  CaptionVariationItem,
  ConnectedYouTubeChannel,
  PublicUser,
  SocialThemePage,
  YouTubeShortVideo,
} from '../../shared/types';
import {
  buildReadyToPostCaption,
  checkPrimaryBioUrlCompliance,
  extractYouTubeVideoId,
  isShortPostCutoffEligible,
  resolveCampaignBioRequirement,
} from '../../shared/engine';
import { api, type TrackerClipItem, type TrackerPayload } from '../lib/api';
import { useToast } from './ui/ToastStack';
import { TiltSpotlightCard } from './MotionPrimitives';

interface ConnectedChannelsTabProps {
  user: PublicUser;
  campaigns: Campaign[];
  activeCampaign: Campaign | null;
  trackedClips: TrackerClipItem[];
  onUserUpdated: (user: PublicUser) => void;
  onClipImported: (payload: TrackerPayload) => void;
  onOpenUpgrade: () => void;
}

function shortMatchesCampaignClient(
  short: Pick<YouTubeShortVideo, 'title' | 'description'>,
  campaign: Campaign | null
): boolean {
  if (!campaign) return false;
  const haystack = `${short.title || ''} ${short.description || ''}`.toLowerCase();
  if (!haystack.trim()) return false;

  const hashtags = [
    ...(campaign.rules?.mandatoryHashtags || []),
    ...(campaign.adminOverrideHashtags || []),
  ]
    .map((t) => t.trim().toLowerCase())
    .filter(Boolean);

  for (const tag of hashtags) {
    const clean = tag.startsWith('#') ? tag : `#${tag}`;
    const bare = clean.slice(1);
    if (haystack.includes(clean) || (bare.length >= 4 && haystack.includes(bare))) {
      return true;
    }
  }

  for (const term of campaign.strictMatchTerms || []) {
    const t = term.trim().toLowerCase();
    if (t.length >= 3 && haystack.includes(t)) return true;
  }

  for (const subj of campaign.subjectEntities || []) {
    const s = subj.trim().toLowerCase();
    if (s.length >= 3 && haystack.includes(s)) return true;
  }

  const stopWords = new Set([
    'campaign',
    'clipping',
    'clips',
    'clip',
    'official',
    'rewards',
    'content',
    'video',
    'shorts',
    'tiktok',
    'reels',
    'with',
    'from',
    'your',
    'that',
    'this',
  ]);
  const titleTokens = (campaign.title || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 4 && !stopWords.has(w));
  return titleTokens.some((tok) => haystack.includes(tok));
}

export function ConnectedChannelsTab({
  user,
  campaigns,
  activeCampaign,
  trackedClips,
  onUserUpdated,
  onClipImported,
}: ConnectedChannelsTabProps) {
  const { pushToast } = useToast();

  // Selected brief context for Bio Check, Short Matching, Posted Toggle, and Caption Spinner
  const [contextCampaignId, setContextCampaignId] = useState<string>(
    activeCampaign?.id || campaigns[0]?.id || ''
  );

  useEffect(() => {
    if (activeCampaign?.id) {
      setContextCampaignId(activeCampaign.id);
    } else if (!contextCampaignId && campaigns[0]?.id) {
      setContextCampaignId(campaigns[0].id);
    }
  }, [activeCampaign?.id, campaigns, contextCampaignId]);

  const contextCampaign = useMemo(
    () => campaigns.find((c) => c.id === contextCampaignId) || activeCampaign || null,
    [campaigns, contextCampaignId, activeCampaign]
  );

  // YouTube Connect State
  const [ytInput, setYtInput] = useState('');
  const [connectingYt, setConnectingYt] = useState(false);
  const [syncingChannelId, setSyncingChannelId] = useState<string | null>(null);
  const [disconnectingId, setDisconnectingId] = useState<string | null>(null);
  const [importingVideoId, setImportingVideoId] = useState<string | null>(null);
  const [failedImages, setFailedImages] = useState<Record<string, boolean>>({});
  const [expandedShortsByChannel, setExpandedShortsByChannel] = useState<
    Record<string, boolean>
  >({});

  // Social Theme Pages State
  const [pagePlatform, setPagePlatform] = useState<'tiktok' | 'instagram' | 'youtube'>('tiktok');
  const [pageHandle, setPageHandle] = useState('');
  const [pageName, setPageName] = useState('');
  const [pageBioUrl, setPageBioUrl] = useState('');
  const [addingPage, setAddingPage] = useState(false);
  const [busyPageId, setBusyPageId] = useState<string | null>(null);

  // Caption Spinner State
  const [spinnerPlatform, setSpinnerPlatform] = useState<
    'TikTok' | 'YouTube Shorts' | 'Instagram Reels'
  >('YouTube Shorts');
  const [baseCaption, setBaseCaption] = useState('');
  const [generatingCaptions, setGeneratingCaptions] = useState(false);
  const [variations, setVariations] = useState<CaptionVariationItem[]>([]);
  const [modelUsed, setModelUsed] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Clipper DNA State
  const [buildingDna, setBuildingDna] = useState(false);

  useEffect(() => {
    if (contextCampaign) {
      const built = buildReadyToPostCaption(contextCampaign, spinnerPlatform);
      setBaseCaption(built.caption);
    }
  }, [contextCampaign, spinnerPlatform]);

  const connectedYouTubeChannels: ConnectedYouTubeChannel[] =
    user.connectedYouTubeChannels || [];
  const socialThemePages: SocialThemePage[] = user.socialThemePages || [];

  const trackedYouTubeIds = useMemo(() => {
    const ids = new Set<string>();
    for (const clip of trackedClips || []) {
      const vid = extractYouTubeVideoId(clip.postUrl);
      if (vid) ids.add(vid);
    }
    return ids;
  }, [trackedClips]);

  async function handleConnectYouTube(e: React.FormEvent) {
    e.preventDefault();
    if (!ytInput.trim()) return;
    setConnectingYt(true);
    try {
      const res = await api.connectYouTubeChannel(ytInput.trim());
      if (res.user) onUserUpdated(res.user);
      setYtInput('');
      pushToast({
        kind: 'success',
        title: 'YouTube Channel Connected',
        detail: `Synced ${res.channel.recentShorts.length} Shorts from ${res.channel.handle}.`,
      });
    } catch (err) {
      pushToast({
        kind: 'error',
        title: 'YouTube Link Failed',
        detail: err instanceof Error ? err.message : 'Unable to connect YouTube channel.',
      });
    } finally {
      setConnectingYt(false);
    }
  }

  async function handleSyncChannel(channelId: string) {
    setSyncingChannelId(channelId);
    try {
      const res = await api.syncYouTubeChannel(channelId);
      if (res.user) onUserUpdated(res.user);
      pushToast({
        kind: 'success',
        title: 'Channel Refreshed',
        detail: `Synced ${res.channel.recentShorts.length} Shorts for ${res.channel.handle}.`,
      });
    } catch (err) {
      pushToast({
        kind: 'error',
        title: 'Sync Failed',
        detail: err instanceof Error ? err.message : 'Unable to sync channel.',
      });
    } finally {
      setSyncingChannelId(null);
    }
  }

  async function handleDisconnectChannel(channelId: string) {
    setDisconnectingId(channelId);
    try {
      const res = await api.disconnectYouTubeChannel(channelId);
      if (res.user) onUserUpdated(res.user);
      pushToast({
        kind: 'info',
        title: 'Channel Disconnected',
        detail: 'Removed YouTube channel link from your profile.',
      });
    } catch (err) {
      pushToast({
        kind: 'error',
        title: 'Disconnect Failed',
        detail: err instanceof Error ? err.message : 'Unable to disconnect channel.',
      });
    } finally {
      setDisconnectingId(null);
    }
  }

  async function handleImportShort(short: YouTubeShortVideo) {
    if (!contextCampaign?.id) {
      pushToast({
        kind: 'info',
        title: 'Select a Campaign Brief',
        detail: 'Analyze or select a campaign brief at the top of this tab before importing a Short.',
      });
      return;
    }
    setImportingVideoId(short.videoId);
    try {
      const payload = await api.addTrackerClip({
        campaignId: contextCampaign.id,
        postUrl: short.url,
        initialViews: short.views,
        status: 'Posted',
        notes: `Imported from Connected YouTube Channel`,
      });
      onClipImported(payload);
      pushToast({
        kind: 'success',
        title: 'Imported to My Clips',
        detail: `Added "${short.title.slice(0, 48)}" (${Number(short.views).toLocaleString('en-US')} views).`,
      });
    } catch (err) {
      pushToast({
        kind: 'error',
        title: 'Import Failed',
        detail: err instanceof Error ? err.message : 'Unable to import Short to My Clips.',
      });
    } finally {
      setImportingVideoId(null);
    }
  }

  async function handleAddThemePage(e: React.FormEvent) {
    e.preventDefault();
    if (!pageHandle.trim()) return;
    setAddingPage(true);
    try {
      const res = await api.addSocialThemePage({
        platform: pagePlatform,
        handle: pageHandle.trim(),
        name: pageName.trim() || undefined,
        bioUrl: pageBioUrl.trim() || undefined,
      });
      if (res.user) onUserUpdated(res.user);
      setPageHandle('');
      setPageName('');
      setPageBioUrl('');
      pushToast({
        kind: 'success',
        title: 'Theme Page Linked',
        detail: `Added ${res.page.handle} (${res.page.platform}).`,
      });
    } catch (err) {
      pushToast({
        kind: 'error',
        title: 'Could Not Add Page',
        detail: err instanceof Error ? err.message : 'Unable to link theme page.',
      });
    } finally {
      setAddingPage(false);
    }
  }

  async function handleTogglePosted(page: SocialThemePage) {
    if (!contextCampaign?.id) {
      pushToast({
        kind: 'info',
        title: 'Select a Campaign First',
        detail: 'Choose an analyzed campaign brief above to track posted status per page.',
      });
      return;
    }
    setBusyPageId(page.id);
    try {
      const res = await api.toggleThemePagePosted(page.id, contextCampaign.id);
      if (res.user) onUserUpdated(res.user);
    } catch (err) {
      pushToast({
        kind: 'error',
        title: 'Update Failed',
        detail: err instanceof Error ? err.message : 'Unable to update page status.',
      });
    } finally {
      setBusyPageId(null);
    }
  }

  async function handleDeletePage(pageId: string) {
    setBusyPageId(pageId);
    try {
      const res = await api.deleteSocialThemePage(pageId);
      if (res.user) onUserUpdated(res.user);
    } catch (err) {
      pushToast({
        kind: 'error',
        title: 'Delete Failed',
        detail: err instanceof Error ? err.message : 'Unable to remove page.',
      });
    } finally {
      setBusyPageId(null);
    }
  }

  async function handleGenerateVariations(e: React.FormEvent) {
    e.preventDefault();
    if (!contextCampaign && !baseCaption.trim()) {
      pushToast({
        kind: 'info',
        title: 'Caption or Campaign Required',
        detail: 'Enter a draft caption or select an analyzed campaign brief.',
      });
      return;
    }
    setGeneratingCaptions(true);
    try {
      const res = await api.generateCaptionVariations({
        campaignId: contextCampaign?.id,
        baseCaption: baseCaption.trim(),
        platform: spinnerPlatform,
      });
      setVariations(res.variations || []);
      setModelUsed(res.modelUsed || null);
      pushToast({
        kind: 'success',
        title: '4 Caption Variations Ready',
        detail: 'All mandatory @mentions, #hashtags, and phrases were preserved.',
      });
    } catch (err) {
      pushToast({
        kind: 'error',
        title: 'Generation Failed',
        detail: err instanceof Error ? err.message : 'Unable to generate caption variations.',
      });
    } finally {
      setGeneratingCaptions(false);
    }
  }

  function copyText(text: string, id: string, label: string) {
    navigator.clipboard
      ?.writeText(text)
      .then(() => {
        setCopiedId(id);
        window.setTimeout(() => setCopiedId(null), 1500);
        pushToast({ kind: 'success', title: 'Copied', detail: label });
      })
      .catch(() => {});
  }

  async function handleBuildClipperDna() {
    setBuildingDna(true);
    try {
      const res = await api.buildClipperDna();
      if (res.user) onUserUpdated(res.user);
      pushToast({
        kind: 'success',
        title: 'Clipper DNA Ready',
        detail: `Calibrated ${res.clipperDna.primaryPillars.join(', ')} from ${res.clipperDna.sourceSignalsCount} channel signals.`,
      });
    } catch (err) {
      pushToast({
        kind: 'error',
        title: 'Clipper DNA Failed',
        detail:
          err instanceof Error
            ? err.message
            : 'Unable to build Clipper DNA profile.',
      });
    } finally {
      setBuildingDna(false);
    }
  }

  return (
    <div className="space-y-6">
      {/* Brief Context Bar */}
      <section className="rounded-xl studio-card p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <Radio className="w-4 h-4 text-indigo-400 shrink-0" strokeWidth={1.75} />
            <h2 className="text-base sm:text-lg font-semibold text-zinc-100 tracking-tight">
              Connected Channels &amp; Multi-Page Distribution Kit
            </h2>
          </div>
          <p className="text-xs text-zinc-400">
            Link YouTube Shorts channels for live view sync and bio compliance checks, manage TikTok and Instagram pages, and spin anti-shadowban captions.
          </p>
        </div>

        <div className="w-full sm:w-72 shrink-0 space-y-1">
          <label
            htmlFor="channels-context-campaign"
            className="block text-[11px] font-medium text-zinc-400"
          >
            Compliance &amp; Import Target Brief
          </label>
          <select
            id="channels-context-campaign"
            value={contextCampaign?.id || ''}
            onChange={(e) => setContextCampaignId(e.target.value)}
            className="w-full h-9 px-3 rounded-lg bg-[#09090B] border border-zinc-800 focus:border-zinc-500 focus:outline-none text-xs text-zinc-100"
          >
            {campaigns.length === 0 ? (
              <option value="">No analyzed brief selected</option>
            ) : (
              campaigns.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.title}
                </option>
              ))
            )}
          </select>
        </div>
      </section>

      {/* Clipper DNA Studio Card */}
      <section
        aria-label="Clipper DNA Studio Card"
        className="rounded-xl studio-card p-5 sm:p-6 space-y-4"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <Fingerprint className="w-4 h-4 text-emerald-400 shrink-0" strokeWidth={1.75} />
              <h3 className="text-sm sm:text-base font-semibold text-zinc-100 tracking-tight">
                Personal Clipper DNA
              </h3>
              {user.clipperDna && (
                <span className="px-2 py-0.5 rounded-md bg-emerald-500/10 border border-emerald-500/25 font-mono-num text-[11px] font-medium text-emerald-400">
                  {user.clipperDna.sourceSignalsCount} signals analyzed
                </span>
              )}
            </div>
            <p className="text-xs text-zinc-400">
              Extract your repeatable content pillars, editing cadence, and hook voice from your linked channels and logged clips to score Channel Fit on every brief and tailor AI Hook Studio.
            </p>
          </div>

          <button
            type="button"
            disabled={buildingDna}
            onClick={() => void handleBuildClipperDna()}
            className="h-9 px-4 rounded-lg bg-zinc-100 text-zinc-950 hover:bg-white disabled:opacity-50 text-xs font-medium inline-flex items-center justify-center gap-1.5 shadow-sm cursor-pointer whitespace-nowrap shrink-0 transition-colors"
          >
            {buildingDna ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" strokeWidth={1.75} />
            ) : user.clipperDna ? (
              <RefreshCw className="w-3.5 h-3.5" strokeWidth={1.75} />
            ) : (
              <Sparkles className="w-3.5 h-3.5" strokeWidth={1.75} />
            )}
            <span>
              {buildingDna
                ? 'Analyzing DNA...'
                : user.clipperDna
                ? 'Refresh Clipper DNA'
                : 'Build Clipper DNA'}
            </span>
          </button>
        </div>

        {user.clipperDna ? (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3">
            <TiltSpotlightCard
              tone="indigo"
              maxTiltDeg={3.5}
              className="rounded-lg bg-[#09090B]/95 border border-zinc-800/80 p-3.5"
            >
              <div className="space-y-2">
                <div className="text-[11px] font-medium text-zinc-400">
                  Primary Pillars
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {user.clipperDna.primaryPillars.map((pillar) => (
                    <span
                      key={pillar}
                      className="px-2 py-0.5 rounded-md bg-indigo-500/10 border border-indigo-500/20 text-[11px] font-medium text-indigo-300"
                    >
                      {pillar}
                    </span>
                  ))}
                </div>
              </div>
            </TiltSpotlightCard>

            <TiltSpotlightCard
              tone="emerald"
              maxTiltDeg={3.5}
              className="rounded-lg bg-[#09090B]/95 border border-zinc-800/80 p-3.5"
            >
              <div className="space-y-1.5">
                <div className="text-[11px] font-medium text-zinc-400">
                  Editing Tone
                </div>
                <p className="text-xs text-zinc-200 leading-relaxed">
                  {user.clipperDna.editingTone}
                </p>
              </div>
            </TiltSpotlightCard>

            <TiltSpotlightCard
              tone="amber"
              maxTiltDeg={3.5}
              className="rounded-lg bg-[#09090B]/95 border border-zinc-800/80 p-3.5"
            >
              <div className="space-y-1.5">
                <div className="text-[11px] font-medium text-zinc-400">
                  Signature Hook Style
                </div>
                <p className="text-xs text-zinc-200 leading-relaxed">
                  {user.clipperDna.hookStyle}
                </p>
              </div>
            </TiltSpotlightCard>

            <TiltSpotlightCard
              tone="emerald"
              maxTiltDeg={3.5}
              className="rounded-lg bg-[#09090B]/95 border border-zinc-800/80 p-3.5"
            >
              <div className="space-y-1.5">
                <div className="text-[11px] font-medium text-zinc-400">
                  Audience &amp; Best Briefs
                </div>
                <p className="text-xs text-zinc-300 leading-relaxed">
                  {user.clipperDna.audienceSummary}
                </p>
                {user.clipperDna.recommendedCampaignTypes?.length > 0 && (
                  <p className="text-[11px] font-code text-emerald-400 pt-0.5">
                    Best for: {user.clipperDna.recommendedCampaignTypes.join(' / ')}
                  </p>
                )}
              </div>
            </TiltSpotlightCard>
          </div>
        ) : (
          <div className="rounded-lg bg-[#09090B] border border-zinc-800/80 p-5 text-xs text-zinc-400 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <span>
              Connect a YouTube channel, add a TikTok/Instagram theme page, or log clips first, then click Build Clipper DNA to calibrate Channel Fit scores across all campaigns.
            </span>
          </div>
        )}
      </section>

      {/* Section 1: Connect YouTube Channel + Recent 12 Shorts */}
      <section className="rounded-xl studio-card p-5 sm:p-6 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <Youtube className="w-4 h-4 text-rose-400 shrink-0" strokeWidth={1.75} />
              <h3 className="text-sm sm:text-base font-semibold text-zinc-100 tracking-tight">
                YouTube Channels ({connectedYouTubeChannels.length})
              </h3>
            </div>
            <p className="text-xs text-zinc-400">
              Connect any YouTube @handle or channel URL to verify bio link compliance and auto-detect Shorts matching your campaign.
            </p>
          </div>
        </div>

        <form
          onSubmit={handleConnectYouTube}
          className="flex flex-col sm:flex-row gap-2.5"
        >
          <div className="relative flex-1">
            <Link2
              className="w-4 h-4 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
              strokeWidth={1.75}
            />
            <input
              type="text"
              value={ytInput}
              onChange={(e) => setYtInput(e.target.value)}
              placeholder="Paste @handle or https://youtube.com/@channel..."
              aria-label="YouTube handle or channel URL"
              className="w-full h-10 pl-9 pr-3 rounded-lg bg-[#09090B] border border-zinc-800 focus:border-zinc-500 focus:outline-none text-xs text-zinc-100 placeholder:text-zinc-600"
            />
          </div>
          <button
            type="submit"
            disabled={connectingYt || !ytInput.trim()}
            className="h-10 px-4 rounded-lg bg-zinc-100 text-zinc-950 hover:bg-white disabled:opacity-50 text-xs font-medium inline-flex items-center justify-center gap-1.5 shadow-sm cursor-pointer whitespace-nowrap shrink-0 transition-colors"
          >
            {connectingYt ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" strokeWidth={1.75} />
            ) : (
              <Plus className="w-3.5 h-3.5" strokeWidth={1.75} />
            )}
            <span>{connectingYt ? 'Linking...' : 'Connect YouTube'}</span>
          </button>
        </form>

        {connectedYouTubeChannels.length === 0 ? (
          <div className="rounded-lg bg-[#09090B] border border-zinc-800/80 p-8 text-center text-xs text-zinc-400">
            No YouTube channels linked yet. Enter a YouTube @handle or channel URL above to inspect your latest Shorts and check brief bio compliance.
          </div>
        ) : (
          <div className="space-y-5">
            {connectedYouTubeChannels.map((ch) => {
              const bioReq = resolveCampaignBioRequirement(contextCampaign);
              const bioStatus = checkPrimaryBioUrlCompliance(ch.description, contextCampaign);
              const missingBioCopyVal =
                bioStatus.missingUrls[0] ||
                bioStatus.missingMentions[0] ||
                bioStatus.requiredText ||
                '';
              const isSyncing = syncingChannelId === ch.channelId;
              const isDisconnecting = disconnectingId === ch.channelId;

              return (
                <div
                  key={ch.channelId}
                  className="rounded-xl bg-[#09090B] border border-zinc-800 overflow-hidden"
                >
                  {/* Channel Header */}
                  <div className="p-4 sm:p-5 border-b border-zinc-800/80 flex flex-col lg:flex-row lg:items-center justify-between gap-4 bg-[#111113]/50">
                    <div className="flex items-start sm:items-center gap-3.5 min-w-0">
                      <div className="w-11 h-11 rounded-full bg-zinc-900 border border-zinc-700 overflow-hidden flex items-center justify-center shrink-0">
                        {ch.avatarUrl && !failedImages[ch.channelId] ? (
                          <img
                            src={ch.avatarUrl}
                            alt={ch.title}
                            referrerPolicy="no-referrer"
                            onError={() =>
                              setFailedImages((prev) => ({
                                ...prev,
                                [ch.channelId]: true,
                              }))
                            }
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <Youtube className="w-5 h-5 text-rose-400" strokeWidth={1.75} />
                        )}
                      </div>

                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-semibold text-zinc-100 truncate">
                            {ch.title}
                          </span>
                          <span className="text-xs font-code text-zinc-400">
                            {ch.handle}
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-3 text-[11px] font-mono-num text-zinc-400">
                          <span className="inline-flex items-center gap-1">
                            <Users className="w-3 h-3 text-zinc-500" strokeWidth={1.75} />
                            <span>{Number(ch.subscriberCount).toLocaleString('en-US')} subscribers</span>
                          </span>
                          <span>&middot;</span>
                          <span>{ch.recentShorts.length} recent Shorts</span>
                          <span>&middot;</span>
                          <span>
                            Synced {new Date(ch.lastSyncedAt).toLocaleDateString('en-US')}
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      {/* Bio Compliance Pill */}
                      {bioStatus.status === 'compliant' && (
                        <span className="h-8 px-2.5 rounded-lg bg-emerald-500/10 border border-emerald-500/25 text-emerald-400 text-xs font-medium inline-flex items-center gap-1.5">
                          <CheckCircle2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                          <span>
                            {bioStatus.mode === 'mention'
                              ? 'Bio @mention Compliant'
                              : bioStatus.mode === 'text'
                              ? 'Bio Text Compliant'
                              : 'Bio Link Compliant'}
                          </span>
                        </span>
                      )}
                      {bioStatus.status === 'missing' && (
                        <button
                          type="button"
                          onClick={() =>
                            copyText(
                              missingBioCopyVal,
                              `bio_${ch.channelId}`,
                              bioStatus.mode === 'mention'
                                ? 'Copied required bio @mention to clipboard.'
                                : bioStatus.mode === 'text'
                                ? 'Copied required bio text to clipboard.'
                                : 'Copied required bio URL to clipboard.'
                            )
                          }
                          title="Click to copy missing bio requirement"
                          className="h-8 px-2.5 rounded-lg bg-amber-500/10 border border-amber-500/30 text-amber-300 hover:bg-amber-500/15 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                        >
                          <AlertTriangle className="w-3.5 h-3.5" strokeWidth={1.75} />
                          <span>
                            {bioStatus.mode === 'mention'
                              ? 'Missing Bio @mention (Copy)'
                              : bioStatus.mode === 'text'
                              ? 'Missing Bio Text (Copy)'
                              : 'Missing Bio Link (Copy)'}
                          </span>
                        </button>
                      )}
                      {bioStatus.status === 'not_required' && (
                        <span className="h-8 px-2.5 rounded-lg bg-zinc-900 border border-zinc-800 text-zinc-400 text-xs font-medium inline-flex items-center gap-1.5">
                          <ShieldCheck className="w-3.5 h-3.5 text-zinc-500" strokeWidth={1.75} />
                          <span>
                            {contextCampaign
                              ? bioReq.badgeLabel
                              : 'Select Brief for Bio Check'}
                          </span>
                        </span>
                      )}

                      <button
                        type="button"
                        disabled={isSyncing}
                        onClick={() => handleSyncChannel(ch.channelId)}
                        className="h-8 px-3 rounded-lg bg-[#18181B] border border-zinc-800 hover:border-zinc-700 text-xs font-medium text-zinc-200 inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap transition-colors disabled:opacity-50"
                      >
                        <RefreshCw
                          className={`w-3.5 h-3.5 text-zinc-400 ${
                            isSyncing ? 'animate-spin' : ''
                          }`}
                          strokeWidth={1.75}
                        />
                        <span>Refresh</span>
                      </button>

                      <button
                        type="button"
                        disabled={isDisconnecting}
                        onClick={() => handleDisconnectChannel(ch.channelId)}
                        aria-label={`Disconnect ${ch.title}`}
                        className="h-8 px-2.5 rounded-lg bg-[#111113] hover:bg-rose-500/15 border border-zinc-800 hover:border-rose-500/30 text-zinc-400 hover:text-rose-400 cursor-pointer transition-colors disabled:opacity-50"
                      >
                        <Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                      </button>
                    </div>
                  </div>

                  {/* Missing Bio Details Banner */}
                  {bioStatus.status === 'missing' && (
                    <div className="px-4 py-2.5 bg-amber-500/[0.06] border-b border-amber-500/20 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-200">
                      <span>
                        {bioStatus.mode === 'mention'
                          ? 'Required @mention missing from channel bio: '
                          : bioStatus.mode === 'text'
                          ? 'Required bio text missing from channel bio: '
                          : 'Required primary bio link missing from channel description: '}
                        <span className="font-code text-amber-300">
                          {missingBioCopyVal}
                        </span>
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          copyText(
                            missingBioCopyVal,
                            `bio_banner_${ch.channelId}`,
                            bioStatus.mode === 'mention'
                              ? 'Copied required bio @mention.'
                              : bioStatus.mode === 'text'
                              ? 'Copied required bio text.'
                              : 'Copied primary required bio link.'
                          )
                        }
                        className="text-[11px] font-medium text-amber-300 hover:text-amber-200 underline underline-offset-2 cursor-pointer"
                      >
                        {bioStatus.mode === 'mention'
                          ? 'Copy @mention'
                          : bioStatus.mode === 'text'
                          ? 'Copy Bio Text'
                          : 'Copy Link'}
                      </button>
                    </div>
                  )}

                  {/* Recent Shorts List */}
                  {ch.recentShorts.length === 0 ? (
                    <div className="p-5 text-xs text-zinc-500">
                      No Shorts found in this channel&apos;s recent uploads.
                    </div>
                  ) : (() => {
                    const sortedShorts = [...ch.recentShorts].sort((a, b) => {
                      const tb = Date.parse(b.publishedAt || '') || 0;
                      const ta = Date.parse(a.publishedAt || '') || 0;
                      return tb - ta;
                    });
                    const isExpanded = Boolean(expandedShortsByChannel[ch.channelId]);
                    const visibleShorts = isExpanded
                      ? sortedShorts
                      : sortedShorts.slice(0, 4);

                    return (
                      <div className="p-4 space-y-3">
                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                          {visibleShorts.map((short) => {
                            const isMatched = shortMatchesCampaignClient(
                              short,
                              contextCampaign
                            );
                            const isPostCutoff = isShortPostCutoffEligible(
                              short.publishedAt,
                              contextCampaign?.startDate
                            );
                            const alreadyTracked = trackedYouTubeIds.has(short.videoId);
                            const isImporting = importingVideoId === short.videoId;
                            const thumbKey = `thumb_${short.videoId}`;

                            return (
                              <div
                                key={short.videoId}
                                className={`group rounded-lg border p-3 flex flex-col justify-between gap-2.5 hover:-translate-y-0.5 hover:shadow-lg transition-all duration-200 ${
                                  isMatched || isPostCutoff
                                    ? 'bg-emerald-500/[0.04] border-emerald-500/25 hover:border-emerald-400/50'
                                    : 'bg-[#111113] border-zinc-800/80 hover:border-zinc-700'
                                }`}
                              >
                                <div className="flex items-start gap-2.5">
                                  <div className="w-12 h-16 rounded-md bg-zinc-900 border border-zinc-800 overflow-hidden shrink-0 flex items-center justify-center">
                                    {short.thumbnailUrl && !failedImages[thumbKey] ? (
                                      <img
                                        src={short.thumbnailUrl}
                                        alt={short.title}
                                        referrerPolicy="no-referrer"
                                        onError={() =>
                                          setFailedImages((prev) => ({
                                            ...prev,
                                            [thumbKey]: true,
                                          }))
                                        }
                                        className="w-full h-full object-cover"
                                      />
                                    ) : (
                                      <Video className="w-4 h-4 text-zinc-600" strokeWidth={1.75} />
                                    )}
                                  </div>

                                  <div className="min-w-0 flex-1 space-y-1">
                                    <div className="flex flex-wrap items-center gap-1">
                                      {isPostCutoff && (
                                        <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/30 text-[10px] font-medium text-emerald-400">
                                          Post-Cutoff Eligible
                                        </span>
                                      )}
                                      {isMatched && (
                                        <span className="px-1.5 py-0.5 rounded bg-indigo-500/15 border border-indigo-500/30 text-[10px] font-medium text-indigo-300">
                                          Campaign Match
                                        </span>
                                      )}
                                      {short.durationSeconds ? (
                                        <span className="px-1.5 py-0.5 rounded bg-zinc-900 text-[10px] font-mono-num text-zinc-400">
                                          {short.durationSeconds}s
                                        </span>
                                      ) : null}
                                    </div>
                                    <a
                                      href={short.url}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="block text-xs font-medium text-zinc-100 hover:text-indigo-300 line-clamp-2 leading-snug"
                                    >
                                      {short.title}
                                    </a>
                                    <div className="text-[11px] font-mono-num text-zinc-400">
                                      {Number(short.views).toLocaleString('en-US')} views &middot;{' '}
                                      {new Date(short.publishedAt).toLocaleDateString('en-US')}
                                    </div>
                                  </div>
                                </div>

                                <div className="flex items-center justify-between gap-2 pt-2 border-t border-zinc-800/70">
                                  <a
                                    href={short.url}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="text-[11px] text-zinc-400 hover:text-zinc-200 inline-flex items-center gap-1"
                                  >
                                    <span>Watch</span>
                                    <ExternalLink className="w-3 h-3" strokeWidth={1.75} />
                                  </a>

                                  {alreadyTracked ? (
                                    <span className="h-7 px-2 rounded-md bg-emerald-500/10 border border-emerald-500/20 text-[11px] font-medium text-emerald-400 inline-flex items-center gap-1">
                                      <Check className="w-3 h-3" strokeWidth={1.75} />
                                      <span>In My Clips</span>
                                    </span>
                                  ) : (
                                    <button
                                      type="button"
                                      disabled={isImporting || !contextCampaign}
                                      onClick={() => handleImportShort(short)}
                                      title={
                                        contextCampaign
                                          ? `Import to ${contextCampaign.title}`
                                          : 'Select a campaign brief first'
                                      }
                                      className="h-7 px-2 rounded-md bg-zinc-100 text-zinc-950 hover:bg-white disabled:opacity-50 text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer whitespace-nowrap transition-colors"
                                    >
                                      {isImporting ? (
                                        <Loader2 className="w-3 h-3 animate-spin" strokeWidth={1.75} />
                                      ) : (
                                        <Plus className="w-3 h-3" strokeWidth={1.75} />
                                      )}
                                      <span>Import</span>
                                    </button>
                                  )}
                                </div>
                              </div>
                            );
                          })}
                        </div>

                        {sortedShorts.length > 4 && (
                          <div className="flex justify-center pt-1">
                            <button
                              type="button"
                              onClick={() =>
                                setExpandedShortsByChannel((prev) => ({
                                  ...prev,
                                  [ch.channelId]: !isExpanded,
                                }))
                              }
                              className="h-8 px-3.5 rounded-lg bg-[#18181B] border border-zinc-800 hover:border-zinc-700 text-xs font-medium text-zinc-200 inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                            >
                              {isExpanded ? (
                                <>
                                  <ChevronUp className="w-3.5 h-3.5 text-zinc-400" strokeWidth={1.75} />
                                  <span>Show top 4 Shorts</span>
                                </>
                              ) : (
                                <>
                                  <ChevronDown className="w-3.5 h-3.5 text-zinc-400" strokeWidth={1.75} />
                                  <span>Show all {sortedShorts.length} Shorts</span>
                                </>
                              )}
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })()}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Section 2: TikTok & Instagram Theme Pages Kit */}
      <section className="rounded-xl studio-card p-5 sm:p-6 space-y-5">
        <div className="space-y-1">
          <h3 className="text-sm sm:text-base font-semibold text-zinc-100 tracking-tight">
            TikTok &amp; Instagram Theme Pages ({socialThemePages.length})
          </h3>
          <p className="text-xs text-zinc-400">
            Track which secondary theme pages have already posted the active campaign so you never double-post to the same account.
          </p>
        </div>

        <form
          onSubmit={handleAddThemePage}
          className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end"
        >
          <div className="sm:col-span-2 space-y-1">
            <label
              htmlFor="theme-page-platform"
              className="block text-[11px] font-medium text-zinc-400"
            >
              Platform
            </label>
            <select
              id="theme-page-platform"
              value={pagePlatform}
              onChange={(e) =>
                setPagePlatform(
                  e.target.value as 'tiktok' | 'instagram' | 'youtube'
                )
              }
              className="w-full h-9 px-3 rounded-lg bg-[#09090B] border border-zinc-800 text-xs text-zinc-100 focus:outline-none focus:border-zinc-500"
            >
              <option value="tiktok">TikTok</option>
              <option value="instagram">Instagram</option>
              <option value="youtube">YouTube</option>
            </select>
          </div>

          <div className="sm:col-span-4 space-y-1">
            <label
              htmlFor="theme-page-handle"
              className="block text-[11px] font-medium text-zinc-400"
            >
              Handle
            </label>
            <input
              id="theme-page-handle"
              type="text"
              required
              value={pageHandle}
              onChange={(e) => setPageHandle(e.target.value)}
              placeholder="@clipvault_daily"
              className="w-full h-9 px-3 rounded-lg bg-[#09090B] border border-zinc-800 focus:border-zinc-500 focus:outline-none text-xs text-zinc-100 placeholder:text-zinc-600"
            />
          </div>

          <div className="sm:col-span-2 space-y-1">
            <label
              htmlFor="theme-page-name"
              className="block text-[11px] font-medium text-zinc-400"
            >
              Label (Optional)
            </label>
            <input
              id="theme-page-name"
              type="text"
              value={pageName}
              onChange={(e) => setPageName(e.target.value)}
              placeholder="Finance Page 2"
              className="w-full h-9 px-3 rounded-lg bg-[#09090B] border border-zinc-800 focus:border-zinc-500 focus:outline-none text-xs text-zinc-100 placeholder:text-zinc-600"
            />
          </div>

          <div className="sm:col-span-2 space-y-1">
            <label
              htmlFor="theme-page-bio"
              className="block text-[11px] font-medium text-zinc-400"
            >
              Bio Link (Optional)
            </label>
            <input
              id="theme-page-bio"
              type="text"
              value={pageBioUrl}
              onChange={(e) => setPageBioUrl(e.target.value)}
              placeholder="https://..."
              className="w-full h-9 px-3 rounded-lg bg-[#09090B] border border-zinc-800 focus:border-zinc-500 focus:outline-none text-xs text-zinc-100 placeholder:text-zinc-600"
            />
          </div>

          <div className="sm:col-span-2">
            <button
              type="submit"
              disabled={addingPage || !pageHandle.trim()}
              className="w-full h-9 px-3 rounded-lg bg-zinc-100 text-zinc-950 hover:bg-white disabled:opacity-50 text-xs font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap transition-colors"
            >
              {addingPage ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" strokeWidth={1.75} />
              ) : (
                <Plus className="w-3.5 h-3.5" strokeWidth={1.75} />
              )}
              <span>Add Page</span>
            </button>
          </div>
        </form>

        {socialThemePages.length === 0 ? (
          <div className="rounded-lg bg-[#09090B] border border-zinc-800/80 p-6 text-center text-xs text-zinc-500">
            No TikTok or Instagram theme pages linked yet. Add your posting accounts above to track per-campaign status.
          </div>
        ) : (
          <div className="divide-y divide-zinc-800/70 rounded-lg bg-[#09090B] border border-zinc-800/80 overflow-hidden">
            {socialThemePages.map((page) => {
              const isPosted = Boolean(
                contextCampaign?.id &&
                  (page.postedCampaignIds || []).includes(contextCampaign.id)
              );
              const isBusy = busyPageId === page.id;
              const pageBioStatus = checkPrimaryBioUrlCompliance(
                page.bioUrl || '',
                contextCampaign
              );
              const missingPageBioVal =
                pageBioStatus.missingUrls[0] ||
                pageBioStatus.missingMentions[0] ||
                pageBioStatus.requiredText ||
                '';

              return (
                <div
                  key={page.id}
                  className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-[#151518] transition-colors"
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="px-2 py-0.5 rounded bg-zinc-800 text-[10px] font-medium uppercase tracking-wide text-zinc-300">
                        {page.platform}
                      </span>
                      <span className="text-xs font-semibold font-code text-zinc-100">
                        {page.handle}
                      </span>
                      {page.name && (
                        <span className="text-xs text-zinc-400">({page.name})</span>
                      )}
                    </div>
                    {page.bioUrl && (
                      <div className="text-[11px] font-code text-zinc-500 truncate">
                        Bio: {page.bioUrl}
                      </div>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {contextCampaign && pageBioStatus.status === 'compliant' && (
                      <span className="h-8 px-2.5 rounded-lg bg-emerald-500/10 border border-emerald-500/25 text-emerald-400 text-xs font-medium inline-flex items-center gap-1.5">
                        <CheckCircle2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                        <span>
                          {pageBioStatus.mode === 'mention'
                            ? 'Bio @mention Compliant'
                            : pageBioStatus.mode === 'text'
                            ? 'Bio Text Compliant'
                            : 'Bio Link Compliant'}
                        </span>
                      </span>
                    )}
                    {contextCampaign && pageBioStatus.status === 'missing' && (
                      <button
                        type="button"
                        onClick={() =>
                          copyText(
                            missingPageBioVal,
                            `page_bio_${page.id}`,
                            pageBioStatus.mode === 'mention'
                              ? 'Copied required bio @mention to clipboard.'
                              : pageBioStatus.mode === 'text'
                              ? 'Copied required bio text to clipboard.'
                              : 'Copied required bio URL to clipboard.'
                          )
                        }
                        className="h-8 px-2.5 rounded-lg bg-amber-500/10 border border-amber-500/30 text-amber-300 hover:bg-amber-500/15 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                      >
                        <AlertTriangle className="w-3.5 h-3.5" strokeWidth={1.75} />
                        <span>
                          {pageBioStatus.mode === 'mention'
                            ? 'Missing Bio @mention (Copy)'
                            : pageBioStatus.mode === 'text'
                            ? 'Missing Bio Text (Copy)'
                            : 'Missing Bio Link (Copy)'}
                        </span>
                      </button>
                    )}

                    <button
                      type="button"
                      disabled={isBusy || !contextCampaign}
                      onClick={() => handleTogglePosted(page)}
                      title={
                        contextCampaign
                          ? `Toggle posted status for ${contextCampaign.title}`
                          : 'Select a campaign brief first'
                      }
                      className={`h-8 px-3 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap transition-colors disabled:opacity-50 ${
                        isPosted
                          ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-400'
                          : 'bg-[#111113] border-zinc-800 hover:border-zinc-700 text-zinc-300'
                      }`}
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                      <span>{isPosted ? 'Posted' : 'Mark Posted'}</span>
                    </button>

                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => handleDeletePage(page.id)}
                      aria-label={`Remove ${page.handle}`}
                      className="h-8 px-2.5 rounded-lg bg-[#111113] hover:bg-rose-500/15 border border-zinc-800 hover:border-rose-500/30 text-zinc-400 hover:text-rose-400 cursor-pointer transition-colors"
                    >
                      <Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Section 3: Anti-Shadowban Caption Spinner */}
      <section className="rounded-xl studio-card p-5 sm:p-6 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-indigo-400 shrink-0" strokeWidth={1.75} />
              <h3 className="text-sm sm:text-base font-semibold text-zinc-100 tracking-tight">
                Anti-Shadowban Caption Spinner
              </h3>
            </div>
            <p className="text-xs text-zinc-400">
              Generate 4 unique multi-account caption variations while strictly preserving every mandatory @mention, #hashtag, and required disclaimer phrase.
            </p>
          </div>
          {modelUsed && (
            <span className="px-2.5 py-1 rounded-md bg-zinc-900 border border-zinc-800 font-code text-[11px] text-zinc-400 self-start sm:self-auto">
              {modelUsed}
            </span>
          )}
        </div>

        <form onSubmit={handleGenerateVariations} className="space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
            <div className="sm:col-span-3 space-y-1">
              <label
                htmlFor="spinner-platform"
                className="block text-[11px] font-medium text-zinc-400"
              >
                Target Platform
              </label>
              <select
                id="spinner-platform"
                value={spinnerPlatform}
                onChange={(e) =>
                  setSpinnerPlatform(
                    e.target.value as 'TikTok' | 'YouTube Shorts' | 'Instagram Reels'
                  )
                }
                className="w-full h-9 px-3 rounded-lg bg-[#09090B] border border-zinc-800 text-xs text-zinc-100 focus:outline-none focus:border-zinc-500"
              >
                <option value="YouTube Shorts">YouTube Shorts</option>
                <option value="TikTok">TikTok</option>
                <option value="Instagram Reels">Instagram Reels</option>
              </select>
            </div>

            <div className="sm:col-span-9 space-y-1">
              <div className="flex items-center justify-between">
                <label
                  htmlFor="spinner-base-caption"
                  className="block text-[11px] font-medium text-zinc-400"
                >
                  Base Caption &amp; Mandatory Rules
                </label>
                {contextCampaign && (
                  <button
                    type="button"
                    onClick={() =>
                      setBaseCaption(
                        buildReadyToPostCaption(contextCampaign, spinnerPlatform).caption
                      )
                    }
                    className="text-[11px] font-medium text-indigo-400 hover:text-indigo-300 cursor-pointer"
                  >
                    Load Brief Caption
                  </button>
                )}
              </div>
              <textarea
                id="spinner-base-caption"
                rows={3}
                value={baseCaption}
                onChange={(e) => setBaseCaption(e.target.value)}
                placeholder="Paste your draft caption, @mentions, and #hashtags..."
                className="w-full p-3 rounded-lg bg-[#09090B] border border-zinc-800 focus:border-zinc-500 focus:outline-none text-xs text-zinc-100 placeholder:text-zinc-600 resize-y"
              />
            </div>
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={generatingCaptions || (!contextCampaign && !baseCaption.trim())}
              className="h-9 px-4 rounded-lg bg-zinc-100 text-zinc-950 hover:bg-white disabled:opacity-50 text-xs font-medium inline-flex items-center gap-1.5 shadow-sm cursor-pointer transition-colors"
            >
              {generatingCaptions ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" strokeWidth={1.75} />
              ) : (
                <Sparkles className="w-3.5 h-3.5" strokeWidth={1.75} />
              )}
              <span>
                {generatingCaptions
                  ? 'Generating 4 Variations...'
                  : 'Generate 4 Caption Variations'}
              </span>
            </button>
          </div>
        </form>

        {variations.length > 0 && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5 pt-2">
            {variations.map((item, idx) => {
              const isCopied = copiedId === item.id;
              return (
                <div
                  key={item.id || idx}
                  className="rounded-lg bg-[#09090B] border border-zinc-800 p-4 flex flex-col justify-between gap-3"
                >
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="px-2 py-0.5 rounded bg-indigo-500/10 border border-indigo-500/20 text-[11px] font-medium text-indigo-300">
                        {item.angle || `Variation ${idx + 1}`}
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          copyText(
                            item.caption,
                            item.id,
                            `Copied ${item.angle || `Variation ${idx + 1}`} caption.`
                          )
                        }
                        className="h-7 px-2.5 rounded-md bg-[#18181B] border border-zinc-800 hover:border-zinc-700 text-[11px] font-medium text-zinc-200 inline-flex items-center gap-1 cursor-pointer transition-colors"
                      >
                        {isCopied ? (
                          <Check className="w-3 h-3 text-emerald-400" strokeWidth={1.75} />
                        ) : (
                          <Copy className="w-3 h-3 text-zinc-400" strokeWidth={1.75} />
                        )}
                        <span>{isCopied ? 'Copied' : 'Copy'}</span>
                      </button>
                    </div>

                    <p className="text-xs text-zinc-200 whitespace-pre-wrap leading-relaxed">
                      {item.caption}
                    </p>
                  </div>

                  {item.preservedTokens && item.preservedTokens.length > 0 && (
                    <div className="pt-2 border-t border-zinc-800/70 flex flex-wrap items-center gap-1.5">
                      <span className="text-[10px] font-medium text-zinc-500">
                        Preserved:
                      </span>
                      {item.preservedTokens.map((tok) => (
                        <span
                          key={tok}
                          className="px-1.5 py-0.5 rounded bg-zinc-900 border border-zinc-800 font-code text-[10px] text-emerald-400"
                        >
                          {tok}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}

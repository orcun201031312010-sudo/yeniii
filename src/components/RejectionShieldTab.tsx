import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Loader2,
  Lock,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  XCircle,
} from 'lucide-react';
import type { Campaign, PublicUser, RejectionShieldResult } from '../../shared/types';
import {
  buildReadyToPostCaption,
  getRejectionShieldPlatformSpec,
  resolveCampaignBioRequirement,
  type ShieldPlatform,
} from '../../shared/engine';
import { api } from '../lib/api';
import { CelebrationBurst } from './ui/CelebrationBurst';
import { SliceMascot3D } from './BrandMark';
import { VerticalSafeZonePreview } from './VerticalSafeZonePreview';
import { playShieldLock } from '../utils/soundFx';
import { trackEvent } from '../utils/telemetry';

const SHIELD_PLATFORMS: ShieldPlatform[] = [
  'TikTok',
  'YouTube Shorts',
  'Instagram Reels',
];

interface RejectionShieldTabProps {
  campaign: Campaign | null;
  isPro?: boolean;
  onOpenUpgrade?: () => void;
  onUserUpdated?: (user: PublicUser) => void;
}

export function RejectionShieldTab({
  campaign,
  isPro = false,
  onOpenUpgrade,
  onUserUpdated,
}: RejectionShieldTabProps) {
  const [selectedPlatform, setSelectedPlatform] = useState<ShieldPlatform>('TikTok');
  const [draftCaption, setDraftCaption] = useState('');
  const [bioUrl, setBioUrl] = useState('');
  const [durationAndFormatNotes, setDurationAndFormatNotes] = useState(
    '32s vertical 9:16 clip, original edited footage, clean captions, no watermarks'
  );
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [auditByCampaign, setAuditByCampaign] = useState<
    Record<string, RejectionShieldResult>
  >({});
  const [passBurst, setPassBurst] = useState(false);

  useEffect(() => {
    if (!campaign) return;
    const req = resolveCampaignBioRequirement(campaign);
    if (req.mode === 'url') {
      setBioUrl(req.bioUrl || '');
    } else if (req.mode === 'mention') {
      setBioUrl(req.bioMentions.join(' '));
    } else if (req.mode === 'text') {
      setBioUrl(req.bioText || '');
    } else {
      setBioUrl('');
    }
    setError(null);
    setPassBurst(false);
  }, [campaign?.id]);

  if (!campaign) {
    return (
      <section className="rounded-xl studio-card p-10 sm:p-12 text-center space-y-4 animate-studio-enter">
        <div className="flex justify-center">
          <SliceMascot3D size="md" mood="idle" />
        </div>
        <h2 className="text-base sm:text-lg font-semibold text-zinc-100 tracking-tight">
          Pre-Submit Rejection Shield
        </h2>
        <p className="text-xs sm:text-sm text-zinc-400 max-w-md mx-auto leading-relaxed">
          Analyze a campaign brief first, then audit your draft caption, bio link, and edit notes before submitting to prevent payout disqualifications.
        </p>
      </section>
    );
  }

  const auditKey = `${campaign.id}::${selectedPlatform}`;
  const audit = auditByCampaign[auditKey] || null;
  const bioReq = resolveCampaignBioRequirement(campaign);
  const platformSpec = getRejectionShieldPlatformSpec(selectedPlatform, bioReq.mode);
  const captionCharCount = draftCaption.length;
  const isCaptionOverLimit = captionCharCount > platformSpec.captionCharLimit;

  function handleLoadDraft() {
    if (!campaign) return;
    const kit = buildReadyToPostCaption(campaign, selectedPlatform);
    setDraftCaption(kit.caption);
    if (bioReq.mode === 'url') {
      setBioUrl(kit.bioUrl || bioReq.bioUrl || '');
    } else if (bioReq.mode === 'mention') {
      setBioUrl(bioReq.bioMentions.join(' '));
    } else if (bioReq.mode === 'text') {
      setBioUrl(kit.bioText || bioReq.bioText || '');
    } else {
      setBioUrl('');
    }
  }

  async function handleRunAudit(e: React.FormEvent) {
    e.preventDefault();
    if (!campaign) return;
    setLoading(true);
    setError(null);
    setPassBurst(false);
    try {
      const res = await api.runRejectionShield(campaign.id, {
        draftCaption,
        bioUrl: bioReq.mode === 'none' ? '' : bioUrl,
        durationAndFormatNotes,
        platform: selectedPlatform,
      });
      if (res?.user?.id) {
        onUserUpdated?.(res.user);
      }
      setAuditByCampaign((prev) => ({
        ...prev,
        [auditKey]: res.audit,
      }));
      trackEvent('rejection_shield_run', {
        page: '/workspace/shield',
        metadata: {
          campaignId: campaign.id,
          platform: selectedPlatform,
          verdict: res.audit.verdict,
        },
      });
      if (res.audit.verdict === 'PASS') {
        playShieldLock();
        setPassBurst(true);
        window.setTimeout(() => setPassBurst(false), 1200);
      }
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Failed to run Rejection Shield audit.'
      );
    } finally {
      setLoading(false);
    }
  }

  return (
    <section aria-labelledby="rejection-shield-heading" className="space-y-6">
      <div className="rounded-xl studio-card p-5 sm:p-6 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-zinc-800/80">
          <div className="flex items-center gap-3.5 min-w-0">
            <SliceMascot3D
              size="sm"
              mood={loading ? 'scanning' : audit?.verdict === 'PASS' ? 'verified' : 'idle'}
            />
            <div className="space-y-1 min-w-0">
              <div className="flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" strokeWidth={1.75} />
                <h2
                  id="rejection-shield-heading"
                  className="text-base sm:text-lg font-semibold text-zinc-100 tracking-tight"
                >
                  Pre-Submit Rejection Shield
                </h2>
              </div>
              <p className="text-xs sm:text-sm text-zinc-400">
                Audit your caption, bio URL, and video format against{' '}
                <span className="text-zinc-200 font-medium">{campaign.title}</span> before submitting.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={handleLoadDraft}
            className="h-9 px-3.5 rounded-lg bg-[#18181B] border border-zinc-800 hover:border-zinc-700 text-xs font-medium text-zinc-200 inline-flex items-center gap-1.5 self-start sm:self-auto cursor-pointer whitespace-nowrap shrink-0 transition-colors"
          >
            <Sparkles className="w-3.5 h-3.5 text-emerald-400" strokeWidth={1.75} />
            <span>Load Ready-to-Post Draft</span>
          </button>
        </div>

        {/* 3-Tab Platform Selector */}
        <div className="space-y-2.5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div
              role="tablist"
              aria-label="Target posting platform"
              className="inline-flex items-center p-1 rounded-lg bg-[#09090B] border border-zinc-800 self-start"
            >
              {SHIELD_PLATFORMS.map((plat) => {
                const isActive = selectedPlatform === plat;
                return (
                  <button
                    key={plat}
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    onClick={() => setSelectedPlatform(plat)}
                    className={`h-8 px-3 rounded-md text-xs font-medium whitespace-nowrap cursor-pointer transition-colors ${
                      isActive
                        ? 'bg-zinc-100 text-zinc-950 shadow-sm'
                        : 'text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    {plat}
                  </button>
                );
              })}
            </div>

            <div className="text-[11px] font-mono-num text-zinc-400">
              Limit: {platformSpec.captionCharLimit.toLocaleString('en-US')} chars
              {platformSpec.titleCharLimit
                ? ` · Title max ${platformSpec.titleCharLimit} chars`
                : ''}
              {platformSpec.recommendedTag ? ` · Tag ${platformSpec.recommendedTag}` : ''}
            </div>
          </div>

          <div className="rounded-lg bg-[#09090B] border border-zinc-800/80 px-3.5 py-2.5 text-xs text-zinc-300 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <span>{platformSpec.bioRuleSummary}</span>
            <span className="text-[11px] font-code text-zinc-400 shrink-0">
              {platformSpec.platform} Rules Active
            </span>
          </div>
        </div>

        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
          <form onSubmit={handleRunAudit} className="xl:col-span-7 space-y-4">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="shield-caption"
                  className="block text-xs font-medium text-zinc-400"
                >
                  Draft Caption &amp; Hashtags ({selectedPlatform})
                </label>
                <span
                  className={`text-[11px] font-mono-num ${
                    isCaptionOverLimit ? 'text-rose-400 font-medium' : 'text-zinc-500'
                  }`}
                >
                  {captionCharCount.toLocaleString('en-US')} /{' '}
                  {platformSpec.captionCharLimit.toLocaleString('en-US')} chars
                </span>
              </div>
              <textarea
                id="shield-caption"
                rows={4}
                value={draftCaption}
                onChange={(e) => setDraftCaption(e.target.value)}
                placeholder={`Paste your exact ${selectedPlatform} caption, @mentions, and #hashtags...`}
                className={`w-full px-3.5 py-2.5 rounded-lg bg-[#09090B] border focus:outline-none text-xs sm:text-sm font-code text-zinc-100 placeholder:text-zinc-600 transition-colors ${
                  isCaptionOverLimit
                    ? 'border-rose-500/50 focus:border-rose-400'
                    : 'border-zinc-800 focus:border-zinc-500'
                }`}
              />
            </div>

            <div
              className={
                bioReq.mode === 'none'
                  ? 'grid grid-cols-1 gap-4'
                  : 'grid grid-cols-1 md:grid-cols-2 gap-4'
              }
            >
              {bioReq.mode !== 'none' && (
                <div className="space-y-1.5">
                  <label
                    htmlFor="shield-bio-url"
                    className="block text-xs font-medium text-zinc-400"
                  >
                    {bioReq.mode === 'mention'
                      ? `${selectedPlatform} Profile Bio @mention`
                      : bioReq.mode === 'text'
                      ? `${selectedPlatform} Profile Bio Text`
                      : `${selectedPlatform} Profile Bio Link`}
                  </label>
                  <input
                    id="shield-bio-url"
                    type="text"
                    value={bioUrl}
                    onChange={(e) => setBioUrl(e.target.value)}
                    placeholder={
                      bioReq.mode === 'mention'
                        ? `e.g. ${bioReq.bioMentions[0] || '@handle'}`
                        : bioReq.mode === 'text'
                        ? bioReq.bioText || 'Enter exact required bio text...'
                        : bioReq.bioUrl || 'https://...'
                    }
                    className="w-full h-10 px-3.5 rounded-lg bg-[#09090B] border border-zinc-800 focus:border-zinc-500 focus:outline-none text-xs font-code text-zinc-100 placeholder:text-zinc-600 transition-colors"
                  />
                </div>
              )}

              <div className="space-y-1.5">
                <label
                  htmlFor="shield-format-notes"
                  className="block text-xs font-medium text-zinc-400"
                >
                  Clip Duration &amp; Format Notes
                </label>
                <input
                  id="shield-format-notes"
                  type="text"
                  value={durationAndFormatNotes}
                  onChange={(e) => setDurationAndFormatNotes(e.target.value)}
                  placeholder="e.g. 28s 9:16 vertical, original creator footage, no AI voice"
                  className="w-full h-10 px-3.5 rounded-lg bg-[#09090B] border border-zinc-800 focus:border-zinc-500 focus:outline-none text-xs sm:text-sm text-zinc-100 placeholder:text-zinc-600 transition-colors"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <span className="text-xs text-zinc-400">
                {bioReq.mode === 'none'
                  ? `Checks ${selectedPlatform} character limit, mandatory hashtags, required phrases, @mentions, and AI/clip rules.`
                  : bioReq.mode === 'mention'
                  ? `Checks ${selectedPlatform} character limit, bio @mention, mandatory hashtags, required phrases, @mentions, and AI/clip rules.`
                  : `Checks ${selectedPlatform} character limit, bio placement, mandatory hashtags, required phrases, @mentions, and AI/clip rules.`}
              </span>
              <button
                type="submit"
                disabled={loading}
                className="h-10 px-4 rounded-lg bg-zinc-100 text-zinc-950 hover:bg-white disabled:opacity-50 text-xs sm:text-sm font-medium inline-flex items-center gap-2 shadow-sm cursor-pointer whitespace-nowrap shrink-0 transition-colors"
              >
                {loading ? (
                  <Loader2 className="w-4 h-4 animate-spin" strokeWidth={1.75} />
                ) : (
                  <ShieldCheck className="w-4 h-4" strokeWidth={1.75} />
                )}
                <span>{loading ? 'Auditing Submission...' : 'Run Rejection Shield Audit'}</span>
              </button>
            </div>
          </form>

          <div className="xl:col-span-5">
            <VerticalSafeZonePreview
              platform={selectedPlatform}
              onPlatformChange={(nextPlat) => setSelectedPlatform(nextPlat)}
              hookText={campaign.rules?.requiredPhrases?.[0]?.text || ''}
              captionText={draftCaption}
              hashtags={campaign.rules?.mandatoryHashtags || []}
              mentions={campaign.rules?.requiredHandles || []}
              title="Pre-Submit 9:16 Safe-Zone Check"
            />
          </div>
        </div>

        {error && (
          <div
            role="alert"
            className="p-3.5 rounded-lg bg-rose-500/10 border border-rose-500/25 text-xs sm:text-sm font-medium text-rose-300 animate-shake"
          >
            {error}
          </div>
        )}
      </div>

      {/* Audit Verdict */}
      {audit && (() => {
        const flaggedChecks = audit.checks.filter((c) => c.status !== 'pass');
        const detectedRiskCount = Math.max(flaggedChecks.length, audit.fixesNeeded.length);
        const visibleChecks =
          isPro || detectedRiskCount === 0 ? audit.checks : audit.checks.slice(0, 2);
        const lockedChecks =
          isPro || detectedRiskCount === 0 ? [] : audit.checks.slice(2);
        const visibleFixes = isPro ? audit.fixesNeeded : audit.fixesNeeded.slice(0, 1);
        const lockedFixes = isPro ? [] : audit.fixesNeeded.slice(1);

        return (
          <div className="rounded-xl studio-card p-5 sm:p-6 space-y-5 animate-studio-enter">
            <div
              className={`relative rounded-lg border p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                audit.verdict === 'PASS'
                  ? 'bg-emerald-500/10 border-emerald-500/25'
                  : 'bg-rose-500/10 border-rose-500/25 animate-shake'
              }`}
            >
              <CelebrationBurst active={passBurst && audit.verdict === 'PASS'} />
              <div className="flex items-center gap-3.5">
                {audit.verdict === 'PASS' ? (
                  <SliceMascot3D size="sm" mood="verified" className="shrink-0" />
                ) : (
                  <ShieldAlert className="w-5 h-5 text-rose-400 shrink-0" strokeWidth={1.75} />
                )}
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`text-sm sm:text-base font-semibold ${
                        audit.verdict === 'PASS' ? 'text-emerald-400' : 'text-rose-300'
                      }`}
                    >
                      {audit.verdictLabel}
                    </span>
                    <span className="px-2 py-0.5 rounded-md bg-zinc-900 border border-zinc-800 text-[11px] font-medium text-zinc-300">
                      {selectedPlatform}
                    </span>
                    {detectedRiskCount > 0 && (
                      <span className="px-2 py-0.5 rounded-md bg-rose-500/15 border border-rose-500/30 text-[11px] font-mono-num font-medium text-rose-300">
                        {detectedRiskCount} compliance issue{detectedRiskCount === 1 ? '' : 's'} detected
                      </span>
                    )}
                  </div>
                  <p className="text-xs sm:text-sm text-zinc-200 leading-relaxed">
                    {audit.summary}
                  </p>
                </div>
              </div>
              <span className="px-2.5 py-1 rounded-md bg-[#09090B] border border-zinc-800 text-[11px] font-code text-zinc-400 shrink-0 self-start sm:self-auto">
                {audit.modelUsed}
              </span>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div className="rounded-lg bg-[#09090B] border border-zinc-800/80 p-4 space-y-3">
                <h3 className="text-xs font-semibold text-zinc-300">
                  Rule-by-Rule Audit ({audit.checks.length})
                </h3>
                <ul className="divide-y divide-zinc-800/70">
                  {visibleChecks.map((c, idx) => (
                    <li key={idx} className="py-2.5 first:pt-0 last:pb-0 flex items-start gap-2.5 text-xs">
                      {c.status === 'pass' ? (
                        <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" strokeWidth={1.75} />
                      ) : c.status === 'warning' ? (
                        <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" strokeWidth={1.75} />
                      ) : (
                        <XCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" strokeWidth={1.75} />
                      )}
                      <div className="space-y-0.5 min-w-0">
                        <div className="font-medium text-zinc-100">{c.rule}</div>
                        <p className="text-zinc-400 leading-relaxed">{c.detail}</p>
                      </div>
                    </li>
                  ))}
                </ul>

                {lockedChecks.length > 0 && (
                  <div className="relative rounded-lg border border-zinc-800/80 overflow-hidden mt-2">
                    <ul
                      aria-hidden="true"
                      className="divide-y divide-zinc-800/70 p-3 blur-sm select-none pointer-events-none opacity-60"
                    >
                      {lockedChecks.map((c, idx) => (
                        <li key={idx} className="py-2 flex items-start gap-2.5 text-xs">
                          <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" strokeWidth={1.75} />
                          <div className="space-y-0.5 min-w-0">
                            <div className="font-medium text-zinc-100">{c.rule}</div>
                            <p className="text-zinc-400 leading-relaxed">{c.detail}</p>
                          </div>
                        </li>
                      ))}
                    </ul>
                    <div className="absolute inset-0 flex items-center justify-center p-3 bg-[#09090B]/50 backdrop-blur-[2px]">
                      <button
                        type="button"
                        onClick={() => onOpenUpgrade?.()}
                        className="h-9 px-4 rounded-lg bg-zinc-100 text-zinc-950 hover:bg-white text-xs font-medium shadow-sm inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                      >
                        <Lock className="w-3.5 h-3.5" strokeWidth={1.75} />
                        <span>Unlock Full Audit ({lockedChecks.length} more checks)</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>

              <div className="rounded-lg bg-[#09090B] border border-zinc-800/80 p-4 space-y-3">
                <h3 className="text-xs font-semibold text-zinc-300">
                  Fixes Needed Before Submitting
                </h3>
                {audit.fixesNeeded.length === 0 ? (
                  <div className="rounded-lg bg-emerald-500/10 border border-emerald-500/20 p-3.5 text-xs font-medium text-emerald-400 flex items-center gap-2">
                    <CheckCircle2 className="w-4 h-4 shrink-0" strokeWidth={1.75} />
                    <span>No blocking fixes detected. Your draft satisfies all extracted campaign requirements.</span>
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    <ul className="space-y-2 text-xs text-zinc-200">
                      {visibleFixes.map((fix, idx) => (
                        <li
                          key={idx}
                          className="rounded-lg bg-[#111113] border border-rose-500/25 px-3.5 py-2.5 leading-relaxed"
                        >
                          {fix}
                        </li>
                      ))}
                    </ul>

                    {lockedFixes.length > 0 && (
                      <div className="relative rounded-xl border border-zinc-800/80 overflow-hidden bg-[#111113]/60">
                        <ul
                          aria-hidden="true"
                          className="space-y-2 text-xs text-zinc-200 p-3 blur-sm select-none pointer-events-none opacity-60"
                        >
                          {lockedFixes.map((fix, idx) => (
                            <li
                              key={idx}
                              className="rounded-lg bg-[#09090B] border border-rose-500/25 px-3.5 py-2.5 leading-relaxed"
                            >
                              {fix}
                            </li>
                          ))}
                        </ul>
                        <div className="absolute inset-0 flex items-center justify-center p-4 bg-[#09090B]/50 backdrop-blur-[2px]">
                          <div className="w-full max-w-sm rounded-xl bg-[#111113]/95 border border-zinc-800 p-4 text-center space-y-2.5 shadow-2xl">
                            <div className="w-8 h-8 rounded-lg bg-[#18181B] border border-zinc-800 flex items-center justify-center mx-auto text-rose-400">
                              <Lock className="w-4 h-4" strokeWidth={1.75} />
                            </div>
                            <div className="text-xs font-semibold text-zinc-100">
                              {lockedFixes.length} additional remediation step{lockedFixes.length === 1 ? '' : 's'} detected
                            </div>
                            <p className="text-[11px] text-zinc-400">
                              Prevent payout disqualifications by viewing every flagged rule and exact fix.
                            </p>
                            <button
                              type="button"
                              onClick={() => onOpenUpgrade?.()}
                              className="h-9 px-4 rounded-lg bg-zinc-100 text-zinc-950 hover:bg-white text-xs font-medium shadow-sm inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                            >
                              <span>Unlock Full Audit</span>
                            </button>
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>
        );
      })()}
    </section>
  );
}

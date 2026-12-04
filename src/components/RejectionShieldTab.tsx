import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Loader2,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  XCircle,
} from 'lucide-react';
import type { Campaign, RejectionShieldResult } from '../../shared/types';
import { buildReadyToPostCaption } from '../../shared/engine';
import { api } from '../lib/api';
import { CelebrationBurst } from './ui/CelebrationBurst';

interface RejectionShieldTabProps {
  campaign: Campaign | null;
}

export function RejectionShieldTab({ campaign }: RejectionShieldTabProps) {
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
    setBioUrl(campaign.rules?.requiredBioUrls?.[0]?.url || '');
    setError(null);
    setPassBurst(false);
  }, [campaign?.id]);

  if (!campaign) {
    return (
      <section className="rounded-3xl bg-[#131B31] border-2 border-white/15 p-8 sm:p-12 text-center space-y-3 shadow-[0_14px_40px_rgba(0,0,0,0.35)] animate-pop">
        <div className="w-12 h-12 rounded-2xl bg-[#34D399]/15 border-2 border-[#34D399]/35 flex items-center justify-center mx-auto">
          <ShieldCheck className="w-6 h-6 text-[#34D399]" />
        </div>
        <h2 className="font-display text-lg sm:text-xl font-extrabold text-[#FAFAFA]">
          Pre-Submit Rejection Shield 🛡️
        </h2>
        <p className="text-xs sm:text-sm text-[#A1A1AA] max-w-md mx-auto">
          Analyze a campaign brief first, then audit your draft caption, bio link, and edit notes before submitting to prevent payout disqualifications.
        </p>
      </section>
    );
  }

  const audit = auditByCampaign[campaign.id] || null;

  function handleLoadDraft() {
    if (!campaign) return;
    const kit = buildReadyToPostCaption(campaign, 'TikTok');
    setDraftCaption(kit.caption);
    if (kit.bioUrl) setBioUrl(kit.bioUrl);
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
        bioUrl,
        durationAndFormatNotes,
      });
      setAuditByCampaign((prev) => ({
        ...prev,
        [campaign.id]: res.audit,
      }));
      if (res.audit.verdict === 'PASS') {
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
      <div className="rounded-3xl bg-[#131B31] border-2 border-white/15 p-5 sm:p-6 space-y-5 shadow-[0_14px_40px_rgba(0,0,0,0.35)]">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-white/10">
          <div className="space-y-1">
            <div className="flex items-center gap-2.5">
              <span className="w-8 h-8 rounded-xl bg-[#34D399]/15 border border-[#34D399]/35 flex items-center justify-center shrink-0">
                <ShieldCheck className="w-4 h-4 text-[#34D399]" />
              </span>
              <h2
                id="rejection-shield-heading"
                className="font-display text-base sm:text-xl font-extrabold text-[#FAFAFA]"
              >
                Pre-Submit Rejection Shield 🛡️
              </h2>
            </div>
            <p className="text-xs sm:text-sm text-[#A1A1AA]">
              Audit your caption, bio URL, and video format against{' '}
              <span className="text-[#FAFAFA] font-semibold">{campaign.title}</span> before submitting.
            </p>
          </div>

          <button
            type="button"
            onClick={handleLoadDraft}
            className="min-h-[44px] px-4 py-2 rounded-2xl btn-3d-surface text-xs font-bold text-[#FAFAFA] inline-flex items-center gap-1.5 self-start sm:self-auto cursor-pointer whitespace-nowrap shrink-0"
          >
            <Sparkles className="w-3.5 h-3.5 text-[#22D3EE]" />
            <span>Load Ready-to-Post Draft ✨</span>
          </button>
        </div>

        <form onSubmit={handleRunAudit} className="space-y-4">
          <div className="space-y-1.5">
            <label
              htmlFor="shield-caption"
              className="block text-[11px] font-bold uppercase tracking-wider text-[#A1A1AA]"
            >
              Draft Caption &amp; Hashtags
            </label>
            <textarea
              id="shield-caption"
              rows={4}
              value={draftCaption}
              onChange={(e) => setDraftCaption(e.target.value)}
              placeholder="Paste your exact TikTok / Reels / Shorts title + caption + hashtags..."
              className="w-full px-4 py-3 rounded-2xl bg-[#080D1A] border-2 border-white/15 focus:border-[#34D399] focus:outline-none text-xs sm:text-sm font-mono-num text-[#FAFAFA] placeholder:text-[#71717A]"
            />
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label
                htmlFor="shield-bio-url"
                className="block text-[11px] font-bold uppercase tracking-wider text-[#A1A1AA]"
              >
                Profile Bio Link
              </label>
              <input
                id="shield-bio-url"
                type="text"
                value={bioUrl}
                onChange={(e) => setBioUrl(e.target.value)}
                placeholder="https://... (leave blank if no bio link required)"
                className="w-full min-h-[46px] px-4 py-2.5 rounded-2xl bg-[#080D1A] border-2 border-white/15 focus:border-[#34D399] focus:outline-none text-xs font-mono-num text-[#FAFAFA] placeholder:text-[#71717A]"
              />
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="shield-format-notes"
                className="block text-[11px] font-bold uppercase tracking-wider text-[#A1A1AA]"
              >
                Clip Duration &amp; Format Notes
              </label>
              <input
                id="shield-format-notes"
                type="text"
                value={durationAndFormatNotes}
                onChange={(e) => setDurationAndFormatNotes(e.target.value)}
                placeholder="e.g. 28s 9:16 vertical, original creator footage, no AI voice"
                className="w-full min-h-[46px] px-4 py-2.5 rounded-2xl bg-[#080D1A] border-2 border-white/15 focus:border-[#34D399] focus:outline-none text-xs sm:text-sm text-[#FAFAFA] placeholder:text-[#71717A]"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <span className="text-xs text-[#A1A1AA]">
              Checks mandatory hashtags, required phrases, @mentions, bio URL, and prohibited AI/clip restrictions.
            </span>
            <button
              type="submit"
              disabled={loading}
              className="min-h-[46px] px-5 py-2.5 rounded-2xl btn-3d-emerald disabled:opacity-50 text-xs sm:text-sm font-extrabold inline-flex items-center gap-2 cursor-pointer whitespace-nowrap shrink-0"
            >
              {loading ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <ShieldCheck className="w-4 h-4" />
              )}
              <span>{loading ? 'Auditing Submission...' : 'Run Rejection Shield Audit 🛡️'}</span>
            </button>
          </div>
        </form>

        {error && (
          <div
            role="alert"
            className="p-3.5 rounded-2xl bg-[#F43F5E]/15 border-2 border-[#F43F5E]/40 text-xs sm:text-sm font-medium text-[#FCA5A5] animate-shake"
          >
            {error}
          </div>
        )}
      </div>

      {/* Audit Verdict */}
      {audit && (
        <div className="rounded-3xl bg-[#131B31] border-2 border-white/15 p-5 sm:p-6 space-y-5 shadow-[0_14px_40px_rgba(0,0,0,0.35)] animate-pop">
          <div
            className={`relative rounded-2xl border-2 p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
              audit.verdict === 'PASS'
                ? 'bg-[#34D399]/12 border-[#34D399]/45'
                : 'bg-[#F43F5E]/12 border-[#F43F5E]/45 animate-shake'
            }`}
          >
            <CelebrationBurst active={passBurst && audit.verdict === 'PASS'} />
            <div className="flex items-start gap-3">
              {audit.verdict === 'PASS' ? (
                <ShieldCheck className="w-6 h-6 text-[#34D399] shrink-0 mt-0.5" />
              ) : (
                <ShieldAlert className="w-6 h-6 text-[#F43F5E] shrink-0 mt-0.5" />
              )}
              <div className="space-y-1">
                <div
                  className={`font-display text-base sm:text-lg font-extrabold ${
                    audit.verdict === 'PASS' ? 'text-[#34D399]' : 'text-[#FCA5A5]'
                  }`}
                >
                  {audit.verdict === 'PASS' ? `${audit.verdictLabel} 🎉` : audit.verdictLabel}
                </div>
                <p className="text-xs sm:text-sm text-[#FAFAFA] leading-relaxed">
                  {audit.summary}
                </p>
              </div>
            </div>
            <span className="px-2.5 py-1 rounded-xl bg-[#080D1A]/70 border border-white/10 text-[11px] font-mono-num text-[#CBD5E1] shrink-0 self-start sm:self-auto">
              {audit.modelUsed}
            </span>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="rounded-2xl bg-[#080D1A] border-2 border-white/10 p-4 space-y-3">
              <h3 className="text-xs font-extrabold uppercase tracking-wider text-[#A1A1AA]">
                Rule-by-Rule Audit ({audit.checks.length})
              </h3>
              <ul className="divide-y divide-white/10">
                {audit.checks.map((c, idx) => (
                  <li key={idx} className="py-2.5 first:pt-0 last:pb-0 flex items-start gap-2.5 text-xs">
                    {c.status === 'pass' ? (
                      <CheckCircle2 className="w-4 h-4 text-[#34D399] shrink-0 mt-0.5" />
                    ) : c.status === 'warning' ? (
                      <AlertTriangle className="w-4 h-4 text-[#FBBF24] shrink-0 mt-0.5" />
                    ) : (
                      <XCircle className="w-4 h-4 text-[#F43F5E] shrink-0 mt-0.5" />
                    )}
                    <div className="space-y-0.5 min-w-0">
                      <div className="font-bold text-[#FAFAFA]">{c.rule}</div>
                      <p className="text-[#A1A1AA] leading-relaxed">{c.detail}</p>
                    </div>
                  </li>
                ))}
              </ul>
            </div>

            <div className="rounded-2xl bg-[#080D1A] border-2 border-white/10 p-4 space-y-3">
              <h3 className="text-xs font-extrabold uppercase tracking-wider text-[#A1A1AA]">
                Fixes Needed Before Submitting
              </h3>
              {audit.fixesNeeded.length === 0 ? (
                <div className="rounded-2xl bg-[#34D399]/10 border border-[#34D399]/30 p-3.5 text-xs font-semibold text-[#34D399]">
                  ✨ No blocking fixes detected! Your draft satisfies all extracted campaign requirements.
                </div>
              ) : (
                <ul className="space-y-2 text-xs text-[#FAFAFA]">
                  {audit.fixesNeeded.map((fix, idx) => (
                    <li
                      key={idx}
                      className="rounded-2xl bg-[#131B31] border border-[#F43F5E]/35 px-3.5 py-2.5 leading-relaxed"
                    >
                      {fix}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}

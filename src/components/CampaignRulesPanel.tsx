import React, { useState } from 'react';
import {
  AlertTriangle,
  AtSign,
  Ban,
  Calendar,
  Check,
  Copy,
  ExternalLink,
  FileText,
  Hash,
  Link2,
  ListChecks,
} from 'lucide-react';
import type { Campaign, RuleEntry } from '../../shared/types';
import {
  isStandaloneSourceLabelNoise,
  stripTrailingSourceLabel,
} from '../../shared/engine';

interface CampaignRulesPanelProps {
  campaign: Campaign;
  onOpenCookieSettings: () => void;
}

export function CampaignRulesPanel({
  campaign,
  onOpenCookieSettings,
}: CampaignRulesPanelProps) {
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const rules = campaign.rules || {
    aiBanned: false,
    aiBanReasons: [],
    mandatoryHashtags: [],
    requiredPhrases: [],
    requiredHandles: [],
    requiredBioUrls: [],
    contentRules: [],
    prohibitedContent: [],
    otherRequirements: [],
  };

  const cleanRuleList = (entries: RuleEntry[]) =>
    entries
      .map((entry) => ({
        ...entry,
        text: stripTrailingSourceLabel(entry.text),
      }))
      .filter((entry) => entry.text && !isStandaloneSourceLabelNoise(entry.text));

  const extractedRequirementRules = cleanRuleList([
    ...(rules.contentRules || []),
    ...(rules.otherRequirements || []),
  ]);
  const prohibitedRules = cleanRuleList(rules.prohibitedContent || []);

  const docMaterials = (campaign.materials || []).filter((m) => m.type === 'Doc');
  const accountMaterials = (campaign.materials || []).filter(
    (m) => m.type === 'Example Account' || m.type === 'Example Channel'
  );
  const allHandles = Array.from(
    new Set([
      ...(rules.requiredHandles || []),
      ...accountMaterials
        .map((m) => {
          const match = m.url.match(/@[A-Za-z0-9._-]+/);
          return match ? match[0] : m.label;
        })
        .filter(Boolean),
    ])
  );

  function copyValue(id: string, text: string) {
    navigator.clipboard?.writeText(text).catch(() => {});
    setCopiedId(id);
    window.setTimeout(() => setCopiedId(null), 1500);
  }

  return (
    <section
      aria-labelledby="campaign-rules-heading"
      className="rounded-xl bg-[#121216] border border-white/10 p-5 sm:p-6 space-y-6"
    >
      {/* Header: Title, URL, Start Date Cutoff */}
      <div className="flex flex-col md:flex-row md:items-start justify-between gap-4 pb-5 border-b border-white/10">
        <div className="space-y-2 min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-[#06B6D4]">
              Campaign Rules &amp; Requirements
            </span>
            {campaign.servedFromCache && (
              <span className="text-[11px] px-2 py-0.5 rounded bg-white/[0.06] text-[#A1A1AA] border border-white/10">
                Cached
              </span>
            )}
          </div>
          <h2
            id="campaign-rules-heading"
            className="text-lg sm:text-xl font-bold text-[#FAFAFA] tracking-tight break-words"
          >
            {campaign.title}
          </h2>
          {campaign.summary && (
            <p className="text-xs sm:text-sm text-[#A1A1AA] max-w-3xl leading-relaxed">
              {campaign.summary}
            </p>
          )}
          {campaign.url && (
            <a
              href={campaign.url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 text-xs text-[#06B6D4] hover:underline break-all"
            >
              <ExternalLink className="w-3.5 h-3.5 shrink-0" />
              <span>{campaign.url}</span>
            </a>
          )}
        </div>

        {/* Strict Start Date Cutoff */}
        <div className="shrink-0 rounded-lg bg-[#09090B] border border-white/10 px-4 py-3 min-w-[210px] space-y-1">
          <div className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wider text-[#71717A]">
            <Calendar className="w-3.5 h-3.5 text-[#06B6D4]" />
            <span>Campaign Start Date</span>
          </div>
          <div className="text-base font-bold font-mono-num text-[#FAFAFA]">
            {campaign.startDate || 'Not detected'}
          </div>
          <p className="text-[11px] text-[#71717A]">
            {campaign.startDate
              ? 'Videos before this date are excluded.'
              : 'No start date found on campaign page.'}
          </p>
        </div>
      </div>

      {/* Warning if materials/session blocked */}
      {(campaign.status === 'partial' || campaign.materialsLocked) && (
        <div className="p-3.5 rounded-lg bg-[#F59E0B]/10 border border-[#F59E0B]/30 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 text-xs text-[#F59E0B]">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>
              {campaign.materialsLocked
                ? 'Some linked campaign materials or brief sections require an active Content Rewards session cookie.'
                : 'Campaign rules were only partially accessible. Refresh your session cookie if details appear incomplete.'}
            </span>
          </div>
          <button
            type="button"
            onClick={onOpenCookieSettings}
            className="px-3 py-1.5 rounded-lg bg-[#F59E0B]/20 hover:bg-[#F59E0B]/30 border border-[#F59E0B]/40 text-xs font-semibold text-[#FAFAFA] cursor-pointer"
          >
            Update Session Cookie
          </button>
        </div>
      )}

      {/* Search & Compliance Signals Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {/* 1. Mandatory Hashtags */}
        <div className="rounded-lg bg-[#09090B] border border-white/10 p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-[#FAFAFA]">
              <Hash className="w-3.5 h-3.5 text-[#06B6D4]" />
              <span>Mandatory Hashtags</span>
            </div>
            {rules.mandatoryHashtags.length > 0 && (
              <button
                type="button"
                onClick={() =>
                  copyValue('all-tags', rules.mandatoryHashtags.join(' '))
                }
                className="text-[11px] text-[#06B6D4] hover:underline flex items-center gap-1 cursor-pointer"
              >
                {copiedId === 'all-tags' ? (
                  <>
                    <Check className="w-3 h-3" />
                    Copied
                  </>
                ) : (
                  <>
                    <Copy className="w-3 h-3" />
                    Copy all
                  </>
                )}
              </button>
            )}
          </div>

          {rules.mandatoryHashtags.length === 0 ? (
            <p className="text-xs text-[#71717A]">
              No mandatory hashtags extracted.
            </p>
          ) : (
            <div className="flex flex-wrap gap-1.5">
              {rules.mandatoryHashtags.map((tag) => (
                <button
                  key={tag}
                  type="button"
                  onClick={() => copyValue(`tag-${tag}`, tag)}
                  className="px-2.5 py-1 rounded-md bg-[#121216] hover:bg-white/[0.06] border border-white/10 text-xs font-mono-num text-[#FAFAFA] cursor-pointer transition-colors"
                  title="Click to copy hashtag"
                >
                  {copiedId === `tag-${tag}` ? `${tag} ✓` : tag}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* 2. Required Title / Caption Keywords */}
        <div className="rounded-lg bg-[#09090B] border border-white/10 p-4 space-y-3">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-[#FAFAFA]">
            <ListChecks className="w-3.5 h-3.5 text-[#06B6D4]" />
            <span>Required Title / Caption Keywords</span>
          </div>

          {rules.requiredPhrases.length === 0 ? (
            <p className="text-xs text-[#71717A]">
              No exact required caption phrases extracted.
            </p>
          ) : (
            <ul className="space-y-2">
              {rules.requiredPhrases.map((phrase, idx) => (
                <li
                  key={`${phrase.text}-${idx}`}
                  className="flex items-start justify-between gap-2 text-xs text-[#FAFAFA] bg-[#121216] border border-white/10 rounded-md px-2.5 py-2"
                >
                  <div className="space-y-0.5 min-w-0">
                    <div className="break-words font-medium">&ldquo;{phrase.text}&rdquo;</div>
                    <div className="text-[11px] text-[#71717A]">
                      {phrase.source}
                      {phrase.appliesWhenKeywords?.length
                        ? ` · Only for ${phrase.appliesWhenKeywords.join(', ')}`
                        : ''}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => copyValue(`phrase-${idx}`, phrase.text)}
                    aria-label="Copy required phrase"
                    className="p-1 text-[#71717A] hover:text-[#FAFAFA] shrink-0 cursor-pointer"
                  >
                    {copiedId === `phrase-${idx}` ? (
                      <Check className="w-3.5 h-3.5 text-[#10B981]" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        {/* 3. Required Mentions, Channels & Bio Links */}
        <div className="rounded-lg bg-[#09090B] border border-white/10 p-4 space-y-3">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-[#FAFAFA]">
            <AtSign className="w-3.5 h-3.5 text-[#06B6D4]" />
            <span>Account Mentions &amp; Bio Links</span>
          </div>

          {allHandles.length === 0 && rules.requiredBioUrls.length === 0 ? (
            <p className="text-xs text-[#71717A]">
              No required @handles or bio links extracted.
            </p>
          ) : (
            <div className="space-y-2.5">
              {allHandles.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {allHandles.map((handle) => (
                    <span
                      key={handle}
                      className="px-2.5 py-1 rounded-md bg-[#121216] border border-white/10 text-xs font-mono-num text-[#FAFAFA]"
                    >
                      {handle}
                    </span>
                  ))}
                </div>
              )}

              {rules.requiredBioUrls.map((bio, idx) => (
                <a
                  key={`${bio.url}-${idx}`}
                  href={bio.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center gap-1.5 text-xs text-[#06B6D4] hover:underline break-all"
                >
                  <Link2 className="w-3.5 h-3.5 shrink-0" />
                  <span>{bio.url}</span>
                </a>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Verbatim Rules & Prohibited Content */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="rounded-lg bg-[#09090B] border border-white/10 p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-[#A1A1AA]">
              Extracted Rules &amp; Requirements ({extractedRequirementRules.length})
            </h3>
          </div>

          {extractedRequirementRules.length === 0 ? (
            <p className="text-xs text-[#71717A]">
              No explicit bullet rules extracted from this campaign page or linked docs.
            </p>
          ) : (
            <ul className="space-y-2 text-xs text-[#FAFAFA]">
              {extractedRequirementRules.map((rule, idx) => (
                <li
                  key={`${rule.text}-${idx}`}
                  className="py-1.5 border-b border-white/5 last:border-b-0 leading-relaxed break-words"
                >
                  {rule.text}
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="rounded-lg bg-[#09090B] border border-white/10 p-4 space-y-3">
          <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-[#F43F5E]">
            <Ban className="w-3.5 h-3.5" />
            <span>Prohibited / Restrictions ({prohibitedRules.length})</span>
          </div>

          {prohibitedRules.length === 0 && !rules.aiBanned ? (
            <p className="text-xs text-[#71717A]">
              No explicit prohibitions extracted.
            </p>
          ) : (
            <ul className="space-y-2 text-xs text-[#FAFAFA]">
              {rules.aiBanned && rules.aiBanReasons.length === 0 && (
                <li className="py-1.5 text-[#F59E0B] font-medium">
                  Original creator footage required (AI-generated video prohibited).
                </li>
              )}
              {prohibitedRules.map((rule, idx) => (
                <li
                  key={`${rule.text}-${idx}`}
                  className="py-1.5 border-b border-white/5 last:border-b-0 leading-relaxed break-words"
                >
                  {rule.text}
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      {/* Linked External Docs (Google Docs / Notion) */}
      {docMaterials.length > 0 && (
        <div className="rounded-lg bg-[#09090B] border border-white/10 p-4 space-y-2.5">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-[#FAFAFA]">
            <FileText className="w-3.5 h-3.5 text-[#06B6D4]" />
            <span>Linked External Rule Docs ({docMaterials.length})</span>
          </div>
          <div className="divide-y divide-white/5">
            {docMaterials.map((doc) => (
              <div
                key={doc.id}
                className="py-2 flex flex-wrap items-center justify-between gap-2 text-xs"
              >
                <a
                  href={doc.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-[#06B6D4] hover:underline inline-flex items-center gap-1.5 break-all"
                >
                  <ExternalLink className="w-3 h-3 shrink-0" />
                  <span>{doc.label}</span>
                  <span className="text-[#71717A] truncate max-w-md">
                    ({doc.url})
                  </span>
                </a>
                <span
                  className={`text-[11px] font-mono-num shrink-0 ${
                    doc.docReadStatus === 'read'
                      ? 'text-[#10B981]'
                      : 'text-[#F59E0B]'
                  }`}
                >
                  {doc.docReadStatus === 'read'
                    ? `Read · ${(doc.docCharCount || 0).toLocaleString()} chars`
                    : 'Private / Blocked'}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}

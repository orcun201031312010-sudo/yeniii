import crypto from 'node:crypto';
import { Router, type Request, type Response } from 'express';
import type { Campaign, SharedCampaignSnapshot } from '../../shared/types';
import {
  calculateCampaignOpportunityScore,
  computeCampaignRulesCount,
  normalizeCampaignSlug,
  sanitizeHtmlText,
} from '../../shared/engine';
import {
  getDbSnapshot,
  getSharedCampaignSnapshot,
  maskActorHandle,
  saveSharedCampaignSnapshot,
} from '../db';
import { type AuthedRequest, requireAuth } from '../middleware/auth';
import { createRateLimiter } from '../middleware/rateLimit';

export const snapshotsRouter = Router();

const snapshotCreateLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  maxRequests: 30,
  message: 'Too many snapshot links created. Please wait a moment.',
});

const TOKEN_PATTERN = /^[a-zA-Z0-9_-]{6,64}$/;

export function sanitizeSnapshotUrl(raw?: string | null): string | undefined {
  if (!raw || typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
    return undefined;
  } catch {
    return undefined;
  }
}

function sanitizeRuleItems(
  items:
    | Array<{
        text: string;
        source?: string;
        docUrl?: string;
        appliesWhenKeywords?: string[];
      }>
    | undefined
) {
  if (!Array.isArray(items)) return [];
  return items
    .map((item) => {
      const cleanText = sanitizeHtmlText(String(item?.text || ''));
      const cleanSource = sanitizeHtmlText(String(item?.source || 'Brief')) || 'Brief';
      const cleanDocUrl = sanitizeSnapshotUrl(item?.docUrl);
      const cleanKeywords = Array.isArray(item?.appliesWhenKeywords)
        ? item.appliesWhenKeywords
            .map((k) => sanitizeHtmlText(String(k || '')))
            .filter(Boolean)
        : undefined;
      return {
        text: cleanText,
        source: cleanSource,
        ...(cleanDocUrl ? { docUrl: cleanDocUrl } : {}),
        ...(cleanKeywords && cleanKeywords.length > 0
          ? { appliesWhenKeywords: cleanKeywords }
          : {}),
      };
    })
    .filter((item) => item.text.length > 0);
}

function sanitizeBioUrlEntries(
  entries:
    | Array<{ url: string; source?: string; docUrl?: string } | string>
    | undefined
) {
  if (!Array.isArray(entries)) return [];
  const clean: Array<{ url: string; source: string; docUrl?: string }> = [];
  for (const entry of entries) {
    const rawUrl = typeof entry === 'string' ? entry : entry?.url;
    const safeUrl = sanitizeSnapshotUrl(rawUrl);
    if (!safeUrl) continue;
    const rawSource = typeof entry === 'string' ? 'Brief' : entry?.source;
    const rawDocUrl = typeof entry === 'string' ? undefined : entry?.docUrl;
    const safeDocUrl = sanitizeSnapshotUrl(rawDocUrl);
    clean.push({
      url: safeUrl,
      source: sanitizeHtmlText(String(rawSource || 'Brief')) || 'Brief',
      ...(safeDocUrl ? { docUrl: safeDocUrl } : {}),
    });
  }
  return clean;
}

function sanitizeStringList(list: string[] | undefined): string[] {
  if (!Array.isArray(list)) return [];
  return list.map((s) => sanitizeHtmlText(String(s || ''))).filter(Boolean);
}

export function sanitizeCampaignSnapshot(
  snapshot: SharedCampaignSnapshot
): SharedCampaignSnapshot {
  const safeCampaignUrl = sanitizeSnapshotUrl(snapshot.url) || '';
  const safeBrandLogoUrl = sanitizeSnapshotUrl(snapshot.brandLogoUrl);

  const rawRules = snapshot.rules || ({} as SharedCampaignSnapshot['rules']);
  const sanitizedBioUrls = sanitizeBioUrlEntries(rawRules.requiredBioUrls);
  const safeBioRuleUrl = sanitizeSnapshotUrl(rawRules.bioRule?.requiredBioUrl);
  const cleanBioRuleText = rawRules.bioRule?.requiredBioText
    ? sanitizeHtmlText(rawRules.bioRule.requiredBioText)
    : undefined;

  const sanitizedRules: SharedCampaignSnapshot['rules'] = {
    ...rawRules,
    aiBanReasons: sanitizeStringList(rawRules.aiBanReasons),
    requiredBioUrls: sanitizedBioUrls,
    ...(rawRules.bioRule
      ? {
          bioRule: {
            ...(cleanBioRuleText ? { requiredBioText: cleanBioRuleText } : {}),
            ...(safeBioRuleUrl ? { requiredBioUrl: safeBioRuleUrl } : {}),
          },
        }
      : {}),
    ...(rawRules.pinnedCommentRule
      ? { pinnedCommentRule: sanitizeHtmlText(rawRules.pinnedCommentRule) }
      : {}),
    ...(rawRules.audienceGeoRequirement
      ? { audienceGeoRequirement: sanitizeHtmlText(rawRules.audienceGeoRequirement) }
      : {}),
    ...(Array.isArray(rawRules.groupLinks)
      ? {
          groupLinks: rawRules.groupLinks
            .map((g) => sanitizeSnapshotUrl(g))
            .filter((g): g is string => Boolean(g)),
        }
      : {}),
    ...(Array.isArray(rawRules.exampleCaptions)
      ? { exampleCaptions: sanitizeStringList(rawRules.exampleCaptions) }
      : {}),
    mandatoryHashtags: sanitizeStringList(rawRules.mandatoryHashtags),
    requiredHandles: sanitizeStringList(rawRules.requiredHandles),
    requiredPhrases: sanitizeRuleItems(rawRules.requiredPhrases),
    contentRules: sanitizeRuleItems(rawRules.contentRules),
    otherRequirements: sanitizeRuleItems(rawRules.otherRequirements),
    prohibitedContent: sanitizeRuleItems(rawRules.prohibitedContent),
  };

  const sanitizedMaterials = Array.isArray(snapshot.materials)
    ? snapshot.materials
        .map((mat) => {
          const cleanUrl = sanitizeSnapshotUrl(mat?.url);
          if (!cleanUrl) return null;
          return {
            ...mat,
            label: sanitizeHtmlText(String(mat?.label || 'Campaign Asset')),
            url: cleanUrl,
          };
        })
        .filter((m): m is NonNullable<typeof m> => m !== null)
    : undefined;

  const sanitizedTopVideos = Array.isArray(snapshot.topVideos)
    ? snapshot.topVideos.map((v) => ({
        ...v,
        ...(v.title ? { title: sanitizeHtmlText(v.title) } : {}),
        caption: sanitizeHtmlText(String(v.caption || '')),
        authorHandle: sanitizeHtmlText(String(v.authorHandle || '@creator')),
        videoUrl: sanitizeSnapshotUrl(v.videoUrl) || '',
        hashtags: sanitizeStringList(v.hashtags),
        ...(v.matchExplanation
          ? { matchExplanation: sanitizeHtmlText(v.matchExplanation) }
          : {}),
      }))
    : [];

  const cleanSummary = snapshot.summary
    ? sanitizeHtmlText(snapshot.summary).slice(0, 600)
    : undefined;
  const cleanCutoffDate = snapshot.cutoffDate
    ? sanitizeHtmlText(snapshot.cutoffDate)
    : undefined;

  return {
    ...snapshot,
    title: sanitizeHtmlText(String(snapshot.title || 'Campaign Brief')),
    summary: cleanSummary || undefined,
    url: safeCampaignUrl,
    brandLogoUrl: safeBrandLogoUrl || undefined,
    rules: sanitizedRules,
    materials: sanitizedMaterials && sanitizedMaterials.length > 0 ? sanitizedMaterials : undefined,
    topVideos: sanitizedTopVideos,
    cutoffDate: cleanCutoffDate || undefined,
    creatorMasked: sanitizeHtmlText(String(snapshot.creatorMasked || 'Clipper')),
  };
}

export function buildSharedCampaignSnapshot(params: {
  campaign: Campaign;
  creatorHandleOrEmail?: string | null;
  token?: string;
}): SharedCampaignSnapshot {
  const { campaign, creatorHandleOrEmail } = params;
  const token =
    params.token && TOKEN_PATTERN.test(params.token)
      ? params.token
      : crypto.randomBytes(9).toString('base64url');

  const topVideos = (
    Array.isArray(campaign.topVideos) && campaign.topVideos.length > 0
      ? campaign.topVideos
      : campaign.videos || []
  )
    .filter((v) => v.verificationTier !== 'rejected')
    .slice(0, 5);

  const opportunityScore =
    typeof campaign.opportunityScore === 'number' && Number.isFinite(campaign.opportunityScore)
      ? Math.round(campaign.opportunityScore)
      : calculateCampaignOpportunityScore({
          budgetRemaining: campaign.budgetRemaining,
          budgetRemainingPercent: campaign.budgetRemainingPercent,
          cpmRate: campaign.cpmRate,
          viewsToBeatTop5: campaign.kpis?.viewsToBeat5th ?? campaign.viewsToBeatTop5 ?? 0,
          aiBanned: Boolean(campaign.rules?.aiBanned),
        });

  return sanitizeCampaignSnapshot({
    token,
    campaignId: campaign.id,
    campaignSlug: normalizeCampaignSlug(
      campaign.campaignSlug || campaign.crCampaignId || campaign.url || campaign.id
    ),
    title: campaign.title,
    ...(campaign.summary ? { summary: campaign.summary.slice(0, 600) } : {}),
    url: campaign.url,
    cpmRate:
      typeof campaign.cpmRate === 'number' && Number.isFinite(campaign.cpmRate)
        ? Number(campaign.cpmRate.toFixed(2))
        : 0,
    ...(campaign.platformCpms ? { platformCpms: campaign.platformCpms } : {}),
    rulesCount: computeCampaignRulesCount(campaign),
    rules: campaign.rules,
    ...(campaign.brandLogoUrl ? { brandLogoUrl: campaign.brandLogoUrl } : {}),
    ...(Array.isArray(campaign.materials) && campaign.materials.length > 0
      ? { materials: campaign.materials.slice(0, 30) }
      : {}),
    topVideos,
    ...(typeof campaign.budgetRemaining === 'number' && Number.isFinite(campaign.budgetRemaining)
      ? { budgetRemaining: campaign.budgetRemaining }
      : {}),
    ...(typeof campaign.budgetRemainingPercent === 'number' &&
    Number.isFinite(campaign.budgetRemainingPercent)
      ? { budgetRemainingPercent: campaign.budgetRemainingPercent }
      : {}),
    opportunityScore,
    ...(campaign.startDate ? { cutoffDate: campaign.startDate } : {}),
    ...(typeof campaign.startDateIsApprox === 'boolean'
      ? { startDateIsApprox: campaign.startDateIsApprox }
      : {}),
    createdAt: new Date().toISOString(),
    creatorMasked: maskActorHandle(creatorHandleOrEmail),
  });
}

snapshotsRouter.post('/', requireAuth, snapshotCreateLimiter, async (req: AuthedRequest, res) => {
  const user = req.user;
  if (!user) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }

  const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
    campaignId?: unknown;
  };
  const campaignId = typeof body.campaignId === 'string' ? body.campaignId.trim() : '';
  if (!campaignId) {
    res.status(400).json({ error: 'campaignId is required.' });
    return;
  }

  const db = getDbSnapshot();
  const campaign = db.campaigns.find(
    (c) => c.id === campaignId && (c.userId === user.id || user.is_admin)
  );
  if (!campaign) {
    res.status(404).json({ error: 'Campaign not found.' });
    return;
  }

  const snapshot = buildSharedCampaignSnapshot({
    campaign,
    creatorHandleOrEmail: user.handle || user.name || user.email,
  });

  await saveSharedCampaignSnapshot(snapshot);

  res.status(201).json({
    token: snapshot.token,
    snapshot,
  });
});

export function getPublicSnapshotHandler(req: Request, res: Response): void {
  const rawToken = typeof req.params.token === 'string' ? req.params.token.trim() : '';
  if (!TOKEN_PATTERN.test(rawToken)) {
    res.status(404).json({ error: 'Shared brief snapshot not found.' });
    return;
  }

  const snapshot = getSharedCampaignSnapshot(rawToken);
  if (!snapshot) {
    res.status(404).json({ error: 'Shared brief snapshot not found.' });
    return;
  }

  res.json({ snapshot: sanitizeCampaignSnapshot(snapshot) });
}

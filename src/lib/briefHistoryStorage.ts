import type { Campaign } from '../../shared/types';
import { normalizeCampaignSlug } from '../../shared/engine';

export interface RecentBriefItem {
  id: string;
  campaignSlug: string;
  title: string;
  cpmRate: number;
  budgetRemaining?: number;
  opportunityScore: number;
  savedAt: string;
  campaign: Campaign;
}

const RECENT_BRIEFS_STORAGE_KEY = 'clipfy_recent_briefs_v1';
const MAX_RECENT_BRIEFS = 10;

export function getRecentBriefs(): RecentBriefItem[] {
  try {
    if (typeof window === 'undefined') return [];
    const raw = window.localStorage.getItem(RECENT_BRIEFS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return parsed.slice(0, MAX_RECENT_BRIEFS);
    }
  } catch {
    // Ignore storage errors
  }
  return [];
}

export function saveRecentBrief(campaign: Campaign): RecentBriefItem[] {
  try {
    if (typeof window === 'undefined' || !campaign?.id) return [];
    const slug = normalizeCampaignSlug(campaign.campaignSlug || campaign.crCampaignId || campaign.id);
    const existing = getRecentBriefs();
    const item: RecentBriefItem = {
      id: campaign.id,
      campaignSlug: slug,
      title: campaign.title || 'Campaign Brief',
      cpmRate: Number(campaign.cpmRate || 0),
      ...(typeof campaign.budgetRemaining === 'number' ? { budgetRemaining: campaign.budgetRemaining } : {}),
      opportunityScore: Math.round(Number(campaign.opportunityScore || 50)),
      savedAt: new Date().toISOString(),
      campaign,
    };

    const filtered = existing.filter((e) => normalizeCampaignSlug(e.campaignSlug || e.id) !== slug);
    const next = [item, ...filtered].slice(0, MAX_RECENT_BRIEFS);
    window.localStorage.setItem(RECENT_BRIEFS_STORAGE_KEY, JSON.stringify(next));
    return next;
  } catch {
    return [];
  }
}

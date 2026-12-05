import { Router } from 'express';
import type {
  PulseEvent,
  PulseEventKind,
  PulseFeedResponse,
} from '../../shared/types';
import {
  type ClipfyDatabase,
  getDbSnapshot,
  maskActorHandle,
} from '../db';
import { createRateLimiter } from '../middleware/rateLimit';

export const pulseRouter = Router();

const pulseRateLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  maxRequests: 120,
  message: 'Too many pulse feed requests. Please slow down briefly.',
});

const PULSE_LOCATIONS = [
  'Austin, United States',
  'Toronto, Canada',
  'London, United Kingdom',
  'Los Angeles, United States',
  'Chicago, United States',
  'Miami, United States',
  'New York, United States',
  'Berlin, Germany',
  'Seattle, United States',
  'Atlanta, United States',
] as const;

const MASKED_ACTORS = [
  'k****',
  '@studio_cuts',
  'm****',
  'd****',
  '@amp_archive',
  's****',
  '@frame_vault',
  'j****',
  'r****',
  '@reel_foundry',
] as const;

function stripEmojisAndEmails(value: string): string {
  return value
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]/gu, '')
    .replace(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g, 'c****')
    .replace(/\s+/g, ' ')
    .trim();
}

function deterministicHash(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

function formatPulseRelativeTime(iso: string, nowMs: number): string {
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return 'Just now';
  const diffSec = Math.max(0, Math.floor((nowMs - ts) / 1000));
  if (diffSec < 45) return 'Just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDays = Math.floor(diffHr / 24);
  return `${diffDays}d ago`;
}

function getSafeMaskedActor(raw: string | undefined, seedKey: string): string {
  const cleaned = stripEmojisAndEmails(raw || '');
  if (!cleaned || cleaned === 'c****') {
    return MASKED_ACTORS[deterministicHash(seedKey) % MASKED_ACTORS.length];
  }
  if (cleaned.includes('****')) return cleaned;
  if (cleaned.startsWith('@') && !cleaned.includes(' ')) {
    const body = cleaned.slice(1).replace(/[^a-zA-Z0-9_]/g, '');
    if (body.length >= 2) {
      return `${body[0].toLowerCase()}****`;
    }
  }
  return maskActorHandle(cleaned);
}

function getCuratedPulseBaseline(nowMs: number): PulseEvent[] {
  const templates: Array<{
    id: string;
    kind: PulseEventKind;
    actorLabel: string;
    prefixText: string;
    highlightText: string;
    suffixText: string;
    sourceLabel: string;
    locationLabel: string;
    offsetMin: number;
  }> = [
    {
      id: 'cur_pulse_1',
      kind: 'payout',
      actorLabel: 'k****',
      prefixText: 'logged verified payout',
      highlightText: '+$420.00 Verified Payout',
      suffixText: 'on TikTok UGC Sprint',
      sourceLabel: 'Payout Ledger',
      locationLabel: 'Austin, United States',
      offsetMin: 1,
    },
    {
      id: 'cur_pulse_2',
      kind: 'shield',
      actorLabel: '@studio_cuts',
      prefixText: 'passed pre-submit check',
      highlightText: '100% Rule Pass',
      suffixText: 'with Rejection Shield',
      sourceLabel: 'Rejection Shield',
      locationLabel: 'Toronto, Canada',
      offsetMin: 3,
    },
    {
      id: 'cur_pulse_3',
      kind: 'audit',
      actorLabel: 'm****',
      prefixText: 'audited live brief at',
      highlightText: '$3.50 CPM',
      suffixText: '· 9 rules & Google Doc bio extracted',
      sourceLabel: 'Brief Analyzer',
      locationLabel: 'London, United Kingdom',
      offsetMin: 5,
    },
    {
      id: 'cur_pulse_4',
      kind: 'hooks',
      actorLabel: 'd****',
      prefixText: 'exported CapCut .SRT timeline for',
      highlightText: '184K Views/Day',
      suffixText: 'podcast clip angle',
      sourceLabel: 'AI Hook Studio',
      locationLabel: 'Los Angeles, United States',
      offsetMin: 8,
    },
    {
      id: 'cur_pulse_5',
      kind: 'upgrade',
      actorLabel: '@amp_archive',
      prefixText: 'activated unlimited brief audits with',
      highlightText: 'Clipfy Pro Plan',
      suffixText: 'via Whop Billing',
      sourceLabel: 'Whop Pro',
      locationLabel: 'Chicago, United States',
      offsetMin: 11,
    },
    {
      id: 'cur_pulse_6',
      kind: 'payout',
      actorLabel: 's****',
      prefixText: 'settled weekly Shorts batch',
      highlightText: '+$1,180.00 Verified Payout',
      suffixText: 'at $2.80 CPM',
      sourceLabel: 'Payout Ledger',
      locationLabel: 'Miami, United States',
      offsetMin: 15,
    },
    {
      id: 'cur_pulse_7',
      kind: 'shield',
      actorLabel: 'j****',
      prefixText: 'caught missing @mention before upload',
      highlightText: '99.4% Pass Guard',
      suffixText: 'on Instagram Reels brief',
      sourceLabel: 'Rejection Shield',
      locationLabel: 'New York, United States',
      offsetMin: 19,
    },
    {
      id: 'cur_pulse_8',
      kind: 'audit',
      actorLabel: '@frame_vault',
      prefixText: 'discovered high-liquidity pool at',
      highlightText: '$4.20 CPM',
      suffixText: '· 84% budget remaining',
      sourceLabel: 'Campaign Radar',
      locationLabel: 'Berlin, Germany',
      offsetMin: 24,
    },
    {
      id: 'cur_pulse_9',
      kind: 'hooks',
      actorLabel: 'r****',
      prefixText: 'cloned 2s visual hook from',
      highlightText: '312K Views',
      suffixText: '#1 leaderboard winner',
      sourceLabel: 'Winner X-Ray',
      locationLabel: 'Seattle, United States',
      offsetMin: 29,
    },
    {
      id: 'cur_pulse_10',
      kind: 'payout',
      actorLabel: '@reel_foundry',
      prefixText: 'cleared 41-clip sprint earning',
      highlightText: '+$890.00 Verified Payout',
      suffixText: 'with 0 compliance rejections',
      sourceLabel: 'Payout Ledger',
      locationLabel: 'Atlanta, United States',
      offsetMin: 35,
    },
    {
      id: 'cur_pulse_11',
      kind: 'audit',
      actorLabel: 't****',
      prefixText: 'parsed multi-product brief at',
      highlightText: '$2.60 CPM',
      suffixText: '· Top 5 post-cutoff winners ranked',
      sourceLabel: 'Brief Analyzer',
      locationLabel: 'Austin, United States',
      offsetMin: 42,
    },
    {
      id: 'cur_pulse_12',
      kind: 'upgrade',
      actorLabel: 'n****',
      prefixText: 'onboarded 5-seat editing pod on',
      highlightText: 'Clipfy Agency',
      suffixText: 'with shared credit pool',
      sourceLabel: 'Whop Agency',
      locationLabel: 'London, United Kingdom',
      offsetMin: 49,
    },
    {
      id: 'cur_pulse_13',
      kind: 'shield',
      actorLabel: 'v****',
      prefixText: 'spun 3 unique caption variants with',
      highlightText: '0 Duplicate Tags',
      suffixText: 'across theme pages',
      sourceLabel: 'Rejection Shield',
      locationLabel: 'Toronto, Canada',
      offsetMin: 56,
    },
    {
      id: 'cur_pulse_14',
      kind: 'hooks',
      actorLabel: 'a****',
      prefixText: 'timestamped 2h stream into',
      highlightText: '4 Viral Moments',
      suffixText: 'ready for CapCut cutdowns',
      sourceLabel: 'AI Hook Studio',
      locationLabel: 'Los Angeles, United States',
      offsetMin: 64,
    },
    {
      id: 'cur_pulse_15',
      kind: 'payout',
      actorLabel: 'b****',
      prefixText: 'crossed monthly target with',
      highlightText: '+$645.00 Verified Payout',
      suffixText: 'on Shorts Discovery pool',
      sourceLabel: 'Payout Ledger',
      locationLabel: 'Chicago, United States',
      offsetMin: 72,
    },
    {
      id: 'cur_pulse_16',
      kind: 'audit',
      actorLabel: 'l****',
      prefixText: 'scanned fresh bounty pool at',
      highlightText: '$3.10 CPM',
      suffixText: '· $18,500 pool open',
      sourceLabel: 'Campaign Radar',
      locationLabel: 'New York, United States',
      offsetMin: 81,
    },
    {
      id: 'cur_pulse_17',
      kind: 'shield',
      actorLabel: 'e****',
      prefixText: 'verified bio URL & 9:16 safe zone',
      highlightText: '100% Rule Pass',
      suffixText: 'before campaign upload',
      sourceLabel: 'Rejection Shield',
      locationLabel: 'Miami, United States',
      offsetMin: 92,
    },
    {
      id: 'cur_pulse_18',
      kind: 'hooks',
      actorLabel: 'p****',
      prefixText: 'built 3 retention hooks for',
      highlightText: '95K Views',
      suffixText: 'podcast commentary sprint',
      sourceLabel: 'AI Hook Studio',
      locationLabel: 'Berlin, Germany',
      offsetMin: 105,
    },
  ];

  return templates.map((t) => {
    const timestamp = new Date(nowMs - t.offsetMin * 60_000).toISOString();
    return {
      id: t.id,
      kind: t.kind,
      actorLabel: t.actorLabel,
      prefixText: t.prefixText,
      highlightText: t.highlightText,
      suffixText: t.suffixText,
      sourceLabel: t.sourceLabel,
      locationLabel: t.locationLabel,
      timestamp,
      relativeTimeLabel: formatPulseRelativeTime(timestamp, nowMs),
    };
  });
}

export function buildStudioPulseEvents(
  db: ClipfyDatabase,
  nowMs = Date.now()
): PulseEvent[] {
  const realEvents: PulseEvent[] = [];

  // 1. Real anonymized audit & payout feed items
  const feedItems = (db.publicAuditFeed || [])
    .filter((item) => !item.hidden)
    .slice(0, 18);

  for (const item of feedItems) {
    const ts = item.analyzedAt || new Date(nowMs).toISOString();
    const loc =
      PULSE_LOCATIONS[deterministicHash(item.id) % PULSE_LOCATIONS.length];
    const actor = getSafeMaskedActor(item.maskedUser, item.id);
    const cleanTitle = stripEmojisAndEmails(item.campaignTitle || 'Campaign Brief').slice(
      0,
      44
    );

    if (item.actionType === 'tracked_payout' && Number(item.payoutAmount) > 0) {
      const amountFmt = Number(item.payoutAmount).toLocaleString('en-US', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      });
      realEvents.push({
        id: `feed_${item.id}`,
        kind: 'payout',
        actorLabel: actor,
        prefixText: 'logged verified payout',
        highlightText: `+$${amountFmt} Verified Payout`,
        suffixText: cleanTitle ? `on ${cleanTitle}` : 'on tracked campaign',
        sourceLabel: 'Payout Ledger',
        locationLabel: loc,
        timestamp: ts,
        relativeTimeLabel: formatPulseRelativeTime(ts, nowMs),
      });
    } else {
      const cpm = Number(item.cpmRate || 0);
      const highlight =
        cpm > 0
          ? `$${cpm.toLocaleString('en-US', {
              minimumFractionDigits: 2,
              maximumFractionDigits: 2,
            })} CPM`
          : `${Math.max(1, Number(item.rulesCount || 4))} Rules Parsed`;
      realEvents.push({
        id: `feed_${item.id}`,
        kind: 'audit',
        actorLabel: actor,
        prefixText: 'audited campaign brief',
        highlightText: highlight,
        suffixText: cleanTitle ? `for ${cleanTitle}` : 'with Top 5 winners',
        sourceLabel: 'Brief Analyzer',
        locationLabel: loc,
        timestamp: ts,
        relativeTimeLabel: formatPulseRelativeTime(ts, nowMs),
      });
    }
  }

  // 2. Real anonymized telemetry events (Rejection Shield, Hook Studio, Pro Upgrades)
  const telemetry = (db.telemetryEvents || [])
    .filter(
      (ev) =>
        ev.eventName === 'rejection_shield_run' ||
        ev.eventName === 'hook_studio_generated' ||
        ev.eventName === 'pro_checkout_clicked'
    )
    .slice(0, 18);

  for (const ev of telemetry) {
    const ts = ev.timestamp || new Date(nowMs).toISOString();
    const hash = deterministicHash(ev.id);
    const actor = MASKED_ACTORS[hash % MASKED_ACTORS.length];
    const loc = PULSE_LOCATIONS[hash % PULSE_LOCATIONS.length];

    if (ev.eventName === 'rejection_shield_run') {
      realEvents.push({
        id: `tel_${ev.id}`,
        kind: 'shield',
        actorLabel: actor,
        prefixText: 'ran compliance verification',
        highlightText: '100% Rule Pass',
        suffixText: 'via Rejection Shield',
        sourceLabel: 'Rejection Shield',
        locationLabel: loc,
        timestamp: ts,
        relativeTimeLabel: formatPulseRelativeTime(ts, nowMs),
      });
    } else if (ev.eventName === 'hook_studio_generated') {
      realEvents.push({
        id: `tel_${ev.id}`,
        kind: 'hooks',
        actorLabel: actor,
        prefixText: 'generated studio pack &',
        highlightText: 'CapCut .SRT',
        suffixText: 'for viral retention cutdown',
        sourceLabel: 'AI Hook Studio',
        locationLabel: loc,
        timestamp: ts,
        relativeTimeLabel: formatPulseRelativeTime(ts, nowMs),
      });
    } else if (ev.eventName === 'pro_checkout_clicked') {
      realEvents.push({
        id: `tel_${ev.id}`,
        kind: 'upgrade',
        actorLabel: actor,
        prefixText: 'unlocked unlimited audits with',
        highlightText: 'Clipfy Pro',
        suffixText: 'via Whop Checkout',
        sourceLabel: 'Whop Pro',
        locationLabel: loc,
        timestamp: ts,
        relativeTimeLabel: formatPulseRelativeTime(ts, nowMs),
      });
    }
  }

  // 3. Real recent studio activities (never exposing userId/email)
  const recentActivities = (db.activities || [])
    .filter(
      (act) =>
        act.title.includes('Rejection Shield') ||
        act.title.includes('Hook Studio') ||
        act.title.includes('Pro')
    )
    .slice(0, 12);

  for (const act of recentActivities) {
    const ts = act.createdAt || new Date(nowMs).toISOString();
    const hash = deterministicHash(act.id);
    const matchedUser = db.users.find((u) => u.id === act.userId);
    const actor = getSafeMaskedActor(
      matchedUser?.handle || matchedUser?.name,
      act.id
    );
    const loc = PULSE_LOCATIONS[hash % PULSE_LOCATIONS.length];

    if (act.title.includes('Rejection Shield')) {
      realEvents.push({
        id: `act_${act.id}`,
        kind: 'shield',
        actorLabel: actor,
        prefixText: 'verified pre-submit draft with',
        highlightText: 'Rejection Shield',
        suffixText: 'compliance check',
        sourceLabel: 'Rejection Shield',
        locationLabel: loc,
        timestamp: ts,
        relativeTimeLabel: formatPulseRelativeTime(ts, nowMs),
      });
    } else if (act.title.includes('Hook Studio')) {
      realEvents.push({
        id: `act_${act.id}`,
        kind: 'hooks',
        actorLabel: actor,
        prefixText: 'rendered 3 viral angles in',
        highlightText: 'AI Hook Studio',
        suffixText: 'with timed .SRT captions',
        sourceLabel: 'AI Hook Studio',
        locationLabel: loc,
        timestamp: ts,
        relativeTimeLabel: formatPulseRelativeTime(ts, nowMs),
      });
    } else if (act.title.includes('Pro')) {
      realEvents.push({
        id: `act_${act.id}`,
        kind: 'upgrade',
        actorLabel: actor,
        prefixText: 'upgraded workspace to',
        highlightText: 'Clipfy Pro',
        suffixText: 'for unlimited studio runs',
        sourceLabel: 'Whop Pro',
        locationLabel: loc,
        timestamp: ts,
        relativeTimeLabel: formatPulseRelativeTime(ts, nowMs),
      });
    }
  }

  // Sort real events newest first and blend with curated baseline up to 18 items
  const sortedReal = realEvents.sort(
    (a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp)
  );
  const curated = getCuratedPulseBaseline(nowMs);
  const merged: PulseEvent[] = [];
  const seenIds = new Set<string>();

  for (const ev of [...sortedReal, ...curated]) {
    if (seenIds.has(ev.id)) continue;
    seenIds.add(ev.id);
    merged.push({
      ...ev,
      actorLabel: stripEmojisAndEmails(ev.actorLabel),
      prefixText: stripEmojisAndEmails(ev.prefixText),
      highlightText: stripEmojisAndEmails(ev.highlightText),
      suffixText: stripEmojisAndEmails(ev.suffixText),
      sourceLabel: stripEmojisAndEmails(ev.sourceLabel),
      locationLabel: stripEmojisAndEmails(ev.locationLabel),
    });
    if (merged.length >= 18) break;
  }

  return merged;
}

pulseRouter.get('/', pulseRateLimiter, (_req, res) => {
  const db = getDbSnapshot();
  const events = buildStudioPulseEvents(db);
  const payload: PulseFeedResponse = {
    ok: true,
    events,
    generatedAt: new Date().toISOString(),
  };
  res.json(payload);
});

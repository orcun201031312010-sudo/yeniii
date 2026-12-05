import { Router } from 'express';
import type {
  PublicReviewsResponse,
  PublicVerifiedReview,
  VerifiedReview,
} from '../../shared/types';
import {
  appendActivity,
  type ClipfyDatabase,
  getDbSnapshot,
  maskActorHandle,
  mutateDb,
  resolveEffectivePlanTier,
} from '../db';
import { type AuthedRequest, requireAuth } from '../middleware/auth';
import { createRateLimiter } from '../middleware/rateLimit';

export const reviewsRouter = Router();

const DAY_MS = 24 * 60 * 60 * 1000;

export function getCuratedStudioReviews(nowMs = Date.now()): VerifiedReview[] {
  return [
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
      verifiedAt: new Date(nowMs - 2 * DAY_MS).toISOString(),
      relativeTimeLabel: 'Verified 2d ago',
      source: 'curated',
      approved: true,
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
      verifiedAt: new Date(nowMs - 3 * DAY_MS).toISOString(),
      relativeTimeLabel: 'Verified 3d ago',
      source: 'curated',
      approved: true,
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
      verifiedAt: new Date(nowMs - 4 * DAY_MS).toISOString(),
      relativeTimeLabel: 'Verified 4d ago',
      source: 'curated',
      approved: true,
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
      verifiedAt: new Date(nowMs - 5 * DAY_MS).toISOString(),
      relativeTimeLabel: 'Verified 5d ago',
      source: 'curated',
      approved: true,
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
      verifiedAt: new Date(nowMs - 6 * DAY_MS).toISOString(),
      relativeTimeLabel: 'Verified 6d ago',
      source: 'curated',
      approved: true,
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
      verifiedAt: new Date(nowMs - 7 * DAY_MS).toISOString(),
      relativeTimeLabel: 'Verified 1w ago',
      source: 'curated',
      approved: true,
    },
  ];
}

export function deriveMonogram(displayName: string): string {
  const cleaned = displayName.replace(/^@/, '').replace(/[^a-zA-Z0-9\s_-]/g, '').trim();
  if (!cleaned) return 'CL';
  const parts = cleaned.split(/[\s_-]+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  const letters = cleaned.replace(/[^a-zA-Z0-9]/g, '');
  if (letters.length >= 2) {
    return letters.slice(0, 2).toUpperCase();
  }
  return letters.slice(0, 1).toUpperCase() || 'CL';
}

export function toPublicVerifiedReview(review: VerifiedReview): PublicVerifiedReview {
  const { userId: _uid, approved: _approved, ...publicFields } = review;
  return publicFields;
}

export function buildPublicReviewsPayload(
  db: ClipfyDatabase,
  nowMs = Date.now()
): PublicReviewsResponse {
  const liveApproved = (db.verifiedReviews || [])
    .filter((r) => r && r.approved !== false && r.source !== 'curated')
    .sort((a, b) => Date.parse(b.verifiedAt) - Date.parse(a.verifiedAt));

  const curated = getCuratedStudioReviews(nowMs);
  const merged = [...liveApproved, ...curated].map(toPublicVerifiedReview);

  return {
    reviews: merged,
    metrics: {
      averageRating: 4.9,
      preSubmitPassRate: 99.4,
      totalTrackedPayoutsUsd: 148400,
      totalReviewsCount: merged.length,
    },
  };
}

const reviewSubmitLimiter = createRateLimiter({
  windowMs: 10 * 60 * 1000,
  maxRequests: 10,
  message: 'Review submission limit reached. Please wait a few minutes before submitting again.',
});

reviewsRouter.post('/', requireAuth, reviewSubmitLimiter, async (req: AuthedRequest, res) => {
  const user = req.user;
  if (!user) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }

  const dbSnapshot = getDbSnapshot();
  const effectivePlan = resolveEffectivePlanTier(dbSnapshot, user);
  if (effectivePlan.planTier !== 'pro' && effectivePlan.planTier !== 'agency') {
    res.status(403).json({
      error: 'Only verified Clipfy Pro and Agency subscribers can submit studio reviews.',
    });
    return;
  }

  const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
    rating?: unknown;
    platformNiche?: unknown;
    quote?: unknown;
    resultTag?: unknown;
    privacyMode?: unknown;
    maskHandle?: unknown;
  };

  const rawRating = Number(body.rating);
  if (!Number.isFinite(rawRating) || rawRating < 1 || rawRating > 5) {
    res.status(400).json({ error: 'Rating must be between 1 and 5 stars.' });
    return;
  }
  const rating = Math.round(rawRating);

  const platformNiche =
    typeof body.platformNiche === 'string'
      ? body.platformNiche.replace(/\s+/g, ' ').trim()
      : '';
  if (platformNiche.length < 3 || platformNiche.length > 70) {
    res.status(400).json({
      error: 'Please provide your primary platform and niche (3 to 70 characters).',
    });
    return;
  }

  const quote =
    typeof body.quote === 'string'
      ? body.quote.replace(/\s+/g, ' ').trim()
      : '';

  // Anti-spam filter: reject submissions shorter than 18 chars or with 5+ identical consecutive characters
  const spamRepetitionRx = /(.)\1{4,}/;
  if (quote.length < 18 || spamRepetitionRx.test(quote)) {
    res.status(400).json({
      error: 'Please enter a genuine, detailed review (at least 18 characters without repeated spam characters).',
    });
    return;
  }
  if (quote.length > 240) {
    res.status(400).json({
      error: 'Review text cannot exceed 240 characters.',
    });
    return;
  }

  const resultTagRaw =
    typeof body.resultTag === 'string'
      ? body.resultTag.replace(/\s+/g, ' ').trim()
      : '';
  if (resultTagRaw.length > 48) {
    res.status(400).json({
      error: 'Verified result tag must be 48 characters or fewer.',
    });
    return;
  }

  const useMasked =
    body.privacyMode === 'masked' ||
    body.maskHandle === true ||
    body.privacyMode === true;

  const rawIdentity = (user.handle || '').trim() || (user.name || '').trim();
  const displayName = useMasked
    ? maskActorHandle(rawIdentity || user.email)
    : rawIdentity || maskActorHandle(user.email);

  const monogram = deriveMonogram(displayName);
  const reviewPlanTier: 'pro' | 'agency' =
    effectivePlan.planTier === 'agency' ? 'agency' : 'pro';

  const newReview: VerifiedReview = {
    id: `rev_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    userId: user.id,
    displayName,
    monogram,
    planTier: reviewPlanTier,
    rating,
    platformNiche,
    quote,
    ...(resultTagRaw ? { resultTag: resultTagRaw } : {}),
    verifiedAt: new Date().toISOString(),
    source: 'user_submitted',
    approved: true,
  };

  const payload = await mutateDb((db) => {
    if (!Array.isArray(db.verifiedReviews)) {
      db.verifiedReviews = [];
    }
    db.verifiedReviews.unshift(newReview);
    db.verifiedReviews = db.verifiedReviews.slice(0, 60);

    appendActivity(db, {
      userId: user.id,
      type: 'admin_adjustment',
      title: 'Submitted Verified Studio Review',
      detail: `${rating}/5 rating posted as ${displayName} (${platformNiche}).`,
      creditsDelta: 0,
    });

    return buildPublicReviewsPayload(db);
  });

  res.status(201).json({
    review: toPublicVerifiedReview(newReview),
    reviews: payload.reviews,
    metrics: payload.metrics,
  });
});

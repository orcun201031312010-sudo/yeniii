import type { Campaign } from '../../shared/types';
import { sanitizeComplianceKitMentions, sanitizeComplianceKitHashtags } from '../../shared/engine';

export function buildPinnedCommentSuggestion(campaign: Campaign): {
  commentText: string;
  suggestedAction: string;
} {
  const title = (campaign.title || 'this campaign').trim();
  const rawHandles = campaign.searchStrategy?.complianceKitMentions || campaign.rules?.requiredHandles || [];
  const handles = sanitizeComplianceKitMentions(rawHandles);
  const mentionToken = handles[0] || '@creator';
  const rawTags = campaign.searchStrategy?.complianceKitHashtags || campaign.rules?.mandatoryHashtags || [];
  const tags = sanitizeComplianceKitHashtags(rawTags).slice(0, 2);
  const tagToken = tags.length > 0 ? ` ${tags.join(' ')}` : '';

  const commentText = `Link in bio to check out ${title}! ${mentionToken}${tagToken} check pinned link for full details.`.trim();
  return {
    commentText,
    suggestedAction: 'Pin this comment immediately after posting your clip for max engagement and prompt compliance.',
  };
}

export function generateOnScreenOverlayHooks(campaign: Campaign): Array<{
  id: string;
  hookText: string;
  durationSeconds: number;
  whyItPop: string;
}> {
  const title = (campaign.title || 'Viral Deal').trim();
  const cpm = Number(campaign.cpmRate || 1.5).toFixed(2);
  const isAiBanned = Boolean(campaign.rules?.aiBanned);

  const baseHooks = [
    {
      id: 'hook_1',
      hookText: `How I made money clipping ${title}`,
      durationSeconds: 3,
      whyItPop: 'High curiosity loop focused on tangible rewards.',
    },
    {
      id: 'hook_2',
      hookText: `Unlocking $${cpm}/1K views on ${title}`,
      durationSeconds: 3,
      whyItPop: 'Displays exact financial stakes immediately.',
    },
    {
      id: 'hook_3',
      hookText: `Stop scrolling if you clip ${title}`,
      durationSeconds: 2.5,
      whyItPop: 'Scroll-stopping direct address to clipper audience.',
    },
    {
      id: 'hook_4',
      hookText: isAiBanned ? 'Real raw footage test for' : 'Top secret method for',
      durationSeconds: 3,
      whyItPop: 'Frames clip as exclusive insider knowledge.',
    },
    {
      id: 'hook_5',
      hookText: `The truth about ${title} payouts`,
      durationSeconds: 3,
      whyItPop: 'Teases reveal and high stakes payoff.',
    },
  ];

  return baseHooks;
}

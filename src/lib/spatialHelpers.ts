import type { CampaignRules, RuleEntry } from '../../shared/types';
import {
  cleanPhraseForCaption,
  compactForMatch,
  selectApplicablePhrases,
} from '../../shared/engine';

export type CaptionSegmentKind = 'plain' | 'hashtag_ok' | 'hashtag_extra' | 'phrase_ok';

export interface CaptionSegment {
  text: string;
  kind: CaptionSegmentKind;
}

export interface CaptionComplianceSummary {
  segments: CaptionSegment[];
  matchedHashtags: string[];
  missingHashtags: string[];
  matchedPhrases: RuleEntry[];
  missingPhrases: RuleEntry[];
  applicablePhrasesCount: number;
  skippedPhrasesCount: number;
  allCompliant: boolean;
}

function stripAccentsLower(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

export function formatCompactNumber(n: number): string {
  if (!Number.isFinite(n)) return '0';
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return Math.round(n).toLocaleString('en-US');
}

export function parseCompliantCaptionSegments(
  caption: string,
  rules: Pick<CampaignRules, 'mandatoryHashtags' | 'requiredPhrases'>
): CaptionComplianceSummary {
  const text = caption || '';
  const mandatoryTags = (rules.mandatoryHashtags || []).map((t) =>
    t.startsWith('#') ? t : `#${t}`
  );
  const mandatoryLowerSet = new Set(mandatoryTags.map((t) => t.toLowerCase()));

  const lowerText = text.toLowerCase();
  const matchedHashtags = mandatoryTags.filter((tag) =>
    lowerText.includes(tag.toLowerCase())
  );
  const missingHashtags = mandatoryTags.filter(
    (tag) => !lowerText.includes(tag.toLowerCase())
  );

  const allRequiredPhrases = rules.requiredPhrases || [];
  const applicablePhrases = selectApplicablePhrases(allRequiredPhrases, text);
  const skippedPhrasesCount = Math.max(
    0,
    allRequiredPhrases.length - applicablePhrases.length
  );

  const normText = stripAccentsLower(text);
  const compText = compactForMatch(text);
  const matchedPhrases: RuleEntry[] = [];
  const missingPhrases: RuleEntry[] = [];

  for (const rule of applicablePhrases) {
    const clean = cleanPhraseForCaption(rule.text);
    const normPhrase = stripAccentsLower(clean);
    const compPhrase = compactForMatch(clean);
    const ok =
      (normPhrase.length > 0 && normText.includes(normPhrase)) ||
      (compPhrase.length > 0 && compText.includes(compPhrase));
    if (ok) {
      matchedPhrases.push(rule);
    } else {
      missingPhrases.push(rule);
    }
  }

  // Build highlight ranges on original string (phrases take priority over hashtags inside them)
  const ranges: { start: number; end: number; kind: CaptionSegmentKind }[] = [];

  for (const phrase of matchedPhrases) {
    const clean = cleanPhraseForCaption(phrase.text);
    if (!clean) continue;
    const escaped = clean.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const rx = new RegExp(escaped, 'gi');
    let m: RegExpExecArray | null;
    while ((m = rx.exec(text)) !== null) {
      if (m[0].length === 0) break;
      ranges.push({
        start: m.index,
        end: m.index + m[0].length,
        kind: 'phrase_ok',
      });
    }
  }

  const tagRx = /#[A-Za-z0-9_]+/g;
  let tagMatch: RegExpExecArray | null;
  while ((tagMatch = tagRx.exec(text)) !== null) {
    const start = tagMatch.index;
    const end = start + tagMatch[0].length;
    const overlapsPhrase = ranges.some(
      (r) => !(end <= r.start || start >= r.end)
    );
    if (overlapsPhrase) continue;
    const isMand = mandatoryLowerSet.has(tagMatch[0].toLowerCase());
    ranges.push({
      start,
      end,
      kind: isMand ? 'hashtag_ok' : 'hashtag_extra',
    });
  }

  ranges.sort((a, b) => a.start - b.start);
  const segments: CaptionSegment[] = [];
  let cursor = 0;

  for (const range of ranges) {
    if (range.start < cursor) continue;
    if (range.start > cursor) {
      segments.push({ text: text.slice(cursor, range.start), kind: 'plain' });
    }
    segments.push({
      text: text.slice(range.start, range.end),
      kind: range.kind,
    });
    cursor = range.end;
  }

  if (cursor < text.length) {
    segments.push({ text: text.slice(cursor), kind: 'plain' });
  }

  const hasRequiredTags =
    mandatoryTags.length === 0 || matchedHashtags.length > 0;
  const allCompliant = hasRequiredTags && missingPhrases.length === 0;

  return {
    segments,
    matchedHashtags,
    missingHashtags,
    matchedPhrases,
    missingPhrases,
    applicablePhrasesCount: applicablePhrases.length,
    skippedPhrasesCount,
    allCompliant,
  };
}

export function buildSparklinePoints(
  values: number[],
  width = 120,
  height = 36
): { path: string; areaPath: string; points: { x: number; y: number }[] } {
  const safeValues =
    values.length >= 2
      ? values
      : values.length === 1
      ? [Math.max(0, values[0] * 0.45), Math.max(0, values[0] * 0.72), values[0]]
      : [12, 18, 15, 24, 22, 30];

  const min = Math.min(...safeValues);
  const max = Math.max(...safeValues);
  const span = max - min || 1;
  const padY = 4;
  const usableH = Math.max(4, height - padY * 2);

  const points = safeValues.map((val, idx) => {
    const x =
      safeValues.length === 1
        ? width / 2
        : (idx / (safeValues.length - 1)) * width;
    const normalized = (val - min) / span;
    const y = height - padY - normalized * usableH;
    return { x: Number(x.toFixed(1)), y: Number(y.toFixed(1)) };
  });

  const path = points
    .map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${p.x} ${p.y}`)
    .join(' ');
  const last = points[points.length - 1];
  const first = points[0];
  const areaPath = `${path} L ${last.x} ${height} L ${first.x} ${height} Z`;

  return { path, areaPath, points };
}

export interface PipelineStageState {
  id: string;
  label: string;
  shortLabel: string;
  status: 'done' | 'active' | 'pending';
}

export const PIPELINE_STAGES: { id: string; label: string; shortLabel: string }[] = [
  { id: 'extract', label: 'Stream & Brief Extraction', shortLabel: 'Extract' },
  { id: 'rules', label: 'Product Rule Lock', shortLabel: 'Rules' },
  { id: 'hooks', label: 'Hook & Localization AI', shortLabel: 'Hooks AI' },
  { id: 'render', label: 'Crayo 9:16 Cloud Render', shortLabel: 'Crayo 9:16' },
  { id: 'ready', label: 'My Clips Ready', shortLabel: 'Ready' },
];

export function derivePipelineStages(params: {
  mode: 'extract' | 'remix';
  progress?: number;
  jobStatus?: string;
}): PipelineStageState[] {
  const { mode, progress = 0, jobStatus } = params;

  let activeIndex = 0;
  let allDone = false;

  if (mode === 'extract') {
    if (progress >= 100) {
      allDone = true;
      activeIndex = 4;
    } else if (progress >= 65) {
      activeIndex = 1;
    } else {
      activeIndex = 0;
    }
  } else {
    if (jobStatus === 'completed' || progress >= 100) {
      allDone = true;
      activeIndex = 4;
    } else if (jobStatus === 'rendering' || progress >= 55) {
      activeIndex = 3;
    } else if (jobStatus === 'queued' || progress >= 35) {
      activeIndex = 2;
    } else if (progress >= 18) {
      activeIndex = 1;
    } else {
      activeIndex = 0;
    }
  }

  return PIPELINE_STAGES.map((stage, index) => ({
    ...stage,
    status: allDone || index < activeIndex ? 'done' : index === activeIndex ? 'active' : 'pending',
  }));
}

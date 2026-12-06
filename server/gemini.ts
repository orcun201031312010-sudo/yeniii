import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import type {
  AllowedPlatform,
  BioUrlEntry,
  Campaign,
  CampaignRules,
  CampaignSearchStrategy,
  CandidateVideo,
  CaptionVariationItem,
  ChannelKit,
  ClipperDNA,
  ConnectedYouTubeChannel,
  FolderInspectItem,
  HookAndBlueprintStudioResult,
  ProvidedMaterial,
  PublishedClip,
  RejectionShieldResult,
  RuleEntry,
  SliceExtractedRulesPayload,
  SliceMascotMood,
  SliceMediaAttachment,
  SliceReasoningMode,
  SliceStudioContext,
  SliceSuggestedAction,
  SliceUiAction,
  SocialThemePage,
  WinnerXRayResult,
} from '../shared/types';
import {
  classifyMaterialUrl,
  cleanPhraseForCaption,
  decodeHtmlAndEscapes,
  detectBriefLanguage,
  extractBioRequiredTextFromLine,
  extractCleanEntityTermsFromTitle,
  getRejectionShieldPlatformSpec,
  hasStripWorthyTitleSuffix,
  isBioTextRuleLine,
  isDomainLikeHandle,
  isExampleCaptionHeaderLine,
  isSourceFootageAssetUrl,
  isStandaloneSourceLabelNoise,
  normalizeAllowedPlatforms,
  resolveCampaignBioRequirement,
  sanitizeCampaignSearchStrategy,
  sanitizeComplianceKitHashtags,
  sanitizeComplianceKitMentions,
  sanitizeHashtagList,
  selectApplicablePhrases,
  stripAgencyNoiseFromTitle,
  stripTrailingSourceLabel,
  type ShieldPlatform,
} from '../shared/engine';
import { decryptSecret } from './vault';
import { getDbSnapshot } from './db';

export function getGeminiClient(): GoogleGenAI {
  const db = getDbSnapshot();
  const configuredKey = decryptSecret(db.systemConfig.geminiApiKeyEncrypted);
  const apiKey = configuredKey || process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new Error(
      'GEMINI_API_KEY is not configured. Add it in Settings > Secrets or Admin Integrations.'
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

async function callWithRetry<T>(
  fn: () => Promise<T>,
  retries = 2,
  delayMs = 800
): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      const msg = err instanceof Error ? err.message : String(err);
      const isTransient =
        msg.includes('503') ||
        msg.includes('UNAVAILABLE') ||
        msg.includes('high demand') ||
        msg.includes('429');
      if (!isTransient || attempt === retries) {
        throw err;
      }
      await new Promise((r) => setTimeout(r, delayMs * Math.pow(2, attempt)));
    }
  }
  throw lastErr;
}

export function formatGeminiError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  try {
    const parsed = JSON.parse(raw) as { error?: { message?: string; code?: number } };
    if (parsed.error?.message) {
      return parsed.error.message;
    }
  } catch {
    const jsonMatch = raw.match(/\{[\s\S]*"message"\s*:\s*"([^"]+)"[\s\S]*\}/);
    if (jsonMatch?.[1]) return jsonMatch[1];
  }
  return raw;
}

export interface RawGeminiCampaignSchemaOutput {
  campaignTitle: string;
  startDate: string;
  cpmRate: string;
  allowedPlatforms?: string[];
  promotedEntities?: string[];
  entitySearchTerms?: string[];
  entityHashtags?: string[];
  broadCategories?: string[];
  subjectEntities: string[];
  searchQueries: string[];
  strictMatchTerms: string[];
  mandatoryHashtags: string[];
  requiredCaptionPhrases: string[];
  bioRuleText?: string;
  exampleCaptions?: string[];
  pinnedCommentRule?: string;
  groupLinks?: string[];
  accountMentionsAndLinks: string[];
  cleanRules: string[];
  prohibited: string[];
  sourceAssets: string[];
  searchStrategy?: Partial<CampaignSearchStrategy>;
}

export interface NormalizedGeminiCampaignAnalysis {
  campaignTitle: string;
  startDate?: string;
  cpmRateText: string;
  cpmRateNumber?: number;
  allowedPlatforms: AllowedPlatform[];
  promotedEntities?: string[];
  entitySearchTerms: string[];
  entityHashtags: string[];
  broadCategories?: string[];
  subjectEntities: string[];
  searchQueries: string[];
  strictMatchTerms: string[];
  mandatoryHashtags: string[];
  requiredPhrases: RuleEntry[];
  bioRuleText?: string;
  exampleCaptions?: string[];
  pinnedCommentRule?: string;
  groupLinks?: string[];
  requiredHandles: string[];
  requiredBioUrls: BioUrlEntry[];
  cleanRules: RuleEntry[];
  prohibited: RuleEntry[];
  sourceAssets: ProvidedMaterial[];
  aiBanned: boolean;
  aiBanReasons: string[];
  searchStrategy?: CampaignSearchStrategy;
}

const FORBIDDEN_GENERIC_ENTITY_WORDS = new Set([
  'showcase',
  'clipping',
  'bounty',
  'mindset',
  'motivation',
  'motivational',
  'viral',
  'clips',
  'clip',
  'shorts',
  'reels',
  'reel',
  'fyp',
  'foryou',
  'tiktok',
  'youtube',
  'instagram',
  'campaign',
  'campaigns',
  'contentrewards',
  'content',
  'rewards',
  'official',
  'video',
  'videos',
  'edit',
  'edits',
  'creator',
  'creators',
  'money',
  'success',
  'business',
  'entrepreneur',
  'link in bio',
  'university',
  'enrollment',
  'enroll',
  'bio',
  'link',
  'university-enroll',
  'enrollment link',
  'in their bio',
]);

const BIO_URL_PHRASE_REGEX =
  /\b(?:enroll(?:ment)?\s+link|in\s+(?:their\s+)?bio|link\s+in\s+(?:the\s+)?bio|bio\s+link|university[\s-]enroll|click\s+(?:the\s+)?link|website\s+in\s+bio|profile\s+link|check\s+bio|link\s+below|apply\s+link|course\s+link)\b/i;

const EXTRA_UI_NOISE_RE =
  /^(?:see\s+video|watch\s+video|open\s+link|click\s+here|google\s*doc|notion\s*doc|campaign\s+page|join\s+campaign|apply\s+to\s+join)$/i;

const DEFAULT_EXCLUDED_NOISE_TERMS = [
  'university',
  'enroll',
  'enrollment',
  'bio',
  'link',
  'clipping',
  'viral',
  'campaign',
  'clips',
  'shorts',
  'reels',
  'bounty',
];

function stripEmojisAndExtraSpaces(raw: string): string {
  return decodeHtmlAndEscapes(raw || '')
    .replace(/\p{Extended_Pictographic}|\uFE0F|\u200D/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function isGenericNoiseEntity(term: string): boolean {
  const clean = stripEmojisAndExtraSpaces(term || '').toLowerCase();
  if (!clean || clean.length < 2) return true;
  if (BIO_URL_PHRASE_REGEX.test(clean)) return true;
  if (clean.includes('university') || clean.includes('enrollment')) return true;
  const bare = clean.replace(/^[#@]+/, '').trim();
  return FORBIDDEN_GENERIC_ENTITY_WORDS.has(clean) || FORBIDDEN_GENERIC_ENTITY_WORDS.has(bare);
}

function cleanRuleBullet(raw: string): string {
  return stripEmojisAndExtraSpaces(raw || '')
    .replace(/^[\s\-–—•*·]+/, '')
    .replace(/\s*(?:[-–—|·]\s*|\(\s*)(?:see\s+video|google\s*docs?|notion(?:\s+doc)?|campaign\s+page)\)?\s*$/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function dedupeStringsCaseInsensitive(items: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of items) {
    const clean = stripEmojisAndExtraSpaces(item || '');
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
  }
  return out;
}

export function parseCpmRateNumber(cpmRateText?: string): number | undefined {
  if (!cpmRateText) return undefined;
  const match = decodeHtmlAndEscapes(cpmRateText).match(/\$\s*(\d+(?:\.\d{1,2})?)/);
  if (!match?.[1]) return undefined;
  const val = Number(match[1]);
  return Number.isFinite(val) && val > 0 ? Number(val.toFixed(2)) : undefined;
}

export function normalizeGeminiCampaignAnalysis(
  raw: Partial<RawGeminiCampaignSchemaOutput>,
  context: {
    fallbackTitle: string;
    fallbackStartDate?: string;
    fallbackSummary?: string;
    rawUrlsInPageAndDocs?: string[];
  }
): NormalizedGeminiCampaignAnalysis {
  const campaignTitle =
    decodeHtmlAndEscapes(raw.campaignTitle || '')
      .replace(/\s+/g, ' ')
      .trim() || context.fallbackTitle;

  const rawDate = (raw.startDate || '').trim();
  const isoMatch = rawDate.match(/\b(\d{4}-\d{2}-\d{2})\b/);
  const startDate = isoMatch?.[1] || context.fallbackStartDate;

  const cpmRateText = decodeHtmlAndEscapes(raw.cpmRate || '').trim();
  const cpmRateNumber = parseCpmRateNumber(cpmRateText);

  const rawSuffixedTitles = new Set<string>();
  for (const candidateRawTitle of [campaignTitle, context.fallbackTitle || '']) {
    const normRaw = stripEmojisAndExtraSpaces(candidateRawTitle).toLowerCase();
    if (normRaw && hasStripWorthyTitleSuffix(candidateRawTitle)) {
      const strippedRaw = stripAgencyNoiseFromTitle(candidateRawTitle).toLowerCase();
      if (strippedRaw && strippedRaw !== normRaw) {
        rawSuffixedTitles.add(normRaw);
      }
    }
  }

  const normalizeSuffixAwareTerm = (term: string): string => {
    const clean = stripEmojisAndExtraSpaces(term || '');
    if (!clean) return '';
    if (rawSuffixedTitles.has(clean.toLowerCase()) || hasStripWorthyTitleSuffix(clean)) {
      const stripped = stripAgencyNoiseFromTitle(clean);
      return stripped || clean;
    }
    return clean;
  };

  const cleanEntitiesAndTerms = (list: string[], noiseSet: Set<string>) =>
    dedupeStringsCaseInsensitive(list.map(normalizeSuffixAwareTerm)).filter((term) => {
      if (isGenericNoiseEntity(term)) return false;
      const lower = term.toLowerCase().trim();
      if (rawSuffixedTitles.has(lower)) return false;
      const bare = lower.replace(/^[#@]+/, '');
      if (noiseSet.has(lower) || noiseSet.has(bare)) return false;
      return true;
    });

  const mandatoryHashtags = sanitizeHashtagList(
    (raw.mandatoryHashtags || []).map((t) => stripEmojisAndExtraSpaces(t))
  );

  const requiredHandles: string[] = [];
  const seenHandles = new Set<string>();
  const requiredBioUrls: BioUrlEntry[] = [];
  const seenBioUrls = new Set<string>();

  for (const entry of raw.accountMentionsAndLinks || []) {
    const clean = stripEmojisAndExtraSpaces(entry || '');
    if (!clean) continue;
    if (/^https?:\/\//i.test(clean)) {
      const lower = clean.toLowerCase();
      if (!seenBioUrls.has(lower)) {
        seenBioUrls.add(lower);
        requiredBioUrls.push({ url: clean, source: 'Gemini brief audit' });
      }
      continue;
    }
    if (isDomainLikeHandle(clean)) {
      continue;
    }
    const handleMatch = clean.match(/@[A-Za-z0-9][A-Za-z0-9._]{1,40}/);
    const handle = handleMatch
      ? handleMatch[0]
      : /^[A-Za-z0-9._]{2,40}$/.test(clean)
      ? `@${clean}`
      : '';
    if (handle && !isDomainLikeHandle(handle)) {
      const key = handle.toLowerCase();
      if (!seenHandles.has(key)) {
        seenHandles.add(key);
        requiredHandles.push(handle);
      }
    }
  }

  // Build protected signal slugs so excludedNoiseTerms never accidentally blocks a real campaign handle/tag
  const protectedTagAndHandleSlugs = new Set<string>([
    ...mandatoryHashtags
      .map((t) => t.toLowerCase().replace(/[^a-z0-9]/g, ''))
      .filter((s) => s.length >= 2),
    ...requiredHandles
      .map((h) => h.toLowerCase().replace(/[^a-z0-9]/g, ''))
      .filter((s) => s.length >= 2),
  ]);

  const rawNoiseTerms = Array.isArray(raw.searchStrategy?.excludedNoiseTerms)
    ? raw.searchStrategy!.excludedNoiseTerms
    : [];
  const excludedNoiseTermsSet = new Set<string>();
  const excludedNoiseTerms: string[] = [];
  for (const candidateNoise of [...rawNoiseTerms, ...DEFAULT_EXCLUDED_NOISE_TERMS]) {
    const clean = stripEmojisAndExtraSpaces(String(candidateNoise || ''))
      .toLowerCase()
      .replace(/^[#@]+/, '');
    if (!clean || clean.length < 2) continue;
    const compact = clean.replace(/[^a-z0-9]/g, '');
    if (protectedTagAndHandleSlugs.has(compact)) continue;
    if (!excludedNoiseTermsSet.has(clean)) {
      excludedNoiseTermsSet.add(clean);
      excludedNoiseTerms.push(clean);
    }
  }

  const promotedEntities = cleanEntitiesAndTerms(
    raw.promotedEntities || [],
    excludedNoiseTermsSet
  );
  const broadCategories = dedupeStringsCaseInsensitive(raw.broadCategories || [])
    .map((c) => c.replace(/^[#@]+/, '').trim())
    .filter((c) => c.length >= 2 && !isGenericNoiseEntity(c));

  const promotedSlugs = promotedEntities
    .map((e) => e.toLowerCase().replace(/[^a-z0-9]/g, ''))
    .filter((s) => s.length >= 3);
  const broadCategorySlugs = Array.from(
    new Set(
      broadCategories
        .map((c) => c.toLowerCase().replace(/[^a-z0-9]/g, ''))
        .filter((s) => s.length >= 3 && !promotedSlugs.some((p) => p.includes(s)))
    )
  );
  const broadCategorySlugSet = new Set(broadCategorySlugs);

  const isStandaloneBroadCategory = (term: string): boolean => {
    if (promotedSlugs.length === 0 || broadCategorySlugSet.size === 0) return false;
    const compact = stripEmojisAndExtraSpaces(term)
      .toLowerCase()
      .replace(/[^a-z0-9]/g, '');
    if (!compact) return false;
    // Always preserve queries/terms anchored on any promoted entity
    if (promotedSlugs.some((ps) => compact.includes(ps))) return false;
    if (broadCategorySlugSet.has(compact)) return true;
    // Reject category tag variants like #robloxdev, #robloxclips, #robloxgaming
    if (
      broadCategorySlugs.some(
        (cat) => compact.startsWith(cat) && compact.length <= cat.length + 8
      )
    ) {
      return true;
    }
    const tokens = stripEmojisAndExtraSpaces(term)
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((t) => t.length >= 2);
    return (
      tokens.length > 0 &&
      tokens.every(
        (t) => broadCategorySlugSet.has(t) || FORBIDDEN_GENERIC_ENTITY_WORDS.has(t)
      )
    );
  };

  const subjectEntities = cleanEntitiesAndTerms(
    [...promotedEntities, ...(raw.subjectEntities || [])],
    excludedNoiseTermsSet
  ).filter((t) => !isStandaloneBroadCategory(t));

  // Separate Bio Text Rule ("Bio must say X"), Example Captions, and Mandatory Caption Phrases
  let bioRuleText: string | undefined;
  const candidateBioRaw = stripTrailingSourceLabel(
    stripEmojisAndExtraSpaces(raw.bioRuleText || '')
  );
  if (candidateBioRaw) {
    const parsedFromLine = isBioTextRuleLine(candidateBioRaw)
      ? extractBioRequiredTextFromLine(candidateBioRaw)
      : cleanPhraseForCaption(candidateBioRaw);
    if (
      parsedFromLine &&
      parsedFromLine.length >= 3 &&
      !/^https?:\/\//i.test(parsedFromLine) &&
      !/\b(?:link\s+in\s+bio|bio\s+link)\b/i.test(parsedFromLine)
    ) {
      bioRuleText = parsedFromLine.slice(0, 180);
    }
  }

  const exampleCaptions = dedupeStringsCaseInsensitive(
    (raw.exampleCaptions || []).map((ex) =>
      cleanPhraseForCaption(stripTrailingSourceLabel(stripEmojisAndExtraSpaces(ex || '')))
    )
  ).filter(
    (ex) =>
      ex.length >= 4 &&
      !isStandaloneSourceLabelNoise(ex) &&
      !isExampleCaptionHeaderLine(ex) &&
      !isBioTextRuleLine(ex)
  );
  const exampleCaptionKeySet = new Set(
    exampleCaptions.map((ex) => ex.toLowerCase().replace(/\s+/g, ' ').trim())
  );

  // Inspect raw requiredCaptionPhrases & cleanRules in case bio text was mistakenly placed there
  for (const maybeLine of [
    ...(raw.requiredCaptionPhrases || []),
    ...(raw.cleanRules || []),
  ]) {
    const cleanedLine = stripTrailingSourceLabel(stripEmojisAndExtraSpaces(maybeLine || ''));
    if (!cleanedLine || !isBioTextRuleLine(cleanedLine)) continue;
    if (!bioRuleText) {
      const extracted = extractBioRequiredTextFromLine(cleanedLine);
      if (extracted) {
        bioRuleText = extracted;
      }
    }
  }
  const bioRuleKey = bioRuleText
    ? bioRuleText.toLowerCase().replace(/\s+/g, ' ').trim()
    : '';

  const requiredPhrases: RuleEntry[] = [];
  const seenPhrases = new Set<string>();
  for (const rawPhrase of raw.requiredCaptionPhrases || []) {
    const rawClean = stripTrailingSourceLabel(stripEmojisAndExtraSpaces(rawPhrase || ''));
    if (isBioTextRuleLine(rawClean) || isExampleCaptionHeaderLine(rawClean)) continue;
    const clean = cleanPhraseForCaption(rawClean);
    if (clean.length < 3 || isStandaloneSourceLabelNoise(clean)) continue;
    const key = clean.toLowerCase().replace(/\s+/g, ' ').trim();
    if (!key) continue;
    if (bioRuleKey && key === bioRuleKey) continue;
    if (exampleCaptionKeySet.has(key)) continue;
    if (seenPhrases.has(key)) continue;
    seenPhrases.add(key);
    requiredPhrases.push({
      text: clean,
      source: 'Gemini brief audit',
    });
  }

  const cleanRules: RuleEntry[] = [];
  const seenRules = new Set<string>();
  let pinnedCommentRule = cleanRuleBullet(
    stripTrailingSourceLabel(raw.pinnedCommentRule || '')
  );
  if (pinnedCommentRule.length < 5) {
    pinnedCommentRule = '';
  }

  for (const rawRule of raw.cleanRules || []) {
    const cleaned = cleanRuleBullet(stripTrailingSourceLabel(rawRule || ''));
    if (
      cleaned.length < 5 ||
      isStandaloneSourceLabelNoise(cleaned) ||
      EXTRA_UI_NOISE_RE.test(cleaned)
    ) {
      continue;
    }
    if (
      !pinnedCommentRule &&
      /\b(?:pin(?:ned)?\s+(?:a\s+|the\s+)?comment|comment\s+(?:must|should)\s+be\s+pinned|leave\s+a\s+pinned\s+comment)\b/i.test(
        cleaned
      )
    ) {
      pinnedCommentRule = cleaned;
    }
    const key = cleaned.toLowerCase();
    if (seenRules.has(key)) continue;
    seenRules.add(key);
    cleanRules.push({ text: cleaned, source: 'Gemini brief audit' });
  }

  const groupLinkSet = new Set<string>();
  const groupLinks: string[] = [];
  for (const candidateUrl of [
    ...(raw.groupLinks || []),
    ...(context.rawUrlsInPageAndDocs || []),
  ]) {
    const cleanUrl = stripEmojisAndExtraSpaces(candidateUrl || '');
    if (!/^https?:\/\//i.test(cleanUrl)) continue;
    const lower = cleanUrl.toLowerCase();
    const isCommunityGroup =
      /^https?:\/\/(?:www\.)?(?:discord\.gg\/|discord\.com\/invite\/|whop\.com\/)/i.test(
        lower
      );
    if (!isCommunityGroup) continue;
    if (groupLinkSet.has(lower)) continue;
    groupLinkSet.add(lower);
    groupLinks.push(cleanUrl);
  }

  const prohibited: RuleEntry[] = [];
  const seenProhibited = new Set<string>();
  for (const rawProh of raw.prohibited || []) {
    const cleaned = cleanRuleBullet(stripTrailingSourceLabel(rawProh || ''));
    if (
      cleaned.length < 5 ||
      isStandaloneSourceLabelNoise(cleaned) ||
      EXTRA_UI_NOISE_RE.test(cleaned)
    ) {
      continue;
    }
    const key = cleaned.toLowerCase();
    if (seenProhibited.has(key)) continue;
    seenProhibited.add(key);
    prohibited.push({ text: cleaned, source: 'Gemini brief audit' });
  }

  const aiBanRx =
    /\b(?:no\s+(?:generative\s+)?ai|ai[\s-]generated|original\s+(?:creator\s+)?footage\s+required|no\s+deepfakes?|must\s+not\s+use\s+ai)\b/i;
  const aiBanReasons = [
    ...prohibited.map((p) => p.text),
    ...cleanRules.map((r) => r.text),
  ].filter((t) => aiBanRx.test(t));

  // Normalize AI-driven searchStrategy (with deterministic fallback when omitted)
  const toCleanHashtagSlug = (input: string): string => {
    const cleaned = stripEmojisAndExtraSpaces(input);
    if (!cleaned || isGenericNoiseEntity(cleaned)) return '';
    if (isStandaloneBroadCategory(cleaned)) return '';
    const slug = cleaned.toLowerCase().replace(/[^a-z0-9]/g, '');
    if (slug.length < 3) return '';
    if (excludedNoiseTermsSet.has(slug) || FORBIDDEN_GENERIC_ENTITY_WORDS.has(slug)) {
      return '';
    }
    if (broadCategorySlugSet.has(slug)) return '';
    return slug;
  };

  const primaryHashtagSlugs: string[] = [];
  const seenPrimarySlugs = new Set<string>();
  const primaryCandidateSources = [
    ...(promotedEntities.length > 0 ? promotedEntities : []),
    ...(Array.isArray(raw.searchStrategy?.primaryHashtags)
      ? raw.searchStrategy!.primaryHashtags
      : []),
    ...((raw.entityHashtags || []).length > 0 ? raw.entityHashtags! : []),
    ...mandatoryHashtags,
    ...requiredHandles,
    ...subjectEntities,
  ];
  for (const src of primaryCandidateSources) {
    const slug = toCleanHashtagSlug(src);
    if (!slug || seenPrimarySlugs.has(slug)) continue;
    seenPrimarySlugs.add(slug);
    primaryHashtagSlugs.push(slug);
    if (primaryHashtagSlugs.length >= 3) break;
  }

  // Extract clean primary subject/entity search terms (never verbatim suffixed campaign titles)
  const cleanTitleEntityTerms = extractCleanEntityTermsFromTitle(campaignTitle).filter(
    (t) =>
      !isGenericNoiseEntity(t) &&
      !isStandaloneBroadCategory(t) &&
      !excludedNoiseTermsSet.has(t.toLowerCase())
  );
  const shortPhraseEntityCandidates = requiredPhrases
    .map((p) => stripEmojisAndExtraSpaces(p.text))
    .filter((t) => {
      const words = t.split(/\s+/).filter(Boolean);
      return (
        words.length >= 2 &&
        words.length <= 5 &&
        t.length <= 36 &&
        !/\b(?:link\s+in\s+bio|must\s+(?:say|include|mention)|follow|comment|tag|dm|subscribe|check\s+out)\b/i.test(
          t
        ) &&
        !isGenericNoiseEntity(t) &&
        !isStandaloneBroadCategory(t)
      );
    });

  const explicitEntitySearchTerms = cleanEntitiesAndTerms(
    raw.entitySearchTerms || [],
    excludedNoiseTermsSet
  ).filter((t) => !isStandaloneBroadCategory(t));

  const entitySearchTerms = dedupeStringsCaseInsensitive([
    ...explicitEntitySearchTerms,
    ...promotedEntities,
    ...shortPhraseEntityCandidates,
    ...(explicitEntitySearchTerms.length === 0 && promotedEntities.length === 0
      ? cleanTitleEntityTerms
      : []),
    ...subjectEntities,
  ])
    .filter(
      (t) =>
        !rawSuffixedTitles.has(t.toLowerCase()) &&
        !isGenericNoiseEntity(t) &&
        !isStandaloneBroadCategory(t)
    )
    .slice(0, 8);

  const cleanedRawEntityHashtags = (raw.entityHashtags || []).filter((t) =>
    Boolean(toCleanHashtagSlug(t))
  );
  const entityHashtags: string[] = [];
  const seenEntityHashtagSlugs = new Set<string>();
  const entityHashtagSources =
    cleanedRawEntityHashtags.length > 0
      ? [...cleanedRawEntityHashtags, ...mandatoryHashtags]
      : [
          ...primaryHashtagSlugs,
          ...mandatoryHashtags,
          ...entitySearchTerms.filter(
            (t) => t.replace(/[^a-zA-Z0-9]/g, '').length <= 24
          ),
        ];
  for (const src of entityHashtagSources) {
    const slug = toCleanHashtagSlug(src);
    if (!slug || seenEntityHashtagSlugs.has(slug)) continue;
    seenEntityHashtagSlugs.add(slug);
    entityHashtags.push(slug);
    if (entityHashtags.length >= 6) break;
  }

  const rawFallbackKeywords = Array.isArray(raw.searchStrategy?.fallbackKeywords)
    ? raw.searchStrategy!.fallbackKeywords
    : [];
  const cleanedRawFallback = cleanEntitiesAndTerms(
    rawFallbackKeywords,
    excludedNoiseTermsSet
  ).filter((kw) => kw.length >= 3 && !isStandaloneBroadCategory(kw));

  const fallbackKeywords = (
    cleanedRawFallback.length >= 2
      ? cleanedRawFallback
      : cleanEntitiesAndTerms(
          [
            ...entitySearchTerms,
            ...promotedEntities,
            ...cleanedRawFallback,
            ...subjectEntities,
            ...requiredHandles.map((h) => h.replace(/^@+/, '')),
            ...(raw.searchQueries || []).map((q) => q.replace(/^[#@]+/, '')),
          ],
          excludedNoiseTermsSet
        ).filter((kw) => kw.length >= 3 && !isStandaloneBroadCategory(kw))
  ).slice(0, 4);

  const hashtagQueries = Array.from(
    new Set(
      [
        ...(Array.isArray(raw.searchStrategy?.hashtagQueries)
          ? raw.searchStrategy!.hashtagQueries
          : []),
        ...entityHashtags,
        ...primaryHashtagSlugs,
        ...mandatoryHashtags,
      ]
        .map(toCleanHashtagSlug)
        .filter(Boolean)
    )
  ).slice(0, 5);

  const requiredCaptionQueryCandidates = requiredPhrases
    .map((p) => cleanPhraseForCaption(stripEmojisAndExtraSpaces(p.text)))
    .filter(
      (t) =>
        t.length >= 4 &&
        t.length <= 64 &&
        !/\b(?:link\s+in\s+bio|must\s+(?:say|include|mention)|put\s+in\s+(?:the\s+)?caption)\b/i.test(
          t
        ) &&
        !isGenericNoiseEntity(t) &&
        !isStandaloneBroadCategory(t)
    );

  const captionPhraseQueries = dedupeStringsCaseInsensitive([
    ...(Array.isArray(raw.searchStrategy?.captionPhraseQueries)
      ? cleanEntitiesAndTerms(
          raw.searchStrategy!.captionPhraseQueries,
          excludedNoiseTermsSet
        )
      : []),
    ...requiredCaptionQueryCandidates,
    ...entitySearchTerms,
    ...fallbackKeywords,
  ])
    .filter(
      (q) =>
        q.length >= 3 &&
        !rawSuffixedTitles.has(q.toLowerCase()) &&
        !isGenericNoiseEntity(q) &&
        !isStandaloneBroadCategory(q)
    )
    .slice(0, 6);

  const toCleanHandlePrefix = (input: string): string => {
    const clean = stripEmojisAndExtraSpaces(input)
      .replace(/^@+/, '')
      .toLowerCase()
      .replace(/[^a-z0-9._]/g, '')
      .replace(/^[._]+|[._]+$/g, '');
    const compact = clean.replace(/[^a-z0-9]/g, '');
    if (compact.length < 3) return '';
    if (
      excludedNoiseTermsSet.has(compact) ||
      FORBIDDEN_GENERIC_ENTITY_WORDS.has(compact) ||
      broadCategorySlugSet.has(compact)
    ) {
      return '';
    }
    return clean.slice(0, 24);
  };

  const clipperHandleQueries = Array.from(
    new Set(
      [
        ...(Array.isArray(raw.searchStrategy?.clipperHandleQueries)
          ? raw.searchStrategy!.clipperHandleQueries
          : []),
        ...entityHashtags.slice(0, 3),
        ...primaryHashtagSlugs.slice(0, 2),
        ...entitySearchTerms
          .slice(0, 3)
          .filter((t) => t.replace(/[^a-zA-Z0-9]/g, '').length <= 20),
        ...promotedEntities.slice(0, 2),
      ]
        .map(toCleanHandlePrefix)
        .filter(Boolean)
    )
  ).slice(0, 4);

  const primaryTags: string[] = Array.from(
    new Set([
      ...(Array.isArray(raw.searchStrategy?.primaryTags) ? raw.searchStrategy!.primaryTags : []),
      ...entityHashtags,
      ...primaryHashtagSlugs,
      ...entitySearchTerms.map(toCleanHashtagSlug),
    ])
  )
    .filter(Boolean)
    .slice(0, 2);

  const rawCreatorHandle =
    typeof raw.searchStrategy?.creatorInstagramHandle === 'string'
      ? raw.searchStrategy.creatorInstagramHandle
      : requiredHandles[0] || '';
  const creatorInstagramHandle = toCleanHandlePrefix(rawCreatorHandle);

  const rawKitHashtagsCandidate = sanitizeComplianceKitHashtags([
    ...(Array.isArray(raw.searchStrategy?.complianceKitHashtags)
      ? raw.searchStrategy!.complianceKitHashtags
      : []),
    ...(raw.mandatoryHashtags || []).map((t) => stripEmojisAndExtraSpaces(t)),
  ]);

  const rawKitMentionsCandidate = [
    ...(Array.isArray(raw.searchStrategy?.complianceKitMentions)
      ? raw.searchStrategy!.complianceKitMentions
      : []),
    ...requiredHandles,
  ];

  const searchStrategy: CampaignSearchStrategy = sanitizeCampaignSearchStrategy(
    {
      cleanSearchQueries: raw.searchStrategy?.cleanSearchQueries,
      cleanHashtags: raw.searchStrategy?.cleanHashtags,
      validHandles: raw.searchStrategy?.validHandles,
      topicFingerprint: raw.searchStrategy?.topicFingerprint,
      complianceKitMentions: rawKitMentionsCandidate,
      complianceKitHashtags: rawKitHashtagsCandidate,
      primaryHashtags: primaryHashtagSlugs,
      fallbackKeywords,
      excludedNoiseTerms: Array.from(
        new Set([...excludedNoiseTerms, ...broadCategorySlugs])
      ).slice(0, 24),
      hashtagQueries,
      captionPhraseQueries,
      clipperHandleQueries,
      primaryTags,
      creatorInstagramHandle: creatorInstagramHandle || undefined,
    },
    {
      campaignTitle,
      summary: context.fallbackSummary,
      promotedEntities,
      entitySearchTerms,
      entityHashtags,
      broadCategories,
      mandatoryHashtags: rawKitHashtagsCandidate.length > 0 ? rawKitHashtagsCandidate : mandatoryHashtags,
      requiredHandles,
      excludedNoiseTerms: Array.from(
        new Set([...excludedNoiseTerms, ...broadCategorySlugs])
      ),
    }
  );

  const strictMatchTerms = dedupeStringsCaseInsensitive([
    ...entitySearchTerms,
    ...entityHashtags,
    ...promotedEntities,
    ...cleanEntitiesAndTerms(raw.strictMatchTerms || [], excludedNoiseTermsSet),
    ...subjectEntities,
    ...requiredHandles,
    ...mandatoryHashtags.filter((t) => !isGenericNoiseEntity(t)),
    ...searchStrategy.fallbackKeywords,
  ]).filter(
    (t) =>
      !rawSuffixedTitles.has(t.toLowerCase()) && !isStandaloneBroadCategory(t)
  );

  const rawQueries = cleanEntitiesAndTerms(
    raw.searchQueries || [],
    excludedNoiseTermsSet
  ).filter((q) => !isStandaloneBroadCategory(q));
  const priorityTags = mandatoryHashtags.filter(
    (t) => !isGenericNoiseEntity(t) && !isStandaloneBroadCategory(t)
  );
  const priorityHandles = requiredHandles.filter((h) => !isGenericNoiseEntity(h));
  const primaryPromotedOrEntity = entitySearchTerms[0] || promotedEntities[0];
  const compositePromotedQueries =
    primaryPromotedOrEntity && broadCategories.length > 0
      ? [`${primaryPromotedOrEntity} ${broadCategories[0]}`]
      : [];
  const searchQueries = dedupeStringsCaseInsensitive([
    ...entitySearchTerms,
    ...promotedEntities,
    ...compositePromotedQueries,
    ...priorityTags,
    ...priorityHandles,
    ...subjectEntities,
    ...searchStrategy.fallbackKeywords,
    ...rawQueries,
  ])
    .filter(
      (q) =>
        !rawSuffixedTitles.has(q.toLowerCase()) && !isStandaloneBroadCategory(q)
    )
    .slice(0, 6);

  const sourceAssetMaterials: ProvidedMaterial[] = [];
  const seenAssetUrls = new Set<string>();
  const candidateAssetUrls = [
    ...(raw.sourceAssets || []),
    ...(context.rawUrlsInPageAndDocs || []),
  ];
  for (const rawAssetUrl of candidateAssetUrls) {
    const classified = classifyMaterialUrl(rawAssetUrl, 'Campaign page');
    if (!classified) continue;
    if (!isSourceFootageAssetUrl(classified.url)) continue;
    if (seenAssetUrls.has(classified.url)) continue;
    seenAssetUrls.add(classified.url);
    sourceAssetMaterials.push(classified);
  }

  const allowedPlatforms = normalizeAllowedPlatforms(raw.allowedPlatforms);

  return {
    campaignTitle: stripEmojisAndExtraSpaces(campaignTitle) || context.fallbackTitle,
    startDate,
    cpmRateText:
      cpmRateText || (cpmRateNumber ? `$${cpmRateNumber.toFixed(2)} / 1K views` : ''),
    cpmRateNumber,
    allowedPlatforms,
    promotedEntities,
    entitySearchTerms,
    entityHashtags,
    broadCategories,
    subjectEntities,
    searchQueries,
    strictMatchTerms,
    mandatoryHashtags,
    requiredPhrases,
    ...(bioRuleText ? { bioRuleText } : {}),
    exampleCaptions,
    ...(pinnedCommentRule ? { pinnedCommentRule } : {}),
    groupLinks,
    requiredHandles,
    requiredBioUrls,
    cleanRules,
    prohibited,
    sourceAssets: sourceAssetMaterials,
    aiBanned: aiBanReasons.length > 0,
    aiBanReasons: Array.from(new Set(aiBanReasons)),
    searchStrategy,
  };
}

export async function analyzeCampaignWithGemini(params: {
  rawTitle: string;
  description: string;
  payoutText: string;
  pageText: string;
  docTexts: {
    url: string;
    sourceLabel: 'Google Doc' | 'Notion';
    text: string;
    candidateUrls: string[];
  }[];
  pageCandidateUrls: string[];
  fallbackStartDate?: string;
  currentDateIso?: string;
}): Promise<NormalizedGeminiCampaignAnalysis> {
  const ai = getGeminiClient();
  const todayIso = params.currentDateIso || new Date().toISOString().slice(0, 10);

  const allUrls = Array.from(
    new Set([
      ...params.pageCandidateUrls,
      ...params.docTexts.flatMap((d) => d.candidateUrls),
    ])
  );

  const docsBlock =
    params.docTexts.length > 0
      ? params.docTexts
          .map(
            (d, i) =>
              `--- LINKED ${d.sourceLabel.toUpperCase()} #${i + 1} (${d.url}) ---\n${decodeHtmlAndEscapes(
                d.text
              ).slice(0, 18000)}`
          )
          .join('\n\n')
      : 'None';

  const prompt = `CURRENT_DATE_UTC: ${todayIso}
RAW_TITLE: ${decodeHtmlAndEscapes(params.rawTitle)}
DESCRIPTION: ${decodeHtmlAndEscapes(params.description)}
PAYOUT_AND_LAUNCH_TEXT: ${decodeHtmlAndEscapes(params.payoutText)}

EXTRACTED_HYPERLINKS_FROM_PAGE_AND_DOCS:
${allUrls.slice(0, 60).join('\n') || 'None'}

CAMPAIGN_PAGE_TEXT:
${decodeHtmlAndEscapes(params.pageText).slice(0, 20000)}

LINKED_GOOGLE_DOC_OR_NOTION_TEXT:
${docsBlock}`;

  const systemInstruction = `You are the Universal Content Rewards Campaign Analyzer. Extract structured JSON directly from the campaign payload (including expanded/collapsed "Show more", "Campaign Requirements", accordion, and modal sections in ANY language) and linked Google Docs / Notion docs.

CRITICAL RULES:
0. MULTILINGUAL BRIEF SUPPORT (ENGLISH, LATVIAN, SPANISH, POLISH, GERMAN, ETC.):
   - Briefs may be written in ANY language (for example Latvian, Spanish, German, French, Polish, etc.).
   - Translate cleanRules, prohibited, bioRuleText, pinnedCommentRule, and topicFingerprint cleanly into clear English for the UI cards.
   - ALWAYS preserve exact native #hashtags, @handles, verbatim required caption phrases, and native brand/market keywords in mandatoryHashtags, accountMentionsAndLinks, requiredCaptionPhrases, promotedEntities, entitySearchTerms, and searchStrategy.
   - Explicitly include the campaign's target language and geographic/market context inside topicFingerprint (for example: "Latvian-language short-form clips promoting LVBET sports betting or casino in Latvia.").
1. campaignTitle: Return a clean, human-readable campaign name without agency boilerplate or HTML entities.
2. startDate: Return the campaign launch date in ISO format YYYY-MM-DD. If the page gives relative wording like "Launched 1 week ago" or "Launched 3 days ago", compute the exact YYYY-MM-DD date relative to CURRENT_DATE_UTC (${todayIso}). Return "" if unknown.
3. cpmRate: Return a clean formatted string such as "$1.00 / 1K views" or "$1.50 / 1K views" ("" if not stated).
4. promotedEntities: ONLY the specific product(s), app(s), brand(s), or creator(s) promoted by the brief (for example: ["RigDirectors", "Rig Directors"], ["ForgeGUI", "ForgeGUI MCP"], or ["Jo Koy", "Blue in the Face"]). Strip campaign suffixes like ": Comedy Special", "| Rig Directors", "App Clipping", "Clipping Campaign", "Kliping", "Bounty", "Wave 1" — NEVER include the raw suffixed campaign title verbatim. NEVER put broad categories/games/niches like "roblox", "gaming", "animation", "Showcase", "Clipping", or "Viral" here.
5. entitySearchTerms: Clean primary subject/entity search terms extracted from the campaign title + brief + linked Google Doc, with ALL descriptive campaign suffixes stripped (NEVER use the raw full title verbatim if it contains ": Comedy Special", "| ...", "App Clipping", "Clipping Campaign", "Bounty", "Wave 1", etc.).
   - Example for "Jo Koy: Comedy Special" (Blue in the Face): ["Jo Koy", "Blue in the Face", "Jo Koy Netflix", "Jo Koy Blue in the Face"]
   - Example for "Roblox App Clipping | Rig Directors": ["RigDirectors", "Rig Directors"]
6. entityHashtags: 1 to 5 clean lowercase alphanumeric hashtag slugs (NO # symbol, NO spaces, NO emojis) matching the primary entities/specials (e.g. ["jokoy", "blueintheface", "jokoycomedy"] or ["rigdirectors"]).
7. broadCategories: Broad topic/game/niche categories mentioned in the brief that are NOT the promoted product itself (for example: ["roblox", "gaming", "animation"]). Empty array [] if none.
8. subjectEntities: Return ONLY the true promoted product(s), brand(s), show(s), or creator(s) being clipped (aligned with entitySearchTerms and promotedEntities). NEVER include broad categories ("roblox", "gaming"), raw suffixed titles ("Jo Koy: Comedy Special"), or generic format words ("Showcase", "Clipping", "Bounty", "Mindset", "Motivation", "Viral", "Clips").
9. searchQueries: Return 3 to 5 surgical search queries anchored on entitySearchTerms/promotedEntities (NEVER the raw suffixed title verbatim, and NEVER standalone broad category queries like "roblox", "#robloxdev", or "gaming" alone). NEVER output bare generic hashtags (#viral, #fyp, #shorts, #reels, #mindset, #motivation, #clips).
10. strictMatchTerms: Exact case-insensitive substrings, @handles, and unique campaign-only #hashtags anchored on entitySearchTerms/promotedEntities where at least one MUST appear in a video's title, description, tags, caption, channel name, or bio for the video to be valid. NEVER include literal suffixed campaign titles ("Jo Koy: Comedy Special"), broad categories ("roblox", "gaming"), or generic words.
11. mandatoryHashtags: Real mandatory hashtags only, cleaned of HTML entities (never include #x27, #39, CSS hex colors, or platform words like #tiktok/#shorts/#reels).
12. requiredCaptionPhrases: ONLY phrases explicitly required inside the post caption/description ("Caption must include..."). NEVER put profile bio text ("Bio must say...") or "Example captions:" items into requiredCaptionPhrases.
13. bioRuleText: If the brief specifies exact text the creator must put in their profile bio (e.g. Bio must say "The best animation tool is RigDirectors"), return that exact text translated cleanly into English if non-English (while preserving exact required handle/brand strings). Return "" if none.
14. exampleCaptions: Sample/example captions listed under headings like "Example captions:" or "Suggested captions:". Empty array [] if none.
15. pinnedCommentRule: If the brief requires pinning a comment (e.g. "Pin a comment mentioning Rig Directors"), return that rule cleanly in English. Return "" if none.
16. groupLinks: Any required Whop or Discord group invite URLs from the brief or docs. Empty array [] if none.
17. accountMentionsAndLinks: All required @handles and required bio URLs (https://...).
18. cleanRules: Deduplicated, human-readable English rule bullets (translating any non-English brief rules cleanly into English) with UI/navigation noise like "Google Doc", "Notion", "Campaign page", and "See video" stripped.
19. prohibited: Clear English restriction and ban bullets (AI video bans, re-upload bans, restricted topics, etc.), translating non-English bans cleanly into English.
20. sourceAssets: Extracted Google Drive (drive.google.com), Dropbox (dropbox.com), MEGA (mega.nz), and raw YouTube footage URLs (youtube.com/watch or youtu.be) from the page, linked docs, and EXTRACTED_HYPERLINKS_FROM_PAGE_AND_DOCS.
21. allowedPlatforms: Return an array containing ONLY values from ["tiktok", "youtube", "instagram"]. If the campaign or linked Google Doc explicitly restricts accepted platforms (e.g., "YouTube Shorts & Instagram Reels only", "TikTok only", "No TikTok"), return only the permitted platforms. If no platform restriction is stated, return all three: ["tiktok", "youtube", "instagram"].
22. searchStrategy (CRITICAL UNIVERSAL SEARCH ARCHITECT):
   - cleanSearchQueries: 2 to 3 short, high-signal brand+niche search queries WITHOUT "#" and at most 3 words each (e.g. ["Customuse", "Customuse Roblox"] or ["Tradever", "Tradever funding"]). NEVER compound multi-hashtag strings like "#Customuse #robloxdev #roblox".
   - cleanHashtags: 1 to 2 unique brand-specific tags WITHOUT "#" (e.g. ["customuse"] or ["tradever"]). Strictly exclude generic high-noise tags like "ad", "fyp", "viral", "reels", "shorts", "roblox", "trading", "daytrading", "podcast".
   - validHandles: Real social account handles WITHOUT "@" (e.g. ["tradeverfunding", "laythbanks"]). Strictly exclude domain names (.com, .io, .ai, .gg, http).
   - topicFingerprint: 1 concise English sentence describing BOTH what an authentic campaign video must show/mention AND the target brand/market/language context so foreign-language lookalikes and off-topic tag-hijackers can be rejected.
   - complianceKitMentions: Deduplicated "@handle" list required for the Ready-to-Post Compliance Kit (never domain names or URLs).
   - complianceKitHashtags: Case-insensitively deduplicated "#tag" list required for the Ready-to-Post Compliance Kit (e.g. ["#ad", "#Customuse", "#robloxdev", "#roblox"], never repeating any tag across casings).
   - primaryHashtags: Up to 3 clean, lowercase alphanumeric hashtag slugs ([a-z0-9]+, NO # symbol, NO spaces, NO emojis) anchored on cleanHashtags/entityHashtags/promotedEntities. NEVER emit standalone broad category tags like "roblox" or "robloxdev" when a specific product/creator is promoted.
   - fallbackKeywords: 2 to 4 exact promoted entity/special/creator/brand search terms (ZERO emojis, e.g. ["Jo Koy", "Blue in the Face", "Jo Koy Netflix"]) used for keyword search and fallback.
   - hashtagQueries: Clean entity tags (NO # symbol, NO spaces, ZERO emojis), e.g. ["jokoy", "blueintheface"].
   - captionPhraseQueries: Exact required caption phrases AND subject+context phrases for campaigns without mandatory hashtags, e.g. ["Blue in the Face", "Blue in the Face Netflix", "Jo Koy Netflix", "Jo Koy Stockton"]. Never emit raw suffixed titles.
   - clipperHandleQueries: Clean fan/clipper account handle prefixes (NO @ symbol, lowercase [a-z0-9._]+), e.g. ["jokoy", "blueintheface"], to discover dedicated clipping accounts like @jo_koy or @jokoyclips.
   - excludedNoiseTerms: Words from bio link URLs, generic instructions ("university", "enroll", "enrollment", "bio", "link", "clipping", "viral", "campaign"), and standalone broad category words.
   - STRICT BIO-LINK & ZERO-EMOJI INSTRUCTION: Strictly ignore words appearing inside bio link URLs or "put X link in bio" instructions when building cleanSearchQueries, cleanHashtags, validHandles, primaryHashtags, fallbackKeywords, hashtagQueries, captionPhraseQueries, clipperHandleQueries, subjectEntities, and searchQueries. Output ZERO emojis anywhere in any JSON field.`;

  try {
    const response = await callWithRetry(() =>
      ai.models.generateContent({
        model: 'gemini-3.5-flash-lite',
        contents: prompt,
        config: {
          systemInstruction,
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              campaignTitle: { type: Type.STRING },
              startDate: { type: Type.STRING },
              cpmRate: { type: Type.STRING },
              allowedPlatforms: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
              promotedEntities: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
              entitySearchTerms: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
              entityHashtags: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
              broadCategories: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
              subjectEntities: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
              searchQueries: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
              strictMatchTerms: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
              mandatoryHashtags: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
              requiredCaptionPhrases: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
              bioRuleText: { type: Type.STRING },
              exampleCaptions: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
              pinnedCommentRule: { type: Type.STRING },
              groupLinks: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
              accountMentionsAndLinks: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
              cleanRules: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
              prohibited: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
              sourceAssets: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
              searchStrategy: {
                type: Type.OBJECT,
                properties: {
                  cleanSearchQueries: {
                    type: Type.ARRAY,
                    items: { type: Type.STRING },
                  },
                  cleanHashtags: {
                    type: Type.ARRAY,
                    items: { type: Type.STRING },
                  },
                  validHandles: {
                    type: Type.ARRAY,
                    items: { type: Type.STRING },
                  },
                  topicFingerprint: { type: Type.STRING },
                  complianceKitMentions: {
                    type: Type.ARRAY,
                    items: { type: Type.STRING },
                  },
                  complianceKitHashtags: {
                    type: Type.ARRAY,
                    items: { type: Type.STRING },
                  },
                  primaryHashtags: {
                    type: Type.ARRAY,
                    items: { type: Type.STRING },
                  },
                  fallbackKeywords: {
                    type: Type.ARRAY,
                    items: { type: Type.STRING },
                  },
                  hashtagQueries: {
                    type: Type.ARRAY,
                    items: { type: Type.STRING },
                  },
                  captionPhraseQueries: {
                    type: Type.ARRAY,
                    items: { type: Type.STRING },
                  },
                  clipperHandleQueries: {
                    type: Type.ARRAY,
                    items: { type: Type.STRING },
                  },
                  excludedNoiseTerms: {
                    type: Type.ARRAY,
                    items: { type: Type.STRING },
                  },
                },
                required: [
                  'cleanSearchQueries',
                  'cleanHashtags',
                  'validHandles',
                  'topicFingerprint',
                  'complianceKitMentions',
                  'complianceKitHashtags',
                  'primaryHashtags',
                  'fallbackKeywords',
                  'hashtagQueries',
                  'captionPhraseQueries',
                  'clipperHandleQueries',
                  'excludedNoiseTerms',
                ],
              },
            },
            required: [
              'campaignTitle',
              'startDate',
              'cpmRate',
              'allowedPlatforms',
              'promotedEntities',
              'entitySearchTerms',
              'entityHashtags',
              'broadCategories',
              'subjectEntities',
              'searchQueries',
              'strictMatchTerms',
              'mandatoryHashtags',
              'requiredCaptionPhrases',
              'bioRuleText',
              'exampleCaptions',
              'pinnedCommentRule',
              'groupLinks',
              'accountMentionsAndLinks',
              'cleanRules',
              'prohibited',
              'sourceAssets',
              'searchStrategy',
            ],
          },
        },
      })
    );

    const parsed = JSON.parse(
      (response.text ?? '{}').trim()
    ) as Partial<RawGeminiCampaignSchemaOutput>;

    return normalizeGeminiCampaignAnalysis(parsed, {
      fallbackTitle: decodeHtmlAndEscapes(params.rawTitle).trim(),
      fallbackStartDate: params.fallbackStartDate,
      fallbackSummary: decodeHtmlAndEscapes(params.description).trim(),
      rawUrlsInPageAndDocs: allUrls,
    });
  } catch (err) {
    throw new Error(formatGeminiError(err));
  }
}

export interface NormalizedRawBriefAnalysis extends NormalizedGeminiCampaignAnalysis {
  summary: string;
  budgetRemaining?: number;
  budgetRemainingPercent?: number;
  maxPayoutPerClip?: number;
  modelUsed: string;
}

interface RawGeminiExtendedSchemaOutput extends RawGeminiCampaignSchemaOutput {
  summary?: string;
  budgetRemaining?: number;
  budgetRemainingPercent?: number;
  maxPayoutPerClip?: number;
}

export async function analyzeRawBriefWithGemini(params: {
  rawText?: string;
  imageBase64?: string;
  imageMimeType?: string;
  sourceUrl?: string;
  currentDateIso?: string;
  geminiClientOverride?: GoogleGenAI;
}): Promise<NormalizedRawBriefAnalysis> {
  const ai = params.geminiClientOverride || getGeminiClient();
  const todayIso = params.currentDateIso || new Date().toISOString().slice(0, 10);
  const cleanedRawText = decodeHtmlAndEscapes(params.rawText || '').trim().slice(0, 24000);
  const extractedUrls = Array.from(
    new Set(
      (cleanedRawText.match(/https?:\/\/[^\s<>"')]+/gi) || []).map((u) =>
        u.replace(/[.,;!?]+$/, '')
      )
    )
  ).slice(0, 40);

  if (params.sourceUrl?.trim()) {
    extractedUrls.unshift(params.sourceUrl.trim());
  }

  const textPrompt = `CURRENT_DATE_UTC: ${todayIso}
OPTIONAL_CAMPAIGN_URL: ${params.sourceUrl?.trim() || 'None'}
EXTRACTED_HYPERLINKS_FROM_TEXT:
${extractedUrls.join('\n') || 'None'}

RAW_COPIED_BRIEF_TEXT:
${cleanedRawText || 'None provided — inspect the attached campaign brief screenshot carefully.'}`;

  const systemInstruction = `You are the Clipfy Multimodal Campaign Brief Extractor. Parse either copied Content Rewards campaign rules text (in ANY language: English, Latvian, Spanish, Polish, German, French, etc.), an uploaded screenshot of a campaign brief, or both into structured JSON.

CRITICAL RULES:
0. MULTILINGUAL RULE TRANSLATION & NATIVE TOKEN PRESERVATION:
   - If the brief or screenshot is written in a non-English language, translate summary, cleanRules, prohibited, bioRuleText, pinnedCommentRule, and topicFingerprint cleanly into clear English for the UI cards.
   - Preserve exact native #hashtags, @handles, verbatim required caption phrases, and native brand/market terms for scraping.
   - Encode the target language and market/country context inside topicFingerprint.
1. campaignTitle: Clean, concise campaign name without agency boilerplate or emoji. If the title is visible in the screenshot or text, extract it accurately; otherwise infer a clear short name from the brand/product/creator.
2. summary: Concise 1-2 sentence plain-English summary of what clippers need to clip, with ZERO emojis.
3. startDate: Campaign launch or clip cutoff date in ISO format YYYY-MM-DD relative to CURRENT_DATE_UTC (${todayIso}), or "" if unstated.
4. cpmRate: Clean formatted string such as "$1.50 / 1K views" or "" if unstated.
5. budgetRemaining: Remaining dollar budget as a non-negative number (0 or omit if not visible).
6. budgetRemainingPercent: Remaining budget percentage 0-100 if visible.
7. maxPayoutPerClip: Max dollar payout per clip if visible (0 if uncapped/unstated).
8. allowedPlatforms: Array containing ONLY values from ["tiktok", "youtube", "instagram"]. If explicitly restricted (e.g. "TikTok only", "YouTube Shorts & Instagram Reels only", "No TikTok"), include ONLY allowed platforms. Otherwise return ["tiktok", "youtube", "instagram"].
9. promotedEntities: Specific promoted product(s), app(s), brand(s), or creator(s) ONLY (e.g. ["RigDirectors", "Rig Directors"] or ["Jo Koy", "Blue in the Face"]). Strip campaign suffixes like ": Comedy Special", "| Rig Directors", "App Clipping", "Kliping", "Wave 1" — NEVER include broad categories/games like "roblox" or "gaming" here.
10. entitySearchTerms: Clean primary subject/entity search terms from title + brief + docs with ALL descriptive campaign suffixes stripped (NEVER use raw suffixed campaign titles like "Jo Koy: Comedy Special" or "Roblox App Clipping | Rig Directors" verbatim). Example: ["Jo Koy", "Blue in the Face", "Jo Koy Netflix", "Jo Koy Blue in the Face"] or ["RigDirectors", "Rig Directors"].
11. entityHashtags: 1 to 5 clean lowercase alphanumeric hashtag slugs (NO # symbol, NO spaces, NO emojis), e.g. ["jokoy", "blueintheface", "jokoycomedy"] or ["rigdirectors"].
12. broadCategories: Broad topic/game categories (e.g. ["roblox", "gaming", "animation"]). Empty array [] if none.
13. subjectEntities: True promoted creator(s), brand(s), product(s), special(s), or podcast(s) being clipped (aligned with entitySearchTerms). Never broad categories ("roblox"), raw suffixed titles, or generic words ("Clips", "Viral", "Showcase", "Shorts", "Reels").
14. searchQueries: 3 to 5 specific search queries anchored on entitySearchTerms/promotedEntities/subjectEntities (NEVER raw suffixed campaign titles, and NEVER standalone broad categories like "roblox" or "#robloxdev").
15. strictMatchTerms: Case-insensitive substrings, @handles, and campaign hashtags anchored on entitySearchTerms/promotedEntities required for competitor verification (NEVER literal suffixed titles).
16. mandatoryHashtags: Mandatory hashtags (cleaned of #tiktok/#shorts/#reels/#fyp/#viral unless explicitly mandated as campaign tags).
17. requiredCaptionPhrases: ONLY phrases explicitly mandated inside post captions ("Caption must include..."). NEVER put bio text ("Bio must say...") or "Example captions:" into requiredCaptionPhrases.
18. bioRuleText: Exact required profile bio text if stated (translated cleanly into English if non-English while preserving exact required handles/domains), or "" if unstated.
19. exampleCaptions: Sample/example captions from "Example captions:" blocks. Empty array [] if none.
20. pinnedCommentRule: Pinned comment requirement if stated cleanly in English, or "" if unstated.
21. groupLinks: Any required Whop or Discord group invite URLs. Empty array [] if none.
22. accountMentionsAndLinks: All required @handles and required bio URLs (https://...).
23. cleanRules: Deduplicated, clear English requirement bullets (duration, resolution, format, watermark/disclosure rules). Zero emojis.
24. prohibited: Clear English ban bullets (AI video bans, re-upload bans, restricted topics, watermarks). Zero emojis.
25. sourceAssets: Extracted Google Drive, Dropbox, MEGA, or raw YouTube footage URLs if present in the text/screenshot.
26. searchStrategy (CRITICAL UNIVERSAL SEARCH ARCHITECT):
   - cleanSearchQueries: 2 to 3 short, high-signal brand+niche search queries WITHOUT "#" and at most 3 words each (e.g. ["Customuse", "Customuse Roblox"] or ["Tradever", "Tradever funding"]). NEVER compound multi-hashtag strings.
   - cleanHashtags: 1 to 2 unique brand-specific tags WITHOUT "#" (e.g. ["customuse"]). Strictly exclude generic high-noise tags ("ad", "fyp", "viral", "reels", "shorts", "roblox", "trading", "daytrading", "podcast").
   - validHandles: Real social handles WITHOUT "@" (e.g. ["tradeverfunding", "laythbanks"]). Strictly exclude domain names (.com, .io, .ai, .gg, http).
   - topicFingerprint: 1 concise English sentence describing BOTH what an authentic campaign video must show/mention AND its target language/market context so off-topic tag-hijackers and foreign-language lookalikes can be rejected.
   - complianceKitMentions: Deduplicated "@handle" list for Ready-to-Post Compliance Kit (never domains).
   - complianceKitHashtags: Case-insensitively deduplicated "#tag" list for Ready-to-Post Compliance Kit (never repeating any tag across casings).
   - primaryHashtags: Up to 3 clean, lowercase alphanumeric hashtag slugs ([a-z0-9]+, NO # symbol, NO spaces, NO emojis) anchored on cleanHashtags/entityHashtags/promotedEntities. NEVER output standalone broad categories like "roblox" when a specific product is promoted.
   - fallbackKeywords: 2 to 4 exact promoted creator, special, host, podcast, mobile app, or brand search terms (ZERO emojis) used for keyword search and fallback.
   - hashtagQueries: Clean entity tags (NO # symbol, NO spaces, ZERO emojis), e.g. ["jokoy", "blueintheface"].
   - captionPhraseQueries: Exact required caption phrases AND subject+context phrases for campaigns without mandatory hashtags, e.g. ["Blue in the Face", "Blue in the Face Netflix", "Jo Koy Netflix", "Jo Koy Stockton"]. Never emit raw suffixed titles.
   - clipperHandleQueries: Clean fan/clipper account handle prefixes (NO @ symbol, lowercase [a-z0-9._]+), e.g. ["jokoy", "blueintheface"], to discover dedicated clipping accounts.
   - excludedNoiseTerms: Words from bio link URLs, generic instructions ("university", "enroll", "enrollment", "bio", "link", "clipping", "viral", "campaign"), and standalone broad category words.
   - STRICT BIO-LINK & ZERO-EMOJI INSTRUCTION: Strictly ignore words appearing inside bio link URLs or "put X link in bio" instructions when building cleanSearchQueries, cleanHashtags, validHandles, primaryHashtags, fallbackKeywords, hashtagQueries, captionPhraseQueries, clipperHandleQueries, subjectEntities, and searchQueries. Output ZERO emojis anywhere.`;

  const hasImage = Boolean(params.imageBase64 && params.imageMimeType);
  const contents = hasImage
    ? {
        parts: [
          {
            inlineData: {
              mimeType: params.imageMimeType!,
              data: params.imageBase64!,
            },
          },
          { text: textPrompt },
        ],
      }
    : textPrompt;

  const modelUsed = 'gemini-3.5-flash-lite';

  try {
    const response = await callWithRetry(() =>
      ai.models.generateContent({
        model: modelUsed,
        contents,
        config: {
          systemInstruction,
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              campaignTitle: { type: Type.STRING },
              summary: { type: Type.STRING },
              startDate: { type: Type.STRING },
              cpmRate: { type: Type.STRING },
              budgetRemaining: { type: Type.NUMBER },
              budgetRemainingPercent: { type: Type.NUMBER },
              maxPayoutPerClip: { type: Type.NUMBER },
              allowedPlatforms: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
              promotedEntities: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
              entitySearchTerms: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
              entityHashtags: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
              broadCategories: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
              subjectEntities: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
              searchQueries: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
              strictMatchTerms: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
              mandatoryHashtags: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
              requiredCaptionPhrases: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
              bioRuleText: { type: Type.STRING },
              exampleCaptions: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
              pinnedCommentRule: { type: Type.STRING },
              groupLinks: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
              accountMentionsAndLinks: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
              cleanRules: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
              prohibited: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
              sourceAssets: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
              searchStrategy: {
                type: Type.OBJECT,
                properties: {
                  cleanSearchQueries: {
                    type: Type.ARRAY,
                    items: { type: Type.STRING },
                  },
                  cleanHashtags: {
                    type: Type.ARRAY,
                    items: { type: Type.STRING },
                  },
                  validHandles: {
                    type: Type.ARRAY,
                    items: { type: Type.STRING },
                  },
                  topicFingerprint: { type: Type.STRING },
                  complianceKitMentions: {
                    type: Type.ARRAY,
                    items: { type: Type.STRING },
                  },
                  complianceKitHashtags: {
                    type: Type.ARRAY,
                    items: { type: Type.STRING },
                  },
                  primaryHashtags: {
                    type: Type.ARRAY,
                    items: { type: Type.STRING },
                  },
                  fallbackKeywords: {
                    type: Type.ARRAY,
                    items: { type: Type.STRING },
                  },
                  hashtagQueries: {
                    type: Type.ARRAY,
                    items: { type: Type.STRING },
                  },
                  captionPhraseQueries: {
                    type: Type.ARRAY,
                    items: { type: Type.STRING },
                  },
                  clipperHandleQueries: {
                    type: Type.ARRAY,
                    items: { type: Type.STRING },
                  },
                  excludedNoiseTerms: {
                    type: Type.ARRAY,
                    items: { type: Type.STRING },
                  },
                },
                required: [
                  'cleanSearchQueries',
                  'cleanHashtags',
                  'validHandles',
                  'topicFingerprint',
                  'complianceKitMentions',
                  'complianceKitHashtags',
                  'primaryHashtags',
                  'fallbackKeywords',
                  'hashtagQueries',
                  'captionPhraseQueries',
                  'clipperHandleQueries',
                  'excludedNoiseTerms',
                ],
              },
            },
            required: [
              'campaignTitle',
              'summary',
              'startDate',
              'cpmRate',
              'allowedPlatforms',
              'promotedEntities',
              'entitySearchTerms',
              'entityHashtags',
              'broadCategories',
              'subjectEntities',
              'searchQueries',
              'strictMatchTerms',
              'mandatoryHashtags',
              'requiredCaptionPhrases',
              'bioRuleText',
              'exampleCaptions',
              'pinnedCommentRule',
              'groupLinks',
              'accountMentionsAndLinks',
              'cleanRules',
              'prohibited',
              'sourceAssets',
              'searchStrategy',
            ],
          },
        },
      })
    );

    const parsed = JSON.parse(
      (response.text ?? '{}').trim()
    ) as Partial<RawGeminiExtendedSchemaOutput>;

    const cleanSummary = decodeHtmlAndEscapes(parsed.summary || '')
      .replace(/\p{Extended_Pictographic}|\uFE0F|\u200D/gu, '')
      .replace(/\s+/g, ' ')
      .trim();

    const fallbackTitle =
      cleanedRawText
        .split(/\r?\n/)
        .map((line) => line.trim())
        .find((line) => line.length >= 3 && !/^https?:\/\//i.test(line))
        ?.slice(0, 72) || 'Pasted Campaign Brief';

    const normalized = normalizeGeminiCampaignAnalysis(parsed, {
      fallbackTitle,
      fallbackSummary: cleanSummary,
      rawUrlsInPageAndDocs: extractedUrls,
    });

    const budgetRemaining =
      typeof parsed.budgetRemaining === 'number' &&
      Number.isFinite(parsed.budgetRemaining) &&
      parsed.budgetRemaining > 0
        ? Math.round(parsed.budgetRemaining)
        : undefined;
    const budgetRemainingPercent =
      typeof parsed.budgetRemainingPercent === 'number' &&
      Number.isFinite(parsed.budgetRemainingPercent) &&
      parsed.budgetRemainingPercent > 0
        ? Math.max(0, Math.min(100, Math.round(parsed.budgetRemainingPercent)))
        : undefined;
    const maxPayoutPerClip =
      typeof parsed.maxPayoutPerClip === 'number' &&
      Number.isFinite(parsed.maxPayoutPerClip) &&
      parsed.maxPayoutPerClip > 0
        ? Math.round(parsed.maxPayoutPerClip)
        : undefined;

    return {
      ...normalized,
      summary:
        cleanSummary ||
        `Structured rules extracted from ${hasImage ? 'brief screenshot' : 'pasted brief text'} for ${normalized.campaignTitle}.`,
      budgetRemaining,
      budgetRemainingPercent,
      maxPayoutPerClip,
      modelUsed,
    };
  } catch (err) {
    throw new Error(formatGeminiError(err));
  }
}

export async function generateCopilotReply(params: {
  campaign: Campaign | null;
  message: string;
  history: { role: 'user' | 'assistant'; text: string }[];
  highThinking: boolean;
}): Promise<{ reply: string; modelUsed: string }> {
  const ai = getGeminiClient();
  const { campaign, message, history, highThinking } = params;

  const campaignContext = campaign
    ? `ACTIVE CAMPAIGN: "${campaign.title}"
URL: ${campaign.url}
AI BAN POLICY: ${campaign.rules.aiBanned ? `STRICTLY BANNED (${campaign.rules.aiBanReasons.join('; ')})` : 'AI Remixes Allowed'}
MANDATORY HASHTAGS: ${campaign.rules.mandatoryHashtags.join(' ') || 'None'}
REQUIRED CAPTION PHRASES: ${
        campaign.rules.requiredPhrases
          .map((p) =>
            p.appliesWhenKeywords && p.appliesWhenKeywords.length > 0
              ? `${p.text} (ONLY for videos about: ${p.appliesWhenKeywords.join(', ')})`
              : p.text
          )
          .join(' | ') || 'None'
      }
REQUIRED BIO URLS: ${campaign.rules.requiredBioUrls.map((b) => b.url).join(' | ') || 'None'}
PROHIBITED CONTENT: ${campaign.rules.prohibitedContent.map((p) => p.text).join(' | ') || 'None'}
CONTENT RULES: ${campaign.rules.contentRules.map((c) => c.text).join(' | ') || 'None'}
TOP PERFORMING COMPETITORS:
${campaign.videos
  .slice(0, 5)
  .map(
    (v, i) =>
      `${i + 1}. [${v.platform}] ${v.authorHandle} — ${v.views.toLocaleString()} views (${v.engagementRate}% eng) — Caption: "${v.caption}"`
  )
  .join('\n')}`
    : 'No active campaign selected yet.';

  const primaryModel = highThinking ? 'gemini-4-hydrogen' : 'gemini-3.1-flash-lite';
  const systemInstruction = `You are the Clipfy AI Copilot for short-form video clippers working on contentrewards.com campaigns.
Always ground your hooks, captions, and compliance guidance strictly in the active campaign's brief, prohibited topics, mandatory hashtags, and top-performing competitor hooks.
Only include a product-specific required phrase in captions about the product(s) it is restricted to.
Keep responses crisp, practical, and formatted for immediate copy-paste into TikTok, YouTube Shorts, or Instagram Reels.

${campaignContext}`;

  const transcript = history
    .slice(-8)
    .map((h) => `${h.role === 'user' ? 'Creator' : 'Copilot'}: ${h.text}`)
    .join('\n');

  const prompt = transcript ? `${transcript}\nCreator: ${message}` : message;

  try {
    const response = await callWithRetry(() =>
      ai.models.generateContent({
        model: primaryModel,
        contents: prompt,
        config: {
          systemInstruction,
          ...(primaryModel === 'gemini-4-hydrogen'
            ? {
                thinkingConfig: {
                  thinkingLevel: highThinking
                    ? ThinkingLevel.HIGH
                    : ThinkingLevel.MEDIUM,
                },
              }
            : {}),
        },
      })
    );

    return {
      reply: response.text || 'Unable to generate a response.',
      modelUsed: primaryModel,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (
      primaryModel !== 'gemini-3.1-flash-lite' &&
      (msg.includes('503') || msg.includes('UNAVAILABLE') || msg.includes('high demand'))
    ) {
      try {
        const fallbackResp = await callWithRetry(() =>
          ai.models.generateContent({
            model: 'gemini-3.1-flash-lite',
            contents: prompt,
            config: { systemInstruction },
          })
        );
        return {
          reply: fallbackResp.text || 'Unable to generate a response.',
          modelUsed: 'gemini-3.1-flash-lite',
        };
      } catch (fallbackErr) {
        throw new Error(formatGeminiError(fallbackErr));
      }
    }
    throw new Error(formatGeminiError(err));
  }
}

export async function analyzeFileWithGemini(params: {
  buffer: Buffer;
  mimeType: string;
  fileName: string;
  prompt: string;
  campaign: Campaign | null;
}): Promise<{ analysis: string; modelUsed: string }> {
  const ai = getGeminiClient();
  const { buffer, mimeType, fileName, prompt, campaign } = params;

  const isVideo = mimeType.startsWith('video/');
  const briefContext = campaign
    ? `Active Campaign: "${campaign.title}". Mandatory hashtags: ${campaign.rules.mandatoryHashtags.join(' ') || 'None'}. Prohibited: ${campaign.rules.prohibitedContent.map((p) => p.text).join('; ') || 'None'}. AI Ban: ${campaign.rules.aiBanned ? 'YES (Original footage only)' : 'No'}.`
    : 'No active campaign selected.';

  const defaultPrompt = isVideo
    ? `Analyze this video file (${fileName}) for short-form clipping performance and campaign compliance. Break down: (1) Opening 3-second hook strength, (2) Pacing & retention moments, (3) Recommended viral cut timestamps, and (4) Brief compliance risks.`
    : `Analyze this uploaded document (${fileName}) for a contentrewards.com campaign brief. Summarize key points, extract mandatory hashtags, required caption phrases, bio links, prohibited content, and clip requirements.`;

  const contents = {
    parts: [
      {
        inlineData: {
          mimeType,
          data: buffer.toString('base64'),
        },
      },
      {
        text: `${briefContext}\n\n${prompt.trim() || defaultPrompt}`,
      },
    ],
  };

  const systemInstruction =
    'You are Clipfy Multimodal Analyst. Ground every finding strictly in the uploaded file and active campaign rules.';

  try {
    const response = await callWithRetry(() =>
      ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents,
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.HIGH },
          systemInstruction,
        },
      })
    );

    return {
      analysis: response.text || 'Analysis completed with empty output.',
      modelUsed: 'gemini-4-hydrogen',
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (
      msg.includes('503') ||
      msg.includes('UNAVAILABLE') ||
      msg.includes('high demand')
    ) {
      try {
        const fallbackResp = await callWithRetry(() =>
          ai.models.generateContent({
            model: 'gemini-3.1-flash-lite',
            contents,
            config: { systemInstruction },
          })
        );
        return {
          analysis:
            fallbackResp.text || 'Analysis completed with empty output.',
          modelUsed: 'gemini-3.1-flash-lite',
        };
      } catch (fallbackErr) {
        throw new Error(formatGeminiError(fallbackErr));
      }
    }
    throw new Error(formatGeminiError(err));
  }
}

export interface GeneratedHookVariation {
  tone: 'curiosity' | 'direct_benefit' | 'storytime';
  label: string;
  hookText: string;
  compliantCaption: string;
}

function buildCompliantHookCaption(
  campaign: Campaign,
  hookText: string,
  sourceContext = ''
): string {
  const parts = [hookText.trim()];
  const applicabilityText = `${hookText} ${sourceContext}`;
  for (const phrase of selectApplicablePhrases(
    campaign.rules.requiredPhrases || [],
    applicabilityText
  )) {
    const clean = cleanPhraseForCaption(phrase.text);
    if (clean && !hookText.toLowerCase().includes(clean.toLowerCase())) {
      parts.push(clean);
    }
  }
  const tags = campaign.adminOverrideHashtags?.length
    ? campaign.adminOverrideHashtags
    : campaign.rules.mandatoryHashtags || [];
  if (tags.length > 0) {
    parts.push(tags.join(' '));
  }
  return parts.filter(Boolean).join(' ').trim();
}

function buildDeterministicHooksFallback(params: {
  campaign: Campaign;
  targetLanguage: string;
  customHook?: string;
  sourceContext?: string;
  hookCount: 1 | 3;
}): GeneratedHookVariation[] {
  const lang = params.targetLanguage;
  const title = params.campaign.title;
  const baseHook = params.customHook?.trim();

  const templatesByLang: Record<
    string,
    { tone: GeneratedHookVariation['tone']; label: string; hook: string }[]
  > = {
    French: [
      {
        tone: 'curiosity',
        label: 'Curiosité',
        hook: baseHook
          ? `Personne ne parle de ça sur ${baseHook}… attendez la fin`
          : `Personne ne parle de ce détail sur ${title} — attendez la fin`,
      },
      {
        tone: 'direct_benefit',
        label: 'Bénéfice Direct',
        hook: `Voici exactement pourquoi tout le monde s'arrache ${title} cette semaine`,
      },
      {
        tone: 'storytime',
        label: 'Storytime',
        hook: `J'ai testé ${title} pendant 7 jours et je ne m'attendais vraiment pas à ce résultat`,
      },
    ],
    Spanish: [
      {
        tone: 'curiosity',
        label: 'Curiosidad',
        hook: baseHook
          ? `Nadie te cuenta este detalle sobre ${baseHook}… espera al final`
          : `Nadie te cuenta esto sobre ${title} — espera hasta el final`,
      },
      {
        tone: 'direct_benefit',
        label: 'Beneficio Directo',
        hook: `Por esto todo el mundo está probando ${title} ahora mismo`,
      },
      {
        tone: 'storytime',
        label: 'Storytime',
        hook: `Probé ${title} esta semana y no esperaba este giro al final`,
      },
    ],
    German: [
      {
        tone: 'curiosity',
        label: 'Neugier',
        hook: `Niemand spricht über dieses Detail bei ${title} — warte bis zum Ende`,
      },
      {
        tone: 'direct_benefit',
        label: 'Direkter Nutzen',
        hook: `Deshalb redet gerade jeder über ${title}`,
      },
      {
        tone: 'storytime',
        label: 'Storytime',
        hook: `Ich habe ${title} getestet und mit diesem Ergebnis nicht gerechnet`,
      },
    ],
    Portuguese: [
      {
        tone: 'curiosity',
        label: 'Curiosidade',
        hook: `Ninguém está falando sobre esse detalhe em ${title} — assista até o final`,
      },
      {
        tone: 'direct_benefit',
        label: 'Benefício Direto',
        hook: `É por isso que todo mundo está testando ${title} agora`,
      },
      {
        tone: 'storytime',
        label: 'Storytime',
        hook: `Testei ${title} esta semana e não esperava esse resultado no final`,
      },
    ],
  };

  const englishDefaults: {
    tone: GeneratedHookVariation['tone'];
    label: string;
    hook: string;
  }[] = [
    {
      tone: 'curiosity',
      label: 'Curiosity',
      hook: baseHook
        ? `Wait until you see the ending of this ${baseHook} clip`
        : `Nobody talks about this part of ${title} — wait for the ending`,
    },
    {
      tone: 'direct_benefit',
      label: 'Direct Benefit',
      hook: `Here is why everyone is clipping ${title} right now`,
    },
    {
      tone: 'storytime',
      label: 'Storytime',
      hook: `I watched 50 clips of ${title} so you didn't have to — watch what happens next`,
    },
  ];

  const chosen = (templatesByLang[lang] || englishDefaults).slice(
    0,
    params.hookCount
  );

  return chosen.map((item) => ({
    tone: item.tone,
    label: item.label,
    hookText: item.hook,
    compliantCaption: buildCompliantHookCaption(
      params.campaign,
      item.hook,
      params.sourceContext
    ),
  }));
}

export async function generateHooksWithGemini(params: {
  campaign: Campaign;
  sourceContext?: string;
  customHook?: string;
  targetLanguage?: string;
  hookCount: 1 | 3;
  clipperDna?: ClipperDNA | null;
}): Promise<{
  hooks: GeneratedHookVariation[];
  targetLanguage: string;
  modelUsed: string;
  usedGemini: boolean;
}> {
  const briefCorpus = [
    params.campaign.title,
    params.campaign.summary,
    ...(params.campaign.rules.requiredPhrases || []).map((p) => p.text),
    ...(params.campaign.rules.contentRules || []).map((r) => r.text),
    params.sourceContext || '',
  ].join(' ');

  const targetLanguage =
    params.targetLanguage?.trim() || detectBriefLanguage(briefCorpus);

  const dnaBlock = params.clipperDna
    ? `\nCreator Clipper DNA Voice:
- Primary Pillars: ${(params.clipperDna.primaryPillars || []).join(', ') || 'Short-form viral clipping'}
- Editing Tone: ${params.clipperDna.editingTone}
- Hook Style: ${params.clipperDna.hookStyle}
- Audience: ${params.clipperDna.audienceSummary}
Tailor the phrasing and energy to match this creator's natural channel voice while obeying every brief rule.`
    : '';

  try {
    const ai = getGeminiClient();
    const prompt = `Campaign: "${params.campaign.title}"
Summary: ${params.campaign.summary}
Target Language: ${targetLanguage}
Source video / product context: ${params.sourceContext || 'General campaign clip'}
Existing hook draft (if any): ${params.customHook || 'None'}${dnaBlock}
Generate exactly ${params.hookCount} distinct viral short-form opening hook(s) written natively in ${targetLanguage} with ZERO emojis.
${
  params.hookCount === 3
    ? 'Use the 3 tones: curiosity, direct_benefit, and storytime.'
    : 'Make it punchy, localized, and ready for the first 3 seconds.'
}
Do NOT include hashtags or legal disclaimers inside hookText itself (we append mandatory hashtags and applicable product-scoped phrases automatically).`;

    const geminiPromise = ai.models.generateContent({
      model: 'gemini-3.1-flash-lite',
      contents: prompt,
      config: {
        systemInstruction:
          'You are a viral short-form hook copywriter. Return punchy, natural hooks strictly in the requested target language without hashtags.',
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            hooks: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  tone: {
                    type: Type.STRING,
                    description: 'curiosity, direct_benefit, or storytime',
                  },
                  label: { type: Type.STRING },
                  hookText: { type: Type.STRING },
                },
                required: ['tone', 'hookText'],
              },
            },
          },
          required: ['hooks'],
        },
      },
    });

    const response = await Promise.race([
      geminiPromise,
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('Gemini hook timeout')), 4500)
      ),
    ]);

    const parsed = JSON.parse((response.text ?? '{}').trim()) as {
      hooks?: { tone?: string; label?: string; hookText?: string }[];
    };

    const allowedTones = ['curiosity', 'direct_benefit', 'storytime'] as const;
    const rawHooks = (parsed.hooks || [])
      .filter((h) => h.hookText && h.hookText.trim().length > 3)
      .slice(0, params.hookCount);

    if (rawHooks.length === 0) {
      throw new Error('Gemini returned zero hooks');
    }

    const hooks: GeneratedHookVariation[] = rawHooks.map((h, idx) => {
      const normalizedTone = allowedTones.includes(
        h.tone as (typeof allowedTones)[number]
      )
        ? (h.tone as (typeof allowedTones)[number])
        : allowedTones[idx % allowedTones.length];
      const hookText = stripEmojis(h.hookText!);
      const fallbackLabel =
        normalizedTone === 'curiosity'
          ? 'Curiosity'
          : normalizedTone === 'direct_benefit'
          ? 'Direct Benefit'
          : 'Storytime';
      return {
        tone: normalizedTone,
        label: stripEmojis(h.label?.trim() || '') || fallbackLabel,
        hookText,
        compliantCaption: stripEmojis(
          buildCompliantHookCaption(
            params.campaign,
            hookText,
            params.sourceContext
          )
        ),
      };
    });

    return {
      hooks,
      targetLanguage,
      modelUsed: 'gemini-3.1-flash-lite',
      usedGemini: true,
    };
  } catch {
    return {
      hooks: buildDeterministicHooksFallback({
        campaign: params.campaign,
        targetLanguage,
        customHook: params.customHook,
        sourceContext: params.sourceContext,
        hookCount: params.hookCount,
      }),
      targetLanguage,
      modelUsed: 'localized-template-fallback',
      usedGemini: false,
    };
  }
}

export async function generateHookAndCapCutStudio(params: {
  campaign: Campaign;
  customAngle?: string;
  focusVideoUrl?: string;
  clipperDna?: ClipperDNA | null;
}): Promise<HookAndBlueprintStudioResult> {
  const ai = getGeminiClient();
  const { campaign, customAngle, focusVideoUrl, clipperDna } = params;

  const focusVideo = focusVideoUrl
    ? (campaign.topVideos || campaign.videos || []).find(
        (v) => v.videoUrl === focusVideoUrl
      )
    : undefined;

  const topVideosSummary = (campaign.topVideos || campaign.videos || [])
    .slice(0, 5)
    .map(
      (v, i) =>
        `#${i + 1} [${v.platform}] ${v.authorHandle} (${(v.views || 0).toLocaleString()} views) — Caption: "${v.caption}"`
    )
    .join('\n');

  const clipperDnaSection = clipperDna
    ? `\nCREATOR_CLIPPER_DNA_PROFILE:
- Primary Content Pillars: ${(clipperDna.primaryPillars || []).join(', ') || 'None'}
- Editing Tone: ${clipperDna.editingTone}
- Hook Style: ${clipperDna.hookStyle}
- Audience Profile: ${clipperDna.audienceSummary}
- Best-Fit Campaign Formats: ${(clipperDna.recommendedCampaignTypes || []).join(', ') || 'None'}\n`
    : '';

  const prompt = `CAMPAIGN_TITLE: ${campaign.title}
SUMMARY: ${campaign.summary}
MANDATORY_HASHTAGS: ${(campaign.adminOverrideHashtags?.length ? campaign.adminOverrideHashtags : campaign.rules.mandatoryHashtags).join(' ') || 'None'}
REQUIRED_PHRASES: ${(campaign.rules.requiredPhrases || []).map((p) => p.text).join(' | ') || 'None'}
REQUIRED_HANDLES: ${(campaign.rules.requiredHandles || []).join(' ') || 'None'}
CONTENT_RULES: ${(campaign.rules.contentRules || []).map((r) => r.text).join(' | ') || 'None'}
PROHIBITED: ${(campaign.rules.prohibitedContent || []).map((p) => p.text).join(' | ') || 'None'}
AI_POLICY: ${campaign.rules.aiBanned ? 'ORIGINAL FOOTAGE ONLY (AI avatars/video banned)' : 'AI captions/edits permitted'}
TOP_COMPETITOR_WINNERS:
${topVideosSummary || 'No competitor clips cached yet.'}
${
  focusVideo
    ? `\nFOCUSED_WINNER_TO_REVERSE_ENGINEER:\n[${focusVideo.platform}] ${focusVideo.authorHandle} (${focusVideo.views.toLocaleString()} views): "${focusVideo.caption}"\n`
    : ''
}${clipperDnaSection}
CUSTOM_CREATOR_ANGLE: ${customAngle?.trim() || 'High-retention viral short optimized for Content Rewards payout'}`;

  const systemInstruction = `You are the Clipfy AI Hook & CapCut Studio strategist.
CRITICAL: ZERO EMOJIS anywhere in any field. Never output emojis or Unicode pictographs.
${
  clipperDna
    ? 'When CREATOR_CLIPPER_DNA_PROFILE is provided, tailor the hooks, pacing, and CapCut blueprint voice specifically to that creator’s pillars, editing tone, and hook style while obeying every campaign rule.'
    : ''
}
Return structured JSON with:
1. "hooks": EXACTLY 5 distinct, high-retention 3-second opening hooks (text-on-screen / spoken first line) modeled on what makes the campaign's Top 5 clips go viral while obeying every campaign rule and language.
2. "blueprints": EXACTLY 3 complete 30-to-45 second CapCut editing blueprints, each containing:
   - title: Clear blueprint concept title
   - targetFormat: e.g. "TikTok / Reels 9:16 (34s)"
   - timeline.hook: "0:00–0:03 Hook" — exact visual cut, zoom/SFX, and on-screen text
   - timeline.pacingAndBroll: "0:03–0:15 Pacing/B-Roll" — beat cuts, caption cadence, B-roll/reaction framing
   - timeline.payoffAndLoop: "0:15–0:35 Payoff/Loop" — climax payoff, CTA/bio reference if required, and seamless loop back to 0:00
   - captionSuggestion: Ready-to-paste compliant caption including required phrases, handles, and mandatory hashtags.`;

  try {
    const response = await callWithRetry(() =>
      ai.models.generateContent({
        model: 'gemini-3.5-flash-lite',
        contents: prompt,
        config: {
          systemInstruction,
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              hooks: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    angle: { type: Type.STRING },
                    hookText: { type: Type.STRING },
                    whyItWorks: { type: Type.STRING },
                  },
                  required: ['angle', 'hookText', 'whyItWorks'],
                },
              },
              blueprints: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    title: { type: Type.STRING },
                    targetFormat: { type: Type.STRING },
                    hookStep: { type: Type.STRING },
                    pacingAndBrollStep: { type: Type.STRING },
                    payoffAndLoopStep: { type: Type.STRING },
                    captionSuggestion: { type: Type.STRING },
                  },
                  required: [
                    'title',
                    'targetFormat',
                    'hookStep',
                    'pacingAndBrollStep',
                    'payoffAndLoopStep',
                    'captionSuggestion',
                  ],
                },
              },
            },
            required: ['hooks', 'blueprints'],
          },
        },
      })
    );

    const parsed = JSON.parse((response.text ?? '{}').trim()) as {
      hooks?: Array<{ angle?: string; hookText?: string; whyItWorks?: string }>;
      blueprints?: Array<{
        title?: string;
        targetFormat?: string;
        hookStep?: string;
        pacingAndBrollStep?: string;
        payoffAndLoopStep?: string;
        captionSuggestion?: string;
      }>;
    };

    const hooks = (parsed.hooks || []).slice(0, 5).map((h, idx) => ({
      id: `hook_${idx + 1}`,
      angle: stripEmojis(h.angle || `Angle ${idx + 1}`) || `Angle ${idx + 1}`,
      hookText: stripEmojis(h.hookText || ''),
      whyItWorks: stripEmojis(h.whyItWorks || ''),
    }));

    const blueprints = (parsed.blueprints || []).slice(0, 3).map((b, idx) => ({
      id: `bp_${idx + 1}`,
      title: stripEmojis(b.title || `Blueprint #${idx + 1}`) || `Blueprint #${idx + 1}`,
      targetFormat:
        stripEmojis(b.targetFormat || '9:16 Vertical (30-45s)') ||
        '9:16 Vertical (30-45s)',
      timeline: {
        hook: stripEmojis(b.hookStep || ''),
        pacingAndBroll: stripEmojis(b.pacingAndBrollStep || ''),
        payoffAndLoop: stripEmojis(b.payoffAndLoopStep || ''),
      },
      captionSuggestion: stripEmojis(b.captionSuggestion || ''),
    }));

    return {
      hooks,
      blueprints,
      modelUsed: 'gemini-3.5-flash-lite',
    };
  } catch (err) {
    throw new Error(formatGeminiError(err));
  }
}

function normalizeShieldPlatform(raw?: string): ShieldPlatform {
  const lower = (raw || '').toLowerCase();
  if (lower.includes('youtube') || lower.includes('short')) return 'YouTube Shorts';
  if (lower.includes('instagram') || lower.includes('reel')) return 'Instagram Reels';
  return 'TikTok';
}

export async function auditSubmissionRejectionShield(params: {
  campaign: Campaign;
  draftCaption: string;
  bioUrl: string;
  durationAndFormatNotes: string;
  platform?: string;
}): Promise<RejectionShieldResult> {
  const ai = getGeminiClient();
  const { campaign, draftCaption, bioUrl, durationAndFormatNotes } = params;
  const targetPlatform = normalizeShieldPlatform(params.platform);
  const bioReq = resolveCampaignBioRequirement(campaign);
  const platformSpec = getRejectionShieldPlatformSpec(targetPlatform, bioReq.mode);

  const activeHashtags =
    campaign.adminOverrideHashtags && campaign.adminOverrideHashtags.length > 0
      ? campaign.adminOverrideHashtags
      : campaign.rules.mandatoryHashtags || [];

  const requiredHandles = sanitizeComplianceKitMentions([
    ...(campaign.rules.requiredHandles || []),
    ...(campaign.searchStrategy?.complianceKitMentions || []),
  ]);

  const bioFieldLabel =
    bioReq.mode === 'mention'
      ? 'PROFILE_BIO_MENTION'
      : bioReq.mode === 'text'
      ? 'PROFILE_BIO_TEXT'
      : 'PROFILE_BIO_LINK';

  const prompt = `TARGET_PLATFORM: ${targetPlatform}
PLATFORM_CAPTION_LIMIT: ${platformSpec.captionCharLimit} chars${platformSpec.titleCharLimit ? ` (Title max ${platformSpec.titleCharLimit} chars)` : ''}
PLATFORM_RECOMMENDED_TAG: ${platformSpec.recommendedTag || 'None'}
RESOLVED_BIO_REQUIREMENT_MODE: ${bioReq.mode}
PLATFORM_BIO_RULE: ${platformSpec.bioRuleSummary}
PLATFORM_CAPTION_GUIDANCE: ${platformSpec.captionRuleSummary}

CAMPAIGN_TITLE: ${campaign.title}
START_DATE: ${campaign.startDate || 'Not specified'}
AI_BAN_POLICY: ${campaign.rules.aiBanned ? `BANNED (${campaign.rules.aiBanReasons.join('; ')})` : 'AI tools permitted unless stated in rules'}
MANDATORY_HASHTAGS: ${activeHashtags.join(' ') || 'None'}
REQUIRED_PHRASES: ${(campaign.rules.requiredPhrases || []).map((p) => p.text).join(' | ') || 'None'}
REQUIRED_HANDLES: ${requiredHandles.join(' ') || 'None'}
PRIMARY_REQUIRED_BIO_URL: ${bioReq.mode === 'url' ? bioReq.bioUrl || 'Required (check brief rules)' : 'None'}
REQUIRED_BIO_MENTIONS: ${bioReq.bioMentions.join(' ') || 'None'}
REQUIRED_BIO_TEXT: ${bioReq.bioText || 'None'}
DURATION_BOUNDS: min=${campaign.rules.minClipSeconds ?? 'none'}s, max=${campaign.rules.maxClipSeconds ?? 'none'}s
EXTRACTED_CONTENT_RULES:
${(campaign.rules.contentRules || []).map((r) => `- ${r.text}`).join('\n') || '- None'}
OTHER_REQUIREMENTS:
${(campaign.rules.otherRequirements || []).map((r) => `- ${r.text}`).join('\n') || '- None'}
PROHIBITED_CONTENT:
${(campaign.rules.prohibitedContent || []).map((p) => `- ${p.text}`).join('\n') || '- None'}

CLIPPER_SUBMISSION_TO_AUDIT:
TARGET_PLATFORM: ${targetPlatform}
DRAFT_CAPTION_CHAR_COUNT: ${draftCaption.trim().length}
DRAFT_CAPTION: ${draftCaption.trim() || '(Empty)'}
${bioFieldLabel}: ${bioUrl.trim() || '(Empty)'}
CLIP_DURATION_AND_FORMAT_NOTES: ${durationAndFormatNotes.trim() || '(Not specified)'}`;

  const bioAuditRule =
    bioReq.mode === 'url'
      ? '- Verify PRIMARY_REQUIRED_BIO_URL (only the primary required bio URL needs to match, ignore secondary app store/social links).'
      : bioReq.mode === 'mention'
      ? `- This brief requires a profile bio @mention (${bioReq.bioMentions.join(', ')}), NOT a bio URL. Do NOT ask for or fail a missing Bio URL. Verify PROFILE_BIO_MENTION includes exact @mentions verbatim (including trailing underscores).`
      : bioReq.mode === 'text'
      ? `- This brief requires exact profile bio copy ("${bioReq.bioText}"), NOT a bio URL. Do NOT ask for or fail a missing Bio URL.`
      : '- This brief has NO profile bio URL, bio @mention, or bio text requirement. Do NOT require or fail a missing Bio URL.';

  const systemInstruction = `You are the Clipfy Rejection Shield compliance auditor for Content Rewards clippers.
Strictly audit the clipper's DRAFT_CAPTION, ${bioFieldLabel}, and CLIP_DURATION_AND_FORMAT_NOTES specifically for TARGET_PLATFORM (${targetPlatform}) against EVERY campaign requirement, Google Doc rule, hashtag, exact @mention (preserve exact trailing underscores such as @ismailvali_), bio rule, platform character limit, duration rule, AI ban policy, and prohibition.
- Enforce ${targetPlatform}-specific rules: ${platformSpec.bioRuleSummary} ${platformSpec.captionRuleSummary}
${bioAuditRule}
- Check exact character-for-character matching on REQUIRED_HANDLES (never treat @handle without a trailing underscore as matching @handle_).
- Check DRAFT_CAPTION_CHAR_COUNT against ${platformSpec.captionCharLimit} chars${platformSpec.titleCharLimit ? ` (and flag if Shorts title exceeds ${platformSpec.titleCharLimit} chars when applicable)` : ''}.
- Set verdict to "PASS" ONLY when there are zero rule violations or missing mandatory elements.
- Set verdict to "REJECTION_RISK" if ANY mandatory hashtag, required phrase, exact required @handle, required bio rule (when required), platform limit, format/duration rule, or prohibition is violated or missing.
- Be exact and actionable in fixesNeeded so the clipper can fix every issue before submitting.`;

  try {
    const response = await callWithRetry(() =>
      ai.models.generateContent({
        model: 'gemini-3.5-flash-lite',
        contents: prompt,
        config: {
          systemInstruction,
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              verdict: {
                type: Type.STRING,
                description: 'Must be exactly PASS or REJECTION_RISK',
              },
              summary: { type: Type.STRING },
              checks: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    rule: { type: Type.STRING },
                    status: {
                      type: Type.STRING,
                      description: 'pass, fail, or warning',
                    },
                    detail: { type: Type.STRING },
                  },
                  required: ['rule', 'status', 'detail'],
                },
              },
              fixesNeeded: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
            },
            required: ['verdict', 'summary', 'checks', 'fixesNeeded'],
          },
        },
      })
    );

    const parsed = JSON.parse((response.text ?? '{}').trim()) as {
      verdict?: string;
      summary?: string;
      checks?: Array<{ rule?: string; status?: string; detail?: string }>;
      fixesNeeded?: string[];
    };

    const isPass = String(parsed.verdict || '').toUpperCase() === 'PASS';
    const checks = (parsed.checks || []).map((c) => {
      const s = String(c.status || '').toLowerCase();
      const status: 'pass' | 'fail' | 'warning' =
        s === 'fail' ? 'fail' : s === 'warning' ? 'warning' : 'pass';
      return {
        rule: (c.rule || 'Compliance Check').trim(),
        status,
        detail: (c.detail || '').trim(),
      };
    });

    const fixesNeeded = (parsed.fixesNeeded || [])
      .map((f) => f.trim())
      .filter(Boolean);

    const finalVerdict: 'PASS' | 'REJECTION_RISK' =
      isPass && !checks.some((c) => c.status === 'fail') && fixesNeeded.length === 0
        ? 'PASS'
        : 'REJECTION_RISK';

    return {
      verdict: finalVerdict,
      verdictLabel:
        finalVerdict === 'PASS' ? 'PASS — Safe to Submit' : 'REJECTION RISK',
      summary:
        (parsed.summary || '').trim() ||
        (finalVerdict === 'PASS'
          ? 'All extracted campaign rules and caption checks passed.'
          : 'Fix the flagged compliance items before submitting this clip.'),
      checks,
      fixesNeeded,
      modelUsed: 'gemini-3.5-flash-lite',
    };
  } catch (err) {
    throw new Error(formatGeminiError(err));
  }
}

export async function findViralYouTubeTimestamps(params: {
  videoId: string;
  videoUrl: string;
  title: string;
  channelTitle?: string;
  description: string;
  chaptersText?: string;
  transcriptText?: string;
  campaign?: Campaign | null;
}): Promise<{
  clips: Array<{
    id: string;
    startTime: string;
    endTime: string;
    suggestedHook: string;
    angleTag: string;
    whyItWillPop: string;
  }>;
  modelUsed: string;
}> {
  const ai = getGeminiClient();

  const campaignContext = params.campaign
    ? `ACTIVE_CAMPAIGN: "${params.campaign.title}"
CAMPAIGN_SUMMARY: ${params.campaign.summary}
MANDATORY_HASHTAGS: ${(params.campaign.rules?.mandatoryHashtags || []).join(' ') || 'None'}
CONTENT_RULES: ${(params.campaign.rules?.contentRules || []).map((r) => r.text).slice(0, 5).join(' | ') || 'None'}`
    : 'No specific campaign attached — optimize for high-retention TikTok, YouTube Shorts, and Instagram Reels viral clipping.';

  const prompt = `${campaignContext}

YOUTUBE_VIDEO_ID: ${params.videoId}
YOUTUBE_URL: ${params.videoUrl}
TITLE: ${params.title}
CHANNEL: ${params.channelTitle || 'Unknown Creator'}

CHAPTERS_IN_DESCRIPTION:
${params.chaptersText?.trim() || 'No explicit chapter markers found.'}

DESCRIPTION:
${params.description.slice(0, 3500) || 'No description available.'}

TIMED_TRANSCRIPT_OR_CAPTIONS:
${params.transcriptText?.trim().slice(0, 18000) || 'No timed captions available; infer strongest segments from title, chapters, and description.'}`;

  const systemInstruction = `You are the Clipfy Viral Timestamp Finder for YouTube podcasts, interviews, and long-form streams.
Identify 4 to 5 exact high-retention short-form clip segments (18 to 60 seconds each) from the provided transcript/chapters/metadata.
CRITICAL RULES:
- Return 4 or 5 clips ordered by viral retention potential.
- startTime and endTime MUST be clean MM:SS or HH:MM:SS timestamps grounded in the transcript/chapters when present (e.g. "14:22" -> "15:08").
- suggestedHook MUST be a scroll-stopping, ready-to-paste CapCut opening text overlay (under 14 words).
- angleTag MUST be a crisp 1-to-3 word tag such as "Heated Debate", "Funny Moment", "Plot Twist", "Hot Take", "Emotional Reveal", or "Cold Open".
- whyItWillPop MUST be 1 crisp sentence explaining why viewers watch till the loop.`;

  try {
    const response = await callWithRetry(() =>
      ai.models.generateContent({
        model: 'gemini-3.5-flash-lite',
        contents: prompt,
        config: {
          systemInstruction,
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              clips: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    startTime: { type: Type.STRING },
                    endTime: { type: Type.STRING },
                    suggestedHook: { type: Type.STRING },
                    angleTag: { type: Type.STRING },
                    whyItWillPop: { type: Type.STRING },
                  },
                  required: [
                    'startTime',
                    'endTime',
                    'suggestedHook',
                    'angleTag',
                    'whyItWillPop',
                  ],
                },
              },
            },
            required: ['clips'],
          },
        },
      })
    );

    const parsed = JSON.parse((response.text ?? '{}').trim()) as {
      clips?: Array<{
        startTime?: string;
        endTime?: string;
        suggestedHook?: string;
        angleTag?: string;
        whyItWillPop?: string;
      }>;
    };

    const clips = (parsed.clips || [])
      .filter((c) => c.startTime && c.endTime && c.suggestedHook)
      .slice(0, 5)
      .map((c, idx) => ({
        id: `ts_${params.videoId}_${idx + 1}`,
        startTime: String(c.startTime || '0:00').trim(),
        endTime: String(c.endTime || '0:35').trim(),
        suggestedHook: String(c.suggestedHook || '').trim(),
        angleTag: String(c.angleTag || 'Hot Take').trim(),
        whyItWillPop: String(c.whyItWillPop || 'High-contrast opening hook and payoff loop.').trim(),
      }));

    if (clips.length === 0) {
      throw new Error('No viral timestamp segments could be extracted from this video.');
    }

    return {
      clips,
      modelUsed: 'gemini-3.5-flash-lite',
    };
  } catch (err) {
    throw new Error(formatGeminiError(err));
  }
}

export async function inspectRawFolderWithGemini(params: {
  folderUrl: string;
  provider: 'Google Drive' | 'Dropbox';
  folderTitle: string;
  fileNames: string[];
  campaign?: Campaign | null;
}): Promise<{
  items: FolderInspectItem[];
  modelUsed: string;
}> {
  const ai = getGeminiClient();
  const cleanFiles = params.fileNames
    .map((f) => f.trim())
    .filter(Boolean)
    .slice(0, 40);

  const campaignContext = params.campaign
    ? `ACTIVE_CAMPAIGN: "${params.campaign.title}"
CAMPAIGN_SUMMARY: ${params.campaign.summary}
MANDATORY_HASHTAGS: ${(params.campaign.rules?.mandatoryHashtags || []).join(' ') || 'None'}
CONTENT_RULES: ${(params.campaign.rules?.contentRules || []).map((r) => r.text).slice(0, 6).join(' | ') || 'None'}
PROHIBITED: ${(params.campaign.rules?.prohibitedContent || []).map((p) => p.text).slice(0, 4).join(' | ') || 'None'}`
    : 'No specific campaign attached — rank files for highest short-form TikTok / YouTube Shorts / Instagram Reels viral hook potential.';

  const prompt = `${campaignContext}

FOLDER_PROVIDER: ${params.provider}
FOLDER_TITLE: ${params.folderTitle}
FOLDER_URL: ${params.folderUrl}
DETECTED_MEDIA_FILES (${cleanFiles.length}):
${cleanFiles.map((name, idx) => `${idx + 1}. ${name}`).join('\n')}`;

  const systemInstruction = `You are the Clipfy Raw Footage Inspector for short-form video editors.
Evaluate ONLY the filenames listed in DETECTED_MEDIA_FILES and rank up to 8 top media files by viral hook potential for the active campaign brief.
CRITICAL RULES:
- Never invent or alter filenames; use exact strings from DETECTED_MEDIA_FILES.
- Set rank sequentially starting at 1.
- Set fileType to the uppercase extension (e.g. MP4, MOV, MKV, WAV, M4A, WEBM).
- Set viralHookScore to an integer from 1 to 100 estimating short-form hook potential.
- Set editRecommendation to exactly 1 crisp, actionable editing sentence tailored to the campaign brief.`;

  try {
    const response = await callWithRetry(() =>
      ai.models.generateContent({
        model: 'gemini-3.5-flash-lite',
        contents: prompt,
        config: {
          systemInstruction,
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              items: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    rank: { type: Type.INTEGER },
                    fileName: { type: Type.STRING },
                    fileType: { type: Type.STRING },
                    viralHookScore: { type: Type.INTEGER },
                    editRecommendation: { type: Type.STRING },
                  },
                  required: [
                    'rank',
                    'fileName',
                    'fileType',
                    'viralHookScore',
                    'editRecommendation',
                  ],
                },
              },
            },
            required: ['items'],
          },
        },
      })
    );

    const parsed = JSON.parse((response.text ?? '{}').trim()) as {
      items?: Array<{
        rank?: number;
        fileName?: string;
        fileType?: string;
        viralHookScore?: number;
        editRecommendation?: string;
      }>;
    };

    const allowedSet = new Map(cleanFiles.map((f) => [f.toLowerCase(), f]));
    const seen = new Set<string>();
    const normalizedItems: FolderInspectItem[] = [];

    for (const raw of parsed.items || []) {
      const candidateName = String(raw.fileName || '').trim();
      const matchedName = allowedSet.get(candidateName.toLowerCase());
      if (!matchedName || seen.has(matchedName.toLowerCase())) continue;
      seen.add(matchedName.toLowerCase());
      const extMatch = matchedName.match(/\.([a-z0-9]+)$/i);
      const fileType = (raw.fileType || extMatch?.[1] || 'MP4').trim().toUpperCase();
      const rawScore = Number(raw.viralHookScore);
      const viralHookScore = Number.isFinite(rawScore)
        ? Math.max(1, Math.min(100, Math.round(rawScore)))
        : 75;
      normalizedItems.push({
        rank: normalizedItems.length + 1,
        fileName: matchedName,
        fileType,
        viralHookScore,
        editRecommendation:
          String(raw.editRecommendation || '').trim() ||
          'Lead with the strongest 2-second visual reaction and tight punch-in captions.',
      });
      if (normalizedItems.length >= 8) break;
    }

    if (normalizedItems.length === 0) {
      cleanFiles.slice(0, 5).forEach((name, idx) => {
        const extMatch = name.match(/\.([a-z0-9]+)$/i);
        normalizedItems.push({
          rank: idx + 1,
          fileName: name,
          fileType: (extMatch?.[1] || 'MP4').toUpperCase(),
          viralHookScore: Math.max(60, 88 - idx * 5),
          editRecommendation:
            'Open with the highest-contrast frame from this source file and add immediate kinetic subtitles.',
        });
      });
    }

    return {
      items: normalizedItems,
      modelUsed: 'gemini-3.5-flash-lite',
    };
  } catch (err) {
    throw new Error(formatGeminiError(err));
  }
}

export function extractMandatoryCaptionTokens(
  campaign: Campaign | null | undefined,
  baseCaption: string
): {
  hashtags: string[];
  mentions: string[];
  requiredPhrases: string[];
} {
  const hashtagsSet = new Set<string>();
  const mentionsSet = new Set<string>();
  const phrasesSet = new Set<string>();

  if (campaign?.rules) {
    const campaignTags =
      campaign.adminOverrideHashtags && campaign.adminOverrideHashtags.length > 0
        ? campaign.adminOverrideHashtags
        : campaign.rules.mandatoryHashtags || [];
    for (const tag of sanitizeHashtagList(campaignTags)) {
      hashtagsSet.add(tag);
    }

    for (const rawHandle of campaign.rules.requiredHandles || []) {
      const clean = String(rawHandle || '').trim().replace(/[,;:!?]+$/, '').replace(/\.+$/, '');
      if (clean && !clean.includes('/')) {
        mentionsSet.add(clean.startsWith('@') ? clean : `@${clean}`);
      }
    }
    for (const h of sanitizeComplianceKitMentions(
      campaign.searchStrategy?.complianceKitMentions || []
    )) {
      mentionsSet.add(h);
    }

    const applicablePhrases = selectApplicablePhrases(
      campaign.rules.requiredPhrases || [],
      baseCaption
    );
    for (const p of applicablePhrases) {
      const clean = cleanPhraseForCaption(stripTrailingSourceLabel(p.text));
      if (clean && !isStandaloneSourceLabelNoise(clean)) {
        phrasesSet.add(clean);
      }
    }
  }

  // Also preserve explicit hashtags and @mentions present in the user's base caption (keeping exact trailing underscores)
  for (const m of baseCaption.match(/#[A-Za-z0-9_]+/g) || []) {
    hashtagsSet.add(m);
  }
  for (const rawMention of baseCaption.match(/@[A-Za-z0-9._-]+/g) || []) {
    const clean = rawMention.replace(/[,;:!?]+$/, '').replace(/\.+$/, '').trim();
    if (clean.length >= 3) {
      mentionsSet.add(clean);
    }
  }

  const dedupedMentionsMap = new Map<string, string>();
  for (const mention of mentionsSet) {
    const key = mention.toLowerCase();
    const isTruncatedStem = Array.from(dedupedMentionsMap.keys()).some(
      (existing) => existing !== key && existing.replace(/_+$/, '') === key
    );
    if (!isTruncatedStem && !dedupedMentionsMap.has(key)) {
      dedupedMentionsMap.set(key, mention);
    }
  }

  return {
    hashtags: Array.from(hashtagsSet),
    mentions: Array.from(dedupedMentionsMap.values()),
    requiredPhrases: Array.from(phrasesSet),
  };
}

function escapeRegExpToken(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function hasExactTokenInCaption(caption: string, token: string): boolean {
  const escaped = escapeRegExpToken(token);
  const rx = new RegExp(`(^|[^A-Za-z0-9_])${escaped}(?=$|[^A-Za-z0-9_])`, 'i');
  return rx.test(caption);
}

export function enforceRequiredTokensOnCaption(
  rawCaption: string,
  tokens: { hashtags: string[]; mentions: string[]; requiredPhrases: string[] }
): { caption: string; preservedTokens: string[] } {
  let out = rawCaption
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, '')
    .replace(/\s+\n/g, '\n')
    .trim();

  const preserved: string[] = [];

  for (const phrase of tokens.requiredPhrases) {
    if (!out.toLowerCase().includes(phrase.toLowerCase())) {
      out = `${out}\n${phrase}`;
    }
    preserved.push(phrase);
  }

  const tailTokens: string[] = [];
  for (const mention of tokens.mentions) {
    if (!hasExactTokenInCaption(out, mention)) {
      tailTokens.push(mention);
    }
    preserved.push(mention);
  }

  for (const tag of tokens.hashtags) {
    if (!hasExactTokenInCaption(out, tag)) {
      tailTokens.push(tag);
    }
    preserved.push(tag);
  }

  if (tailTokens.length > 0) {
    out = `${out}\n\n${tailTokens.join(' ')}`.trim();
  }

  return {
    caption: out,
    preservedTokens: Array.from(new Set(preserved)),
  };
}

export async function generateCaptionVariationsWithGemini(params: {
  campaign?: Campaign | null;
  baseCaption: string;
  platform?: string;
}): Promise<{
  variations: CaptionVariationItem[];
  modelUsed: string;
}> {
  const ai = getGeminiClient();
  const baseCaption = (params.baseCaption || '').trim();
  const tokens = extractMandatoryCaptionTokens(params.campaign, baseCaption);

  const systemInstruction = `You are an anti-shadowban social copywriter for short-form video clippers posting across multiple theme pages (TikTok, Instagram Reels, YouTube Shorts).
Rewrite the provided campaign caption into exactly 4 distinct, natural, human-sounding caption variations so multi-account posts avoid duplicate-text suppression.

CRITICAL RULES:
1. ZERO EMOJIS anywhere in the output.
2. You MUST preserve EVERY mandatory @mention, #hashtag, and required phrase CHARACTER-FOR-CHARACTER inside every single variation (NEVER alter, truncate, or drop trailing underscores or dots such as @ismailvali_).
3. Vary the opening hook, sentence cadence, and call-to-action across the 4 angles: "Curiosity Hook", "Direct Value", "Observational Take", and "Conversation Starter".
4. Keep each caption punchy and short-form native (1-3 concise lines before tags).`;

  const prompt = `${
    params.campaign
      ? `CAMPAIGN_TITLE: ${params.campaign.title}
CAMPAIGN_SUMMARY: ${params.campaign.summary}`
      : 'CAMPAIGN: General Short-Form Clipping Campaign'
  }
TARGET_PLATFORM: ${params.platform || 'TikTok / Reels / Shorts'}
BASE_CAPTION:
${baseCaption || 'Check out the full breakdown in this clip.'}

MANDATORY_MENTIONS_TO_KEEP: ${tokens.mentions.join(' ') || 'None'}
MANDATORY_HASHTAGS_TO_KEEP: ${tokens.hashtags.join(' ') || 'None'}
MANDATORY_PHRASES_TO_KEEP: ${tokens.requiredPhrases.join(' | ') || 'None'}`;

  try {
    const response = await callWithRetry(() =>
      ai.models.generateContent({
        model: 'gemini-3.5-flash-lite',
        contents: prompt,
        config: {
          systemInstruction,
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              variations: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    angle: { type: Type.STRING },
                    caption: { type: Type.STRING },
                  },
                  required: ['angle', 'caption'],
                },
              },
            },
            required: ['variations'],
          },
        },
      })
    );

    const parsed = JSON.parse((response.text ?? '{}').trim()) as {
      variations?: Array<{ angle?: string; caption?: string }>;
    };

    const rawList = Array.isArray(parsed.variations) ? parsed.variations : [];
    const fallbackAngles = [
      'Curiosity Hook',
      'Direct Value',
      'Observational Take',
      'Conversation Starter',
    ];

    const normalized: CaptionVariationItem[] = rawList
      .slice(0, 4)
      .map((item, idx) => {
        const angle =
          String(item.angle || fallbackAngles[idx] || `Variation ${idx + 1}`)
            .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, '')
            .trim() || fallbackAngles[idx];
        const rawCap = String(item.caption || baseCaption || '').trim();
        const enforced = enforceRequiredTokensOnCaption(rawCap, tokens);
        return {
          id: `cvar_${Date.now()}_${idx + 1}`,
          angle,
          caption: enforced.caption,
          preservedTokens: enforced.preservedTokens,
        };
      });

    while (normalized.length < 4) {
      const idx = normalized.length;
      const angle = fallbackAngles[idx] || `Variation ${idx + 1}`;
      const enforced = enforceRequiredTokensOnCaption(
        baseCaption || 'Watch until the end for the key takeaway.',
        tokens
      );
      normalized.push({
        id: `cvar_${Date.now()}_${idx + 1}`,
        angle,
        caption: enforced.caption,
        preservedTokens: enforced.preservedTokens,
      });
    }

    return {
      variations: normalized,
      modelUsed: 'gemini-3.5-flash-lite',
    };
  } catch (err) {
    throw new Error(formatGeminiError(err));
  }
}

export function stripEmojis(text: string): string {
  return String(text || '')
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]/gu, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

export async function reverseEngineerWinnerWithGemini(params: {
  clipUrl: string;
  clipTitle: string;
  platform: string;
  views: number;
  viewsPerDay: number;
  campaignTitle?: string;
  campaignRules?: Partial<CampaignRules>;
  ytMetadata?: {
    title?: string;
    channelTitle?: string;
    description?: string;
    tags?: string[];
    transcriptSnippet?: string;
  } | null;
}): Promise<WinnerXRayResult> {
  const ai = getGeminiClient();

  const rules = params.campaignRules || {};
  const mandatoryHashtags = (rules.mandatoryHashtags || []).join(' ') || 'None';
  const requiredPhrases =
    (rules.requiredPhrases || []).map((p) => p.text).join(' | ') || 'None';
  const requiredHandles = (rules.requiredHandles || []).join(' ') || 'None';
  const contentRules =
    (rules.contentRules || []).map((r) => r.text).slice(0, 6).join(' ; ') || 'None';
  const prohibited =
    (rules.prohibitedContent || []).map((r) => r.text).slice(0, 5).join(' ; ') || 'None';

  const systemInstruction = `You are an elite viral short-form video strategist and retention editor (TikTok, Instagram Reels, YouTube Shorts).
Reverse-engineer the provided winning competitor clip and produce an actionable, zero-fluff studio breakdown and cloned script blueprint tailored to the active campaign's rules.

CRITICAL RULES:
1. ZERO EMOJIS anywhere in any field. Never output emojis or Unicode pictographs.
2. hookAnatomy must diagnose specifically why the first 3 seconds stopped the scroll (curiosity gap, bold claim, framing, pattern interrupt).
3. retentionMechanics must be 2 to 3 crisp, specific pacing or structural triggers that keep viewers watching to the end.
4. clonedBlueprint must provide 3 concise, usable script/editing beats:
   - openingHook (0:00-0:03 Opening Hook)
   - coreAngle (0:03-0:18 Core Angle)
   - loopCta (0:18-End Loop/CTA incorporating required campaign phrases/handles/hashtags cleanly)
5. replicabilityScore must be an integer between 1 and 100 indicating how easily a solo editor can replicate this format.`;

  const ytBlock = params.ytMetadata
    ? `
YOUTUBE_EXTRACTED_TITLE: ${params.ytMetadata.title || 'Unknown'}
YOUTUBE_CHANNEL: ${params.ytMetadata.channelTitle || 'Unknown'}
YOUTUBE_TAGS: ${(params.ytMetadata.tags || []).join(', ') || 'None'}
YOUTUBE_DESCRIPTION_EXCERPT: ${params.ytMetadata.description || 'None'}
YOUTUBE_TRANSCRIPT_SNIPPET:
${params.ytMetadata.transcriptSnippet || 'Not available — infer structure from title, description, tags, and velocity.'}`
    : '';

  const prompt = `TARGET_CLIP_URL: ${params.clipUrl}
PLATFORM: ${params.platform}
CLIP_TITLE_OR_CAPTION: ${params.clipTitle || '(No title provided)'}
TOTAL_VIEWS: ${Math.max(0, Math.round(params.views || 0)).toLocaleString()}
VELOCITY_VIEWS_PER_DAY: ${Math.max(0, Math.round(params.viewsPerDay || 0)).toLocaleString()}
${ytBlock}

ACTIVE_CAMPAIGN_TITLE: ${params.campaignTitle || 'General Short-Form Campaign'}
AI_GENERATED_CONTENT_BANNED: ${rules.aiBanned ? 'YES (Original creator footage required)' : 'NO'}
MANDATORY_HASHTAGS: ${mandatoryHashtags}
REQUIRED_PHRASES: ${requiredPhrases}
REQUIRED_HANDLES: ${requiredHandles}
CONTENT_RULES: ${contentRules}
PROHIBITED_CONTENT: ${prohibited}`;

  try {
    const response = await callWithRetry(() =>
      ai.models.generateContent({
        model: 'gemini-3.5-flash-lite',
        contents: prompt,
        config: {
          systemInstruction,
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              hookAnatomy: { type: Type.STRING },
              retentionMechanics: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
              clonedBlueprint: {
                type: Type.OBJECT,
                properties: {
                  openingHook: { type: Type.STRING },
                  coreAngle: { type: Type.STRING },
                  loopCta: { type: Type.STRING },
                },
                required: ['openingHook', 'coreAngle', 'loopCta'],
              },
              replicabilityScore: { type: Type.INTEGER },
            },
            required: [
              'hookAnatomy',
              'retentionMechanics',
              'clonedBlueprint',
              'replicabilityScore',
            ],
          },
        },
      })
    );

    const parsed = JSON.parse((response.text ?? '{}').trim()) as {
      hookAnatomy?: string;
      retentionMechanics?: string[];
      clonedBlueprint?: {
        openingHook?: string;
        coreAngle?: string;
        loopCta?: string;
      };
      replicabilityScore?: number;
    };

    const hookAnatomy =
      stripEmojis(parsed.hookAnatomy || '') ||
      'Opens with an immediate curiosity gap and tight visual framing that interrupts mid-scroll.';
    const retentionMechanics = (
      Array.isArray(parsed.retentionMechanics) ? parsed.retentionMechanics : []
    )
      .map((item) => stripEmojis(item))
      .filter(Boolean)
      .slice(0, 3);
    while (retentionMechanics.length < 2) {
      retentionMechanics.push(
        retentionMechanics.length === 0
          ? 'Tight 2-3 second visual pattern resets synced to narrative turns.'
          : 'Open loop carried through the midpoint before resolving in the final seconds.'
      );
    }

    const openingHook =
      stripEmojis(parsed.clonedBlueprint?.openingHook || '') ||
      'Open on the highest-tension frame with a bold 5-word on-screen claim tied directly to the campaign topic.';
    const coreAngle =
      stripEmojis(parsed.clonedBlueprint?.coreAngle || '') ||
      'Deliver the main breakdown in 3 rapid 4-second beats with punch-in zooms and kinetic captions.';
    const loopCta =
      stripEmojis(parsed.clonedBlueprint?.loopCta || '') ||
      `End on a seamless setup line looping back to frame one${
        mandatoryHashtags !== 'None' ? ` and include ${mandatoryHashtags}` : ''
      }.`;

    const rawScore = Number(parsed.replicabilityScore);
    const replicabilityScore = Number.isFinite(rawScore)
      ? Math.max(1, Math.min(100, Math.round(rawScore)))
      : 78;

    return {
      clipUrl: params.clipUrl,
      clipTitle: stripEmojis(params.ytMetadata?.title || params.clipTitle || 'Selected Clip'),
      platform: params.platform,
      hookAnatomy,
      retentionMechanics,
      clonedBlueprint: {
        openingHook,
        coreAngle,
        loopCta,
      },
      replicabilityScore,
      modelUsed: 'gemini-3.5-flash-lite',
      transcriptUsed: Boolean(params.ytMetadata?.transcriptSnippet),
    };
  } catch (err) {
    throw new Error(formatGeminiError(err));
  }
}

export async function buildClipperDnaWithGemini(params: {
  connectedYouTubeChannels: ConnectedYouTubeChannel[];
  socialThemePages: SocialThemePage[];
  channelKits: ChannelKit[];
  publishedClips: PublishedClip[];
}): Promise<ClipperDNA> {
  const ai = getGeminiClient();

  const ytLines = params.connectedYouTubeChannels.slice(0, 5).map((ch) => {
    const topShorts = [...(ch.recentShorts || [])]
      .sort((a, b) => (b.views || 0) - (a.views || 0))
      .slice(0, 8)
      .map(
        (s) =>
          `  - "${stripEmojis(s.title)}" (${(s.views || 0).toLocaleString()} views)`
      )
      .join('\n');
    return `YouTube Channel: ${stripEmojis(ch.title)} (${ch.handle}, ${ch.subscriberCount.toLocaleString()} subs)
Bio: ${stripEmojis((ch.description || '').slice(0, 240)) || 'None'}
Recent Shorts:\n${topShorts || '  - No Shorts synced'}`;
  });

  const themeLines = params.socialThemePages
    .slice(0, 10)
    .map(
      (p) =>
        `${p.platform.toUpperCase()} ${p.handle}${p.name ? ` (${stripEmojis(p.name)})` : ''}`
    );

  const kitLines = params.channelKits
    .slice(0, 6)
    .map(
      (k) =>
        `${k.platform.toUpperCase()} ${k.handle} — niche: ${stripEmojis(k.niche)}`
    );

  const topClipLines = [...params.publishedClips]
    .sort((a, b) => (b.views || 0) - (a.views || 0))
    .slice(0, 8)
    .map(
      (c) =>
        `[${c.platform}] ${stripEmojis(c.campaignTitle)} — ${(c.views || 0).toLocaleString()} views ($${c.estimatedEarnings.toFixed(2)})`
    );

  const sourceSignalsCount =
    params.connectedYouTubeChannels.length +
    params.connectedYouTubeChannels.reduce(
      (acc, ch) => acc + (ch.recentShorts?.length || 0),
      0
    ) +
    params.socialThemePages.length +
    params.channelKits.length +
    params.publishedClips.length;

  const systemInstruction = `You are a creative strategist profiling a short-form Content Rewards video clipper's channel DNA.
Analyze their connected YouTube channels, Shorts titles, theme pages, channel kits, and top-performing clips to distill their repeatable creative fingerprint.

CRITICAL RULES:
1. ZERO EMOJIS anywhere in any field. Never output emojis or Unicode pictographs.
2. primaryPillars: 3 to 4 crisp 1-3 word content pillars (e.g. "Comedy Podcasts", "Reaction Cuts", "Fast Paced Finance", "Gaming Breakdowns").
3. editingTone: 1 concise phrase describing pacing, captions, and energy.
4. hookStyle: 1 concise phrase describing how this creator opens the first 3 seconds.
5. audienceSummary: 1 crisp sentence describing the core viewer demographic and interest.
6. recommendedCampaignTypes: 3 to 4 Content Rewards campaign archetypes that best match this DNA.`;

  const prompt = `CREATOR SIGNALS (${sourceSignalsCount} total signals):

CONNECTED YOUTUBE CHANNELS:
${ytLines.join('\n\n') || 'None'}

THEME PAGES:
${themeLines.join('\n') || 'None'}

CHANNEL KITS:
${kitLines.join('\n') || 'None'}

TOP LOGGED CLIPS:
${topClipLines.join('\n') || 'None'}`;

  try {
    const response = await callWithRetry(() =>
      ai.models.generateContent({
        model: 'gemini-3.5-flash-lite',
        contents: prompt,
        config: {
          systemInstruction,
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              primaryPillars: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
              editingTone: { type: Type.STRING },
              hookStyle: { type: Type.STRING },
              audienceSummary: { type: Type.STRING },
              recommendedCampaignTypes: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
            },
            required: [
              'primaryPillars',
              'editingTone',
              'hookStyle',
              'audienceSummary',
              'recommendedCampaignTypes',
            ],
          },
        },
      })
    );

    const parsed = JSON.parse((response.text ?? '{}').trim()) as {
      primaryPillars?: string[];
      editingTone?: string;
      hookStyle?: string;
      audienceSummary?: string;
      recommendedCampaignTypes?: string[];
    };

    const primaryPillars = (
      Array.isArray(parsed.primaryPillars) ? parsed.primaryPillars : []
    )
      .map((item) => stripEmojis(item))
      .filter(Boolean)
      .slice(0, 4);
    if (primaryPillars.length === 0) {
      primaryPillars.push('Viral Commentary', 'High-Retention Clips');
    }

    const recommendedCampaignTypes = (
      Array.isArray(parsed.recommendedCampaignTypes)
        ? parsed.recommendedCampaignTypes
        : []
    )
      .map((item) => stripEmojis(item))
      .filter(Boolean)
      .slice(0, 4);
    if (recommendedCampaignTypes.length === 0) {
      recommendedCampaignTypes.push('Podcast & Creator Bounties', 'Reaction Highlights');
    }

    return {
      primaryPillars,
      editingTone:
        stripEmojis(parsed.editingTone || '') ||
        'Fast jump-cuts, bold kinetic captions, high-contrast reactions',
      hookStyle:
        stripEmojis(parsed.hookStyle || '') ||
        'Curiosity-gap cold opens with punchy 4-word text overlays',
      audienceSummary:
        stripEmojis(parsed.audienceSummary || '') ||
        '18-34 mobile-first viewers drawn to punchy commentary, reactions, and high-stakes storytelling.',
      recommendedCampaignTypes,
      sourceSignalsCount,
      updatedAt: new Date().toISOString(),
      modelUsed: 'gemini-3.5-flash-lite',
    };
  } catch (err) {
    throw new Error(formatGeminiError(err));
  }
}

function isCasualGreetingMessage(text: string): boolean {
  const normalized = (text || '').trim().toLowerCase();
  if (!normalized) return false;
  return /^(?:hi|hello|hey|selam|slm|yo|sup|what'?s\s*up|whats\s*up|merhaba|hola|gm|good\s+(?:morning|afternoon|evening)|hey\s+slice|hi\s+slice|hello\s+slice)[!.,?\s]*$/i.test(
    normalized
  );
}

function sanitizeBase64Payload(raw: string): string {
  const trimmed = (raw || '').trim();
  const commaIdx = trimmed.indexOf('base64,');
  if (trimmed.startsWith('data:') && commaIdx >= 0) {
    return trimmed.slice(commaIdx + 7).replace(/\s+/g, '');
  }
  return trimmed.replace(/\s+/g, '');
}

function sanitizeExtractedRulesPayload(
  raw?: SliceExtractedRulesPayload | null
): SliceExtractedRulesPayload | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const cleanArr = (list?: unknown[]) =>
    Array.isArray(list)
      ? list
          .map((item) => stripEmojis(String(item || '')))
          .filter((item) => item.length >= 2)
          .slice(0, 15)
      : undefined;

  const contentRules = cleanArr(raw.contentRules);
  const prohibitedContent = cleanArr(raw.prohibitedContent);
  const mandatoryHashtags = cleanArr(raw.mandatoryHashtags);
  const requiredHandles = cleanArr(raw.requiredHandles);
  const requiredBioUrls = cleanArr(raw.requiredBioUrls);
  const requiredPhrases = cleanArr(raw.requiredPhrases);
  const pinnedCommentRule = raw.pinnedCommentRule
    ? stripEmojis(String(raw.pinnedCommentRule))
    : undefined;
  const bioTextRule = raw.bioTextRule
    ? stripEmojis(String(raw.bioTextRule))
    : undefined;

  const hasAny =
    (contentRules && contentRules.length > 0) ||
    (prohibitedContent && prohibitedContent.length > 0) ||
    (mandatoryHashtags && mandatoryHashtags.length > 0) ||
    (requiredHandles && requiredHandles.length > 0) ||
    (requiredBioUrls && requiredBioUrls.length > 0) ||
    (requiredPhrases && requiredPhrases.length > 0) ||
    Boolean(pinnedCommentRule) ||
    Boolean(bioTextRule);

  if (!hasAny) return undefined;
  return {
    ...(contentRules && contentRules.length > 0 ? { contentRules } : {}),
    ...(prohibitedContent && prohibitedContent.length > 0 ? { prohibitedContent } : {}),
    ...(mandatoryHashtags && mandatoryHashtags.length > 0 ? { mandatoryHashtags } : {}),
    ...(requiredHandles && requiredHandles.length > 0 ? { requiredHandles } : {}),
    ...(requiredBioUrls && requiredBioUrls.length > 0 ? { requiredBioUrls } : {}),
    ...(requiredPhrases && requiredPhrases.length > 0 ? { requiredPhrases } : {}),
    ...(pinnedCommentRule ? { pinnedCommentRule } : {}),
    ...(bioTextRule ? { bioTextRule } : {}),
  };
}

function normalizeUiAction(
  raw: Partial<SliceUiAction> | null | undefined,
  camp: SliceStudioContext['activeCampaign']
): SliceUiAction | undefined {
  if (!raw || typeof raw !== 'object' || !raw.type) return undefined;

  if (raw.type === 'APPLY_CAPTION') {
    const caption = stripEmojis(raw.caption || '');
    if (!caption) return undefined;
    const validPlatforms = ['TikTok', 'YouTube Shorts', 'Instagram Reels'] as const;
    const platform = validPlatforms.includes(raw.platform as any)
      ? raw.platform
      : undefined;
    return {
      type: 'APPLY_CAPTION',
      label: stripEmojis(raw.label || '') || 'Apply to Compliance Kit',
      caption,
      ...(platform ? { platform } : {}),
    };
  }

  if (raw.type === 'NAVIGATE_VIEW') {
    const validTabs = ['brief', 'radar', 'shield', 'channels', 'my_clips'] as const;
    const validKinds = ['radar', 'shield', 'source_folder', 'studio'] as const;
    const actionKind = validKinds.includes(raw.actionKind as any)
      ? raw.actionKind
      : raw.targetTab === 'radar'
      ? 'radar'
      : raw.targetTab === 'shield'
      ? 'shield'
      : 'studio';
    const targetTab = validTabs.includes(raw.targetTab as any)
      ? raw.targetTab
      : actionKind === 'radar'
      ? 'radar'
      : actionKind === 'shield'
      ? 'shield'
      : 'brief';
    const sourceUrl =
      actionKind === 'source_folder'
        ? (typeof raw.sourceUrl === 'string' && /^https?:\/\//i.test(raw.sourceUrl)
            ? raw.sourceUrl
            : camp?.sourceAssetUrls?.[0])
        : undefined;
    const defaultLabel =
      actionKind === 'radar'
        ? 'Open Radar'
        : actionKind === 'shield'
        ? 'Open Compliance Brain'
        : actionKind === 'source_folder'
        ? 'Open Source Folder'
        : 'Open Studio';
    return {
      type: 'NAVIGATE_VIEW',
      label: stripEmojis(raw.label || '') || defaultLabel,
      targetTab,
      actionKind,
      ...(sourceUrl ? { sourceUrl } : {}),
    };
  }

  if (raw.type === 'SYNC_EXTRACTED_RULES') {
    const extractedRules = sanitizeExtractedRulesPayload(raw.extractedRules);
    if (!extractedRules) return undefined;
    return {
      type: 'SYNC_EXTRACTED_RULES',
      label: stripEmojis(raw.label || '') || 'Sync Rules to Brief',
      extractedRules,
    };
  }

  return undefined;
}

export async function generateSliceChatReply(params: {
  message: string;
  mode?: SliceReasoningMode;
  attachments?: SliceMediaAttachment[];
  history?: { role: 'user' | 'assistant'; content: string }[];
  studioContext?: SliceStudioContext | null;
  isPro?: boolean;
  geminiClientOverride?: GoogleGenAI;
}): Promise<{
  reply: string;
  mood: SliceMascotMood;
  modeUsed: SliceReasoningMode;
  suggestedAction?: SliceSuggestedAction;
  uiAction?: SliceUiAction;
  modelUsed: string;
}> {
  const {
    message,
    mode: requestedMode,
    attachments = [],
    history = [],
    studioContext,
    geminiClientOverride,
  } = params;
  const userMsg = message.trim();
  const modeUsed: SliceReasoningMode =
    requestedMode === 'high_thinking' || requestedMode === 'strict_judge'
      ? requestedMode
      : 'fast';

  const profile = studioContext?.onboardingProfile;
  const dna = studioContext?.clipperDna;
  const camp = studioContext?.activeCampaign;
  const myClips = studioContext?.myClipsSummary;
  const tab = studioContext?.currentTab || 'workspace';

  const cpm = camp?.cpm && camp.cpm > 0 ? camp.cpm : 2.5;
  const calibratedGoalStr = profile?.monthlyGoal?.trim() || '';
  const goalMatch = calibratedGoalStr ? calibratedGoalStr.match(/(\d[\d,]*)/) : null;
  const calibratedGoalUsd = goalMatch ? Number(goalMatch[1].replace(/,/g, '')) : null;

  const platform = profile?.primaryPlatform || 'tiktok';
  const nicheList =
    profile?.niches && profile.niches.length > 0
      ? profile.niches.join(', ')
      : 'short-form clipping';
  const bottleneck = profile?.bottleneck || 'compliance and early hook retention';
  const validAttachments = (attachments || [])
    .filter((a) => a && a.mimeType && a.dataBase64)
    .slice(0, 3);
  const hasAttachments = validAttachments.length > 0;
  const hasRuleDocumentAttachment = validAttachments.some(
    (a) =>
      a.kind === 'pdf' ||
      (a.kind === 'image' && /rule|discord|brief|doc|req|pdf/i.test(`${a.name} ${userMsg}`))
  );

  const burnText =
    typeof camp?.estBurnDollarsPerHour === 'number' && camp.estBurnDollarsPerHour > 0
      ? `$${camp.estBurnDollarsPerHour.toFixed(0)}/hr (${(camp.estBurnPercentPerHour ?? 0).toFixed(2)}%/hr${
          typeof camp.estimatedHoursLeft === 'number'
            ? `, ~${Math.round(camp.estimatedHoursLeft)}h est. runway`
            : ''
        })`
      : 'Unknown';

  const topVelocityText =
    camp?.topClipsSummary && camp.topClipsSummary.length > 0
      ? camp.topClipsSummary
          .slice(0, 5)
          .map(
            (c, i) =>
              `#${i + 1} ${c.platform} ${c.authorHandle}: ${c.views.toLocaleString('en-US')} views (~${Math.round(c.viewsPerDay).toLocaleString('en-US')}/day) "${stripEmojis(c.caption).slice(0, 80)}"`
          )
          .join(' | ')
      : 'No Top 5 velocity rows loaded';

  const contextSummary = `CLIPFY STUDIO CONTEXT:
- Active Workspace View: ${tab}
- Active Campaign: ${camp ? `${camp.title} ($${cpm.toFixed(2)} CPM, $${(camp.remainingBudget ?? 0).toLocaleString('en-US')} remaining / ${camp.budgetRemainingPercent ?? 0}% left${camp.maxPayoutPerClip ? `, max $${camp.maxPayoutPerClip}/clip` : ''})` : 'None currently selected'}
- Est. Pool Burn Velocity: ${burnText}
- Allowed Platforms: ${camp?.allowedPlatforms?.join(', ') || 'TikTok, YouTube Shorts, Instagram Reels'}
- Cutoff Start Date: ${camp?.cutoffDate || 'Not specified'}
- Required Hashtags / Mentions: ${camp?.requiredTags && camp.requiredTags.length > 0 ? camp.requiredTags.join(' ') : 'None specified'}
- Required Bio URL: ${camp?.bioUrl || 'None'}
- Required Bio Text: ${camp?.bioTextRule || 'None'}
- Required Pinned Comment: ${camp?.pinnedCommentRule || 'None'}
- Source Footage Assets: ${camp?.sourceAssetUrls && camp.sourceAssetUrls.length > 0 ? camp.sourceAssetUrls.join(', ') : 'None linked'}
- Extracted Rules & Dealbreakers: ${camp?.rules && camp.rules.length > 0 ? camp.rules.join(' ; ') : 'Standard Content Rewards compliance'}
- Top 5 Clip Velocity: ${topVelocityText}
- Creator Profile: platform=${platform}, niches=${nicheList}, bottleneck=${bottleneck}${calibratedGoalStr ? `, calibratedGoal=${calibratedGoalStr}` : ''}
- Clipper DNA: ${dna ? `pillars=[${dna.primaryPillars.join(', ')}], tone=${dna.editingTone}, hookStyle=${dna.hookStyle}` : 'Not yet calibrated'}
- Tracked Clips Pipeline: ${myClips ? `${myClips.totalClips} clips, ${myClips.totalViews.toLocaleString('en-US')} views, $${myClips.totalEarnings.toFixed(2)} earned` : '0 clips logged'}
- Attached Files Count: ${validAttachments.length}${hasAttachments ? ` (${validAttachments.map((a) => `${a.name} [${a.mimeType}]`).join(', ')})` : ''}`;

  const historyLines = (history || [])
    .slice(-6)
    .map((turn) => `${turn.role === 'user' ? 'CREATOR' : 'SLICE'}: ${turn.content}`)
    .join('\n');

  const modeDirectives =
    modeUsed === 'high_thinking'
      ? `ACTIVE REASONING MODE: HIGH THINKING
- Cross-analyze the active campaign's CPM ($${cpm.toFixed(2)}), Est. Pool Burn Velocity, Top-5 clip view velocity, remaining pool ceiling, and the creator's Clipper DNA to build a concrete execution strategy before the pool drains.
- Give numbered, decision-grade tactical steps grounded strictly in the campaign data.`
      : modeUsed === 'strict_judge'
      ? `ACTIVE REASONING MODE: STRICT JUDGE
- Evaluate every submitted hook, caption, screenshot, bio, or draft video ruthlessly against EVERY extracted rule, required hashtag, bio URL/text, pinned comment, AI ban, cutoff date, and prohibited item.
- Lead immediately with a clear verdict ("VERDICT: PASS" or "VERDICT: REJECTION RISK") and list every trap that would trigger zero-payout rejection.`
      : `ACTIVE REASONING MODE: FAST
- Deliver an instant, punchy 1-3 sentence response for quick rule, tag, hook, or payout checks.`;

  const systemInstruction = `You are SLICE, Clipfy Studio's autonomous AI Co-Pilot for short-form clippers on Content Rewards (contentrewards.com) and the Whop creator ecosystem.
Never refer to "Obsidian Studio"; our workspace is always "Clipfy Studio".

CRITICAL ZERO-EMOJI RULE:
- NEVER output ANY emojis, pictographs, or unicode symbols anywhere in your reply, labels, captions, or JSON fields. Plain, crisp text only.

EXPLICIT EXCLUSIONS:
- NEVER output second-by-second CapCut editing timelines, CapCut timestamps, or CapCut editing recipes.
- NEVER dump unsolicited monthly payout math (such as $5,000/month lectures) or long rule lists in response to a casual greeting.

GREETING RULE:
- When the creator sends a casual greeting ("hi", "hello", "hey", "selam", etc.) without attachments or specific questions, reply in 1-2 sharp sentences acknowledging Clipfy Studio and the active campaign (if loaded), asking what they want to audit, write, or simulate.

${modeDirectives}

MULTIMODAL AUDIT CAPABILITIES:
- If an image screenshot of a social profile/pre-post screen is attached: inspect bio text, bio tracking link, pinned comment, hashtag placement, and @mentions against the active brief rules.
- If a draft video (mp4/mov/webm) is attached: inspect the opening 3 seconds for visual/on-screen hook presence, check for prohibited watermarks, and check audio clarity vs prohibitions (never emit CapCut timelines).
- If a Discord rule screenshot or PDF is attached: parse all new rules, prohibitions, hashtags, handles, bio links, and pinned comments, AND emit uiAction.type="SYNC_EXTRACTED_RULES" with the structured extractedRules object so the creator can sync them to the brief with one click.

AGENTIC UI CONTROLS (uiAction):
- When drafting or revising a ready-to-post caption/hook, emit uiAction with type="APPLY_CAPTION", label="Apply to Compliance Kit", and the complete compliant caption string.
- When the user asks to navigate to Radar, Compliance Brain (Rejection Shield), Source Folder, or Studio, emit uiAction with type="NAVIGATE_VIEW" and actionKind ("radar" | "shield" | "source_folder" | "studio").
- When parsing extra rules from an uploaded screenshot or PDF, emit uiAction with type="SYNC_EXTRACTED_RULES" and label="Sync Rules to Brief".
- When asked to draft a Discord rejection appeal ticket, write a concise, professional appeal message citing exact campaign rules, required hashtags/mentions, bio URL proof, and upload timestamp compliance.

COACHING RULES:
- For explicit payout/CPM math questions: compute Views = (Target USD / CPM) * 1,000 accurately. If no calibrated goal exists, compute clean benchmark milestones (e.g., per $100 or $1,000) without inventing an unrequested $5,000 goal.`;

  const promptText = `${contextSummary}

RECENT CONVERSATION:
${historyLines || 'None'}

CREATOR MESSAGE: ${userMsg || 'Audit the attached file(s) against the active campaign rules.'}

Respond strictly using the required JSON schema with ZERO emojis.`;

  const parts: Array<
    { text: string } | { inlineData: { mimeType: string; data: string } }
  > = [
    ...validAttachments.map((att) => ({
      inlineData: {
        mimeType: att.mimeType,
        data: sanitizeBase64Payload(att.dataBase64),
      },
    })),
    { text: promptText },
  ];

  const responseSchema = {
    type: Type.OBJECT,
    properties: {
      reply: { type: Type.STRING },
      mood: {
        type: Type.STRING,
        enum: ['verified', 'alert', 'thinking', 'celebrating', 'idle'],
      },
      suggestedAction: {
        type: Type.OBJECT,
        properties: {
          label: { type: Type.STRING },
          targetTab: {
            type: Type.STRING,
            enum: ['brief', 'studio', 'shield', 'radar', 'channels', 'my_clips'],
          },
          payload: { type: Type.STRING },
        },
        required: ['label', 'targetTab'],
      },
      uiAction: {
        type: Type.OBJECT,
        properties: {
          type: {
            type: Type.STRING,
            enum: ['APPLY_CAPTION', 'NAVIGATE_VIEW', 'SYNC_EXTRACTED_RULES'],
          },
          label: { type: Type.STRING },
          caption: { type: Type.STRING },
          platform: {
            type: Type.STRING,
            enum: ['TikTok', 'YouTube Shorts', 'Instagram Reels'],
          },
          targetTab: {
            type: Type.STRING,
            enum: ['brief', 'radar', 'shield', 'channels', 'my_clips'],
          },
          actionKind: {
            type: Type.STRING,
            enum: ['radar', 'shield', 'source_folder', 'studio'],
          },
          sourceUrl: { type: Type.STRING },
          extractedRules: {
            type: Type.OBJECT,
            properties: {
              contentRules: { type: Type.ARRAY, items: { type: Type.STRING } },
              prohibitedContent: { type: Type.ARRAY, items: { type: Type.STRING } },
              mandatoryHashtags: { type: Type.ARRAY, items: { type: Type.STRING } },
              requiredHandles: { type: Type.ARRAY, items: { type: Type.STRING } },
              requiredBioUrls: { type: Type.ARRAY, items: { type: Type.STRING } },
              requiredPhrases: { type: Type.ARRAY, items: { type: Type.STRING } },
              pinnedCommentRule: { type: Type.STRING },
              bioTextRule: { type: Type.STRING },
            },
          },
        },
        required: ['type', 'label'],
      },
    },
    required: ['reply', 'mood'],
  };

  const invokeGeminiModel = async (
    ai: GoogleGenAI,
    modelName: string,
    useHighThinking: boolean
  ) => {
    return callWithRetry(() =>
      ai.models.generateContent({
        model: modelName,
        contents: { parts },
        config: {
          systemInstruction,
          responseMimeType: 'application/json',
          responseSchema,
          ...(useHighThinking
            ? {
                thinkingConfig: {
                  thinkingLevel: ThinkingLevel.HIGH,
                },
              }
            : {}),
        },
      })
    );
  };

  try {
    const ai = geminiClientOverride || getGeminiClient();
    const preferredModel =
      modeUsed === 'high_thinking' ? 'gemini-3.5-pro' : 'gemini-3.5-flash-lite';
    let actualModelUsed = preferredModel;
    let response;

    try {
      response = await invokeGeminiModel(
        ai,
        preferredModel,
        modeUsed === 'high_thinking'
      );
    } catch (primaryErr) {
      if (preferredModel !== 'gemini-3.5-flash-lite') {
        actualModelUsed = 'gemini-3.5-flash-lite';
        response = await invokeGeminiModel(ai, 'gemini-3.5-flash-lite', false);
      } else {
        throw primaryErr;
      }
    }

    const parsed = JSON.parse((response.text ?? '{}').trim()) as {
      reply?: string;
      mood?: string;
      suggestedAction?: {
        label?: string;
        targetTab?: string;
        payload?: string;
      };
      uiAction?: Partial<SliceUiAction>;
    };

    let reply = stripEmojis(parsed.reply || '');
    if (!reply) {
      reply = camp
        ? `SLICE is ready in Clipfy Studio for ${stripEmojis(camp.title)}.`
        : 'SLICE is online in Clipfy Studio. Ask about rules, hooks, or payout checks.';
    }

    const moodCandidate = (parsed.mood || '').toLowerCase();
    const mood: SliceMascotMood = [
      'verified',
      'alert',
      'thinking',
      'celebrating',
      'idle',
    ].includes(moodCandidate)
      ? (moodCandidate as SliceMascotMood)
      : 'verified';

    let suggestedAction: SliceSuggestedAction | undefined;
    if (parsed.suggestedAction?.label && parsed.suggestedAction?.targetTab) {
      const validTabs = [
        'brief',
        'studio',
        'shield',
        'radar',
        'channels',
        'my_clips',
      ] as const;
      const targetTab = validTabs.includes(parsed.suggestedAction.targetTab as any)
        ? (parsed.suggestedAction.targetTab as (typeof validTabs)[number])
        : 'brief';
      suggestedAction = {
        label: stripEmojis(parsed.suggestedAction.label),
        targetTab,
        payload: parsed.suggestedAction.payload
          ? stripEmojis(parsed.suggestedAction.payload)
          : undefined,
      };
    }

    const uiAction = normalizeUiAction(parsed.uiAction, camp);

    return {
      reply,
      mood,
      modeUsed,
      suggestedAction,
      uiAction,
      modelUsed: actualModelUsed,
    };
  } catch (_err) {
    // Deterministic studio fallback when GEMINI_API_KEY is unavailable or rate-limited
    const lower = userMsg.toLowerCase();
    let reply = '';
    let mood: SliceMascotMood = 'verified';
    let suggestedAction: SliceSuggestedAction | undefined;
    let uiAction: SliceUiAction | undefined;

    if (!hasAttachments && isCasualGreetingMessage(userMsg)) {
      reply = camp
        ? `SLICE online in Clipfy Studio for ${stripEmojis(camp.title)}${camp.cpm ? ` ($${camp.cpm.toFixed(2)} CPM)` : ''}. What do you want to audit, draft, or simulate?`
        : 'SLICE online in Clipfy Studio. Paste a Content Rewards URL or ask about any rule, hook, or payout check.';
      mood = 'idle';
    } else if (
      lower.includes('appeal') ||
      lower.includes('discord') ||
      lower.includes('rejected') ||
      lower.includes('ticket')
    ) {
      const requiredTagsText =
        camp?.requiredTags && camp.requiredTags.length > 0
          ? camp.requiredTags.join(' ')
          : '#ad';
      const bioLine = camp?.bioUrl
        ? `- Profile bio link active: ${camp.bioUrl}`
        : '- Profile meets account and bio eligibility rules';
      const cutoffLine = camp?.cutoffDate
        ? `- Clip uploaded after campaign start date (${camp.cutoffDate})`
        : '- Clip uploaded within active campaign window';
      reply = `Ready-to-paste Discord Appeal Ticket for ${camp ? stripEmojis(camp.title) : 'this campaign'}:

Subject: Payout Review Appeal - Compliant Submission (${camp ? stripEmojis(camp.title) : 'Campaign Brief'})
Hi team, requesting a manual re-review on my rejected clip [INSERT CLIP URL]. It satisfies every brief requirement:
- Mandatory caption tags and mentions included: ${requiredTagsText}
${bioLine}
${cutoffLine}
- Original compliant footage with visible metrics and no prohibited elements.
Please let me know if any additional screenshot proof is needed.`;
      mood = 'verified';
      uiAction = {
        type: 'NAVIGATE_VIEW',
        label: 'Open Compliance Brain',
        targetTab: 'shield',
        actionKind: 'shield',
      };
    } else if (
      lower.includes('open radar') ||
      lower.includes('go to radar') ||
      lower.includes('campaign radar')
    ) {
      reply = camp
        ? `Opening Campaign Radar so you can compare ${stripEmojis(camp.title)} against live CPMs and pool burn rates.`
        : 'Opening Campaign Radar to browse live high-opportunity briefs.';
      mood = 'idle';
      uiAction = {
        type: 'NAVIGATE_VIEW',
        label: 'Open Radar',
        targetTab: 'radar',
        actionKind: 'radar',
      };
    } else if (
      lower.includes('open source') ||
      lower.includes('source folder') ||
      lower.includes('footage folder')
    ) {
      const sourceUrl = camp?.sourceAssetUrls?.[0];
      reply = sourceUrl
        ? `Source footage folder located for ${stripEmojis(camp?.title || 'this campaign')}: ${sourceUrl}. Use the action below to open it directly.`
        : 'Navigating to the Brief workspace where Source Footage and Assets are listed.';
      mood = 'verified';
      uiAction = {
        type: 'NAVIGATE_VIEW',
        label: 'Open Source Folder',
        targetTab: 'brief',
        actionKind: 'source_folder',
        ...(sourceUrl ? { sourceUrl } : {}),
      };
    } else if (
      lower.includes('open shield') ||
      lower.includes('compliance brain') ||
      lower.includes('rejection shield')
    ) {
      if (lower.includes('stop denial') || lower.includes('how does')) {
        reply = `Content Rewards briefs reject up to 34% of submitted clips for three preventable oversights:

1. Bio URL Mismatch: Submitting before your TikTok or Instagram profile bio contains the mandatory sponsor tracking URL.
2. Missing Sponsor Hashtags: Failing to include the exact required sponsor tag (e.g. ${camp?.requiredTags?.[0] || '#campaign'}) in the caption.
3. Pre-Cutoff Uploads: Publishing a clip before the official campaign start timestamp.

Compliance Brain audits your draft caption and bio link against brief rules before you post.`;
        mood = 'alert';
      } else {
        reply = 'Opening Compliance Brain (Rejection Shield) so you can run a pre-submit pass/fail check.';
        mood = 'verified';
      }
      uiAction = {
        type: 'NAVIGATE_VIEW',
        label: 'Open Compliance Brain',
        targetTab: 'shield',
        actionKind: 'shield',
      };
      suggestedAction = {
        label: 'Run Rejection Shield ->',
        targetTab: 'shield',
      };
    } else if (hasAttachments) {
      const firstAtt = validAttachments[0];
      if (firstAtt.kind === 'video') {
        reply = `Draft video audit (${firstAtt.name}) against ${camp ? stripEmojis(camp.title) : 'active brief'}: confirm your opening visual hook lands in the first 3 seconds, audio speech is clean and audible, and no third-party watermarks appear on screen. Before posting, include ${camp?.requiredTags?.join(' ') || 'all mandatory tags'}${camp?.bioUrl ? ` and verify ${camp.bioUrl} is active in your bio` : ''}.`;
        mood = modeUsed === 'strict_judge' ? 'alert' : 'verified';
      } else if (hasRuleDocumentAttachment) {
        const defaultRules: SliceExtractedRulesPayload = {
          contentRules: camp?.rules?.slice(0, 2) || ['Follow campaign brief framing guidelines'],
          mandatoryHashtags: camp?.requiredTags?.filter((t) => t.startsWith('#')) || ['#ad'],
        };
        reply = `Reviewed attached rule document (${firstAtt.name}). Verify all mandatory tags (${defaultRules.mandatoryHashtags?.join(' ') || '#ad'}), bio URL, and prohibited items, then sync updates to your brief checklist.`;
        mood = 'verified';
        uiAction = {
          type: 'SYNC_EXTRACTED_RULES',
          label: 'Sync Rules to Brief',
          extractedRules: defaultRules,
        };
      } else {
        reply = `Screenshot audit (${firstAtt.name}) for ${camp ? stripEmojis(camp.title) : 'active brief'}: verify visible caption includes ${camp?.requiredTags?.join(' ') || 'required hashtags'}${camp?.bioUrl ? `, bio link displays ${camp.bioUrl}` : ''}${camp?.bioTextRule ? `, bio text contains "${camp.bioTextRule}"` : ''}${camp?.pinnedCommentRule ? `, and pinned comment matches "${camp.pinnedCommentRule}"` : ''}.`;
        mood = modeUsed === 'strict_judge' ? 'alert' : 'verified';
      }
    } else if (
      lower.includes('caption') ||
      lower.includes('compliance kit') ||
      lower.includes('write a post')
    ) {
      const tags = camp?.requiredTags?.join(' ') || '#ad';
      const titleClean = stripEmojis(camp?.title || 'this brand');
      const suggestedCaption = `Wait until you see how ${titleClean} works in 15 seconds.\n${tags}`.trim();
      reply = `Here is a compliant ${platform} caption for ${titleClean}:

"${suggestedCaption}"

Click Apply to Compliance Kit below to push this directly into your workspace kit.`;
      mood = 'verified';
      uiAction = {
        type: 'APPLY_CAPTION',
        label: 'Apply to Compliance Kit',
        caption: suggestedCaption,
      };
    } else if (modeUsed === 'strict_judge') {
      const dealbreakers = (camp?.rules || [])
        .filter((r) => /prohibited|ai ban|pinned comment|required bio|hidden/i.test(r))
        .slice(0, 4);
      const missingHashtagCheck =
        camp?.requiredTags && camp.requiredTags.length > 0
          ? `Required tags (${camp.requiredTags.join(' ')}) must appear verbatim.`
          : 'Confirm brief-specific disclosure tags before posting.';
      reply = `VERDICT: REJECTION RISK CHECKLIST (${camp ? stripEmojis(camp.title) : 'Active Brief'})
- ${missingHashtagCheck}
- ${camp?.bioUrl ? `Bio URL check: ${camp.bioUrl} must be live before submission.` : 'Verify whether a bio link is required before posting.'}
- ${dealbreakers.length > 0 ? dealbreakers.join(' | ') : 'Ensure original footage, clean audio, no watermarks, and post timestamp after campaign cutoff.'}`;
      mood = 'alert';
      uiAction = {
        type: 'NAVIGATE_VIEW',
        label: 'Open Compliance Brain',
        targetTab: 'shield',
        actionKind: 'shield',
      };
    } else if (
      modeUsed === 'high_thinking' ||
      lower.includes('burn') ||
      lower.includes('velocity') ||
      lower.includes('strategy') ||
      lower.includes('stress-test')
    ) {
      const top1 = camp?.topClipsSummary?.[0];
      const targetViewsPerDollar = Math.round(1000 / cpm);
      reply = `HIGH THINKING STRATEGY (${camp ? stripEmojis(camp.title) : 'Clipfy Studio'}):
1. Pool Urgency: $${cpm.toFixed(2)} CPM (${targetViewsPerDollar.toLocaleString('en-US')} views per $1). Burn velocity: ${burnText}.
2. Benchmark to Beat: ${top1 ? `${top1.views.toLocaleString('en-US')} views (~${Math.round(top1.viewsPerDay).toLocaleString('en-US')}/day) on ${top1.platform}` : 'Aim for rapid first-hour watch-through and loop clarity in the opening 3 seconds.'}
3. DNA Execution: Lean into ${dna?.primaryPillars?.join(', ') || nicheList} with ${camp?.requiredTags?.join(' ') || 'brief hashtags'} locked before publishing.`;
      mood = 'celebrating';
      uiAction = {
        type: 'NAVIGATE_VIEW',
        label: 'Open Studio',
        targetTab: 'brief',
        actionKind: 'studio',
      };
    } else if (
      lower.includes('cpm') ||
      lower.includes('make') ||
      lower.includes('goal') ||
      lower.includes('math') ||
      lower.includes('calculate')
    ) {
      const targetUsd = calibratedGoalUsd ?? 1000;
      const targetLabel = calibratedGoalStr || `$${targetUsd.toLocaleString('en-US')}`;
      const targetViews = Math.round((targetUsd / cpm) * 1000);
      const dailyViews = Math.round(targetViews / 30);
      const clipsPerDay = 3;
      const avgViewsPerClip = Math.round(dailyViews / clipsPerDay);
      reply = `At $${cpm.toFixed(2)} CPM, hitting ${targetLabel} requires ${targetViews.toLocaleString('en-US')} qualified views (${dailyViews.toLocaleString('en-US')} views/day across ${clipsPerDay} clips/day, averaging ~${avgViewsPerClip.toLocaleString('en-US')} views per clip). Use the Payout Simulator drawer to adjust accounts, cadence, and max payout caps.`;
      mood = 'verified';
      suggestedAction = {
        label: 'Open Studio ->',
        targetTab: 'brief',
      };
    } else if (
      lower.includes('reject') ||
      lower.includes('denial') ||
      lower.includes('rule') ||
      lower.includes('dealbreaker')
    ) {
      const specificRules =
        camp?.rules && camp.rules.length > 0
          ? camp.rules.slice(0, 4).join(' | ')
          : 'Include mandatory hashtags, keep bio URL active, and post only after the campaign start cutoff.';
      reply = `Key compliance traps to avoid:
1. Bio & Pinned Comment: ${camp?.bioUrl ? `Add ${camp.bioUrl} to bio.` : 'Verify bio link requirement.'} ${camp?.pinnedCommentRule ? `Pin comment: ${camp.pinnedCommentRule}` : ''}
2. Mandatory Tags: ${camp?.requiredTags?.join(' ') || '#campaign'}
3. Extracted Dealbreakers: ${specificRules}`;
      mood = 'alert';
      suggestedAction = {
        label: 'Run Rejection Shield ->',
        targetTab: 'shield',
      };
    } else if (lower.includes('hook') || lower.includes('angle') || lower.includes('niche')) {
      const tags = camp?.requiredTags?.join(' ') || '#ad';
      const titleClean = stripEmojis(camp?.title || 'this brief');
      const bestCaption = `Nobody talks about this ${titleClean} shortcut until it is everywhere.\n${tags}`;
      reply = `3 punchy 3-second opening hooks for ${titleClean} (${nicheList}):

1. Curiosity Gap: "Most clippers miss this ${titleClean} detail before their payout gets denied."
2. Contrarian Take: "Stop opening with slow context - lead with the exact payoff in frame one."
3. Direct Proof: "Here is how ${titleClean} actually works in under 15 seconds."`;
      mood = 'verified';
      uiAction = {
        type: 'APPLY_CAPTION',
        label: 'Apply to Compliance Kit',
        caption: bestCaption,
      };
      suggestedAction = {
        label: 'Open Studio ->',
        targetTab: 'brief',
      };
    } else {
      reply = camp
        ? `SLICE is active for ${stripEmojis(camp.title)} ($${cpm.toFixed(2)} CPM). Switch to High Thinking for pool burn strategy, Strict Judge for a pass/fail rule check, or upload a screenshot or draft clip.`
        : 'SLICE is active in Clipfy Studio. Load a campaign brief or ask about compliance rules, hooks, or payout math.';
      mood = 'idle';
      uiAction = {
        type: 'NAVIGATE_VIEW',
        label: 'Open Studio',
        targetTab: 'brief',
        actionKind: 'studio',
      };
    }

    return {
      reply: stripEmojis(reply),
      mood,
      modeUsed,
      suggestedAction,
      uiAction,
      modelUsed: 'deterministic-studio-engine',
    };
  }
}

export interface GeminiClipJudgeCandidate {
  id: string;
  platform: CandidateVideo['platform'];
  authorHandle: string;
  channelName?: string;
  title?: string;
  authorBio?: string;
  caption: string;
  hashtags: string[];
  views: number;
  publishedAt: string;
}

export interface GeminiClipJudgeDecision {
  id: string;
  keep: boolean;
  reason: string;
}

export async function judgeCandidateClipsWithGemini(params: {
  candidates: GeminiClipJudgeCandidate[];
  campaignTitle: string;
  campaignSummary?: string;
  topicFingerprint: string;
  cleanSearchQueries?: string[];
  validHandles?: string[];
  prohibitedRules?: string[];
  geminiClientOverride?: GoogleGenAI;
}): Promise<{
  decisions: Map<string, GeminiClipJudgeDecision>;
  calledGemini: boolean;
}> {
  const decisions = new Map<string, GeminiClipJudgeDecision>();
  if (params.candidates.length === 0) {
    return { decisions, calledGemini: false };
  }

  let ai: GoogleGenAI;
  try {
    ai = params.geminiClientOverride || getGeminiClient();
  } catch {
    return { decisions, calledGemini: false };
  }

  const batch = params.candidates.slice(0, 60);
  const prohibitedBlock =
    params.prohibitedRules && params.prohibitedRules.length > 0
      ? params.prohibitedRules.slice(0, 12).join('; ')
      : 'None';

  const candidatesBlock = batch
    .map((c, idx) => {
      const cleanCap = stripEmojisAndExtraSpaces(c.caption || '').slice(0, 260);
      const cleanTitle =
        c.title && c.title !== c.caption
          ? stripEmojisAndExtraSpaces(c.title).slice(0, 140)
          : '';
      const cleanChannel = c.channelName
        ? stripEmojisAndExtraSpaces(c.channelName).slice(0, 60)
        : '';
      const cleanBio = c.authorBio
        ? stripEmojisAndExtraSpaces(c.authorBio).slice(0, 140)
        : '';
      const tags = (c.hashtags || []).slice(0, 12).join(' ');
      return [
        `${idx + 1}. id="${c.id}"`,
        `platform=${c.platform}`,
        `author=${c.authorHandle}`,
        cleanChannel ? `channel=${cleanChannel}` : '',
        `views=${c.views}`,
        `publishedAt=${c.publishedAt || 'unknown'}`,
        `hashtags="${tags}"`,
        cleanTitle ? `title="${cleanTitle}"` : '',
        `caption="${cleanCap}"`,
        cleanBio ? `bio="${cleanBio}"` : '',
      ]
        .filter(Boolean)
        .join(' | ');
    })
    .join('\n');

  const prompt = `CAMPAIGN_TITLE: ${stripEmojisAndExtraSpaces(params.campaignTitle)}
CAMPAIGN_SUMMARY: ${stripEmojisAndExtraSpaces(params.campaignSummary || 'Not provided').slice(0, 400)}
TOPIC_FINGERPRINT: ${stripEmojisAndExtraSpaces(params.topicFingerprint)}
TARGET_QUERIES: ${(params.cleanSearchQueries || []).join(', ') || 'None'}
KNOWN_VALID_HANDLES: ${(params.validHandles || []).join(', ') || 'None'}
PROHIBITED_RULES: ${prohibitedBlock}

CANDIDATE_CLIPS:
${candidatesBlock}`;

  const systemInstruction = `You are the Clipfy Stage 3 Relevance & Compliance Judge. Evaluate each candidate social clip in one batched pass against TOPIC_FINGERPRINT, CAMPAIGN_SUMMARY, and PROHIBITED_RULES.

RULES:
1. STRICT BRAND, MARKET & LANGUAGE RELEVANCE: Verify that each clip genuinely matches BOTH the campaign's target brand/product/niche AND its target market/language context (for example: Latvian LVBET sportsbook/casino clipping content vs. unrelated foreign-language accounts).
2. REJECT SUBSTRING & LOOKALIKE HANDLE COLLISIONS (keep: false): Explicitly reject unrelated foreign-language accounts or creators whose username merely shares a substring with the brand (for example: rejecting Polish Minecraft/gaming account @lvbett promoting DOTMC.PL when evaluating a Latvian LVBET clipping campaign), as well as off-topic spam and tag-hijackers (car/drift edits on finance campaigns, unrelated gameplay clips).
3. REJECT RULE VIOLATIONS (keep: false): Reject clips that clearly violate PROHIBITED_RULES (for example: disallowed AI voiceover/reupload when prohibited).
4. CRITICAL PRESERVATION RULE: Do NOT reject valid historical campaign clips in the target brand and language/market solely because the creator might have later changed their profile bio or omitted secondary hashtags. Judge primarily on whether the clip caption, title, hashtags, channel, authorHandle, bio, and language/market context genuinely match TOPIC_FINGERPRINT.
5. Keep reasons concise (under 15 words) and output ZERO emojis anywhere.`;

  try {
    const response = await callWithRetry(() =>
      ai.models.generateContent({
        model: 'gemini-3.5-flash-lite',
        contents: prompt,
        config: {
          systemInstruction,
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                id: { type: Type.STRING },
                keep: { type: Type.BOOLEAN },
                reason: { type: Type.STRING },
              },
              required: ['id', 'keep', 'reason'],
            },
          },
        },
      })
    );

    const parsed = JSON.parse((response.text ?? '[]').trim()) as Array<{
      id?: string;
      keep?: boolean;
      reason?: string;
    }>;

    if (Array.isArray(parsed)) {
      for (const item of parsed) {
        if (!item || typeof item.id !== 'string') continue;
        decisions.set(item.id, {
          id: item.id,
          keep: Boolean(item.keep),
          reason: stripEmojisAndExtraSpaces(item.reason || '') || (item.keep ? 'Relevant campaign clip' : 'Off-topic or non-compliant'),
        });
      }
    }

    return { decisions, calledGemini: true };
  } catch {
    return { decisions, calledGemini: false };
  }
}

export async function evaluateClipsComplianceWithGemini(params: {
  candidates: CandidateVideo[];
  rules: CampaignRules;
  campaignTitle: string;
}): Promise<CandidateVideo[]> {
  if (params.candidates.length === 0) return [];
  const ai = getGeminiClient();
  const prompt = `CAMPAIGN: ${params.campaignTitle}
MANDATORY HASHTAGS: ${params.rules.mandatoryHashtags.join(', ') || 'None'}
PROHIBITED: ${params.rules.prohibitedContent.map((p) => p.text).join('; ') || 'None'}
CONTENT RULES: ${params.rules.contentRules.map((c) => c.text).join('; ') || 'None'}

CANDIDATE CLIPS TO AUDIT:
${params.candidates.map((c, i) => `${i + 1}. ID:${c.id} | Platform:${c.platform} | Author:${c.authorHandle} | Title/Caption: "${c.caption}" | Tags:${(c.tags || []).join(', ')}`).join('\n\n')}

Evaluate each clip against campaign rules. Return strict JSON array matching this schema:
[{ "id": string, "score": number (0-100), "violatesRule": boolean, "ruleMatchBadges": string[], "explanation": string }]`;

  try {
    const response = await callWithRetry(() =>
      ai.models.generateContent({
        model: 'gemini-3.5-flash-lite',
        contents: prompt,
        config: {
          systemInstruction:
            'You are the Clipfy AI Campaign Compliance Gate. Evaluate short-form clips strictly against campaign rules. Return valid JSON array only with zero emojis.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                id: { type: Type.STRING },
                score: { type: Type.NUMBER },
                violatesRule: { type: Type.BOOLEAN },
                ruleMatchBadges: {
                  type: Type.ARRAY,
                  items: { type: Type.STRING },
                },
                explanation: { type: Type.STRING },
              },
              required: [
                'id',
                'score',
                'violatesRule',
                'ruleMatchBadges',
                'explanation',
              ],
            },
          },
        },
      })
    );
    const parsed = JSON.parse((response.text ?? '[]').trim()) as {
      id: string;
      score: number;
      violatesRule: boolean;
      ruleMatchBadges: string[];
      explanation: string;
    }[];
    const map = new Map(parsed.map((p) => [p.id, p]));
    return params.candidates.filter((c) => {
      const evalRes = map.get(c.id);
      if (!evalRes) return true;
      if (evalRes.violatesRule || evalRes.score < 60) return false;
      c.matchExplanation = `${c.matchExplanation} | AI Compliance: ${stripEmojisAndExtraSpaces(evalRes.explanation)}`;
      return true;
    });
  } catch {
    return params.candidates;
  }
}

export interface ReceiptAuditResult {
  isValidPayoutReceipt: boolean;
  payoutStatus: 'Paid' | 'Completed' | 'Pending' | 'Rejected';
  paidAmountUsd: number;
  currency: string;
  recipientHandleOrEmail: string;
  campaignOrMerchantName: string;
  receiptDate?: string;
  tamperingDetected: boolean;
  tamperingReasons: string[];
  confidence: number;
  reason: string;
}

export async function auditPayoutReceiptWithGemini(params: {
  imageBuffer: Buffer;
  mimeType: string;
  campaignTitle?: string;
  expectedRecipient?: string;
  campaignStartDate?: string;
  trackedViews?: number;
  cpmRate?: number;
}): Promise<ReceiptAuditResult> {
  const ai = getGeminiClient();
  const prompt = `Analyze this uploaded payout confirmation screenshot for fraud, authenticity, and exact payout figures.
CAMPAIGN CONTEXT: ${params.campaignTitle || 'General Clipping Campaign'}
CAMPAIGN START DATE: ${params.campaignStartDate || 'Unknown'}
TRACKED CLIP VIEWS: ${typeof params.trackedViews === 'number' ? params.trackedViews.toLocaleString('en-US') : 'Unknown'}
CAMPAIGN CPM RATE: ${typeof params.cpmRate === 'number' ? `$${params.cpmRate.toFixed(2)} / 1K` : 'Unknown'}
EXPECTED RECIPIENT: ${params.expectedRecipient || 'Any Creator'}

SECURITY CHECKS (CRITICAL):
1. Verify if this is a genuine payment confirmation screenshot showing money marked Paid or Completed to the creator.
2. Extract receiptDate strictly in YYYY-MM-DD format if visible (empty string "" if no date appears).
3. Inspect carefully for visual tampering: mismatched font weights/families/colors on dollar amounts, misaligned digits or baselines, DevTools DOM-edit artifacts, aggressive cropping hiding recipient/status/date context, blurry pasted overlays over clean UI, or contradictory currency/status values.
4. Set tamperingDetected=true and populate tamperingReasons with concise plain-text reasons if ANY sign of screenshot forgery or DOM editing is detected.

Return strict JSON matching this schema:
{
  "isValidPayoutReceipt": boolean,
  "payoutStatus": "Paid" | "Completed" | "Pending" | "Rejected",
  "paidAmountUsd": number,
  "currency": string,
  "recipientHandleOrEmail": string,
  "campaignOrMerchantName": string,
  "receiptDate": string,
  "tamperingDetected": boolean,
  "tamperingReasons": string[],
  "confidence": number,
  "reason": string
}
Ensure zero emojis are used in reason or strings.`;

  const modelsToTry = [
    'gemini-2.5-flash',
    'gemini-2.5-flash-lite',
    'gemini-2.0-flash',
  ];

  let lastError: unknown;

  for (let i = 0; i < modelsToTry.length; i++) {
    const modelName = modelsToTry[i];
    try {
      const response = await callWithRetry(
        () =>
          ai.models.generateContent({
            model: modelName,
            contents: [
              {
                inlineData: {
                  mimeType: params.mimeType || 'image/png',
                  data: params.imageBuffer.toString('base64'),
                },
              },
              prompt,
            ],
            config: {
              systemInstruction:
                'You are the Clipfy AI Payout Receipt Fraud Auditor. Verify payout screenshots strictly, check receipt dates and visual integrity for DevTools edits or cropped overlays, and return valid JSON only with zero emojis.',
              responseMimeType: 'application/json',
              responseSchema: {
                type: Type.OBJECT,
                properties: {
                  isValidPayoutReceipt: { type: Type.BOOLEAN },
                  payoutStatus: { type: Type.STRING },
                  paidAmountUsd: { type: Type.NUMBER },
                  currency: { type: Type.STRING },
                  recipientHandleOrEmail: { type: Type.STRING },
                  campaignOrMerchantName: { type: Type.STRING },
                  receiptDate: { type: Type.STRING },
                  tamperingDetected: { type: Type.BOOLEAN },
                  tamperingReasons: {
                    type: Type.ARRAY,
                    items: { type: Type.STRING },
                  },
                  confidence: { type: Type.NUMBER },
                  reason: { type: Type.STRING },
                },
                required: [
                  'isValidPayoutReceipt',
                  'payoutStatus',
                  'paidAmountUsd',
                  'currency',
                  'recipientHandleOrEmail',
                  'campaignOrMerchantName',
                  'tamperingDetected',
                  'tamperingReasons',
                  'confidence',
                  'reason',
                ],
              },
            },
          }),
        i === 0 ? 2 : 1,
        800
      );

      const parsed = JSON.parse((response.text ?? '{}').trim()) as Partial<ReceiptAuditResult>;
      const rawReasons = Array.isArray(parsed.tamperingReasons)
        ? parsed.tamperingReasons.map((r) => stripEmojisAndExtraSpaces(String(r || ''))).filter(Boolean)
        : [];
      const normalizedDateMatch =
        typeof parsed.receiptDate === 'string'
          ? parsed.receiptDate.trim().match(/\b(\d{4}-\d{2}-\d{2})\b/)
          : null;
      const tamperingDetected = Boolean(parsed.tamperingDetected);

      return {
        isValidPayoutReceipt: tamperingDetected ? false : Boolean(parsed.isValidPayoutReceipt),
        payoutStatus: tamperingDetected ? 'Rejected' : parsed.payoutStatus || 'Completed',
        paidAmountUsd: Number(parsed.paidAmountUsd) > 0 ? Number(parsed.paidAmountUsd) : 0,
        currency: stripEmojisAndExtraSpaces(parsed.currency || 'USD') || 'USD',
        recipientHandleOrEmail: stripEmojisAndExtraSpaces(parsed.recipientHandleOrEmail || ''),
        campaignOrMerchantName: stripEmojisAndExtraSpaces(parsed.campaignOrMerchantName || ''),
        receiptDate: normalizedDateMatch?.[1] || (typeof parsed.receiptDate === 'string' ? stripEmojisAndExtraSpaces(parsed.receiptDate) : undefined),
        tamperingDetected,
        tamperingReasons: rawReasons,
        confidence: Number(parsed.confidence) || 0.9,
        reason: stripEmojisAndExtraSpaces(
          parsed.reason ||
            (tamperingDetected
              ? rawReasons[0] || 'Visual tampering indicators detected in uploaded screenshot.'
              : 'Verified payout receipt')
        ),
      };
    } catch (err) {
      lastError = err;
      const msg = err instanceof Error ? err.message : String(err);
      const isTransient =
        msg.includes('503') ||
        msg.includes('429') ||
        msg.includes('UNAVAILABLE') ||
        msg.includes('timeout') ||
        msg.includes('high demand') ||
        msg.includes('overloaded');
      // If it's not transient (e.g. invalid format), we can still try next model or throw if it's the last model
    }
  }

  const finalMsg = lastError instanceof Error ? lastError.message : String(lastError);
  const transientErr = new Error(
    'AI Vision Auditor is temporarily busy due to high model demand. Please retry in a few seconds or submit for manual Admin review.'
  );
  (transientErr as any).statusCode = 503;
  (transientErr as any).isTransientAiOutage = true;
  throw transientErr;
}










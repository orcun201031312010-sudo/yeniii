import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import type { Campaign, CampaignRules } from '../shared/types';
import {
  buildAppliesWhenKeywords,
  cleanPhraseForCaption,
  decodeHtmlAndEscapes,
  detectBriefLanguage,
  isStandaloneSourceLabelNoise,
  sanitizeHashtagList,
  selectApplicablePhrases,
  stripTrailingSourceLabel,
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

type ParsedPhrase = string | { text?: string; appliesWhenKeywords?: string[] };

function normalizeGeminiPhrases(
  phrases: ParsedPhrase[] | undefined,
  sourceLabel: string,
  docUrl?: string
): CampaignRules['requiredPhrases'] {
  const out: CampaignRules['requiredPhrases'] = [];
  for (const entry of phrases || []) {
    const text = (typeof entry === 'string' ? entry : entry?.text || '').trim();
    if (text.length < 3) continue;

    const rawKeywords =
      typeof entry === 'object' && entry && Array.isArray(entry.appliesWhenKeywords)
        ? entry.appliesWhenKeywords
        : [];
    // Normalize every keyword the same way the deterministic parser does ("Shark CryoGlow" -> sharkcryoglow, cryoglow)
    const keywords = Array.from(
      new Set(
        rawKeywords
          .filter((k): k is string => typeof k === 'string' && k.trim().length > 0)
          .flatMap((k) => buildAppliesWhenKeywords(k))
      )
    );

    out.push({
      text,
      source: sourceLabel,
      docUrl,
      ...(keywords.length > 0 ? { appliesWhenKeywords: keywords } : {}),
    });
  }
  return out;
}

export async function extractCampaignRulesWithGemini(
  briefText: string,
  campaignTitle: string,
  sourceLabel: string,
  docUrl?: string
): Promise<Partial<CampaignRules> | null> {
  try {
    const cleanBriefText = decodeHtmlAndEscapes(briefText);
    const ai = getGeminiClient();
    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: `Analyze this contentrewards.com campaign brief for "${decodeHtmlAndEscapes(campaignTitle)}" and extract structured compliance rules.\n\nBRIEF TEXT:\n${cleanBriefText.slice(0, 24000)}`,
      config: {
        thinkingConfig: { thinkingLevel: ThinkingLevel.HIGH },
        systemInstruction:
          'You are a strict campaign brief auditor for short-form video clippers. Extract only explicit rules present in the text. Never invent requirements. ' +
          'For requiredPhrases: return the exact phrase text WITHOUT surrounding quotes or guillemets and WITHOUT trailing wording such as "required in caption". ' +
          'If a required phrase applies ONLY to specific products/topics (for example a line like "Shark CryoGlow : « Certifié Dispositif Médical (CE) » obligatoire dans la légende" or "For ProductX, include ..."), ' +
          'list those product/topic names (or their hashtags) in appliesWhenKeywords. If the phrase applies to every video in the campaign, return an empty appliesWhenKeywords array. ' +
          'Never apply a product-specific phrase to sibling products listed elsewhere in the same brief.',
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            aiBanned: {
              type: Type.BOOLEAN,
              description: 'True if the brief explicitly bans AI video, generative AI, or requires original creator footage only.',
            },
            aiBanReasons: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
            },
            mandatoryHashtags: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
            },
            requiredPhrases: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  text: {
                    type: Type.STRING,
                    description: 'The exact required caption phrase, without quotes.',
                  },
                  appliesWhenKeywords: {
                    type: Type.ARRAY,
                    items: { type: Type.STRING },
                    description:
                      'Product/topic names or hashtags this phrase is restricted to. Empty array when it applies to all videos.',
                  },
                },
                required: ['text'],
              },
            },
            requiredBioUrls: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
            },
            contentRules: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
            },
            prohibitedContent: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
            },
            otherRequirements: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
            },
            minClipSeconds: { type: Type.INTEGER },
            maxClipSeconds: { type: Type.INTEGER },
            audienceGeoRequirement: { type: Type.STRING },
          },
          required: [
            'aiBanned',
            'aiBanReasons',
            'mandatoryHashtags',
            'requiredPhrases',
            'requiredBioUrls',
            'contentRules',
            'prohibitedContent',
          ],
        },
      },
    });

    const raw = (response.text ?? '{}').trim();
    const parsed = JSON.parse(raw) as {
      aiBanned?: boolean;
      aiBanReasons?: string[];
      mandatoryHashtags?: string[];
      requiredPhrases?: ParsedPhrase[];
      requiredBioUrls?: string[];
      contentRules?: string[];
      prohibitedContent?: string[];
      otherRequirements?: string[];
      minClipSeconds?: number;
      maxClipSeconds?: number;
      audienceGeoRequirement?: string;
    };

    const cleanRuleEntries = (items?: string[]) =>
      (items || [])
        .map((t) => stripTrailingSourceLabel(t))
        .filter((t) => t.length >= 4 && !isStandaloneSourceLabelNoise(t))
        .map((text) => ({
          text,
          source: sourceLabel,
          docUrl,
        }));

    return {
      aiBanned: Boolean(parsed.aiBanned),
      aiBanReasons: parsed.aiBanReasons || [],
      mandatoryHashtags: sanitizeHashtagList(parsed.mandatoryHashtags || []),
      requiredPhrases: normalizeGeminiPhrases(parsed.requiredPhrases, sourceLabel, docUrl),
      requiredBioUrls: (parsed.requiredBioUrls || []).map((url) => ({
        url,
        source: sourceLabel,
        docUrl,
      })),
      contentRules: cleanRuleEntries(parsed.contentRules),
      prohibitedContent: cleanRuleEntries(parsed.prohibitedContent),
      otherRequirements: cleanRuleEntries(parsed.otherRequirements),
      minClipSeconds: parsed.minClipSeconds,
      maxClipSeconds: parsed.maxClipSeconds,
      audienceGeoRequirement: parsed.audienceGeoRequirement,
    };
  } catch (err) {
    console.warn('[Gemini brief extraction fallback]', err instanceof Error ? err.message : err);
    return null;
  }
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
    // Check embedded JSON
    const jsonMatch = raw.match(/\{[\s\S]*"message"\s*:\s*"([^"]+)"[\s\S]*\}/);
    if (jsonMatch?.[1]) return jsonMatch[1];
  }
  return raw;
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
    // Graceful fallback to gemini-3.1-flash-lite when gemini-4-hydrogen is transiently unavailable (503)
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

  try {
    const ai = getGeminiClient();
    const prompt = `Campaign: "${params.campaign.title}"
Summary: ${params.campaign.summary}
Target Language: ${targetLanguage}
Source video / product context: ${params.sourceContext || 'General campaign clip'}
Existing hook draft (if any): ${params.customHook || 'None'}
Generate exactly ${params.hookCount} distinct viral short-form opening hook(s) written natively in ${targetLanguage}.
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
      const hookText = h.hookText!.trim();
      const fallbackLabel =
        normalizedTone === 'curiosity'
          ? 'Curiosity'
          : normalizedTone === 'direct_benefit'
          ? 'Direct Benefit'
          : 'Storytime';
      return {
        tone: normalizedTone,
        label: h.label?.trim() || fallbackLabel,
        hookText,
        compliantCaption: buildCompliantHookCaption(
          params.campaign,
          hookText,
          params.sourceContext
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


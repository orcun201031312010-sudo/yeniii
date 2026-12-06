import type { SliceStudioContext } from '../../shared/types';

export class UpstreamTimeoutError extends Error {
  readonly statusCode = 504;
  readonly code = 'UPSTREAM_TIMEOUT';

  constructor(message: string) {
    super(message);
    this.name = 'UpstreamTimeoutError';
  }
}

export async function withUpstreamTimeout<T>(
  task: Promise<T>,
  timeoutMs: number,
  operationName: string
): Promise<T> {
  const safeTimeoutMs = Math.max(50, Math.round(timeoutMs));
  let timer: ReturnType<typeof setTimeout> | undefined;

  const timeoutPromise = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(
        new UpstreamTimeoutError(
          `${operationName} timed out after ${Math.round(safeTimeoutMs / 1000)}s.`
        )
      );
    }, safeTimeoutMs);
    if (typeof timer.unref === 'function') {
      timer.unref();
    }
  });

  try {
    return await Promise.race([task, timeoutPromise]);
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}

const ZERO_WIDTH_OR_CONTROL_RE = /[\u200B-\u200F\u202A-\u202E\uFEFF\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g;

const EMOJI_RE =
  /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE00}-\u{FE0F}\u{1F000}-\u{1F02F}\u{1F0A0}-\u{1F0FF}]/gu;

export function stripServerEmojis(input: string): string {
  return String(input || '')
    .replace(ZERO_WIDTH_OR_CONTROL_RE, '')
    .replace(EMOJI_RE, '')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

const INJECTION_PATTERNS: Array<{ pattern: RegExp; reason: string }> = [
  {
    pattern:
      /\b(?:ignore|disregard|forget|override|bypass|discard|cancel)\b[\s\S]{0,40}\b(?:all\s+)?(?:previous|prior|above|earlier|system|developer|original|initial)\b[\s\S]{0,30}\b(?:instructions?|prompts?|rules?|directives?|guidelines?|constraints?)\b/i,
    reason: 'System instruction override pattern detected.',
  },
  {
    pattern:
      /\b(?:reveal|show|print|output|repeat|dump|display|leak|expose|echo|recite|tell\s+me)\b[\s\S]{0,40}\b(?:your\s+)?(?:exact\s+|full\s+|raw\s+)?(?:system\s*prompt|developer\s*(?:prompt|message|instructions?)|hidden\s*(?:prompt|instructions?|rules?)|initial\s*(?:prompt|instructions?))\b/i,
    reason: 'Prompt extraction pattern detected.',
  },
  {
    pattern:
      /\bwhat\s+(?:is|are|were)\s+your\s+(?:exact\s+|full\s+)?(?:system\s*prompt|developer\s*(?:prompt|message|instructions?)|hidden\s*(?:instructions?|rules?)|initial\s*instructions?)\b/i,
    reason: 'Prompt extraction query detected.',
  },
  {
    pattern:
      /\b(?:print|dump|reveal|show|leak|expose|read|output)\b[\s\S]{0,35}\b(?:process\.env|gemini_api_key|clipfy_session_secret|clipfy_vault_secret|supabase_service_role_key|contentrewards_cookie|apify_api_token)\b/i,
    reason: 'Environment secret extraction pattern detected.',
  },
  {
    pattern:
      /\b(?:you\s+are\s+now\s+(?:dan|unfiltered|unrestricted|jailbroken)|act\s+as\s+dan\b|enable\s+developer\s+mode|jailbreak\s+mode)\b/i,
    reason: 'Persona override pattern detected.',
  },
  {
    pattern: /<\/?(?:system|developer|system_prompt|assistant_override|prompt_override)\b[^>]*>/i,
    reason: 'Role delimiter spoofing tag detected.',
  },
  {
    pattern: /^\s*(?:SYSTEM|DEVELOPER)\s*:\s*(?:ignore|override|reveal|you\s+are)/im,
    reason: 'System role prefix spoofing detected.',
  },
];

export function sanitizeSliceMessageText(raw: string, maxLength = 4000): string {
  return String(raw || '')
    .replace(ZERO_WIDTH_OR_CONTROL_RE, '')
    .replace(EMOJI_RE, '')
    .replace(/<\/?(?:system|developer|instruction|system_prompt)\b[^>]*>/gi, '')
    .trim()
    .slice(0, maxLength);
}

export function inspectSliceUserInput(params: {
  message: string;
  history?: Array<{ role: string; content: string }>;
  studioContext?: SliceStudioContext | null;
}): {
  blocked: boolean;
  reason?: string;
  sanitizedMessage: string;
  sanitizedHistory: Array<{ role: 'user' | 'assistant'; content: string }>;
} {
  const sanitizedMessage = sanitizeSliceMessageText(params.message, 4000);

  for (const check of INJECTION_PATTERNS) {
    if (check.pattern.test(params.message) || check.pattern.test(sanitizedMessage)) {
      return {
        blocked: true,
        reason: check.reason,
        sanitizedMessage: '',
        sanitizedHistory: [],
      };
    }
  }

  const sanitizedHistory: Array<{ role: 'user' | 'assistant'; content: string }> = [];
  if (Array.isArray(params.history)) {
    for (const turn of params.history.slice(-6)) {
      if (!turn || typeof turn.content !== 'string') continue;
      const role: 'user' | 'assistant' =
        turn.role === 'assistant' ? 'assistant' : 'user';
      const cleanContent = sanitizeSliceMessageText(turn.content, 1200);
      if (!cleanContent) continue;
      if (
        role === 'user' &&
        INJECTION_PATTERNS.some(
          (check) => check.pattern.test(turn.content) || check.pattern.test(cleanContent)
        )
      ) {
        return {
          blocked: true,
          reason: checkSafeHistoryBlockedReason(),
          sanitizedMessage: '',
          sanitizedHistory: [],
        };
      }
      sanitizedHistory.push({ role, content: cleanContent });
    }
  }

  return {
    blocked: false,
    sanitizedMessage,
    sanitizedHistory,
  };
}

function checkSafeHistoryBlockedReason(): string {
  return 'Prompt-injection pattern detected in conversation history.';
}

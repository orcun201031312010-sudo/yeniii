import type { Campaign, FolderInspectResult } from '../../shared/types';
import { decodeHtmlAndEscapes } from '../../shared/engine';
import { inspectRawFolderWithGemini } from '../gemini';

const ALLOWED_FOLDER_HOSTS = new Set([
  'drive.google.com',
  'dropbox.com',
  'www.dropbox.com',
]);

const MEDIA_FILE_EXT_RE =
  /([A-Za-z0-9][A-Za-z0-9._\-\s()[\]]{1,120}\.(?:mp4|mov|mkv|wav|m4a|webm))\b/gi;

export function validateRawFolderUrl(rawUrl: string): {
  url: string;
  provider: 'Google Drive' | 'Dropbox';
  host: string;
  driveFolderId?: string;
} {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) {
    throw new Error('Enter a Google Drive or Dropbox folder URL.');
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('Enter a valid https:// Google Drive or Dropbox folder URL.');
  }

  if (parsed.protocol !== 'https:') {
    throw new Error('Folder URL must use https://.');
  }

  const cleanHost = parsed.hostname.toLowerCase().replace(/\.+$/, '');
  if (!ALLOWED_FOLDER_HOSTS.has(cleanHost)) {
    throw new Error(
      'Only Google Drive (drive.google.com) and Dropbox (dropbox.com) folder URLs are supported.'
    );
  }

  const provider: 'Google Drive' | 'Dropbox' =
    cleanHost === 'drive.google.com' ? 'Google Drive' : 'Dropbox';

  let driveFolderId: string | undefined;
  if (provider === 'Google Drive') {
    const folderMatch = parsed.pathname.match(/\/drive\/(?:u\/\d+\/)?folders\/([A-Za-z0-9_-]{8,})/i);
    const idParam = parsed.searchParams.get('id');
    driveFolderId = folderMatch?.[1] || (idParam && /^[A-Za-z0-9_-]{8,}$/.test(idParam) ? idParam : undefined);
  }

  return {
    url: parsed.toString(),
    provider,
    host: cleanHost,
    driveFolderId,
  };
}

async function fetchAllowlistedFolderHtml(
  initialUrl: string,
  maxRedirects = 3
): Promise<{ html: string; finalUrl: string; status: number }> {
  let currentUrl = initialUrl;

  for (let hop = 0; hop <= maxRedirects; hop++) {
    const validated = validateRawFolderUrl(currentUrl);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10_000);

    let resp: Response;
    try {
      resp = await fetch(validated.url, {
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          'User-Agent':
            'Mozilla/5.0 (compatible; ClipfyStudioBot/1.0; +https://clipfy.studio)',
          Accept: 'text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8',
        },
      });
    } finally {
      clearTimeout(timeout);
    }

    if (resp.status >= 300 && resp.status < 400) {
      const location = resp.headers.get('location');
      if (!location) {
        throw new Error('Folder redirect did not provide a valid location.');
      }
      const nextUrl = new URL(location, validated.url);
      const nextHost = nextUrl.hostname.toLowerCase().replace(/\.+$/, '');
      if (!ALLOWED_FOLDER_HOSTS.has(nextHost)) {
        throw new Error(
          'Folder appears private or requires sign-in. Enable "Anyone with the link" public sharing and retry.'
        );
      }
      currentUrl = nextUrl.toString();
      continue;
    }

    const rawText = await resp.text();
    return {
      html: rawText.slice(0, 1_500_000),
      finalUrl: validated.url,
      status: resp.status,
    };
  }

  throw new Error('Too many redirects while loading folder listing.');
}

export function extractMediaFilesFromFolderHtml(
  html: string,
  provider: 'Google Drive' | 'Dropbox'
): { folderTitle: string; fileNames: string[] } {
  const decoded = decodeHtmlAndEscapes(html || '');

  const titleMatch = decoded.match(/<title[^>]*>([^<]{1,180})<\/title>/i);
  const rawTitle = (titleMatch?.[1] || `${provider} Source Folder`)
    .replace(/\s*[-–|]\s*(?:Google Drive|Dropbox)\s*$/i, '')
    .trim();
  const folderTitle = rawTitle || `${provider} Source Folder`;

  const candidates: string[] = [];
  const seen = new Set<string>();

  const pushCandidate = (rawName: string) => {
    const cleaned = rawName
      .replace(/^[\s"'`\\/:,;[\]()]+/, '')
      .replace(/[\s"'`\\/:,;]+$/, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (!cleaned || cleaned.length < 5 || cleaned.length > 130) return;
    if (/^(?:https?|www|static|bundle|chunk|runtime|vendor|asset|player)\b/i.test(cleaned)) {
      return;
    }
    if (/^(?:index|main|app|manifest|bundle|preview|thumbnail)\.(?:mp4|webm)$/i.test(cleaned)) {
      return;
    }
    const key = cleaned.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    candidates.push(cleaned);
  };

  // Match explicit flip-entry-title or JSON filename attributes first
  const structuredMatches = decoded.matchAll(
    /(?:class=["']flip-entry-title["'][^>]*>|"(?:file_?name|filename|title|name)"\s*:\s*")([^"<]{3,140}\.(?:mp4|mov|mkv|wav|m4a|webm))(?=["'<])/gi
  );
  for (const m of structuredMatches) {
    if (m[1]) pushCandidate(m[1]);
  }

  // General media filename sweep across HTML/JSON payloads
  for (const m of decoded.matchAll(MEDIA_FILE_EXT_RE)) {
    if (m[1]) pushCandidate(m[1]);
    if (candidates.length >= 40) break;
  }

  return {
    folderTitle,
    fileNames: candidates.slice(0, 40),
  };
}

export function applyFolderInspectorProGate(
  result: FolderInspectResult,
  isPro: boolean
): FolderInspectResult {
  if (isPro || result.items.length <= 1) {
    return {
      ...result,
      items: result.items.map((item) => ({ ...item, locked: false })),
      proLockedCount: 0,
    };
  }

  const gatedItems = result.items.map((item, idx) =>
    idx === 0
      ? { ...item, locked: false }
      : {
          rank: item.rank,
          fileName: `Locked Raw Clip #${item.rank}`,
          fileType: item.fileType,
          viralHookScore: 0,
          editRecommendation:
            'Unlock Clipfy Pro to reveal full AI ranking and editing recommendations for this file.',
          locked: true,
        }
  );

  return {
    ...result,
    items: gatedItems,
    proLockedCount: Math.max(0, result.items.length - 1),
  };
}

export async function inspectRawFolderPipeline(params: {
  rawFolderUrl: string;
  campaign?: Campaign | null;
}): Promise<FolderInspectResult> {
  const validated = validateRawFolderUrl(params.rawFolderUrl);

  let html = '';
  let folderTitle = `${validated.provider} Source Folder`;
  let fileNames: string[] = [];

  if (validated.provider === 'Google Drive' && validated.driveFolderId) {
    const embeddedUrl = `https://drive.google.com/embeddedfolderview?id=${encodeURIComponent(
      validated.driveFolderId
    )}#list`;
    try {
      const embeddedResp = await fetchAllowlistedFolderHtml(embeddedUrl);
      if (embeddedResp.status < 400) {
        const extracted = extractMediaFilesFromFolderHtml(
          embeddedResp.html,
          validated.provider
        );
        folderTitle = extracted.folderTitle;
        fileNames = extracted.fileNames;
      }
    } catch {
      // Fall back to primary folder URL below
    }
  }

  if (fileNames.length === 0) {
    const primaryResp = await fetchAllowlistedFolderHtml(validated.url);
    if (primaryResp.status === 401 || primaryResp.status === 403) {
      throw new Error(
        'This folder appears private. Update sharing permissions to "Anyone with the link" and retry.'
      );
    }
    if (primaryResp.status >= 400) {
      throw new Error(
        `Folder returned HTTP ${primaryResp.status}. Verify the link is public and accessible.`
      );
    }
    html = primaryResp.html;
    const extracted = extractMediaFilesFromFolderHtml(html, validated.provider);
    if (extracted.folderTitle) {
      folderTitle = extracted.folderTitle;
    }
    fileNames = extracted.fileNames;
  }

  if (fileNames.length === 0) {
    throw new Error(
      'No public media files (.mp4, .mov, .mkv, .wav, .m4a, .webm) were detected in this folder. Ensure the folder is shared publicly ("Anyone with the link") and contains video or audio files.'
    );
  }

  const aiResult = await inspectRawFolderWithGemini({
    folderUrl: validated.url,
    provider: validated.provider,
    folderTitle,
    fileNames,
    campaign: params.campaign,
  });

  return {
    folderUrl: validated.url,
    provider: validated.provider,
    folderTitle,
    totalFilesDetected: fileNames.length,
    items: aiResult.items,
    modelUsed: aiResult.modelUsed,
    cached: false,
    cachedAt: new Date().toISOString(),
    proLockedCount: 0,
  };
}

import fs from 'node:fs';
import path from 'node:path';
import type { CachedCampaignEntry } from '../../shared/types';
import { normalizeCampaignSlug } from '../../shared/engine';

export const GLOBAL_CAMPAIGN_CACHE_TTL_MS = 4 * 60 * 60 * 1000; // 4 hours

function resolveCampaignCacheDir(): string {
  return path.resolve(process.cwd(), 'server', 'cache', 'campaigns');
}

function resolveSafeCacheFilePath(campaignSlug: string): string | null {
  const cleanSlug = normalizeCampaignSlug(campaignSlug).replace(/[^a-z0-9_-]/gi, '');
  if (!cleanSlug) return null;
  const cacheDir = resolveCampaignCacheDir();
  const target = path.resolve(cacheDir, `${cleanSlug}.json`);
  if (!target.startsWith(cacheDir + path.sep)) {
    return null;
  }
  return target;
}

export function isWithinCacheTtl(
  cachedAt: string | undefined,
  nowMs = Date.now(),
  ttlMs = GLOBAL_CAMPAIGN_CACHE_TTL_MS
): boolean {
  if (!cachedAt) return false;
  const ts = Date.parse(cachedAt);
  return Number.isFinite(ts) && ts <= nowMs + 60_000 && nowMs - ts < ttlMs;
}

export function readDiskCachedCampaign(
  campaignSlug: string,
  nowMs = Date.now()
): CachedCampaignEntry | undefined {
  const filePath = resolveSafeCacheFilePath(campaignSlug);
  if (!filePath || !fs.existsSync(filePath)) return undefined;
  try {
    const raw = fs.readFileSync(filePath, 'utf8');
    if (!raw.trim()) return undefined;
    const parsed = JSON.parse(raw) as CachedCampaignEntry;
    if (!parsed || typeof parsed !== 'object' || !parsed.campaign) {
      return undefined;
    }
    const ts = parsed.cachedAt || parsed.campaign.cachedAt;
    if (!isWithinCacheTtl(ts, nowMs)) {
      return undefined;
    }
    return parsed;
  } catch {
    return undefined;
  }
}

export function writeDiskCachedCampaign(entry: CachedCampaignEntry): void {
  const slug = entry.campaignSlug || entry.crCampaignId;
  const filePath = resolveSafeCacheFilePath(slug);
  if (!filePath) return;

  const cacheDir = resolveCampaignCacheDir();
  const tmpPath = path.resolve(
    cacheDir,
    `${path.basename(filePath)}.${process.pid}.${Date.now()}.tmp`
  );
  if (!tmpPath.startsWith(cacheDir + path.sep)) return;

  try {
    fs.mkdirSync(cacheDir, { recursive: true });
    fs.writeFileSync(tmpPath, JSON.stringify(entry, null, 2), 'utf8');
    fs.renameSync(tmpPath, filePath);
  } catch {
    try {
      if (fs.existsSync(tmpPath)) {
        fs.unlinkSync(tmpPath);
      }
    } catch {
      // Ignore cleanup failures
    }
  }
}

export function invalidateDiskCachedCampaign(campaignSlug: string): void {
  const filePath = resolveSafeCacheFilePath(campaignSlug);
  if (!filePath) return;
  try {
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }
  } catch {
    // Ignore file unlink failure
  }
}

export function clearAllDiskCachedCampaigns(): void {
  const cacheDir = resolveCampaignCacheDir();
  if (!fs.existsSync(cacheDir)) return;
  try {
    for (const file of fs.readdirSync(cacheDir)) {
      if (!file.endsWith('.json')) continue;
      const target = path.resolve(cacheDir, file);
      if (target.startsWith(cacheDir + path.sep)) {
        fs.unlinkSync(target);
      }
    }
  } catch {
    // Ignore cleanup errors
  }
}

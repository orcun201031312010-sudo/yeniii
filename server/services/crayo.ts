import fs from 'node:fs';
import path from 'node:path';
import type { RemixJob, User } from '../../shared/types';
import {
  buildCrayoProjectPayload,
  DEFAULT_CRAYO_BASE_URL,
  normalizeCrayoBaseUrl,
  parseCrayoApiError,
  shouldUseCrayoAutoClip,
} from '../../shared/engine';
import {
  appendActivity,
  appendCreditLedger,
  getDbSnapshot,
  mutateDb,
  UPLOADS_DIR,
} from '../db';
import { decryptSecret } from '../vault';

export interface CrayoAccountInfo {
  id?: string;
  name?: string;
  email?: string;
  plan?: string;
}

export interface CrayoCreditsInfo {
  export?: number;
  voiceover?: number;
  image?: number;
  video?: number;
}

export interface CrayoTestResult {
  ok: boolean;
  message: string;
  baseUrl: string;
  account?: CrayoAccountInfo;
  credits?: CrayoCreditsInfo;
}

interface CrayoAsset {
  id: string;
  name?: string;
  url?: string;
  type?: string;
  length?: number | null;
}

const activeJobPollers = new Set<string>();

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

class CrayoRequestError extends Error {
  status: number;
  code?: string;

  constructor(message: string, status: number, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

async function crayoRequest<T>(params: {
  baseUrl: string;
  apiKey: string;
  path: string;
  method?: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  body?: unknown;
  timeoutMs?: number;
  retryOnConcurrent?: boolean;
}): Promise<T> {
  const method = params.method || 'GET';
  const url = `${params.baseUrl}${params.path.startsWith('/') ? params.path : `/${params.path}`}`;
  const maxAttempts = params.retryOnConcurrent ? 4 : 1;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const headers: Record<string, string> = {
      Authorization: `Bearer ${params.apiKey}`,
    };
    let serializedBody: string | undefined;
    if (params.body !== undefined && method !== 'GET' && method !== 'DELETE') {
      headers['Content-Type'] = 'application/json';
      serializedBody = JSON.stringify(params.body);
    }

    const resp = await fetch(url, {
      method,
      headers,
      body: serializedBody,
      signal: AbortSignal.timeout(params.timeoutMs ?? 20_000),
    });

    const json = (await resp.json().catch(() => null)) as T & {
      success?: boolean;
      error?: unknown;
    } | null;

    if (resp.ok && (!json || json.success !== false)) {
      return (json ?? ({} as T)) as T;
    }

    const parsedErr = parseCrayoApiError(json, resp.status);
    if (
      params.retryOnConcurrent &&
      resp.status === 429 &&
      parsedErr.code === 'CONCURRENT_REQUEST' &&
      attempt < maxAttempts
    ) {
      await sleep(2500 * attempt);
      continue;
    }

    throw new CrayoRequestError(parsedErr.message, resp.status, parsedErr.code);
  }

  throw new CrayoRequestError('Crayo API request failed after retries.', 429, 'CONCURRENT_REQUEST');
}

export async function testCrayoConnection(
  apiKey: string,
  rawBaseUrl?: string
): Promise<CrayoTestResult> {
  let baseUrl = DEFAULT_CRAYO_BASE_URL;
  try {
    baseUrl = normalizeCrayoBaseUrl(rawBaseUrl);
  } catch (err) {
    return {
      ok: false,
      baseUrl,
      message: err instanceof Error ? err.message : 'Invalid Crayo API Base URL.',
    };
  }

  try {
    const data = await crayoRequest<{
      success: boolean;
      account?: CrayoAccountInfo;
      credits?: CrayoCreditsInfo;
    }>({
      baseUrl,
      apiKey: apiKey.trim(),
      path: '/v1/account',
      method: 'GET',
      timeoutMs: 10_000,
    });

    const plan = data.account?.plan ? `${data.account.plan} plan` : 'Account verified';
    const exportCredits =
      typeof data.credits?.export === 'number'
        ? `${data.credits.export.toLocaleString()} export`
        : null;
    const videoCredits =
      typeof data.credits?.video === 'number'
        ? `${data.credits.video.toLocaleString()} video`
        : null;
    const creditParts = [exportCredits, videoCredits].filter(Boolean).join(' · ');

    return {
      ok: true,
      baseUrl,
      account: data.account,
      credits: data.credits,
      message: creditParts
        ? `Crayo AI connected (${plan} — ${creditParts} credits).`
        : `Crayo AI connected (${plan}).`,
    };
  } catch (err) {
    if (err instanceof CrayoRequestError) {
      return {
        ok: false,
        baseUrl,
        message: err.message,
      };
    }
    return {
      ok: false,
      baseUrl,
      message: `Unable to reach ${baseUrl} (${err instanceof Error ? err.message : 'network error'}). Key remains encrypted.`,
    };
  }
}

async function uploadBufferToCrayo(params: {
  baseUrl: string;
  apiKey: string;
  filename: string;
  contentType: string;
  buffer: Buffer;
}): Promise<CrayoAsset> {
  const safeFilename = params.filename.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 96) || 'clip.mp4';

  const step1 = await crayoRequest<{
    success: boolean;
    upload?: {
      id: string;
      url: string;
      method?: string;
      headers?: Record<string, string>;
    };
  }>({
    baseUrl: params.baseUrl,
    apiKey: params.apiKey,
    path: '/v1/uploads',
    method: 'POST',
    body: {
      filename: safeFilename,
      content_type: params.contentType,
      size_bytes: params.buffer.byteLength,
    },
    timeoutMs: 20_000,
  });

  if (!step1.upload?.id || !step1.upload?.url) {
    throw new Error('Crayo /v1/uploads did not return a signed upload URL.');
  }

  const putHeaders: Record<string, string> = {
    'content-type': params.contentType,
    ...(step1.upload.headers || {}),
  };

  const putResp = await fetch(step1.upload.url, {
    method: step1.upload.method || 'PUT',
    headers: putHeaders,
    body: new Uint8Array(params.buffer),
    signal: AbortSignal.timeout(120_000),
  });

  if (!putResp.ok) {
    throw new Error(`Signed media transfer to Crayo failed (HTTP ${putResp.status}).`);
  }

  const step3 = await crayoRequest<{
    success: boolean;
    asset?: CrayoAsset;
  }>({
    baseUrl: params.baseUrl,
    apiKey: params.apiKey,
    path: `/v1/uploads/${encodeURIComponent(step1.upload.id)}/complete`,
    method: 'POST',
    timeoutMs: 30_000,
  });

  if (!step3.asset?.id) {
    throw new Error('Crayo upload completion did not return an asset ID.');
  }

  return step3.asset;
}

async function ingestMediaIntoCrayo(params: {
  baseUrl: string;
  apiKey: string;
  resolvedMp4Url: string;
  assetName: string;
}): Promise<CrayoAsset> {
  const source = params.resolvedMp4Url.trim();
  let asset: CrayoAsset | null = null;

  if (source.startsWith('/api/uploads/')) {
    const rawName = path.basename(source);
    const localPath = path.resolve(UPLOADS_DIR, rawName);
    if (!localPath.startsWith(UPLOADS_DIR + path.sep) || !fs.existsSync(localPath)) {
      throw new Error('Uploaded local .mp4 file was not found on disk.');
    }
    const buffer = await fs.promises.readFile(localPath);
    const contentType = rawName.toLowerCase().endsWith('.mov')
      ? 'video/quicktime'
      : 'video/mp4';
    asset = await uploadBufferToCrayo({
      baseUrl: params.baseUrl,
      apiKey: params.apiKey,
      filename: rawName,
      contentType,
      buffer,
    });
  } else {
    try {
      const imported = await crayoRequest<{
        success: boolean;
        asset?: CrayoAsset;
      }>({
        baseUrl: params.baseUrl,
        apiKey: params.apiKey,
        path: '/v1/assets',
        method: 'POST',
        body: {
          url: source,
          name: params.assetName.slice(0, 200) || 'clipfy-source.mp4',
        },
        timeoutMs: 45_000,
      });
      if (!imported.asset?.id) {
        throw new Error('Crayo /v1/assets did not return an asset ID.');
      }
      asset = imported.asset;
    } catch (err) {
      // Fallback: if Crayo cannot fetch a transient/signed remote URL directly, proxy via our upload flow
      if (
        err instanceof CrayoRequestError &&
        err.code === 'VALIDATION_ERROR' &&
        /^https?:\/\//i.test(source)
      ) {
        const dl = await fetch(source, { signal: AbortSignal.timeout(45_000) });
        if (!dl.ok) throw err;
        const arrBuf = await dl.arrayBuffer();
        if (arrBuf.byteLength === 0 || arrBuf.byteLength > 100 * 1024 * 1024) {
          throw err;
        }
        const ctHeader = (dl.headers.get('content-type') || '').toLowerCase();
        const contentType = ctHeader.includes('quicktime') ? 'video/quicktime' : 'video/mp4';
        asset = await uploadBufferToCrayo({
          baseUrl: params.baseUrl,
          apiKey: params.apiKey,
          filename: `${params.assetName.slice(0, 48).replace(/[^a-zA-Z0-9_-]/g, '_') || 'clip'}.mp4`,
          contentType,
          buffer: Buffer.from(arrBuf),
        });
      } else {
        throw err;
      }
    }
  }

  if (typeof asset.length !== 'number' || asset.length <= 0) {
    const fetched = await crayoRequest<{ success: boolean; asset?: CrayoAsset }>({
      baseUrl: params.baseUrl,
      apiKey: params.apiKey,
      path: `/v1/assets/${encodeURIComponent(asset.id)}`,
      method: 'GET',
      timeoutMs: 15_000,
    }).catch(() => null);
    if (fetched?.asset) {
      asset = fetched.asset;
    }
  }

  return asset;
}

async function updateJobState(
  jobId: string,
  updater: (job: RemixJob) => void
): Promise<void> {
  await mutateDb((db) => {
    const job = db.remixJobs.find((j) => j.id === jobId);
    if (job) updater(job);
  });
}

async function markJobCompleted(params: {
  jobId: string;
  userId: string;
  outputMp4Url: string;
}): Promise<void> {
  await mutateDb((db) => {
    const job = db.remixJobs.find((j) => j.id === params.jobId);
    if (!job || job.status === 'completed') return;
    job.status = 'completed';
    job.progress = 100;
    job.outputMp4Url = params.outputMp4Url;
    job.stageMessage = 'Export ready for download';

    appendActivity(db, {
      userId: params.userId,
      type: 'remix_complete',
      title: 'Crayo AI Remix Delivered',
      detail: `Rendered clip ready in My Clips for ${job.campaignTitle}.`,
      creditsDelta: 0,
    });
  });
}

async function markJobFailedWithRefund(params: {
  jobId: string;
  userId: string;
  errorMessage: string;
}): Promise<void> {
  await mutateDb((db) => {
    const job = db.remixJobs.find((j) => j.id === params.jobId);
    const targetUser = db.users.find((u) => u.id === params.userId);
    if (job) {
      job.status = 'failed';
      job.progress = 0;
      job.errorMessage = params.errorMessage;
      job.stageMessage = undefined;
    }
    if (targetUser && job && job.creditCharged > 0) {
      const refund = job.creditCharged;
      targetUser.credits += refund;
      targetUser.totalSpentCredits = Math.max(
        0,
        (targetUser.totalSpentCredits ?? 0) - refund
      );
      appendActivity(db, {
        userId: params.userId,
        type: 'credit_refund',
        title: `Automatic ${refund}-Credit Refund Issued`,
        detail: `Refunded ${refund} credit(s) because Crayo AI failed: ${params.errorMessage}`,
        creditsDelta: refund,
      });
      appendCreditLedger(db, {
        userId: params.userId,
        delta: refund,
        reason: `Automatic Crayo AI refund: ${params.errorMessage.slice(0, 120)}`,
        campaignId: job.campaignId,
      });
      job.creditCharged = 0;
    }
  });
}

export function scheduleCrayoPipeline(params: {
  jobId: string;
  user: User;
  campaignTitle: string;
  resolvedMp4Url: string;
  aspectRatio: string;
  captionStyle: string;
  customHook?: string;
  generatedCaption: string;
}): void {
  const userCrayoKey =
    decryptSecret(params.user.crayoApiKeyEncrypted) || process.env.CRAYO_API_KEY;

  activeJobPollers.add(params.jobId);

  void (async () => {
    try {
      await updateJobState(params.jobId, (job) => {
        job.status = 'rendering';
        job.progress = 20;
        job.stageMessage = 'Ingesting media into Crayo library...';
      });

      if (!userCrayoKey) {
        throw new Error(
          'No Crayo AI API key configured in Settings. Automatic 1-credit refund issued.'
        );
      }

      const baseUrl = normalizeCrayoBaseUrl(params.user.crayoBaseUrl);

      // 1. Ingest asset via /v1/assets or 3-step /v1/uploads
      const asset = await ingestMediaIntoCrayo({
        baseUrl,
        apiKey: userCrayoKey,
        resolvedMp4Url: params.resolvedMp4Url,
        assetName: params.campaignTitle || 'Clipfy Source',
      });

      await updateJobState(params.jobId, (job) => {
        job.crayoAssetId = asset.id;
        job.progress = 40;
        job.stageMessage = 'Composing vertical remix project in Crayo...';
      });

      // 2. Build project via AutoClip (for >= 60s videos) or Projects API (for < 60s shorts)
      let projectId: string | undefined;
      let editUrl: string | undefined;
      const assetLength = typeof asset.length === 'number' ? asset.length : undefined;

      if (shouldUseCrayoAutoClip(assetLength)) {
        try {
          const autoStart = await crayoRequest<{
            success: boolean;
            autoclip?: { id: string; status: string };
          }>({
            baseUrl,
            apiKey: userCrayoKey,
            path: '/v1/autoclip',
            method: 'POST',
            body: {
              asset_id: asset.id,
              clip_count: 2,
              clip_length: 60,
              edit_level: 'full',
              intensity: params.captionStyle === 'bold_hormozi' ? 'max' : 'dynamic',
              formats: ['streamer'],
              prompt: (
                params.customHook ||
                params.campaignTitle ||
                'Extract the highest-retention viral clip'
              ).slice(0, 500),
            },
            timeoutMs: 20_000,
          });

          if (autoStart.autoclip?.id) {
            const autoId = autoStart.autoclip.id;
            await updateJobState(params.jobId, (job) => {
              job.crayoAutoClipId = autoId;
              job.progress = 50;
              job.stageMessage = 'Running Crayo AutoClip highlight detection...';
            });

            for (let poll = 0; poll < 60; poll++) {
              await sleep(3000);
              const autoPoll = await crayoRequest<{
                success: boolean;
                autoclip?: {
                  status: string;
                  progress?: number;
                  error?: string;
                  clips?: { project_id?: string }[];
                };
              }>({
                baseUrl,
                apiKey: userCrayoKey,
                path: `/v1/autoclip/${encodeURIComponent(autoId)}`,
                method: 'GET',
                timeoutMs: 15_000,
              });

              const st = autoPoll.autoclip?.status;
              if (typeof autoPoll.autoclip?.progress === 'number') {
                await updateJobState(params.jobId, (job) => {
                  job.progress = 45 + Math.round((autoPoll.autoclip?.progress || 0) * 0.2);
                });
              }

              if (st === 'completed') {
                projectId = autoPoll.autoclip?.clips?.[0]?.project_id;
                break;
              }
              if (st === 'failed') {
                throw new Error(autoPoll.autoclip?.error || 'Crayo AutoClip job failed.');
              }
            }
          }
        } catch (autoErr) {
          // If user has export credits but no AutoClip video credits (or AutoClip fails on <=10m video), fall back to /v1/projects
          const canFallbackToProject = !assetLength || assetLength <= 600;
          if (!canFallbackToProject) {
            throw autoErr;
          }
        }
      }

      if (!projectId) {
        const projectPayload = buildCrayoProjectPayload({
          title: params.campaignTitle || 'Clipfy Remix',
          assetId: asset.id,
          durationSeconds: assetLength,
          aspectRatio: params.aspectRatio,
          hookText: params.customHook || params.generatedCaption,
          captionStyle: params.captionStyle,
        });
        delete (projectPayload as any).aspect_ratio;

        const created = await crayoRequest<{
          success: boolean;
          project?: { id: string; edit_url?: string };
        }>({
          baseUrl,
          apiKey: userCrayoKey,
          path: '/v1/projects',
          method: 'POST',
          body: projectPayload,
          timeoutMs: 25_000,
          retryOnConcurrent: true,
        });

        if (!created.project?.id) {
          throw new Error('Crayo /v1/projects did not return a project ID.');
        }
        projectId = created.project.id;
        editUrl = created.project.edit_url;
      }

      await updateJobState(params.jobId, (job) => {
        job.crayoProjectId = projectId;
        if (editUrl) job.crayoEditUrl = editUrl;
        job.progress = 68;
        job.stageMessage = 'Queuing Crayo MP4 export render...';
      });

      // 3. Queue export via POST /v1/projects/{id}/export
      const exportStart = await crayoRequest<{
        success: boolean;
        export?: { id: string; status?: string };
      }>({
        baseUrl,
        apiKey: userCrayoKey,
        path: `/v1/projects/${encodeURIComponent(projectId)}/export`,
        method: 'POST',
        timeoutMs: 25_000,
        retryOnConcurrent: true,
      });

      const exportId = exportStart.export?.id;
      if (!exportId) {
        throw new Error('Crayo export endpoint did not return an export ID.');
      }

      await updateJobState(params.jobId, (job) => {
        job.crayoExportId = exportId;
        job.progress = 72;
        job.stageMessage = 'Rendering finished .mp4 in Crayo cloud...';
      });

      // 4. Poll GET /v1/exports/{id} until completed or failed
      let finishedMp4Url: string | undefined;
      for (let attempt = 0; attempt < 120; attempt++) {
        await sleep(attempt === 0 ? 1500 : 3000);
        const expStatus = await crayoRequest<{
          success: boolean;
          export?: {
            id: string;
            status: string;
            progress?: number;
            error?: string;
            asset_id?: string;
          };
          asset?: {
            id?: string;
            url?: string;
          };
        }>({
          baseUrl,
          apiKey: userCrayoKey,
          path: `/v1/exports/${encodeURIComponent(exportId)}`,
          method: 'GET',
          timeoutMs: 15_000,
        });

        const st = expStatus.export?.status;
        if (typeof expStatus.export?.progress === 'number') {
          const pct = Math.min(98, 72 + Math.round(expStatus.export.progress * 0.26));
          await updateJobState(params.jobId, (job) => {
            job.progress = pct;
          });
        }

        if (st === 'completed') {
          finishedMp4Url = expStatus.asset?.url;
          if (!finishedMp4Url && expStatus.export?.asset_id) {
            const fetchedAsset = await crayoRequest<{
              success: boolean;
              asset?: CrayoAsset;
            }>({
              baseUrl,
              apiKey: userCrayoKey,
              path: `/v1/assets/${encodeURIComponent(expStatus.export.asset_id)}`,
              method: 'GET',
              timeoutMs: 15_000,
            }).catch(() => null);
            finishedMp4Url = fetchedAsset?.asset?.url;
          }
          if (!finishedMp4Url) {
            throw new Error('Crayo export completed without a downloadable .mp4 URL.');
          }
          break;
        }

        if (st === 'failed') {
          throw new Error(expStatus.export?.error || 'Crayo export render failed.');
        }
      }

      if (!finishedMp4Url) {
        throw new Error('Timed out waiting for Crayo export render to finish.');
      }

      await markJobCompleted({
        jobId: params.jobId,
        userId: params.user.id,
        outputMp4Url: finishedMp4Url,
      });
    } catch (err) {
      const errorMessage =
        err instanceof Error ? err.message : 'Crayo AI submission failed';
      await markJobFailedWithRefund({
        jobId: params.jobId,
        userId: params.user.id,
        errorMessage,
      });
    } finally {
      activeJobPollers.delete(params.jobId);
    }
  })();
}

export async function syncInFlightCrayoExportsForUser(user: User): Promise<void> {
  const apiKey = decryptSecret(user.crayoApiKeyEncrypted) || process.env.CRAYO_API_KEY;
  if (!apiKey) return;

  let baseUrl = DEFAULT_CRAYO_BASE_URL;
  try {
    baseUrl = normalizeCrayoBaseUrl(user.crayoBaseUrl);
  } catch {
    return;
  }

  const snap = getDbSnapshot();
  const staleRenderingJobs = snap.remixJobs.filter(
    (j) =>
      j.userId === user.id &&
      j.status === 'rendering' &&
      Boolean(j.crayoExportId) &&
      !activeJobPollers.has(j.id)
  );

  for (const job of staleRenderingJobs.slice(0, 5)) {
    try {
      const res = await crayoRequest<{
        success: boolean;
        export?: { status?: string; progress?: number; error?: string };
        asset?: { url?: string };
      }>({
        baseUrl,
        apiKey,
        path: `/v1/exports/${encodeURIComponent(job.crayoExportId!)}`,
        method: 'GET',
        timeoutMs: 8000,
      });

      const st = res.export?.status;
      if (st === 'completed' && res.asset?.url) {
        await markJobCompleted({
          jobId: job.id,
          userId: user.id,
          outputMp4Url: res.asset.url,
        });
      } else if (st === 'failed') {
        await markJobFailedWithRefund({
          jobId: job.id,
          userId: user.id,
          errorMessage: res.export?.error || 'Crayo export render failed.',
        });
      } else if (typeof res.export?.progress === 'number') {
        await updateJobState(job.id, (target) => {
          target.progress = Math.min(98, 72 + Math.round(res.export!.progress! * 0.26));
        });
      }
    } catch {
      // Non-fatal sync error; client will retry on next poll
    }
  }
}

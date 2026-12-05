import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  ArrowRight,
  CheckCircle2,
  Clock,
  Loader2,
  Lock,
  LogOut,
  Mail,
  RefreshCw,
  ShieldCheck,
  Wrench,
} from 'lucide-react';
import type { PublicMaintenanceStatus, PublicUser } from '../../shared/types';
import { api } from '../lib/api';
import { ClipfyLogo, SliceMascot3D } from './BrandMark';

function formatEtaRemaining(
  etaIso: string | null | undefined,
  nowMs: number
): { label: string; elapsed: boolean; localTimeLabel: string } | null {
  if (!etaIso) return null;
  const targetMs = Date.parse(etaIso);
  if (!Number.isFinite(targetMs)) return null;

  const localTimeLabel = new Intl.DateTimeFormat('en-US', {
    hour: 'numeric',
    minute: '2-digit',
    timeZoneName: 'short',
  }).format(new Date(targetMs));

  const diffMs = targetMs - nowMs;
  if (diffMs <= 0) {
    return {
      label: '00:00:00',
      elapsed: true,
      localTimeLabel,
    };
  }

  const totalSeconds = Math.floor(diffMs / 1000);
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;

  const hh = String(hours).padStart(2, '0');
  const mm = String(minutes).padStart(2, '0');
  const ss = String(seconds).padStart(2, '0');

  return {
    label: days > 0 ? `${days}d ${hh}:${mm}:${ss}` : `${hh}:${mm}:${ss}`,
    elapsed: false,
    localTimeLabel,
  };
}

function useLiveCountdown(etaIso: string | null | undefined) {
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    if (!etaIso) return;
    setNowMs(Date.now());
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(timer);
  }, [etaIso]);

  return useMemo(() => formatEtaRemaining(etaIso, nowMs), [etaIso, nowMs]);
}

interface MaintenanceBannerProps {
  status: PublicMaintenanceStatus;
}

export function MaintenanceBanner({ status }: MaintenanceBannerProps) {
  const eta = useLiveCountdown(status.etaIso);

  return (
    <div
      role="status"
      aria-live="polite"
      className="relative z-40 w-full bg-[#111113] border-b border-emerald-500/25 px-4 py-2 text-xs text-zinc-200"
    >
      <div className="max-w-6xl mx-auto flex flex-wrap items-center justify-center gap-x-3 gap-y-1.5 text-center">
        <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded bg-emerald-500/10 border border-emerald-500/25 text-[10px] font-semibold tracking-wider uppercase text-emerald-300 shrink-0">
          <Wrench className="w-3 h-3 text-emerald-400" strokeWidth={1.75} />
          <span>Studio Calibration</span>
        </span>
        <span className="text-zinc-200 leading-snug">{status.message}</span>
        {eta && (
          <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded bg-[#09090B] border border-zinc-800 text-[11px] font-code tabular-nums text-emerald-400 shrink-0">
            <Clock className="w-3 h-3 text-emerald-400" strokeWidth={1.75} />
            <span>{eta.elapsed ? 'Finalizing' : `ETA ${eta.label}`}</span>
          </span>
        )}
      </div>
    </div>
  );
}

interface AdminMaintenanceBypassBarProps {
  etaIso?: string | null;
  onOpenAdminConsole?: () => void;
}

export function AdminMaintenanceBypassBar({
  etaIso,
  onOpenAdminConsole,
}: AdminMaintenanceBypassBarProps) {
  const eta = useLiveCountdown(etaIso);

  return (
    <div
      role="status"
      aria-live="polite"
      className="relative z-50 w-full bg-[#111113] border-b border-emerald-500/30 px-4 py-1.5 text-xs text-zinc-200"
    >
      <div className="max-w-6xl mx-auto flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex items-center gap-2 min-w-0">
          <ShieldCheck className="w-3.5 h-3.5 text-emerald-400 shrink-0" strokeWidth={1.75} />
          <span className="font-medium text-emerald-300 truncate">
            Full Maintenance Lock Active — Admin Bypass
          </span>
          {eta && (
            <span className="hidden sm:inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#09090B] border border-zinc-800 text-[10px] font-code tabular-nums text-zinc-300 shrink-0">
              <Clock className="w-3 h-3 text-emerald-400" strokeWidth={1.75} />
              <span>{eta.elapsed ? 'ETA elapsed' : `ETA ${eta.label}`}</span>
            </span>
          )}
        </div>
        {onOpenAdminConsole && (
          <button
            type="button"
            onClick={onOpenAdminConsole}
            className="h-6 px-2.5 rounded-md bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-[11px] font-medium text-zinc-200 transition-colors cursor-pointer shrink-0"
          >
            Manage Lock
          </button>
        )}
      </div>
    </div>
  );
}

interface MaintenanceScreenProps {
  status: PublicMaintenanceStatus;
  signedInUser?: PublicUser | null;
  onOpenAdminSignIn: () => void;
  onSignOutNonAdmin?: () => void;
  onRefreshStatus?: () => void;
  refreshingStatus?: boolean;
}

export function MaintenanceScreen({
  status,
  signedInUser = null,
  onOpenAdminSignIn,
  onSignOutNonAdmin,
  onRefreshStatus,
  refreshingStatus = false,
}: MaintenanceScreenProps) {
  const eta = useLiveCountdown(status.etaIso);
  const [email, setEmail] = useState(signedInUser?.email || '');
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitSuccess, setSubmitSuccess] = useState<string | null>(null);

  async function handleNotifySubmit(e: React.FormEvent) {
    e.preventDefault();
    const clean = email.trim().toLowerCase();
    if (!clean || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(clean)) {
      setSubmitError('Enter a valid email address.');
      setSubmitSuccess(null);
      return;
    }

    setSubmitting(true);
    setSubmitError(null);
    setSubmitSuccess(null);
    try {
      const res = await api.subscribeMaintenanceNotify(clean);
      setSubmitSuccess(
        res.message || 'Subscribed. We will notify you when the studio reopens.'
      );
      setEmail(clean);
    } catch (err) {
      setSubmitError(
        err instanceof Error
          ? err.message
          : 'Unable to save notification request right now.'
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="relative min-h-screen bg-[#09090B] text-zinc-100 flex flex-col overflow-hidden">
      {/* Studio Spotlight & 3D Perspective Grid Backdrop */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 h-[520px] studio-spotlight"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 bottom-0 h-[44vh] opacity-40 overflow-hidden"
      >
        <div className="w-full h-full studio-perspective-grid" />
      </div>

      {/* Top Studio Header */}
      <header className="relative z-10 w-full border-b border-zinc-800/80 bg-[#09090B]/85 backdrop-blur-md">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-4">
          <ClipfyLogo size="sm" showStoryPopover={false} />
          <div className="flex items-center gap-2.5">
            {onRefreshStatus && (
              <button
                type="button"
                onClick={onRefreshStatus}
                disabled={refreshingStatus}
                className="h-8 px-3 rounded-lg bg-[#111113] hover:bg-zinc-900 border border-zinc-800 text-xs font-medium text-zinc-300 hover:text-zinc-100 inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 text-emerald-400 ${refreshingStatus ? 'animate-spin' : ''}`}
                  strokeWidth={1.75}
                />
                <span>Check Status</span>
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Main Centered Calibration Stage */}
      <main className="relative z-10 flex-1 flex items-center justify-center px-4 py-10 sm:py-14">
        <div className="w-full max-w-xl mx-auto flex flex-col items-center text-center">
          {/* SLICE 3D Mascot */}
          <div className="mb-5">
            <SliceMascot3D
              size="lg"
              mood="thinking"
              hideSpeechBubble={true}
            />
          </div>

          {/* Technical Status Badge */}
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-md bg-[#111113] border border-emerald-500/30 text-[11px] font-semibold tracking-[0.14em] uppercase text-emerald-400 mb-5">
            <Activity className="w-3.5 h-3.5 text-emerald-400" strokeWidth={1.75} />
            <span>SCHEDULED STUDIO CALIBRATION</span>
          </div>

          {/* Headline & Message */}
          <h1 className="text-2xl sm:text-4xl font-semibold tracking-tight text-zinc-50 max-w-lg">
            {status.headline}
          </h1>
          <p className="mt-3 text-sm sm:text-base text-zinc-400 leading-relaxed max-w-md">
            {status.message}
          </p>

          {/* Live Ticking ETA Countdown */}
          {eta && (
            <div className="mt-6 w-full max-w-sm rounded-xl bg-[#111113] border border-zinc-800 px-5 py-4 flex items-center justify-between gap-4 text-left">
              <div>
                <div className="text-[11px] font-medium uppercase tracking-wider text-zinc-500">
                  Estimated Reopen
                </div>
                <div className="mt-0.5 text-xs text-zinc-400">
                  {eta.elapsed
                    ? 'Finalizing verification checks'
                    : `Target ${eta.localTimeLabel}`}
                </div>
              </div>
              <div className="text-right shrink-0">
                <div className="text-lg sm:text-xl font-code font-semibold tabular-nums text-emerald-400">
                  {eta.elapsed ? 'SOON' : eta.label}
                </div>
              </div>
            </div>
          )}

          {/* 1-Field Reopen Notification Capture */}
          <div className="mt-7 w-full max-w-md rounded-xl bg-[#111113] border border-zinc-800 p-4 sm:p-5 text-left shadow-[inset_0_1px_0_0_rgba(255,255,255,0.04)]">
            <div className="flex items-center gap-2 text-xs font-medium text-zinc-200 mb-3">
              <Mail className="w-3.5 h-3.5 text-emerald-400 shrink-0" strokeWidth={1.75} />
              <span>Notify me when studio reopens</span>
            </div>
            <form onSubmit={handleNotifySubmit} className="flex flex-col sm:flex-row gap-2">
              <label htmlFor="maintenance-notify-email" className="sr-only">
                Email address
              </label>
              <input
                id="maintenance-notify-email"
                type="email"
                required
                value={email}
                onChange={(e) => {
                  setEmail(e.target.value);
                  if (submitError) setSubmitError(null);
                }}
                placeholder="creator@domain.com"
                disabled={submitting}
                className="flex-1 h-10 px-3.5 rounded-lg bg-[#09090B] border border-zinc-800 focus:border-emerald-500/60 focus:outline-none text-sm text-zinc-100 placeholder:text-zinc-600 disabled:opacity-50"
              />
              <button
                type="submit"
                disabled={submitting}
                className="h-10 px-4 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-[#09090B] text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50 shrink-0"
              >
                {submitting ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" strokeWidth={2} />
                    <span>Saving</span>
                  </>
                ) : (
                  <>
                    <span>Notify Me</span>
                    <ArrowRight className="w-3.5 h-3.5" strokeWidth={2} />
                  </>
                )}
              </button>
            </form>

            {submitError && (
              <p role="alert" className="mt-2.5 text-xs text-rose-400">
                {submitError}
              </p>
            )}
            {submitSuccess && (
              <p
                role="status"
                className="mt-2.5 inline-flex items-center gap-1.5 text-xs text-emerald-400"
              >
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" strokeWidth={2} />
                <span>{submitSuccess}</span>
              </p>
            )}
          </div>

          {/* Non-Admin Signed-In Notice (if signed in with non-admin creator account) */}
          {signedInUser && !signedInUser.is_admin && (
            <div className="mt-4 w-full max-w-md rounded-lg bg-[#111113]/80 border border-zinc-800/80 px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs text-zinc-400">
              <span className="truncate">
                Signed in as <span className="text-zinc-200">{signedInUser.email}</span> (paused during lock)
              </span>
              {onSignOutNonAdmin && (
                <button
                  type="button"
                  onClick={onSignOutNonAdmin}
                  className="inline-flex items-center gap-1 text-zinc-300 hover:text-zinc-100 font-medium cursor-pointer shrink-0"
                >
                  <LogOut className="w-3 h-3" strokeWidth={1.75} />
                  <span>Switch Account</span>
                </button>
              )}
            </div>
          )}
        </div>
      </main>

      {/* Subtle Footer */}
      <footer className="relative z-10 border-t border-zinc-800/70 bg-[#09090B]/90 px-4 py-4">
        <div className="max-w-5xl mx-auto flex flex-wrap items-center justify-between gap-3 text-xs text-zinc-500">
          <span>Clipfy Studio Operations — Tracked clips, briefs, and credits remain intact.</span>
          <button
            type="button"
            onClick={onOpenAdminSignIn}
            className="inline-flex items-center gap-1.5 text-zinc-400 hover:text-emerald-400 transition-colors cursor-pointer font-medium"
          >
            <Lock className="w-3 h-3" strokeWidth={1.75} />
            <span>Admin Studio Sign In</span>
          </button>
        </div>
      </footer>
    </div>
  );
}

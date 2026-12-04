import React, { useEffect, useState } from 'react';
import { CheckCircle2, Cookie, Loader2, Trash2, X } from 'lucide-react';
import type { PublicUser } from '../../shared/types';
import { api } from '../lib/api';
import { useToast } from './ui/ToastStack';

interface SessionStatusPayload {
  envCookieConfigured: boolean;
  envCookieStatus: string;
  personalStatus: string;
  personalSummary?: string;
  sharedBotStatus: string;
  sharedBotSummary?: string;
  hasActiveSession: boolean;
}

interface SettingsModalProps {
  open: boolean;
  user: PublicUser;
  onClose: () => void;
  onUserUpdated: (user: PublicUser) => void;
  onSessionStatusChanged?: (status: SessionStatusPayload) => void;
}

export function SettingsModal({
  open,
  user,
  onClose,
  onUserUpdated,
  onSessionStatusChanged,
}: SettingsModalProps) {
  const { pushToast } = useToast();
  const [rawCookies, setRawCookies] = useState('');
  const [saving, setSaving] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [loadingStatus, setLoadingStatus] = useState(false);
  const [sessionStatus, setSessionStatus] = useState<SessionStatusPayload | null>(null);
  const [feedback, setFeedback] = useState<{
    type: 'ok' | 'err';
    text: string;
  } | null>(null);

  useEffect(() => {
    if (!open) return;
    setFeedback(null);
    setLoadingStatus(true);
    api
      .getCrSessionStatus()
      .then((res) => {
        setSessionStatus(res);
        onSessionStatusChanged?.(res);
      })
      .catch(() => {})
      .finally(() => setLoadingStatus(false));
  }, [open, onSessionStatusChanged]);

  if (!open) return null;

  async function refreshStatus() {
    try {
      const res = await api.getCrSessionStatus();
      setSessionStatus(res);
      onSessionStatusChanged?.(res);
    } catch {
      // Ignore refresh failure
    }
  }

  async function handleSaveCookies(e: React.FormEvent) {
    e.preventDefault();
    setFeedback(null);
    setSaving(true);
    try {
      const res = await api.saveCrCookies(rawCookies);
      onUserUpdated(res.user);
      setRawCookies('');
      const ok = res.verificationStatus === 'active';
      setFeedback({ type: ok ? 'ok' : 'err', text: res.message });
      pushToast({
        kind: ok ? 'success' : 'error',
        title: ok ? 'Session Cookie Active' : 'Cookie Verification Failed',
        detail: res.message,
      });
      await refreshStatus();
    } catch (err) {
      const text = err instanceof Error ? err.message : 'Failed to save session cookie.';
      setFeedback({ type: 'err', text });
      pushToast({ kind: 'error', title: 'Session Error', detail: text });
    } finally {
      setSaving(false);
    }
  }

  async function handleClearCookies() {
    setFeedback(null);
    setClearing(true);
    try {
      const res = await api.clearCrCookies();
      onUserUpdated(res.user);
      const text = 'Cleared saved session cookie.';
      setFeedback({ type: 'ok', text });
      pushToast({ kind: 'info', title: 'Session Cleared', detail: text });
      await refreshStatus();
    } catch (err) {
      const text = err instanceof Error ? err.message : 'Failed to clear cookies.';
      setFeedback({ type: 'err', text });
    } finally {
      setClearing(false);
    }
  }

  const effectiveSummary =
    user.personalCrCookieSummary || sessionStatus?.sharedBotSummary || null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/80 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="session-cookie-modal-title"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-xl bg-[#111113] border border-white/[0.08] shadow-[inset_0_1px_0_0_rgba(255,255,255,0.06),0_24px_80px_rgba(0,0,0,0.85)] rounded-t-xl sm:rounded-xl p-5 sm:p-6 space-y-5 animate-studio-modal"
      >
        <div className="flex items-start justify-between gap-4">
          <div className="space-y-1">
            <h2
              id="session-cookie-modal-title"
              className="text-base sm:text-lg font-semibold tracking-tight text-zinc-100 flex items-center gap-2.5"
            >
              <span className="w-8 h-8 rounded-lg bg-zinc-900 border border-white/[0.08] flex items-center justify-center shrink-0 text-indigo-400">
                <Cookie className="w-4 h-4" strokeWidth={1.75} />
              </span>
              Content Rewards Session Cookie
            </h2>
            <p className="text-xs sm:text-sm text-zinc-400 leading-relaxed">
              Used automatically by the backend to bypass &ldquo;Join Campaign&rdquo; gates and read full campaign requirements and linked rule docs.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close session settings"
            className="w-8 h-8 rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800/80 flex items-center justify-center cursor-pointer transition-colors shrink-0"
          >
            <X className="w-4 h-4" strokeWidth={1.75} />
          </button>
        </div>

        {/* Status Grid */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="p-3.5 rounded-lg bg-[#09090B] border border-zinc-800 space-y-1">
            <div className="text-[11px] font-medium uppercase tracking-wider text-zinc-500">
              Server Env (<span className="font-code">CONTENTREWARDS_COOKIE</span>)
            </div>
            <div className="text-xs font-medium flex items-center gap-1.5">
              {loadingStatus ? (
                <span className="text-zinc-400">Checking...</span>
              ) : sessionStatus?.envCookieConfigured ? (
                <span
                  className={
                    sessionStatus.envCookieStatus === 'active'
                      ? 'text-emerald-400'
                      : 'text-amber-400'
                  }
                >
                  {sessionStatus.envCookieStatus === 'active'
                    ? 'Configured & Active'
                    : 'Configured (Expired / Check)'}
                </span>
              ) : (
                <span className="text-zinc-500">Not Set in Environment</span>
              )}
            </div>
          </div>

          <div className="p-3.5 rounded-lg bg-[#09090B] border border-zinc-800 space-y-1">
            <div className="text-[11px] font-medium uppercase tracking-wider text-zinc-500">
              Saved Session Cookie
            </div>
            <div className="text-xs font-medium">
              {user.personalCrStatus === 'connected' ||
              sessionStatus?.sharedBotStatus === 'active' ? (
                <span className="text-emerald-400 inline-flex items-center gap-1.5">
                  <CheckCircle2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                  Connected
                </span>
              ) : user.personalCrStatus === 'expired' ||
                sessionStatus?.sharedBotStatus === 'expired' ? (
                <span className="text-amber-400">Expired — Paste Fresh Cookie</span>
              ) : (
                <span className="text-zinc-500">Not Configured</span>
              )}
            </div>
          </div>
        </div>

        {effectiveSummary && (
          <div className="flex items-center justify-between gap-2 text-xs text-zinc-400 bg-[#09090B] px-3.5 py-2.5 rounded-lg border border-zinc-800">
            <span className="truncate font-code text-[11px]">
              Stored: {effectiveSummary}
            </span>
            <button
              type="button"
              onClick={handleClearCookies}
              disabled={clearing}
              className="text-rose-400 font-medium hover:text-rose-300 flex items-center gap-1 shrink-0 cursor-pointer disabled:opacity-50 transition-colors"
            >
              <Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} />
              {clearing ? 'Clearing...' : 'Clear'}
            </button>
          </div>
        )}

        {feedback && (
          <div
            role="status"
            className={`p-3 rounded-lg text-xs font-medium border ${
              feedback.type === 'ok'
                ? 'bg-emerald-500/10 border-emerald-500/20 text-emerald-400'
                : 'bg-rose-500/10 border-rose-500/20 text-rose-400 animate-shake'
            }`}
          >
            {feedback.text}
          </div>
        )}

        <form onSubmit={handleSaveCookies} className="space-y-4">
          <div className="space-y-1.5">
            <label
              htmlFor="cr-session-cookie-input"
              className="block text-xs font-medium text-zinc-300"
            >
              Paste Cookie-Editor JSON Export or Raw Cookie Header
            </label>
            <textarea
              id="cr-session-cookie-input"
              rows={4}
              value={rawCookies}
              onChange={(e) => setRawCookies(e.target.value)}
              placeholder='[{"name":"__Host-cr-access-token","value":"..."}] or __Host-cr-access-token=...; __Secure-cr-session=...'
              className="w-full px-3.5 py-2.5 rounded-lg bg-[#09090B] border border-zinc-800 focus:border-zinc-500 focus:outline-none text-xs font-code text-zinc-100 placeholder:text-zinc-600 transition-colors"
            />
          </div>

          <div className="flex items-center justify-end gap-2.5 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="h-9 px-4 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-xs font-medium text-zinc-300 hover:text-zinc-100 cursor-pointer transition-colors"
            >
              Close
            </button>
            <button
              type="submit"
              disabled={saving || !rawCookies.trim()}
              className="h-9 px-4 rounded-lg bg-zinc-100 hover:bg-white text-zinc-950 disabled:opacity-40 text-xs font-medium shadow-sm flex items-center gap-1.5 cursor-pointer transition-colors"
            >
              {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" strokeWidth={1.75} />}
              {saving ? 'Verifying...' : 'Verify & Save Cookie'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

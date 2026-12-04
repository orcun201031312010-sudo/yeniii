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
        title: ok ? 'Session Cookie Active!' : 'Cookie Verification Failed',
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
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-[#0B1020]/80 backdrop-blur-md"
      role="dialog"
      aria-modal="true"
      aria-labelledby="session-cookie-modal-title"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-xl bg-[#131B31] border-2 border-white/15 rounded-t-3xl sm:rounded-3xl p-5 sm:p-7 space-y-5 shadow-[0_24px_80px_rgba(0,0,0,0.85)] animate-pop"
      >
        <div className="flex items-start justify-between gap-4">
          <div className="space-y-1">
            <h2
              id="session-cookie-modal-title"
              className="font-display text-lg font-extrabold text-[#FAFAFA] flex items-center gap-2.5"
            >
              <span className="w-8 h-8 rounded-xl bg-[#22D3EE]/15 border border-[#22D3EE]/35 flex items-center justify-center shrink-0">
                <Cookie className="w-4 h-4 text-[#22D3EE]" />
              </span>
              Content Rewards Session Cookie 🍪
            </h2>
            <p className="text-xs sm:text-sm text-[#A1A1AA]">
              Used automatically by the backend to bypass &ldquo;Join Campaign&rdquo; gates and read full campaign requirements and linked rule docs.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close session settings"
            className="w-9 h-9 rounded-xl text-[#A1A1AA] hover:text-[#FAFAFA] hover:bg-white/10 flex items-center justify-center cursor-pointer transition-colors shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Status Grid */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="p-4 rounded-2xl bg-[#080D1A] border-2 border-white/10 space-y-1">
            <div className="text-[11px] font-bold uppercase tracking-wider text-[#A1A1AA]">
              Server Env (`CONTENTREWARDS_COOKIE`)
            </div>
            <div className="text-xs font-bold flex items-center gap-1.5">
              {loadingStatus ? (
                <span className="text-[#A1A1AA]">Checking...</span>
              ) : sessionStatus?.envCookieConfigured ? (
                <span
                  className={
                    sessionStatus.envCookieStatus === 'active'
                      ? 'text-[#34D399]'
                      : 'text-[#FBBF24]'
                  }
                >
                  {sessionStatus.envCookieStatus === 'active'
                    ? 'Configured & Active'
                    : 'Configured (Expired / Check)'}
                </span>
              ) : (
                <span className="text-[#71717A]">Not Set in Environment</span>
              )}
            </div>
          </div>

          <div className="p-4 rounded-2xl bg-[#080D1A] border-2 border-white/10 space-y-1">
            <div className="text-[11px] font-bold uppercase tracking-wider text-[#A1A1AA]">
              Saved Session Cookie
            </div>
            <div className="text-xs font-bold">
              {user.personalCrStatus === 'connected' ||
              sessionStatus?.sharedBotStatus === 'active' ? (
                <span className="text-[#34D399] inline-flex items-center gap-1.5">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  Connected
                </span>
              ) : user.personalCrStatus === 'expired' ||
                sessionStatus?.sharedBotStatus === 'expired' ? (
                <span className="text-[#FBBF24]">Expired — Paste Fresh Cookie</span>
              ) : (
                <span className="text-[#71717A]">Not Configured</span>
              )}
            </div>
          </div>
        </div>

        {effectiveSummary && (
          <div className="flex items-center justify-between gap-2 text-xs text-[#A1A1AA] bg-[#080D1A] px-3.5 py-2.5 rounded-2xl border-2 border-white/10">
            <span className="truncate font-mono-num">
              Stored: {effectiveSummary}
            </span>
            <button
              type="button"
              onClick={handleClearCookies}
              disabled={clearing}
              className="text-[#F43F5E] font-bold hover:underline flex items-center gap-1 shrink-0 cursor-pointer disabled:opacity-50"
            >
              <Trash2 className="w-3.5 h-3.5" />
              {clearing ? 'Clearing...' : 'Clear'}
            </button>
          </div>
        )}

        {feedback && (
          <div
            role="status"
            className={`p-3.5 rounded-2xl text-xs font-semibold border-2 ${
              feedback.type === 'ok'
                ? 'bg-[#34D399]/12 border-[#34D399]/40 text-[#34D399] animate-pop'
                : 'bg-[#F43F5E]/15 border-[#F43F5E]/40 text-[#FCA5A5] animate-shake'
            }`}
          >
            {feedback.text}
          </div>
        )}

        <form onSubmit={handleSaveCookies} className="space-y-4">
          <div className="space-y-1.5">
            <label
              htmlFor="cr-session-cookie-input"
              className="block text-xs font-bold text-[#CBD5E1]"
            >
              Paste Cookie-Editor JSON Export or Raw Cookie Header
            </label>
            <textarea
              id="cr-session-cookie-input"
              rows={4}
              value={rawCookies}
              onChange={(e) => setRawCookies(e.target.value)}
              placeholder='[{"name":"__Host-cr-access-token","value":"..."}] or __Host-cr-access-token=...; __Secure-cr-session=...'
              className="w-full px-3.5 py-2.5 rounded-2xl bg-[#080D1A] border-2 border-white/15 focus:border-[#22D3EE] focus:outline-none text-xs font-mono-num text-[#FAFAFA] placeholder:text-[#71717A]"
            />
          </div>

          <div className="flex items-center justify-end gap-3 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[44px] px-4 py-2 rounded-2xl btn-3d-surface text-xs font-bold text-[#FAFAFA] cursor-pointer"
            >
              Close
            </button>
            <button
              type="submit"
              disabled={saving || !rawCookies.trim()}
              className="min-h-[44px] px-5 py-2 rounded-2xl btn-3d-cyan disabled:opacity-50 text-xs sm:text-sm font-extrabold flex items-center gap-1.5 cursor-pointer"
            >
              {saving && <Loader2 className="w-4 h-4 animate-spin" />}
              {saving ? 'Verifying...' : 'Verify & Save Cookie'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

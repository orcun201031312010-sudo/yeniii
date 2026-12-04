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
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/75 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="session-cookie-modal-title"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-xl bg-[#121216] border border-white/15 rounded-t-2xl sm:rounded-2xl p-5 sm:p-6 space-y-5 shadow-[0_24px_80px_rgba(0,0,0,0.85)]"
      >
        <div className="flex items-start justify-between gap-4">
          <div className="space-y-1">
            <h2
              id="session-cookie-modal-title"
              className="text-base font-bold text-[#FAFAFA] flex items-center gap-2"
            >
              <Cookie className="w-4 h-4 text-[#06B6D4]" />
              Content Rewards Session Cookie
            </h2>
            <p className="text-xs text-[#A1A1AA]">
              Used automatically by the backend to bypass &ldquo;Join Campaign&rdquo; gates and read full campaign requirements and linked rule docs.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close session settings"
            className="p-2 rounded-lg text-[#A1A1AA] hover:text-[#FAFAFA] hover:bg-white/10 cursor-pointer transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Status Grid */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="p-3.5 rounded-lg bg-[#09090B] border border-white/10 space-y-1">
            <div className="text-[11px] font-medium uppercase tracking-wider text-[#71717A]">
              Server Env (`CONTENTREWARDS_COOKIE`)
            </div>
            <div className="text-xs font-semibold flex items-center gap-1.5">
              {loadingStatus ? (
                <span className="text-[#A1A1AA]">Checking...</span>
              ) : sessionStatus?.envCookieConfigured ? (
                <span
                  className={
                    sessionStatus.envCookieStatus === 'active'
                      ? 'text-[#10B981]'
                      : 'text-[#F59E0B]'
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

          <div className="p-3.5 rounded-lg bg-[#09090B] border border-white/10 space-y-1">
            <div className="text-[11px] font-medium uppercase tracking-wider text-[#71717A]">
              Saved Session Cookie
            </div>
            <div className="text-xs font-semibold">
              {user.personalCrStatus === 'connected' ||
              sessionStatus?.sharedBotStatus === 'active' ? (
                <span className="text-[#10B981] inline-flex items-center gap-1.5">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  Connected
                </span>
              ) : user.personalCrStatus === 'expired' ||
                sessionStatus?.sharedBotStatus === 'expired' ? (
                <span className="text-[#F59E0B]">Expired — Paste Fresh Cookie</span>
              ) : (
                <span className="text-[#71717A]">Not Configured</span>
              )}
            </div>
          </div>
        </div>

        {effectiveSummary && (
          <div className="flex items-center justify-between gap-2 text-xs text-[#A1A1AA] bg-[#09090B] px-3 py-2 rounded-lg border border-white/10">
            <span className="truncate font-mono-num">
              Stored: {effectiveSummary}
            </span>
            <button
              type="button"
              onClick={handleClearCookies}
              disabled={clearing}
              className="text-[#F43F5E] hover:underline flex items-center gap-1 shrink-0 cursor-pointer disabled:opacity-50"
            >
              <Trash2 className="w-3 h-3" />
              {clearing ? 'Clearing...' : 'Clear'}
            </button>
          </div>
        )}

        {feedback && (
          <div
            role="status"
            className={`p-3 rounded-lg text-xs border ${
              feedback.type === 'ok'
                ? 'bg-[#10B981]/10 border-[#10B981]/30 text-[#10B981]'
                : 'bg-[#F43F5E]/10 border-[#F43F5E]/30 text-[#F43F5E]'
            }`}
          >
            {feedback.text}
          </div>
        )}

        <form onSubmit={handleSaveCookies} className="space-y-3">
          <div className="space-y-1.5">
            <label
              htmlFor="cr-session-cookie-input"
              className="block text-xs font-medium text-[#A1A1AA]"
            >
              Paste Cookie-Editor JSON Export or Raw Cookie Header
            </label>
            <textarea
              id="cr-session-cookie-input"
              rows={4}
              value={rawCookies}
              onChange={(e) => setRawCookies(e.target.value)}
              placeholder='[{"name":"__Host-cr-access-token","value":"..."}] or __Host-cr-access-token=...; __Secure-cr-session=...'
              className="w-full px-3 py-2.5 rounded-lg bg-[#09090B] border border-white/10 focus:border-[#06B6D4] focus:outline-none text-xs font-mono-num text-[#FAFAFA]"
            />
          </div>

          <div className="flex items-center justify-end gap-2.5 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-lg bg-white/[0.04] hover:bg-white/[0.08] border border-white/10 text-xs font-medium text-[#FAFAFA] cursor-pointer"
            >
              Close
            </button>
            <button
              type="submit"
              disabled={saving || !rawCookies.trim()}
              className="px-4 py-2 rounded-lg bg-[#06B6D4] hover:bg-[#0891B2] disabled:opacity-50 text-[#09090B] text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
            >
              {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              {saving ? 'Verifying...' : 'Verify & Save Cookie'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Link2,
  Loader2,
  Lock,
  Mail,
  ShieldCheck,
  User,
  X,
} from 'lucide-react';
import type { PublicUser } from '../../shared/types';
import { api, setAuthToken } from '../lib/api';
import { clearStoredReferralCode, getStoredReferralCode } from '../lib/growthPack';
import { ClipfyLogo } from './BrandMark';

interface AuthScreenProps {
  initialError?: string | null;
  initialMode?: 'login' | 'register';
  pendingCampaignUrl?: string | null;
  isModal?: boolean;
  onClose?: () => void;
  onAuthenticated: (user: PublicUser) => void;
}

export function AuthScreen({
  initialError = null,
  initialMode = 'login',
  pendingCampaignUrl = null,
  isModal = false,
  onClose,
  onAuthenticated,
}: AuthScreenProps) {
  const [mode, setMode] = useState<'login' | 'register'>(initialMode);
  const [hasUsers, setHasUsers] = useState<boolean>(true);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(initialError);
  const [shakeKey, setShakeKey] = useState(0);

  useEffect(() => {
    setMode(initialMode);
  }, [initialMode]);

  useEffect(() => {
    setError(initialError);
  }, [initialError]);

  useEffect(() => {
    api
      .bootstrapStatus()
      .then((res) => setHasUsers(Boolean(res?.hasUsers)))
      .catch(() => setHasUsers(false));
  }, []);

  useEffect(() => {
    if (!isModal || !onClose) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isModal, onClose]);

  function triggerError(msg: string) {
    setError(msg);
    setShakeKey((k) => k + 1);
  }

  async function handleDemoAdmin() {
    setError(null);
    setLoading(true);
    try {
      const res = await api.demoAdminLogin();
      if (!res?.token || !res?.user?.id) {
        throw new Error('Instant sign-in did not return a valid session.');
      }
      setAuthToken(res.token);
      onAuthenticated(res.user);
    } catch (err) {
      setAuthToken(null);
      triggerError(
        err instanceof Error ? err.message : 'Instant sign-in failed.'
      );
    } finally {
      setLoading(false);
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const refCode = getStoredReferralCode() || undefined;
      const res =
        mode === 'register'
          ? await api.register({ name, email, password, referralCode: refCode, refCode })
          : await api.login({ email, password });
      if (!res?.token || !res?.user?.id) {
        throw new Error('Sign-in did not return a valid account.');
      }
      if (mode === 'register') {
        clearStoredReferralCode();
      }
      setAuthToken(res.token);
      onAuthenticated(res.user);
    } catch (err) {
      setAuthToken(null);
      triggerError(
        err instanceof Error ? err.message : 'Authentication failed.'
      );
    } finally {
      setLoading(false);
    }
  }

  const card = (
    <div
      onClick={(e) => e.stopPropagation()}
      className="animate-studio-modal w-full max-w-md rounded-xl bg-[#111113] border border-white/[0.08] shadow-[inset_0_1px_0_0_rgba(255,255,255,0.06),0_28px_80px_rgba(0,0,0,0.85)] p-6 sm:p-7 space-y-5"
    >
      <div className="flex items-start justify-between gap-4">
        <div className="space-y-3">
          <ClipfyLogo size="md" showStoryPopover={false} />
          <div className="space-y-1">
            <h2 className="text-lg font-semibold tracking-tight text-zinc-100">
              {mode === 'register' ? 'Create your Clipfy account' : 'Sign in to Clipfy'}
            </h2>
            <p className="text-xs text-zinc-400">
              Extract campaign rules and inspect the Top 5 matching clips.
            </p>
          </div>
        </div>

        {onClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label="Back to Home"
            className="h-8 w-8 flex items-center justify-center rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800/70 transition-colors cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" strokeWidth={1.75} />
          </button>
        )}
      </div>

      {pendingCampaignUrl && (
        <div className="p-3 rounded-lg bg-[#09090B] border border-zinc-800 text-xs space-y-1">
          <div className="flex items-center gap-1.5 font-medium text-zinc-200">
            <Link2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" strokeWidth={1.75} />
            <span>Campaign queued for analysis</span>
          </div>
          <div className="font-code text-[11px] truncate text-zinc-400">
            {pendingCampaignUrl}
          </div>
        </div>
      )}

      {!hasUsers && (
        <div className="p-3.5 rounded-lg bg-emerald-500/10 border border-emerald-500/20 space-y-3">
          <div className="flex items-start gap-2.5">
            <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" strokeWidth={1.75} />
            <div className="space-y-0.5">
              <p className="text-xs font-medium text-zinc-100">
                Fresh Workspace Ready
              </p>
              <p className="text-xs text-zinc-400">
                Initialize and enter directly as the workspace administrator.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleDemoAdmin}
            disabled={loading}
            className="w-full h-9 px-3.5 rounded-lg bg-zinc-100 hover:bg-white text-zinc-950 disabled:opacity-50 font-medium text-xs shadow-sm flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
          >
            <span>Open Workspace</span>
            <ArrowRight className="w-3.5 h-3.5" strokeWidth={1.75} />
          </button>
        </div>
      )}

      {/* Segmented Switch */}
      <div className="grid grid-cols-2 gap-1 p-1 bg-[#09090B] border border-zinc-800 rounded-lg">
        <button
          type="button"
          onClick={() => {
            setMode('login');
            setError(null);
          }}
          className={`h-8 text-xs font-medium rounded-md transition-colors cursor-pointer ${
            mode === 'login'
              ? 'bg-zinc-800 text-zinc-100'
              : 'text-zinc-400 hover:text-zinc-200'
          }`}
        >
          Sign In
        </button>
        <button
          type="button"
          onClick={() => {
            setMode('register');
            setError(null);
          }}
          className={`h-8 text-xs font-medium rounded-md transition-colors cursor-pointer ${
            mode === 'register'
              ? 'bg-zinc-800 text-zinc-100'
              : 'text-zinc-400 hover:text-zinc-200'
          }`}
        >
          Create Account
        </button>
      </div>

      <form onSubmit={handleSubmit} className="space-y-3.5" key={mode}>
        {mode === 'register' && (
          <div className="space-y-1.5">
            <label
              htmlFor="auth-name"
              className="block text-xs font-medium text-zinc-300"
            >
              Creator Name
            </label>
            <div className="relative">
              <User className="w-4 h-4 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" strokeWidth={1.75} />
              <input
                id="auth-name"
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Alex Rivera"
                className="w-full h-10 pl-9 pr-3 rounded-lg bg-[#09090B] border border-zinc-800 focus:border-zinc-500 focus:outline-none text-sm text-zinc-100 placeholder:text-zinc-600 transition-colors"
              />
            </div>
          </div>
        )}

        <div className="space-y-1.5">
          <label
            htmlFor="auth-email"
            className="block text-xs font-medium text-zinc-300"
          >
            Email Address
          </label>
          <div className="relative">
            <Mail className="w-4 h-4 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" strokeWidth={1.75} />
            <input
              id="auth-email"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@example.com"
              className="w-full h-10 pl-9 pr-3 rounded-lg bg-[#09090B] border border-zinc-800 focus:border-zinc-500 focus:outline-none text-sm text-zinc-100 placeholder:text-zinc-600 transition-colors"
            />
          </div>
        </div>

        <div className="space-y-1.5">
          <label
            htmlFor="auth-password"
            className="block text-xs font-medium text-zinc-300"
          >
            Password
          </label>
          <div className="relative">
            <Lock className="w-4 h-4 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" strokeWidth={1.75} />
            <input
              id="auth-password"
              type="password"
              required
              minLength={6}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Minimum 6 characters"
              className="w-full h-10 pl-9 pr-3 rounded-lg bg-[#09090B] border border-zinc-800 focus:border-zinc-500 focus:outline-none text-sm text-zinc-100 placeholder:text-zinc-600 transition-colors"
            />
          </div>
        </div>

        {error && (
          <div
            key={shakeKey}
            role="alert"
            className="animate-shake p-3 rounded-lg bg-rose-500/10 border border-rose-500/20 text-xs font-medium text-rose-400"
          >
            {error}
          </div>
        )}

        <button
          type="submit"
          disabled={loading}
          className="w-full h-10 px-4 rounded-lg bg-zinc-100 text-zinc-950 hover:bg-white disabled:opacity-50 font-medium text-sm flex items-center justify-center gap-2 shadow-sm transition-colors cursor-pointer"
        >
          {loading ? (
            <Loader2 className="w-4 h-4 animate-spin" strokeWidth={1.75} />
          ) : (
            <Lock className="w-4 h-4" strokeWidth={1.75} />
          )}
          <span>
            {loading
              ? 'Authenticating...'
              : mode === 'register'
              ? 'Create Account'
              : 'Sign In'}
          </span>
          {!loading && <ArrowRight className="w-4 h-4" strokeWidth={1.75} />}
        </button>
      </form>

      {onClose && (
        <div className="pt-1 text-center">
          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-zinc-400 hover:text-zinc-200 transition-colors cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" strokeWidth={1.75} />
            <span>Back to Home</span>
          </button>
        </div>
      )}
    </div>
  );

  if (isModal) {
    return (
      <div
        role="dialog"
        aria-modal="true"
        aria-label={mode === 'register' ? 'Create Account' : 'Sign In'}
        onClick={onClose}
        className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm"
      >
        {card}
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#09090B] text-zinc-100 flex items-center justify-center p-6">
      {card}
    </div>
  );
}

import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Loader2,
  Lock,
  Mail,
  ShieldCheck,
  User,
  X,
} from 'lucide-react';
import type { PublicUser } from '../../shared/types';
import { api, setAuthToken } from '../lib/api';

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
      const refCode = localStorage.getItem('clipfy_ref') || undefined;
      const res =
        mode === 'register'
          ? await api.register({ name, email, password, refCode })
          : await api.login({ email, password });
      if (!res?.token || !res?.user?.id) {
        throw new Error('Sign-in did not return a valid account.');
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
      className="animate-pop w-full max-w-md rounded-3xl bg-[#131B31] border-2 border-white/15 p-6 sm:p-8 space-y-5 shadow-[0_28px_90px_rgba(0,0,0,0.85)]"
    >
      <div className="flex items-start justify-between gap-4">
        <div className="space-y-1.5">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-2xl bg-[#22D3EE]/15 border-2 border-[#22D3EE]/40 flex items-center justify-center text-xl shrink-0">
              {mode === 'register' ? '🎉' : '👋'}
            </div>
            <div>
              <h2 className="font-display text-xl font-extrabold tracking-tight text-[#FAFAFA]">
                {mode === 'register'
                  ? 'Create your free Clipfy pass 🎉'
                  : 'Welcome back, Clipper! 👋'}
              </h2>
            </div>
          </div>
          <p className="text-xs text-[#CBD5E1] pt-0.5">
            Unlock campaign rules and find the Top 5 viral clips in seconds.
          </p>
        </div>

        {onClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label="Back to Home"
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-[#CBD5E1] hover:text-[#FAFAFA] hover:bg-white/10 transition-colors cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </div>

      {pendingCampaignUrl && (
        <div className="p-3.5 rounded-2xl bg-[#22D3EE]/10 border border-[#22D3EE]/35 text-xs space-y-1">
          <div className="font-bold text-[#FAFAFA]">
            🚀 Campaign ready for instant lookup
          </div>
          <div className="font-mono-num truncate text-[#22D3EE]">
            {pendingCampaignUrl}
          </div>
        </div>
      )}

      {!hasUsers && (
        <div className="p-4 rounded-2xl bg-[#34D399]/10 border-2 border-[#34D399]/35 space-y-3">
          <div className="flex items-start gap-2.5">
            <ShieldCheck className="w-4 h-4 text-[#34D399] shrink-0 mt-0.5" />
            <div className="space-y-0.5">
              <p className="text-xs font-bold text-[#FAFAFA]">
                Fresh Workspace Ready
              </p>
              <p className="text-xs text-[#CBD5E1]">
                Jump straight in as the workspace admin.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleDemoAdmin}
            disabled={loading}
            className="w-full min-h-[46px] py-2.5 px-4 rounded-2xl btn-3d-emerald disabled:opacity-50 font-extrabold text-xs flex items-center justify-center gap-2 cursor-pointer"
          >
            <span>Open Workspace</span>
            <ArrowRight className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Springy Tab Switch */}
      <div className="grid grid-cols-2 gap-1.5 p-1.5 bg-[#080D1A] border border-white/10 rounded-2xl">
        <button
          type="button"
          onClick={() => {
            setMode('login');
            setError(null);
          }}
          className={`min-h-[40px] py-2 text-xs font-bold rounded-xl transition-all duration-150 cursor-pointer ${
            mode === 'login'
              ? 'bg-[#22D3EE] text-[#0B1020] shadow-sm scale-[1.01]'
              : 'text-[#94A3B8] hover:text-[#FAFAFA]'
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
          className={`min-h-[40px] py-2 text-xs font-bold rounded-xl transition-all duration-150 cursor-pointer ${
            mode === 'register'
              ? 'bg-[#22D3EE] text-[#0B1020] shadow-sm scale-[1.01]'
              : 'text-[#94A3B8] hover:text-[#FAFAFA]'
          }`}
        >
          Sign Up Free
        </button>
      </div>

      <form onSubmit={handleSubmit} className="space-y-3.5 animate-pop" key={mode}>
        {mode === 'register' && (
          <div className="space-y-1.5">
            <label
              htmlFor="auth-name"
              className="block text-xs font-bold text-[#CBD5E1]"
            >
              Creator Name
            </label>
            <div className="relative">
              <User className="w-4 h-4 text-[#22D3EE] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                id="auth-name"
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Alex Rivera"
                className="w-full min-h-[46px] pl-10 pr-3.5 py-2 rounded-2xl bg-[#080D1A] border-2 border-white/10 focus:border-[#22D3EE] focus:outline-none text-sm text-[#FAFAFA] placeholder:text-[#64748B]"
              />
            </div>
          </div>
        )}

        <div className="space-y-1.5">
          <label
            htmlFor="auth-email"
            className="block text-xs font-bold text-[#CBD5E1]"
          >
            Email Address
          </label>
          <div className="relative">
            <Mail className="w-4 h-4 text-[#22D3EE] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              id="auth-email"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@example.com"
              className="w-full min-h-[46px] pl-10 pr-3.5 py-2 rounded-2xl bg-[#080D1A] border-2 border-white/10 focus:border-[#22D3EE] focus:outline-none text-sm text-[#FAFAFA] placeholder:text-[#64748B]"
            />
          </div>
        </div>

        <div className="space-y-1.5">
          <label
            htmlFor="auth-password"
            className="block text-xs font-bold text-[#CBD5E1]"
          >
            Password
          </label>
          <div className="relative">
            <Lock className="w-4 h-4 text-[#22D3EE] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              id="auth-password"
              type="password"
              required
              minLength={6}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Minimum 6 characters"
              className="w-full min-h-[46px] pl-10 pr-3.5 py-2 rounded-2xl bg-[#080D1A] border-2 border-white/10 focus:border-[#22D3EE] focus:outline-none text-sm text-[#FAFAFA] placeholder:text-[#64748B]"
            />
          </div>
        </div>

        {error && (
          <div
            key={shakeKey}
            role="alert"
            className="animate-shake p-3.5 rounded-2xl bg-[#F43F5E]/15 border-2 border-[#F43F5E]/40 text-xs font-semibold text-[#FDA4AF]"
          >
            {error}
          </div>
        )}

        <button
          type="submit"
          disabled={loading}
          className="w-full min-h-[48px] py-2.5 px-4 rounded-2xl btn-3d-cyan disabled:opacity-50 font-extrabold text-sm flex items-center justify-center gap-2 cursor-pointer"
        >
          {loading ? (
            <Loader2 className="w-4 h-4 animate-spin" />
          ) : (
            <Lock className="w-4 h-4" />
          )}
          <span>
            {loading
              ? 'Signing in...'
              : mode === 'register'
              ? 'Create Account'
              : 'Sign In'}
          </span>
          {!loading && <ArrowRight className="w-4 h-4" />}
        </button>
      </form>

      {onClose && (
        <div className="pt-1 text-center">
          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#94A3B8] hover:text-[#FAFAFA] transition-colors cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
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
    <div className="min-h-screen bg-[#0B1020] text-[#FAFAFA] flex items-center justify-center p-6">
      {card}
    </div>
  );
}

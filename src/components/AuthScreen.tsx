import React, { useEffect, useState } from 'react';
import { ArrowLeft, ArrowRight, Lock, ShieldCheck, X } from 'lucide-react';
import type { PublicUser } from '../../shared/types';
import { api, setAuthToken } from '../lib/api';
import {
  signInWithGooglePopup,
  signOutFirebase,
  syncUserProfileToFirestore,
} from '../lib/firebase';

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
      setError(err instanceof Error ? err.message : 'Instant sign-in failed.');
    } finally {
      setLoading(false);
    }
  }

  async function handleGoogleSignIn() {
    setError(null);
    setLoading(true);
    try {
      const googleRes = await signInWithGooglePopup();
      if (!googleRes?.idToken) {
        throw new Error('Google sign-in did not return an ID token.');
      }
      const exchanged = await api.exchangeFirebaseToken(googleRes.idToken);
      if (!exchanged?.token || !exchanged?.user?.id) {
        throw new Error('Google sign-in did not return a valid user profile.');
      }
      setAuthToken(exchanged.token);
      await syncUserProfileToFirestore(exchanged.user);
      onAuthenticated(exchanged.user);
    } catch (err) {
      setAuthToken(null);
      await signOutFirebase();
      setError(err instanceof Error ? err.message : 'Google sign-in failed.');
    } finally {
      setLoading(false);
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res =
        mode === 'register'
          ? await api.register({ name, email, password })
          : await api.login({ email, password });
      if (!res?.token || !res?.user?.id) {
        throw new Error('Sign-in did not return a valid account.');
      }
      setAuthToken(res.token);
      onAuthenticated(res.user);
    } catch (err) {
      setAuthToken(null);
      setError(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setLoading(false);
    }
  }

  const card = (
    <div
      onClick={(e) => e.stopPropagation()}
      className="w-full max-w-md rounded-2xl bg-[#111827] border border-white/15 p-6 sm:p-8 space-y-5 shadow-[0_24px_80px_rgba(0,0,0,0.85)]"
    >
      <div className="flex items-start justify-between gap-4">
        <div className="space-y-1.5">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-[#06B6D4]/15 border border-[#06B6D4]/30 flex items-center justify-center text-[#06B6D4] font-display font-bold text-sm">
              C
            </div>
            <h2 className="text-xl font-bold tracking-tight text-[#FAFAFA]">
              {mode === 'register' ? 'Create Your Clipfy Account' : 'Sign In to Clipfy'}
            </h2>
          </div>
          <p className="text-xs text-[#A1A1AA] pt-0.5">
            Extract exact Content Rewards rules and find the Top 5 highest-viewed matching clips.
          </p>
        </div>

        {onClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label="Back to Home"
            className="p-2 rounded-lg text-[#A1A1AA] hover:text-[#FAFAFA] hover:bg-white/10 transition-colors cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </div>

      {pendingCampaignUrl && (
        <div className="p-3 rounded-lg bg-[#06B6D4]/10 border border-[#06B6D4]/30 text-xs text-[#A5F3FC] space-y-1">
          <div className="font-semibold text-[#FAFAFA]">
            Campaign queued for instant analysis
          </div>
          <div className="font-mono-num truncate text-[#06B6D4]">
            {pendingCampaignUrl}
          </div>
        </div>
      )}

      {!hasUsers && (
          <div className="p-4 rounded-xl bg-[#06B6D4]/10 border border-[#06B6D4]/25 space-y-3">
            <div className="flex items-start gap-2.5">
              <ShieldCheck className="w-4 h-4 text-[#06B6D4] shrink-0 mt-0.5" />
              <div className="space-y-0.5">
                <p className="text-xs font-semibold text-[#FAFAFA]">
                  Fresh Workspace Ready
                </p>
                <p className="text-xs text-[#A1A1AA]">
                  Enter immediately as the primary workspace admin.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={handleDemoAdmin}
              disabled={loading}
              className="w-full py-2.5 px-4 rounded-lg bg-[#06B6D4] hover:bg-[#0891B2] disabled:opacity-50 text-[#09090B] font-semibold text-xs transition-colors flex items-center justify-center gap-2 cursor-pointer"
            >
              Open Workspace
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        <button
          type="button"
          onClick={handleGoogleSignIn}
          disabled={loading}
          className="w-full py-2.5 px-4 rounded-lg bg-white/[0.05] hover:bg-white/[0.09] border border-white/10 text-[#FAFAFA] font-medium text-xs transition-colors flex items-center justify-center gap-2.5 cursor-pointer"
        >
          <svg className="w-4 h-4" viewBox="0 0 24 24" aria-hidden="true">
            <path
              fill="#4285F4"
              d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
            />
            <path
              fill="#34A853"
              d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
            />
            <path
              fill="#FBBC05"
              d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
            />
            <path
              fill="#EA4335"
              d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
            />
          </svg>
          Continue with Google
        </button>

        <div className="relative flex items-center py-0.5">
          <div className="flex-grow border-t border-white/10" />
          <span className="shrink-0 mx-3 text-[11px] text-[#71717A]">or email</span>
          <div className="flex-grow border-t border-white/10" />
        </div>

        <div className="grid grid-cols-2 gap-1 p-1 bg-[#09090B] border border-white/10 rounded-lg">
          <button
            type="button"
            onClick={() => {
              setMode('login');
              setError(null);
            }}
            className={`py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
              mode === 'login'
                ? 'bg-white/10 text-[#FAFAFA]'
                : 'text-[#A1A1AA] hover:text-[#FAFAFA]'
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
            className={`py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
              mode === 'register'
                ? 'bg-white/10 text-[#FAFAFA]'
                : 'text-[#A1A1AA] hover:text-[#FAFAFA]'
            }`}
          >
            Create Account
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3.5">
          {mode === 'register' && (
            <div className="space-y-1">
              <label htmlFor="auth-name" className="block text-xs font-medium text-[#A1A1AA]">
                Name
              </label>
              <input
                id="auth-name"
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Alex Rivera"
                className="w-full px-3.5 py-2 rounded-lg bg-[#09090B] border border-white/10 focus:border-[#06B6D4] focus:outline-none text-sm text-[#FAFAFA]"
              />
            </div>
          )}

          <div className="space-y-1">
            <label htmlFor="auth-email" className="block text-xs font-medium text-[#A1A1AA]">
              Email Address
            </label>
            <input
              id="auth-email"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@example.com"
              className="w-full px-3.5 py-2 rounded-lg bg-[#09090B] border border-white/10 focus:border-[#06B6D4] focus:outline-none text-sm text-[#FAFAFA]"
            />
          </div>

          <div className="space-y-1">
            <label htmlFor="auth-password" className="block text-xs font-medium text-[#A1A1AA]">
              Password
            </label>
            <input
              id="auth-password"
              type="password"
              required
              minLength={6}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Minimum 6 characters"
              className="w-full px-3.5 py-2 rounded-lg bg-[#09090B] border border-white/10 focus:border-[#06B6D4] focus:outline-none text-sm text-[#FAFAFA]"
            />
          </div>

          {error && (
            <div
              role="alert"
              className="p-3 rounded-lg bg-[#F43F5E]/10 border border-[#F43F5E]/30 text-xs text-[#F43F5E]"
            >
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="w-full py-2.5 px-4 rounded-lg bg-[#06B6D4] hover:bg-[#0891B2] disabled:opacity-50 text-[#09090B] font-semibold text-sm transition-colors flex items-center justify-center gap-2 cursor-pointer"
          >
            <Lock className="w-3.5 h-3.5" />
            {loading
              ? 'Signing in...'
              : mode === 'register'
              ? 'Create Account'
              : 'Sign In'}
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </form>

        {onClose && (
          <div className="pt-1 text-center">
            <button
              type="button"
              onClick={onClose}
              className="inline-flex items-center gap-1.5 text-xs text-[#A1A1AA] hover:text-[#FAFAFA] transition-colors cursor-pointer"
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
        className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm"
      >
        {card}
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#090D16] text-[#FAFAFA] flex items-center justify-center p-6">
      {card}
    </div>
  );
}

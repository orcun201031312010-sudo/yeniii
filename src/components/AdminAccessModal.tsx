import React, { useEffect, useState } from 'react';
import { Loader2, Lock, Mail, Shield, X } from 'lucide-react';
import type { PublicUser } from '../../shared/types';
import { api, setAuthToken } from '../lib/api';

interface AdminAccessModalProps {
  open: boolean;
  onClose: () => void;
  onAuthenticatedAdmin: (user: PublicUser) => void;
}

export function AdminAccessModal({
  open,
  onClose,
  onAuthenticatedAdmin,
}: AdminAccessModalProps) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [shakeKey, setShakeKey] = useState(0);

  useEffect(() => {
    if (open) {
      setError(null);
      setPassword('');
    }
  }, [open]);

  if (!open) return null;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await api.login({ email, password });
      if (!res?.token || !res?.user?.id) {
        throw new Error('Authentication did not return a valid session.');
      }
      if (!res.user.is_admin && !res.user.isModerator) {
        throw new Error('This account does not have administrator privileges.');
      }
      setAuthToken(res.token);
      onAuthenticatedAdmin(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Admin sign-in failed.');
      setShakeKey((k) => k + 1);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="admin-access-title"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="animate-studio-modal w-full max-w-md bg-[#111113] border border-white/[0.08] shadow-[inset_0_1px_0_0_rgba(255,255,255,0.06),0_24px_80px_rgba(0,0,0,0.85)] rounded-xl p-6 space-y-5"
      >
        <div className="flex items-start justify-between gap-4">
          <div className="space-y-1">
            <h2
              id="admin-access-title"
              className="text-base sm:text-lg font-semibold tracking-tight text-zinc-100 flex items-center gap-2.5"
            >
              <span className="w-8 h-8 rounded-lg bg-zinc-900 border border-white/[0.08] flex items-center justify-center text-indigo-400">
                <Shield className="w-4 h-4" strokeWidth={1.75} />
              </span>
              <span>Admin Access</span>
            </h2>
            <p className="text-xs text-zinc-400 leading-relaxed">
              Sign in with your administrator credentials to unlock full system management.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close admin sign in"
            className="w-8 h-8 flex items-center justify-center rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800/80 cursor-pointer transition-colors"
          >
            <X className="w-4 h-4" strokeWidth={1.75} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3.5">
          <div className="space-y-1.5">
            <label htmlFor="admin-login-email" className="block text-xs font-medium text-zinc-300">
              Admin Email
            </label>
            <div className="relative">
              <Mail className="w-4 h-4 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" strokeWidth={1.75} />
              <input
                id="admin-login-email"
                type="email"
                required
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="admin@domain.com"
                className="w-full h-10 pl-9 pr-3.5 rounded-lg bg-[#09090B] border border-zinc-800 focus:border-zinc-500 focus:outline-none text-sm text-zinc-100 placeholder:text-zinc-600 transition-colors"
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="admin-login-password" className="block text-xs font-medium text-zinc-300">
              Password
            </label>
            <div className="relative">
              <Lock className="w-4 h-4 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" strokeWidth={1.75} />
              <input
                id="admin-login-password"
                type="password"
                required
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Enter password"
                className="w-full h-10 pl-9 pr-3.5 rounded-lg bg-[#09090B] border border-zinc-800 focus:border-zinc-500 focus:outline-none text-sm text-zinc-100 placeholder:text-zinc-600 transition-colors"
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

          <div className="flex items-center justify-end gap-2.5 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="h-9 px-4 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-xs font-medium text-zinc-300 hover:text-zinc-100 cursor-pointer transition-colors"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={loading}
              className="h-9 px-4 rounded-lg bg-zinc-100 hover:bg-white text-zinc-950 disabled:opacity-40 text-xs font-medium shadow-sm flex items-center gap-1.5 cursor-pointer transition-colors"
            >
              {loading ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" strokeWidth={1.75} />
              ) : (
                <Lock className="w-3.5 h-3.5" strokeWidth={1.75} />
              )}
              {loading ? 'Signing in...' : 'Open Admin Console'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

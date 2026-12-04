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
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="admin-access-title"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="animate-pop w-full max-w-md bg-[#131B31] border-2 border-white/15 rounded-3xl p-6 sm:p-7 space-y-5 shadow-[0_24px_80px_rgba(0,0,0,0.85)]"
      >
        <div className="flex items-start justify-between gap-4">
          <div className="space-y-1">
            <h2
              id="admin-access-title"
              className="font-display text-lg font-extrabold text-[#FAFAFA] flex items-center gap-2"
            >
              <span className="w-8 h-8 rounded-xl bg-[#22D3EE]/15 border border-[#22D3EE]/35 flex items-center justify-center text-[#22D3EE]">
                <Shield className="w-4 h-4" />
              </span>
              <span>Admin Access 🔐</span>
            </h2>
            <p className="text-xs text-[#CBD5E1]">
              Sign in with your administrator credentials to unlock full system management.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close admin sign in"
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-[#CBD5E1] hover:text-[#FAFAFA] hover:bg-white/10 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3.5">
          <div className="space-y-1.5">
            <label htmlFor="admin-login-email" className="block text-xs font-bold text-[#CBD5E1]">
              Admin Email
            </label>
            <div className="relative">
              <Mail className="w-4 h-4 text-[#22D3EE] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                id="admin-login-email"
                type="email"
                required
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="admin@domain.com"
                className="w-full min-h-[46px] pl-10 pr-3.5 py-2 rounded-2xl bg-[#080D1A] border-2 border-white/10 focus:border-[#22D3EE] focus:outline-none text-sm text-[#FAFAFA]"
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="admin-login-password" className="block text-xs font-bold text-[#CBD5E1]">
              Password
            </label>
            <div className="relative">
              <Lock className="w-4 h-4 text-[#22D3EE] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                id="admin-login-password"
                type="password"
                required
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Enter password"
                className="w-full min-h-[46px] pl-10 pr-3.5 py-2 rounded-2xl bg-[#080D1A] border-2 border-white/10 focus:border-[#22D3EE] focus:outline-none text-sm text-[#FAFAFA]"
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

          <div className="flex items-center justify-end gap-2.5 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[44px] px-4 py-2 rounded-2xl btn-3d-surface text-xs font-bold cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={loading}
              className="min-h-[44px] px-5 py-2 rounded-2xl btn-3d-cyan disabled:opacity-50 text-xs font-extrabold flex items-center gap-1.5 cursor-pointer"
            >
              {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Lock className="w-4 h-4" />}
              {loading ? 'Signing in...' : 'Open Admin Console'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

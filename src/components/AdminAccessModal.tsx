import React, { useEffect, useState } from 'react';
import { Loader2, Lock, Shield, X } from 'lucide-react';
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
        className="w-full max-w-md bg-[#121216] border border-white/15 rounded-2xl p-6 space-y-5 shadow-[0_24px_80px_rgba(0,0,0,0.85)]"
      >
        <div className="flex items-start justify-between gap-4">
          <div className="space-y-1">
            <h2
              id="admin-access-title"
              className="text-base font-bold text-[#FAFAFA] flex items-center gap-2"
            >
              <Shield className="w-4 h-4 text-[#06B6D4]" />
              Administrator Sign In
            </h2>
            <p className="text-xs text-[#A1A1AA]">
              Sign in with your administrator credentials to unlock full system management.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close admin sign in"
            className="p-2 rounded-lg text-[#A1A1AA] hover:text-[#FAFAFA] hover:bg-white/10 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3.5">
          <div className="space-y-1">
            <label htmlFor="admin-login-email" className="block text-xs font-medium text-[#A1A1AA]">
              Admin Email
            </label>
            <input
              id="admin-login-email"
              type="email"
              required
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="admin@domain.com"
              className="w-full px-3.5 py-2 rounded-lg bg-[#09090B] border border-white/10 focus:border-[#06B6D4] focus:outline-none text-sm text-[#FAFAFA]"
            />
          </div>

          <div className="space-y-1">
            <label htmlFor="admin-login-password" className="block text-xs font-medium text-[#A1A1AA]">
              Password
            </label>
            <input
              id="admin-login-password"
              type="password"
              required
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Enter password"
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

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-lg bg-white/[0.04] hover:bg-white/[0.08] border border-white/10 text-xs font-medium text-[#FAFAFA] cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={loading}
              className="px-4 py-2 rounded-lg bg-[#06B6D4] hover:bg-[#0891B2] disabled:opacity-50 text-[#09090B] text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
            >
              {loading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Lock className="w-3.5 h-3.5" />}
              {loading ? 'Signing in...' : 'Open Admin Console'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

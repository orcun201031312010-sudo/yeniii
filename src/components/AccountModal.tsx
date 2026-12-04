import React, { useEffect, useState } from 'react';
import {
  Award,
  Calendar,
  Check,
  CheckCircle2,
  Clock,
  CreditCard,
  Crown,
  Gift,
  Key,
  Lock,
  Receipt,
  ShieldCheck,
  Sparkles,
  User,
  X,
  Zap,
} from 'lucide-react';
import type { BillingReceipt, PublicUser } from '../../shared/types';
import { api } from '../lib/api';
import { useToast } from './ui/ToastStack';

interface AccountModalProps {
  open: boolean;
  user: PublicUser;
  onClose: () => void;
  onUserUpdated: (user: PublicUser) => void;
  onOpenUpgrade: () => void;
  onOpenReferral: () => void;
}

type TabType = 'profile' | 'billing' | 'security';

export function AccountModal({
  open,
  user,
  onClose,
  onUserUpdated,
  onOpenUpgrade,
  onOpenReferral,
}: AccountModalProps) {
  const { pushToast } = useToast();
  const [activeTab, setActiveTab] = useState<TabType>('profile');

  // Profile form state
  const [name, setName] = useState(user.name || '');
  const [handle, setHandle] = useState(user.handle || '');
  const [showOnLeaderboard, setShowOnLeaderboard] = useState(
    user.showOnLeaderboard !== false
  );
  const [savingProfile, setSavingProfile] = useState(false);

  // Password form state
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [updatingPassword, setUpdatingPassword] = useState(false);

  // Billing history
  const [receipts, setReceipts] = useState<BillingReceipt[]>(user.receipts || []);
  const [loadingReceipts, setLoadingReceipts] = useState(false);

  useEffect(() => {
    if (open) {
      setName(user.name || '');
      setHandle(user.handle || '');
      setShowOnLeaderboard(user.showOnLeaderboard !== false);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      loadBillingHistory();
    }
  }, [open, user]);

  async function loadBillingHistory() {
    setLoadingReceipts(true);
    try {
      const res = await api.getBillingHistory();
      if (Array.isArray(res.receipts)) {
        setReceipts(res.receipts);
      }
    } catch {
      // Keep existing receipts from user object
    } finally {
      setLoadingReceipts(false);
    }
  }

  if (!open) return null;

  const isPro = user.planTier === 'pro';
  const referredCount = user.referredCount || 0;
  const progressPercent = Math.min(100, Math.round((referredCount / 3) * 100));

  async function handleSaveProfile(e: React.FormEvent) {
    e.preventDefault();
    setSavingProfile(true);
    try {
      const res = await api.updateProfile({
        name,
        handle,
        showOnLeaderboard,
      });
      if (res?.user) {
        onUserUpdated(res.user);
      }
      pushToast({
        kind: 'success',
        title: 'Profile Updated! ✨',
        detail: 'Your public clipper identity has been saved.',
      });
    } catch (err) {
      pushToast({
        kind: 'error',
        title: 'Update Failed',
        detail: err instanceof Error ? err.message : 'Could not save profile.',
      });
    } finally {
      setSavingProfile(false);
    }
  }

  async function handleUpdatePassword(e: React.FormEvent) {
    e.preventDefault();
    if (newPassword.length < 6) {
      pushToast({
        kind: 'error',
        title: 'Password Too Short',
        detail: 'New password must be at least 6 characters.',
      });
      return;
    }
    if (newPassword !== confirmPassword) {
      pushToast({
        kind: 'error',
        title: 'Passwords Do Not Match',
        detail: 'Please confirm your new password accurately.',
      });
      return;
    }

    setUpdatingPassword(true);
    try {
      const res = await api.updatePassword({
        currentPassword,
        newPassword,
      });
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      pushToast({
        kind: 'success',
        title: 'Password Changed 🔒',
        detail: res.message || 'Your account password has been updated securely.',
      });
    } catch (err) {
      pushToast({
        kind: 'error',
        title: 'Update Failed',
        detail: err instanceof Error ? err.message : 'Could not update password.',
      });
    } finally {
      setUpdatingPassword(false);
    }
  }

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-3 sm:p-4 backdrop-blur-md animate-fade-in"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="relative w-full max-w-xl max-h-[90vh] overflow-y-auto rounded-3xl border-2 border-white/15 bg-[#0B1020] p-5 sm:p-7 text-white shadow-2xl shadow-cyan-500/10"
      >
        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          className="absolute right-4 top-4 rounded-full bg-white/5 p-2 text-white/70 transition hover:bg-white/10 hover:text-white cursor-pointer"
        >
          <X className="h-5 w-5" />
        </button>

        {/* Header User Pill */}
        <div className="flex items-center gap-3.5 pb-4 border-b border-white/10">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br from-[#22D3EE] to-[#0891B2] text-slate-950 font-extrabold text-xl shadow-lg shadow-cyan-500/20">
            {user.name ? user.name.charAt(0).toUpperCase() : 'C'}
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-lg font-bold tracking-tight text-white">
                {user.name || 'Clipper'}
              </h2>
              {isPro ? (
                <span className="rounded-full bg-[#34D399]/15 border border-[#34D399]/30 px-2 py-0.5 text-[10px] font-extrabold text-[#34D399] inline-flex items-center gap-1">
                  <Crown className="w-3 h-3 text-[#FBBF24]" />
                  <span>PRO CREATOR</span>
                </span>
              ) : (
                <span className="rounded-full bg-white/10 px-2 py-0.5 text-[10px] font-bold text-slate-300">
                  FREE PASS
                </span>
              )}
            </div>
            <p className="text-xs text-slate-400 font-mono-num">{user.email}</p>
          </div>
        </div>

        {/* Tab Switcher */}
        <div className="mt-5 flex gap-2 border-b border-white/10 pb-3">
          <button
            type="button"
            onClick={() => setActiveTab('profile')}
            className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
              activeTab === 'profile'
                ? 'bg-[#22D3EE] text-[#0B1020] shadow-md'
                : 'bg-white/5 text-slate-300 hover:bg-white/10'
            }`}
          >
            👤 Clipper Profile
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('billing')}
            className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
              activeTab === 'billing'
                ? 'bg-[#FBBF24] text-[#0B1020] shadow-md'
                : 'bg-white/5 text-slate-300 hover:bg-white/10'
            }`}
          >
            👑 Plan &amp; Billing
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('security')}
            className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
              activeTab === 'security'
                ? 'bg-[#A78BFA] text-[#0B1020] shadow-md'
                : 'bg-white/5 text-slate-300 hover:bg-white/10'
            }`}
          >
            🔒 Security
          </button>
        </div>

        {/* TAB 1: Profile & Handle */}
        {activeTab === 'profile' && (
          <form onSubmit={handleSaveProfile} className="mt-5 space-y-4">
            <div>
              <label className="block text-xs font-bold text-slate-300 mb-1.5">
                Display Name
              </label>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Your creator or clipping name"
                className="w-full rounded-2xl border-2 border-white/10 bg-[#080D1A] px-4 py-2.5 text-xs text-white focus:border-[#22D3EE] focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-300 mb-1.5">
                Public Clipper Handle
              </label>
              <div className="relative">
                <span className="absolute left-4 top-1/2 -translate-y-1/2 text-cyan-400 font-bold text-sm">
                  @
                </span>
                <input
                  type="text"
                  value={handle.replace(/^@/, '')}
                  onChange={(e) => setHandle(e.target.value)}
                  placeholder="viral_clipping_pro"
                  className="w-full rounded-2xl border-2 border-white/10 bg-[#080D1A] pl-8 pr-4 py-2.5 text-xs text-white focus:border-[#22D3EE] focus:outline-none font-mono-num"
                />
              </div>
              <p className="mt-1 text-[11px] text-slate-400">
                This handle is displayed on the Weekly Community Leaderboard when opted in.
              </p>
            </div>

            <div className="flex items-center justify-between rounded-2xl border border-white/10 bg-white/[0.02] p-3.5">
              <div className="flex items-center gap-2.5">
                <Award className="h-5 w-5 text-amber-400 shrink-0" />
                <div>
                  <span className="text-xs font-bold text-slate-200 block">
                    Show on Weekly Leaderboard
                  </span>
                  <span className="text-[11px] text-slate-400">
                    Display your rank and verified views to other clippers.
                  </span>
                </div>
              </div>
              <label className="relative inline-flex cursor-pointer items-center">
                <input
                  type="checkbox"
                  checked={showOnLeaderboard}
                  onChange={(e) => setShowOnLeaderboard(e.target.checked)}
                  className="peer sr-only"
                />
                <div className="peer h-6 w-11 rounded-full bg-white/10 after:absolute after:left-[2px] after:top-[2px] after:h-5 after:w-5 after:rounded-full after:bg-white after:transition-all after:content-[''] peer-checked:bg-gradient-to-r peer-checked:from-cyan-400 peer-checked:to-blue-500 peer-checked:after:translate-x-full" />
              </label>
            </div>

            <div className="pt-2 flex justify-end">
              <button
                type="submit"
                disabled={savingProfile}
                className="px-6 py-2.5 rounded-xl btn-3d-cyan text-xs font-extrabold cursor-pointer disabled:opacity-50 inline-flex items-center gap-2"
              >
                <Check className="w-4 h-4" />
                <span>{savingProfile ? 'Saving...' : 'Save Profile'}</span>
              </button>
            </div>
          </form>
        )}

        {/* TAB 2: Plan, Quota & Billing */}
        {activeTab === 'billing' && (
          <div className="mt-5 space-y-5">
            {/* Plan Card */}
            <div className="rounded-2xl border-2 border-white/15 bg-white/[0.03] p-4 relative overflow-hidden">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <span className="text-xs text-slate-400 font-semibold uppercase tracking-wider block">
                    Your Current Tier
                  </span>
                  <div className="flex items-center gap-2 mt-1">
                    <h3 className="text-lg font-extrabold text-white">
                      {isPro ? '👑 Clipfy Pro Creator' : '⚡ Free Starter Pass'}
                    </h3>
                  </div>
                  <p className="text-xs text-slate-300 mt-1">
                    {isPro
                      ? 'Unlimited campaign rule unlocks, AI Hook Studios, Rejection Shield audits, and priority radar.'
                      : '3 daily campaign unlocks and 10 welcome credits. Upgrade to unlock unlimited access.'}
                  </p>
                </div>

                {!isPro && (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenUpgrade();
                    }}
                    className="shrink-0 px-4 py-2 rounded-xl bg-gradient-to-r from-amber-400 to-orange-500 text-slate-950 text-xs font-extrabold shadow-md hover:scale-105 transition-transform cursor-pointer"
                  >
                    Upgrade 50% Off 🚀
                  </button>
                )}
              </div>

              {/* Referral Progress */}
              <div className="mt-4 pt-4 border-t border-white/10">
                <div className="flex items-center justify-between text-xs font-semibold">
                  <span className="text-slate-300 flex items-center gap-1.5">
                    <Gift className="w-3.5 h-3.5 text-amber-400" />
                    <span>Free Pro via Referrals</span>
                  </span>
                  <span className="text-amber-400 font-bold">
                    {referredCount} / 3 Invited
                  </span>
                </div>
                <div className="mt-2 h-2.5 w-full overflow-hidden rounded-full bg-white/10">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-amber-400 to-emerald-400 transition-all duration-500"
                    style={{ width: `${progressPercent}%` }}
                  />
                </div>
                <div className="mt-2 flex items-center justify-between text-[11px] text-slate-400">
                  <span>Invite 3 fellow clippers to unlock Pro free forever</span>
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenReferral();
                    }}
                    className="text-cyan-400 hover:underline font-bold cursor-pointer"
                  >
                    Open Referral Card &rarr;
                  </button>
                </div>
              </div>
            </div>

            {/* Receipt History */}
            <div>
              <h4 className="text-xs font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1.5 mb-2.5">
                <Receipt className="w-3.5 h-3.5 text-cyan-400" />
                <span>Billing Receipt History</span>
              </h4>

              <div className="space-y-2 max-h-44 overflow-y-auto pr-1">
                {loadingReceipts ? (
                  <p className="text-xs text-slate-500 py-3 text-center">
                    Loading receipts...
                  </p>
                ) : receipts.length > 0 ? (
                  receipts.map((rcpt) => (
                    <div
                      key={rcpt.id}
                      className="flex items-center justify-between rounded-xl border border-white/10 bg-white/[0.02] px-3.5 py-2.5 text-xs"
                    >
                      <div className="flex items-center gap-2.5">
                        <div className="h-8 w-8 rounded-lg bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-center text-emerald-400">
                          <CheckCircle2 className="w-4 h-4" />
                        </div>
                        <div>
                          <div className="font-bold text-white">{rcpt.plan}</div>
                          <div className="text-[11px] text-slate-400 font-mono-num">
                            {new Date(rcpt.createdAt).toLocaleDateString()} &bull; ID: {rcpt.id}
                          </div>
                        </div>
                      </div>
                      <div className="text-right">
                        <div className="font-mono-num font-bold text-emerald-400">
                          ${rcpt.amount.toFixed(2)}
                        </div>
                        <span className="text-[10px] text-slate-400 uppercase">
                          {rcpt.provider === 'stripe' ? 'Stripe Card' : 'Founder Promo'}
                        </span>
                      </div>
                    </div>
                  ))
                ) : (
                  <div className="rounded-xl border border-dashed border-white/10 py-5 text-center text-xs text-slate-500">
                    No payment receipts yet. Upgrades and renewals will appear here.
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* TAB 3: Security */}
        {activeTab === 'security' && (
          <form onSubmit={handleUpdatePassword} className="mt-5 space-y-4">
            <div>
              <label className="block text-xs font-bold text-slate-300 mb-1.5">
                Current Password
              </label>
              <input
                type="password"
                required
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                placeholder="••••••••"
                className="w-full rounded-2xl border-2 border-white/10 bg-[#080D1A] px-4 py-2.5 text-xs text-white focus:border-[#22D3EE] focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-300 mb-1.5">
                New Password (minimum 6 characters)
              </label>
              <input
                type="password"
                required
                minLength={6}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="••••••••"
                className="w-full rounded-2xl border-2 border-white/10 bg-[#080D1A] px-4 py-2.5 text-xs text-white focus:border-[#22D3EE] focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-300 mb-1.5">
                Confirm New Password
              </label>
              <input
                type="password"
                required
                minLength={6}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="••••••••"
                className="w-full rounded-2xl border-2 border-white/10 bg-[#080D1A] px-4 py-2.5 text-xs text-white focus:border-[#22D3EE] focus:outline-none"
              />
            </div>

            <div className="pt-2 flex justify-end">
              <button
                type="submit"
                disabled={updatingPassword}
                className="px-6 py-2.5 rounded-xl btn-3d-violet text-xs font-extrabold cursor-pointer disabled:opacity-50 inline-flex items-center gap-2"
              >
                <Key className="w-4 h-4" />
                <span>{updatingPassword ? 'Updating...' : 'Update Password'}</span>
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}

import React, { useEffect, useState } from 'react';
import {
  Award,
  Check,
  CheckCircle2,
  Crown,
  Gift,
  Key,
  Lock,
  Plus,
  Receipt,
  Trash2,
  User,
  Users,
  X,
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

  // Billing history & Agency seats
  const [receipts, setReceipts] = useState<BillingReceipt[]>(user.receipts || []);
  const [loadingReceipts, setLoadingReceipts] = useState(false);
  const [seatEmailInput, setSeatEmailInput] = useState('');
  const [seatBusy, setSeatBusy] = useState(false);

  useEffect(() => {
    if (open) {
      setName(user.name || '');
      setHandle(user.handle || '');
      setShowOnLeaderboard(user.showOnLeaderboard !== false);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setSeatEmailInput('');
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

  const isAgencyOwner = user.ownPlanTier === 'agency' || user.planTier === 'agency';
  const isPro = user.planTier === 'pro' || isAgencyOwner;
  const agencySeats = Array.isArray(user.agencyTeamEmails) ? user.agencyTeamEmails : [];
  const referredCount = user.referredCount || 0;
  const progressPercent = Math.min(100, Math.round((referredCount / 3) * 100));

  async function handleAddSeat(e: React.FormEvent) {
    e.preventDefault();
    const cleaned = seatEmailInput.trim().toLowerCase();
    if (!cleaned) return;
    setSeatBusy(true);
    try {
      const res = await api.addAgencySeat(cleaned);
      if (res?.user) {
        onUserUpdated(res.user);
      }
      setSeatEmailInput('');
      pushToast({
        kind: 'success',
        title: 'Team Seat Assigned',
        detail: `${cleaned} now inherits full Clipfy Pro access under your Agency plan.`,
      });
    } catch (err) {
      pushToast({
        kind: 'error',
        title: 'Seat Add Failed',
        detail: err instanceof Error ? err.message : 'Unable to add teammate seat.',
      });
    } finally {
      setSeatBusy(false);
    }
  }

  async function handleRemoveSeat(email: string) {
    setSeatBusy(true);
    try {
      const res = await api.removeAgencySeat(email);
      if (res?.user) {
        onUserUpdated(res.user);
      }
      pushToast({
        kind: 'info',
        title: 'Team Seat Removed',
        detail: `${email} has been removed from your Agency seats.`,
      });
    } catch (err) {
      pushToast({
        kind: 'error',
        title: 'Remove Seat Failed',
        detail: err instanceof Error ? err.message : 'Unable to remove teammate seat.',
      });
    } finally {
      setSeatBusy(false);
    }
  }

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
        title: 'Profile Updated',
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
        title: 'Password Updated',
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
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-3 sm:p-4 backdrop-blur-md"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="relative w-full max-w-xl max-h-[90vh] overflow-y-auto rounded-xl border border-white/[0.08] bg-[#111113] p-5 sm:p-7 text-zinc-100 shadow-[inset_0_1px_0_0_rgba(255,255,255,0.06),0_28px_90px_rgba(0,0,0,0.9)] animate-studio-modal"
      >
        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          className="absolute right-4 top-4 w-8 h-8 rounded-lg text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100 flex items-center justify-center transition-colors cursor-pointer"
        >
          <X className="h-4 w-4" strokeWidth={1.75} />
        </button>

        {/* Header User Summary */}
        <div className="flex items-center gap-3.5 pb-4 border-b border-zinc-800/80">
          <div className="flex h-11 w-11 items-center justify-center rounded-lg bg-[#18181B] border border-zinc-700 text-zinc-100 font-semibold text-base shrink-0">
            {user.name ? user.name.charAt(0).toUpperCase() : 'C'}
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-base sm:text-lg font-semibold tracking-tight text-zinc-50 truncate">
                {user.name || 'Clipper'}
              </h2>
              {isPro ? (
                <span className="rounded-md bg-emerald-500/10 border border-emerald-500/20 px-2 py-0.5 text-[10px] font-medium text-emerald-400 inline-flex items-center gap-1">
                  <Crown className="w-3 h-3" strokeWidth={1.75} />
                  <span>
                    {isAgencyOwner
                      ? 'AGENCY (5 SEATS)'
                      : user.agencyOwnerEmail
                      ? 'TEAM PRO'
                      : 'PRO'}
                  </span>
                </span>
              ) : (
                <span className="rounded-md bg-zinc-800 px-2 py-0.5 text-[10px] font-medium text-zinc-300">
                  FREE
                </span>
              )}
            </div>
            <p className="text-xs text-zinc-400 font-code truncate">{user.email}</p>
          </div>
        </div>

        {/* Tab Switcher */}
        <div className="mt-4 flex gap-5 border-b border-zinc-800/80">
          <button
            type="button"
            onClick={() => setActiveTab('profile')}
            className={`pb-2.5 text-xs font-medium inline-flex items-center gap-1.5 border-b-2 -mb-px transition-colors cursor-pointer ${
              activeTab === 'profile'
                ? 'border-zinc-100 text-zinc-100'
                : 'border-transparent text-zinc-400 hover:text-zinc-200'
            }`}
          >
            <User className="w-3.5 h-3.5" strokeWidth={1.75} />
            <span>Clipper Profile</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('billing')}
            className={`pb-2.5 text-xs font-medium inline-flex items-center gap-1.5 border-b-2 -mb-px transition-colors cursor-pointer ${
              activeTab === 'billing'
                ? 'border-zinc-100 text-zinc-100'
                : 'border-transparent text-zinc-400 hover:text-zinc-200'
            }`}
          >
            <Crown className="w-3.5 h-3.5" strokeWidth={1.75} />
            <span>Plan &amp; Billing</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('security')}
            className={`pb-2.5 text-xs font-medium inline-flex items-center gap-1.5 border-b-2 -mb-px transition-colors cursor-pointer ${
              activeTab === 'security'
                ? 'border-zinc-100 text-zinc-100'
                : 'border-transparent text-zinc-400 hover:text-zinc-200'
            }`}
          >
            <Lock className="w-3.5 h-3.5" strokeWidth={1.75} />
            <span>Security</span>
          </button>
        </div>

        {/* TAB 1: Profile & Handle */}
        {activeTab === 'profile' && (
          <form onSubmit={handleSaveProfile} className="mt-5 space-y-4">
            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-zinc-300">
                Display Name
              </label>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Your creator or clipping name"
                className="w-full h-10 rounded-lg border border-zinc-800 bg-[#09090B] px-3.5 text-xs text-zinc-100 focus:border-zinc-500 focus:outline-none transition-colors"
              />
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-zinc-300">
                Public Clipper Handle
              </label>
              <div className="relative">
                <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-zinc-500 font-medium text-xs">
                  @
                </span>
                <input
                  type="text"
                  value={handle.replace(/^@/, '')}
                  onChange={(e) => setHandle(e.target.value)}
                  placeholder="viral_clipping_pro"
                  className="w-full h-10 rounded-lg border border-zinc-800 bg-[#09090B] pl-7 pr-3.5 text-xs text-zinc-100 focus:border-zinc-500 focus:outline-none font-code transition-colors"
                />
              </div>
              <p className="text-[11px] text-zinc-500">
                Displayed on the Weekly Community Leaderboard when opted in.
              </p>
            </div>

            <div className="flex items-center justify-between rounded-lg border border-zinc-800/80 bg-[#09090B] p-3.5">
              <div className="flex items-center gap-2.5">
                <Award className="h-4 w-4 text-amber-400 shrink-0" strokeWidth={1.75} />
                <div>
                  <span className="text-xs font-medium text-zinc-200 block">
                    Show on Weekly Leaderboard
                  </span>
                  <span className="text-[11px] text-zinc-500">
                    Display your rank and verified views to other clippers.
                  </span>
                </div>
              </div>
              <label className="relative inline-flex cursor-pointer items-center shrink-0">
                <input
                  type="checkbox"
                  checked={showOnLeaderboard}
                  onChange={(e) => setShowOnLeaderboard(e.target.checked)}
                  className="peer sr-only"
                />
                <div className="peer h-5 w-9 rounded-full bg-zinc-800 border border-zinc-700 after:absolute after:left-[2px] after:top-[2px] after:h-4 after:w-4 after:rounded-full after:bg-zinc-300 after:transition-all after:content-[''] peer-checked:bg-indigo-500 peer-checked:border-indigo-400 peer-checked:after:bg-white peer-checked:after:translate-x-4" />
              </label>
            </div>

            <div className="pt-2 flex justify-end">
              <button
                type="submit"
                disabled={savingProfile}
                className="h-9 px-4 rounded-lg bg-zinc-100 text-zinc-950 hover:bg-white text-xs font-medium shadow-sm cursor-pointer disabled:opacity-50 inline-flex items-center gap-1.5 transition-colors"
              >
                <Check className="w-3.5 h-3.5" strokeWidth={1.75} />
                <span>{savingProfile ? 'Saving...' : 'Save Profile'}</span>
              </button>
            </div>
          </form>
        )}

        {/* TAB 2: Plan, Quota & Billing */}
        {activeTab === 'billing' && (
          <div className="mt-5 space-y-5">
            {/* Plan Card */}
            <div className="rounded-lg border border-zinc-800/80 bg-[#09090B] p-4 space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <span className="text-[11px] text-zinc-500 font-medium uppercase tracking-wider block">
                    Current Plan
                  </span>
                  <h3 className="text-base font-semibold text-zinc-100 mt-1">
                    {isAgencyOwner
                      ? 'Clipfy Agency Team (5 Seats)'
                      : user.agencyOwnerEmail
                      ? 'Team Pro Seat'
                      : isPro
                      ? 'Clipfy Pro Creator'
                      : 'Starter Free Plan'}
                  </h3>
                  <p className="text-xs text-zinc-400 mt-1 leading-relaxed">
                    {isAgencyOwner
                      ? `Agency active (${agencySeats.length + 1}/5 seats filled). All teammates inherit full Pro access.`
                      : user.agencyOwnerEmail
                      ? `Inherited Pro access via Agency owner (${user.agencyOwnerEmail}).`
                      : isPro
                      ? 'Unlimited campaign rule unlocks, AI Hook Studios, Viral Timestamps, Rejection Shield, and Watchlist alerts.'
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
                    className="shrink-0 h-8 px-3 rounded-lg bg-zinc-100 text-zinc-950 hover:bg-white text-xs font-medium shadow-sm transition-colors cursor-pointer"
                  >
                    Upgrade 50% Off
                  </button>
                )}
              </div>

              {/* Referral Progress */}
              <div className="pt-3 border-t border-zinc-800/80">
                <div className="flex items-center justify-between text-xs font-medium">
                  <span className="text-zinc-300 flex items-center gap-1.5">
                    <Gift className="w-3.5 h-3.5 text-indigo-400" strokeWidth={1.75} />
                    <span>Free Pro via Referrals</span>
                  </span>
                  <span className="text-zinc-200 font-mono-num">
                    {referredCount} / 3 Invited
                  </span>
                </div>
                <div className="mt-2 h-1 w-full overflow-hidden rounded-full bg-zinc-800">
                  <div
                    className="h-full rounded-full bg-indigo-400 transition-all duration-500"
                    style={{ width: `${progressPercent}%` }}
                  />
                </div>
                <div className="mt-2 flex items-center justify-between text-[11px] text-zinc-500">
                  <span>Invite 3 fellow clippers to unlock Pro free</span>
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenReferral();
                    }}
                    className="text-indigo-400 hover:text-indigo-300 font-medium cursor-pointer transition-colors"
                  >
                    Open Referral Card &rarr;
                  </button>
                </div>
              </div>
            </div>

            {/* Agency 5-Seat Team Manager */}
            {isAgencyOwner && (
              <div className="rounded-lg border border-indigo-500/30 bg-[#09090B] p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h4 className="text-xs font-semibold text-indigo-300 flex items-center gap-1.5">
                    <Users className="w-3.5 h-3.5" strokeWidth={1.75} />
                    <span>Agency Team Seats ({agencySeats.length + 1} / 5)</span>
                  </h4>
                  <span className="text-[11px] font-mono-num text-zinc-400">
                    {Math.max(0, 4 - agencySeats.length)} seat(s) left
                  </span>
                </div>

                <form onSubmit={handleAddSeat} className="flex gap-2">
                  <input
                    type="email"
                    required
                    disabled={seatBusy || agencySeats.length >= 4}
                    value={seatEmailInput}
                    onChange={(e) => setSeatEmailInput(e.target.value)}
                    placeholder={
                      agencySeats.length >= 4
                        ? 'All 5 seats filled'
                        : 'teammate@domain.com'
                    }
                    aria-label="Teammate email for Agency seat"
                    className="flex-1 h-9 rounded-lg border border-zinc-800 bg-[#111113] px-3 text-xs text-zinc-100 focus:border-zinc-500 focus:outline-none disabled:opacity-50"
                  />
                  <button
                    type="submit"
                    disabled={seatBusy || agencySeats.length >= 4 || !seatEmailInput.trim()}
                    className="h-9 px-3.5 rounded-lg bg-indigo-500 hover:bg-indigo-400 text-white text-xs font-medium inline-flex items-center gap-1 cursor-pointer disabled:opacity-50 shrink-0 transition-colors"
                  >
                    <Plus className="w-3.5 h-3.5" strokeWidth={1.75} />
                    <span>Add Seat</span>
                  </button>
                </form>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between rounded-lg bg-[#111113] border border-zinc-800 px-3 py-2 text-xs">
                    <span className="font-code text-zinc-200 truncate">{user.email}</span>
                    <span className="px-2 py-0.5 rounded bg-indigo-500/15 text-[10px] font-medium text-indigo-300 shrink-0">
                      Seat 1 &middot; Owner
                    </span>
                  </div>
                  {agencySeats.map((email, idx) => (
                    <div
                      key={email}
                      className="flex items-center justify-between gap-2 rounded-lg bg-[#111113] border border-zinc-800 px-3 py-2 text-xs"
                    >
                      <span className="font-code text-zinc-300 truncate">
                        Seat {idx + 2}: {email}
                      </span>
                      <button
                        type="button"
                        disabled={seatBusy}
                        onClick={() => handleRemoveSeat(email)}
                        className="text-rose-400 hover:text-rose-300 inline-flex items-center gap-1 text-[11px] font-medium cursor-pointer disabled:opacity-50 shrink-0 transition-colors"
                      >
                        <Trash2 className="w-3 h-3" strokeWidth={1.75} />
                        <span>Remove</span>
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Receipt History */}
            <div>
              <h4 className="text-xs font-medium text-zinc-400 flex items-center gap-1.5 mb-2.5">
                <Receipt className="w-3.5 h-3.5 text-zinc-400" strokeWidth={1.75} />
                <span>Billing Receipt History</span>
              </h4>

              <div className="space-y-2 max-h-44 overflow-y-auto pr-1">
                {loadingReceipts ? (
                  <p className="text-xs text-zinc-500 py-3 text-center">
                    Loading receipts...
                  </p>
                ) : receipts.length > 0 ? (
                  receipts.map((rcpt) => (
                    <div
                      key={rcpt.id}
                      className="flex items-center justify-between rounded-lg border border-zinc-800/80 bg-[#09090B] px-3.5 py-2.5 text-xs"
                    >
                      <div className="flex items-center gap-2.5">
                        <div className="h-8 w-8 rounded-lg bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-center text-emerald-400">
                          <CheckCircle2 className="w-4 h-4" strokeWidth={1.75} />
                        </div>
                        <div>
                          <div className="font-medium text-zinc-100">{rcpt.plan}</div>
                          <div className="text-[11px] text-zinc-500 font-mono-num">
                            {new Date(rcpt.createdAt).toLocaleDateString('en-US')} &bull; ID: {rcpt.id}
                          </div>
                        </div>
                      </div>
                      <div className="text-right">
                        <div className="font-mono-num font-semibold text-emerald-400">
                          ${Number(rcpt.amount).toLocaleString('en-US', {
                            minimumFractionDigits: 2,
                            maximumFractionDigits: 2,
                          })}
                        </div>
                        <span className="text-[10px] text-zinc-500 uppercase">
                          {rcpt.provider === 'whop'
                            ? 'Whop'
                            : rcpt.provider === 'stripe'
                            ? 'Stripe Card'
                            : 'Founder Promo'}
                        </span>
                      </div>
                    </div>
                  ))
                ) : (
                  <div className="rounded-lg border border-dashed border-zinc-800 py-5 text-center text-xs text-zinc-500">
                    No payment receipts yet. Upgrades and renewals appear here.
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* TAB 3: Security */}
        {activeTab === 'security' && (
          <form onSubmit={handleUpdatePassword} className="mt-5 space-y-4">
            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-zinc-300">
                Current Password
              </label>
              <input
                type="password"
                required
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                placeholder="Enter current password"
                className="w-full h-10 rounded-lg border border-zinc-800 bg-[#09090B] px-3.5 text-xs text-zinc-100 placeholder:text-zinc-600 focus:border-zinc-500 focus:outline-none transition-colors"
              />
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-zinc-300">
                New Password (minimum 6 characters)
              </label>
              <input
                type="password"
                required
                minLength={6}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="At least 6 characters"
                className="w-full h-10 rounded-lg border border-zinc-800 bg-[#09090B] px-3.5 text-xs text-zinc-100 placeholder:text-zinc-600 focus:border-zinc-500 focus:outline-none transition-colors"
              />
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-zinc-300">
                Confirm New Password
              </label>
              <input
                type="password"
                required
                minLength={6}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Confirm new password"
                className="w-full h-10 rounded-lg border border-zinc-800 bg-[#09090B] px-3.5 text-xs text-zinc-100 placeholder:text-zinc-600 focus:border-zinc-500 focus:outline-none transition-colors"
              />
            </div>

            <div className="pt-2 flex justify-end">
              <button
                type="submit"
                disabled={updatingPassword}
                className="h-9 px-4 rounded-lg bg-zinc-100 text-zinc-950 hover:bg-white text-xs font-medium shadow-sm cursor-pointer disabled:opacity-50 inline-flex items-center gap-1.5 transition-colors"
              >
                <Key className="w-3.5 h-3.5" strokeWidth={1.75} />
                <span>{updatingPassword ? 'Updating...' : 'Update Password'}</span>
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}

export { AccountModal as AccountSettingsModal };

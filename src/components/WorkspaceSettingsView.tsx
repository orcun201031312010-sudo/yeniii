import React, { useEffect, useMemo, useState } from 'react';
import {
  Award,
  Check,
  CheckCircle2,
  Coins,
  Cookie,
  CreditCard,
  Crown,
  ExternalLink,
  Gift,
  Key,
  Plus,
  Receipt,
  ShieldCheck,
  Trash2,
  User,
  Users,
} from 'lucide-react';
import type { BillingReceipt, PublicUser } from '../../shared/types';
import { maskLeaderboardHandle } from '../../shared/engine';
import { api } from '../lib/api';
import { useToast } from './ui/ToastStack';
import { playSliceTick } from '../utils/soundFx';

interface WorkspaceSettingsViewProps {
  user: PublicUser;
  planStatusLabel: string;
  cookieReady: boolean;
  onUserUpdated: (user: PublicUser) => void;
  onOpenUpgrade: () => void;
  onOpenReferrals: () => void;
  onOpenCookieSettings: () => void;
}

type SettingsCategory =
  | 'profile_privacy'
  | 'whop_billing'
  | 'agency_pool'
  | 'data_security';

function getUserMonogram(user: PublicUser): string {
  const source = (user.name || user.handle || user.email.split('@')[0] || 'OK').trim();
  const clean = source.replace(/^@/, '');
  const parts = clean.split(/[\s._-]+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return clean.slice(0, 2).toUpperCase() || 'OK';
}

export function WorkspaceSettingsView({
  user,
  planStatusLabel,
  cookieReady,
  onUserUpdated,
  onOpenUpgrade,
  onOpenReferrals,
  onOpenCookieSettings,
}: WorkspaceSettingsViewProps) {
  const { pushToast } = useToast();
  const [category, setCategory] = useState<SettingsCategory>('profile_privacy');

  // Profile & Privacy state
  const [name, setName] = useState(user.name || '');
  const [handle, setHandle] = useState(user.handle || '');
  const [showOnLeaderboard, setShowOnLeaderboard] = useState(
    user.showOnLeaderboard !== false
  );
  const [savingProfile, setSavingProfile] = useState(false);

  // Data & Security password state
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [updatingPassword, setUpdatingPassword] = useState(false);

  // Billing & Agency seats state
  const [receipts, setReceipts] = useState<BillingReceipt[]>(user.receipts || []);
  const [loadingReceipts, setLoadingReceipts] = useState(false);
  const [seatEmailInput, setSeatEmailInput] = useState('');
  const [seatBusy, setSeatBusy] = useState(false);

  useEffect(() => {
    setName(user.name || '');
    setHandle(user.handle || '');
    setShowOnLeaderboard(user.showOnLeaderboard !== false);
  }, [user]);

  useEffect(() => {
    let cancelled = false;
    async function loadBillingHistory() {
      setLoadingReceipts(true);
      try {
        const res = await api.getBillingHistory();
        if (!cancelled && Array.isArray(res.receipts)) {
          setReceipts(res.receipts);
        }
      } catch {
        // Keep user.receipts fallback
      } finally {
        if (!cancelled) setLoadingReceipts(false);
      }
    }
    void loadBillingHistory();
    return () => {
      cancelled = true;
    };
  }, [user.id]);

  const isAgencyOwner = user.ownPlanTier === 'agency' || user.planTier === 'agency';
  const isPro = user.planTier === 'pro' || isAgencyOwner || Boolean(user.agencyOwnerEmail);
  const agencySeats = Array.isArray(user.agencyTeamEmails) ? user.agencyTeamEmails : [];
  const referredCount = user.referredCount || 0;
  const referralProgressPct = Math.min(100, Math.round((referredCount / 3) * 100));
  const creditBalance = user.creditWallet?.balance ?? user.credits ?? 0;
  const creditValueUsd = (creditBalance * 0.2).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

  const monogram = useMemo(() => getUserMonogram(user), [user]);
  const displayName =
    user.name?.trim() ||
    user.handle?.replace(/^@/, '') ||
    user.email.split('@')[0] ||
    'Creator';
  const displayHandle =
    (user.handle?.trim() || displayName.toLowerCase().replace(/[^a-z0-9_]/g, ''))
      .replace(/^@/, '');

  const planBadgeText = isAgencyOwner
    ? 'AGENCY'
    : user.agencyOwnerEmail
    ? 'TEAM PRO'
    : isPro
    ? 'PRO'
    : 'FREE';

  const navItems: Array<{
    id: SettingsCategory;
    label: string;
    icon: React.ComponentType<{ className?: string; strokeWidth?: number }>;
  }> = [
    { id: 'profile_privacy', label: 'Profile & Privacy', icon: User },
    { id: 'whop_billing', label: 'Subscription & Whop Billing', icon: CreditCard },
    { id: 'agency_pool', label: 'Agency 5-Seat Pool', icon: Users },
    { id: 'data_security', label: 'Data & Security', icon: ShieldCheck },
  ];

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
      playSliceTick();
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
      playSliceTick();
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
      playSliceTick();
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

  return (
    <section
      aria-label="Account and Billing Settings"
      className="animate-in fade-in slide-in-from-bottom-2 duration-300 space-y-6"
    >
      {/* Whop-Style Cover-Banner Profile Header */}
      <div className="rounded-2xl bg-[#111113] border border-zinc-800 overflow-hidden">
        <div
          aria-hidden="true"
          className="h-28 bg-gradient-to-r from-zinc-900 via-emerald-950/20 to-zinc-900 border-b border-zinc-800 relative overflow-hidden"
        >
          <div className="absolute inset-0 opacity-30 bg-[radial-gradient(circle_at_75%_25%,rgba(16,185,129,0.22),transparent_55%)]" />
        </div>

        <div className="px-5 sm:px-6 pb-5 sm:pb-6">
          <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 -mt-9 sm:-mt-10 relative">
            <div className="flex items-end gap-4 min-w-0">
              <div className="w-18 h-18 sm:w-20 sm:h-20 rounded-full bg-[#111113] border-4 border-[#09090B] ring-1 ring-zinc-700 flex items-center justify-center text-lg sm:text-xl font-bold text-zinc-100 shrink-0 shadow-xl">
                {monogram}
              </div>
              <div className="pb-1 space-y-1 min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h1 className="text-lg sm:text-xl font-semibold text-zinc-100 tracking-tight truncate">
                    {displayName}
                  </h1>
                  <span
                    className={`px-2 py-0.5 rounded text-[10px] font-semibold uppercase tracking-wider border ${
                      isPro
                        ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-300'
                        : 'bg-zinc-900 border-zinc-700 text-zinc-300'
                    }`}
                  >
                    {planBadgeText}
                  </span>
                </div>
                <p className="text-xs text-zinc-400 font-code truncate">
                  @{displayHandle} &middot; {user.email} &middot; {planStatusLabel}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-3 shrink-0 pt-2 lg:pt-0">
              <div className="rounded-lg bg-[#09090B] border border-zinc-800 px-3.5 py-2 flex items-center gap-2.5">
                <Coins className="w-4 h-4 text-emerald-400 shrink-0" strokeWidth={1.75} />
                <div>
                  <div className="text-[10px] font-mono-num uppercase tracking-wider text-zinc-500">
                    Studio Credit Allocation
                  </div>
                  <div className="text-xs font-mono-num font-semibold text-zinc-100">
                    {creditBalance.toLocaleString('en-US')} Cr &middot;{' '}
                    <span className="text-emerald-400">${creditValueUsd} value</span>
                  </div>
                </div>
              </div>

              {isPro ? (
                <a
                  href="https://whop.com/orders/"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="h-9 px-4 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-zinc-950 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
                >
                  <CreditCard className="w-3.5 h-3.5" strokeWidth={2} />
                  <span>Manage Billing on Whop</span>
                  <ExternalLink className="w-3 h-3" strokeWidth={2} />
                </a>
              ) : (
                <button
                  type="button"
                  onClick={onOpenUpgrade}
                  className="h-9 px-4 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-zinc-950 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Crown className="w-3.5 h-3.5" strokeWidth={2} />
                  <span>Manage Billing on Whop</span>
                </button>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* 2-Column Settings Grid: Left Category Rail + Right Key-Value Content */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left Vertical Category Rail */}
        <aside
          aria-label="Account settings categories"
          className="lg:col-span-3 rounded-xl bg-[#111113] border border-zinc-800 p-2 space-y-1"
        >
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = category === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  playSliceTick();
                  setCategory(item.id);
                }}
                aria-current={active ? 'page' : undefined}
                className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-lg text-xs font-medium text-left transition-colors cursor-pointer border ${
                  active
                    ? 'bg-[#18181B] border-zinc-800 text-zinc-100'
                    : 'border-transparent text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.03]'
                }`}
              >
                <Icon
                  className={`w-4 h-4 shrink-0 ${
                    active ? 'text-emerald-400' : 'text-zinc-500'
                  }`}
                  strokeWidth={1.75}
                />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </aside>

        {/* Right Content Panel */}
        <div className="lg:col-span-9 space-y-6 min-w-0">
          {/* Category 1: Profile & Privacy */}
          {category === 'profile_privacy' && (
            <form
              onSubmit={handleSaveProfile}
              className="rounded-xl bg-[#111113] border border-zinc-800 divide-y divide-zinc-800/80"
            >
              <div className="px-5 py-4 space-y-1">
                <h2 className="text-sm font-semibold text-zinc-100">
                  Profile &amp; Privacy
                </h2>
                <p className="text-xs text-zinc-400">
                  Configure your clipper identity for the Community Leaderboard and exported Flex Cards.
                </p>
              </div>

              <div className="px-5 py-4 grid grid-cols-1 sm:grid-cols-12 gap-3 items-center">
                <label className="sm:col-span-4 text-xs font-medium text-zinc-300">
                  Display Name
                </label>
                <div className="sm:col-span-8">
                  <input
                    type="text"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Your creator or clipping name"
                    className="w-full h-10 rounded-lg border border-zinc-800 bg-[#09090B] px-3.5 text-xs text-zinc-100 focus:border-zinc-600 focus:outline-none transition-colors"
                  />
                </div>
              </div>

              <div className="px-5 py-4 grid grid-cols-1 sm:grid-cols-12 gap-3 items-center">
                <div className="sm:col-span-4">
                  <label className="block text-xs font-medium text-zinc-300">
                    Public Handle
                  </label>
                  <span className="text-[11px] text-zinc-500">Shown on receipts</span>
                </div>
                <div className="sm:col-span-8 relative">
                  <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-zinc-500 font-medium text-xs">
                    @
                  </span>
                  <input
                    type="text"
                    value={handle.replace(/^@/, '')}
                    onChange={(e) => setHandle(e.target.value)}
                    placeholder="viral_clipping_pro"
                    className="w-full h-10 rounded-lg border border-zinc-800 bg-[#09090B] pl-7 pr-3.5 text-xs text-zinc-100 focus:border-zinc-600 focus:outline-none font-code transition-colors"
                  />
                </div>
              </div>

              <div className="px-5 py-4 grid grid-cols-1 sm:grid-cols-12 gap-3 items-center">
                <span className="sm:col-span-4 text-xs font-medium text-zinc-300">
                  Account Email
                </span>
                <div className="sm:col-span-8">
                  <input
                    type="text"
                    readOnly
                    value={user.email}
                    className="w-full h-10 rounded-lg border border-zinc-800/80 bg-[#09090B]/60 px-3.5 text-xs text-zinc-400 font-code cursor-default focus:outline-none"
                  />
                </div>
              </div>

              <div className="px-5 py-4 grid grid-cols-1 sm:grid-cols-12 gap-3 items-center">
                <div className="sm:col-span-4 flex items-center gap-2">
                  <Award className="w-4 h-4 text-amber-400 shrink-0" strokeWidth={1.75} />
                  <span className="text-xs font-medium text-zinc-300">
                    Leaderboard Visibility
                  </span>
                </div>
                <div className="sm:col-span-8 flex items-center justify-between gap-4">
                  <span className="text-xs text-zinc-400">
                    {showOnLeaderboard
                      ? 'Public handle visible in weekly rankings'
                      : `Handle masked as ${maskLeaderboardHandle(handle.trim() || name.trim() || user.email)} publicly`}
                  </span>
                  <label className="relative inline-flex cursor-pointer items-center shrink-0">
                    <input
                      type="checkbox"
                      checked={showOnLeaderboard}
                      onChange={(e) => setShowOnLeaderboard(e.target.checked)}
                      className="peer sr-only"
                    />
                    <div className="peer h-5 w-9 rounded-full bg-zinc-800 border border-zinc-700 after:absolute after:left-[2px] after:top-[2px] after:h-4 after:w-4 after:rounded-full after:bg-zinc-300 after:transition-all after:content-[''] peer-checked:bg-emerald-500 peer-checked:border-emerald-400 peer-checked:after:bg-zinc-950 peer-checked:after:translate-x-4" />
                  </label>
                </div>
              </div>

              <div className="px-5 py-4 flex justify-end bg-[#09090B]/40">
                <button
                  type="submit"
                  disabled={savingProfile}
                  className="h-9 px-4 rounded-lg bg-zinc-100 text-zinc-950 hover:bg-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 transition-colors"
                >
                  <Check className="w-3.5 h-3.5" strokeWidth={2} />
                  <span>{savingProfile ? 'Saving...' : 'Save Profile Settings'}</span>
                </button>
              </div>
            </form>
          )}

          {/* Category 2: Subscription & Whop Billing */}
          {category === 'whop_billing' && (
            <div className="space-y-6">
              <div className="rounded-xl bg-[#111113] border border-zinc-800 divide-y divide-zinc-800/80">
                <div className="px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="space-y-1">
                    <div className="text-[11px] font-mono-num uppercase tracking-wider text-zinc-500">
                      Active Subscription Tier
                    </div>
                    <h2 className="text-base font-semibold text-zinc-100">
                      {isAgencyOwner
                        ? 'Clipfy Agency (5 Seats Included)'
                        : user.agencyOwnerEmail
                        ? 'Team Pro Seat'
                        : isPro
                        ? 'Clipfy Pro Creator'
                        : 'Starter Free Tier'}
                    </h2>
                    <p className="text-xs text-zinc-400">
                      {isAgencyOwner
                        ? `Agency active (${agencySeats.length + 1}/5 seats filled). All teammates inherit full Pro access.`
                        : user.agencyOwnerEmail
                        ? `Inherited Pro access via Agency owner (${user.agencyOwnerEmail}).`
                        : isPro
                        ? 'Unlimited campaign brief audits, AI Hook Studio exports, Rejection Shield checks, and Watchlist alerts.'
                        : '3 daily brief unlocks and starter studio credits. Upgrade via Whop or unlock 30 days free with 3 referrals.'}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={onOpenUpgrade}
                      className="h-9 px-3.5 rounded-lg bg-[#09090B] border border-zinc-800 hover:border-zinc-700 text-xs font-medium text-zinc-100 cursor-pointer transition-colors whitespace-nowrap"
                    >
                      {isPro ? 'Switch / View Plans' : 'Upgrade on Whop'}
                    </button>
                    <a
                      href="https://whop.com/orders/"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="h-9 px-4 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-zinc-950 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
                    >
                      <span>Manage Billing on Whop</span>
                      <ExternalLink className="w-3.5 h-3.5" strokeWidth={2} />
                    </a>
                  </div>
                </div>

                <div className="px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="space-y-1.5 flex-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium text-zinc-200 inline-flex items-center gap-1.5">
                        <Gift className="w-3.5 h-3.5 text-emerald-400" strokeWidth={1.75} />
                        <span>Free 30d Pro via Partner Referrals</span>
                      </span>
                      <span className="font-mono-num text-zinc-300">{referredCount} / 3</span>
                    </div>
                    <div className="h-1.5 w-full rounded-full bg-zinc-800 overflow-hidden">
                      <div
                        className="h-full rounded-full bg-emerald-400 transition-all duration-500"
                        style={{ width: `${referralProgressPct}%` }}
                      />
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={onOpenReferrals}
                    className="h-8 px-3.5 rounded-lg bg-[#09090B] border border-zinc-800 hover:border-emerald-500/40 text-xs font-medium text-emerald-400 cursor-pointer transition-colors whitespace-nowrap shrink-0"
                  >
                    Open Referrals Tab
                  </button>
                </div>
              </div>

              {/* Billing Receipt History Table */}
              <div className="rounded-xl bg-[#111113] border border-zinc-800 overflow-hidden">
                <div className="px-5 py-3.5 border-b border-zinc-800 flex items-center justify-between gap-2">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-300 flex items-center gap-1.5">
                    <Receipt className="w-3.5 h-3.5 text-zinc-400" strokeWidth={1.75} />
                    <span>Billing Receipt History</span>
                  </h3>
                  <span className="text-[11px] font-mono-num text-zinc-500">
                    {receipts.length.toLocaleString('en-US')} records
                  </span>
                </div>

                {loadingReceipts ? (
                  <div className="py-10 text-center text-xs text-zinc-500">
                    Loading billing receipts...
                  </div>
                ) : receipts.length === 0 ? (
                  <div className="py-10 px-4 text-center text-xs text-zinc-500">
                    No Whop or card payment receipts recorded yet. Upgrades and renewals appear here automatically.
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="border-b border-zinc-800/80 text-[11px] font-medium text-zinc-500 bg-[#09090B]/60">
                          <th className="py-2.5 px-4 font-medium">Plan</th>
                          <th className="py-2.5 px-4 font-medium">Provider</th>
                          <th className="py-2.5 px-4 font-medium">Receipt ID</th>
                          <th className="py-2.5 px-4 font-medium">Date</th>
                          <th className="py-2.5 px-4 font-medium text-right">Amount</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-zinc-800/70 text-xs">
                        {receipts.map((rcpt) => (
                          <tr key={rcpt.id} className="hover:bg-white/[0.02]">
                            <td className="py-3 px-4 font-medium text-zinc-100">
                              <span className="inline-flex items-center gap-1.5">
                                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" strokeWidth={1.75} />
                                <span>{rcpt.plan}</span>
                              </span>
                            </td>
                            <td className="py-3 px-4 text-zinc-400 uppercase text-[11px]">
                              {rcpt.provider === 'whop'
                                ? 'Whop'
                                : rcpt.provider === 'stripe'
                                ? 'Stripe Card'
                                : 'Founder Promo'}
                            </td>
                            <td className="py-3 px-4 font-code text-zinc-400">{rcpt.id}</td>
                            <td className="py-3 px-4 font-mono-num text-zinc-400">
                              {new Date(rcpt.createdAt).toLocaleDateString('en-US', {
                                month: 'short',
                                day: 'numeric',
                                year: 'numeric',
                              })}
                            </td>
                            <td className="py-3 px-4 text-right font-mono-num font-semibold text-emerald-400">
                              $
                              {Number(rcpt.amount).toLocaleString('en-US', {
                                minimumFractionDigits: 2,
                                maximumFractionDigits: 2,
                              })}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Category 3: Agency 5-Seat Pool */}
          {category === 'agency_pool' && (
            <div className="rounded-xl bg-[#111113] border border-zinc-800 divide-y divide-zinc-800/80">
              <div className="px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="space-y-1">
                  <h2 className="text-sm font-semibold text-zinc-100 flex items-center gap-2">
                    <Users className="w-4 h-4 text-emerald-400" strokeWidth={1.75} />
                    <span>Agency 5-Seat Pool</span>
                  </h2>
                  <p className="text-xs text-zinc-400">
                    Assign up to 4 additional clipper or editor accounts to share unlimited Clipfy Pro access and pooled team credits.
                  </p>
                </div>
                <span className="font-mono-num text-xs font-semibold text-zinc-200 bg-[#09090B] border border-zinc-800 px-3 py-1.5 rounded-lg shrink-0">
                  {isAgencyOwner ? `${agencySeats.length + 1} / 5 Seats Active` : 'Agency Tier Required'}
                </span>
              </div>

              {!isAgencyOwner ? (
                <div className="p-8 text-center space-y-4">
                  <p className="text-xs text-zinc-400 max-w-md mx-auto">
                    Unlock the 5-Seat Agency Pool by upgrading to Clipfy Agency on Whop or reaching 10 verified partner referrals.
                  </p>
                  <div className="flex flex-wrap items-center justify-center gap-2.5">
                    <button
                      type="button"
                      onClick={onOpenUpgrade}
                      className="h-9 px-4 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-zinc-950 text-xs font-semibold cursor-pointer transition-colors"
                    >
                      Upgrade to Agency Pool
                    </button>
                    <button
                      type="button"
                      onClick={onOpenReferrals}
                      className="h-9 px-4 rounded-lg bg-[#09090B] border border-zinc-800 hover:border-zinc-700 text-xs font-medium text-zinc-200 cursor-pointer transition-colors"
                    >
                      Unlock Free at 10 Referrals
                    </button>
                  </div>
                </div>
              ) : (
                <div className="p-5 space-y-4">
                  <form onSubmit={handleAddSeat} className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-center">
                    <label className="sm:col-span-4 text-xs font-medium text-zinc-300">
                      Invite Teammate Email
                    </label>
                    <div className="sm:col-span-8 flex flex-col sm:flex-row gap-2">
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
                        className="flex-1 h-10 rounded-lg border border-zinc-800 bg-[#09090B] px-3.5 text-xs text-zinc-100 focus:border-zinc-600 focus:outline-none disabled:opacity-50"
                      />
                      <button
                        type="submit"
                        disabled={seatBusy || agencySeats.length >= 4 || !seatEmailInput.trim()}
                        className="h-10 px-4 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-zinc-950 text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 shrink-0 transition-colors"
                      >
                        <Plus className="w-3.5 h-3.5" strokeWidth={2} />
                        <span>Assign Seat</span>
                      </button>
                    </div>
                  </form>

                  <div className="rounded-lg border border-zinc-800 bg-[#09090B] divide-y divide-zinc-800/80 text-xs">
                    <div className="px-4 py-3 flex items-center justify-between gap-2">
                      <span className="font-code text-zinc-100 truncate">{user.email}</span>
                      <span className="px-2 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/30 text-[10px] font-semibold text-emerald-300 shrink-0">
                        Seat 1 &middot; Owner
                      </span>
                    </div>
                    {agencySeats.map((email, idx) => (
                      <div
                        key={email}
                        className="px-4 py-3 flex items-center justify-between gap-2"
                      >
                        <span className="font-code text-zinc-300 truncate">
                          Seat {idx + 2}: {email}
                        </span>
                        <button
                          type="button"
                          disabled={seatBusy}
                          onClick={() => void handleRemoveSeat(email)}
                          className="text-rose-400 hover:text-rose-300 inline-flex items-center gap-1 text-[11px] font-medium cursor-pointer disabled:opacity-50 shrink-0 transition-colors"
                        >
                          <Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                          <span>Remove</span>
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Category 4: Data & Security */}
          {category === 'data_security' && (
            <div className="space-y-6">
              <div className="rounded-xl bg-[#111113] border border-zinc-800 divide-y divide-zinc-800/80">
                <div className="px-5 py-4 space-y-1">
                  <h2 className="text-sm font-semibold text-zinc-100">
                    Session &amp; Scraper Integration
                  </h2>
                  <p className="text-xs text-zinc-400">
                    Control how Clipfy accesses private Content Rewards briefs on your behalf.
                  </p>
                </div>

                <div className="px-5 py-4 grid grid-cols-1 sm:grid-cols-12 gap-3 items-center">
                  <div className="sm:col-span-4 flex items-center gap-2">
                    <Cookie
                      className={`w-4 h-4 shrink-0 ${
                        cookieReady ? 'text-emerald-400' : 'text-amber-400'
                      }`}
                      strokeWidth={1.75}
                    />
                    <span className="text-xs font-medium text-zinc-300">
                      Content Rewards Cookie
                    </span>
                  </div>
                  <div className="sm:col-span-8 flex flex-wrap items-center justify-between gap-3">
                    <span className="text-xs text-zinc-400">
                      {cookieReady
                        ? 'Encrypted session ready for gated brief parsing.'
                        : 'Add your personal session cookie to unlock private briefs.'}
                    </span>
                    <button
                      type="button"
                      onClick={onOpenCookieSettings}
                      className="h-9 px-3.5 rounded-lg bg-[#09090B] border border-zinc-800 hover:border-zinc-700 text-xs font-medium text-zinc-200 cursor-pointer transition-colors whitespace-nowrap"
                    >
                      {cookieReady ? 'Manage Cookie' : 'Configure Cookie'}
                    </button>
                  </div>
                </div>
              </div>

              <form
                onSubmit={handleUpdatePassword}
                className="rounded-xl bg-[#111113] border border-zinc-800 divide-y divide-zinc-800/80"
              >
                <div className="px-5 py-4 space-y-1">
                  <h2 className="text-sm font-semibold text-zinc-100">
                    Password &amp; Access Security
                  </h2>
                  <p className="text-xs text-zinc-400">
                    Rotate your studio sign-in password cleanly.
                  </p>
                </div>

                <div className="px-5 py-4 grid grid-cols-1 sm:grid-cols-12 gap-3 items-center">
                  <label className="sm:col-span-4 text-xs font-medium text-zinc-300">
                    Current Password
                  </label>
                  <div className="sm:col-span-8">
                    <input
                      type="password"
                      required
                      value={currentPassword}
                      onChange={(e) => setCurrentPassword(e.target.value)}
                      placeholder="Enter current password"
                      className="w-full h-10 rounded-lg border border-zinc-800 bg-[#09090B] px-3.5 text-xs text-zinc-100 placeholder:text-zinc-600 focus:border-zinc-600 focus:outline-none"
                    />
                  </div>
                </div>

                <div className="px-5 py-4 grid grid-cols-1 sm:grid-cols-12 gap-3 items-center">
                  <label className="sm:col-span-4 text-xs font-medium text-zinc-300">
                    New Password
                  </label>
                  <div className="sm:col-span-8">
                    <input
                      type="password"
                      required
                      minLength={6}
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      placeholder="At least 6 characters"
                      className="w-full h-10 rounded-lg border border-zinc-800 bg-[#09090B] px-3.5 text-xs text-zinc-100 placeholder:text-zinc-600 focus:border-zinc-600 focus:outline-none"
                    />
                  </div>
                </div>

                <div className="px-5 py-4 grid grid-cols-1 sm:grid-cols-12 gap-3 items-center">
                  <label className="sm:col-span-4 text-xs font-medium text-zinc-300">
                    Confirm New Password
                  </label>
                  <div className="sm:col-span-8">
                    <input
                      type="password"
                      required
                      minLength={6}
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      placeholder="Confirm new password"
                      className="w-full h-10 rounded-lg border border-zinc-800 bg-[#09090B] px-3.5 text-xs text-zinc-100 placeholder:text-zinc-600 focus:border-zinc-600 focus:outline-none"
                    />
                  </div>
                </div>

                <div className="px-5 py-4 flex justify-end bg-[#09090B]/40">
                  <button
                    type="submit"
                    disabled={updatingPassword}
                    className="h-9 px-4 rounded-lg bg-[#09090B] border border-zinc-700 hover:border-zinc-500 text-xs font-medium text-zinc-100 inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 transition-colors"
                  >
                    <Key className="w-3.5 h-3.5 text-emerald-400" strokeWidth={1.75} />
                    <span>{updatingPassword ? 'Updating...' : 'Update Password'}</span>
                  </button>
                </div>
              </form>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}

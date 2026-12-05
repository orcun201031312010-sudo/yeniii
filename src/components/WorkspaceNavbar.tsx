import React, { useEffect, useRef, useState } from 'react';
import {
  Bell,
  Check,
  CheckCheck,
  ChevronDown,
  ChevronsUpDown,
  Cookie,
  Crown,
  Gift,
  LayoutGrid,
  LogOut,
  Pin,
  Search,
  Settings,
  Shield,
  Trophy,
  Volume2,
  VolumeX,
  Zap,
} from 'lucide-react';
import type { Campaign, PublicUser, UserNotification } from '../../shared/types';
import { ClipfyLogo } from './BrandMark';
import { CreditsPopover } from './CreditsPopover';
import { isStudioSoundEnabled, toggleStudioSound } from '../utils/studioSound';

interface WorkspaceNavbarProps {
  user: PublicUser;
  onUserUpdated?: (user: PublicUser) => void;
  campaigns: Campaign[];
  activeCampaign: Campaign | null;
  planStatusLabel: string;
  cookieReady: boolean;
  notifications: UserNotification[];
  unreadNotifCount: number;
  hasUnreadSupport: boolean;
  onGoHome: () => void;
  onSelectCampaign: (campaign: Campaign | null) => void;
  onOpenCommandPalette: () => void;
  onOpenLeaderboard: () => void;
  onOpenReferrals: () => void;
  onMarkNotificationsRead: (notificationId?: string) => void;
  onAnalyzeNotificationCampaign: (campaignUrl: string) => void;
  onOpenAdmin: () => void;
  onOpenAccount: () => void;
  onOpenPricing: () => void;
  onOpenCookieSettings: () => void;
  onSignOut: () => void;
}

function getInitials(user: PublicUser): string {
  const source = (user.name || user.handle || user.email || 'U').trim();
  const clean = source.replace(/^@/, '');
  const parts = clean.split(/[\s._-]+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return clean.slice(0, 2).toUpperCase();
}

function getShortPlanTag(planStatusLabel: string): { label: string; isPaid: boolean } {
  const normalized = planStatusLabel.toLowerCase();
  if (normalized.includes('agency')) return { label: 'AGENCY', isPaid: true };
  if (normalized.includes('team')) return { label: 'TEAM', isPaid: true };
  if (normalized.includes('trial')) return { label: 'TRIAL', isPaid: true };
  if (normalized.includes('pro')) return { label: 'PRO', isPaid: true };
  return { label: 'FREE', isPaid: false };
}

export function WorkspaceNavbar({
  user,
  onUserUpdated,
  campaigns,
  activeCampaign,
  planStatusLabel,
  cookieReady,
  notifications,
  unreadNotifCount,
  hasUnreadSupport,
  onGoHome,
  onSelectCampaign,
  onOpenCommandPalette,
  onOpenLeaderboard,
  onOpenReferrals,
  onMarkNotificationsRead,
  onAnalyzeNotificationCampaign,
  onOpenAdmin,
  onOpenAccount,
  onOpenPricing,
  onOpenCookieSettings,
  onSignOut,
}: WorkspaceNavbarProps) {
  const [campaignMenuOpen, setCampaignMenuOpen] = useState(false);
  const [notifPopoverOpen, setNotifPopoverOpen] = useState(false);
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const [soundEnabled, setSoundEnabled] = useState<boolean>(() => isStudioSoundEnabled());
  const navRef = useRef<HTMLElement>(null);

  useEffect(() => {
    function handleOutsideClick(e: MouseEvent) {
      if (navRef.current && !navRef.current.contains(e.target as Node)) {
        setCampaignMenuOpen(false);
        setNotifPopoverOpen(false);
        setUserMenuOpen(false);
      }
    }
    function handleEscape(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        setCampaignMenuOpen(false);
        setNotifPopoverOpen(false);
        setUserMenuOpen(false);
      }
    }
    document.addEventListener('mousedown', handleOutsideClick);
    document.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('mousedown', handleOutsideClick);
      document.removeEventListener('keydown', handleEscape);
    };
  }, []);

  const displayName = user.name || user.handle || user.email.split('@')[0] || 'Creator';
  const initials = getInitials(user);
  const planTag = getShortPlanTag(planStatusLabel);
  const isAdmin = Boolean(user.is_admin || user.isModerator);

  function closeAllMenus() {
    setCampaignMenuOpen(false);
    setNotifPopoverOpen(false);
    setUserMenuOpen(false);
  }

  return (
    <header
      ref={navRef}
      className="sticky top-0 z-40 bg-[#09090B]/85 backdrop-blur-xl border-b border-white/[0.07] before:pointer-events-none before:absolute before:inset-x-0 before:top-0 before:h-px before:bg-gradient-to-r before:from-transparent before:via-white/15 before:to-transparent"
    >
      <div className="max-w-6xl mx-auto px-3 sm:px-6 h-14 flex items-center justify-between gap-2 sm:gap-3">
        {/* Left Section: Linear / Vercel Breadcrumb Context */}
        <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
          <button
            type="button"
            onClick={() => {
              closeAllMenus();
              onGoHome();
            }}
            title="Clipfy Home"
            className="flex items-center shrink-0 hover:opacity-95 transition-opacity cursor-pointer rounded-md focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-emerald-400"
          >
            <ClipfyLogo size="sm" showStoryPopover />
          </button>

          <span aria-hidden="true" className="text-zinc-700 select-none text-sm shrink-0">
            /
          </span>

          {/* Campaign Switcher Breadcrumb Dropdown */}
          <div className="relative min-w-0">
            <button
              type="button"
              onClick={() => {
                setNotifPopoverOpen(false);
                setUserMenuOpen(false);
                setCampaignMenuOpen((v) => !v);
              }}
              aria-expanded={campaignMenuOpen}
              aria-haspopup="listbox"
              title={activeCampaign ? activeCampaign.title : 'Workspace Overview'}
              className={`max-w-[132px] sm:max-w-[230px] px-2 sm:px-2.5 py-1.5 rounded-lg inline-flex items-center gap-1.5 text-xs sm:text-sm font-medium transition-colors cursor-pointer min-w-0 ${
                campaignMenuOpen
                  ? 'bg-white/[0.08] text-zinc-100'
                  : 'text-zinc-200 hover:bg-white/[0.06] hover:text-zinc-50'
              }`}
            >
              <span className="truncate">
                {activeCampaign ? activeCampaign.title : 'Workspace Overview'}
              </span>
              <ChevronsUpDown
                className="w-3.5 h-3.5 text-zinc-500 shrink-0"
                strokeWidth={1.75}
              />
            </button>

            {campaignMenuOpen && (
              <div
                role="listbox"
                aria-label="Switch campaign brief"
                className="absolute left-0 mt-2 w-72 sm:w-80 bg-[#111113] border border-zinc-800 rounded-xl shadow-2xl p-1.5 z-50 animate-studio-modal"
              >
                <div className="px-2.5 py-1.5 flex items-center justify-between text-[11px] font-medium text-zinc-500">
                  <span>Campaign Context</span>
                  <span className="font-mono-num">{campaigns.length} saved</span>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    onSelectCampaign(null);
                    setCampaignMenuOpen(false);
                  }}
                  className={`w-full px-2.5 py-2 rounded-lg text-xs flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                    !activeCampaign
                      ? 'bg-white/[0.07] text-zinc-100 font-medium'
                      : 'text-zinc-300 hover:bg-white/[0.05] hover:text-zinc-100'
                  }`}
                >
                  <span className="inline-flex items-center gap-2 min-w-0">
                    <LayoutGrid className="w-3.5 h-3.5 text-zinc-400 shrink-0" strokeWidth={1.75} />
                    <span className="truncate">Workspace Overview</span>
                  </span>
                  {!activeCampaign && (
                    <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0" strokeWidth={2} />
                  )}
                </button>

                {campaigns.length > 0 ? (
                  <div className="mt-1 pt-1 border-t border-zinc-800/80 max-h-64 overflow-y-auto space-y-0.5">
                    {campaigns.map((c) => {
                      const isSelected = activeCampaign?.id === c.id;
                      return (
                        <button
                          key={c.id}
                          type="button"
                          onClick={() => {
                            onSelectCampaign(c);
                            setCampaignMenuOpen(false);
                          }}
                          className={`w-full px-2.5 py-2 rounded-lg text-xs flex items-center justify-between gap-2.5 transition-colors cursor-pointer text-left ${
                            isSelected
                              ? 'bg-white/[0.07] text-zinc-100 font-medium'
                              : 'text-zinc-300 hover:bg-white/[0.05] hover:text-zinc-100'
                          }`}
                        >
                          <div className="min-w-0 flex items-center gap-2">
                            {c.isPinned && (
                              <Pin className="w-3 h-3 text-amber-400 shrink-0" strokeWidth={1.75} />
                            )}
                            <span className="truncate">{c.title}</span>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            {typeof c.cpmRate === 'number' && c.cpmRate > 0 && (
                              <span className="font-mono-num text-[11px] text-emerald-400">
                                ${c.cpmRate.toFixed(2)}
                              </span>
                            )}
                            {isSelected && (
                              <Check className="w-3.5 h-3.5 text-emerald-400" strokeWidth={2} />
                            )}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                ) : (
                  <div className="mt-1 pt-2 px-2.5 pb-2 border-t border-zinc-800/80 text-[11px] text-zinc-500">
                    Analyze a campaign URL below to populate quick switching.
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Compact Command Palette Trigger (⌘K) */}
          <button
            type="button"
            onClick={() => {
              closeAllMenus();
              onOpenCommandPalette();
            }}
            title="Open Command Palette (⌘K)"
            className="hidden md:inline-flex items-center gap-1.5 px-2 py-1 rounded-md bg-white/[0.03] border border-white/[0.08] hover:border-white/20 text-xs text-zinc-400 hover:text-zinc-200 transition-colors cursor-pointer whitespace-nowrap shrink-0 ml-1"
          >
            <Search className="w-3 h-3" strokeWidth={1.75} />
            <span className="font-code text-[11px]">⌘K</span>
          </button>
        </div>

        {/* Right Section: Ghost Icon Triggers + Admin Pill + Unified User Studio Dropdown */}
        <div className="flex items-center gap-1.5 shrink-0">
          {/* Daily Clipper Streak Pill */}
          <div className="relative group hidden sm:block mr-1">
            <div
              aria-label={`Daily Clipper Streak: ${Math.max(1, user.streakDays ?? 1).toLocaleString('en-US')} days`}
              className="h-7 px-2.5 rounded-md border text-[11px] font-code font-medium inline-flex items-center gap-1 select-none bg-amber-500/10 border-amber-500/30 text-amber-300"
            >
              <Zap
                className="w-3 h-3 text-amber-400"
                strokeWidth={2}
              />
              <span>{Math.max(1, user.streakDays ?? 1).toLocaleString('en-US')}d Streak</span>
            </div>
            <span className="pointer-events-none opacity-0 group-hover:opacity-100 transition-opacity duration-150 absolute left-1/2 -translate-x-1/2 top-full mt-1.5 px-2.5 py-1 rounded-md bg-[#18181B] border border-zinc-800 text-[11px] font-medium text-zinc-200 whitespace-nowrap shadow-xl z-50">
              Analyze a campaign or log a clip daily to build your streak
            </span>
          </div>

          {/* Borderless Ghost Icon Buttons with clean hover tooltips */}
          <div className="flex items-center gap-0.5">
            {/* Studio Sound FX Toggle */}
            <div className="relative group hidden sm:block">
              <button
                type="button"
                onClick={() => setSoundEnabled(toggleStudioSound())}
                aria-label={soundEnabled ? 'Mute Studio Sound FX' : 'Enable Studio Sound FX'}
                aria-pressed={soundEnabled}
                className="w-8 h-8 rounded-lg inline-flex items-center justify-center text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.06] transition-colors cursor-pointer"
              >
                {soundEnabled ? (
                  <Volume2 className="w-4 h-4 text-emerald-400" strokeWidth={1.75} />
                ) : (
                  <VolumeX className="w-4 h-4 text-zinc-500" strokeWidth={1.75} />
                )}
              </button>
              <span className="pointer-events-none opacity-0 group-hover:opacity-100 transition-opacity duration-150 absolute left-1/2 -translate-x-1/2 top-full mt-1.5 px-2 py-1 rounded-md bg-[#18181B] border border-zinc-800 text-[11px] font-medium text-zinc-200 whitespace-nowrap shadow-xl z-50">
                {soundEnabled ? 'Studio Sound FX: On' : 'Studio Sound FX: Muted'}
              </span>
            </div>

            <div className="relative group hidden sm:block">
              <button
                type="button"
                onClick={() => {
                  closeAllMenus();
                  onOpenLeaderboard();
                }}
                aria-label="Open Leaderboard"
                className="w-8 h-8 rounded-lg inline-flex items-center justify-center text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.06] transition-colors cursor-pointer"
              >
                <Trophy className="w-4 h-4" strokeWidth={1.75} />
              </button>
              <span className="pointer-events-none opacity-0 group-hover:opacity-100 transition-opacity duration-150 absolute left-1/2 -translate-x-1/2 top-full mt-1.5 px-2 py-1 rounded-md bg-[#18181B] border border-zinc-800 text-[11px] font-medium text-zinc-200 whitespace-nowrap shadow-xl z-50">
                Leaderboard
              </span>
            </div>

            <div className="relative group hidden sm:block">
              <button
                type="button"
                onClick={() => {
                  closeAllMenus();
                  onOpenReferrals();
                }}
                aria-label="Open Referrals"
                className="w-8 h-8 rounded-lg inline-flex items-center justify-center text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.06] transition-colors cursor-pointer"
              >
                <Gift className="w-4 h-4" strokeWidth={1.75} />
              </button>
              <span className="pointer-events-none opacity-0 group-hover:opacity-100 transition-opacity duration-150 absolute left-1/2 -translate-x-1/2 top-full mt-1.5 px-2 py-1 rounded-md bg-[#18181B] border border-zinc-800 text-[11px] font-medium text-zinc-200 whitespace-nowrap shadow-xl z-50">
                Referrals
              </span>
            </div>

            {/* Notification Bell + Alert Popover */}
            <div className="relative group">
              <button
                type="button"
                onClick={() => {
                  setCampaignMenuOpen(false);
                  setUserMenuOpen(false);
                  setNotifPopoverOpen((v) => !v);
                }}
                aria-label="Watchlist and Budget Alerts"
                aria-expanded={notifPopoverOpen}
                className={`relative w-8 h-8 rounded-lg inline-flex items-center justify-center transition-colors cursor-pointer ${
                  notifPopoverOpen
                    ? 'bg-white/[0.08] text-zinc-100'
                    : 'text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.06]'
                }`}
              >
                <Bell className="w-4 h-4" strokeWidth={1.75} />
                {unreadNotifCount > 0 && (
                  <span
                    aria-label={`${unreadNotifCount} unread notifications`}
                    className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-amber-400 ring-2 ring-[#09090B]"
                  />
                )}
              </button>
              {!notifPopoverOpen && (
                <span className="pointer-events-none opacity-0 group-hover:opacity-100 transition-opacity duration-150 absolute left-1/2 -translate-x-1/2 top-full mt-1.5 px-2 py-1 rounded-md bg-[#18181B] border border-zinc-800 text-[11px] font-medium text-zinc-200 whitespace-nowrap shadow-xl z-50">
                  {unreadNotifCount > 0
                    ? `Notifications (${unreadNotifCount})`
                    : 'Notifications'}
                </span>
              )}

              {notifPopoverOpen && (
                <div className="fixed inset-x-3 top-16 sm:inset-auto sm:absolute sm:right-0 sm:top-auto sm:mt-2 w-auto sm:w-96 rounded-xl bg-[#111113] border border-zinc-800 shadow-2xl z-50 overflow-hidden animate-studio-modal">
                  <div className="px-4 py-2.5 border-b border-zinc-800/80 flex items-center justify-between gap-2 bg-[#09090B]">
                    <span className="text-xs font-medium text-zinc-200 flex items-center gap-1.5">
                      <Bell className="w-3.5 h-3.5 text-amber-400" strokeWidth={1.75} />
                      <span>Watchlist Alerts ({unreadNotifCount} unread)</span>
                    </span>
                    {unreadNotifCount > 0 && (
                      <button
                        type="button"
                        onClick={() => onMarkNotificationsRead()}
                        className="text-[11px] font-medium text-indigo-400 hover:text-indigo-300 inline-flex items-center gap-1 cursor-pointer"
                      >
                        <CheckCheck className="w-3.5 h-3.5" strokeWidth={1.75} />
                        <span>Mark all read</span>
                      </button>
                    )}
                  </div>

                  <div className="max-h-80 overflow-y-auto divide-y divide-zinc-800/70">
                    {notifications.length === 0 ? (
                      <div className="p-6 text-center text-xs text-zinc-500">
                        No alerts yet. Click <span className="font-medium text-zinc-300">Watch Campaign</span> on any brief to receive alerts when remaining budget drops below 25%.
                      </div>
                    ) : (
                      notifications.map((n) => (
                        <button
                          key={n.id}
                          type="button"
                          onClick={() => {
                            if (!n.read) onMarkNotificationsRead(n.id);
                            if (n.campaignUrl) {
                              setNotifPopoverOpen(false);
                              onAnalyzeNotificationCampaign(n.campaignUrl);
                            }
                          }}
                          className={`w-full text-left p-3.5 space-y-1 text-xs cursor-pointer transition-colors ${
                            n.read
                              ? 'bg-transparent hover:bg-zinc-900/60 text-zinc-400'
                              : 'bg-indigo-500/10 hover:bg-indigo-500/15 text-zinc-100'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-medium text-zinc-100">{n.title}</span>
                            {!n.read && (
                              <span className="w-1.5 h-1.5 rounded-full bg-indigo-400 shrink-0" />
                            )}
                          </div>
                          <p className="text-[11px] leading-relaxed text-zinc-400">
                            {n.message}
                          </p>
                          <div className="text-[10px] font-mono-num text-zinc-500">
                            {new Date(n.createdAt).toLocaleString('en-US')}
                          </div>
                        </button>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Subtle Admin Trigger (Admins Only) */}
          {isAdmin && (
            <button
              type="button"
              onClick={() => {
                closeAllMenus();
                onOpenAdmin();
              }}
              title={
                hasUnreadSupport
                  ? 'Open Admin Console (Unread support chat)'
                  : 'Open Admin Console'
              }
              className="relative px-2.5 py-1 rounded-md bg-indigo-500/10 border border-indigo-500/25 hover:bg-indigo-500/20 text-indigo-300 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap shrink-0 ml-0.5"
            >
              <Shield className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} />
              <span className="hidden sm:inline">Admin</span>
              {hasUnreadSupport && (
                <span
                  aria-label="Unread live support messages"
                  className="w-2 h-2 rounded-full bg-emerald-400 ring-2 ring-[#09090B] shrink-0"
                />
              )}
            </button>
          )}

          {/* Credits Popover Pill */}
          <CreditsPopover
            user={user}
            onUserUpdated={onUserUpdated}
            onOpenPricing={onOpenPricing}
          />

          {/* Unified User Studio Dropdown */}
          <div className="relative ml-0.5">
            <button
              type="button"
              onClick={() => {
                setCampaignMenuOpen(false);
                setNotifPopoverOpen(false);
                setUserMenuOpen((v) => !v);
              }}
              aria-expanded={userMenuOpen}
              aria-haspopup="menu"
              className="flex items-center gap-2 pl-2 pr-2 py-1 rounded-lg bg-white/[0.04] border border-white/[0.08] hover:border-white/20 transition-colors cursor-pointer shrink-0"
            >
              <span className="w-[22px] h-[22px] rounded-full bg-zinc-800 border border-white/10 text-[10px] font-semibold text-zinc-100 inline-flex items-center justify-center shrink-0">
                {initials}
              </span>
              <span className="hidden sm:inline text-xs font-medium text-zinc-200 max-w-[120px] truncate">
                {displayName}
              </span>
              <span
                className={`px-1.5 py-0.5 rounded text-[10px] font-semibold uppercase tracking-wider shrink-0 ${
                  planTag.isPaid
                    ? 'text-emerald-400 bg-emerald-500/10'
                    : 'text-zinc-400 bg-white/[0.06]'
                }`}
              >
                {planTag.label}
              </span>
              <ChevronDown
                className={`w-3.5 h-3.5 text-zinc-400 shrink-0 transition-transform duration-150 ${
                  userMenuOpen ? 'rotate-180' : ''
                }`}
                strokeWidth={1.75}
              />
            </button>

            {userMenuOpen && (
              <div
                role="menu"
                className="absolute right-0 mt-2 w-60 bg-[#111113] border border-zinc-800 rounded-xl shadow-2xl p-1.5 z-50 animate-studio-modal"
              >
                {/* User Email & Current Plan Header */}
                <div className="px-2.5 py-2 border-b border-zinc-800/80 mb-1 space-y-0.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-zinc-100 truncate">
                      {displayName}
                    </span>
                    <span
                      className={`px-1.5 py-0.5 rounded text-[10px] font-semibold uppercase tracking-wider shrink-0 ${
                        planTag.isPaid
                          ? 'text-emerald-400 bg-emerald-500/10'
                          : 'text-zinc-400 bg-white/[0.06]'
                      }`}
                    >
                      {planStatusLabel}
                    </span>
                  </div>
                  <div className="text-[11px] text-zinc-500 truncate">{user.email}</div>
                </div>

                {/* Live Session Status Row */}
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setUserMenuOpen(false);
                    onOpenCookieSettings();
                  }}
                  className="w-full px-2.5 py-2 rounded-lg text-xs flex items-center justify-between gap-2 text-zinc-200 hover:bg-white/[0.06] transition-colors cursor-pointer"
                >
                  <span className="inline-flex items-center gap-2 min-w-0">
                    <Cookie
                      className={`w-3.5 h-3.5 shrink-0 ${
                        cookieReady ? 'text-emerald-400' : 'text-amber-400'
                      }`}
                      strokeWidth={1.75}
                    />
                    <span className="truncate">
                      {cookieReady ? 'Session & Cookie Ready' : 'Session Cookie Setup'}
                    </span>
                  </span>
                  <span
                    className={`w-2 h-2 rounded-full shrink-0 ${
                      cookieReady ? 'bg-emerald-400' : 'bg-amber-400'
                    }`}
                  />
                </button>

                <div className="my-1 border-t border-zinc-800/80" />

                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setUserMenuOpen(false);
                    onOpenAccount();
                  }}
                  className="w-full px-2.5 py-2 rounded-lg text-xs flex items-center gap-2 text-zinc-200 hover:bg-white/[0.06] transition-colors cursor-pointer"
                >
                  <Settings className="w-3.5 h-3.5 text-zinc-400 shrink-0" strokeWidth={1.75} />
                  <span>Account &amp; Billing</span>
                </button>

                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setUserMenuOpen(false);
                    onOpenPricing();
                  }}
                  className="w-full px-2.5 py-2 rounded-lg text-xs flex items-center gap-2 text-zinc-200 hover:bg-white/[0.06] transition-colors cursor-pointer"
                >
                  <Crown className="w-3.5 h-3.5 text-emerald-400 shrink-0" strokeWidth={1.75} />
                  <span>Upgrade / Manage Plan</span>
                </button>

                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setUserMenuOpen(false);
                    onOpenCommandPalette();
                  }}
                  className="md:hidden w-full px-2.5 py-2 rounded-lg text-xs flex items-center justify-between gap-2 text-zinc-200 hover:bg-white/[0.06] transition-colors cursor-pointer"
                >
                  <span className="inline-flex items-center gap-2">
                    <Search className="w-3.5 h-3.5 text-zinc-400 shrink-0" strokeWidth={1.75} />
                    <span>Command Palette</span>
                  </span>
                  <span className="font-code text-[10px] text-zinc-500">⌘K</span>
                </button>

                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setUserMenuOpen(false);
                    onOpenLeaderboard();
                  }}
                  className="w-full px-2.5 py-2 rounded-lg text-xs flex items-center gap-2 text-zinc-200 hover:bg-white/[0.06] transition-colors cursor-pointer"
                >
                  <Trophy className="w-3.5 h-3.5 text-amber-400 shrink-0" strokeWidth={1.75} />
                  <span>Leaderboard</span>
                </button>

                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setUserMenuOpen(false);
                    onOpenReferrals();
                  }}
                  className="w-full px-2.5 py-2 rounded-lg text-xs flex items-center gap-2 text-zinc-200 hover:bg-white/[0.06] transition-colors cursor-pointer"
                >
                  <Gift className="w-3.5 h-3.5 text-indigo-400 shrink-0" strokeWidth={1.75} />
                  <span>Referral Program</span>
                </button>

                <div className="my-1 border-t border-zinc-800/80" />

                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setUserMenuOpen(false);
                    onSignOut();
                  }}
                  className="w-full px-2.5 py-2 rounded-lg text-xs flex items-center gap-2 text-rose-400 hover:bg-rose-500/10 transition-colors cursor-pointer"
                >
                  <LogOut className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} />
                  <span>Sign Out</span>
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Mobile Compact Action Strip (< 640px): zero horizontal page overflow */}
      <div className="sm:hidden border-t border-white/[0.06] bg-[#09090B]/95 px-3 py-1.5 flex items-center gap-1.5 overflow-x-auto scrollbar-none">
        <span
          aria-label={`Daily Clipper Streak: ${Math.max(1, user.streakDays ?? 1).toLocaleString('en-US')} days`}
          className="h-7 px-2 rounded-md border text-[11px] font-code font-medium inline-flex items-center gap-1 select-none bg-amber-500/10 border-amber-500/30 text-amber-300 whitespace-nowrap shrink-0"
        >
          <Zap className="w-3 h-3 text-amber-400" strokeWidth={2} />
          <span>{Math.max(1, user.streakDays ?? 1).toLocaleString('en-US')}d Streak</span>
        </span>

        <button
          type="button"
          onClick={() => setSoundEnabled(toggleStudioSound())}
          aria-pressed={soundEnabled}
          className="h-7 px-2.5 rounded-md bg-white/[0.03] border border-white/[0.08] text-[11px] font-medium text-zinc-300 inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
        >
          {soundEnabled ? (
            <Volume2 className="w-3 h-3 text-emerald-400" strokeWidth={1.75} />
          ) : (
            <VolumeX className="w-3 h-3 text-zinc-500" strokeWidth={1.75} />
          )}
          <span>{soundEnabled ? 'Sound On' : 'Muted'}</span>
        </button>

        <button
          type="button"
          onClick={() => {
            closeAllMenus();
            onOpenLeaderboard();
          }}
          className="h-7 px-2.5 rounded-md bg-white/[0.03] border border-white/[0.08] text-[11px] font-medium text-zinc-300 inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Trophy className="w-3 h-3 text-amber-400" strokeWidth={1.75} />
          <span>Leaderboard</span>
        </button>

        <button
          type="button"
          onClick={() => {
            closeAllMenus();
            onOpenReferrals();
          }}
          className="h-7 px-2.5 rounded-md bg-white/[0.03] border border-white/[0.08] text-[11px] font-medium text-zinc-300 inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Gift className="w-3 h-3 text-indigo-400" strokeWidth={1.75} />
          <span>Referrals</span>
        </button>

        <button
          type="button"
          onClick={() => {
            setCampaignMenuOpen(false);
            setUserMenuOpen(false);
            setNotifPopoverOpen((v) => !v);
          }}
          className="h-7 px-2.5 rounded-md bg-white/[0.03] border border-white/[0.08] text-[11px] font-medium text-zinc-300 inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Bell className="w-3 h-3 text-amber-400" strokeWidth={1.75} />
          <span>Alerts{unreadNotifCount > 0 ? ` (${unreadNotifCount})` : ''}</span>
        </button>

        {isAdmin && (
          <button
            type="button"
            onClick={() => {
              closeAllMenus();
              onOpenAdmin();
            }}
            className="h-7 px-2.5 rounded-md bg-indigo-500/10 border border-indigo-500/25 text-[11px] font-medium text-indigo-300 inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Shield className="w-3 h-3" strokeWidth={1.75} />
            <span>Admin</span>
          </button>
        )}
      </div>
    </header>
  );
}

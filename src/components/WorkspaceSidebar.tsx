import React from 'react';
import {
  Award,
  FileText,
  FolderKanban,
  Gift,
  PanelLeftClose,
  PanelLeftOpen,
  Radar,
  Radio,
  Settings,
  Shield,
  ShieldCheck,
  Trophy,
  Wand2,
  X,
} from 'lucide-react';
import type { PublicUser } from '../../shared/types';
import { ClipfyLogo } from './BrandMark';

export type SidebarTabId =
  | 'brief'
  | 'studio'
  | 'shield'
  | 'radar'
  | 'channels'
  | 'my_clips'
  | 'leaderboard'
  | 'referrals'
  | 'flex'
  | 'settings'
  | 'inbox';

interface WorkspaceSidebarProps {
  user: PublicUser;
  activeTab: SidebarTabId;
  collapsed: boolean;
  mobileOpen: boolean;
  activeCampaignTopCount: number;
  radarCount: number;
  connectedChannelsCount: number;
  trackedClipsCount: number;
  hasUnreadSupport: boolean;
  onSelectTab: (tab: SidebarTabId) => void;
  onToggleCollapse: () => void;
  onCloseMobile: () => void;
  onOpenLeaderboard: () => void;
  onOpenReferrals: () => void;
  onOpenFlexCard: () => void;
  onOpenAdmin: () => void;
  onOpenAccount: () => void;
}

interface SidebarNavItem {
  id: SidebarTabId;
  label: string;
  icon: React.ComponentType<{ className?: string; strokeWidth?: number }>;
  badge?: number | null;
}

export function WorkspaceSidebar({
  user,
  activeTab,
  collapsed,
  mobileOpen,
  activeCampaignTopCount,
  radarCount,
  connectedChannelsCount,
  trackedClipsCount,
  hasUnreadSupport,
  onSelectTab,
  onToggleCollapse,
  onCloseMobile,
  onOpenLeaderboard,
  onOpenReferrals,
  onOpenFlexCard,
  onOpenAdmin,
  onOpenAccount,
}: WorkspaceSidebarProps) {
  const isStaff = Boolean(user.is_admin || user.isModerator);
  const referralProgress = Math.min(3, Math.max(0, Number(user.referredCount || 0)));

  const studioTools: SidebarNavItem[] = [
    {
      id: 'brief',
      label: 'Brief & Top 5',
      icon: FileText,
      badge: activeCampaignTopCount > 0 ? activeCampaignTopCount : null,
    },
    {
      id: 'studio',
      label: 'AI Hook Studio',
      icon: Wand2,
    },
    {
      id: 'shield',
      label: 'Rejection Shield',
      icon: ShieldCheck,
    },
    {
      id: 'radar',
      label: 'Campaign Radar',
      icon: Radar,
      badge: radarCount > 0 ? radarCount : null,
    },
    {
      id: 'channels',
      label: 'Connected Channels',
      icon: Radio,
      badge: connectedChannelsCount > 0 ? connectedChannelsCount : null,
    },
    {
      id: 'my_clips',
      label: 'My Clips',
      icon: FolderKanban,
      badge: trackedClipsCount > 0 ? trackedClipsCount : null,
    },
  ];

  const renderRailContent = (isMobileDrawer: boolean) => {
    const isCollapsedDesktop = !isMobileDrawer && collapsed;

    return (
      <div className="flex flex-col h-full bg-[#09090B] text-zinc-200 select-none">
        {isMobileDrawer && (
          <div className="h-14 px-4 flex items-center justify-between border-b border-zinc-800/80 shrink-0">
            <ClipfyLogo size="sm" />
            <button
              type="button"
              onClick={onCloseMobile}
              aria-label="Close navigation menu"
              className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800 cursor-pointer transition-colors"
            >
              <X className="w-4 h-4" strokeWidth={1.75} />
            </button>
          </div>
        )}

        <div className="flex-1 overflow-y-auto px-2.5 py-4 space-y-6">
          {/* Studio Tools Section */}
          <div className="space-y-1">
            {!isCollapsedDesktop && (
              <div className="px-2.5 pb-1.5 text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
                Studio Tools
              </div>
            )}
            <nav aria-label="Studio Tools" className="space-y-1">
              {studioTools.map((item) => {
                const Icon = item.icon;
                const isActive = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      onSelectTab(item.id);
                      if (isMobileDrawer) onCloseMobile();
                    }}
                    title={isCollapsedDesktop ? item.label : undefined}
                    aria-current={isActive ? 'page' : undefined}
                    className={`w-full flex items-center ${
                      isCollapsedDesktop ? 'justify-center px-2' : 'justify-between px-2.5'
                    } py-2 rounded-lg text-xs font-medium transition-colors cursor-pointer border ${
                      isActive
                        ? 'bg-[#141417] border-zinc-800 text-zinc-100 shadow-[inset_0_1px_0_0_rgba(255,255,255,0.04)]'
                        : 'border-transparent text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.04]'
                    }`}
                  >
                    <span className="inline-flex items-center gap-2.5 min-w-0">
                      <Icon
                        className={`w-4 h-4 shrink-0 ${
                          isActive ? 'text-emerald-400' : 'text-zinc-400'
                        }`}
                        strokeWidth={1.75}
                      />
                      {!isCollapsedDesktop && (
                        <span className="truncate">{item.label}</span>
                      )}
                    </span>
                    {!isCollapsedDesktop && item.badge !== null && item.badge !== undefined && (
                      <span
                        className={`px-1.5 py-0.5 rounded-md font-mono-num text-[10px] leading-none shrink-0 tabular-nums ${
                          isActive
                            ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/25'
                            : 'bg-zinc-900 text-zinc-400 border border-zinc-800'
                        }`}
                      >
                        {item.badge}
                      </span>
                    )}
                  </button>
                );
              })}
            </nav>
          </div>

          {/* Growth & Rewards Section */}
          <div className="space-y-1">
            {!isCollapsedDesktop ? (
              <div className="px-2.5 pb-1.5 text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
                Growth &amp; Rewards
              </div>
            ) : (
              <div className="mx-2 border-t border-zinc-800/80 my-2" />
            )}
            <div className="space-y-1">
              <button
                type="button"
                onClick={() => {
                  onOpenLeaderboard();
                  if (isMobileDrawer) onCloseMobile();
                }}
                title={isCollapsedDesktop ? 'Leaderboard' : undefined}
                aria-current={activeTab === 'leaderboard' ? 'page' : undefined}
                className={`w-full flex items-center ${
                  isCollapsedDesktop ? 'justify-center px-2' : 'justify-between px-2.5'
                } py-2 rounded-lg text-xs font-medium transition-colors cursor-pointer border ${
                  activeTab === 'leaderboard'
                    ? 'bg-[#141417] border-zinc-800 text-zinc-100 shadow-[inset_0_1px_0_0_rgba(255,255,255,0.04)]'
                    : 'border-transparent text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.04]'
                }`}
              >
                <span className="inline-flex items-center gap-2.5 min-w-0">
                  <Trophy
                    className={`w-4 h-4 shrink-0 ${
                      activeTab === 'leaderboard' ? 'text-amber-300' : 'text-amber-400'
                    }`}
                    strokeWidth={1.75}
                  />
                  {!isCollapsedDesktop && <span className="truncate">Leaderboard</span>}
                </span>
              </button>

              <button
                type="button"
                onClick={() => {
                  onOpenReferrals();
                  if (isMobileDrawer) onCloseMobile();
                }}
                title={isCollapsedDesktop ? 'Referrals (3 = Free Pro)' : undefined}
                aria-current={activeTab === 'referrals' ? 'page' : undefined}
                className={`w-full flex items-center ${
                  isCollapsedDesktop ? 'justify-center px-2' : 'justify-between px-2.5'
                } py-2 rounded-lg text-xs font-medium transition-colors cursor-pointer border ${
                  activeTab === 'referrals'
                    ? 'bg-[#141417] border-zinc-800 text-zinc-100 shadow-[inset_0_1px_0_0_rgba(255,255,255,0.04)]'
                    : 'border-transparent text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.04]'
                }`}
              >
                <span className="inline-flex items-center gap-2.5 min-w-0">
                  <Gift className="w-4 h-4 text-emerald-400 shrink-0" strokeWidth={1.75} />
                  {!isCollapsedDesktop && (
                    <span className="truncate">Referrals (3 = Free Pro)</span>
                  )}
                </span>
                {!isCollapsedDesktop && (
                  <span
                    className={`px-1.5 py-0.5 rounded-md font-mono-num text-[10px] leading-none shrink-0 tabular-nums ${
                      activeTab === 'referrals'
                        ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/25'
                        : 'bg-zinc-900 border border-zinc-800 text-zinc-300'
                    }`}
                  >
                    {referralProgress}/3
                  </span>
                )}
              </button>

              <button
                type="button"
                onClick={() => {
                  onOpenFlexCard();
                  if (isMobileDrawer) onCloseMobile();
                }}
                title={isCollapsedDesktop ? 'Flex Card' : undefined}
                aria-current={activeTab === 'flex' ? 'page' : undefined}
                className={`w-full flex items-center ${
                  isCollapsedDesktop ? 'justify-center px-2' : 'justify-between px-2.5'
                } py-2 rounded-lg text-xs font-medium transition-colors cursor-pointer border ${
                  activeTab === 'flex'
                    ? 'bg-[#141417] border-zinc-800 text-zinc-100 shadow-[inset_0_1px_0_0_rgba(255,255,255,0.04)]'
                    : 'border-transparent text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.04]'
                }`}
              >
                <span className="inline-flex items-center gap-2.5 min-w-0">
                  <Award className="w-4 h-4 text-emerald-400 shrink-0" strokeWidth={1.75} />
                  {!isCollapsedDesktop && <span className="truncate">Flex Card</span>}
                </span>
              </button>
            </div>
          </div>
        </div>

        {/* System Footer */}
        <div className="px-2.5 py-3 border-t border-zinc-800/80 space-y-1 shrink-0">
          {isStaff && (
            <button
              type="button"
              onClick={() => {
                onOpenAdmin();
                if (isMobileDrawer) onCloseMobile();
              }}
              title={isCollapsedDesktop ? 'Admin Console' : undefined}
              className={`w-full flex items-center ${
                isCollapsedDesktop ? 'justify-center px-2' : 'justify-between px-2.5'
              } py-2 rounded-lg text-xs font-medium text-indigo-300 hover:text-indigo-200 hover:bg-indigo-500/10 transition-colors cursor-pointer`}
            >
              <span className="inline-flex items-center gap-2.5 min-w-0">
                <Shield className="w-4 h-4 shrink-0" strokeWidth={1.75} />
                {!isCollapsedDesktop && <span className="truncate">Admin Console</span>}
              </span>
              {!isCollapsedDesktop && hasUnreadSupport && (
                <span
                  aria-label="Unread support messages"
                  className="w-2 h-2 rounded-full bg-emerald-400 shrink-0"
                />
              )}
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              onOpenAccount();
              if (isMobileDrawer) onCloseMobile();
            }}
            title={isCollapsedDesktop ? 'Account & Billing' : undefined}
            aria-current={activeTab === 'settings' ? 'page' : undefined}
            className={`w-full flex items-center ${
              isCollapsedDesktop ? 'justify-center px-2' : 'justify-between px-2.5'
            } py-2 rounded-lg text-xs font-medium transition-colors cursor-pointer border ${
              activeTab === 'settings'
                ? 'bg-[#141417] border-zinc-800 text-zinc-100 shadow-[inset_0_1px_0_0_rgba(255,255,255,0.04)]'
                : 'border-transparent text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.04]'
            }`}
          >
            <span className="inline-flex items-center gap-2.5 min-w-0">
              <Settings
                className={`w-4 h-4 shrink-0 ${
                  activeTab === 'settings' ? 'text-emerald-400' : 'text-zinc-400'
                }`}
                strokeWidth={1.75}
              />
              {!isCollapsedDesktop && <span className="truncate">Account &amp; Billing</span>}
            </span>
          </button>

          {!isMobileDrawer && (
            <button
              type="button"
              onClick={onToggleCollapse}
              title={isCollapsedDesktop ? 'Expand sidebar' : 'Collapse sidebar'}
              aria-label={isCollapsedDesktop ? 'Expand sidebar' : 'Collapse sidebar'}
              className={`w-full flex items-center ${
                isCollapsedDesktop ? 'justify-center px-2' : 'justify-between px-2.5'
              } py-2 rounded-lg text-xs font-medium text-zinc-500 hover:text-zinc-200 hover:bg-white/[0.04] transition-colors cursor-pointer`}
            >
              <span className="inline-flex items-center gap-2.5 min-w-0">
                {isCollapsedDesktop ? (
                  <PanelLeftOpen className="w-4 h-4 shrink-0" strokeWidth={1.75} />
                ) : (
                  <PanelLeftClose className="w-4 h-4 shrink-0" strokeWidth={1.75} />
                )}
                {!isCollapsedDesktop && <span className="truncate">Collapse Rail</span>}
              </span>
            </button>
          )}
        </div>
      </div>
    );
  };

  return (
    <>
      {/* Desktop Sticky Left Studio Rail */}
      <aside
        aria-label="Workspace Sidebar"
        className={`hidden md:block shrink-0 self-start border-r border-zinc-800/80 bg-[#09090B] transition-all duration-200 sticky top-14 h-[calc(100vh-3.5rem)] overflow-y-auto z-30 ${
          collapsed ? 'w-16' : 'w-60'
        }`}
      >
        {renderRailContent(false)}
      </aside>

      {/* Mobile Slide-Over Drawer (< 768px) */}
      {mobileOpen && (
        <div
          className="fixed inset-0 z-50 md:hidden flex"
          role="dialog"
          aria-modal="true"
          aria-label="Workspace Navigation"
        >
          <div
            onClick={onCloseMobile}
            className="fixed inset-0 bg-black/70 backdrop-blur-sm"
            aria-hidden="true"
          />
          <aside className="relative w-64 max-w-[82vw] h-full border-r border-zinc-800 bg-[#09090B] shadow-2xl z-10 animate-studio-enter">
            {renderRailContent(true)}
          </aside>
        </div>
      )}
    </>
  );
}

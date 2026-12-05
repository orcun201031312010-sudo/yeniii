import React, { useState, useEffect } from 'react';
import {
  Command,
  Search,
  Briefcase,
  Wand2,
  ShieldCheck,
  Film,
  Sparkles,
  LifeBuoy,
  CreditCard,
  User,
  X,
  ArrowRight,
  Radar,
  Radio,
  Trophy,
  Award,
  Inbox,
} from 'lucide-react';

interface CommandPaletteProps {
  isOpen: boolean;
  onClose: () => void;
  onNavigateTab: (tabId: string) => void;
  onOpenUpgrade: () => void;
  onOpenReferral: () => void;
  onOpenAccount: () => void;
  onOpenSupport: () => void;
}

export function CommandPalette({
  isOpen,
  onClose,
  onNavigateTab,
  onOpenUpgrade,
  onOpenReferral,
  onOpenAccount,
  onOpenSupport,
}: CommandPaletteProps) {
  const [query, setQuery] = useState('');

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        if (isOpen) onClose();
        else {
          // Open
          const trigger = document.getElementById('studio-command-palette-trigger');
          trigger?.click();
        }
      }
      if (e.key === 'Escape' && isOpen) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const actions = [
    {
      id: 'tab_brief',
      label: 'Brief & Top 5',
      category: 'Workspace Tabs',
      icon: Briefcase,
      action: () => {
        onNavigateTab('brief');
        onClose();
      },
    },
    {
      id: 'tab_hook',
      label: 'AI Hook & Timestamp Studio',
      category: 'Workspace Tabs',
      icon: Wand2,
      action: () => {
        onNavigateTab('hook');
        onClose();
      },
    },
    {
      id: 'tab_shield',
      label: 'Pre-Submit Rejection Shield',
      category: 'Workspace Tabs',
      icon: ShieldCheck,
      action: () => {
        onNavigateTab('shield');
        onClose();
      },
    },
    {
      id: 'tab_radar',
      label: 'Campaign Radar (Arbitrage Matrix)',
      category: 'Workspace Tabs',
      icon: Radar,
      action: () => {
        onNavigateTab('radar');
        onClose();
      },
    },
    {
      id: 'tab_channels',
      label: 'Connected Channels & Caption Spinner',
      category: 'Workspace Tabs',
      icon: Radio,
      action: () => {
        onNavigateTab('channels');
        onClose();
      },
    },
    {
      id: 'tab_clips',
      label: 'My Clips & Saved',
      category: 'Workspace Tabs',
      icon: Film,
      action: () => {
        onNavigateTab('clips');
        onClose();
      },
    },
    {
      id: 'tab_leaderboard',
      label: 'Clipper Leaderboard',
      category: 'Growth & Rewards',
      icon: Trophy,
      action: () => {
        onNavigateTab('leaderboard');
        onClose();
      },
    },
    {
      id: 'tab_flex',
      label: 'Clipper Receipt / Flex Card',
      category: 'Growth & Rewards',
      icon: Award,
      action: () => {
        onNavigateTab('flex');
        onClose();
      },
    },
    {
      id: 'modal_upgrade',
      label: 'Pricing & Pro Upgrade',
      category: 'Monetization',
      icon: Sparkles,
      action: () => {
        onOpenUpgrade();
        onClose();
      },
    },
    {
      id: 'modal_referral',
      label: 'Referral Engine (Earn Free Pro)',
      category: 'Growth & Rewards',
      icon: CreditCard,
      action: () => {
        onOpenReferral();
        onClose();
      },
    },
    {
      id: 'modal_account',
      label: 'Account & Billing Settings',
      category: 'Account',
      icon: User,
      action: () => {
        onOpenAccount();
        onClose();
      },
    },
    {
      id: 'tab_inbox',
      label: 'Studio Inbox (Notifications & Pool Alerts)',
      category: 'Account',
      icon: Inbox,
      action: () => {
        onNavigateTab('inbox');
        onClose();
      },
    },
    {
      id: 'modal_support',
      label: 'Contact Support & FAQ',
      category: 'Help',
      icon: LifeBuoy,
      action: () => {
        onOpenSupport();
        onClose();
      },
    },
  ];

  const filtered = actions.filter((item) =>
    item.label.toLowerCase().includes(query.toLowerCase()) ||
    item.category.toLowerCase().includes(query.toLowerCase())
  );

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Studio Command Palette"
      onClick={onClose}
      className="fixed inset-0 z-[9999] flex items-start justify-center pt-20 px-4 bg-black/75 backdrop-blur-sm"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg rounded-xl bg-[#111113] border border-white/[0.08] shadow-[0_28px_80px_rgba(0,0,0,0.85)] overflow-hidden animate-studio-enter"
      >
        <div className="flex items-center gap-3 px-4 py-3.5 border-b border-zinc-800 bg-[#09090B]/60">
          <Search className="w-4 h-4 text-zinc-400 shrink-0" strokeWidth={1.75} />
          <input
            autoFocus
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search commands, tabs, or settings (Cmd+K)..."
            className="w-full bg-transparent text-xs text-zinc-100 placeholder:text-zinc-600 focus:outline-none"
          />
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-md text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800 transition-colors"
          >
            <X className="w-4 h-4" strokeWidth={1.75} />
          </button>
        </div>

        <div className="p-2 max-h-80 overflow-y-auto space-y-1">
          {filtered.length === 0 ? (
            <div className="p-6 text-center text-xs text-zinc-500">
              No matching studio commands found.
            </div>
          ) : (
            filtered.map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={item.action}
                  className="w-full px-3 py-2.5 rounded-lg hover:bg-[#18181B] text-left flex items-center justify-between gap-3 text-xs text-zinc-200 group transition-colors cursor-pointer"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="w-7 h-7 rounded-md bg-[#09090B] border border-zinc-800 flex items-center justify-center text-zinc-400 group-hover:text-indigo-400 group-hover:border-zinc-700 transition-colors shrink-0">
                      <Icon className="w-3.5 h-3.5" strokeWidth={1.75} />
                    </div>
                    <div className="truncate">
                      <div className="font-medium text-zinc-100">{item.label}</div>
                      <div className="text-[10px] text-zinc-500">{item.category}</div>
                    </div>
                  </div>
                  <ArrowRight className="w-3.5 h-3.5 text-zinc-600 group-hover:text-zinc-300 transition-colors shrink-0" strokeWidth={1.75} />
                </button>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}

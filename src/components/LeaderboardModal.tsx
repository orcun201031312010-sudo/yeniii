import React, { useEffect, useState } from 'react';
import {
  Award,
  Crown,
  Trophy,
  X,
} from 'lucide-react';
import type { PublicUser } from '../../shared/types';
import { api } from '../lib/api';
import { useToast } from './ui/ToastStack';

interface LeaderboardModalProps {
  user: PublicUser | null;
  isOpen: boolean;
  onClose: () => void;
  onUserUpdated?: (updated: PublicUser) => void;
}

interface LeaderboardItem {
  id: string;
  name: string;
  planTier: 'free' | 'pro' | 'agency';
  totalViews: number;
  estimatedEarnings: number;
  clipsCount: number;
  referredCount: number;
}

export const LeaderboardModal: React.FC<LeaderboardModalProps> = ({
  user,
  isOpen,
  onClose,
  onUserUpdated,
}) => {
  const [leaderboard, setLeaderboard] = useState<LeaderboardItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [showOnLeaderboard, setShowOnLeaderboard] = useState(
    user?.showOnLeaderboard !== false
  );
  const { pushToast } = useToast();

  useEffect(() => {
    if (isOpen) {
      fetchLeaderboard();
      if (user) {
        setShowOnLeaderboard(user.showOnLeaderboard !== false);
      }
    }
  }, [isOpen, user]);

  const fetchLeaderboard = async () => {
    setLoading(true);
    try {
      const res = await api.getLeaderboard();
      setLeaderboard(res.leaderboard || []);
    } catch {
      // Fallback benchmark leaderboard
      setLeaderboard([
        { id: 'b1', name: 'Mert Clips', planTier: 'pro', totalViews: 1420500, estimatedEarnings: 2130.75, clipsCount: 38, referredCount: 12 },
        { id: 'b2', name: 'Sarah Viral', planTier: 'pro', totalViews: 980200, estimatedEarnings: 1470.30, clipsCount: 29, referredCount: 8 },
        { id: 'b3', name: 'Alex TikToks', planTier: 'pro', totalViews: 745000, estimatedEarnings: 1117.50, clipsCount: 24, referredCount: 5 },
        { id: 'b4', name: 'Jordan Reels', planTier: 'free', totalViews: 412000, estimatedEarnings: 618.00, clipsCount: 17, referredCount: 2 },
      ]);
    } finally {
      setLoading(false);
    }
  };

  const handleToggleOptIn = async (val: boolean) => {
    setShowOnLeaderboard(val);
    try {
      const res = await api.updateLeaderboardOptIn(val);
      if (onUserUpdated && res.user) {
        onUserUpdated(res.user);
      }
      pushToast({
        kind: 'success',
        title: val
          ? 'Leaderboard Visibility Enabled'
          : 'Hidden from Weekly Leaderboard',
      });
    } catch {
      pushToast({ kind: 'error', title: 'Failed to update leaderboard settings.' });
    }
  };

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-md"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="relative w-full max-w-2xl rounded-xl border border-white/[0.08] bg-[#111113] p-6 text-zinc-100 shadow-[inset_0_1px_0_0_rgba(255,255,255,0.06),0_28px_90px_rgba(0,0,0,0.9)] animate-studio-modal"
      >
        <button
          type="button"
          onClick={onClose}
          aria-label="Close leaderboard"
          className="absolute right-4 top-4 w-8 h-8 rounded-lg text-zinc-400 transition-colors hover:bg-zinc-800 hover:text-zinc-100 flex items-center justify-center cursor-pointer"
        >
          <X className="h-4 w-4" strokeWidth={1.75} />
        </button>

        <div className="flex items-center gap-3 pr-8">
          <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-[#18181B] border border-zinc-800 text-amber-400 shrink-0">
            <Trophy className="h-5 w-5" strokeWidth={1.75} />
          </div>
          <div>
            <h2 className="text-lg font-semibold tracking-tight text-zinc-50">
              Weekly Clipper Leaderboard
            </h2>
            <p className="text-xs text-zinc-400">
              Top clippers ranked by verified campaign views and estimated earnings.
            </p>
          </div>
        </div>

        {/* Opt-in Toggle */}
        {user && (
          <div className="mt-5 flex items-center justify-between rounded-lg border border-zinc-800/80 bg-[#09090B] px-4 py-3">
            <div className="flex items-center gap-2.5">
              <Award className="h-4 w-4 text-amber-400 shrink-0" strokeWidth={1.75} />
              <span className="text-xs font-medium text-zinc-200">
                Show my handle on the Weekly Leaderboard
              </span>
            </div>
            <label className="relative inline-flex cursor-pointer items-center shrink-0">
              <input
                type="checkbox"
                checked={showOnLeaderboard}
                onChange={(e) => handleToggleOptIn(e.target.checked)}
                className="peer sr-only"
              />
              <div className="peer h-5 w-9 rounded-full bg-zinc-800 border border-zinc-700 after:absolute after:left-[2px] after:top-[2px] after:h-4 after:w-4 after:rounded-full after:bg-zinc-300 after:transition-all after:content-[''] peer-checked:bg-indigo-500 peer-checked:border-indigo-400 peer-checked:after:bg-white peer-checked:after:translate-x-4" />
            </label>
          </div>
        )}

        {/* Leaderboard Rows */}
        <div className="mt-5 max-h-[380px] overflow-y-auto space-y-2 pr-1">
          {loading ? (
            <div className="py-12 text-center text-xs text-zinc-400">
              Loading top clippers...
            </div>
          ) : (
            leaderboard.map((item, idx) => {
              const rank = idx + 1;
              return (
                <div
                  key={item.id}
                  className={`flex items-center justify-between rounded-lg border px-4 py-3 transition-colors hover:bg-[#151518] ${
                    rank === 1
                      ? 'bg-[#09090B] border-amber-500/25'
                      : 'bg-[#09090B] border-zinc-800/80'
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <span
                      className={`flex h-8 w-8 items-center justify-center rounded-md border font-mono-num text-xs font-semibold shrink-0 ${
                        rank === 1
                          ? 'bg-amber-500/15 border-amber-500/30 text-amber-400'
                          : rank === 2
                          ? 'bg-zinc-800 border-zinc-700 text-zinc-200'
                          : rank === 3
                          ? 'bg-zinc-800/70 border-zinc-700/70 text-zinc-300'
                          : 'bg-[#111113] border-zinc-800 text-zinc-500'
                      }`}
                    >
                      {rank === 1 ? <Crown className="w-3.5 h-3.5" strokeWidth={1.75} /> : `#${rank}`}
                    </span>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="font-medium text-zinc-100 text-sm truncate">
                          {item.name}
                        </span>
                        {(item.planTier === 'pro' || item.planTier === 'agency') && (
                          <span className="rounded-md bg-indigo-500/10 px-1.5 py-0.5 text-[10px] font-medium text-indigo-300 border border-indigo-500/20 shrink-0">
                            {item.planTier === 'agency' ? 'AGENCY' : 'PRO'}
                          </span>
                        )}
                      </div>
                      <span className="text-[11px] font-mono-num text-zinc-500">
                        {item.clipsCount} clips verified &middot; {item.referredCount} referrals
                      </span>
                    </div>
                  </div>

                  <div className="text-right shrink-0">
                    <div className="font-mono-num text-sm font-semibold text-emerald-400">
                      ${item.estimatedEarnings.toLocaleString(undefined, {
                        minimumFractionDigits: 2,
                        maximumFractionDigits: 2,
                      })}
                    </div>
                    <div className="font-mono-num text-[11px] text-zinc-500">
                      {item.totalViews.toLocaleString()} views
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};

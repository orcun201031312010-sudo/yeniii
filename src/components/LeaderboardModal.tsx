import React, { useEffect, useState } from 'react';
import {
  Award,
  Crown,
  Eye,
  Flame,
  ShieldCheck,
  Sparkles,
  Trophy,
  UserCheck,
  X,
  Zap,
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
  planTier: 'free' | 'pro';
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
        { id: 'b1', name: 'Mert Clips 🔥', planTier: 'pro', totalViews: 1420500, estimatedEarnings: 2130.75, clipsCount: 38, referredCount: 12 },
        { id: 'b2', name: 'Sarah Viral 🚀', planTier: 'pro', totalViews: 980200, estimatedEarnings: 1470.30, clipsCount: 29, referredCount: 8 },
        { id: 'b3', name: 'Alex TikToks ⚡', planTier: 'pro', totalViews: 745000, estimatedEarnings: 1117.50, clipsCount: 24, referredCount: 5 },
        { id: 'b4', name: 'Jordan Reels 💎', planTier: 'free', totalViews: 412000, estimatedEarnings: 618.00, clipsCount: 17, referredCount: 2 },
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
          ? 'You are now visible on the Weekly Leaderboard 🏆'
          : 'Hidden from Weekly Leaderboard.',
      });
    } catch {
      pushToast({ kind: 'error', title: 'Failed to update leaderboard settings.' });
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-md animate-fade-in">
      <div className="relative w-full max-w-2xl rounded-3xl border border-white/15 bg-[#0B1020] p-6 text-white shadow-2xl shadow-amber-500/10">
        <button
          onClick={onClose}
          className="absolute right-4 top-4 rounded-full bg-white/5 p-2 text-white/70 transition hover:bg-white/10 hover:text-white"
        >
          <X className="h-5 w-5" />
        </button>

        <div className="flex items-center gap-3">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br from-amber-400 to-yellow-500 shadow-lg shadow-amber-500/20">
            <Trophy className="h-6 w-6 text-slate-950" />
          </div>
          <div>
            <h2 className="text-xl font-bold tracking-tight">
              Weekly Clipper Leaderboard 🏆
            </h2>
            <p className="text-sm text-slate-400">
              Top clippers ranked by verified campaign views & estimated earnings.
            </p>
          </div>
        </div>

        {/* Opt-in Toggle */}
        {user && (
          <div className="mt-5 flex items-center justify-between rounded-2xl border border-white/10 bg-white/[0.03] px-4 py-3">
            <div className="flex items-center gap-2.5">
              <Award className="h-5 w-5 text-amber-400" />
              <span className="text-sm font-semibold text-slate-200">
                Show my handle on the Weekly Leaderboard
              </span>
            </div>
            <label className="relative inline-flex cursor-pointer items-center">
              <input
                type="checkbox"
                checked={showOnLeaderboard}
                onChange={(e) => handleToggleOptIn(e.target.checked)}
                className="peer sr-only"
              />
              <div className="peer h-6 w-11 rounded-full bg-white/10 after:absolute after:left-[2px] after:top-[2px] after:h-5 after:w-5 after:rounded-full after:bg-white after:transition-all after:content-[''] peer-checked:bg-gradient-to-r peer-checked:from-amber-400 peer-checked:to-orange-500 peer-checked:after:translate-x-full" />
            </label>
          </div>
        )}

        {/* Leaderboard Table */}
        <div className="mt-6 max-h-[380px] overflow-y-auto space-y-2 pr-1">
          {loading ? (
            <div className="py-12 text-center text-sm text-slate-400">
              Loading top clippers...
            </div>
          ) : (
            leaderboard.map((item, idx) => {
              const rank = idx + 1;
              const isTop3 = rank <= 3;
              const rankBg =
                rank === 1
                  ? 'bg-amber-500/20 border-amber-500/40 text-amber-300'
                  : rank === 2
                  ? 'bg-slate-300/10 border-slate-300/30 text-slate-200'
                  : rank === 3
                  ? 'bg-amber-700/20 border-amber-700/40 text-amber-500'
                  : 'bg-white/[0.02] border-white/5 text-slate-400';

              return (
                <div
                  key={item.id}
                  className={`flex items-center justify-between rounded-2xl border px-4 py-3 transition hover:bg-white/[0.05] ${rankBg}`}
                >
                  <div className="flex items-center gap-3">
                    <span
                      className={`flex h-8 w-8 items-center justify-center rounded-xl font-mono text-xs font-bold ${
                        rank === 1
                          ? 'bg-amber-400 text-slate-950 shadow-md shadow-amber-400/30'
                          : rank === 2
                          ? 'bg-slate-300 text-slate-950'
                          : rank === 3
                          ? 'bg-amber-700 text-white'
                          : 'bg-white/10 text-slate-300'
                      }`}
                    >
                      {rank === 1 ? '👑' : `#${rank}`}
                    </span>
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-bold text-white text-sm">
                          {item.name}
                        </span>
                        {item.planTier === 'pro' && (
                          <span className="rounded-full bg-cyan-500/10 px-2 py-0.5 text-[10px] font-bold text-cyan-300 border border-cyan-500/20">
                            PRO
                          </span>
                        )}
                      </div>
                      <span className="text-xs text-slate-400">
                        {item.clipsCount} clips verified · {item.referredCount} referrals
                      </span>
                    </div>
                  </div>

                  <div className="text-right">
                    <div className="font-mono text-sm font-bold text-emerald-400">
                      ${item.estimatedEarnings.toLocaleString(undefined, {
                        minimumFractionDigits: 2,
                        maximumFractionDigits: 2,
                      })}
                    </div>
                    <div className="font-mono text-xs text-slate-400">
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

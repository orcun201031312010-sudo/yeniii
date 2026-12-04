import React, { useState } from 'react';
import {
  Check,
  Copy,
  Gift,
  Share2,
  Sparkles,
  Trophy,
  Users,
  X,
  Zap,
} from 'lucide-react';
import type { PublicUser } from '../../shared/types';
import { CelebrationBurst } from './ui/CelebrationBurst';
import { useToast } from './ui/ToastStack';

interface ReferralModalProps {
  user: PublicUser;
  isOpen: boolean;
  onClose: () => void;
}

export const ReferralModal: React.FC<ReferralModalProps> = ({
  user,
  isOpen,
  onClose,
}) => {
  const [copied, setCopied] = useState(false);
  const { pushToast } = useToast();

  if (!isOpen) return null;

  const referralCode = user.referralCode || 'CLIP-PROMO';
  const referralUrl = `${window.location.origin}/?ref=${referralCode}`;
  const referredCount = user.referredCount || 0;
  const progressPercent = Math.min(100, Math.round((referredCount / 3) * 100));
  const isProUnlocked = user.planTier === 'pro' || referredCount >= 3;

  const handleCopyLink = async () => {
    try {
      await navigator.clipboard.writeText(referralUrl);
      setCopied(true);
      pushToast({ kind: 'success', title: 'Referral link copied! Share in Discord & Telegram 🚀' });
      setTimeout(() => setCopied(false), 2500);
    } catch {
      pushToast({ kind: 'error', title: 'Failed to copy link.' });
    }
  };

  const handleShareDiscord = () => {
    const text = encodeURIComponent(
      `🔥 Earn viral payouts on Content Rewards with Clipfy! Use my link to get started free: ${referralUrl}`
    );
    window.open(`https://twitter.com/intent/tweet?text=${text}`, '_blank');
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-md animate-fade-in">
      <div className="relative w-full max-w-lg rounded-3xl border border-white/15 bg-[#0B1020] p-6 text-white shadow-2xl shadow-cyan-500/10">
        <CelebrationBurst active={referredCount >= 3} />

        <button
          onClick={onClose}
          className="absolute right-4 top-4 rounded-full bg-white/5 p-2 text-white/70 transition hover:bg-white/10 hover:text-white"
        >
          <X className="h-5 w-5" />
        </button>

        <div className="flex items-center gap-3">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br from-amber-400 to-orange-500 shadow-lg shadow-orange-500/20">
            <Gift className="h-6 w-6 text-slate-950" />
          </div>
          <div>
            <h2 className="text-xl font-bold tracking-tight">
              Invite Clippers & Get Free Pro ⚡
            </h2>
            <p className="text-sm text-slate-400">
              Invite 3 fellow clippers to unlock Clipfy Pro for free forever!
            </p>
          </div>
        </div>

        {/* Progress Tracker Card */}
        <div className="mt-6 rounded-2xl border border-white/10 bg-white/[0.03] p-4">
          <div className="flex items-center justify-between text-sm font-semibold">
            <span className="text-slate-300">Pro Unlock Progress</span>
            <span className="text-amber-400">
              {referredCount} / 3 Clippers Invited
            </span>
          </div>

          <div className="mt-3 h-3.5 w-full overflow-hidden rounded-full bg-white/10 p-0.5">
            <div
              className="h-full rounded-full bg-gradient-to-r from-amber-400 via-emerald-400 to-cyan-400 transition-all duration-500 shadow-lg shadow-emerald-500/30"
              style={{ width: `${progressPercent}%` }}
            />
          </div>

          <div className="mt-3 flex items-center justify-between text-xs text-slate-400">
            <span
              className={referredCount >= 1 ? 'text-emerald-400 font-bold' : ''}
            >
              1 Clipper: +10 Credits
            </span>
            <span
              className={referredCount >= 2 ? 'text-emerald-400 font-bold' : ''}
            >
              2 Clippers: +25 Credits
            </span>
            <span
              className={isProUnlocked ? 'text-amber-400 font-bold' : ''}
            >
              3 Clippers: 👑 FREE PRO!
            </span>
          </div>
        </div>

        {/* Shareable Link Box */}
        <div className="mt-6">
          <label className="block text-xs font-semibold uppercase tracking-wider text-slate-400">
            Your Unique Referral Link
          </label>
          <div className="mt-2 flex items-center gap-2 rounded-2xl border border-white/15 bg-[#070B12] p-2">
            <span className="flex-1 truncate px-3 font-mono text-sm text-cyan-300">
              {referralUrl}
            </span>
            <button
              onClick={handleCopyLink}
              className="flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-cyan-500 to-blue-600 px-4 py-2.5 text-xs font-bold text-slate-950 transition hover:scale-105 active:scale-95 shadow-md shadow-cyan-500/20"
            >
              {copied ? (
                <>
                  <Check className="h-4 w-4" /> Copied!
                </>
              ) : (
                <>
                  <Copy className="h-4 w-4" /> Copy Link
                </>
              )}
            </button>
          </div>
        </div>

        {/* Quick Social Share */}
        <div className="mt-4 flex gap-3">
          <button
            onClick={handleCopyLink}
            className="flex flex-1 items-center justify-center gap-2 rounded-xl border border-white/10 bg-white/5 py-2.5 text-xs font-semibold text-slate-200 transition hover:bg-white/10"
          >
            <Share2 className="h-4 w-4 text-cyan-400" /> Share in Discord
          </button>
          <button
            onClick={handleShareDiscord}
            className="flex flex-1 items-center justify-center gap-2 rounded-xl border border-white/10 bg-white/5 py-2.5 text-xs font-semibold text-slate-200 transition hover:bg-white/10"
          >
            <Sparkles className="h-4 w-4 text-amber-400" /> Share on X / Twitter
          </button>
        </div>

        {/* Referred Users List */}
        <div className="mt-6">
          <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
            Referred Clippers ({referredCount})
          </h4>
          <div className="mt-2 max-h-36 overflow-y-auto space-y-2 pr-1">
            {user.referredUsers && user.referredUsers.length > 0 ? (
              user.referredUsers.map((ref, idx) => {
                const maskedEmail = ref.email.replace(
                  /(^[^@]{2})(.*)(@.*)/,
                  (_, a, b, c) => a + '***' + c
                );
                return (
                  <div
                    key={idx}
                    className="flex items-center justify-between rounded-xl border border-white/5 bg-white/[0.02] px-3 py-2 text-xs"
                  >
                    <span className="font-medium text-slate-300">
                      {maskedEmail}
                    </span>
                    <span className="rounded-full bg-emerald-500/10 px-2.5 py-0.5 text-emerald-400 font-semibold border border-emerald-500/20">
                      Active Clipper ⚡
                    </span>
                  </div>
                );
              })
            ) : (
              <div className="rounded-xl border border-dashed border-white/10 py-6 text-center text-xs text-slate-500">
                No referrals yet. Share your link above to start earning rewards!
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

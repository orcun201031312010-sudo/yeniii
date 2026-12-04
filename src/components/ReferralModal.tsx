import React, { useState } from 'react';
import {
  Check,
  Copy,
  ExternalLink,
  Gift,
  Share2,
  X,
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
  const isProUnlocked = user.planTier === 'pro' || user.planTier === 'agency' || referredCount >= 3;
  const shareText = encodeURIComponent(
    `Track campaign payouts and model Top 5 winners on Content Rewards with Clipfy: ${referralUrl}`
  );
  const xShareUrl = `https://twitter.com/intent/tweet?text=${shareText}`;

  const handleCopyLink = async () => {
    try {
      await navigator.clipboard.writeText(referralUrl);
      setCopied(true);
      pushToast({
        kind: 'success',
        title: 'Referral Link Copied',
        detail: 'Share your invite link with fellow clippers.',
      });
      setTimeout(() => setCopied(false), 2500);
    } catch {
      pushToast({ kind: 'error', title: 'Failed to copy link.' });
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-md"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="relative w-full max-w-lg rounded-xl border border-white/[0.08] bg-[#111113] p-6 text-zinc-100 shadow-[inset_0_1px_0_0_rgba(255,255,255,0.06),0_28px_90px_rgba(0,0,0,0.9)] animate-studio-modal"
      >
        <CelebrationBurst active={referredCount >= 3} />

        <button
          type="button"
          onClick={onClose}
          aria-label="Close referral modal"
          className="absolute right-4 top-4 w-8 h-8 rounded-lg text-zinc-400 transition-colors hover:bg-zinc-800 hover:text-zinc-100 flex items-center justify-center cursor-pointer"
        >
          <X className="h-4 w-4" strokeWidth={1.75} />
        </button>

        <div className="flex items-center gap-3 pr-8">
          <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-[#18181B] border border-zinc-800 text-indigo-400 shrink-0">
            <Gift className="h-5 w-5" strokeWidth={1.75} />
          </div>
          <div>
            <h2 className="text-lg font-semibold tracking-tight text-zinc-50">
              Invite Clippers, Unlock Free Pro
            </h2>
            <p className="text-xs text-zinc-400">
              Invite 3 fellow clippers to unlock Clipfy Pro permanently at no cost.
            </p>
          </div>
        </div>

        {/* Progress Tracker Card */}
        <div className="mt-5 rounded-lg border border-zinc-800/80 bg-[#09090B] p-4 space-y-3">
          <div className="flex items-center justify-between text-xs font-medium">
            <span className="text-zinc-300">Pro Unlock Progress</span>
            <span className="font-mono-num text-zinc-100">
              {referredCount} / 3 Clippers Invited
            </span>
          </div>

          <div className="h-1 w-full overflow-hidden rounded-full bg-zinc-800">
            <div
              className="h-full rounded-full bg-emerald-400 transition-all duration-500"
              style={{ width: `${progressPercent}%` }}
            />
          </div>

          <div className="flex items-center justify-between text-[11px] text-zinc-500">
            <span className={referredCount >= 1 ? 'text-emerald-400 font-medium' : ''}>
              1 Clipper: +10 Credits
            </span>
            <span className={referredCount >= 2 ? 'text-emerald-400 font-medium' : ''}>
              2 Clippers: +25 Credits
            </span>
            <span className={isProUnlocked ? 'text-emerald-400 font-medium' : ''}>
              3 Clippers: Free Pro
            </span>
          </div>
        </div>

        {/* Shareable Link Box */}
        <div className="mt-5 space-y-1.5">
          <label className="block text-xs font-medium text-zinc-400">
            Your Unique Referral Link
          </label>
          <div className="flex items-center gap-2 rounded-lg border border-zinc-800 bg-[#09090B] p-1.5">
            <span className="flex-1 truncate px-2.5 font-code text-xs text-zinc-300">
              {referralUrl}
            </span>
            <button
              type="button"
              onClick={handleCopyLink}
              className="h-8 px-3 rounded-md bg-zinc-100 text-zinc-950 hover:bg-white text-xs font-medium inline-flex items-center gap-1.5 shadow-sm transition-colors cursor-pointer shrink-0"
            >
              {copied ? (
                <>
                  <Check className="h-3.5 w-3.5" strokeWidth={1.75} />
                  <span>Copied</span>
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" strokeWidth={1.75} />
                  <span>Copy Link</span>
                </>
              )}
            </button>
          </div>
        </div>

        {/* Quick Social Share */}
        <div className="mt-3.5 flex gap-2.5">
          <button
            type="button"
            onClick={handleCopyLink}
            className="flex flex-1 h-9 items-center justify-center gap-1.5 rounded-lg border border-zinc-800 bg-[#18181B] hover:border-zinc-700 text-xs font-medium text-zinc-200 transition-colors cursor-pointer"
          >
            <Share2 className="h-3.5 w-3.5 text-zinc-400" strokeWidth={1.75} />
            <span>Copy for Discord</span>
          </button>
          <a
            href={xShareUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="flex flex-1 h-9 items-center justify-center gap-1.5 rounded-lg border border-zinc-800 bg-[#18181B] hover:border-zinc-700 text-xs font-medium text-zinc-200 transition-colors"
          >
            <ExternalLink className="h-3.5 w-3.5 text-zinc-400" strokeWidth={1.75} />
            <span>Share on X</span>
          </a>
        </div>

        {/* Referred Users List */}
        <div className="mt-5 space-y-2">
          <h4 className="text-xs font-medium text-zinc-400">
            Referred Clippers ({referredCount})
          </h4>
          <div className="max-h-36 overflow-y-auto space-y-1.5 pr-1">
            {user.referredUsers && user.referredUsers.length > 0 ? (
              user.referredUsers.map((ref, idx) => {
                const maskedEmail = ref.email.replace(
                  /(^[^@]{2})(.*)(@.*)/,
                  (_, a, _b, c) => a + '***' + c
                );
                return (
                  <div
                    key={idx}
                    className="flex items-center justify-between rounded-lg border border-zinc-800/80 bg-[#09090B] px-3 py-2 text-xs"
                  >
                    <span className="font-code text-zinc-300">{maskedEmail}</span>
                    <span className="rounded-md bg-emerald-500/10 px-2 py-0.5 text-[11px] text-emerald-400 font-medium border border-emerald-500/20">
                      Active
                    </span>
                  </div>
                );
              })
            ) : (
              <div className="rounded-lg border border-dashed border-zinc-800 py-6 text-center text-xs text-zinc-500">
                No referrals yet. Share your link above to start earning credits and Pro access.
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

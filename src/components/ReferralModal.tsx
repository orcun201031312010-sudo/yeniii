import React, { useState } from 'react';
import {
  Award,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  Gift,
  Loader2,
  MessageSquare,
  ShieldCheck,
  Users,
  X,
} from 'lucide-react';
import type { PublicUser } from '../../shared/types';
import { buildStudioReferralUrl } from '../../shared/engine';
import { api } from '../lib/api';
import {
  buildDiscordReferralInvite,
  buildSponsorPitchMessage,
} from '../lib/growthPack';
import { playCopyTick, playScanComplete } from '../utils/studioSound';
import { AnimatedNumber } from './MotionPrimitives';
import { CelebrationBurst } from './ui/CelebrationBurst';
import { useToast } from './ui/ToastStack';

interface ReferralModalProps {
  user: PublicUser;
  isOpen: boolean;
  onClose: () => void;
  onUserUpdated?: (user: PublicUser) => void;
}

export const ReferralModal: React.FC<ReferralModalProps> = ({
  user,
  isOpen,
  onClose,
  onUserUpdated,
}) => {
  const [copiedLink, setCopiedLink] = useState(false);
  const [copiedDiscord, setCopiedDiscord] = useState(false);
  const [copiedSponsorPitch, setCopiedSponsorPitch] = useState(false);
  const [claimingPro, setClaimingPro] = useState(false);
  const [claimingAgency, setClaimingAgency] = useState(false);
  const { pushToast } = useToast();

  if (!isOpen) return null;

  const { code: referralCode, url: referralUrl } = buildStudioReferralUrl(
    user.referralCode,
    user.handle || user.name || user.email?.split('@')[0]
  );
  const referredCount = Number(user.referredCount ?? user.referredUsers?.length ?? 0);

  const proProgressPct = Math.min(100, Math.round((referredCount / 3) * 100));
  const agencyProgressPct = Math.min(100, Math.round((referredCount / 10) * 100));

  const proClaimed = Boolean(user.referralProClaimedAt);
  const agencyClaimed = Boolean(user.referralAgencyClaimedAt);
  const canClaimPro = referredCount >= 3 && !proClaimed;
  const canClaimAgency = referredCount >= 10 && !agencyClaimed;

  const shareText = encodeURIComponent(
    `Track Content Rewards briefs, rules, and Top 5 winners with Clipfy. Join with my Studio Partner link for +15 Free Credits: ${referralUrl}`
  );
  const xShareUrl = `https://twitter.com/intent/tweet?text=${shareText}`;

  const handleCopyLink = async () => {
    try {
      await navigator.clipboard.writeText(referralUrl);
      playCopyTick();
      setCopiedLink(true);
      pushToast({
        kind: 'success',
        title: 'Referral Link Copied',
        detail: 'Both you and invited clippers earn +15 Studio Credits after their first studio action.',
      });
      setTimeout(() => setCopiedLink(false), 2400);
    } catch {
      pushToast({ kind: 'error', title: 'Failed to copy link.' });
    }
  };

  const handleCopyDiscordInvite = async () => {
    try {
      const inviteTemplate = buildDiscordReferralInvite(referralUrl);
      await navigator.clipboard.writeText(inviteTemplate);
      playCopyTick();
      setCopiedDiscord(true);
      pushToast({
        kind: 'success',
        title: 'Discord Clipper Message Copied',
        detail: 'Ready to paste into clipper Discord servers with +15 Free Credits bonus.',
      });
      setTimeout(() => setCopiedDiscord(false), 2400);
    } catch {
      pushToast({ kind: 'error', title: 'Failed to copy Discord message.' });
    }
  };

  const handleCopySponsorPitch = async () => {
    try {
      const pitchTemplate = buildSponsorPitchMessage(referralUrl);
      await navigator.clipboard.writeText(pitchTemplate);
      playCopyTick();
      setCopiedSponsorPitch(true);
      pushToast({
        kind: 'success',
        title: 'Campaign Sponsor Pitch Copied',
        detail: 'Ready to send to Content Rewards campaign owners with your verified brief offer.',
      });
      setTimeout(() => setCopiedSponsorPitch(false), 2400);
    } catch {
      pushToast({ kind: 'error', title: 'Failed to copy sponsor pitch.' });
    }
  };

  const handleClaimProReward = async () => {
    if (!canClaimPro || claimingPro) return;
    setClaimingPro(true);
    try {
      const res = await api.claimReferralProReward();
      if (res?.user) {
        onUserUpdated?.(res.user);
      }
      playScanComplete();
      pushToast({
        kind: 'success',
        title: '30 Days of Clipfy Pro Unlocked',
        detail: res.message || 'Upgraded to Clipfy Pro and added +500 Credits.',
      });
    } catch (err) {
      pushToast({
        kind: 'error',
        title: 'Unable to Claim Reward',
        detail: err instanceof Error ? err.message : 'Try again in a moment.',
      });
    } finally {
      setClaimingPro(false);
    }
  };

  const handleClaimAgencyReward = async () => {
    if (!canClaimAgency || claimingAgency) return;
    setClaimingAgency(true);
    try {
      const res = await api.claimReferralAgencyReward();
      if (res?.user) {
        onUserUpdated?.(res.user);
      }
      playScanComplete();
      pushToast({
        kind: 'success',
        title: 'Clipfy Agency 5-Seat Pool Unlocked',
        detail:
          res.message ||
          'Agency 5-Seat Pool and Priority Whop Affiliate status activated.',
      });
    } catch (err) {
      pushToast({
        kind: 'error',
        title: 'Unable to Claim Agency Pool',
        detail: err instanceof Error ? err.message : 'Try again in a moment.',
      });
    } finally {
      setClaimingAgency(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-md"
      role="dialog"
      aria-modal="true"
      aria-label="Studio Partner Referrals"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="relative w-full max-w-xl rounded-xl border border-white/[0.08] bg-[#111113] p-6 text-zinc-100 shadow-[inset_0_1px_0_0_rgba(255,255,255,0.06),0_28px_90px_rgba(0,0,0,0.9)] animate-studio-modal max-h-[90vh] overflow-y-auto"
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
          <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-[#18181B] border border-zinc-800 text-emerald-400 shrink-0">
            <Gift className="h-5 w-5" strokeWidth={1.75} />
          </div>
          <div>
            <h2 className="text-lg font-semibold tracking-tight text-zinc-50">
              3 Referrals = 30 Days Free Pro
            </h2>
            <p className="text-xs text-zinc-400">
              Earn +15 Credits for every verified clipper signup — plus +15 Credits for them once they analyze a campaign or log a clip (max 2 signups per IP).
            </p>
          </div>
        </div>

        {user.pendingReferral?.status === 'pending_verification' && (
          <div className="mt-4 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-200">
            <span className="font-semibold">Referral Bonus Pending Verification:</span> Analyze any campaign or log a valid clip URL to unlock +{user.pendingReferral.bonusAmount} Studio Credits for both you and your referrer.
          </div>
        )}

        {/* 2-Tier Milestone Unlock Tracker */}
        <div className="mt-5 space-y-3">
          {/* Milestone 1 */}
          <div className="rounded-xl border border-zinc-800/90 bg-[#09090B] p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Award className="w-4 h-4 text-emerald-400 shrink-0" strokeWidth={1.75} />
                <div>
                  <div className="text-xs font-semibold text-zinc-100">
                    Milestone 1: 30 Days of Clipfy Pro + 500 Credits
                  </div>
                  <div className="text-[11px] text-zinc-400">
                    Unlock full Pro automation at 3 verified clipper signups
                  </div>
                </div>
              </div>

              {proClaimed ? (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-emerald-500/15 border border-emerald-500/35 text-[11px] font-medium text-emerald-300">
                  <CheckCircle2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                  <span>30d Pro Claimed</span>
                </span>
              ) : canClaimPro ? (
                <button
                  type="button"
                  disabled={claimingPro}
                  onClick={handleClaimProReward}
                  className="h-8 px-3 rounded-md bg-emerald-500 hover:bg-emerald-400 text-zinc-950 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-60"
                >
                  {claimingPro ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" strokeWidth={2} />
                  ) : (
                    <ShieldCheck className="w-3.5 h-3.5" strokeWidth={2} />
                  )}
                  <span>Claim 30d Pro Reward</span>
                </button>
              ) : (
                <span className="font-mono-num text-xs font-semibold text-zinc-200">
                  <AnimatedNumber value={Math.min(referredCount, 3)} durationMs={600} /> / 3 Referrals
                </span>
              )}
            </div>

            <div className="h-1.5 w-full overflow-hidden rounded-full bg-zinc-800">
              <div
                className="h-full rounded-full bg-gradient-to-r from-emerald-500 to-emerald-400 transition-all duration-500"
                style={{ width: `${proProgressPct}%` }}
              />
            </div>

            <div className="flex items-center justify-between text-[11px] text-zinc-500 font-mono-num">
              <span className={referredCount >= 1 ? 'text-emerald-400 font-medium' : ''}>
                1 Referral: +15 Cr
              </span>
              <span className={referredCount >= 2 ? 'text-emerald-400 font-medium' : ''}>
                2 Referrals: +30 Cr
              </span>
              <span className={referredCount >= 3 ? 'text-emerald-400 font-medium' : ''}>
                3 Referrals: 30d Pro + 500 Cr
              </span>
            </div>
          </div>

          {/* Milestone 2 */}
          <div className="rounded-xl border border-zinc-800/90 bg-[#09090B] p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Users className="w-4 h-4 text-emerald-400 shrink-0" strokeWidth={1.75} />
                <div>
                  <div className="text-xs font-semibold text-zinc-100">
                    Milestone 2: Clipfy Agency 5-Seat Pool + Priority Whop Affiliate
                  </div>
                  <div className="text-[11px] text-zinc-400">
                    Unlock 5 Pro seats and affiliate payouts at 10 verified referrals
                  </div>
                </div>
              </div>

              {agencyClaimed ? (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-emerald-500/15 border border-emerald-500/35 text-[11px] font-medium text-emerald-300">
                  <CheckCircle2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                  <span>Agency Pool Active</span>
                </span>
              ) : canClaimAgency ? (
                <button
                  type="button"
                  disabled={claimingAgency}
                  onClick={handleClaimAgencyReward}
                  className="h-8 px-3 rounded-md bg-emerald-500 hover:bg-emerald-400 text-zinc-950 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-60"
                >
                  {claimingAgency ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" strokeWidth={2} />
                  ) : (
                    <Users className="w-3.5 h-3.5" strokeWidth={2} />
                  )}
                  <span>Claim Agency Pool</span>
                </button>
              ) : (
                <span className="font-mono-num text-xs font-semibold text-zinc-200">
                  <AnimatedNumber value={Math.min(referredCount, 10)} durationMs={600} /> / 10 Referrals
                </span>
              )}
            </div>

            <div className="h-1.5 w-full overflow-hidden rounded-full bg-zinc-800">
              <div
                className="h-full rounded-full bg-emerald-400/90 transition-all duration-500"
                style={{ width: `${agencyProgressPct}%` }}
              />
            </div>
          </div>
        </div>

        {/* Shareable Link Box */}
        <div className="mt-5 space-y-1.5">
          <label className="block text-xs font-medium text-zinc-400">
            Your Studio Partner Referral Link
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
              {copiedLink ? (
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

        {/* Outreach Templates */}
        <div className="mt-3.5 grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <button
            type="button"
            onClick={handleCopyDiscordInvite}
            className="flex h-9 px-3 items-center justify-center gap-1.5 rounded-lg border border-emerald-500/35 bg-emerald-500/10 hover:bg-emerald-500/20 text-xs font-medium text-emerald-300 transition-colors cursor-pointer whitespace-nowrap"
          >
            {copiedDiscord ? (
              <Check className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
            ) : (
              <MessageSquare className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
            )}
            <span>
              {copiedDiscord ? 'Clipper Message Copied' : 'Copy Discord Clipper Message'}
            </span>
          </button>
          <button
            type="button"
            onClick={handleCopySponsorPitch}
            className="flex h-9 px-3 items-center justify-center gap-1.5 rounded-lg border border-zinc-700 bg-[#18181B] hover:border-emerald-500/40 text-xs font-medium text-zinc-200 transition-colors cursor-pointer whitespace-nowrap"
          >
            {copiedSponsorPitch ? (
              <Check className="h-3.5 w-3.5 text-emerald-400 shrink-0" strokeWidth={1.75} />
            ) : (
              <Copy className="h-3.5 w-3.5 text-emerald-400 shrink-0" strokeWidth={1.75} />
            )}
            <span>
              {copiedSponsorPitch ? 'Sponsor Pitch Copied' : 'Copy Campaign Sponsor Pitch'}
            </span>
          </button>
        </div>

        <div className="mt-2.5 flex">
          <a
            href={xShareUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="flex flex-1 h-8 px-3 items-center justify-center gap-1.5 rounded-lg border border-zinc-800 bg-[#09090B] hover:border-zinc-700 text-[11px] font-medium text-zinc-300 transition-colors"
          >
            <ExternalLink className="h-3 w-3 text-zinc-400 shrink-0" strokeWidth={1.75} />
            <span>Share Studio Partner Link on X</span>
          </a>
        </div>

        {/* Referred Users List */}
        <div className="mt-5 space-y-2">
          <h4 className="text-xs font-medium text-zinc-400">
            Verified Referrals ({referredCount})
          </h4>
          <div className="max-h-36 overflow-y-auto space-y-1.5 pr-1">
            {user.referredUsers && user.referredUsers.length > 0 ? (
              user.referredUsers.map((ref, idx) => {
                const maskedEmail = ref.email.replace(
                  /(^[^@]{2})(.*)(@.*)/,
                  (_, a, _b, c) => a + '***' + c
                );
                const status = ref.status || 'verified';
                return (
                  <div
                    key={idx}
                    className="flex items-center justify-between rounded-lg border border-zinc-800/80 bg-[#09090B] px-3 py-2 text-xs"
                  >
                    <span className="font-code text-zinc-300">{maskedEmail}</span>
                    {status === 'pending_verification' ? (
                      <span className="rounded-md bg-amber-500/10 px-2 py-0.5 text-[11px] text-amber-300 font-medium border border-amber-500/25 font-mono-num">
                        Pending Verification
                      </span>
                    ) : status === 'blocked_ip_limit' ? (
                      <span className="rounded-md bg-rose-500/10 px-2 py-0.5 text-[11px] text-rose-300 font-medium border border-rose-500/25 font-mono-num">
                        Blocked (IP Limit)
                      </span>
                    ) : (
                      <span className="rounded-md bg-emerald-500/10 px-2 py-0.5 text-[11px] text-emerald-400 font-medium border border-emerald-500/20 font-mono-num">
                        Verified (+15 Cr)
                      </span>
                    )}
                  </div>
                );
              })
            ) : (
              <div className="rounded-lg border border-dashed border-zinc-800 py-5 px-4 text-center text-xs text-zinc-500">
                No verified referrals yet. Invite clippers above — bonuses unlock once they complete their first campaign audit or clip log.
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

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
} from 'lucide-react';
import type { PublicUser } from '../../shared/types';
import { buildStudioReferralUrl } from '../../shared/engine';
import { api } from '../lib/api';
import {
  buildDiscordReferralInvite,
  buildSponsorPitchMessage,
} from '../lib/growthPack';
import { AnimatedNumber, TiltSpotlightCard } from './MotionPrimitives';
import { useToast } from './ui/ToastStack';
import { playCreditChime, playSliceTick } from '../utils/soundFx';

interface WorkspaceReferralsViewProps {
  user: PublicUser;
  onUserUpdated?: (user: PublicUser) => void;
}

export function WorkspaceReferralsView({
  user,
  onUserUpdated,
}: WorkspaceReferralsViewProps) {
  const { pushToast } = useToast();
  const [copiedLink, setCopiedLink] = useState(false);
  const [copiedDiscord, setCopiedDiscord] = useState(false);
  const [copiedSponsorPitch, setCopiedSponsorPitch] = useState(false);
  const [claimingPro, setClaimingPro] = useState(false);
  const [claimingAgency, setClaimingAgency] = useState(false);

  const { code: referralCode, url: referralUrl } = buildStudioReferralUrl(
    user.referralCode,
    user.handle || user.name || user.email?.split('@')[0]
  );
  const referredUsers = Array.isArray(user.referredUsers) ? user.referredUsers : [];
  const referredCount = Number(user.referredCount ?? referredUsers.length ?? 0);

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
      playSliceTick();
      setCopiedLink(true);
      pushToast({
        kind: 'success',
        title: 'Partner Referral Link Copied',
        detail: 'Both you and invited clippers earn +15 Studio Credits after their first studio action.',
      });
      window.setTimeout(() => setCopiedLink(false), 2400);
    } catch {
      pushToast({ kind: 'error', title: 'Failed to copy link.' });
    }
  };

  const handleCopyDiscordInvite = async () => {
    try {
      const inviteTemplate = buildDiscordReferralInvite(referralUrl);
      await navigator.clipboard.writeText(inviteTemplate);
      playSliceTick();
      setCopiedDiscord(true);
      pushToast({
        kind: 'success',
        title: 'Discord Clipper Invite Copied',
        detail: 'Ready to paste into clipper Discord servers with +15 Free Credits bonus.',
      });
      window.setTimeout(() => setCopiedDiscord(false), 2400);
    } catch {
      pushToast({ kind: 'error', title: 'Failed to copy Discord invite.' });
    }
  };

  const handleCopySponsorPitch = async () => {
    try {
      const pitchTemplate = buildSponsorPitchMessage(referralUrl);
      await navigator.clipboard.writeText(pitchTemplate);
      playSliceTick();
      setCopiedSponsorPitch(true);
      pushToast({
        kind: 'success',
        title: 'Campaign Sponsor Pitch Copied',
        detail: 'Ready to send to Content Rewards campaign owners.',
      });
      window.setTimeout(() => setCopiedSponsorPitch(false), 2400);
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
      playCreditChime();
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
      playCreditChime();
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
    <section
      aria-label="Studio Partner Referrals"
      className="animate-in fade-in slide-in-from-bottom-2 duration-300 space-y-6"
    >
      {/* Header Banner */}
      <div className="rounded-xl bg-[#111113] border border-zinc-800 p-5 sm:p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex items-start gap-3.5 min-w-0">
          <div className="w-10 h-10 rounded-lg bg-[#09090B] border border-zinc-800 flex items-center justify-center text-emerald-400 shrink-0">
            <Gift className="w-5 h-5" strokeWidth={1.75} />
          </div>
          <div className="space-y-1 min-w-0">
            <h1 className="text-lg sm:text-xl font-semibold text-zinc-100 tracking-tight">
              Partner &amp; Affiliate Program
            </h1>
            <p className="text-xs text-zinc-400 max-w-2xl">
              Invite fellow clippers to Clipfy. Each signup enters Pending Verification and unlocks +15 Studio Credits for both users after their first campaign audit or clip log (max 2 signups per IP).
            </p>
          </div>
        </div>

        <div className="flex items-center gap-4 rounded-xl bg-[#09090B] border border-zinc-800 px-4 py-3 shrink-0">
          <div>
            <div className="text-[10px] font-mono-num uppercase tracking-wider text-zinc-500">
              Verified Referrals
            </div>
            <div className="text-2xl font-bold font-mono-num text-emerald-400">
              <AnimatedNumber value={referredCount} durationMs={600} />
            </div>
          </div>
          <div className="h-8 w-px bg-zinc-800" />
          <div>
            <div className="text-[10px] font-mono-num uppercase tracking-wider text-zinc-500">
              Credits Earned
            </div>
            <div className="text-2xl font-bold font-mono-num text-zinc-100">
              <AnimatedNumber value={referredCount * 15} prefix="+" suffix=" Cr" />
            </div>
          </div>
        </div>
      </div>

      {user.pendingReferral?.status === 'pending_verification' && (
        <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-xs text-amber-200">
          <span className="font-semibold">Referral Bonus Pending Verification:</span> Complete a campaign analysis or log a valid clip URL to unlock +{user.pendingReferral.bonusAmount} Studio Credits for both you and your referrer.
        </div>
      )}

      {/* Hero Milestone Tracker Cards */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-stretch">
        {/* Milestone 1: 3 Referrals -> 30d Pro + 500 Cr */}
        <TiltSpotlightCard
          tone="emerald"
          className="rounded-xl bg-[#111113] border border-zinc-800 p-5 flex flex-col justify-between gap-4"
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex items-start gap-2.5 min-w-0">
              <Award className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" strokeWidth={1.75} />
              <div className="space-y-0.5">
                <h2 className="text-sm font-semibold text-zinc-100">
                  30 Days Free Pro + 500 Cr
                </h2>
                <p className="text-xs text-zinc-400">
                  Unlocks at 3 verified clipper signups
                </p>
              </div>
            </div>

            {proClaimed ? (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-emerald-500/15 border border-emerald-500/35 text-xs font-medium text-emerald-300">
                <CheckCircle2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                <span>30d Pro Claimed</span>
              </span>
            ) : (
              <button
                type="button"
                disabled={!canClaimPro || claimingPro}
                onClick={() => void handleClaimProReward()}
                className={`h-8 px-3.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                  canClaimPro
                    ? 'bg-emerald-500 hover:bg-emerald-400 text-zinc-950 cursor-pointer'
                    : 'bg-[#09090B] border border-zinc-800 text-zinc-500 cursor-not-allowed'
                }`}
              >
                {claimingPro ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" strokeWidth={2} />
                ) : (
                  <ShieldCheck className="w-3.5 h-3.5" strokeWidth={2} />
                )}
                <span>Claim 30d Pro Reward</span>
              </button>
            )}
          </div>

          <div className="space-y-2.5">
            <div className="flex items-center justify-between text-xs font-mono-num">
              <span className="text-zinc-300 font-semibold">
                <AnimatedNumber value={Math.min(referredCount, 3)} durationMs={600} /> / 3 Referrals
              </span>
              <span className="text-emerald-400">{proProgressPct}%</span>
            </div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-zinc-800">
              <div
                className="h-full rounded-full bg-gradient-to-r from-emerald-500 to-emerald-400 transition-all duration-500"
                style={{ width: `${proProgressPct}%` }}
              />
            </div>
            <div className="flex items-center justify-between text-[11px] font-mono-num text-zinc-500 pt-1">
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
        </TiltSpotlightCard>

        {/* Milestone 2: 10 Referrals -> Agency 5-Seat Pool */}
        <TiltSpotlightCard
          tone="neutral"
          className="rounded-xl bg-[#111113] border border-zinc-800 p-5 flex flex-col justify-between gap-4"
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex items-start gap-2.5 min-w-0">
              <Users className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" strokeWidth={1.75} />
              <div className="space-y-0.5">
                <h2 className="text-sm font-semibold text-zinc-100">
                  Agency 5-Seat Pool + Priority Affiliate
                </h2>
                <p className="text-xs text-zinc-400">
                  Unlocks 5 Pro team seats at 10 verified referrals
                </p>
              </div>
            </div>

            {agencyClaimed ? (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-emerald-500/15 border border-emerald-500/35 text-xs font-medium text-emerald-300">
                <CheckCircle2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                <span>Agency Pool Active</span>
              </span>
            ) : (
              <button
                type="button"
                disabled={!canClaimAgency || claimingAgency}
                onClick={() => void handleClaimAgencyReward()}
                className={`h-8 px-3.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                  canClaimAgency
                    ? 'bg-emerald-500 hover:bg-emerald-400 text-zinc-950 cursor-pointer'
                    : 'bg-[#09090B] border border-zinc-800 text-zinc-500 cursor-not-allowed'
                }`}
              >
                {claimingAgency ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" strokeWidth={2} />
                ) : (
                  <Users className="w-3.5 h-3.5" strokeWidth={2} />
                )}
                <span>Claim Agency Pool</span>
              </button>
            )}
          </div>

          <div className="space-y-2.5">
            <div className="flex items-center justify-between text-xs font-mono-num">
              <span className="text-zinc-300 font-semibold">
                <AnimatedNumber value={Math.min(referredCount, 10)} durationMs={600} /> / 10 Referrals
              </span>
              <span className="text-emerald-400">{agencyProgressPct}%</span>
            </div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-zinc-800">
              <div
                className="h-full rounded-full bg-emerald-400/90 transition-all duration-500"
                style={{ width: `${agencyProgressPct}%` }}
              />
            </div>
            <div className="flex items-center justify-between text-[11px] font-mono-num text-zinc-500 pt-1">
              <span>Partner Code: ?ref={referralCode}</span>
              <span>5 Shared Pro Seats</span>
            </div>
          </div>
        </TiltSpotlightCard>
      </div>

      {/* Partner Link Bar + 1-Click Outreach */}
      <div className="rounded-xl bg-[#111113] border border-zinc-800 p-5 space-y-4">
        <div className="space-y-1.5">
          <label className="block text-xs font-medium text-zinc-300">
            Your Studio Partner Link (?ref={referralCode})
          </label>
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 rounded-lg border border-zinc-800 bg-[#09090B] p-1.5">
            <span className="flex-1 truncate px-3 py-1.5 font-code text-xs text-zinc-200">
              {referralUrl}
            </span>
            <button
              type="button"
              onClick={() => void handleCopyLink()}
              className="h-9 px-4 rounded-md bg-zinc-100 text-zinc-950 hover:bg-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer shrink-0"
            >
              {copiedLink ? (
                <>
                  <Check className="w-3.5 h-3.5" strokeWidth={2} />
                  <span>Copied Partner Link</span>
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" strokeWidth={1.75} />
                  <span>Copy Partner Link</span>
                </>
              )}
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
          <button
            type="button"
            onClick={() => void handleCopyDiscordInvite()}
            className="h-9 px-3.5 rounded-lg border border-emerald-500/35 bg-emerald-500/10 hover:bg-emerald-500/20 text-xs font-medium text-emerald-300 inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
          >
            {copiedDiscord ? (
              <Check className="w-3.5 h-3.5 shrink-0" strokeWidth={2} />
            ) : (
              <MessageSquare className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} />
            )}
            <span>
              {copiedDiscord ? 'Discord Invite Copied' : 'Copy Discord Clipper Invite'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => void handleCopySponsorPitch()}
            className="h-9 px-3.5 rounded-lg border border-zinc-800 bg-[#09090B] hover:border-zinc-700 text-xs font-medium text-zinc-200 inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
          >
            {copiedSponsorPitch ? (
              <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0" strokeWidth={2} />
            ) : (
              <Copy className="w-3.5 h-3.5 text-zinc-400 shrink-0" strokeWidth={1.75} />
            )}
            <span>
              {copiedSponsorPitch ? 'Sponsor Pitch Copied' : 'Copy Campaign Sponsor Pitch'}
            </span>
          </button>

          <a
            href={xShareUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="h-9 px-3.5 rounded-lg border border-zinc-800 bg-[#09090B] hover:border-zinc-700 text-xs font-medium text-zinc-200 inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap"
          >
            <ExternalLink className="w-3.5 h-3.5 text-zinc-400 shrink-0" strokeWidth={1.75} />
            <span>Share Partner Link on X</span>
          </a>
        </div>
      </div>

      {/* Full-Width Verified Referrals Activity Table */}
      <div className="rounded-xl bg-[#111113] border border-zinc-800 overflow-hidden">
        <div className="px-5 py-3.5 border-b border-zinc-800 flex items-center justify-between gap-2">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-zinc-300">
            Verified Referrals Activity
          </h2>
          <span className="text-[11px] font-mono-num text-zinc-500">
            {referredCount.toLocaleString('en-US')} total signups
          </span>
        </div>

        {referredUsers.length === 0 ? (
          <div className="py-10 px-4 text-center space-y-1.5">
            <p className="text-xs font-medium text-zinc-300">
              No verified referrals recorded yet.
            </p>
            <p className="text-xs text-zinc-500">
              Share your Discord invite or partner link above to unlock +15 Studio Credits per signup toward 30 Days Free Pro.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-zinc-800/80 text-[11px] font-medium text-zinc-500 bg-[#09090B]/60">
                  <th className="py-2.5 px-4 font-medium">Invited Clipper</th>
                  <th className="py-2.5 px-4 font-medium">Signup Date</th>
                  <th className="py-2.5 px-4 font-medium">Plan Status</th>
                  <th className="py-2.5 px-4 font-medium text-right">Credit Bonus</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-800/70 text-xs">
                {referredUsers.map((ref, idx) => {
                  const maskedEmail = ref.email.replace(
                    /(^[^@]{2})(.*)(@.*)/,
                    (_, a, _b, c) => `${a}***${c}`
                  );
                  const status = ref.status || 'verified';
                  return (
                    <tr key={`${ref.email}-${idx}`} className="hover:bg-white/[0.02]">
                      <td className="py-3 px-4 font-code text-zinc-200">{maskedEmail}</td>
                      <td className="py-3 px-4 font-mono-num text-zinc-400">
                        {ref.createdAt
                          ? new Date(ref.createdAt).toLocaleDateString('en-US', {
                              month: 'short',
                              day: 'numeric',
                              year: 'numeric',
                            })
                          : 'Verified'}
                      </td>
                      <td className="py-3 px-4">
                        <span className="px-2 py-0.5 rounded bg-zinc-900 border border-zinc-800 text-[10px] font-semibold uppercase text-zinc-300">
                          {ref.planTier || 'free'}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-right font-mono-num font-semibold">
                        {status === 'pending_verification' ? (
                          <span className="text-amber-300">Pending Verification</span>
                        ) : status === 'blocked_ip_limit' ? (
                          <span className="text-rose-400">Blocked (IP Limit)</span>
                        ) : (
                          <span className="text-emerald-400">Verified (+15 Cr)</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </section>
  );
}

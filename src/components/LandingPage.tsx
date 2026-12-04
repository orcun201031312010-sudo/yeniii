import React, { useEffect, useState } from 'react';
import {
  ArrowRight,
  Check,
  Crown,
  Gift,
  Link2,
  Sparkles,
  Trophy,
  Zap,
} from 'lucide-react';
import type { PublicUser } from '../../shared/types';
import { ClipfyLogo } from './ui/ClipfyLogo';
import { PricingModal } from './PricingModal';
import { CheckoutModal } from './CheckoutModal';
import { ReferralModal } from './ReferralModal';
import { LeaderboardModal } from './LeaderboardModal';
import { LegalModal } from './LegalModal';
import { PWAInstallBanner } from './PWAInstallBanner';

interface LandingPageProps {
  user: PublicUser | null;
  initialHeroUrl?: string;
  onOpenAuth: (mode: 'login' | 'register', pendingUrl?: string) => void;
  onAnalyzeFromHero: (url: string) => void;
  onEnterWorkspace: () => void;
  onSignOut: () => void;
  onUserProUpgraded: (user: PublicUser) => void;
}

const SAMPLE_CAMPAIGN_URL =
  'https://contentrewards.com/c/campaigns/tom-segura-preposterous';

export function LandingPage({
  user,
  initialHeroUrl = '',
  onOpenAuth,
  onAnalyzeFromHero,
  onEnterWorkspace,
  onSignOut,
  onUserProUpgraded,
}: LandingPageProps) {
  const [heroUrl, setHeroUrl] = useState(initialHeroUrl);
  const [heroError, setHeroError] = useState<string | null>(null);
  const [pricingOpen, setPricingOpen] = useState(false);
  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const [checkoutCycle, setCheckoutCycle] = useState<'monthly' | 'yearly'>('monthly');

  const [referralOpen, setReferralOpen] = useState(false);
  const [leaderboardOpen, setLeaderboardOpen] = useState(false);
  const [legalType, setLegalType] = useState<'terms' | 'privacy' | 'refund' | null>(null);

  // Capture referral code from URL on load
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const refCode = params.get('ref');
    if (refCode) {
      try {
        localStorage.setItem('clipfy_ref', refCode.trim());
      } catch {
        // Ignore storage error
      }
    }
  }, []);

  // Countdown timer for Founder's Offer (14h 28m 45s)
  const [timeLeft, setTimeLeft] = useState({ hours: 14, minutes: 28, seconds: 45 });
  useEffect(() => {
    const timer = setInterval(() => {
      setTimeLeft((prev) => {
        if (prev.seconds > 0) return { ...prev, seconds: prev.seconds - 1 };
        if (prev.minutes > 0) return { ...prev, minutes: prev.minutes - 1, seconds: 59 };
        if (prev.hours > 0) return { hours: prev.hours - 1, minutes: 59, seconds: 59 };
        return { hours: 14, minutes: 28, seconds: 45 };
      });
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  function handleHeroSubmit(e: React.FormEvent) {
    e.preventDefault();
    const cleaned = heroUrl.trim();
    if (!cleaned) {
      setHeroError('Paste a contentrewards.com campaign link to continue.');
      return;
    }
    try {
      const parsed = new URL(cleaned);
      if (!/^https?:$/i.test(parsed.protocol)) {
        throw new Error('Invalid URL protocol');
      }
    } catch {
      setHeroError('Enter a valid URL starting with https://');
      return;
    }

    setHeroError(null);
    if (user?.id) {
      onAnalyzeFromHero(cleaned);
    } else {
      onOpenAuth('register', cleaned);
    }
  }

  function handleSampleClick() {
    setHeroUrl(SAMPLE_CAMPAIGN_URL);
    setHeroError(null);
    if (user?.id) {
      onAnalyzeFromHero(SAMPLE_CAMPAIGN_URL);
    } else {
      onOpenAuth('register', SAMPLE_CAMPAIGN_URL);
    }
  }

  const isPro = user?.planTier === 'pro';

  return (
    <div className="relative min-h-screen bg-[#0B1020] text-[#FAFAFA] flex flex-col overflow-x-hidden">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 h-[620px] clipfy-ambient-glow"
      />
      <PWAInstallBanner />

      {/* Persuasive Founder's Launch Offer Banner Strip */}
      <div className="relative bg-gradient-to-r from-[#22D3EE] via-[#06B6D4] to-[#34D399] animate-gradient-shift text-[#0B1020] px-4 py-2.5 text-center text-xs sm:text-sm font-extrabold flex flex-wrap items-center justify-center gap-2 sm:gap-4 shadow-md z-50 overflow-hidden">
        <div className="absolute inset-0 bg-gradient-to-r from-transparent via-white/35 to-transparent animate-shimmer-sweep pointer-events-none" />
        <div className="relative z-10 inline-flex items-center gap-1.5">
          <Zap className="w-4 h-4 fill-current animate-pulse text-[#0B1020]" />
          <span>FOUNDER&apos;S LAUNCH OFFER: Clipfy Pro at 50% OFF ($9/mo instead of $19) for life!</span>
        </div>
        <div className="relative z-10 inline-flex items-center gap-2 bg-[#0B1020]/15 px-3 py-0.5 rounded-full font-mono-num text-xs">
          <span className="inline-block w-2 h-2 rounded-full bg-amber-300 animate-ping" />
          <span>⚡ 14 Spots Left</span>
          <span>&bull;</span>
          <span>
            {String(timeLeft.hours).padStart(2, '0')}:{String(timeLeft.minutes).padStart(2, '0')}:{String(timeLeft.seconds).padStart(2, '0')}
          </span>
        </div>
        <button
          type="button"
          onClick={() => setPricingOpen(true)}
          className="relative z-10 bg-[#0B1020] text-cyan-300 rounded-full px-3.5 py-1 text-xs font-extrabold shadow-md hover:scale-105 transition-transform inline-flex items-center gap-1.5 cursor-pointer"
        >
          <span>Claim 50% Off</span>
          <span className="inline-block animate-arrow-nudge">&rarr;</span>
        </button>
      </div>

      {/* Seamless Infinite Scrolling Live Ticker */}
      <div className="relative bg-[#070B12] border-b border-white/10 overflow-hidden py-2 text-xs font-medium text-slate-300 z-40">
        <div className="absolute left-0 top-0 bottom-0 w-12 bg-gradient-to-r from-[#070B12] to-transparent z-10 pointer-events-none" />
        <div className="absolute right-0 top-0 bottom-0 w-12 bg-gradient-to-l from-[#070B12] to-transparent z-10 pointer-events-none" />
        <div className="absolute left-3 top-1/2 -translate-y-1/2 z-20 flex items-center gap-1 bg-[#131B31] border border-white/15 px-2.5 py-0.5 rounded-full text-[10px] font-extrabold text-[#34D399] shadow-md">
          <span className="w-1.5 h-1.5 rounded-full bg-[#34D399] animate-ping" />
          <span>LIVE</span>
        </div>
        <div className="flex w-max animate-marquee hover:[animation-play-state:paused] whitespace-nowrap pl-20">
          {[...Array(2)].map((_, i) => (
            <div key={i} className="flex items-center gap-8 pr-8">
              <span className="inline-flex items-center gap-1.5 text-emerald-400 font-bold hover:text-emerald-300 transition-colors cursor-default">
                🔥 @mert_clips just verified a $135.00 payout
              </span>
              <span className="text-slate-600">&bull;</span>
              <span className="inline-flex items-center gap-1.5 text-cyan-400 font-bold hover:text-cyan-300 transition-colors cursor-default">
                ⚡ 42 campaigns unlocked today
              </span>
              <span className="text-slate-600">&bull;</span>
              <span className="inline-flex items-center gap-1.5 text-amber-400 font-bold hover:text-amber-300 transition-colors cursor-default">
                🏆 Sarah Viral unlocked Free Pro via referrals
              </span>
              <span className="text-slate-600">&bull;</span>
              <span className="inline-flex items-center gap-1.5 text-emerald-400 font-bold hover:text-emerald-300 transition-colors cursor-default">
                💎 Top clipper earned $2,130 this week
              </span>
              <span className="text-slate-600">&bull;</span>
            </div>
          ))}
        </div>
      </div>

      {/* Minimal Top Header */}
      <header className="relative h-18 border-b border-white/10 bg-[#0B1020]/85 backdrop-blur-md sticky top-0 z-40">
        <div className="max-w-6xl mx-auto px-4 sm:px-8 h-full flex items-center justify-between gap-6">
          <a
            href="#top"
            onClick={(e) => {
              e.preventDefault();
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
            className="focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#22D3EE] rounded-2xl"
          >
            <ClipfyLogo size="md" />
          </a>

          <div className="flex items-center gap-2.5 sm:gap-3.5 shrink-0">
            {/* Leaderboard & Referral Quick Buttons */}
            <button
              type="button"
              onClick={() => setLeaderboardOpen(true)}
              className="hidden md:inline-flex min-h-[40px] px-3.5 py-1.5 rounded-2xl bg-[#131B31] border border-white/15 text-xs font-bold text-[#CBD5E1] hover:text-[#FAFAFA] hover:bg-[#192340] items-center gap-1.5 cursor-pointer transition-all shrink-0"
            >
              <Trophy className="w-3.5 h-3.5 text-amber-400" />
              <span>Leaderboard</span>
            </button>

            {user?.id && (
              <button
                type="button"
                onClick={() => setReferralOpen(true)}
                className="min-h-[40px] px-3 py-1.5 rounded-2xl bg-[#131B31] border border-amber-500/30 text-xs font-bold text-amber-300 hover:bg-amber-500/20 flex items-center gap-1.5 cursor-pointer transition-all shrink-0"
              >
                <Gift className="w-3.5 h-3.5 text-amber-400" />
                <span className="hidden sm:inline">Get Free Pro</span>
              </button>
            )}

            {/* Live Plan Badge */}
            {user?.id ? (
              isPro ? (
                <div className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-2xl bg-gradient-to-r from-[#34D399]/20 to-[#22D3EE]/20 border border-[#34D399]/40 text-xs font-extrabold text-[#34D399] shadow-sm shrink-0">
                  <Crown className="w-3.5 h-3.5 text-[#FBBF24]" />
                  <span>👑 PRO CREATOR</span>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setPricingOpen(true)}
                  className="hidden sm:inline-flex animate-pulse px-3 py-1.5 rounded-2xl bg-[#FBBF24]/20 border-2 border-[#FBBF24]/60 text-xs font-extrabold text-[#FBBF24] hover:bg-[#FBBF24]/30 cursor-pointer shadow-[0_0_15px_rgba(251,191,36,0.3)] shrink-0"
                >
                  👑 Upgrade — 50% OFF
                </button>
              )
            ) : null}

            {user?.id ? (
              <button
                type="button"
                onClick={onEnterWorkspace}
                className="min-h-[40px] sm:min-h-[44px] px-3.5 sm:px-5 py-2 sm:py-2.5 rounded-2xl btn-3d-cyan text-xs sm:text-sm font-extrabold cursor-pointer inline-flex items-center gap-1.5 sm:gap-2 shrink-0"
              >
                <span>Workspace</span>
                <ArrowRight className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
              </button>
            ) : (
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => onOpenAuth('login')}
                  className="min-h-[40px] px-3 sm:px-4 py-2 rounded-2xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-bold text-white transition-all cursor-pointer whitespace-nowrap"
                >
                  Sign In
                </button>
                <button
                  type="button"
                  onClick={() => onOpenAuth('register')}
                  className="min-h-[40px] px-3.5 sm:px-5 py-2 rounded-2xl btn-3d-cyan text-xs font-extrabold cursor-pointer inline-flex items-center gap-1.5 whitespace-nowrap"
                >
                  <span>Get Started Free</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          </div>
        </div>
      </header>

      {/* Main Hero Content */}
      <main id="top" className="flex-1 flex flex-col items-center justify-center max-w-5xl mx-auto px-4 sm:px-8 py-16 sm:py-24 text-center">
        <div className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-[#22D3EE]/10 border border-[#22D3EE]/30 text-xs font-bold text-[#22D3EE] mb-6 animate-bounce-subtle">
          <Sparkles className="w-4 h-4" />
          <span>The Ultimate Content Rewards Clipper Platform</span>
        </div>

        <h1 className="font-display text-4xl sm:text-6xl lg:text-7xl font-extrabold tracking-tight text-[#FAFAFA] max-w-4xl leading-[1.1]">
          Paste a Campaign Link. <br className="hidden sm:inline" />
          <span className="text-transparent bg-clip-text bg-gradient-to-r from-[#22D3EE] via-[#34D399] to-[#FBBF24]">
            See the Top 5 Viral Clips.
          </span>
        </h1>

        <p className="mt-6 text-base sm:text-xl text-[#CBD5E1] max-w-2xl leading-relaxed">
          Clipfy unlocks Content Rewards campaign rules and shows you the highest-viewed TikTok, Shorts, and Reels clips posted after the campaign started.
        </p>

        {/* Clean Hero Input Bar */}
        <div className="mt-10 w-full max-w-2xl">
          <form
            onSubmit={handleHeroSubmit}
            className="flex flex-col sm:flex-row gap-3 rounded-3xl bg-[#131B31]/95 border-2 border-white/15 p-3 shadow-[0_20px_50px_rgba(0,0,0,0.5)]"
          >
            <div className="relative flex-1">
              <Link2 className="w-5 h-5 text-[#22D3EE] absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="url"
                required
                value={heroUrl}
                onChange={(e) => setHeroUrl(e.target.value)}
                placeholder="Paste contentrewards.com campaign link..."
                aria-label="Content Rewards campaign URL"
                className="w-full min-h-[52px] pl-12 pr-4 py-3 rounded-2xl bg-[#080D1A] border-2 border-white/10 focus:border-[#22D3EE] focus:outline-none text-sm text-[#FAFAFA] placeholder:text-[#64748B]"
              />
            </div>
            <button
              type="submit"
              className="min-h-[52px] px-8 py-3 rounded-2xl btn-3d-cyan text-sm font-extrabold flex items-center justify-center gap-2 cursor-pointer whitespace-nowrap shadow-xl"
            >
              <span>Analyze &rarr;</span>
            </button>
          </form>

          {heroError && (
            <p role="alert" className="mt-3 text-xs font-semibold text-[#FDA4AF]">
              {heroError}
            </p>
          )}

          <div className="mt-4 flex flex-wrap items-center justify-center gap-3 text-xs text-slate-400">
            <span>Try sample campaign:</span>
            <button
              type="button"
              onClick={handleSampleClick}
              className="font-bold text-[#22D3EE] hover:underline cursor-pointer"
            >
              Tom Segura Preposterous &rarr;
            </button>
          </div>
        </div>

        {/* 3-Step Simple Flow */}
        <div className="mt-24 grid grid-cols-1 md:grid-cols-3 gap-6 w-full text-left">
          <div className="rounded-3xl border border-white/10 bg-[#131B31]/60 p-6 backdrop-blur-md">
            <div className="w-10 h-10 rounded-2xl bg-[#22D3EE]/15 border border-[#22D3EE]/30 flex items-center justify-center text-lg font-bold text-[#22D3EE] mb-4">
              1
            </div>
            <h3 className="font-bold text-base text-white">Paste Campaign Link</h3>
            <p className="mt-2 text-xs text-slate-400 leading-relaxed">
              Drop any contentrewards.com campaign link to instantly ingest briefing docs and requirements.
            </p>
          </div>
          <div className="rounded-3xl border border-white/10 bg-[#131B31]/60 p-6 backdrop-blur-md">
            <div className="w-10 h-10 rounded-2xl bg-[#A78BFA]/15 border border-[#A78BFA]/30 flex items-center justify-center text-lg font-bold text-[#A78BFA] mb-4">
              2
            </div>
            <h3 className="font-bold text-base text-white">Unlock Exact Rules</h3>
            <p className="mt-2 text-xs text-slate-400 leading-relaxed">
              Get mandatory hashtags, bio URLs, payout CPM, remaining budget, and AI compliance audit.
            </p>
          </div>
          <div className="rounded-3xl border border-white/10 bg-[#131B31]/60 p-6 backdrop-blur-md">
            <div className="w-10 h-10 rounded-2xl bg-[#34D399]/15 border border-[#34D399]/30 flex items-center justify-center text-lg font-bold text-[#34D399] mb-4">
              3
            </div>
            <h3 className="font-bold text-base text-white">Model Top 5 Winners</h3>
            <p className="mt-2 text-xs text-slate-400 leading-relaxed">
              Inspect the highest-viewed TikTok, Shorts, and Reels clips posted after campaign launch.
            </p>
          </div>
        </div>
      </main>

      {/* Clean Footer */}
      <footer className="relative border-t border-white/10 bg-[#070B12]">
        <div className="max-w-6xl mx-auto px-4 sm:px-8 py-8 flex flex-col sm:flex-row items-center justify-between gap-6 text-xs text-[#94A3B8]">
          <div className="flex items-center gap-3">
            <ClipfyLogo size="sm" />
            <span>&copy; 2026 Clipfy. All rights reserved.</span>
          </div>
          <div className="flex flex-wrap items-center gap-6">
            <button
              type="button"
              onClick={() => setLegalType('terms')}
              className="hover:text-white transition-colors cursor-pointer"
            >
              Terms of Service
            </button>
            <button
              type="button"
              onClick={() => setLegalType('privacy')}
              className="hover:text-white transition-colors cursor-pointer"
            >
              Privacy Policy
            </button>
            <button
              type="button"
              onClick={() => setLegalType('refund')}
              className="hover:text-white transition-colors cursor-pointer"
            >
              Refund Policy
            </button>
            <button
              type="button"
              onClick={() => setPricingOpen(true)}
              className="text-[#22D3EE] font-bold hover:underline cursor-pointer"
            >
              Pricing Plans
            </button>
          </div>
        </div>
      </footer>

      {/* Modals */}
      <PricingModal
        open={pricingOpen}
        onClose={() => setPricingOpen(false)}
        onSelectPlan={(cycle) => {
          setPricingOpen(false);
          setCheckoutCycle(cycle);
          setCheckoutOpen(true);
        }}
      />

      <CheckoutModal
        open={checkoutOpen}
        onClose={() => setCheckoutOpen(false)}
        onUserProUpgraded={(u) => {
          onUserProUpgraded(u);
          setCheckoutOpen(false);
        }}
        initialBillingCycle={checkoutCycle}
      />

      {user && (
        <ReferralModal
          user={user}
          isOpen={referralOpen}
          onClose={() => setReferralOpen(false)}
        />
      )}

      <LeaderboardModal
        user={user}
        isOpen={leaderboardOpen}
        onClose={() => setLeaderboardOpen(false)}
        onUserUpdated={onUserProUpgraded}
      />

      <LegalModal
        type={legalType}
        isOpen={Boolean(legalType)}
        onClose={() => setLegalType(null)}
      />
    </div>
  );
}

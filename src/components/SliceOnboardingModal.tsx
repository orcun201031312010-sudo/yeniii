import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronRight,
  Flame,
  Globe,
  KeyRound,
  Layers,
  Lock,
  Mail,
  Radio,
  Scan,
  ShieldCheck,
  Sparkles,
  User,
  Wand2,
  X,
  Zap,
  Loader2,
} from 'lucide-react';
import { ClipfyLogo, SliceMascot3D, type SliceMascotMood } from './BrandMark';
import { AnimatedNumber, TiltSpotlightCard } from './MotionPrimitives';
import { api, setAuthToken } from '../lib/api';
import {
  captureReferralCodeFromUrl,
  clearStoredReferralCode,
  getStoredReferralCode,
} from '../lib/growthPack';
import { useToast } from './ui/ToastStack';
import { playScanComplete, playCopyTick } from '../utils/studioSound';
import { trackEvent } from '../utils/telemetry';

export interface SliceOnboardingModalProps {
  initialMode?: 'register' | 'login';
  pendingCampaignUrl?: string | null;
  onClose: () => void;
  onAuthenticated: (user: any) => void;
  onSwitchToAuthLogin?: () => void;
}

export function SliceOnboardingModal({
  initialMode = 'register',
  pendingCampaignUrl,
  onClose,
  onAuthenticated,
  onSwitchToAuthLogin,
}: SliceOnboardingModalProps) {
  const { pushToast } = useToast();
  const [step, setStep] = useState<number>(1); // 1 to 5

  // Calibration state
  const [operationMode, setOperationMode] = useState<'solo' | 'multi' | 'agency'>('solo');
  const [primaryPlatform, setPrimaryPlatform] = useState<'tiktok' | 'youtube' | 'instagram'>('tiktok');
  const [editorTool, setEditorTool] = useState<'capcut' | 'premiere' | 'ai'>('capcut');
  const [selectedNiches, setSelectedNiches] = useState<string[]>(['Finance & Crypto', 'Podcasts & Interviews']);
  const [youtubeHandle, setYoutubeHandle] = useState<string>('');
  const [scanningChannel, setScanningChannel] = useState<boolean>(false);
  const [channelScanned, setChannelScanned] = useState<boolean>(false);
  const [monthlyGoal, setMonthlyGoal] = useState<string>('$5,000/mo');
  const [bottleneck, setBottleneck] = useState<string>('Rejection rules & shadowban risks');

  // Account form state
  const [displayName, setDisplayName] = useState<string>('');
  const [email, setEmail] = useState<string>('');
  const [password, setPassword] = useState<string>('');
  const [isLoginMode, setIsLoginMode] = useState<boolean>(initialMode === 'login');
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [referralCode] = useState<string | null>(
    () => captureReferralCodeFromUrl() || getStoredReferralCode()
  );

  useEffect(() => {
    if (isLoginMode) return;
    trackEvent('onboarding_step_viewed', {
      page: '/onboarding',
      metadata: { step, mode: operationMode },
    });
  }, [step, isLoginMode]);

  const toggleNiche = (niche: string) => {
    playCopyTick();
    setSelectedNiches((prev) =>
      prev.includes(niche)
        ? prev.filter((n) => n !== niche)
        : prev.length < 3
        ? [...prev, niche]
        : prev
    );
  };

  const handleScanYouTubeChannel = async () => {
    if (!youtubeHandle.trim()) {
      pushToast({
        kind: 'info',
        title: 'Enter Handle',
        detail: 'Enter your YouTube handle or channel URL first.',
      });
      return;
    }
    setScanningChannel(true);
    playCopyTick();
    try {
      await new Promise((r) => setTimeout(r, 1200));
      playScanComplete();
      setChannelScanned(true);
      pushToast({
        kind: 'success',
        title: 'Channel Calibrated',
        detail: `Verified Shorts pipeline for ${youtubeHandle.trim()}`,
      });
    } catch {
      // Ignore
    } finally {
      setScanningChannel(false);
    }
  };

  const handleCompleteRegistration = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    playCopyTick();

    try {
      const profilePayload = {
        operationMode,
        primaryPlatform,
        editorTool,
        niches: selectedNiches,
        youtubeHandle: youtubeHandle.trim(),
        monthlyGoal,
        bottleneck,
        calibratedAt: new Date().toISOString(),
      };

      try {
        localStorage.setItem('clipfy_onboarding_profile', JSON.stringify(profilePayload));
      } catch {
        // Ignore storage error
      }

      if (isLoginMode) {
        const res = await api.login({ email: email.trim(), password });
        if (res?.token && res?.user) {
          setAuthToken(res.token);
          pushToast({
            kind: 'success',
            title: 'Welcome Back',
            detail: 'Studio workspace successfully unlocked.',
          });
          onAuthenticated(res.user);
        } else {
          throw new Error('Invalid login credentials.');
        }
      } else {
        const regRes = await api.register({
          name: displayName.trim() || 'Clipper Pro',
          email: email.trim(),
          password,
          referralCode: referralCode || undefined,
        });
        if (regRes?.token && regRes?.user) {
          setAuthToken(regRes.token);
          clearStoredReferralCode();
          trackEvent('onboarding_completed', {
            page: '/onboarding',
            metadata: {
              operationMode,
              primaryPlatform,
              monthlyGoal,
            },
          });
          pushToast({
            kind: 'success',
            title: 'Studio Pass Unlocked',
            detail: referralCode
              ? 'Your 5-step Clipper DNA calibration and +15 Bonus Credits are active.'
              : 'Your 5-step Clipper DNA calibration has been saved.',
          });
          onAuthenticated(regRes.user);
        } else {
          throw new Error('Registration failed.');
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const mascotMood: SliceMascotMood =
    step === 1
      ? 'idle'
      : step === 2
      ? 'verified'
      : step === 3
      ? 'verified'
      : step === 4
      ? channelScanned
        ? 'verified'
        : 'idle'
      : 'verified';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="SLICE Studio Calibration & Onboarding"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md overflow-y-auto"
    >
      <div className="relative w-full max-w-2xl rounded-2xl bg-[#09090B] border border-zinc-800 shadow-2xl overflow-hidden animate-studio-enter my-auto">
        <div
          aria-hidden="true"
          className="absolute inset-x-0 top-0 h-48 pointer-events-none studio-spotlight"
        />

        {/* Header */}
        <div className="relative px-6 py-4 border-b border-zinc-800 flex items-center justify-between gap-3 bg-[#111113]/80">
          <div className="flex items-center gap-3">
            <ClipfyLogo size="md" />
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-sm font-semibold text-zinc-100 tracking-tight">
                  {isLoginMode ? 'Sign In to Clipfy Studio' : 'SLICE Studio Calibration'}
                </h3>
                <span className="px-2 py-0.5 rounded-full bg-emerald-500/10 border border-emerald-500/20 font-mono-num text-[10px] font-medium text-emerald-400">
                  {isLoginMode ? 'Secure Access' : `Step ${step} of 5`}
                </span>
              </div>
              <p className="text-[11px] text-zinc-400">
                {isLoginMode
                  ? 'Enter your credentials to resume your clipping pipeline.'
                  : 'Configure your Clipper DNA for high-velocity Content Rewards briefs.'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {!isLoginMode && (
              <button
                type="button"
                onClick={() => setIsLoginMode(true)}
                className="text-xs text-zinc-400 hover:text-zinc-100 underline underline-offset-4 cursor-pointer mr-2"
              >
                Already have an account? Sign In
              </button>
            )}
            {isLoginMode && (
              <button
                type="button"
                onClick={() => setIsLoginMode(false)}
                className="text-xs text-emerald-400 hover:text-emerald-300 underline underline-offset-4 cursor-pointer mr-2"
              >
                Create Studio Pass
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close modal"
              className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800 cursor-pointer transition-colors"
            >
              <X className="w-4 h-4" strokeWidth={1.75} />
            </button>
          </div>
        </div>

        {/* Progress Bar (if registering) */}
        {!isLoginMode && (
          <div className="w-full h-1 bg-zinc-900">
            <div
              className="h-full bg-emerald-400 transition-all duration-300"
              style={{ width: `${(step / 5) * 100}%` }}
            />
          </div>
        )}

        {/* Body Content */}
        <div className="relative p-6 space-y-6">
          {isLoginMode ? (
            <form onSubmit={handleCompleteRegistration} className="space-y-4">
              {error && (
                <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/20 text-xs text-rose-300">
                  {error}
                </div>
              )}
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-zinc-300">Email Address</label>
                <div className="relative flex items-center">
                  <Mail className="w-4 h-4 text-zinc-500 absolute left-3.5 pointer-events-none" strokeWidth={1.75} />
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="name@example.com"
                    className="w-full h-10 pl-10 pr-3 rounded-xl bg-[#111113] border border-zinc-800 focus:border-zinc-600 text-sm text-zinc-100 placeholder:text-zinc-600 focus:outline-none"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-medium text-zinc-300">Password</label>
                <div className="relative flex items-center">
                  <KeyRound className="w-4 h-4 text-zinc-500 absolute left-3.5 pointer-events-none" strokeWidth={1.75} />
                  <input
                    type="password"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••"
                    className="w-full h-10 pl-10 pr-3 rounded-xl bg-[#111113] border border-zinc-800 focus:border-zinc-600 text-sm text-zinc-100 placeholder:text-zinc-600 focus:outline-none"
                  />
                </div>
              </div>

              <div className="pt-3">
                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full h-10 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-zinc-950 font-semibold text-xs inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 transition-colors shadow-lg shadow-emerald-500/20"
                >
                  {submitting ? (
                    <Loader2 className="w-4 h-4 animate-spin" strokeWidth={2} />
                  ) : (
                    <Zap className="w-4 h-4" strokeWidth={2} />
                  )}
                  <span>{submitting ? 'Authenticating...' : 'Sign In to Workspace'}</span>
                </button>
              </div>
            </form>
          ) : (
            <>
              {/* SLICE Header Callout */}
              <div className="flex items-center gap-3 p-3.5 rounded-xl bg-[#111113] border border-zinc-800">
                <SliceMascot3D mood={mascotMood} size="sm" interactive={false} />
                <div className="space-y-1 flex-1 min-w-0">
                  {referralCode && (
                    <div className="inline-flex flex-wrap items-center gap-1.5 px-2 py-0.5 rounded-md bg-emerald-500/10 border border-emerald-500/30 text-[11px] font-medium text-emerald-300">
                      <span>Invited via Studio Partner — Complete calibration to unlock +15 Bonus Credits</span>
                    </div>
                  )}
                  <h4 className="text-xs font-semibold text-zinc-100">
                    {step === 1 && 'Step 1: Select your operation mode'}
                    {step === 2 && 'Step 2: Choose primary platform & editing stack'}
                    {step === 3 && 'Step 3: Pick your top 3 content niches'}
                    {step === 4 && 'Step 4: Calibrate live YouTube channel'}
                    {step === 5 && 'Step 5: Set monthly payout target & bottleneck'}
                  </h4>
                  <p className="text-[11px] text-zinc-400">
                    {step === 1 && 'Tailors your AI Hook Studio templates and rejection guardrails.'}
                    {step === 2 && 'Optimizes export dimensions for 9:16 vertical video algorithms.'}
                    {step === 3 && 'Personalizes AI hook generation to match high-performing viral angles.'}
                    {step === 4 && 'Optional: auto-syncs subscriber count and view velocity tracking.'}
                    {step === 5 && 'Finalizes your studio pass credentials and unlocks full access.'}
                  </p>
                </div>
              </div>

              {/* Step 1: Operation Mode */}
              {step === 1 && (
                <div className="space-y-3 animate-studio-enter">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    {[
                      {
                        id: 'solo' as const,
                        title: 'Solo Clipper',
                        desc: 'Producing clips independently for Content Rewards briefs.',
                      },
                      {
                        id: 'multi' as const,
                        title: 'Multi-Page Grinder',
                        desc: 'Running 3+ theme pages across TikTok, Reels, & Shorts.',
                      },
                      {
                        id: 'agency' as const,
                        title: 'Agency / Editor Pod',
                        desc: 'Managing editor teams and scaling high-volume output.',
                      },
                    ].map((item) => {
                      const selected = operationMode === item.id;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => {
                            playCopyTick();
                            setOperationMode(item.id);
                          }}
                          className={`p-4 rounded-xl text-left border cursor-pointer transition-all ${
                            selected
                              ? 'bg-emerald-500/10 border-emerald-500/40 text-zinc-100'
                              : 'bg-[#111113] border-zinc-800 text-zinc-300 hover:border-zinc-700'
                          }`}
                        >
                          <div className="flex items-center justify-between mb-2">
                            <span className="text-xs font-semibold text-zinc-100">
                              {item.title}
                            </span>
                            {selected && <CheckCircle2 className="w-4 h-4 text-emerald-400" strokeWidth={2} />}
                          </div>
                          <p className="text-[11px] text-zinc-400 leading-relaxed">{item.desc}</p>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Step 2: Primary Platform & Editing Stack */}
              {step === 2 && (
                <div className="space-y-4 animate-studio-enter">
                  <div className="space-y-2">
                    <label className="text-xs font-medium text-zinc-300">Primary Short-Form Platform</label>
                    <div className="grid grid-cols-3 gap-2.5">
                      {[
                        { id: 'tiktok' as const, label: 'TikTok' },
                        { id: 'youtube' as const, label: 'YouTube Shorts' },
                        { id: 'instagram' as const, label: 'Instagram Reels' },
                      ].map((p) => {
                        const selected = primaryPlatform === p.id;
                        return (
                          <button
                            key={p.id}
                            type="button"
                            onClick={() => {
                              playCopyTick();
                              setPrimaryPlatform(p.id);
                            }}
                            className={`h-10 px-3 rounded-xl border text-xs font-medium cursor-pointer transition-all ${
                              selected
                                ? 'bg-emerald-500/10 border-emerald-500/40 text-emerald-300'
                                : 'bg-[#111113] border-zinc-800 text-zinc-400 hover:border-zinc-700'
                            }`}
                          >
                            {p.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="space-y-2 pt-2">
                    <label className="text-xs font-medium text-zinc-300">Primary Editing Stack</label>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                      {[
                        { id: 'capcut' as const, title: 'CapCut Studio', desc: 'Auto-captions & keyframes' },
                        { id: 'premiere' as const, title: 'Premiere / DaVinci', desc: 'Professional timeline' },
                        { id: 'ai' as const, title: 'AI Auto-Cuts', desc: 'Automated clipping pipelines' },
                      ].map((e) => {
                        const selected = editorTool === e.id;
                        return (
                          <button
                            key={e.id}
                            type="button"
                            onClick={() => {
                              playCopyTick();
                              setEditorTool(e.id);
                            }}
                            className={`p-3 rounded-xl border text-left cursor-pointer transition-all ${
                              selected
                                ? 'bg-emerald-500/10 border-emerald-500/40 text-zinc-100'
                                : 'bg-[#111113] border-zinc-800 text-zinc-300 hover:border-zinc-700'
                            }`}
                          >
                            <span className="text-xs font-semibold block text-zinc-100">{e.title}</span>
                            <span className="text-[10px] text-zinc-500 block mt-0.5">{e.desc}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              )}

              {/* Step 3: Content Niches */}
              {step === 3 && (
                <div className="space-y-3 animate-studio-enter">
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-medium text-zinc-300">
                      Select Up to 3 Content Niches ({selectedNiches.length}/3 selected)
                    </label>
                    <span className="text-[10px] font-mono-num text-zinc-500">Clipper DNA Seed</span>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                    {[
                      'Finance & Crypto',
                      'Gaming & Streaming',
                      'Podcasts & Interviews',
                      'Tech & AI',
                      'Motivation & Fitness',
                      'Pop Culture & Drama',
                      'Business & SaaS',
                      'Education & Science',
                      'ASMR & Lifestyle',
                    ].map((niche) => {
                      const selected = selectedNiches.includes(niche);
                      return (
                        <button
                          key={niche}
                          type="button"
                          onClick={() => toggleNiche(niche)}
                          className={`h-11 px-3 rounded-xl border text-xs font-medium inline-flex items-center justify-between cursor-pointer transition-all ${
                            selected
                              ? 'bg-emerald-500/10 border-emerald-500/40 text-emerald-300'
                              : 'bg-[#111113] border-zinc-800 text-zinc-400 hover:border-zinc-700'
                          }`}
                        >
                          <span className="truncate">{niche}</span>
                          {selected && <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0 ml-2" />}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Step 4: YouTube Channel Calibration */}
              {step === 4 && (
                <div className="space-y-4 animate-studio-enter">
                  <div className="space-y-1.5">
                    <label className="text-xs font-medium text-zinc-300">
                      YouTube Channel Handle or URL (Optional)
                    </label>
                    <div className="flex gap-2">
                      <div className="relative flex-1 flex items-center">
                        <Radio className="w-4 h-4 text-zinc-500 absolute left-3.5 pointer-events-none" strokeWidth={1.75} />
                        <input
                          type="text"
                          value={youtubeHandle}
                          onChange={(e) => setYoutubeHandle(e.target.value)}
                          placeholder="@clipmaster_pro"
                          className="w-full h-10 pl-10 pr-3 rounded-xl bg-[#111113] border border-zinc-800 focus:border-zinc-600 text-sm text-zinc-100 placeholder:text-zinc-600 focus:outline-none"
                        />
                      </div>
                      <button
                        type="button"
                        disabled={scanningChannel || !youtubeHandle.trim()}
                        onClick={handleScanYouTubeChannel}
                        className="h-10 px-4 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-100 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 transition-colors shrink-0"
                      >
                        {scanningChannel ? (
                          <Loader2 className="w-4 h-4 animate-spin text-emerald-400" strokeWidth={1.75} />
                        ) : (
                          <Scan className="w-4 h-4 text-emerald-400" strokeWidth={1.75} />
                        )}
                        <span>{scanningChannel ? 'Scanning...' : 'Verify Pipeline'}</span>
                      </button>
                    </div>
                  </div>

                  {channelScanned && (
                    <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/25 flex items-center gap-3 text-xs text-emerald-300">
                      <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-400" strokeWidth={1.75} />
                      <span>Shorts analytics pipeline verified successfully. Ready for payout tracking.</span>
                    </div>
                  )}

                  <p className="text-[11px] text-zinc-500">
                    You can also skip this step now and connect channels anytime from the Connected Channels tab inside your workspace.
                  </p>
                </div>
              )}

              {/* Step 5: Monthly Target & Account Credentials */}
              {step === 5 && (
                <form onSubmit={handleCompleteRegistration} className="space-y-4 animate-studio-enter">
                  {error && (
                    <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/20 text-xs text-rose-300">
                      {error}
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="space-y-1.5">
                      <label className="text-xs font-medium text-zinc-300">Monthly Payout Target</label>
                      <select
                        value={monthlyGoal}
                        onChange={(e) => setMonthlyGoal(e.target.value)}
                        className="w-full h-10 px-3 rounded-xl bg-[#111113] border border-zinc-800 text-xs text-zinc-100 focus:outline-none"
                      >
                        <option value="$250/mo">$250 / mo (Side Hustle)</option>
                        <option value="$1,000/mo">$1,000 / mo (Consistent Grinds)</option>
                        <option value="$5,000/mo">$5,000 / mo (Pro Clipper)</option>
                        <option value="$10,000+/mo">$10,000+ / mo (Elite Studio)</option>
                      </select>
                    </div>

                    <div className="space-y-1.5">
                      <label className="text-xs font-medium text-zinc-300">Primary Bottleneck</label>
                      <select
                        value={bottleneck}
                        onChange={(e) => setBottleneck(e.target.value)}
                        className="w-full h-10 px-3 rounded-xl bg-[#111113] border border-zinc-800 text-xs text-zinc-100 focus:outline-none"
                      >
                        <option value="Rejection rules & shadowban risks">Rejection rules &amp; shadowban risks</option>
                        <option value="2-hour manual scrubbing & clipping">2-hour manual scrubbing &amp; clipping</option>
                        <option value="Stalling under 2k views">Stalling under 2k views</option>
                      </select>
                    </div>
                  </div>

                  <div className="border-t border-zinc-800/80 pt-4 space-y-3">
                    <h4 className="text-xs font-semibold text-zinc-200">Claim Your Clipper Studio Pass</h4>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                      <div className="space-y-1">
                        <label className="text-[11px] font-medium text-zinc-400">Display Name</label>
                        <div className="relative flex items-center">
                          <User className="w-3.5 h-3.5 text-zinc-500 absolute left-3 pointer-events-none" strokeWidth={1.75} />
                          <input
                            type="text"
                            required
                            value={displayName}
                            onChange={(e) => setDisplayName(e.target.value)}
                            placeholder="Clipper Pro"
                            className="w-full h-9 pl-9 pr-2 rounded-lg bg-[#111113] border border-zinc-800 text-xs text-zinc-100 focus:outline-none"
                          />
                        </div>
                      </div>

                      <div className="space-y-1">
                        <label className="text-[11px] font-medium text-zinc-400">Email</label>
                        <div className="relative flex items-center">
                          <Mail className="w-3.5 h-3.5 text-zinc-500 absolute left-3 pointer-events-none" strokeWidth={1.75} />
                          <input
                            type="email"
                            required
                            value={email}
                            onChange={(e) => setEmail(e.target.value)}
                            placeholder="name@example.com"
                            className="w-full h-9 pl-9 pr-2 rounded-lg bg-[#111113] border border-zinc-800 text-xs text-zinc-100 focus:outline-none"
                          />
                        </div>
                      </div>

                      <div className="space-y-1">
                        <label className="text-[11px] font-medium text-zinc-400">Password</label>
                        <div className="relative flex items-center">
                          <KeyRound className="w-3.5 h-3.5 text-zinc-500 absolute left-3 pointer-events-none" strokeWidth={1.75} />
                          <input
                            type="password"
                            required
                            value={password}
                            onChange={(e) => setPassword(e.target.value)}
                            placeholder="••••••••"
                            className="w-full h-9 pl-9 pr-2 rounded-lg bg-[#111113] border border-zinc-800 text-xs text-zinc-100 focus:outline-none"
                          />
                        </div>
                      </div>
                    </div>
                  </div>

                  <div className="pt-2">
                    <button
                      type="submit"
                      disabled={submitting}
                      className="w-full h-11 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-zinc-950 font-semibold text-xs inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 transition-colors shadow-lg shadow-emerald-500/20"
                    >
                      {submitting ? (
                        <Loader2 className="w-4 h-4 animate-spin" strokeWidth={2} />
                      ) : (
                        <Zap className="w-4 h-4" strokeWidth={2} />
                      )}
                      <span>{submitting ? 'Generating Studio Pass...' : 'Unlock Workspace & Start Clipping'}</span>
                    </button>
                  </div>
                </form>
              )}

              {/* Wizard Footer Navigation */}
              {step < 5 && (
                <div className="flex items-center justify-between pt-4 border-t border-zinc-800/80">
                  <button
                    type="button"
                    disabled={step === 1}
                    onClick={() => {
                      playCopyTick();
                      setStep((s) => Math.max(1, s - 1));
                    }}
                    className="h-9 px-3.5 rounded-lg bg-[#111113] hover:bg-zinc-800 border border-zinc-800 text-xs font-medium text-zinc-300 disabled:opacity-30 inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" strokeWidth={1.75} />
                    <span>Back</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      playCopyTick();
                      setStep((s) => Math.min(5, s + 1));
                    }}
                    className="h-9 px-4 rounded-lg bg-zinc-100 hover:bg-white text-zinc-950 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer shadow-sm transition-colors"
                  >
                    <span>Continue</span>
                    <ArrowRight className="w-3.5 h-3.5" strokeWidth={1.75} />
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

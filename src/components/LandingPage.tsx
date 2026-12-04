import React, { useState } from 'react';
import {
  ArrowRight,
  CalendarCheck,
  Check,
  ChevronDown,
  FileText,
  Filter,
  Link2,
  ShieldCheck,
  TrendingUp,
  X,
} from 'lucide-react';
import type { PublicUser } from '../../shared/types';

interface LandingPageProps {
  user: PublicUser | null;
  initialHeroUrl?: string;
  onOpenAuth: (mode: 'login' | 'register', pendingUrl?: string) => void;
  onAnalyzeFromHero: (url: string) => void;
  onEnterWorkspace: () => void;
  onSignOut: () => void;
}

interface PreviewSample {
  id: string;
  tabLabel: string;
  campaignUrl: string;
  title: string;
  startDate: string;
  hashtags: string[];
  requiredCaption: string;
  bioUrl: string;
  docSummary: string;
  topVideos: {
    rank: number;
    platform: 'YouTube Shorts' | 'TikTok' | 'Instagram Reels';
    handle: string;
    caption: string;
    publishedAt: string;
    views: string;
  }[];
}

const PREVIEW_SAMPLES: PreviewSample[] = [
  {
    id: 'tom-segura',
    tabLabel: 'Tom Segura — Preposterous',
    campaignUrl: 'https://contentrewards.com/c/campaigns/tom-segura-preposterous',
    title: 'Tom Segura — Preposterous Comedy Clips',
    startDate: '2026-11-15',
    hashtags: ['#TomSegura', '#Preposterous'],
    requiredCaption: '"Watch the full special on Netflix"',
    bioUrl: 'https://tomsegura.com/special',
    docSummary:
      'Extracted 4 rules from linked Google Doc: 9:16 vertical, 18s–60s clip length, clean captions required, no generative AI faces.',
    topVideos: [
      {
        rank: 1,
        platform: 'YouTube Shorts',
        handle: '@ComedyVaultClips',
        caption: 'Tom Segura loses it talking about airport luggage fees — Watch the full special on Netflix',
        publishedAt: '2026-11-18',
        views: '684,200',
      },
      {
        rank: 2,
        platform: 'TikTok',
        handle: '@standupdaily.tv',
        caption: 'When your friend exaggerates every story — Watch the full special on Netflix',
        publishedAt: '2026-11-20',
        views: '512,900',
      },
      {
        rank: 3,
        platform: 'Instagram Reels',
        handle: '@micdropmoments',
        caption: 'Tom Segura crowd work gone sideways #TomSegura #Preposterous',
        publishedAt: '2026-11-22',
        views: '348,500',
      },
      {
        rank: 4,
        platform: 'YouTube Shorts',
        handle: '@podcasthighlights',
        caption: 'This 30 second bit had the whole theater crying — Watch the full special on Netflix',
        publishedAt: '2026-11-24',
        views: '289,400',
      },
      {
        rank: 5,
        platform: 'TikTok',
        handle: '@lateclipclub',
        caption: 'Tom Segura explains why hotel pillows are a trap #TomSegura',
        publishedAt: '2026-11-26',
        views: '214,800',
      },
    ],
  },
  {
    id: 'jason-wojo',
    tabLabel: 'Jason Wojo — Agency Clips',
    campaignUrl: 'https://contentrewards.com/c/campaigns/jason-wojo-clips',
    title: 'Jason Wojo — Business & Agency Clips',
    startDate: '2026-11-10',
    hashtags: ['#JasonWojo', '#WojoMedia'],
    requiredCaption: 'Mention @JasonWojoOfficial in caption or audio hook',
    bioUrl: 'https://wojomedia.com/apply',
    docSummary:
      'Extracted 3 rules from gated brief & Google Doc: strict subject anchor on Jason Wojo podcast moments, exclude unrelated generic mindset reposts.',
    topVideos: [
      {
        rank: 1,
        platform: 'TikTok',
        handle: '@wojoclipvault',
        caption: 'Jason Wojo breaks down why most local ad agencies stay broke at $10k/mo #JasonWojo',
        publishedAt: '2026-11-14',
        views: '428,600',
      },
      {
        rank: 2,
        platform: 'YouTube Shorts',
        handle: '@agencyscaleclips',
        caption: 'How Jason Wojo structures a high-converting 15-second cold offer hook #JasonWojo',
        publishedAt: '2026-11-17',
        views: '311,400',
      },
      {
        rank: 3,
        platform: 'Instagram Reels',
        handle: '@founderbits',
        caption: 'Jason Wojo on firing bad retainer clients on day one @JasonWojoOfficial',
        publishedAt: '2026-11-19',
        views: '264,900',
      },
      {
        rank: 4,
        platform: 'TikTok',
        handle: '@dailyadstrategy',
        caption: 'The exact pricing script Jason Wojo uses on discovery calls #WojoMedia',
        publishedAt: '2026-11-21',
        views: '198,200',
      },
      {
        rank: 5,
        platform: 'YouTube Shorts',
        handle: '@shortformprofit',
        caption: 'Why Jason Wojo tests 5 hooks on every organic ad #JasonWojo',
        publishedAt: '2026-11-25',
        views: '142,700',
      },
    ],
  },
];

const FAQ_ITEMS = [
  {
    question: 'How does Clipfy read rules behind the "Join Campaign" button?',
    answer:
      'Clipfy authenticates through a backend Content Rewards session cookie (either your saved session cookie or the workspace environment session) so it retrieves the full joined campaign payload instead of stopping at a public preview wall.',
  },
  {
    question: 'Which short-form platforms are scanned for Top 5 Videos?',
    answer:
      'Clipfy scans TikTok, YouTube Shorts, and Instagram Reels in parallel, filters candidates strictly against the campaign anchor subject and start date, and sorts compliant results by highest real view count.',
  },
  {
    question: 'Why does the campaign start-date filter matter?',
    answer:
      'Generic hashtag searches often surface two-year-old viral clips uploaded long before the payout pool opened. Clipfy enforces the exact campaign start date cutoff so you only study angles performing inside the active payout window.',
  },
  {
    question: 'Does Clipfy also read external Google Docs linked inside campaigns?',
    answer:
      'Yes. Whenever a Content Rewards campaign links out to Google Docs or Notion briefs, Clipfy automatically fetches and parses those linked documents for hidden caption phrases, required bio URLs, duration limits, and banned formats.',
  },
];

export function LandingPage({
  user,
  initialHeroUrl = '',
  onOpenAuth,
  onAnalyzeFromHero,
  onEnterWorkspace,
  onSignOut,
}: LandingPageProps) {
  const [heroUrl, setHeroUrl] = useState(initialHeroUrl);
  const [heroError, setHeroError] = useState<string | null>(null);
  const [activePreviewId, setActivePreviewId] = useState<string>(PREVIEW_SAMPLES[0].id);
  const [openFaqIdx, setOpenFaqIdx] = useState<number | null>(0);

  const activeSample =
    PREVIEW_SAMPLES.find((s) => s.id === activePreviewId) || PREVIEW_SAMPLES[0];

  function scrollToSection(id: string) {
    const el = document.getElementById(id);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }

  function handleHeroSubmit(e: React.FormEvent) {
    e.preventDefault();
    const cleaned = heroUrl.trim();
    if (!cleaned) {
      setHeroError('Paste a contentrewards.com campaign URL to analyze.');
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

  function handleUseSampleUrl(url: string) {
    setHeroUrl(url);
    setHeroError(null);
    if (user?.id) {
      onAnalyzeFromHero(url);
    } else {
      onOpenAuth('register', url);
    }
  }

  return (
    <div className="min-h-screen bg-[#090D16] text-[#FAFAFA] flex flex-col">
      {/* Sticky Top Navbar */}
      <header className="sticky top-0 z-40 h-14 bg-[#090D16]/95 backdrop-blur-md border-b border-white/10">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-full flex items-center justify-between gap-8">
          <a
            href="#top"
            onClick={(e) => {
              e.preventDefault();
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
            className="flex items-center gap-2 font-display font-bold text-base tracking-tight text-[#FAFAFA] whitespace-nowrap shrink-0"
          >
            <span className="w-7 h-7 rounded-lg bg-[#06B6D4]/15 border border-[#06B6D4]/35 flex items-center justify-center text-[#06B6D4] text-xs font-bold">
              C
            </span>
            <span>Clipfy</span>
          </a>

          <nav
            aria-label="Primary Navigation"
            className="hidden md:flex items-center gap-7 text-xs font-medium text-[#A1A1AA]"
          >
            <button
              type="button"
              onClick={() => scrollToSection('how-it-works')}
              className="hover:text-[#FAFAFA] hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              How It Works
            </button>
            <button
              type="button"
              onClick={() => scrollToSection('features')}
              className="hover:text-[#FAFAFA] hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Features
            </button>
            <button
              type="button"
              onClick={() => scrollToSection('faq')}
              className="hover:text-[#FAFAFA] hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              FAQ
            </button>
          </nav>

          <div className="flex items-center gap-2.5 shrink-0">
            {user?.id ? (
              <>
                <button
                  type="button"
                  onClick={onSignOut}
                  className="px-3 py-1.5 rounded-lg text-xs font-medium text-[#A1A1AA] hover:text-[#FAFAFA] hover:bg-white/[0.06] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Sign Out
                </button>
                <button
                  type="button"
                  onClick={onEnterWorkspace}
                  className="px-4 py-2 rounded-lg bg-[#06B6D4] hover:bg-[#0891B2] text-[#090D16] text-xs font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <span>Open Analyzer</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => onOpenAuth('login')}
                  className="px-3.5 py-2 rounded-lg border border-white/10 hover:bg-white/[0.06] text-xs font-medium text-[#FAFAFA] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Sign In
                </button>
                <button
                  type="button"
                  onClick={() => onOpenAuth('register')}
                  className="px-4 py-2 rounded-lg bg-[#06B6D4] hover:bg-[#0891B2] text-[#090D16] text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Get Started Free
                </button>
              </>
            )}
          </div>
        </div>
      </header>

      <main id="top" className="flex-1">
        {/* Hero Section */}
        <section className="max-w-6xl mx-auto px-4 sm:px-6 pt-12 pb-16 sm:pt-16 sm:pb-20 space-y-12">
          <div className="max-w-3xl mx-auto text-center space-y-5">
            <p className="text-xs font-semibold tracking-wide text-[#06B6D4]">
              Built for Content Rewards Clippers
            </p>

            <h1
              style={{
                fontSize: 'clamp(2.25rem, 4.4vw, 3.6rem)',
                lineHeight: 1.08,
                textWrap: 'balance',
              }}
              className="font-display font-bold tracking-tight text-[#FAFAFA]"
            >
              Stop Guessing Campaign Rules. See What&apos;s Actually Going Viral.
            </h1>

            <p className="text-sm sm:text-base text-[#A1A1AA] max-w-2xl mx-auto leading-relaxed">
              Paste any contentrewards.com campaign link. Clipfy unlocks gated requirements and linked Google Docs, filters out pre-launch videos, and surfaces the Top 5 highest-viewed compliant clips across TikTok, YouTube Shorts, and Instagram Reels.
            </p>

            {/* Interactive Hero Action Bar */}
            <form
              onSubmit={handleHeroSubmit}
              className="max-w-2xl mx-auto pt-2 space-y-2.5"
            >
              <div className="flex flex-col sm:flex-row gap-2.5 p-2 rounded-xl bg-[#0F1623] border border-white/12">
                <div className="relative flex-1">
                  <Link2 className="w-4 h-4 text-[#71717A] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="url"
                    value={heroUrl}
                    onChange={(e) => {
                      setHeroUrl(e.target.value);
                      if (heroError) setHeroError(null);
                    }}
                    placeholder="https://contentrewards.com/c/campaigns/..."
                    aria-label="Content Rewards campaign link"
                    className="w-full pl-10 pr-4 py-2.5 rounded-lg bg-[#090D16] border border-white/10 focus:border-[#06B6D4] focus:outline-none text-sm text-[#FAFAFA] placeholder:text-[#71717A]"
                  />
                </div>
                <button
                  type="submit"
                  className="px-5 py-2.5 rounded-lg bg-[#06B6D4] hover:bg-[#0891B2] text-[#090D16] text-sm font-semibold flex items-center justify-center gap-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <span>Analyze Campaign</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              </div>

              {heroError && (
                <p role="alert" className="text-xs text-[#F43F5E] text-left px-1">
                  {heroError}
                </p>
              )}

              <p className="text-xs text-[#71717A] font-mono-num">
                Free to start · TikTok, Shorts &amp; Reels · Start-date verified
              </p>
            </form>
          </div>

          {/* Realistic Product Preview Card */}
          <div
            aria-label="Clipfy Output Preview"
            className="rounded-2xl bg-[#0F1623] border border-white/10 overflow-hidden"
          >
            {/* Preview Toolbar */}
            <div className="px-4 sm:px-6 py-3.5 border-b border-white/10 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-1 p-1 rounded-lg bg-[#090D16] border border-white/10 self-start">
                {PREVIEW_SAMPLES.map((sample) => {
                  const active = sample.id === activeSample.id;
                  return (
                    <button
                      key={sample.id}
                      type="button"
                      onClick={() => setActivePreviewId(sample.id)}
                      className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                        active
                          ? 'bg-white/10 text-[#FAFAFA]'
                          : 'text-[#A1A1AA] hover:text-[#FAFAFA]'
                      }`}
                    >
                      {sample.tabLabel}
                    </button>
                  );
                })}
              </div>

              <button
                type="button"
                onClick={() => handleUseSampleUrl(activeSample.campaignUrl)}
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#06B6D4] hover:text-[#22D3EE] transition-colors self-start sm:self-auto whitespace-nowrap cursor-pointer"
              >
                <span>Analyze this sample</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>

            {/* Split Rules & Top 5 Leaderboard */}
            <div className="grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-white/10">
              {/* Left: Extracted Campaign Brief */}
              <div className="lg:col-span-5 p-5 sm:p-6 space-y-5">
                <div className="space-y-1">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-[#10B981]">
                    Extracted Brief &amp; Linked Doc
                  </div>
                  <h2 className="text-base font-bold text-[#FAFAFA]">
                    {activeSample.title}
                  </h2>
                </div>

                <dl className="divide-y divide-white/10 text-xs">
                  <div className="py-3 flex items-start justify-between gap-4">
                    <dt className="text-[#A1A1AA] shrink-0">Start Date Cutoff</dt>
                    <dd className="font-mono-num font-semibold text-[#FAFAFA] text-right">
                      &gt;= {activeSample.startDate}
                    </dd>
                  </div>
                  <div className="py-3 flex items-start justify-between gap-4">
                    <dt className="text-[#A1A1AA] shrink-0">Mandatory Hashtags</dt>
                    <dd className="font-mono-num text-[#06B6D4] text-right">
                      {activeSample.hashtags.join(' · ')}
                    </dd>
                  </div>
                  <div className="py-3 flex items-start justify-between gap-4">
                    <dt className="text-[#A1A1AA] shrink-0">Required Caption</dt>
                    <dd className="text-[#FAFAFA] text-right">
                      {activeSample.requiredCaption}
                    </dd>
                  </div>
                  <div className="py-3 flex items-start justify-between gap-4">
                    <dt className="text-[#A1A1AA] shrink-0">Required Bio Link</dt>
                    <dd className="font-mono-num text-[#A1A1AA] text-right truncate max-w-[210px]">
                      {activeSample.bioUrl}
                    </dd>
                  </div>
                </dl>

                <div className="pt-1 text-xs text-[#A1A1AA] leading-relaxed">
                  <span className="font-semibold text-[#FAFAFA]">Google Doc Brief Summary: </span>
                  {activeSample.docSummary}
                </div>
              </div>

              {/* Right: Top 5 Videos Ranked by Views */}
              <div className="lg:col-span-7 p-5 sm:p-6 space-y-4">
                <div className="flex items-center justify-between gap-3">
                  <h3 className="text-sm font-semibold text-[#FAFAFA]">
                    Top 5 Compliant Videos
                  </h3>
                  <span className="text-xs font-mono-num text-[#A1A1AA]">
                    Sorted by views · Post-launch only
                  </span>
                </div>

                <div className="divide-y divide-white/10">
                  {activeSample.topVideos.map((vid) => (
                    <div
                      key={vid.rank}
                      className="py-3 first:pt-1 last:pb-1 flex items-center justify-between gap-4"
                    >
                      <div className="flex items-start gap-3 min-w-0">
                        <span className="font-mono-num text-xs font-semibold text-[#06B6D4] w-5 shrink-0 pt-0.5">
                          #{vid.rank}
                        </span>
                        <div className="min-w-0 space-y-0.5">
                          <p className="text-xs font-medium text-[#FAFAFA] truncate">
                            {vid.caption}
                          </p>
                          <p className="text-[11px] text-[#A1A1AA] font-mono-num">
                            {vid.platform} · {vid.handle} · {vid.publishedAt}
                          </p>
                        </div>
                      </div>

                      <div className="text-right shrink-0">
                        <div className="font-mono-num text-sm font-bold text-[#FAFAFA]">
                          {vid.views}
                        </div>
                        <div className="text-[11px] text-[#71717A]">views</div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Problem vs. Clipfy Comparison */}
        <section className="border-t border-white/10 bg-[#0C121E]">
          <div className="max-w-6xl mx-auto px-4 sm:px-6 py-16 sm:py-20 space-y-10">
            <div className="max-w-2xl space-y-2">
              <h2 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-[#FAFAFA]">
                Why Most Clippers Waste Hours
              </h2>
              <p className="text-sm text-[#A1A1AA]">
                Guessing campaign briefs or modeling outdated clips costs views and gets payouts rejected.
              </p>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-stretch">
              <div className="rounded-xl bg-[#0F1623] border border-white/10 p-6 sm:p-7 space-y-5">
                <div className="space-y-1">
                  <div className="text-xs font-semibold text-[#F43F5E]">
                    Without Clipfy
                  </div>
                  <h3 className="text-lg font-bold text-[#FAFAFA]">
                    Manual Clipping Research
                  </h3>
                </div>
                <ul className="space-y-3.5 text-sm text-[#A1A1AA]">
                  <li className="flex items-start gap-2.5">
                    <X className="w-4 h-4 text-[#F43F5E] shrink-0 mt-0.5" />
                    <span>
                      Blocked by &ldquo;Join Campaign&rdquo; walls before seeing full submission rules or example channels.
                    </span>
                  </li>
                  <li className="flex items-start gap-2.5">
                    <X className="w-4 h-4 text-[#F43F5E] shrink-0 mt-0.5" />
                    <span>
                      Digging through 5-page Google Docs just to catch one required bio link or caption phrase.
                    </span>
                  </li>
                  <li className="flex items-start gap-2.5">
                    <X className="w-4 h-4 text-[#F43F5E] shrink-0 mt-0.5" />
                    <span>
                      Scrolling TikTok and Reels blindly with generic tags that return unrelated reposts.
                    </span>
                  </li>
                  <li className="flex items-start gap-2.5">
                    <X className="w-4 h-4 text-[#F43F5E] shrink-0 mt-0.5" />
                    <span>
                      Accidentally copying viral clips uploaded weeks before the campaign even launched.
                    </span>
                  </li>
                </ul>
              </div>

              <div className="rounded-xl bg-[#0F1623] border border-[#06B6D4]/30 p-6 sm:p-7 space-y-5">
                <div className="space-y-1">
                  <div className="text-xs font-semibold text-[#10B981]">
                    With Clipfy
                  </div>
                  <h3 className="text-lg font-bold text-[#FAFAFA]">
                    Verified Briefs &amp; Top 5 Leaderboard
                  </h3>
                </div>
                <ul className="space-y-3.5 text-sm text-[#FAFAFA]">
                  <li className="flex items-start gap-2.5">
                    <Check className="w-4 h-4 text-[#10B981] shrink-0 mt-0.5" />
                    <span>
                      Instant rule and linked Google Doc extraction on a single clean screen.
                    </span>
                  </li>
                  <li className="flex items-start gap-2.5">
                    <Check className="w-4 h-4 text-[#10B981] shrink-0 mt-0.5" />
                    <span>
                      Every mandatory hashtag, required caption phrase, bio URL, and prohibited format highlighted.
                    </span>
                  </li>
                  <li className="flex items-start gap-2.5">
                    <Check className="w-4 h-4 text-[#10B981] shrink-0 mt-0.5" />
                    <span>
                      Automatic pre-launch date cutoff discards clips posted before the campaign start date.
                    </span>
                  </li>
                  <li className="flex items-start gap-2.5">
                    <Check className="w-4 h-4 text-[#10B981] shrink-0 mt-0.5" />
                    <span>
                      Ranked Top 5 leaderboard of clips across TikTok, Shorts, and Reels that actually follow the brief.
                    </span>
                  </li>
                </ul>
              </div>
            </div>
          </div>
        </section>

        {/* 3-Step "How It Works" */}
        <section
          id="how-it-works"
          className="border-t border-white/10 max-w-6xl mx-auto px-4 sm:px-6 py-16 sm:py-20 space-y-10 scroll-mt-14"
        >
          <div className="max-w-2xl space-y-2">
            <h2 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-[#FAFAFA]">
              From Campaign Link to Winning Clips in 3 Steps
            </h2>
            <p className="text-sm text-[#A1A1AA]">
              No bloated dashboards. Just the exact brief and the top-performing competitor clips.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            <div className="rounded-xl bg-[#0F1623] border border-white/10 p-6 space-y-3">
              <div className="font-mono-num text-xs font-semibold text-[#06B6D4]">
                01. Paste Campaign URL
              </div>
              <h3 className="text-base font-bold text-[#FAFAFA]">
                Drop Any contentrewards.com Link
              </h3>
              <p className="text-sm text-[#A1A1AA] leading-relaxed">
                Paste the campaign URL straight into Clipfy. Our backend session accesses the campaign page past the Join Campaign gate.
              </p>
            </div>

            <div className="rounded-xl bg-[#0F1623] border border-white/10 p-6 space-y-3">
              <div className="font-mono-num text-xs font-semibold text-[#06B6D4]">
                02. Extract Rules &amp; Start Date
              </div>
              <h3 className="text-base font-bold text-[#FAFAFA]">
                Parse Briefs &amp; Google Docs
              </h3>
              <p className="text-sm text-[#A1A1AA] leading-relaxed">
                Clipfy reads verbatim requirements, linked Google Docs, mandatory hashtags, caption mentions, and the exact campaign launch date.
              </p>
            </div>

            <div className="rounded-xl bg-[#0F1623] border border-white/10 p-6 space-y-3">
              <div className="font-mono-num text-xs font-semibold text-[#06B6D4]">
                03. Study the Top 5 Winners
              </div>
              <h3 className="text-base font-bold text-[#FAFAFA]">
                Inspect Highest-Viewed Clips
              </h3>
              <p className="text-sm text-[#A1A1AA] leading-relaxed">
                See the 5 highest-viewed clips across TikTok, Shorts, and Reels published after the start date so you can model proven hooks.
              </p>
            </div>
          </div>
        </section>

        {/* Core Capabilities Grid */}
        <section
          id="features"
          className="border-t border-white/10 bg-[#0C121E] scroll-mt-14"
        >
          <div className="max-w-6xl mx-auto px-4 sm:px-6 py-16 sm:py-20 space-y-10">
            <div className="max-w-2xl space-y-2">
              <h2 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-[#FAFAFA]">
                Built Around Real Campaign Compliance
              </h2>
              <p className="text-sm text-[#A1A1AA]">
                Every filter is anchored directly to the campaign&apos;s rules so irrelevant viral clips never slip into your research.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              <article className="rounded-xl bg-[#0F1623] border border-white/10 p-6 space-y-3">
                <FileText className="w-5 h-5 text-[#06B6D4]" />
                <h3 className="text-base font-bold text-[#FAFAFA]">
                  Gated Rule &amp; Google Doc Extractor
                </h3>
                <p className="text-sm text-[#A1A1AA] leading-relaxed">
                  Automatically pulls verbatim requirements, mandatory hashtags, required bio links, and prohibited content warnings from both the campaign page and external docs.
                </p>
              </article>

              <article className="rounded-xl bg-[#0F1623] border border-white/10 p-6 space-y-3">
                <CalendarCheck className="w-5 h-5 text-[#10B981]" />
                <h3 className="text-base font-bold text-[#FAFAFA]">
                  Strict Start-Date Cutoff Filter
                </h3>
                <p className="text-sm text-[#A1A1AA] leading-relaxed">
                  Eliminates every video published before the campaign launch date so outdated viral videos never skew your research or hook selection.
                </p>
              </article>

              <article className="rounded-xl bg-[#0F1623] border border-white/10 p-6 space-y-3">
                <TrendingUp className="w-5 h-5 text-[#06B6D4]" />
                <h3 className="text-base font-bold text-[#FAFAFA]">
                  Cross-Platform Top 5 Leaderboard
                </h3>
                <p className="text-sm text-[#A1A1AA] leading-relaxed">
                  Scans TikTok, YouTube Shorts, and Instagram Reels and ranks compliant clips strictly by real view count—with automatic free fallback discovery.
                </p>
              </article>

              <article className="rounded-xl bg-[#0F1623] border border-white/10 p-6 space-y-3">
                <Filter className="w-5 h-5 text-[#10B981]" />
                <h3 className="text-base font-bold text-[#FAFAFA]">
                  Rule-Anchored Relevance Filter
                </h3>
                <p className="text-sm text-[#A1A1AA] leading-relaxed">
                  Locks onto the campaign&apos;s actual creator, brand, and required tags—filtering out unrelated generic mindset or motivational noise.
                </p>
              </article>
            </div>
          </div>
        </section>

        {/* FAQ Accordion */}
        <section
          id="faq"
          className="border-t border-white/10 max-w-4xl mx-auto px-4 sm:px-6 py-16 sm:py-20 space-y-8 scroll-mt-14"
        >
          <div className="space-y-2">
            <h2 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-[#FAFAFA]">
              Frequently Asked Questions
            </h2>
            <p className="text-sm text-[#A1A1AA]">
              How Clipfy extracts briefs and filters compliant competitor clips.
            </p>
          </div>

          <div className="rounded-xl bg-[#0F1623] border border-white/10 divide-y divide-white/10">
            {FAQ_ITEMS.map((item, idx) => {
              const isOpen = openFaqIdx === idx;
              return (
                <div key={item.question}>
                  <button
                    type="button"
                    aria-expanded={isOpen}
                    onClick={() => setOpenFaqIdx(isOpen ? null : idx)}
                    className="w-full px-5 py-4 text-left flex items-center justify-between gap-4 hover:bg-white/[0.02] transition-colors cursor-pointer"
                  >
                    <span className="text-sm font-semibold text-[#FAFAFA]">
                      {item.question}
                    </span>
                    <ChevronDown
                      className={`w-4 h-4 text-[#A1A1AA] shrink-0 transition-transform duration-200 ${
                        isOpen ? 'rotate-180 text-[#06B6D4]' : ''
                      }`}
                    />
                  </button>
                  {isOpen && (
                    <div className="px-5 pb-4 text-sm text-[#A1A1AA] leading-relaxed">
                      {item.answer}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>

        {/* Bottom CTA Banner */}
        <section className="border-t border-white/10 bg-[#0C121E]">
          <div className="max-w-4xl mx-auto px-4 sm:px-6 py-14 sm:py-16 text-center space-y-5">
            <div className="inline-flex items-center gap-2 text-xs font-medium text-[#10B981]">
              <ShieldCheck className="w-4 h-4" />
              <span>Start-date verified · Cross-platform rankings</span>
            </div>
            <h2
              style={{ textWrap: 'balance' }}
              className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-[#FAFAFA]"
            >
              Ready to find winning angles in 10 seconds?
            </h2>
            <div>
              <button
                type="button"
                onClick={() =>
                  user?.id ? onEnterWorkspace() : onOpenAuth('register', heroUrl.trim() || undefined)
                }
                className="px-6 py-3 rounded-lg bg-[#06B6D4] hover:bg-[#0891B2] text-[#090D16] text-sm font-semibold inline-flex items-center gap-2 transition-colors cursor-pointer"
              >
                <span>{user?.id ? 'Open Analyzer' : 'Launch Clipfy Free'}</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        </section>
      </main>

      {/* Minimal Footer */}
      <footer className="border-t border-white/10 bg-[#090D16]">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-8 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-[#71717A]">
          <div className="flex items-center gap-2 text-[#FAFAFA] font-display font-bold">
            <span className="w-6 h-6 rounded-md bg-[#06B6D4]/15 border border-[#06B6D4]/30 flex items-center justify-center text-[#06B6D4] text-[11px]">
              C
            </span>
            <span>Clipfy</span>
          </div>

          <div className="flex items-center gap-6">
            <button
              type="button"
              onClick={() => scrollToSection('how-it-works')}
              className="hover:text-[#FAFAFA] transition-colors cursor-pointer"
            >
              How It Works
            </button>
            <button
              type="button"
              onClick={() => scrollToSection('features')}
              className="hover:text-[#FAFAFA] transition-colors cursor-pointer"
            >
              Features
            </button>
            <button
              type="button"
              onClick={() => scrollToSection('faq')}
              className="hover:text-[#FAFAFA] transition-colors cursor-pointer"
            >
              FAQ
            </button>
          </div>

          <div>&copy; {new Date().getFullYear()} Clipfy. All rights reserved.</div>
        </div>
      </footer>
    </div>
  );
}

import React, { useEffect, useMemo, useState } from 'react';
import { Crown, DollarSign, Search, ShieldCheck, Wand2 } from 'lucide-react';
import type { PulseEvent, PulseEventKind } from '../../shared/types';
import { api } from '../lib/api';

const FALLBACK_PULSE_EVENTS: PulseEvent[] = [
  {
    id: 'fb_pulse_1',
    kind: 'payout',
    actorLabel: 'k****',
    prefixText: 'logged verified payout',
    highlightText: '+$420.00 Verified Payout',
    suffixText: 'on TikTok UGC Sprint',
    sourceLabel: 'Payout Ledger',
    locationLabel: 'Austin, United States',
    timestamp: new Date().toISOString(),
    relativeTimeLabel: 'Just now',
  },
  {
    id: 'fb_pulse_2',
    kind: 'shield',
    actorLabel: '@studio_cuts',
    prefixText: 'passed pre-submit check',
    highlightText: '100% Rule Pass',
    suffixText: 'with Rejection Shield',
    sourceLabel: 'Rejection Shield',
    locationLabel: 'Toronto, Canada',
    timestamp: new Date(Date.now() - 120_000).toISOString(),
    relativeTimeLabel: '2m ago',
  },
  {
    id: 'fb_pulse_3',
    kind: 'audit',
    actorLabel: 'm****',
    prefixText: 'audited live brief at',
    highlightText: '$3.50 CPM',
    suffixText: '· 9 rules & Google Doc bio extracted',
    sourceLabel: 'Brief Analyzer',
    locationLabel: 'London, United Kingdom',
    timestamp: new Date(Date.now() - 240_000).toISOString(),
    relativeTimeLabel: '4m ago',
  },
  {
    id: 'fb_pulse_4',
    kind: 'hooks',
    actorLabel: 'd****',
    prefixText: 'exported CapCut .SRT timeline for',
    highlightText: '184K Views/Day',
    suffixText: 'podcast clip angle',
    sourceLabel: 'AI Hook Studio',
    locationLabel: 'Los Angeles, United States',
    timestamp: new Date(Date.now() - 420_000).toISOString(),
    relativeTimeLabel: '7m ago',
  },
  {
    id: 'fb_pulse_5',
    kind: 'upgrade',
    actorLabel: '@amp_archive',
    prefixText: 'activated unlimited brief audits with',
    highlightText: 'Clipfy Pro Plan',
    suffixText: 'via Whop Billing',
    sourceLabel: 'Whop Pro',
    locationLabel: 'Chicago, United States',
    timestamp: new Date(Date.now() - 600_000).toISOString(),
    relativeTimeLabel: '10m ago',
  },
  {
    id: 'fb_pulse_6',
    kind: 'payout',
    actorLabel: 's****',
    prefixText: 'settled weekly Shorts batch',
    highlightText: '+$1,180.00 Verified Payout',
    suffixText: 'at $2.80 CPM',
    sourceLabel: 'Payout Ledger',
    locationLabel: 'Miami, United States',
    timestamp: new Date(Date.now() - 900_000).toISOString(),
    relativeTimeLabel: '15m ago',
  },
];

function renderKindIcon(kind: PulseEventKind) {
  switch (kind) {
    case 'payout':
      return <DollarSign className="w-4 h-4 text-emerald-400" strokeWidth={1.85} />;
    case 'shield':
      return <ShieldCheck className="w-4 h-4 text-emerald-400" strokeWidth={1.85} />;
    case 'hooks':
      return <Wand2 className="w-4 h-4 text-indigo-400" strokeWidth={1.85} />;
    case 'upgrade':
      return <Crown className="w-4 h-4 text-amber-400" strokeWidth={1.85} />;
    case 'audit':
    default:
      return <Search className="w-4 h-4 text-zinc-200" strokeWidth={1.85} />;
  }
}

interface ClipfyPulseFeedProps {
  className?: string;
}

export function ClipfyPulseFeed({ className = '' }: ClipfyPulseFeedProps) {
  const [events, setEvents] = useState<PulseEvent[]>(FALLBACK_PULSE_EVENTS);
  const [headIndex, setHeadIndex] = useState(0);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [paused, setPaused] = useState(false);

  useEffect(() => {
    let active = true;
    const loadFeed = async () => {
      try {
        const res = await api.getPulseFeed();
        if (active && Array.isArray(res?.events) && res.events.length > 0) {
          setEvents(res.events);
        }
      } catch {
        // Keep clean fallback events if offline
      }
    };
    void loadFeed();
    const refreshTimer = window.setInterval(() => {
      void loadFeed();
    }, 60_000);
    return () => {
      active = false;
      window.clearInterval(refreshTimer);
    };
  }, []);

  useEffect(() => {
    if (paused || events.length <= 1) return;
    const timer = window.setInterval(() => {
      setHeadIndex((prev) => (prev - 1 + events.length) % events.length);
    }, 3800);
    return () => window.clearInterval(timer);
  }, [paused, events.length]);

  const visibleEvents = useMemo(() => {
    if (events.length === 0) return [];
    const count = Math.min(5, events.length);
    const out: PulseEvent[] = [];
    for (let i = 0; i < count; i++) {
      out.push(events[(headIndex + i) % events.length]);
    }
    return out;
  }, [events, headIndex]);

  return (
    <div
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => {
        setPaused(false);
        setHoveredId(null);
      }}
      className={`rounded-2xl bg-[#111113] border border-zinc-800 p-5 shadow-[inset_0_1px_0_0_rgba(255,255,255,0.05)] flex flex-col justify-between gap-4 ${className}`}
    >
      {/* Header */}
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <h3 className="text-base font-semibold tracking-tight text-zinc-100 truncate">
            Clipfy Pulse
          </h3>
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-400 shrink-0">
            <span className="relative flex h-2 w-2" aria-hidden="true">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
              <span className="relative inline-flex rounded-full h-2 w-2 bg-[#10B981]" />
            </span>
            <span>Live Studio Feed</span>
          </span>
        </div>

        <span className="text-[11px] font-mono-num text-zinc-500 whitespace-nowrap shrink-0">
          {paused ? 'Paused' : 'Real-time'}
        </span>
      </div>

      {/* Vertical Animated Feed Rows */}
      <div className="space-y-2 flex-1" role="log" aria-live="off" aria-label="Clipfy Pulse live studio activity">
        {visibleEvents.map((ev, idx) => {
          const isHighlighted = hoveredId ? hoveredId === ev.id : idx === 0;
          const timeText = idx === 0 ? 'Just now' : ev.relativeTimeLabel;
          return (
            <div
              key={`${ev.id}-${headIndex === 0 && idx === 0 ? 'init' : idx === 0 ? headIndex : 'row'}`}
              onMouseEnter={() => setHoveredId(ev.id)}
              className={`rounded-xl px-3 py-2.5 flex items-center gap-3 transition-colors border ${
                idx === 0 ? 'animate-pulse-slide-down' : ''
              } ${
                isHighlighted
                  ? 'bg-zinc-800/50 border-zinc-700/60'
                  : 'bg-[#09090B]/60 border-zinc-800/60 hover:bg-zinc-800/40 hover:border-zinc-700/50'
              }`}
            >
              {/* 38px x 38px Geometric Icon Badge */}
              <div className="w-[38px] h-[38px] rounded-xl bg-zinc-900 border border-zinc-800 flex items-center justify-center shrink-0">
                {renderKindIcon(ev.kind)}
              </div>

              <div className="min-w-0 flex-1 space-y-0.5">
                <p className="text-xs sm:text-[13px] text-zinc-200 leading-snug truncate">
                  <span className="font-semibold text-zinc-100">{ev.actorLabel}</span>{' '}
                  <span className="text-zinc-400">{ev.prefixText}</span>{' '}
                  <span className="font-semibold font-mono-num text-[#10B981]">
                    {ev.highlightText}
                  </span>{' '}
                  <span className="text-zinc-400">{ev.suffixText}</span>
                </p>
                <div className="text-xs text-zinc-500 truncate font-mono-num">
                  {ev.sourceLabel} &middot; {ev.locationLabel} &middot; {timeText}
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

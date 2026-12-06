import React, { useEffect, useId, useMemo, useRef, useState } from 'react';

export type SpotlightTone = 'emerald' | 'indigo' | 'amber' | 'neutral';

export interface TiltSpotlightCardProps {
  children: React.ReactNode;
  className?: string;
  tone?: SpotlightTone;
  shimmerBorder?: boolean;
  maxTiltDeg?: number;
  disabled?: boolean;
  style?: React.CSSProperties;
  'aria-label'?: string;
}

const TONE_SPOT_MAP: Record<SpotlightTone, { fill: string; border: string }> = {
  emerald: {
    fill: 'rgba(16, 185, 129, 0.12)',
    border: 'rgba(52, 211, 153, 0.45)',
  },
  indigo: {
    fill: 'rgba(99, 102, 241, 0.13)',
    border: 'rgba(129, 140, 248, 0.45)',
  },
  amber: {
    fill: 'rgba(245, 158, 11, 0.14)',
    border: 'rgba(251, 191, 36, 0.52)',
  },
  neutral: {
    fill: 'rgba(244, 244, 245, 0.08)',
    border: 'rgba(244, 244, 245, 0.26)',
  },
};

function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || !window.matchMedia) return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export const TiltSpotlightCard: React.FC<TiltSpotlightCardProps> = ({
  children,
  className = '',
  tone = 'emerald',
  shimmerBorder = false,
  maxTiltDeg = 4.5,
  disabled = false,
  style,
  'aria-label': ariaLabel,
}) => {
  const cardRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = cardRef.current;
    if (!el) return;
    const palette = TONE_SPOT_MAP[tone];
    el.style.setProperty('--spot-color', palette.fill);
    el.style.setProperty('--spot-border-color', palette.border);
  }, [tone]);

  const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    const el = cardRef.current;
    if (!el || disabled) return;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const px = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const py = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));

    el.style.setProperty('--mx', `${(px * 100).toFixed(2)}%`);
    el.style.setProperty('--my', `${(py * 100).toFixed(2)}%`);
    el.style.setProperty('--spot-opacity', '1');

    if (!prefersReducedMotion()) {
      const rotateY = (px - 0.5) * maxTiltDeg * 2;
      const rotateX = (0.5 - py) * maxTiltDeg * 2;
      el.dataset.tilting = 'true';
      el.style.setProperty('--rx', `${rotateX.toFixed(2)}deg`);
      el.style.setProperty('--ry', `${rotateY.toFixed(2)}deg`);
    }
  };

  const handleMouseLeave = () => {
    const el = cardRef.current;
    if (!el) return;
    delete el.dataset.tilting;
    el.style.setProperty('--rx', '0deg');
    el.style.setProperty('--ry', '0deg');
    el.style.setProperty('--spot-opacity', '0');
  };

  return (
    <div
      ref={cardRef}
      style={style}
      aria-label={ariaLabel}
      onMouseMove={handleMouseMove}
      onMouseLeave={handleMouseLeave}
      className={`tilt-spotlight-card ${className}`}
    >
      {shimmerBorder && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -inset-px rounded-[inherit] border border-amber-400/50 shadow-[0_0_24px_-8px_rgba(245,158,11,0.45)] animate-gold-shimmer"
        />
      )}
      <div aria-hidden="true" className="tilt-spotlight-glow" />
      <div aria-hidden="true" className="tilt-spotlight-border" />
      <div className="relative z-10 h-full">{children}</div>
    </div>
  );
};

export interface AnimatedNumberProps {
  value: number;
  durationMs?: number;
  prefix?: string;
  suffix?: string;
  minimumFractionDigits?: number;
  maximumFractionDigits?: number;
  compact?: boolean;
  className?: string;
}

function formatNumberEnUs(
  val: number,
  options: {
    minimumFractionDigits: number;
    maximumFractionDigits: number;
    compact: boolean;
  }
): string {
  const safe = Number.isFinite(val) ? val : 0;
  if (options.compact) {
    if (Math.abs(safe) < 1000) {
      return Math.round(safe).toLocaleString('en-US');
    }
    return new Intl.NumberFormat('en-US', {
      notation: 'compact',
      maximumFractionDigits: Math.abs(safe) >= 100_000 ? 2 : 1,
    }).format(safe);
  }
  return safe.toLocaleString('en-US', {
    minimumFractionDigits: options.minimumFractionDigits,
    maximumFractionDigits: options.maximumFractionDigits,
  });
}

export const AnimatedNumber: React.FC<AnimatedNumberProps> = ({
  value,
  durationMs = 650,
  prefix = '',
  suffix = '',
  minimumFractionDigits = 0,
  maximumFractionDigits = 0,
  compact = false,
  className = '',
}) => {
  const safeTarget = Number.isFinite(value) ? value : 0;
  const [displayValue, setDisplayValue] = useState<number>(() =>
    prefersReducedMotion() ? safeTarget : 0
  );
  const currentRef = useRef<number>(prefersReducedMotion() ? safeTarget : 0);

  useEffect(() => {
    if (prefersReducedMotion() || durationMs <= 0) {
      currentRef.current = safeTarget;
      setDisplayValue(safeTarget);
      return;
    }

    const startValue = currentRef.current;
    const delta = safeTarget - startValue;
    if (Math.abs(delta) < 1e-6) {
      currentRef.current = safeTarget;
      setDisplayValue(safeTarget);
      return;
    }

    let frameId = 0;
    let startTs = 0;

    const tick = (now: number) => {
      if (!startTs) startTs = now;
      const elapsed = now - startTs;
      const progress = Math.min(1, elapsed / durationMs);
      const eased = 1 - Math.pow(1 - progress, 3);
      const next = startValue + delta * eased;
      currentRef.current = next;
      setDisplayValue(next);
      if (progress < 1) {
        frameId = window.requestAnimationFrame(tick);
      } else {
        currentRef.current = safeTarget;
        setDisplayValue(safeTarget);
      }
    };

    frameId = window.requestAnimationFrame(tick);
    return () => {
      if (frameId) window.cancelAnimationFrame(frameId);
    };
  }, [safeTarget, durationMs]);

  const formatted = formatNumberEnUs(displayValue, {
    minimumFractionDigits,
    maximumFractionDigits,
    compact,
  });

  return (
    <span className={`font-mono-num tabular-nums ${className}`}>
      {prefix}
      {formatted}
      {suffix}
    </span>
  );
};

const ODOMETER_REEL_DIGITS = [
  '0', '1', '2', '3', '4', '5', '6', '7', '8', '9',
  '0', '1', '2', '3', '4', '5', '6', '7', '8', '9',
];

export interface OdometerPriceProps {
  value: number;
  prefix?: string;
  active?: boolean;
  cycleKey?: string | number;
  emeraldFlash?: boolean;
  className?: string;
}

export const OdometerPrice: React.FC<OdometerPriceProps> = ({
  value,
  prefix = '$',
  active = true,
  cycleKey,
  emeraldFlash = true,
  className = '',
}) => {
  const safeVal = Math.max(0, Math.round(Number.isFinite(value) ? value : 0));
  const digits = String(safeVal).split('');
  const [bankOffset, setBankOffset] = useState<0 | 10>(() =>
    prefersReducedMotion() ? 0 : active && safeVal > 0 ? 10 : 0
  );
  const [flashing, setFlashing] = useState(false);
  const prevCycleRef = useRef(cycleKey);
  const prevValRef = useRef(safeVal);
  const wasActiveRef = useRef(active);

  useEffect(() => {
    if (prefersReducedMotion()) {
      setBankOffset(0);
      setFlashing(false);
      return;
    }

    if (!active) {
      wasActiveRef.current = false;
      setBankOffset(0);
      return;
    }

    const becameActive = !wasActiveRef.current && active;
    const valueChanged = prevValRef.current !== safeVal;
    const cycleChanged = prevCycleRef.current !== cycleKey && valueChanged;
    wasActiveRef.current = true;
    prevCycleRef.current = cycleKey;
    prevValRef.current = safeVal;

    if (becameActive) {
      setBankOffset(safeVal > 0 ? 10 : 0);
    } else if (cycleChanged) {
      setBankOffset((prev) => (prev === 10 ? 0 : 10));
    }

    if ((becameActive || cycleChanged) && emeraldFlash) {
      setFlashing(true);
      const timer = window.setTimeout(() => setFlashing(false), 880);
      return () => window.clearTimeout(timer);
    }
  }, [active, cycleKey, emeraldFlash, safeVal]);

  const reduced = prefersReducedMotion();

  return (
    <span
      className={`inline-flex items-baseline font-mono-num tabular-nums ${
        flashing ? 'animate-odometer-flash' : ''
      } ${className}`}
      aria-label={`${prefix}${safeVal}`}
    >
      {prefix && <span aria-hidden="true">{prefix}</span>}
      {digits.map((ch, idx) => {
        const numericDigit = Math.max(0, Math.min(9, Number(ch) || 0));
        const targetIndex = reduced ? numericDigit : active ? bankOffset + numericDigit : 0;
        return (
          <span key={`pos-${digits.length - idx}`} aria-hidden="true" className="odometer-digit-slot">
            <span
              className="odometer-digit-track"
              style={{
                transform: `translate3d(0, -${targetIndex * 1.2}em, 0)`,
                transitionDelay: `${idx * 45}ms`,
              }}
            >
              {ODOMETER_REEL_DIGITS.map((d, rowIdx) => (
                <span key={rowIdx} className="odometer-digit-cell">
                  {d}
                </span>
              ))}
            </span>
          </span>
        );
      })}
    </span>
  );
};

export interface AnimatedStrikethroughPriceProps {
  text: string;
  active?: boolean;
  cycleKey?: string | number;
  className?: string;
}

export const AnimatedStrikethroughPrice: React.FC<AnimatedStrikethroughPriceProps> = ({
  text,
  active = true,
  cycleKey,
  className = '',
}) => {
  const [drawKey, setDrawKey] = useState(0);

  useEffect(() => {
    if (!active) return;
    setDrawKey((k) => k + 1);
  }, [active, cycleKey, text]);

  return (
    <span className={`relative inline-block font-mono-num tabular-nums text-zinc-500 ${className}`}>
      <span>{text}</span>
      <span
        key={drawKey}
        aria-hidden="true"
        className={`pricing-strike-line ${active ? 'pricing-strike-line--drawn' : ''}`}
      />
    </span>
  );
};

export interface RadialScoreRingProps {
  score: number;
  max?: number;
  size?: number;
  strokeWidth?: number;
  suffix?: string;
  resetKey?: string | number;
  className?: string;
  valueClassName?: string;
}

export const RadialScoreRing: React.FC<RadialScoreRingProps> = ({
  score,
  max = 100,
  size = 58,
  strokeWidth = 5,
  suffix = '',
  resetKey,
  className = '',
  valueClassName = 'text-sm font-semibold',
}) => {
  const uid = useId().replace(/:/g, '');
  const safeMax = max > 0 ? max : 100;
  const clamped = Math.max(0, Math.min(safeMax, Number.isFinite(score) ? score : 0));
  const pct = (clamped / safeMax) * 100;

  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const targetOffset = circumference * (1 - pct / 100);

  const [offset, setOffset] = useState<number>(() =>
    prefersReducedMotion() ? targetOffset : circumference
  );

  useEffect(() => {
    if (prefersReducedMotion()) {
      setOffset(targetOffset);
      return;
    }
    setOffset(circumference);
    let innerRaf = 0;
    const outerRaf = window.requestAnimationFrame(() => {
      innerRaf = window.requestAnimationFrame(() => {
        setOffset(targetOffset);
      });
    });
    return () => {
      window.cancelAnimationFrame(outerRaf);
      window.cancelAnimationFrame(innerRaf);
    };
  }, [targetOffset, circumference, resetKey]);

  const palette =
    pct >= 75
      ? {
          start: '#10B981',
          end: '#34D399',
          text: 'text-emerald-400',
          glow: 'rgba(16, 185, 129, 0.42)',
        }
      : pct >= 50
      ? {
          start: '#F59E0B',
          end: '#FBBF24',
          text: 'text-amber-400',
          glow: 'rgba(245, 158, 11, 0.36)',
        }
      : {
          start: '#F43F5E',
          end: '#FB7185',
          text: 'text-rose-400',
          glow: 'rgba(244, 63, 94, 0.36)',
        };

  const center = size / 2;
  const gradId = `ring-grad-${uid}`;
  const shadowId = `ring-shadow-${uid}`;
  const angleRad = ((pct / 100) * 360 * Math.PI) / 180;
  const tipX = center + radius * Math.cos(angleRad);
  const tipY = center + radius * Math.sin(angleRad);

  return (
    <div
      className={`relative inline-flex items-center justify-center shrink-0 ${className}`}
      style={{ width: size, height: size }}
    >
      <svg
        width={size}
        height={size}
        viewBox={`0 0 ${size} ${size}`}
        className="-rotate-90 overflow-visible"
        aria-hidden="true"
      >
        <defs>
          <linearGradient id={gradId} x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor={palette.start} />
            <stop offset="100%" stopColor={palette.end} />
          </linearGradient>
          <filter id={shadowId} x="-35%" y="-35%" width="170%" height="170%">
            <feDropShadow dx="0" dy="0" stdDeviation="2.5" floodColor={palette.glow} />
          </filter>
        </defs>

        <circle
          cx={center}
          cy={center}
          r={radius}
          fill="none"
          stroke="rgba(255, 255, 255, 0.08)"
          strokeWidth={strokeWidth}
        />

        <circle
          cx={center}
          cy={center}
          r={radius}
          fill="none"
          stroke={`url(#${gradId})`}
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={offset}
          filter={`url(#${shadowId})`}
          style={{
            transition: prefersReducedMotion()
              ? 'none'
              : 'stroke-dashoffset 740ms cubic-bezier(0.16, 1, 0.3, 1)',
          }}
        />

        {pct > 2 && (
          <g
            style={{
              opacity: offset === circumference && !prefersReducedMotion() ? 0 : 1,
              transition: prefersReducedMotion() ? 'none' : 'opacity 420ms ease 260ms',
            }}
          >
            <circle
              cx={tipX}
              cy={tipY}
              r={Math.max(3, strokeWidth * 0.95)}
              fill={palette.end}
              fillOpacity="0.42"
            />
            <circle
              cx={tipX}
              cy={tipY}
              r={Math.max(1.8, strokeWidth * 0.48)}
              fill="#FFFFFF"
              filter={`url(#${shadowId})`}
            />
          </g>
        )}
      </svg>

      <div className="absolute inset-0 flex items-center justify-center">
        <AnimatedNumber
          key={resetKey !== undefined ? String(resetKey) : undefined}
          value={Math.round(clamped)}
          suffix={suffix}
          className={`${palette.text} ${valueClassName} leading-none`}
        />
      </div>
    </div>
  );
};

export interface AreaChartPoint {
  label: string;
  value: number;
  secondaryLabel?: string;
}

export interface InteractiveAreaChartProps {
  data: AreaChartPoint[];
  tone?: 'emerald' | 'cyan' | 'indigo';
  valueFormat?: 'compact' | 'integer' | 'currency';
  valueSuffix?: string;
  height?: number;
  emptyLabel?: string;
  showLiveEndpointPulse?: boolean;
  showMilestoneMarkers?: boolean;
  className?: string;
}

function formatChartAxisValue(
  val: number,
  mode: 'compact' | 'integer' | 'currency'
): string {
  const safe = Math.max(0, Number.isFinite(val) ? val : 0);
  if (mode === 'currency') {
    if (safe >= 1000) {
      return `$${new Intl.NumberFormat('en-US', {
        notation: 'compact',
        maximumFractionDigits: 1,
      }).format(safe)}`;
    }
    return `$${safe.toLocaleString('en-US', {
      minimumFractionDigits: safe >= 100 ? 0 : 2,
      maximumFractionDigits: safe >= 100 ? 0 : 2,
    })}`;
  }
  if (mode === 'compact') {
    if (safe < 1000) return Math.round(safe).toLocaleString('en-US');
    return new Intl.NumberFormat('en-US', {
      notation: 'compact',
      maximumFractionDigits: 1,
    }).format(safe);
  }
  return Math.round(safe).toLocaleString('en-US');
}

function formatTooltipValue(
  val: number,
  mode: 'compact' | 'integer' | 'currency',
  suffix = ''
): string {
  const safe = Math.max(0, Number.isFinite(val) ? val : 0);
  if (mode === 'currency') {
    return `$${safe.toLocaleString('en-US', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}${suffix}`;
  }
  return `${Math.round(safe).toLocaleString('en-US')}${suffix}`;
}

function buildSmoothCurvePath(
  coords: Array<{ x: number; y: number }>,
  minY: number,
  maxY: number
): string {
  if (coords.length === 0) return '';
  if (coords.length === 1) return `M ${coords[0].x} ${coords[0].y}`;

  let path = `M ${coords[0].x.toFixed(2)} ${coords[0].y.toFixed(2)}`;
  for (let i = 0; i < coords.length - 1; i++) {
    const p0 = coords[i === 0 ? i : i - 1];
    const p1 = coords[i];
    const p2 = coords[i + 1];
    const p3 = coords[i + 2 < coords.length ? i + 2 : i + 1];

    const tension = 0.18;
    const cp1x = p1.x + (p2.x - p0.x) * tension;
    const cp1y = Math.max(minY, Math.min(maxY, p1.y + (p2.y - p0.y) * tension));
    const cp2x = p2.x - (p3.x - p1.x) * tension;
    const cp2y = Math.max(minY, Math.min(maxY, p2.y - (p3.y - p1.y) * tension));

    path += ` C ${cp1x.toFixed(2)} ${cp1y.toFixed(2)}, ${cp2x.toFixed(2)} ${cp2y.toFixed(2)}, ${p2.x.toFixed(2)} ${p2.y.toFixed(2)}`;
  }
  return path;
}

export const InteractiveAreaChart: React.FC<InteractiveAreaChartProps> = ({
  data,
  tone = 'emerald',
  valueFormat = 'compact',
  valueSuffix = '',
  height = 160,
  emptyLabel = 'No activity recorded yet',
  showLiveEndpointPulse = false,
  showMilestoneMarkers = false,
  className = '',
}) => {
  const uid = useId().replace(/:/g, '');
  const containerRef = useRef<HTMLDivElement>(null);
  const tooltipRef = useRef<HTMLDivElement>(null);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const palette =
    tone === 'cyan'
      ? {
          stroke: '#22D3EE',
          top: 'rgba(34, 211, 238, 0.34)',
          mid: 'rgba(34, 211, 238, 0.11)',
          bot: 'rgba(34, 211, 238, 0)',
          tipBorder: 'border-cyan-500/35',
          tipAccent: 'text-cyan-400',
        }
      : tone === 'indigo'
      ? {
          stroke: '#818CF8',
          top: 'rgba(129, 140, 248, 0.34)',
          mid: 'rgba(129, 140, 248, 0.11)',
          bot: 'rgba(129, 140, 248, 0)',
          tipBorder: 'border-indigo-500/35',
          tipAccent: 'text-indigo-400',
        }
      : {
          stroke: '#10B981',
          top: 'rgba(16, 185, 129, 0.34)',
          mid: 'rgba(16, 185, 129, 0.11)',
          bot: 'rgba(16, 185, 129, 0)',
          tipBorder: 'border-emerald-500/35',
          tipAccent: 'text-emerald-400',
        };

  const svgWidth = 560;
  const svgHeight = height;
  const padLeft = 10;
  const padRight = 10;
  const padTop = 14;
  const padBottom = 14;
  const plotWidth = svgWidth - padLeft - padRight;
  const plotHeight = svgHeight - padTop - padBottom;

  const { coords, linePath, areaPath, gridValues } = useMemo(() => {
    if (!data || data.length === 0) {
      return {
        coords: [] as Array<{ x: number; y: number }>,
        linePath: '',
        areaPath: '',
        gridValues: [0, 0, 0],
      };
    }

    const rawMax = Math.max(...data.map((d) => Math.max(0, d.value)), 0);
    const safeMax = rawMax > 0 ? rawMax * 1.12 : 100;

    const pts = data.map((d, idx) => {
      const ratioX = data.length === 1 ? 0.5 : idx / (data.length - 1);
      const val = Math.max(0, d.value);
      const ratioY = val / safeMax;
      return {
        x: padLeft + ratioX * plotWidth,
        y: padTop + plotHeight * (1 - ratioY),
      };
    });

    const line = buildSmoothCurvePath(pts, padTop, padTop + plotHeight);
    const baselineY = padTop + plotHeight;
    const area =
      pts.length > 0
        ? `${line} L ${pts[pts.length - 1].x.toFixed(2)} ${baselineY.toFixed(2)} L ${pts[0].x.toFixed(2)} ${baselineY.toFixed(2)} Z`
        : '';

    return {
      coords: pts,
      linePath: line,
      areaPath: area,
      gridValues: [safeMax, safeMax * 0.5, 0],
    };
  }, [data, plotWidth, plotHeight]);

  useEffect(() => {
    const tip = tooltipRef.current;
    if (!tip || hoverIdx === null || !coords[hoverIdx]) return;
    const pctX = (coords[hoverIdx].x / svgWidth) * 100;
    const pctY = Math.max(6, ((coords[hoverIdx].y - 10) / svgHeight) * 100);
    const shift = pctX < 18 ? '-15%' : pctX > 82 ? '-85%' : '-50%';
    tip.style.setProperty('--tip-x', `${pctX.toFixed(2)}%`);
    tip.style.setProperty('--tip-y', `${Math.min(58, pctY).toFixed(2)}%`);
    tip.style.setProperty('--tip-shift', shift);
  }, [hoverIdx, coords, svgHeight]);

  const handlePointerAt = (clientX: number) => {
    const box = containerRef.current?.getBoundingClientRect();
    if (!box || box.width <= 0 || data.length === 0) return;
    const ratio = Math.max(0, Math.min(1, (clientX - box.left) / box.width));
    const idx = Math.round(ratio * (data.length - 1));
    setHoverIdx(Math.max(0, Math.min(data.length - 1, idx)));
  };

  if (!data || data.length === 0) {
    return (
      <div
        className={`rounded-lg bg-[#09090B] border border-zinc-800/80 flex items-center justify-center text-xs text-zinc-500 ${className}`}
        style={{ height }}
      >
        {emptyLabel}
      </div>
    );
  }

  const gradId = `area-grad-${uid}`;
  const activePoint = hoverIdx !== null ? data[hoverIdx] : null;
  const activeCoord = hoverIdx !== null ? coords[hoverIdx] : null;

  return (
    <div className={`space-y-2 ${className}`}>
      <div className="flex items-stretch gap-2">
        {/* Y-Axis Ticks */}
        <div className="flex flex-col justify-between py-2 text-[10px] font-mono-num text-zinc-500 select-none shrink-0 w-11 text-right">
          {gridValues.map((v, i) => (
            <span key={i}>{formatChartAxisValue(v, valueFormat)}</span>
          ))}
        </div>

        {/* Interactive SVG Canvas */}
        <div
          ref={containerRef}
          onMouseMove={(e) => handlePointerAt(e.clientX)}
          onTouchMove={(e) => {
            if (e.touches[0]) handlePointerAt(e.touches[0].clientX);
          }}
          onMouseLeave={() => setHoverIdx(null)}
          className="relative flex-1 min-w-0 select-none cursor-crosshair"
        >
          <svg
            viewBox={`0 0 ${svgWidth} ${svgHeight}`}
            preserveAspectRatio="none"
            className="w-full overflow-visible"
            style={{ height }}
            role="img"
            aria-label="Interactive performance trend chart"
          >
            <defs>
              <linearGradient id={gradId} x1="0%" y1="0%" x2="0%" y2="100%">
                <stop offset="0%" stopColor={palette.top} />
                <stop offset="48%" stopColor={palette.mid} />
                <stop offset="100%" stopColor={palette.bot} />
              </linearGradient>
            </defs>

            {/* Horizontal Gridlines */}
            {[0, 0.5, 1].map((ratio, idx) => {
              const y = padTop + plotHeight * ratio;
              return (
                <line
                  key={idx}
                  x1={padLeft}
                  y1={y}
                  x2={svgWidth - padRight}
                  y2={y}
                  stroke="rgba(255, 255, 255, 0.06)"
                  strokeDasharray="3 4"
                  strokeWidth="1"
                />
              );
            })}

            {/* Area Fill */}
            <path
              d={areaPath}
              fill={`url(#${gradId})`}
              className="animate-area-fade"
            />

            {/* Primary Line */}
            <path
              key={`${data.map((d) => `${d.label}:${d.value}`).join('|')}`}
              d={linePath}
              fill="none"
              stroke={palette.stroke}
              strokeWidth="2.25"
              strokeLinecap="round"
              strokeLinejoin="round"
              pathLength={400}
              className="animate-svg-draw-once"
            />

            {/* Glowing Milestone Node Markers */}
            {showMilestoneMarkers &&
              coords.map((pt, idx) => {
                const isHovered = hoverIdx === idx;
                const isLast = showLiveEndpointPulse && idx === coords.length - 1;
                if (isHovered || isLast) return null;
                return (
                  <g key={`milestone-${idx}`}>
                    <circle
                      cx={pt.x}
                      cy={pt.y}
                      r="5"
                      fill={palette.stroke}
                      fillOpacity="0.16"
                    />
                    <circle
                      cx={pt.x}
                      cy={pt.y}
                      r="2.4"
                      fill="#09090B"
                      stroke={palette.stroke}
                      strokeWidth="1.5"
                    />
                  </g>
                );
              })}

            {/* Glowing Live Endpoint Dot */}
            {showLiveEndpointPulse && coords.length > 0 && (
              <g>
                <circle
                  cx={coords[coords.length - 1].x}
                  cy={coords[coords.length - 1].y}
                  r="7.5"
                  fill={palette.top}
                  className="animate-ping"
                  style={{
                    transformOrigin: `${coords[coords.length - 1].x}px ${coords[coords.length - 1].y}px`,
                  }}
                />
                <circle
                  cx={coords[coords.length - 1].x}
                  cy={coords[coords.length - 1].y}
                  r="3.8"
                  fill={palette.stroke}
                  stroke="#09090B"
                  strokeWidth="1.6"
                />
              </g>
            )}

            {/* Hover Crosshair & Active Node */}
            {activeCoord && (
              <g>
                <line
                  x1={activeCoord.x}
                  y1={padTop}
                  x2={activeCoord.x}
                  y2={padTop + plotHeight}
                  stroke="rgba(255, 255, 255, 0.24)"
                  strokeDasharray="3 3"
                  strokeWidth="1"
                />
                <circle
                  cx={activeCoord.x}
                  cy={activeCoord.y}
                  r="6.5"
                  fill={palette.stroke}
                  fillOpacity="0.24"
                />
                <circle
                  cx={activeCoord.x}
                  cy={activeCoord.y}
                  r="3.3"
                  fill="#09090B"
                  stroke={palette.stroke}
                  strokeWidth="2"
                />
              </g>
            )}
          </svg>

          {/* Glassmorphic Floating Crosshair Tooltip */}
          {activePoint && activeCoord && (
            <div
              ref={tooltipRef}
              className={`studio-chart-tooltip pointer-events-none absolute z-20 rounded-xl bg-[#111113]/92 border ${palette.tipBorder} px-3 py-2 shadow-[0_14px_34px_rgba(0,0,0,0.75)] backdrop-blur-md whitespace-nowrap`}
            >
              <div className="text-[10px] font-medium text-zinc-400">
                {activePoint.label}
              </div>
              <div className="text-xs font-mono-num font-semibold text-zinc-100 mt-0.5">
                {formatTooltipValue(activePoint.value, valueFormat, valueSuffix)}
              </div>
              {activePoint.secondaryLabel && (
                <div className={`text-[10px] font-mono-num ${palette.tipAccent} mt-0.5`}>
                  {activePoint.secondaryLabel}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* X-Axis Labels */}
      <div className="pl-13 flex items-center justify-between text-[10px] font-mono-num text-zinc-500">
        {data.map((pt, i) => (
          <span
            key={`${pt.label}-${i}`}
            className={`transition-colors ${
              hoverIdx === i ? 'text-zinc-200 font-medium' : ''
            }`}
          >
            {pt.label}
          </span>
        ))}
      </div>
    </div>
  );
};

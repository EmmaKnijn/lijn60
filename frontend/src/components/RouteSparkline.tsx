import { useMemo, useState, type JSX } from 'react';
import type { StopDelay, TripStatus } from '../types/api';
import {
  classifyDelaySeconds,
  formatDelay,
  formatTimeHM,
  getWorstStopDelay,
  isDelayWorse,
} from '../lib/punctuality';

export interface RouteSparklineProps {
  stops: StopDelay[] | undefined;
  status: TripStatus;
  loading?: boolean;
  className?: string;
  minDelayS?: number;
  maxDelayS?: number;
}

export interface SparklineScale {
  minDelayS: number;
  maxDelayS: number;
}

export const SPARKLINE_MIN_DELAY_S = -180;
export const SPARKLINE_MAX_DELAY_S = 360;

const SVG_WIDTH = 220;
const SVG_HEIGHT = 44;
const PAD_X = 8;
const PAD_Y = 5;

const COLOR_LATE = '#dc2626';
const COLOR_SLIGHT_DELAY = '#d97706';
const COLOR_EARLY = '#0284c7';
const COLOR_ON_TIME = '#10b981';

function getDelayColor(delayS: number): string {
  switch (classifyDelaySeconds(delayS)) {
    case 'late':
      return COLOR_LATE;
    case 'slight_delay':
      return COLOR_SLIGHT_DELAY;
    case 'early':
      return COLOR_EARLY;
    case 'on_time':
      return COLOR_ON_TIME;
  }
}

/**
 * Maps a delay in seconds (clamped to [minDelayS, maxDelayS])
 * onto [padY, height - padY], where maxDelayS is at padY (top) and minDelayS is at height - padY (bottom).
 */
export function delayToY(
  delayS: number,
  height: number,
  padY: number,
  minDelayS: number = SPARKLINE_MIN_DELAY_S,
  maxDelayS: number = SPARKLINE_MAX_DELAY_S,
): number {
  const clamped = Math.max(minDelayS, Math.min(maxDelayS, delayS));
  const span = maxDelayS - minDelayS;
  if (span <= 0) return height / 2;
  const ratio = (clamped - minDelayS) / span;
  return padY + (1 - ratio) * (height - 2 * padY);
}

/**
 * Computes a shared Y-axis scale for all sparklines in a day.
 * Never shrinks below [SPARKLINE_MIN_DELAY_S, SPARKLINE_MAX_DELAY_S] (-3m..+6m),
 * and expands outward to whole-minute bounds when delays exceed the default window.
 */
export function computeDaySparklineScale(
  trips: Array<{
    stops?: StopDelay[];
    earliest_stop?: StopDelay | null;
    latest_stop?: StopDelay | null;
  }>,
): SparklineScale {
  let minObserved = SPARKLINE_MIN_DELAY_S;
  let maxObserved = SPARKLINE_MAX_DELAY_S;

  const observe = (stop: StopDelay | null | undefined) => {
    if (!stop || stop.skipped || stop.delay_s === null) return;
    if (stop.delay_s < minObserved) minObserved = stop.delay_s;
    if (stop.delay_s > maxObserved) maxObserved = stop.delay_s;
  };

  for (const trip of trips) {
    if (trip.stops) {
      for (const stop of trip.stops) {
        observe(stop);
      }
    }
    observe(trip.earliest_stop);
    observe(trip.latest_stop);
  }

  const minDelayS =
    minObserved < SPARKLINE_MIN_DELAY_S
      ? Math.floor(minObserved / 60) * 60
      : SPARKLINE_MIN_DELAY_S;
  const maxDelayS =
    maxObserved > SPARKLINE_MAX_DELAY_S
      ? Math.ceil(maxObserved / 60) * 60
      : SPARKLINE_MAX_DELAY_S;

  return { minDelayS, maxDelayS };
}

function formatScaleBoundMinutes(delayS: number): string {
  const mins = Math.round(delayS / 60);
  if (mins > 0) return `+${mins}m`;
  return `${mins}m`;
}

/**
 * Formats a sparkline scale range for display, e.g. "-3m .. +6m" or "-4m .. +8m".
 */
export function formatScaleRangeLabel(scale: SparklineScale): string {
  return `${formatScaleBoundMinutes(scale.minDelayS)} .. ${formatScaleBoundMinutes(scale.maxDelayS)}`;
}

/**
 * Picks the hex color corresponding to the worse of two delays using
 * Dutch OV punctuality severity (isDelayWorse + classifyDelaySeconds).
 */
export function getSegmentColor(delayA: number, delayB: number): string {
  const worseDelay = isDelayWorse(delayA, delayB) ? delayA : delayB;
  return getDelayColor(worseDelay);
}

interface SparklinePoint {
  stop: StopDelay;
  x: number;
  y: number;
  isWorst: boolean;
  isClamped: boolean;
}

export function RouteSparkline({
  stops,
  status,
  loading = false,
  className = '',
  minDelayS = SPARKLINE_MIN_DELAY_S,
  maxDelayS = SPARKLINE_MAX_DELAY_S,
}: RouteSparklineProps): JSX.Element {
  const [hoveredIndex, setHoveredIndex] = useState<number | null>(null);

  const sortedStops = useMemo(() => {
    if (!stops || stops.length === 0) return [];
    return [...stops].sort((a, b) => a.stop_sequence - b.stop_sequence);
  }, [stops]);

  const hasRenderableData = useMemo(
    () => sortedStops.some((s) => s.delay_s !== null || s.skipped),
    [sortedStops],
  );

  const yOnTimeTop = delayToY(180, SVG_HEIGHT, PAD_Y, minDelayS, maxDelayS);
  const yOnTimeBottom = delayToY(-60, SVG_HEIGHT, PAD_Y, minDelayS, maxDelayS);
  const yZero = delayToY(0, SVG_HEIGHT, PAD_Y, minDelayS, maxDelayS);

  const points: SparklinePoint[] = useMemo(() => {
    if (sortedStops.length === 0) return [];
    const worst = getWorstStopDelay(sortedStops);
    const worstOutOfWindow =
      worst &&
      worst.delay_s !== null &&
      classifyDelaySeconds(worst.delay_s) !== 'on_time'
        ? worst
        : null;

    const count = sortedStops.length;
    const usableW = SVG_WIDTH - 2 * PAD_X;

    return sortedStops.map((stop, idx) => {
      const x =
        count === 1 ? SVG_WIDTH / 2 : PAD_X + (idx / (count - 1)) * usableW;
      const y =
        stop.delay_s !== null && !stop.skipped
          ? delayToY(stop.delay_s, SVG_HEIGHT, PAD_Y, minDelayS, maxDelayS)
          : yZero;
      const isWorst =
        worstOutOfWindow !== null &&
        !stop.skipped &&
        stop.stop_sequence === worstOutOfWindow.stop_sequence;
      const isClamped =
        stop.delay_s !== null &&
        !stop.skipped &&
        (stop.delay_s > maxDelayS || stop.delay_s < minDelayS);

      return { stop, x, y, isWorst, isClamped };
    });
  }, [sortedStops, yZero, minDelayS, maxDelayS]);

  if (status === 'canceled') {
    return (
      <div
        className={`flex h-11 w-full items-center gap-2 rounded border border-red-200 bg-red-50/70 px-2.5 ${className}`}
        aria-label="Rit uitgevallen"
      >
        <span className="h-0 flex-1 border-t-2 border-dashed border-red-500" />
        <span className="shrink-0 font-mono text-[10px] font-bold uppercase tracking-wider text-red-700">
          Uitgevallen
        </span>
        <span className="h-0 flex-1 border-t-2 border-dashed border-red-500" />
      </div>
    );
  }

  if (status === 'scheduled') {
    return (
      <div
        className={`flex h-11 w-full items-center gap-2 rounded border border-slate-200/80 bg-slate-50/60 px-2.5 ${className}`}
        aria-label="Rit gepland"
      >
        <span className="h-0 flex-1 border-t border-dashed border-slate-300" />
        <span className="shrink-0 font-mono text-[10px] font-bold uppercase tracking-wider text-slate-400">
          Gepland
        </span>
        <span className="h-0 flex-1 border-t border-dashed border-slate-300" />
      </div>
    );
  }

  if (loading && !stops) {
    return (
      <div
        className={`flex h-11 w-full items-center ${className}`}
        aria-label="Verloop laden"
      >
        <div className="h-5 w-full animate-pulse rounded bg-slate-200" />
      </div>
    );
  }

  if (status === 'no_data' || !hasRenderableData) {
    return (
      <div
        className={`flex h-11 w-full items-center gap-2 rounded border border-stone-200/80 bg-stone-50/60 px-2.5 ${className}`}
        aria-label="Geen data"
      >
        <span className="h-0 flex-1 border-t border-stone-300" />
        <span className="shrink-0 font-mono text-[10px] font-bold uppercase tracking-wider text-stone-400">
          Geen data
        </span>
        <span className="h-0 flex-1 border-t border-stone-300" />
      </div>
    );
  }

  const hoveredPoint =
    hoveredIndex !== null && hoveredIndex < points.length
      ? points[hoveredIndex]
      : null;

  const tooltipAlignClass = hoveredPoint
    ? hoveredPoint.x / SVG_WIDTH < 0.25
      ? 'translate-x-0'
      : hoveredPoint.x / SVG_WIDTH > 0.75
        ? '-translate-x-full'
        : '-translate-x-1/2'
    : '-translate-x-1/2';

  const hoveredDelayTextClass = hoveredPoint
    ? hoveredPoint.stop.skipped
      ? 'text-red-400'
      : hoveredPoint.stop.delay_s === null
        ? 'text-slate-400'
        : (() => {
            switch (classifyDelaySeconds(hoveredPoint.stop.delay_s)) {
              case 'late':
                return 'text-red-400';
              case 'slight_delay':
                return 'text-amber-300';
              case 'early':
                return 'text-sky-300';
              case 'on_time':
                return 'text-emerald-300';
            }
          })()
    : 'text-white';

  return (
    <div
      className={`relative flex h-11 w-full items-center ${className}`}
      onMouseLeave={() => setHoveredIndex(null)}
    >
      <svg
        viewBox={`0 0 ${SVG_WIDTH} ${SVG_HEIGHT}`}
        className="w-full h-11 overflow-visible"
        role="img"
        aria-label="Verloop vertraging langs alle haltes"
      >
        {/* Shaded emerald on-time band (-60s to +180s) */}
        <rect
          x={0}
          y={yOnTimeTop}
          width={SVG_WIDTH}
          height={yOnTimeBottom - yOnTimeTop}
          fill={COLOR_ON_TIME}
          fillOpacity={0.14}
          rx={2}
        />
        <line
          x1={0}
          y1={yOnTimeTop}
          x2={SVG_WIDTH}
          y2={yOnTimeTop}
          stroke={COLOR_ON_TIME}
          strokeOpacity={0.35}
          strokeWidth={0.75}
        />
        <line
          x1={0}
          y1={yOnTimeBottom}
          x2={SVG_WIDTH}
          y2={yOnTimeBottom}
          stroke={COLOR_ON_TIME}
          strokeOpacity={0.35}
          strokeWidth={0.75}
        />

        {/* Dashed 0s schedule baseline */}
        <line
          x1={0}
          y1={yZero}
          x2={SVG_WIDTH}
          y2={yZero}
          stroke="#64748b"
          strokeOpacity={0.7}
          strokeWidth={1}
          strokeDasharray="2 2"
        />

        {/* Hover vertical guide */}
        {hoveredPoint && (
          <line
            x1={hoveredPoint.x}
            y1={0}
            x2={hoveredPoint.x}
            y2={SVG_HEIGHT}
            stroke="#0f172a"
            strokeOpacity={0.25}
            strokeWidth={1}
          />
        )}

        {/* Segments connecting consecutive stops with non-null delay_s */}
        {points.map((pt, idx) => {
          if (idx === 0) return null;
          const prev = points[idx - 1];
          if (
            prev.stop.skipped ||
            pt.stop.skipped ||
            prev.stop.delay_s === null ||
            pt.stop.delay_s === null
          ) {
            return null;
          }
          return (
            <line
              key={`seg-${prev.stop.stop_sequence}-${pt.stop.stop_sequence}`}
              x1={prev.x}
              y1={prev.y}
              x2={pt.x}
              y2={pt.y}
              stroke={getSegmentColor(prev.stop.delay_s, pt.stop.delay_s)}
              strokeWidth={2.25}
              strokeLinecap="round"
            />
          );
        })}

        {/* Stop markers */}
        {points.map((pt, idx) => {
          const isHovered = hoveredIndex === idx;

          if (pt.stop.skipped) {
            const size = isHovered ? 3.5 : 2.75;
            return (
              <g key={`stop-${pt.stop.stop_sequence}`}>
                <line
                  x1={pt.x - size}
                  y1={pt.y - size}
                  x2={pt.x + size}
                  y2={pt.y + size}
                  stroke={COLOR_LATE}
                  strokeWidth={1.75}
                  strokeLinecap="round"
                />
                <line
                  x1={pt.x + size}
                  y1={pt.y - size}
                  x2={pt.x - size}
                  y2={pt.y + size}
                  stroke={COLOR_LATE}
                  strokeWidth={1.75}
                  strokeLinecap="round"
                />
              </g>
            );
          }

          if (pt.stop.delay_s === null) {
            return (
              <circle
                key={`stop-${pt.stop.stop_sequence}`}
                cx={pt.x}
                cy={pt.y}
                r={isHovered ? 3 : 2}
                fill="#ffffff"
                stroke="#94a3b8"
                strokeWidth={1.25}
              />
            );
          }

          const fill = getDelayColor(pt.stop.delay_s);
          const baseRadius = pt.isWorst ? 3.5 : pt.isClamped ? 3 : 2.35;
          const r = isHovered ? baseRadius + 1 : baseRadius;
          const stroke =
            pt.isWorst || pt.isClamped || isHovered ? '#0f172a' : 'none';
          const strokeWidth = pt.isWorst
            ? pt.isClamped
              ? 1.75
              : 1.5
            : pt.isClamped
              ? 1.25
              : isHovered
                ? 1.25
                : 0;

          return (
            <circle
              key={`stop-${pt.stop.stop_sequence}`}
              cx={pt.x}
              cy={pt.y}
              r={r}
              fill={fill}
              stroke={stroke}
              strokeWidth={strokeWidth}
            />
          );
        })}

        {/* Invisible vertical hit-strips for smooth stop hovering */}
        {points.map((pt, idx) => {
          const leftEdge =
            idx === 0 ? 0 : (points[idx - 1].x + pt.x) / 2;
          const rightEdge =
            idx === points.length - 1
              ? SVG_WIDTH
              : (pt.x + points[idx + 1].x) / 2;
          return (
            <rect
              key={`hit-${pt.stop.stop_sequence}`}
              x={leftEdge}
              y={0}
              width={Math.max(1, rightEdge - leftEdge)}
              height={SVG_HEIGHT}
              fill="transparent"
              onMouseEnter={() => setHoveredIndex(idx)}
              onMouseLeave={() => setHoveredIndex(null)}
            />
          );
        })}
      </svg>

      {hoveredPoint && (
        <div
          className={`pointer-events-none absolute bottom-full z-30 mb-1.5 whitespace-nowrap rounded bg-slate-950 px-2 py-1 font-mono text-[11px] text-white shadow-lg ${tooltipAlignClass}`}
          style={{ left: `${(hoveredPoint.x / SVG_WIDTH) * 100}%` }}
        >
          <div className="flex items-center gap-1.5">
            <span className="max-w-[160px] truncate font-sans font-bold text-slate-100">
              {hoveredPoint.stop.stop_name}
            </span>
            <span className="text-slate-400">
              {formatTimeHM(hoveredPoint.stop.scheduled_time)}
            </span>
          </div>
          <div className={`font-bold ${hoveredDelayTextClass}`}>
            {hoveredPoint.stop.skipped
              ? 'Overgeslagen'
              : hoveredPoint.stop.delay_s === null
                ? 'Geen data'
                : formatDelay(hoveredPoint.stop.delay_s)}
          </div>
        </div>
      )}
    </div>
  );
}

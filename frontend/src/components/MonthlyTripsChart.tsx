import { useMemo, useState } from 'react';
import type { DayTileData } from './PeriodBreakdown';

interface MonthlyTripsChartProps {
  tiles: DayTileData[];
  periodLabel: string;
  onSelectDay: (date: string) => void;
}

interface DayBarCounts {
  tile: DayTileData;
  onTime: number;
  delayed: number;
  early: number;
  canceled: number;
  total: number;
}

const SERIES = [
  { key: 'onTime', label: 'Op tijd', color: '#10b981', swatchClass: 'bg-emerald-500' },
  { key: 'delayed', label: 'Vertraagd', color: '#f59e0b', swatchClass: 'bg-amber-500' },
  { key: 'early', label: 'Te vroeg', color: '#0ea5e9', swatchClass: 'bg-sky-500' },
  { key: 'canceled', label: 'Uitgevallen', color: '#b91c1c', swatchClass: 'bg-red-700' },
] as const;

const CHART_WIDTH = 840;
const CHART_HEIGHT = 240;
const MARGIN = { top: 14, right: 12, bottom: 28, left: 38 };
const PLOT_WIDTH = CHART_WIDTH - MARGIN.left - MARGIN.right;
const PLOT_HEIGHT = CHART_HEIGHT - MARGIN.top - MARGIN.bottom;

function computeYAxis(maxTrips: number): { yMax: number; ticks: number[] } {
  if (maxTrips <= 4) {
    return { yMax: 4, ticks: [0, 1, 2, 3, 4] };
  }
  const niceSteps = [1, 2, 5, 10, 15, 20, 25, 50, 100, 200, 500];
  const step =
    niceSteps.find((s) => s * 4 >= maxTrips) ?? Math.ceil(maxTrips / 4 / 100) * 100;
  const intervals = Math.max(4, Math.ceil(maxTrips / step));
  const yMax = step * intervals;
  const ticks: number[] = [];
  for (let i = 0; i <= intervals; i += 1) {
    ticks.push(i * step);
  }
  return { yMax, ticks };
}

export function MonthlyTripsChart({
  tiles,
  periodLabel,
  onSelectDay,
}: MonthlyTripsChartProps) {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  const bars: DayBarCounts[] = useMemo(
    () =>
      tiles.map((tile) => {
        const onTime = tile.stats.onTimeCount;
        const delayed = tile.stats.slightDelayCount + tile.stats.lateCount;
        const early = tile.stats.earlyCount;
        const canceled = tile.stats.canceledCount;
        return {
          tile,
          onTime,
          delayed,
          early,
          canceled,
          total: onTime + delayed + early + canceled,
        };
      }),
    [tiles],
  );

  const { yMax, ticks } = useMemo(() => {
    const maxTrips = bars.reduce((max, b) => Math.max(max, b.total), 0);
    return computeYAxis(maxTrips);
  }, [bars]);

  const count = Math.max(1, bars.length);
  const slotWidth = PLOT_WIDTH / count;
  const barWidth = Math.max(8, Math.min(20, slotWidth * 0.68));

  const hovered = hoveredIdx !== null ? bars[hoveredIdx] ?? null : null;

  const tooltipStyle = useMemo(() => {
    if (hoveredIdx === null) return undefined;
    const centerX = MARGIN.left + (hoveredIdx + 0.5) * slotWidth;
    const pctX = (centerX / CHART_WIDTH) * 100;
    if (pctX < 20) {
      return { left: `${Math.max(2, pctX)}%`, transform: 'translateX(0%)' };
    }
    if (pctX > 80) {
      return { left: `${Math.min(98, pctX)}%`, transform: 'translateX(-100%)' };
    }
    return { left: `${pctX}%`, transform: 'translateX(-50%)' };
  }, [hoveredIdx, slotWidth]);

  return (
    <section
      aria-label="Ritten per dag deze maand"
      className="board-card rounded-xl bg-white p-4 sm:p-5"
    >
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-black uppercase tracking-tight text-slate-950">
            Ritten per dag · {periodLabel}
          </h2>
          <p className="text-xs text-slate-500">
            Aantal beoordeelde ritten per dag opgesplitst naar uitkomst. Klik op een staaf voor het dagoverzicht.
          </p>
        </div>

        <div
          className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[11px] font-bold text-slate-700"
          aria-label="Legenda"
        >
          {SERIES.map((s) => (
            <span key={s.key} className="inline-flex items-center gap-1.5">
              <span
                className={`h-2.5 w-2.5 rounded-sm border border-slate-900/40 ${s.swatchClass}`}
              />
              {s.label}
            </span>
          ))}
        </div>
      </div>

      <div
        className="relative"
        onMouseLeave={() => setHoveredIdx(null)}
      >
        <svg
          viewBox={`0 0 ${CHART_WIDTH} ${CHART_HEIGHT}`}
          className="block h-auto w-full select-none"
          role="img"
          aria-label={`Gestapeld staafdiagram van beoordeelde ritten per dag in ${periodLabel}`}
        >
          {/* Horizontal gridlines & Y-axis labels */}
          {ticks.map((tick) => {
            const y = MARGIN.top + PLOT_HEIGHT - (tick / yMax) * PLOT_HEIGHT;
            return (
              <g key={tick}>
                <line
                  x1={MARGIN.left}
                  x2={CHART_WIDTH - MARGIN.right}
                  y1={y}
                  y2={y}
                  stroke={tick === 0 ? '#0f172a' : '#e2e8f0'}
                  strokeWidth={tick === 0 ? 1.5 : 1}
                  strokeDasharray={tick === 0 ? undefined : '3 3'}
                />
                <text
                  x={MARGIN.left - 8}
                  y={y + 4}
                  textAnchor="end"
                  className="fill-slate-500 font-mono text-[10px] font-bold"
                >
                  {tick}
                </text>
              </g>
            );
          })}

          {/* Day bars */}
          {bars.map((bar, idx) => {
            const slotX = MARGIN.left + idx * slotWidth;
            const barX = slotX + (slotWidth - barWidth) / 2;
            const isHovered = hoveredIdx === idx;

            let currentY = MARGIN.top + PLOT_HEIGHT;
            const segments: Array<{ key: string; y: number; h: number; color: string }> = [];

            const values = [
              { key: 'onTime', value: bar.onTime, color: '#10b981' },
              { key: 'delayed', value: bar.delayed, color: '#f59e0b' },
              { key: 'early', value: bar.early, color: '#0ea5e9' },
              { key: 'canceled', value: bar.canceled, color: '#b91c1c' },
            ];

            for (const seg of values) {
              if (seg.value <= 0) continue;
              const h = (seg.value / yMax) * PLOT_HEIGHT;
              const y = currentY - h;
              segments.push({ key: seg.key, y, h, color: seg.color });
              currentY = y;
            }

            const centerX = slotX + slotWidth / 2;

            return (
              <g
                key={bar.tile.date}
                role="button"
                tabIndex={0}
                className="cursor-pointer focus:outline-none"
                aria-label={`${bar.tile.shortLabel}: ${bar.total} beoordeelde ritten (${bar.onTime} op tijd, ${bar.delayed} vertraagd, ${bar.early} te vroeg, ${bar.canceled} uitgevallen)`}
                onClick={() => onSelectDay(bar.tile.date)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onSelectDay(bar.tile.date);
                  }
                }}
                onMouseEnter={() => setHoveredIdx(idx)}
                onFocus={() => setHoveredIdx(idx)}
                onBlur={() => setHoveredIdx((prev) => (prev === idx ? null : prev))}
              >
                {/* Hover column highlight */}
                {isHovered && (
                  <rect
                    x={slotX + 1}
                    y={MARGIN.top}
                    width={Math.max(1, slotWidth - 2)}
                    height={PLOT_HEIGHT}
                    rx={3}
                    fill="#fef3c7"
                    fillOpacity={0.75}
                  />
                )}

                {/* Stacked bar segments (bottom to top) */}
                {segments.map((seg, sIdx) => (
                  <rect
                    key={seg.key}
                    x={barX}
                    y={seg.y}
                    width={barWidth}
                    height={Math.max(0.5, seg.h)}
                    rx={sIdx === segments.length - 1 ? 2 : 0}
                    fill={seg.color}
                    stroke={isHovered ? '#0f172a' : 'none'}
                    strokeWidth={isHovered ? 0.75 : 0}
                  />
                ))}

                {/* Today highlight pill on X-axis */}
                {bar.tile.isToday && (
                  <rect
                    x={centerX - 9}
                    y={MARGIN.top + PLOT_HEIGHT + 5}
                    width={18}
                    height={16}
                    rx={3}
                    fill="#2dd4bf"
                  />
                )}

                {/* Day number label */}
                <text
                  x={centerX}
                  y={MARGIN.top + PLOT_HEIGHT + 17}
                  textAnchor="middle"
                  className={`font-mono text-[10px] font-bold ${
                    bar.tile.isToday
                      ? 'fill-slate-950'
                      : isHovered
                        ? 'fill-slate-950'
                        : 'fill-slate-500'
                  }`}
                >
                  {bar.tile.dayNum}
                </text>

                {/* Full-column hit target so even empty/0-trip days are easily clickable */}
                <rect
                  x={slotX}
                  y={MARGIN.top}
                  width={slotWidth}
                  height={PLOT_HEIGHT + MARGIN.bottom}
                  fill="transparent"
                />
              </g>
            );
          })}
        </svg>

        {/* Interactive hover tooltip */}
        {hovered && tooltipStyle && (
          <div
            style={tooltipStyle}
            className="pointer-events-none absolute top-2 z-20 w-48 rounded-lg border-2 border-slate-950 bg-slate-950/95 p-2.5 text-white shadow-lg"
            role="tooltip"
          >
            <div className="flex items-baseline justify-between gap-2 border-b border-slate-700 pb-1.5">
              <span className="text-xs font-black capitalize">
                {hovered.tile.shortLabel}
              </span>
              <span className="font-mono text-[11px] font-bold text-amber-300 tabular-nums">
                {hovered.total} {hovered.total === 1 ? 'rit' : 'ritten'}
              </span>
            </div>

            {hovered.total > 0 ? (
              <dl className="mt-1.5 space-y-1 text-[11px]">
                <div className="flex items-center justify-between">
                  <dt className="flex items-center gap-1.5 text-slate-300">
                    <span className="h-2 w-2 rounded-xs bg-emerald-500" />
                    Op tijd
                  </dt>
                  <dd className="font-mono font-bold tabular-nums">{hovered.onTime}</dd>
                </div>
                <div className="flex items-center justify-between">
                  <dt className="flex items-center gap-1.5 text-slate-300">
                    <span className="h-2 w-2 rounded-xs bg-amber-500" />
                    Vertraagd
                  </dt>
                  <dd className="font-mono font-bold tabular-nums">{hovered.delayed}</dd>
                </div>
                <div className="flex items-center justify-between">
                  <dt className="flex items-center gap-1.5 text-slate-300">
                    <span className="h-2 w-2 rounded-xs bg-sky-500" />
                    Te vroeg
                  </dt>
                  <dd className="font-mono font-bold tabular-nums">{hovered.early}</dd>
                </div>
                <div className="flex items-center justify-between">
                  <dt className="flex items-center gap-1.5 text-slate-300">
                    <span className="h-2 w-2 rounded-xs bg-red-700" />
                    Uitgevallen
                  </dt>
                  <dd className="font-mono font-bold tabular-nums">{hovered.canceled}</dd>
                </div>
              </dl>
            ) : (
              <p className="mt-1.5 text-[11px] text-slate-400">
                Geen beoordeelde ritten
              </p>
            )}
          </div>
        )}
      </div>
    </section>
  );
}

import { useMemo } from 'react';
import type { DaySummary } from '../types/api';
import type { PeriodMode, PeriodRange } from '../lib/dates';
import {
  formatLongDateNL,
  formatShortDateNL,
  getWeekdayIndexMon0,
  parseDateUTC,
} from '../lib/dates';
import type { PeriodStats } from '../lib/punctuality';
import {
  aggregateDays,
  formatDelay,
  formatPctNL,
  isDelayWorse,
} from '../lib/punctuality';
import { MonthlyTripsChart } from './MonthlyTripsChart';

interface PeriodBreakdownProps {
  mode: Exclude<PeriodMode, 'day'>;
  range: PeriodRange;
  days: DaySummary[];
  todayStr: string;
  onSelectDay: (date: string) => void;
  onInspectDayStops: (date: string) => void;
}

export interface DayTileData {
  date: string;
  dayNum: number;
  shortLabel: string;
  stats: PeriodStats;
  hasData: boolean;
  isToday: boolean;
}

/**
 * Selects the worst evaluated day from a list of day tiles:
 * 1. Lowest onTimePct (strictly considering days with totalEvaluated > 0 && onTimePct !== null).
 * 2. Tie-breaker 1: most canceledCount.
 * 3. Tie-breaker 2: worst peak delay (stats.worstTrip?.maxDelayS) via isDelayWorse.
 * 4. Tie-breaker 3: later date.
 */
export function findWorstDay(tiles: DayTileData[]): DayTileData | null {
  let worst: DayTileData | null = null;

  for (const cand of tiles) {
    if (cand.stats.totalEvaluated <= 0 || cand.stats.onTimePct === null) {
      continue;
    }

    if (worst === null || worst.stats.onTimePct === null) {
      worst = cand;
      continue;
    }

    // 1. Lowest onTimePct wins
    if (cand.stats.onTimePct !== worst.stats.onTimePct) {
      if (cand.stats.onTimePct < worst.stats.onTimePct) {
        worst = cand;
      }
      continue;
    }

    // 2. Most canceledCount wins
    if (cand.stats.canceledCount !== worst.stats.canceledCount) {
      if (cand.stats.canceledCount > worst.stats.canceledCount) {
        worst = cand;
      }
      continue;
    }

    // 3. Worst peak delay wins (via isDelayWorse)
    const candDelay = cand.stats.worstTrip?.maxDelayS ?? null;
    const worstDelay = worst.stats.worstTrip?.maxDelayS ?? null;
    if (candDelay !== worstDelay) {
      if (candDelay !== null && (worstDelay === null || isDelayWorse(candDelay, worstDelay))) {
        worst = cand;
      }
      continue;
    }

    // 4. Later date wins
    if (cand.date > worst.date) {
      worst = cand;
    }
  }

  return worst;
}

const WEEKDAY_HEADERS = ['Ma', 'Di', 'Wo', 'Do', 'Vr', 'Za', 'Zo'];

function getBarColor(stats: PeriodStats): string {
  if (stats.totalEvaluated === 0 || stats.onTimePct === null) return 'bg-stone-200';
  if (stats.onTimePct >= 90) return 'bg-emerald-500';
  if (stats.onTimePct >= 75) return 'bg-teal-500';
  if (stats.onTimePct >= 60) return 'bg-amber-400';
  return 'bg-red-600';
}

function getTileStyle(stats: PeriodStats): string {
  if (stats.totalEvaluated === 0 || stats.onTimePct === null) {
    return 'bg-stone-100 text-slate-400 border-stone-300';
  }
  if (stats.onTimePct >= 90) {
    return 'bg-emerald-100 text-emerald-950 border-emerald-700 hover:bg-emerald-200';
  }
  if (stats.onTimePct >= 75) {
    return 'bg-teal-100 text-teal-950 border-teal-700 hover:bg-teal-200';
  }
  if (stats.onTimePct >= 60) {
    return 'bg-amber-100 text-amber-950 border-amber-600 hover:bg-amber-200';
  }
  return 'bg-red-100 text-red-950 border-red-700 hover:bg-red-200';
}

export function PeriodBreakdown({
  mode,
  range,
  days,
  todayStr,
  onSelectDay,
  onInspectDayStops,
}: PeriodBreakdownProps) {
  const tiles: DayTileData[] = useMemo(() => {
    const byDate = new Map<string, DaySummary>();
    for (const d of days) {
      byDate.set(d.date, d);
    }

    return range.dates.map((date) => {
      const daySummary = byDate.get(date);
      const stats = aggregateDays(daySummary ? [daySummary] : []);
      const d = parseDateUTC(date);
      return {
        date,
        dayNum: d.getUTCDate(),
        shortLabel: formatShortDateNL(date),
        stats,
        hasData: stats.totalEvaluated > 0 || stats.totalTrips > 0,
        isToday: date === todayStr,
      };
    });
  }, [days, range.dates, todayStr]);

  const worstDay = useMemo(() => findWorstDay(tiles), [tiles]);

  if (mode === 'week') {
    const worstDelayedCount = worstDay
      ? worstDay.stats.slightDelayCount + worstDay.stats.lateCount
      : 0;
    const worstIsSevere =
      worstDay !== null &&
      (worstDay.stats.canceledCount > 0 ||
        (worstDay.stats.onTimePct !== null && worstDay.stats.onTimePct < 75));

    return (
      <section aria-label="Weekoverzicht per dag" className="space-y-5">
        {/* Slechtste dag spotlight card */}
        {worstDay && (
          <div
            aria-label="Slechtste dag"
            className="board-card overflow-hidden rounded-xl bg-slate-950 text-white"
          >
            <div
              className={`h-3 w-full ${worstIsSevere ? 'hazard-stripe-red' : 'hazard-stripe'}`}
              aria-hidden="true"
            />
            <div className="p-5 sm:p-6">
              <div className="flex flex-col gap-5 lg:flex-row lg:items-center lg:justify-between">
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="inline-flex items-center gap-1.5 rounded bg-red-600 px-2.5 py-0.5 font-mono text-xs font-black uppercase tracking-wider text-white">
                      Slechtste dag
                    </span>
                    <span className="font-mono text-xs text-slate-400">
                      {range.label}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
                    <div
                      className={`font-mono text-4xl sm:text-5xl font-black tracking-tight tabular-nums ${
                        worstIsSevere ? 'text-red-400' : 'text-amber-300'
                      }`}
                    >
                      {formatPctNL(worstDay.stats.onTimePct)}
                    </div>
                    <div className="text-sm font-mono uppercase tracking-wider text-slate-400">
                      op tijd
                    </div>
                    <div className="text-lg sm:text-xl font-extrabold text-white">
                      {formatLongDateNL(worstDay.date)}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-xs sm:text-sm text-slate-300 tabular-nums">
                    <span>
                      <strong className="text-amber-300">{worstDelayedCount}</strong> te laat
                    </span>
                    <span aria-hidden="true" className="text-slate-600">·</span>
                    <span>
                      <strong className="text-sky-300">{worstDay.stats.earlyCount}</strong> te vroeg
                    </span>
                    <span aria-hidden="true" className="text-slate-600">·</span>
                    <span>
                      <strong className="text-red-400">{worstDay.stats.canceledCount}</strong> uitgevallen
                    </span>
                    <span className="text-slate-500">
                      ({worstDay.stats.totalEvaluated} ritten)
                    </span>
                  </div>
                </div>

                <div className="flex shrink-0 items-center">
                  <button
                    type="button"
                    onClick={() => onSelectDay(worstDay.date)}
                    className="cursor-pointer inline-flex items-center gap-2 rounded-lg border-2 border-white bg-amber-400 px-4 py-3 text-sm font-black uppercase tracking-wide text-slate-950 shadow-[3px_3px_0px_#ffffff] transition hover:bg-amber-300 active:translate-y-0.5"
                  >
                    Bekijk deze dag →
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Bar chart */}
        <div className="board-card rounded-xl bg-white p-4 sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
            <div>
              <h2 className="text-base font-black uppercase tracking-tight text-slate-950">
                Stiptheid per dag (ma–zo)
              </h2>
              <p className="text-xs text-slate-500">
                Klik op een dag om naar het dagoverzicht te gaan, of open direct alle haltes.
              </p>
            </div>
            <span className="font-mono text-xs text-slate-500">Op tijd %</span>
          </div>

          <div className="grid grid-cols-7 gap-2 sm:gap-3 pt-2">
            {tiles.map((t) => {
              const pct = t.stats.onTimePct ?? 0;
              const isWorst = worstDay?.date === t.date;
              return (
                <div key={t.date} className="flex flex-col items-center">
                  <button
                    type="button"
                    onClick={() => onSelectDay(t.date)}
                    className="group cursor-pointer flex w-full flex-col items-center focus:outline-none"
                    title={`${t.shortLabel}: ${formatPctNL(t.stats.onTimePct)} op tijd`}
                  >
                    <span className="mb-1 font-mono text-[11px] font-black tabular-nums text-slate-800">
                      {t.stats.onTimePct !== null ? `${Math.round(pct)}%` : '—'}
                    </span>
                    <div
                      className={`relative flex h-36 w-full max-w-[56px] items-end overflow-hidden rounded-lg border-2 bg-stone-100 p-0.5 transition group-hover:-translate-y-0.5 ${
                        isWorst
                          ? 'border-red-600 ring-2 ring-red-500/40'
                          : 'border-slate-950'
                      }`}
                    >
                      <div
                        className={`w-full rounded-sm transition-all duration-500 ${getBarColor(t.stats)}`}
                        style={{
                          height:
                            t.stats.totalEvaluated > 0
                              ? `${Math.max(8, pct)}%`
                              : '0%',
                        }}
                      />
                      {t.stats.canceledCount > 0 && (
                        <span
                          className="absolute top-1 right-1 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-red-600 px-1 font-mono text-[10px] font-black text-white shadow"
                          title={`${t.stats.canceledCount} uitgevallen`}
                        >
                          {t.stats.canceledCount}
                        </span>
                      )}
                    </div>
                    <span
                      className={`mt-2 text-xs font-extrabold capitalize ${
                        t.isToday
                          ? 'rounded bg-teal-400 px-1.5 py-0.5 text-slate-950'
                          : 'text-slate-800'
                      }`}
                    >
                      {t.shortLabel}
                    </span>
                    {isWorst && (
                      <span className="mt-1 rounded bg-red-600 px-1.5 py-0.5 font-mono text-[9px] font-black uppercase tracking-tight text-white">
                        Slechtste dag
                      </span>
                    )}
                  </button>
                </div>
              );
            })}
          </div>
        </div>

        {/* Detailed day rows */}
        <div className="board-card overflow-hidden rounded-xl bg-white">
          <div className="border-b-2 border-slate-950 bg-stone-50 px-4 py-3 sm:px-5">
            <h3 className="text-sm font-black uppercase tracking-wider text-slate-950">
              Dagen in {range.label}
            </h3>
          </div>
          <div className="divide-y divide-slate-200">
            {tiles.map((t) => {
              const isWorst = worstDay?.date === t.date;
              return (
                <div
                  key={t.date}
                  className={`flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:px-5 transition-colors ${
                    isWorst
                      ? 'bg-red-50/70 hover:bg-red-50'
                      : 'hover:bg-amber-50/60'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => onSelectDay(t.date)}
                    className="cursor-pointer flex flex-1 flex-wrap items-center gap-x-4 gap-y-1 text-left"
                  >
                    <span className="min-w-[92px] font-black capitalize text-slate-950">
                      {t.shortLabel}
                      {t.isToday && (
                        <span className="ml-1.5 rounded bg-teal-400 px-1.5 py-0.5 font-mono text-[10px] uppercase">
                          Nu
                        </span>
                      )}
                    </span>
                    {isWorst && (
                      <span className="rounded bg-red-600 px-1.5 py-0.5 font-mono text-[10px] font-black uppercase text-white">
                        Slechtste dag
                      </span>
                    )}
                    {t.stats.totalEvaluated > 0 ? (
                      <>
                        <span className="font-mono text-sm font-black tabular-nums text-slate-900">
                          {formatPctNL(t.stats.onTimePct)} op tijd
                        </span>
                        <span className="font-mono text-xs text-slate-600 tabular-nums">
                          Gem. {formatDelay(t.stats.avgDelayS, { zeroAsOnTime: true })}
                        </span>
                        <span className="text-xs text-slate-500">
                          ({t.stats.totalEvaluated} ritten)
                        </span>
                        {t.stats.canceledCount > 0 && (
                          <span className="rounded bg-red-600 px-1.5 py-0.5 font-mono text-[11px] font-bold text-white">
                            {t.stats.canceledCount} uitval
                          </span>
                        )}
                      </>
                    ) : (
                      <span className="text-xs text-slate-400">
                        {t.stats.scheduledCount > 0
                          ? `${t.stats.scheduledCount} geplande ritten`
                          : 'Geen metingen'}
                      </span>
                    )}
                  </button>

                  <div className="flex items-center gap-2 self-end sm:self-center">
                    <button
                      type="button"
                      onClick={() => onSelectDay(t.date)}
                      className="cursor-pointer rounded border border-slate-950 bg-white px-2.5 py-1 text-xs font-bold text-slate-950 hover:bg-amber-200"
                    >
                      Dag bekijken
                    </button>
                    {t.hasData && (
                      <button
                        type="button"
                        onClick={() => onInspectDayStops(t.date)}
                        className="cursor-pointer rounded border border-slate-300 bg-stone-100 px-2.5 py-1 text-xs font-bold text-slate-700 hover:border-slate-950 hover:text-slate-950"
                      >
                        Alle haltes
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </section>
    );
  }

  // Month View: Stacked trips chart + Calendar Grid (Mon–Sun)
  const leadingEmpty = tiles.length > 0 ? getWeekdayIndexMon0(tiles[0].date) : 0;

  return (
    <div className="space-y-5">
      <MonthlyTripsChart
        tiles={tiles}
        periodLabel={range.label}
        onSelectDay={onSelectDay}
      />

      <section
        aria-label="Maandkalender"
        className="board-card rounded-xl bg-white p-4 sm:p-5"
      >
      <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
        <div>
          <h2 className="text-base font-black uppercase tracking-tight text-slate-950">
            Maandkalender · {range.label}
          </h2>
          <p className="text-xs text-slate-500">
            Klik op een dag om het dagoverzicht te openen. Rode stip = uitgevallen rit(ten).
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-[11px] font-bold text-slate-600">
          <span className="inline-flex items-center gap-1">
            <span className="h-2.5 w-2.5 rounded-sm bg-emerald-400 border border-emerald-700" /> ≥90%
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="h-2.5 w-2.5 rounded-sm bg-teal-300 border border-teal-700" /> 75–89%
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="h-2.5 w-2.5 rounded-sm bg-amber-300 border border-amber-600" /> 60–74%
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="h-2.5 w-2.5 rounded-sm bg-red-300 border border-red-700" /> &lt;60%
          </span>
        </div>
      </div>

      <div className="grid grid-cols-7 gap-1.5 sm:gap-2">
        {WEEKDAY_HEADERS.map((wd) => (
          <div
            key={wd}
            className="pb-1 text-center font-mono text-xs font-black uppercase text-slate-500"
          >
            {wd}
          </div>
        ))}

        {Array.from({ length: leadingEmpty }).map((_, idx) => (
          <div key={`empty-${idx}`} className="h-20 sm:h-24 rounded-lg bg-stone-50/50" />
        ))}

        {tiles.map((t) => (
          <button
            key={t.date}
            type="button"
            onClick={() => onSelectDay(t.date)}
            className={`cursor-pointer relative flex h-20 sm:h-24 flex-col justify-between rounded-lg border-2 p-2 text-left transition active:scale-[0.98] ${getTileStyle(t.stats)} ${
              t.isToday ? 'ring-2 ring-slate-950 ring-offset-2' : ''
            }`}
          >
            <div className="flex items-start justify-between">
              <span className="font-mono text-xs sm:text-sm font-black tabular-nums">
                {t.dayNum}
              </span>
              {t.stats.canceledCount > 0 && (
                <span
                  className="flex h-4 min-w-[16px] items-center justify-center rounded-full bg-red-600 px-1 font-mono text-[10px] font-black text-white"
                  title={`${t.stats.canceledCount} uitgevallen`}
                >
                  {t.stats.canceledCount}
                </span>
              )}
            </div>

            <div>
              {t.stats.totalEvaluated > 0 && t.stats.onTimePct !== null ? (
                <>
                  <div className="font-mono text-sm sm:text-base font-black tabular-nums leading-none">
                    {Math.round(t.stats.onTimePct)}%
                  </div>
                  <div className="mt-0.5 hidden sm:block font-mono text-[10px] opacity-75">
                    {t.stats.totalEvaluated} ritten
                  </div>
                </>
              ) : (
                <div className="font-mono text-xs opacity-50">—</div>
              )}
            </div>
          </button>
        ))}
      </div>
      </section>
    </div>
  );
}

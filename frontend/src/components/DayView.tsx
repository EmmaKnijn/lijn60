import { useMemo } from 'react';
import type { DaySummary } from '../types/api';
import type { ClassifiedTrip } from '../lib/punctuality';
import {
  classifyTrip,
  formatDelay,
  formatTimeHM,
  getDirectionLabel,
  KEY_STOP_LABELS,
  KEY_STOP_ORDER,
} from '../lib/punctuality';
import { DelayPill, StatusBadge } from './StatusBadge';

interface DayViewProps {
  date: string;
  day: DaySummary | undefined;
  onInspectTrip: (date: string, tripId: string) => void;
}

function getTimelineBarColor(c: ClassifiedTrip): string {
  switch (c.category) {
    case 'on_time':
      return 'bg-emerald-500 hover:bg-emerald-400';
    case 'slight_delay':
      return 'bg-amber-400 hover:bg-amber-300';
    case 'late':
      return 'bg-red-600 hover:bg-red-500';
    case 'early':
      return 'bg-sky-500 hover:bg-sky-400';
    case 'canceled':
      return 'bg-red-700 hover:bg-red-600';
    case 'scheduled':
      return 'bg-slate-200 hover:bg-slate-300';
    case 'no_data':
      return 'bg-stone-300 hover:bg-stone-400';
  }
}

function getTimelineBarHeight(c: ClassifiedTrip): number {
  if (c.category === 'canceled') return 100;
  if (c.category === 'scheduled' || c.category === 'no_data') return 20;
  if (c.maxDelayS === null) return 24;
  // Scale 0..600s -> 28..100%
  const clamped = Math.max(0, Math.min(600, Math.abs(c.maxDelayS)));
  return Math.round(28 + (clamped / 600) * 72);
}

export function DayView({ date, day, onInspectTrip }: DayViewProps) {
  const classifiedTrips = useMemo(() => {
    if (!day) return [];
    return [...day.trips]
      .sort((a, b) => a.scheduled_start.localeCompare(b.scheduled_start))
      .map(classifyTrip);
  }, [day]);

  if (!day || classifiedTrips.length === 0) {
    return (
      <div className="board-card rounded-xl bg-white p-8 text-center">
        <p className="text-lg font-black text-slate-900">
          Geen ritten gevonden voor deze dag
        </p>
        <p className="mt-1 text-sm text-slate-500">
          Kies een andere datum of schakel over naar Week of Maand om beschikbare dagen te zien.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Visual day timeline bar */}
      <section
        aria-label="Tijdlijn van alle ritten"
        className="board-card rounded-xl bg-white p-4 sm:p-5"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
          <div>
            <h2 className="text-base font-black uppercase tracking-tight text-slate-950">
              Dagverloop per rit
            </h2>
            <p className="text-xs text-slate-500">
              Klik op een staaf voor alle haltes van die rit. Hoogte = piekvertraging (tot 10 min).
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-[11px] font-bold text-slate-600">
            <span className="inline-flex items-center gap-1">
              <span className="h-2.5 w-2.5 rounded-sm bg-emerald-500" /> Op tijd
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-2.5 w-2.5 rounded-sm bg-amber-400" /> +3–5m
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-2.5 w-2.5 rounded-sm bg-red-600" /> &gt;5m / Uitval
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-2.5 w-2.5 rounded-sm bg-sky-500" /> Te vroeg
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-2.5 w-2.5 rounded-sm bg-slate-200 border border-slate-400" /> Gepland
            </span>
          </div>
        </div>

        <div className="overflow-x-auto pb-1">
          <div className="flex h-28 min-w-[420px] items-end gap-1.5 border-b-2 border-slate-950 px-1 pt-2">
            {classifiedTrips.map((c) => {
              const heightPct = getTimelineBarHeight(c);
              const time = formatTimeHM(c.trip.scheduled_start);
              const delayText =
                c.category === 'canceled'
                  ? 'Uitgevallen'
                  : c.category === 'scheduled'
                    ? 'Gepland'
                    : c.category === 'no_data'
                      ? 'Geen data'
                      : formatDelay(c.maxDelayS);
              return (
                <button
                  key={c.trip.trip_id}
                  type="button"
                  onClick={() => onInspectTrip(date, c.trip.trip_id)}
                  title={`${time} → ${getDirectionLabel(c.trip)} (${delayText})`}
                  className="group cursor-pointer flex flex-1 min-w-[14px] max-w-[36px] flex-col items-center justify-end h-full focus:outline-none"
                >
                  <div
                    className={`w-full rounded-t border border-slate-950/60 transition-transform group-hover:-translate-y-0.5 ${getTimelineBarColor(c)}`}
                    style={{ height: `${heightPct}%` }}
                  />
                </button>
              );
            })}
          </div>
          <div className="mt-1.5 flex min-w-[420px] justify-between font-mono text-[11px] font-bold text-slate-500">
            <span>{formatTimeHM(classifiedTrips[0].trip.scheduled_start)}</span>
            <span>
              {classifiedTrips.length} ritten vandaag
            </span>
            <span>
              {formatTimeHM(classifiedTrips[classifiedTrips.length - 1].trip.scheduled_start)}
            </span>
          </div>
        </div>
      </section>

      {/* Interactive trip table */}
      <section
        aria-label="Rittenoverzicht"
        className="board-card overflow-hidden rounded-xl bg-white"
      >
        <div className="flex items-center justify-between border-b-2 border-slate-950 bg-stone-50 px-4 py-3 sm:px-5">
          <h2 className="text-base font-black uppercase tracking-tight text-slate-950">
            Alle ritten &amp; kernhaltes
          </h2>
          <button
            type="button"
            onClick={() => onInspectTrip(date, classifiedTrips[0].trip.trip_id)}
            className="cursor-pointer text-xs font-extrabold text-teal-700 underline decoration-2 underline-offset-2 hover:text-slate-950"
          >
            Open alle haltes →
          </button>
        </div>

        {/* Desktop Table */}
        <div className="hidden md:block overflow-x-auto">
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr className="border-b-2 border-slate-950 bg-slate-950 text-[11px] font-mono uppercase tracking-wider text-slate-200">
                <th className="px-4 py-2.5">Vertrek</th>
                <th className="px-4 py-2.5">Richting</th>
                <th className="px-4 py-2.5">Status</th>
                {KEY_STOP_ORDER.map((key) => (
                  <th key={key} className="px-3 py-2.5 text-right">
                    {KEY_STOP_LABELS[key]}
                  </th>
                ))}
                <th className="px-4 py-2.5 text-right">Haltes</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {classifiedTrips.map((c) => {
                const { trip } = c;
                return (
                  <tr
                    key={trip.trip_id}
                    onClick={() => onInspectTrip(date, trip.trip_id)}
                    className={`cursor-pointer transition-colors hover:bg-amber-50/80 ${
                      c.category === 'canceled'
                        ? 'bg-red-50/60'
                        : c.category === 'scheduled'
                          ? 'bg-slate-50/60 text-slate-500'
                          : ''
                    }`}
                  >
                    <td className="px-4 py-3 font-mono font-black tabular-nums text-slate-950">
                      {formatTimeHM(trip.scheduled_start)}
                      <span className="ml-1 text-xs font-normal text-slate-400">
                        –{formatTimeHM(trip.scheduled_end)}
                      </span>
                    </td>
                    <td className="px-4 py-3 font-bold text-slate-900">
                      {getDirectionLabel(trip)}
                    </td>
                    <td className="px-4 py-3">
                      <StatusBadge
                        category={c.category}
                        inProgress={trip.status === 'in_progress'}
                      />
                    </td>
                    {KEY_STOP_ORDER.map((key) => {
                      const stop = trip.key_stops[key];
                      const isWorst =
                        c.worstStopKey === key &&
                        (c.category === 'late' ||
                          c.category === 'slight_delay' ||
                          c.category === 'early');
                      return (
                        <td key={key} className="px-3 py-3 text-right">
                          <DelayPill
                            delayS={stop?.delay_s ?? null}
                            skipped={stop?.skipped}
                            highlight={isWorst}
                          />
                        </td>
                      );
                    })}
                    <td className="px-4 py-3 text-right">
                      <span className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2 py-1 text-xs font-bold text-slate-700 hover:border-slate-950">
                        Details
                        <span aria-hidden="true">→</span>
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {/* Mobile Stacked Cards */}
        <div className="divide-y-2 divide-slate-200 md:hidden">
          {classifiedTrips.map((c) => {
            const { trip } = c;
            return (
              <button
                key={trip.trip_id}
                type="button"
                onClick={() => onInspectTrip(date, trip.trip_id)}
                className={`w-full cursor-pointer p-4 text-left transition hover:bg-amber-50 ${
                  c.category === 'canceled' ? 'bg-red-50/70' : ''
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-baseline gap-2">
                    <span className="font-mono text-lg font-black tabular-nums text-slate-950">
                      {formatTimeHM(trip.scheduled_start)}
                    </span>
                    <span className="text-sm font-bold text-slate-800">
                      → {getDirectionLabel(trip)}
                    </span>
                  </div>
                  <StatusBadge
                    category={c.category}
                    inProgress={trip.status === 'in_progress'}
                    compact
                  />
                </div>
                <div className="mt-2.5 grid grid-cols-4 gap-1.5">
                  {KEY_STOP_ORDER.map((key) => {
                    const stop = trip.key_stops[key];
                    return (
                      <div
                        key={key}
                        className="rounded border border-slate-200 bg-stone-50 px-1.5 py-1 text-center"
                      >
                        <div className="truncate text-[10px] font-bold uppercase text-slate-500">
                          {KEY_STOP_LABELS[key]}
                        </div>
                        <div className="mt-0.5">
                          <DelayPill
                            delayS={stop?.delay_s ?? null}
                            skipped={stop?.skipped}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </button>
            );
          })}
        </div>
      </section>
    </div>
  );
}

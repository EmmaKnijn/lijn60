import { formatShortDateNL } from '../lib/dates';
import type { WorstTripInfo } from '../lib/punctuality';
import {
  formatDelay,
  formatTimeHM,
  getDirectionLabel,
  KEY_STOP_LABELS,
} from '../lib/punctuality';

interface WorstTripCardProps {
  worstTrip: WorstTripInfo | null;
  periodLabel: string;
  onInspectTrip: (date: string, tripId: string) => void;
}

export function WorstTripCard({
  worstTrip,
  periodLabel,
  onInspectTrip,
}: WorstTripCardProps) {
  if (!worstTrip) {
    return null;
  }

  const isCanceled = worstTrip.category === 'canceled';
  const isLate = worstTrip.category === 'late';
  const isSlight = worstTrip.category === 'slight_delay';
  const isEarly = worstTrip.category === 'early';
  const isClean = worstTrip.category === 'on_time';

  const stripeClass = isCanceled || isLate ? 'hazard-stripe-red' : 'hazard-stripe';
  const accentText = isCanceled
    ? 'text-red-400'
    : isLate
      ? 'text-red-400'
      : isSlight
        ? 'text-amber-300'
        : isEarly
          ? 'text-sky-300'
          : 'text-emerald-300';

  const headline = isCanceled
    ? 'UITGEVALLEN'
    : formatDelay(worstTrip.maxDelayS, { zeroAsOnTime: true });

  const kicker = isClean
    ? '“Slechtste” rit — viel reuze mee!'
    : isCanceled
      ? 'Slechtste rit · Alarmfase rood'
      : isLate
        ? 'Slechtste rit · Schaamhoek'
        : isEarly
          ? 'Slechtste rit · Te vroeg vertrokken'
          : 'Slechtste rit · Net te laat';

  const stopLabel = worstTrip.worstStop
    ? worstTrip.worstStop.stop_name
    : worstTrip.worstStopKey
      ? KEY_STOP_LABELS[worstTrip.worstStopKey]
      : null;

  return (
    <section
      aria-label="Slechtste rit"
      className="board-card overflow-hidden rounded-xl bg-slate-950 text-white"
    >
      {/* Top hazard bar */}
      <div className={`h-3 w-full ${stripeClass}`} aria-hidden="true" />

      <div className="p-5 sm:p-6">
        <div className="flex flex-col gap-5 lg:flex-row lg:items-center lg:justify-between">
          {/* Left: Kicker + Huge Callout */}
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded bg-red-600 px-2.5 py-0.5 font-mono text-xs font-black uppercase tracking-wider text-white">
                <svg className="h-3.5 w-3.5" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
                  <path
                    fillRule="evenodd"
                    d="M8.257 3.099c.765-1.36 2.722-1.36 3.486 0l5.58 9.92c.75 1.334-.213 2.98-1.742 2.98H4.42c-1.53 0-2.493-1.646-1.743-2.98l5.58-9.92zM11 13a1 1 0 11-2 0 1 1 0 012 0zm-1-8a1 1 0 00-1 1v3a1 1 0 002 0V6a1 1 0 00-1-1z"
                    clipRule="evenodd"
                  />
                </svg>
                {kicker}
              </span>
              <span className="font-mono text-xs text-slate-400">
                {periodLabel}
              </span>
              {worstTrip.totalCanceledInPeriod > 1 && (
                <span className="rounded border border-red-400/50 bg-red-500/20 px-2 py-0.5 font-mono text-xs font-bold text-red-200">
                  {worstTrip.totalCanceledInPeriod} ritten uitgevallen in deze periode
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
              <div
                className={`font-mono text-4xl sm:text-5xl font-black tracking-tight tabular-nums ${accentText}`}
              >
                {headline}
              </div>
              <div className="text-lg sm:text-xl font-extrabold text-white">
                Richting {getDirectionLabel(worstTrip.trip)}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-slate-300">
              <span className="font-mono font-semibold text-white">
                {formatShortDateNL(worstTrip.date)} · vertrek{' '}
                {formatTimeHM(worstTrip.trip.scheduled_start)}
              </span>
              {stopLabel && !isCanceled && (
                <span>
                  Ergste punt:{' '}
                  <strong className="text-amber-300">{stopLabel}</strong>
                </span>
              )}
              {isEarly && (
                <span className="text-sky-300">
                  Te vroeg weggereden — rennen naar de halte dus.
                </span>
              )}
              {isCanceled && (
                <span className="text-red-300">
                  Deze bus kwam helemaal niet opdagen.
                </span>
              )}
            </div>
          </div>

          {/* Right: Inspect button */}
          <div className="flex shrink-0 items-center">
            <button
              type="button"
              onClick={() => onInspectTrip(worstTrip.date, worstTrip.trip.trip_id)}
              className="cursor-pointer inline-flex items-center gap-2 rounded-lg border-2 border-white bg-amber-400 px-4 py-3 text-sm font-black uppercase tracking-wide text-slate-950 shadow-[3px_3px_0px_#ffffff] transition hover:bg-amber-300 active:translate-y-0.5"
            >
              Bekijk alle haltes
              <svg className="h-4 w-4" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
                <path
                  fillRule="evenodd"
                  d="M10.293 3.293a1 1 0 011.414 0l6 6a1 1 0 010 1.414l-6 6a1 1 0 01-1.414-1.414L14.586 11H3a1 1 0 110-2h11.586l-4.293-4.293a1 1 0 010-1.414z"
                  clipRule="evenodd"
                />
              </svg>
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}

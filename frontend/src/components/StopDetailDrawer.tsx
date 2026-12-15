import { useEffect, useState } from 'react';
import type { DayDetailResponse, TripDetail } from '../types/api';
import { fetchDayDetail } from '../lib/api';
import { formatLongDateNL } from '../lib/dates';
import {
  classifyDelaySeconds,
  formatTimeHM,
  getDirectionLabel,
  getWorstStopDelay,
} from '../lib/punctuality';
import { DelayPill, StatusBadge } from './StatusBadge';

interface StopDetailDrawerProps {
  date: string | null;
  initialTripId: string | null;
  preloadedDetail?: DayDetailResponse | null;
  onClose: () => void;
}

function getTripDetailCategory(trip: TripDetail) {
  if (trip.status === 'scheduled') return 'scheduled' as const;
  if (trip.status === 'no_data') return 'no_data' as const;
  if (trip.status === 'canceled') return 'canceled' as const;

  const worst = getWorstStopDelay(trip.stops);
  if (!worst || worst.delay_s === null) return 'no_data' as const;
  return classifyDelaySeconds(worst.delay_s);
}

export function StopDetailDrawer({
  date,
  initialTripId,
  preloadedDetail,
  onClose,
}: StopDetailDrawerProps) {
  const [data, setData] = useState<DayDetailResponse | null>(null);
  const [selectedTripId, setSelectedTripId] = useState<string | null>(initialTripId);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const hasMatchingPreload = Boolean(date && preloadedDetail && preloadedDetail.date === date);

  useEffect(() => {
    setSelectedTripId(initialTripId);
  }, [initialTripId, date]);

  useEffect(() => {
    if (!date) return;

    if (preloadedDetail && preloadedDetail.date === date) {
      setData(preloadedDetail);
      setLoading(false);
      setError(null);
      setSelectedTripId((prev) => {
        if (prev && preloadedDetail.trips.some((t) => t.trip_id === prev)) return prev;
        return preloadedDetail.trips[0]?.trip_id ?? null;
      });
      return;
    }

    const controller = new AbortController();
    setLoading(true);
    setError(null);
    setData(null);

    fetchDayDetail(date, controller.signal)
      .then((res) => {
        setData(res);
        setSelectedTripId((prev) => {
          if (prev && res.trips.some((t) => t.trip_id === prev)) return prev;
          return res.trips[0]?.trip_id ?? null;
        });
      })
      .catch((err: unknown) => {
        if ((err as Error).name === 'AbortError') return;
        setError(err instanceof Error ? err.message : 'Onbekende fout bij laden');
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });

    return () => controller.abort();
  }, [date, preloadedDetail]);

  useEffect(() => {
    if (!date) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [date, onClose]);

  if (!date) return null;

  const effectiveData = hasMatchingPreload ? preloadedDetail! : data;
  const effectiveLoading = hasMatchingPreload ? false : loading;
  const effectiveError = hasMatchingPreload ? null : error;

  const sortedTrips = effectiveData
    ? [...effectiveData.trips].sort((a, b) => a.scheduled_start.localeCompare(b.scheduled_start))
    : [];
  const activeTrip =
    sortedTrips.find((t) => t.trip_id === selectedTripId) ?? sortedTrips[0] ?? null;

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-slate-950/60 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-label="Haltedetails"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex h-full w-full max-w-xl flex-col border-l-4 border-slate-950 bg-stone-50 shadow-2xl">
        {/* Drawer Header */}
        <div className="flex items-start justify-between gap-4 border-b-2 border-slate-950 bg-slate-950 px-5 py-4 text-white">
          <div>
            <span className="font-mono text-[11px] font-bold uppercase tracking-widest text-teal-400">
              Alle haltes · Lijn 60
            </span>
            <h2 className="mt-0.5 text-lg font-black">{formatLongDateNL(date)}</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Sluiten"
            className="cursor-pointer rounded-lg border-2 border-white/30 bg-slate-800 px-3 py-1.5 text-xs font-black uppercase tracking-wider text-white hover:bg-red-600 hover:border-white"
          >
            Sluiten ✕
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {effectiveLoading && (
            <div className="space-y-3 py-8 text-center">
              <div className="mx-auto h-8 w-8 animate-spin rounded-full border-4 border-slate-300 border-t-slate-950" />
              <p className="font-mono text-xs font-bold text-slate-600">
                Haltegegevens ophalen...
              </p>
            </div>
          )}

          {effectiveError && (
            <div className="rounded-xl border-2 border-red-700 bg-red-50 p-4 text-sm font-bold text-red-900">
              {effectiveError}
            </div>
          )}

          {!effectiveLoading && !effectiveError && sortedTrips.length === 0 && (
            <div className="rounded-xl border-2 border-slate-300 bg-white p-6 text-center text-sm text-slate-600">
              Geen gedetailleerde ritten beschikbaar voor deze dag.
            </div>
          )}

          {!effectiveLoading && !effectiveError && sortedTrips.length > 0 && (
            <>
              {/* Trip Selector */}
              <div>
                <label
                  htmlFor="drawer-trip-select"
                  className="block font-mono text-xs font-bold uppercase tracking-wider text-slate-500 mb-1.5"
                >
                  Kies rit ({sortedTrips.length} op deze dag)
                </label>
                <select
                  id="drawer-trip-select"
                  value={activeTrip?.trip_id ?? ''}
                  onChange={(e) => setSelectedTripId(e.target.value)}
                  className="w-full cursor-pointer rounded-lg border-2 border-slate-950 bg-white px-3 py-2.5 text-sm font-bold text-slate-950 focus:outline-none focus:ring-2 focus:ring-teal-500"
                >
                  {sortedTrips.map((t) => (
                    <option key={t.trip_id} value={t.trip_id}>
                      {formatTimeHM(t.scheduled_start)}–{formatTimeHM(t.scheduled_end)} ·{' '}
                      {getDirectionLabel(t)} ({t.status})
                    </option>
                  ))}
                </select>
              </div>

              {activeTrip && (
                <div className="board-card-sm rounded-xl bg-white p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3">
                    <div>
                      <div className="font-mono text-lg font-black text-slate-950 tabular-nums">
                        {formatTimeHM(activeTrip.scheduled_start)} →{' '}
                        {formatTimeHM(activeTrip.scheduled_end)}
                      </div>
                      <div className="text-sm font-bold text-slate-700">
                        Richting {getDirectionLabel(activeTrip)}
                      </div>
                    </div>
                    <StatusBadge
                      category={getTripDetailCategory(activeTrip)}
                      inProgress={activeTrip.status === 'in_progress'}
                    />
                  </div>

                  {/* Stop-by-stop vertical transit line */}
                  <ol className="mt-4 space-y-0">
                    {(() => {
                      const worstStop = getWorstStopDelay(activeTrip.stops);
                      const worstIsOutOfWindow =
                        worstStop?.delay_s !== null &&
                        worstStop?.delay_s !== undefined &&
                        classifyDelaySeconds(worstStop.delay_s) !== 'on_time';
                      return [...activeTrip.stops]
                        .sort((a, b) => a.stop_sequence - b.stop_sequence)
                        .map((stop, idx, arr) => {
                          const isFirst = idx === 0;
                          const isLast = idx === arr.length - 1;
                          const isWorstStop =
                            worstIsOutOfWindow &&
                            worstStop?.stop_sequence === stop.stop_sequence;
                          return (
                            <li
                              key={`${stop.stop_id}-${stop.stop_sequence}`}
                              className="relative flex items-center justify-between gap-3 py-2.5 pl-7"
                            >
                              {/* Vertical route line */}
                              {!isLast && (
                                <span
                                  className="absolute left-[9px] top-6 bottom-[-10px] w-0.5 bg-slate-950"
                                  aria-hidden="true"
                                />
                              )}
                              {/* Route dot */}
                              <span
                                className={`absolute left-1 top-3.5 h-3.5 w-3.5 rounded-full border-2 border-slate-950 ${
                                  stop.skipped
                                    ? 'bg-red-600'
                                    : isFirst || isLast
                                      ? 'bg-teal-400'
                                      : 'bg-white'
                                }`}
                                aria-hidden="true"
                              />

                              <div className="min-w-0">
                                <div
                                  className={`truncate text-sm ${
                                    isFirst || isLast
                                      ? 'font-black text-slate-950'
                                      : 'font-semibold text-slate-800'
                                  } ${stop.skipped ? 'line-through text-slate-400' : ''}`}
                                >
                                  {stop.stop_name}
                                </div>
                                <div className="font-mono text-[11px] text-slate-500 tabular-nums">
                                  Halte #{stop.stop_sequence} · gepland{' '}
                                  {formatTimeHM(stop.scheduled_time)}
                                </div>
                              </div>

                              <div className="shrink-0">
                                <DelayPill
                                  delayS={stop.delay_s}
                                  skipped={stop.skipped}
                                  highlight={isWorstStop}
                                />
                              </div>
                            </li>
                          );
                        });
                    })()}
                  </ol>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

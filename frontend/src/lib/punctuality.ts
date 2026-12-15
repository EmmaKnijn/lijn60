import type {
  DaySummary,
  KeyStopsSummary,
  StopDelay,
  TripStatus,
  TripSummary,
} from '../types/api';

export type KeyStopKey = keyof KeyStopsSummary;

export const KEY_STOP_ORDER: KeyStopKey[] = [
  'start',
  'haverterstraat',
  'marisheem',
  'end',
];

export const KEY_STOP_LABELS: Record<KeyStopKey, string> = {
  start: 'Start',
  haverterstraat: 'Haverterstraat',
  marisheem: 'Marisheem',
  end: 'Eind',
};

export type EvaluatedCategory =
  | 'canceled'
  | 'early'
  | 'on_time'
  | 'slight_delay'
  | 'late';

export type PunctualityCategory =
  | EvaluatedCategory
  | 'scheduled'
  | 'no_data';

export interface MaxKeyStopDelay {
  maxDelayS: number | null;
  worstStopKey: KeyStopKey | null;
  worstStop: StopDelay | null;
}

export interface ClassifiedTrip {
  trip: TripSummary;
  category: PunctualityCategory;
  evaluated: boolean;
  maxDelayS: number | null;
  worstStopKey: KeyStopKey | null;
  worstStop: StopDelay | null;
}

export interface WorstTripInfo {
  date: string;
  trip: TripSummary;
  category: EvaluatedCategory;
  maxDelayS: number | null;
  worstStopKey: KeyStopKey | null;
  worstStop: StopDelay | null;
  totalCanceledInPeriod: number;
}

export interface Verdict {
  label: string;
  subtitle: string;
  tone: 'great' | 'ok' | 'warn' | 'bad' | 'neutral';
}

export interface PeriodStats {
  onTimePct: number | null;
  avgDelayS: number | null;
  canceledCount: number;
  lateCount: number;
  slightDelayCount: number;
  earlyCount: number;
  onTimeCount: number;
  scheduledCount: number;
  noDataCount: number;
  totalEvaluated: number;
  totalTrips: number;
  worstTrip: WorstTripInfo | null;
  verdict: Verdict;
}

export function isEvaluatedStatus(status: TripStatus): boolean {
  return status !== 'scheduled' && status !== 'no_data';
}

/**
 * Computes how many seconds a delay falls outside the Dutch OV on-time window [-60s, +180s].
 * - delay > 180s  => delay - 180 (late violation)
 * - delay < -60s  => -60 - delay (early violation)
 * - otherwise     => 0 (within on-time window)
 */
export function getDelayViolationSeconds(delayS: number): number {
  if (delayS > 180) return delayS - 180;
  if (delayS < -60) return -60 - delayS;
  return 0;
}

/**
 * Returns true if candidateDelayS is strictly worse than currentDelayS.
 * 1. Larger out-of-window violation (outside [-60s, +180s]) always wins,
 *    so early departures (< -60s) beat small on-time positive delays (e.g. +10s).
 * 2. Tie-breaker: larger absolute deviation from 0.
 * 3. Tie-breaker: positive delay over negative delay of equal magnitude.
 */
export function isDelayWorse(candidateDelayS: number, currentDelayS: number): boolean {
  const candViol = getDelayViolationSeconds(candidateDelayS);
  const currViol = getDelayViolationSeconds(currentDelayS);
  if (candViol !== currViol) return candViol > currViol;

  const candAbs = Math.abs(candidateDelayS);
  const currAbs = Math.abs(currentDelayS);
  if (candAbs !== currAbs) return candAbs > currAbs;

  return candidateDelayS > currentDelayS;
}

/**
 * Finds the stop with the worst deviation from schedule across an arbitrary stop list.
 */
export function getWorstStopDelay(stops: StopDelay[]): StopDelay | null {
  let worst: StopDelay | null = null;
  for (const stop of stops) {
    if (stop.delay_s === null || stop.delay_s === undefined) {
      continue;
    }
    if (worst === null || worst.delay_s === null || isDelayWorse(stop.delay_s, worst.delay_s)) {
      worst = stop;
    }
  }
  return worst;
}

/**
 * Computes the worst deviation delay_s across the 4 key stops
 * (accounting for both late > +180s and early < -60s violations).
 */
export function getMaxKeyStopDelay(keyStops: KeyStopsSummary): MaxKeyStopDelay {
  let maxDelayS: number | null = null;
  let worstStopKey: KeyStopKey | null = null;
  let worstStop: StopDelay | null = null;

  for (const key of KEY_STOP_ORDER) {
    const stop = keyStops[key];
    if (!stop || stop.delay_s === null || stop.delay_s === undefined) {
      continue;
    }
    if (maxDelayS === null || isDelayWorse(stop.delay_s, maxDelayS)) {
      maxDelayS = stop.delay_s;
      worstStopKey = key;
      worstStop = stop;
    }
  }

  return { maxDelayS, worstStopKey, worstStop };
}

/**
 * Dutch OV punctuality classification for a numeric delay in seconds:
 * - delay < -60s       => "early" (Te vroeg, not on-time)
 * - -60s <= delay <= 180s => "on_time" (Op tijd)
 * - 180s < delay <= 300s  => "slight_delay" (Licht vertraagd, +3–5 min)
 * - delay > 300s       => "late" (Te laat, >5 min)
 */
export function classifyDelaySeconds(
  delayS: number,
): Exclude<EvaluatedCategory, 'canceled'> {
  if (delayS < -60) return 'early';
  if (delayS <= 180) return 'on_time';
  if (delayS <= 300) return 'slight_delay';
  return 'late';
}

export function classifyTrip(trip: TripSummary): ClassifiedTrip {
  if (trip.status === 'scheduled') {
    return {
      trip,
      category: 'scheduled',
      evaluated: false,
      maxDelayS: null,
      worstStopKey: null,
      worstStop: null,
    };
  }

  if (trip.status === 'no_data') {
    return {
      trip,
      category: 'no_data',
      evaluated: false,
      maxDelayS: null,
      worstStopKey: null,
      worstStop: null,
    };
  }

  if (trip.status === 'canceled') {
    return {
      trip,
      category: 'canceled',
      evaluated: true,
      maxDelayS: null,
      worstStopKey: null,
      worstStop: null,
    };
  }

  // observed or in_progress: consider ALL stops via earliest_stop & latest_stop
  // (falling back to key_stops if the backend hasn't populated extremes)
  const keyResult = getMaxKeyStopDelay(trip.key_stops);
  let worstDelayS = keyResult.maxDelayS;
  let worstStopKey: KeyStopKey | null = keyResult.worstStopKey;
  let worstStop: StopDelay | null = keyResult.worstStop;

  const extraStops = [trip.earliest_stop, trip.latest_stop].filter(
    (s): s is StopDelay => Boolean(s && s.delay_s !== null && s.delay_s !== undefined),
  );
  for (const stop of extraStops) {
    if (
      stop.delay_s !== null &&
      (worstDelayS === null || isDelayWorse(stop.delay_s, worstDelayS))
    ) {
      worstDelayS = stop.delay_s;
      worstStop = stop;
      // Match to a key stop if it happens to be one of the 4 key stops
      const matchedKey =
        KEY_STOP_ORDER.find(
          (k) => trip.key_stops[k]?.stop_sequence === stop.stop_sequence,
        ) ?? null;
      worstStopKey = matchedKey;
    }
  }

  if (worstDelayS === null) {
    return {
      trip,
      category: 'no_data',
      evaluated: false,
      maxDelayS: null,
      worstStopKey: null,
      worstStop: null,
    };
  }

  return {
    trip,
    category: classifyDelaySeconds(worstDelayS),
    evaluated: true,
    maxDelayS: worstDelayS,
    worstStopKey,
    worstStop,
  };
}

export function getVerdict(onTimePct: number | null, totalEvaluated: number): Verdict {
  if (totalEvaluated === 0 || onTimePct === null) {
    return {
      label: 'Nog geen metingen',
      subtitle: 'De bus moet eerst nog rijden (of de data druppelt nog binnen).',
      tone: 'neutral',
    };
  }
  if (onTimePct >= 90) {
    return {
      label: 'Wonder boven wonder',
      subtitle: 'Lijn 60 rijdt bijna volgens het boekje. Koester dit moment.',
      tone: 'great',
    };
  }
  if (onTimePct >= 75) {
    return {
      label: 'Kan ermee door',
      subtitle: 'Meestal op tijd, al blijft sprinten naar de halte soms nodig.',
      tone: 'ok',
    };
  }
  if (onTimePct >= 60) {
    return {
      label: 'Neem een jas mee',
      subtitle: 'Kans op een koud kwartiertje bij de halte is serieus aanwezig.',
      tone: 'warn',
    };
  }
  return {
    label: 'Loop maar vast',
    subtitle: 'De dienstregeling is vandaag vooral een vrijblijvende suggestie.',
    tone: 'bad',
  };
}

/**
 * Aggregates punctuality statistics and selects the worst trip across a list of days.
 */
export function aggregateDays(days: DaySummary[]): PeriodStats {
  let canceledCount = 0;
  let lateCount = 0;
  let slightDelayCount = 0;
  let earlyCount = 0;
  let onTimeCount = 0;
  let scheduledCount = 0;
  let noDataCount = 0;
  let totalTrips = 0;

  let delaySum = 0;
  let delayCount = 0;

  let latestCanceled: { date: string; classified: ClassifiedTrip } | null = null;
  let highestDelay: { date: string; classified: ClassifiedTrip } | null = null;

  for (const day of days) {
    for (const trip of day.trips) {
      totalTrips += 1;
      const classified = classifyTrip(trip);

      switch (classified.category) {
        case 'scheduled':
          scheduledCount += 1;
          break;
        case 'no_data':
          noDataCount += 1;
          break;
        case 'canceled':
          canceledCount += 1;
          if (
            !latestCanceled ||
            trip.scheduled_start >= latestCanceled.classified.trip.scheduled_start
          ) {
            latestCanceled = { date: day.date, classified };
          }
          break;
        case 'early':
          earlyCount += 1;
          break;
        case 'on_time':
          onTimeCount += 1;
          break;
        case 'slight_delay':
          slightDelayCount += 1;
          break;
        case 'late':
          lateCount += 1;
          break;
      }

      if (
        classified.evaluated &&
        classified.category !== 'canceled' &&
        classified.maxDelayS !== null
      ) {
        delaySum += classified.maxDelayS;
        delayCount += 1;

        if (
          !highestDelay ||
          highestDelay.classified.maxDelayS === null ||
          isDelayWorse(classified.maxDelayS, highestDelay.classified.maxDelayS) ||
          (classified.maxDelayS === highestDelay.classified.maxDelayS &&
            trip.scheduled_start > highestDelay.classified.trip.scheduled_start)
        ) {
          highestDelay = { date: day.date, classified };
        }
      }
    }
  }

  const totalEvaluated =
    canceledCount + lateCount + slightDelayCount + earlyCount + onTimeCount;
  const onTimePct =
    totalEvaluated > 0 ? (onTimeCount / totalEvaluated) * 100 : null;
  const avgDelayS = delayCount > 0 ? Math.round(delaySum / delayCount) : null;

  let worstTrip: WorstTripInfo | null = null;
  if (latestCanceled) {
    worstTrip = {
      date: latestCanceled.date,
      trip: latestCanceled.classified.trip,
      category: 'canceled',
      maxDelayS: null,
      worstStopKey: null,
      worstStop: null,
      totalCanceledInPeriod: canceledCount,
    };
  } else if (highestDelay) {
    worstTrip = {
      date: highestDelay.date,
      trip: highestDelay.classified.trip,
      category: highestDelay.classified.category as EvaluatedCategory,
      maxDelayS: highestDelay.classified.maxDelayS,
      worstStopKey: highestDelay.classified.worstStopKey,
      worstStop: highestDelay.classified.worstStop,
      totalCanceledInPeriod: 0,
    };
  }

  return {
    onTimePct,
    avgDelayS,
    canceledCount,
    lateCount,
    slightDelayCount,
    earlyCount,
    onTimeCount,
    scheduledCount,
    noDataCount,
    totalEvaluated,
    totalTrips,
    worstTrip,
    verdict: getVerdict(onTimePct, totalEvaluated),
  };
}

/**
 * Formats a delay in seconds into a crisp Dutch readout like "+2m 15s", "-1m 05s", "+45s", or "Op tijd".
 */
export function formatDelay(delayS: number | null, options?: { zeroAsOnTime?: boolean }): string {
  if (delayS === null || delayS === undefined) return '—';
  const rounded = Math.round(delayS);
  if (rounded === 0) {
    return options?.zeroAsOnTime ? 'Op tijd' : '0s';
  }
  const sign = rounded > 0 ? '+' : '-';
  const abs = Math.abs(rounded);
  const mins = Math.floor(abs / 60);
  const secs = abs % 60;
  if (mins === 0) {
    return `${sign}${secs}s`;
  }
  if (secs === 0) {
    return `${sign}${mins}m`;
  }
  return `${sign}${mins}m ${String(secs).padStart(2, '0')}s`;
}

/**
 * Formats an ISO-8601 timestamp into HH:MM in Europe/Amsterdam time.
 */
export function formatTimeHM(isoString: string): string {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) {
    const match = isoString.match(/T(\d{2}:\d{2})/);
    return match ? match[1] : isoString;
  }
  return new Intl.DateTimeFormat('nl-NL', {
    timeZone: 'Europe/Amsterdam',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(date);
}

export function formatPctNL(pct: number | null): string {
  if (pct === null) return '—';
  return `${pct.toFixed(1).replace('.', ',')}%`;
}

export function getCategoryLabel(category: PunctualityCategory): string {
  switch (category) {
    case 'on_time':
      return 'Op tijd';
    case 'slight_delay':
      return 'Licht vertraagd';
    case 'late':
      return 'Te laat';
    case 'early':
      return 'Te vroeg';
    case 'canceled':
      return 'Uitgevallen';
    case 'scheduled':
      return 'Gepland';
    case 'no_data':
      return 'Geen data';
  }
}

export function getDirectionLabel(trip: Pick<TripSummary, 'headsign' | 'direction_id'>): string {
  if (trip.headsign && trip.headsign.trim().length > 0) {
    return trip.headsign.trim();
  }
  if (trip.direction_id === 0) return 'Maria Hoop';
  if (trip.direction_id === 1) return 'Echt Station';
  return 'Lijn 60';
}

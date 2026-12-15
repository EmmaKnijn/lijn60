import { describe, expect, it } from 'vitest';
import type { DaySummary, KeyStopsSummary, StopDelay, TripStatus, TripSummary } from '../types/api';
import {
  aggregateDays,
  classifyDelaySeconds,
  classifyTrip,
  formatDelay,
  getMaxKeyStopDelay,
  getVerdict,
  getWorstStopDelay,
} from './punctuality';

function makeStop(
  name: string,
  seq: number,
  delay_s: number | null,
  skipped = false,
): StopDelay {
  return {
    stop_id: `stop-${seq}`,
    stop_name: name,
    stop_sequence: seq,
    scheduled_time: '2026-12-15T08:00:00+01:00',
    delay_s,
    skipped,
  };
}

function makeKeyStops(
  delays: Partial<Record<keyof KeyStopsSummary, number | null>>,
): KeyStopsSummary {
  return {
    start: 'start' in delays ? makeStop('Echt Station', 1, delays.start ?? null) : null,
    haverterstraat:
      'haverterstraat' in delays
        ? makeStop('Haverterstraat', 5, delays.haverterstraat ?? null)
        : null,
    marisheem:
      'marisheem' in delays ? makeStop('Marisheem', 9, delays.marisheem ?? null) : null,
    end: 'end' in delays ? makeStop('Maria Hoop', 12, delays.end ?? null) : null,
  };
}

function makeTrip(
  id: string,
  status: TripStatus,
  delays: Partial<Record<keyof KeyStopsSummary, number | null>> = {},
  scheduledStart = '2026-12-15T08:00:00+01:00',
): TripSummary {
  return {
    trip_id: id,
    direction_id: 0,
    headsign: 'Maria Hoop',
    scheduled_start: scheduledStart,
    scheduled_end: '2026-12-15T08:18:00+01:00',
    status,
    key_stops: makeKeyStops(delays),
  };
}

describe('classifyDelaySeconds (Dutch OV boundaries)', () => {
  it('classifies < -60s as early', () => {
    expect(classifyDelaySeconds(-61)).toBe('early');
    expect(classifyDelaySeconds(-180)).toBe('early');
  });

  it('classifies -60s..180s inclusive as on_time', () => {
    expect(classifyDelaySeconds(-60)).toBe('on_time');
    expect(classifyDelaySeconds(0)).toBe('on_time');
    expect(classifyDelaySeconds(180)).toBe('on_time');
  });

  it('classifies 181s..300s inclusive as slight_delay', () => {
    expect(classifyDelaySeconds(181)).toBe('slight_delay');
    expect(classifyDelaySeconds(240)).toBe('slight_delay');
    expect(classifyDelaySeconds(300)).toBe('slight_delay');
  });

  it('classifies > 300s as late', () => {
    expect(classifyDelaySeconds(301)).toBe('late');
    expect(classifyDelaySeconds(900)).toBe('late');
  });
});

describe('getMaxKeyStopDelay', () => {
  it('picks the highest non-null delay across all 4 key stops', () => {
    const res = getMaxKeyStopDelay(
      makeKeyStops({ start: 15, haverterstraat: 245, marisheem: 190, end: null }),
    );
    expect(res.maxDelayS).toBe(245);
    expect(res.worstStopKey).toBe('haverterstraat');
    expect(res.worstStop?.stop_name).toBe('Haverterstraat');
  });

  it('picks the most early stop when all stops are early', () => {
    const res = getMaxKeyStopDelay(
      makeKeyStops({ start: -120, haverterstraat: -90, marisheem: -75, end: -100 }),
    );
    expect(res.maxDelayS).toBe(-120);
    expect(res.worstStopKey).toBe('start');
  });

  it('picks an early violation (< -60s) over a small on-time positive delay', () => {
    const res = getMaxKeyStopDelay(
      makeKeyStops({ start: 20, marisheem: -17, haverterstraat: -53, end: -62 }),
    );
    expect(res.maxDelayS).toBe(-62);
    expect(res.worstStopKey).toBe('end');
  });

  it('picks -123s early stop over +10s on-time stop in full stop list', () => {
    const worst = getWorstStopDelay([
      makeStop('Echt, Station Echt', 1, 10),
      makeStop('Peij, Bosstraat', 2, 35),
      makeStop('Echterbosch, Waldfeuchterbaan 64', 13, -123),
      makeStop('Maria Hoop, Hofje', 19, -62),
    ]);
    expect(worst?.delay_s).toBe(-123);
    expect(worst?.stop_sequence).toBe(13);
  });

  it('returns null when all key stops are missing or null', () => {
    const res = getMaxKeyStopDelay(makeKeyStops({ start: null, end: null }));
    expect(res.maxDelayS).toBeNull();
    expect(res.worstStopKey).toBeNull();
    expect(res.worstStop).toBeNull();
  });
});

describe('classifyTrip', () => {
  it('excludes scheduled and no_data trips from evaluation', () => {
    const scheduled = classifyTrip(makeTrip('t1', 'scheduled'));
    expect(scheduled.evaluated).toBe(false);
    expect(scheduled.category).toBe('scheduled');

    const noData = classifyTrip(makeTrip('t2', 'no_data'));
    expect(noData.evaluated).toBe(false);
    expect(noData.category).toBe('no_data');
  });

  it('evaluates canceled trips as canceled', () => {
    const canceled = classifyTrip(makeTrip('t3', 'canceled'));
    expect(canceled.evaluated).toBe(true);
    expect(canceled.category).toBe('canceled');
  });

  it('evaluates in_progress trips using their max key stop delay', () => {
    const inProgress = classifyTrip(
      makeTrip('t4', 'in_progress', { start: 30, haverterstraat: 360 }),
    );
    expect(inProgress.evaluated).toBe(true);
    expect(inProgress.category).toBe('late');
    expect(inProgress.maxDelayS).toBe(360);
    expect(inProgress.worstStopKey).toBe('haverterstraat');
  });

  it('evaluates observed trips across ALL stops via earliest_stop/latest_stop, not only key_stops', () => {
    const trip: TripSummary = {
      ...makeTrip('t-waldfeucht', 'observed', {
        start: 20,
        marisheem: -17,
        haverterstraat: -53,
        end: -48,
      }),
      earliest_stop: makeStop('Echterbosch, Waldfeuchterbaan 64', 13, -123),
      latest_stop: makeStop('Peij, Bosstraat', 2, 35),
    };
    const classified = classifyTrip(trip);
    expect(classified.evaluated).toBe(true);
    expect(classified.category).toBe('early');
    expect(classified.maxDelayS).toBe(-123);
    expect(classified.worstStop?.stop_name).toBe('Echterbosch, Waldfeuchterbaan 64');
    expect(classified.worstStopKey).toBeNull();
  });

  it('treats observed trips with all-null delays as not evaluated (no_data)', () => {
    const observedNoDelay = classifyTrip(makeTrip('t5', 'observed', { start: null }));
    expect(observedNoDelay.evaluated).toBe(false);
    expect(observedNoDelay.category).toBe('no_data');
  });
});

describe('aggregateDays & worstTrip selection', () => {
  it('excludes scheduled and no_data trips from onTimePct denominator and avgDelayS', () => {
    const days: DaySummary[] = [
      {
        date: '2026-12-15',
        trips: [
          makeTrip('t1', 'observed', { start: 30, end: 60 }, '2026-12-15T07:00:00+01:00'), // on_time (60)
          makeTrip('t2', 'observed', { start: 120, marisheem: 240 }, '2026-12-15T08:00:00+01:00'), // slight_delay (240)
          makeTrip('t3', 'scheduled', {}, '2026-12-15T18:00:00+01:00'),
          makeTrip('t4', 'no_data', {}, '2026-12-15T09:00:00+01:00'),
        ],
      },
    ];

    const stats = aggregateDays(days);
    expect(stats.totalTrips).toBe(4);
    expect(stats.totalEvaluated).toBe(2);
    expect(stats.onTimeCount).toBe(1);
    expect(stats.slightDelayCount).toBe(1);
    expect(stats.scheduledCount).toBe(1);
    expect(stats.noDataCount).toBe(1);
    expect(stats.onTimePct).toBeCloseTo(50);
    expect(stats.avgDelayS).toBe(150); // (60 + 240) / 2
    expect(stats.worstTrip?.trip.trip_id).toBe('t2');
    expect(stats.worstTrip?.maxDelayS).toBe(240);
    expect(stats.worstTrip?.worstStopKey).toBe('marisheem');
    expect(stats.worstTrip?.date).toBe('2026-12-15');
  });

  it('ranks canceled trips FIRST for worstTrip and includes totalCanceledInPeriod', () => {
    const days: DaySummary[] = [
      {
        date: '2026-12-14',
        trips: [
          makeTrip('late-giant', 'observed', { end: 1200 }, '2026-12-14T08:00:00+01:00'),
          makeTrip('cancel-1', 'canceled', {}, '2026-12-14T09:00:00+01:00'),
        ],
      },
      {
        date: '2026-12-15',
        trips: [
          makeTrip('cancel-2', 'canceled', {}, '2026-12-15T10:00:00+01:00'),
          makeTrip('ok-1', 'observed', { start: 0 }, '2026-12-15T11:00:00+01:00'),
        ],
      },
    ];

    const stats = aggregateDays(days);
    expect(stats.canceledCount).toBe(2);
    expect(stats.totalEvaluated).toBe(4);
    expect(stats.onTimeCount).toBe(1);
    expect(stats.onTimePct).toBeCloseTo(25);
    // avgDelayS only averages non-canceled evaluated trips: (1200 + 0) / 2 = 600
    expect(stats.avgDelayS).toBe(600);
    expect(stats.worstTrip?.category).toBe('canceled');
    expect(stats.worstTrip?.trip.trip_id).toBe('cancel-2');
    expect(stats.worstTrip?.date).toBe('2026-12-15');
    expect(stats.worstTrip?.totalCanceledInPeriod).toBe(2);
  });

  it('ranks an early (< -60s) trip as worse than an on-time (+10s) trip', () => {
    const days: DaySummary[] = [
      {
        date: '2026-12-15',
        trips: [
          makeTrip('on-time-trip', 'observed', { start: 10, end: 5 }, '2026-12-15T20:51:00+01:00'),
          makeTrip('early-trip', 'in_progress', { start: 10, end: -123 }, '2026-12-15T21:51:00+01:00'),
        ],
      },
    ];

    const stats = aggregateDays(days);
    expect(stats.onTimeCount).toBe(1);
    expect(stats.earlyCount).toBe(1);
    expect(stats.onTimePct).toBeCloseTo(50);
    expect(stats.worstTrip?.trip.trip_id).toBe('early-trip');
    expect(stats.worstTrip?.category).toBe('early');
    expect(stats.worstTrip?.maxDelayS).toBe(-123);
    expect(stats.worstTrip?.worstStopKey).toBe('end');
  });

  it('handles empty days gracefully', () => {
    const stats = aggregateDays([]);
    expect(stats.totalEvaluated).toBe(0);
    expect(stats.onTimePct).toBeNull();
    expect(stats.avgDelayS).toBeNull();
    expect(stats.worstTrip).toBeNull();
    expect(stats.verdict.tone).toBe('neutral');
  });
});

describe('getVerdict thresholds', () => {
  it('returns the right playful Dutch verdict per threshold', () => {
    expect(getVerdict(95, 10).label).toBe('Wonder boven wonder');
    expect(getVerdict(90, 10).label).toBe('Wonder boven wonder');
    expect(getVerdict(89.9, 10).label).toBe('Kan ermee door');
    expect(getVerdict(75, 10).label).toBe('Kan ermee door');
    expect(getVerdict(74.9, 10).label).toBe('Reken er maar niet op');
    expect(getVerdict(60, 10).label).toBe('Reken er maar niet op');
    expect(getVerdict(59.9, 10).label).toBe('Loop maar naar huis');
    expect(getVerdict(null, 0).label).toBe('Nog geen metingen');
  });
});

describe('formatDelay', () => {
  it('formats positive, negative, zero, and null delays cleanly', () => {
    expect(formatDelay(null)).toBe('—');
    expect(formatDelay(0)).toBe('0s');
    expect(formatDelay(0, { zeroAsOnTime: true })).toBe('Op tijd');
    expect(formatDelay(45)).toBe('+45s');
    expect(formatDelay(120)).toBe('+2m');
    expect(formatDelay(135)).toBe('+2m 15s');
    expect(formatDelay(-65)).toBe('-1m 05s');
  });
});

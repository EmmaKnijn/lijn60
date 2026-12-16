import { describe, expect, it } from 'vitest';
import type { PeriodStats, WorstTripInfo } from '../lib/punctuality';
import { getVerdict } from '../lib/punctuality';
import type { TripSummary } from '../types/api';
import type { DayTileData } from './PeriodBreakdown';
import { findWorstDay } from './PeriodBreakdown';

function makeDummyTrip(date: string): TripSummary {
  return {
    trip_id: `trip-${date}`,
    direction_id: 0,
    headsign: 'Maria Hoop',
    scheduled_start: `${date}T08:00:00+01:00`,
    scheduled_end: `${date}T08:18:00+01:00`,
    status: 'observed',
    key_stops: {
      start: null,
      haverterstraat: null,
      marisheem: null,
      end: null,
    },
  };
}

function makeTile(
  date: string,
  overrides: {
    totalEvaluated?: number;
    onTimePct?: number | null;
    canceledCount?: number;
    maxDelayS?: number | null;
  } = {},
): DayTileData {
  const totalEvaluated = overrides.totalEvaluated ?? 10;
  const onTimePct =
    'onTimePct' in overrides ? (overrides.onTimePct ?? null) : 80;
  const canceledCount = overrides.canceledCount ?? 0;
  const maxDelayS =
    'maxDelayS' in overrides ? (overrides.maxDelayS ?? null) : null;

  const worstTrip: WorstTripInfo | null =
    maxDelayS !== null
      ? {
          date,
          trip: makeDummyTrip(date),
          category: maxDelayS < -60 ? 'early' : maxDelayS > 300 ? 'late' : 'on_time',
          maxDelayS,
          worstStopKey: 'start',
          worstStop: null,
          totalCanceledInPeriod: canceledCount,
        }
      : null;

  const stats: PeriodStats = {
    onTimePct,
    avgDelayS: maxDelayS,
    canceledCount,
    lateCount: 0,
    slightDelayCount: 0,
    earlyCount: 0,
    onTimeCount:
      onTimePct !== null ? Math.round((onTimePct / 100) * totalEvaluated) : 0,
    scheduledCount: 0,
    noDataCount: 0,
    totalEvaluated,
    totalTrips: totalEvaluated,
    worstTrip,
    verdict: getVerdict(onTimePct, totalEvaluated),
  };

  return {
    date,
    dayNum: Number(date.slice(-2)),
    shortLabel: date,
    stats,
    hasData: totalEvaluated > 0,
    isToday: false,
  };
}

describe('findWorstDay', () => {
  it('returns null when tiles is empty or no days have evaluated trips', () => {
    expect(findWorstDay([])).toBeNull();

    const noDataTiles = [
      makeTile('2026-12-14', { totalEvaluated: 0, onTimePct: null }),
      makeTile('2026-12-15', { totalEvaluated: 0, onTimePct: 0 }),
      makeTile('2026-12-16', { totalEvaluated: 5, onTimePct: null }),
    ];
    expect(findWorstDay(noDataTiles)).toBeNull();
  });

  it('picks the evaluated day with the lowest onTimePct', () => {
    const tiles = [
      makeTile('2026-12-14', { totalEvaluated: 0, onTimePct: null }),
      makeTile('2026-12-15', { totalEvaluated: 10, onTimePct: 90 }),
      makeTile('2026-12-16', { totalEvaluated: 10, onTimePct: 62.5 }),
      makeTile('2026-12-17', { totalEvaluated: 10, onTimePct: 75 }),
    ];

    const worst = findWorstDay(tiles);
    expect(worst?.date).toBe('2026-12-16');
  });

  it('breaks ties in onTimePct by most canceledCount', () => {
    const tiles = [
      makeTile('2026-12-14', { onTimePct: 70, canceledCount: 1, maxDelayS: 600 }),
      makeTile('2026-12-15', { onTimePct: 70, canceledCount: 3, maxDelayS: 120 }),
      makeTile('2026-12-16', { onTimePct: 70, canceledCount: 2, maxDelayS: 900 }),
    ];

    const worst = findWorstDay(tiles);
    expect(worst?.date).toBe('2026-12-15');
  });

  it('breaks ties in onTimePct and canceledCount by worst peak delay (including early violations via isDelayWorse)', () => {
    // Late delay comparison: +420s beats +240s
    const lateTiles = [
      makeTile('2026-12-14', { onTimePct: 80, canceledCount: 0, maxDelayS: 240 }),
      makeTile('2026-12-15', { onTimePct: 80, canceledCount: 0, maxDelayS: 420 }),
      makeTile('2026-12-16', { onTimePct: 80, canceledCount: 0, maxDelayS: 300 }),
    ];
    expect(findWorstDay(lateTiles)?.date).toBe('2026-12-15');

    // Early violation (-120s => 60s outside [-60, +180]) beats slight late (+200s => 20s outside)
    // and beats on-time positive delay (+10s => 0s outside)
    const earlyVsLateTiles = [
      makeTile('2026-12-14', { onTimePct: 80, canceledCount: 0, maxDelayS: 10 }),
      makeTile('2026-12-15', { onTimePct: 80, canceledCount: 0, maxDelayS: 200 }),
      makeTile('2026-12-16', { onTimePct: 80, canceledCount: 0, maxDelayS: -120 }),
    ];
    expect(findWorstDay(earlyVsLateTiles)?.date).toBe('2026-12-16');

    // Non-null peak delay beats null peak delay
    const nullDelayTiles = [
      makeTile('2026-12-14', { onTimePct: 80, canceledCount: 0, maxDelayS: null }),
      makeTile('2026-12-15', { onTimePct: 80, canceledCount: 0, maxDelayS: -90 }),
    ];
    expect(findWorstDay(nullDelayTiles)?.date).toBe('2026-12-15');
  });

  it('breaks complete ties by choosing the later date', () => {
    const tiles = [
      makeTile('2026-12-14', { onTimePct: 80, canceledCount: 0, maxDelayS: 250 }),
      makeTile('2026-12-16', { onTimePct: 80, canceledCount: 0, maxDelayS: 250 }),
      makeTile('2026-12-15', { onTimePct: 80, canceledCount: 0, maxDelayS: 250 }),
    ];

    expect(findWorstDay(tiles)?.date).toBe('2026-12-16');
  });
});

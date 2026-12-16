import { describe, expect, it } from 'vitest';
import {
  buildPathForPeriod,
  getIsoWeekYearAndNumber,
  getMondayOfIsoWeek,
  parseRouteFromPathname,
} from './routing';

describe('getIsoWeekYearAndNumber', () => {
  it('computes ISO week year and number for regular dates', () => {
    expect(getIsoWeekYearAndNumber('2026-12-16')).toEqual({
      isoYear: 2026,
      isoWeek: 51,
    });
  });

  it('handles ISO week year boundaries accurately', () => {
    // 2026-01-01 is a Thursday -> ISO week 2026-01
    expect(getIsoWeekYearAndNumber('2026-01-01')).toEqual({
      isoYear: 2026,
      isoWeek: 1,
    });
    // 2024-12-30 is a Monday in ISO week 2025-01
    expect(getIsoWeekYearAndNumber('2024-12-30')).toEqual({
      isoYear: 2025,
      isoWeek: 1,
    });
    // 2025-12-29 is a Monday in ISO week 2026-01
    expect(getIsoWeekYearAndNumber('2025-12-29')).toEqual({
      isoYear: 2026,
      isoWeek: 1,
    });
  });
});

describe('getMondayOfIsoWeek', () => {
  it('returns the Monday for valid ISO weeks', () => {
    expect(getMondayOfIsoWeek(2026, 51)).toBe('2026-12-14');
    expect(getMondayOfIsoWeek(2026, 1)).toBe('2025-12-29');
    expect(getMondayOfIsoWeek(2025, 1)).toBe('2024-12-30');
    // 2026 has 53 ISO weeks (starts on Thursday)
    expect(getMondayOfIsoWeek(2026, 53)).toBe('2026-12-28');
  });

  it('returns null for non-existent ISO weeks', () => {
    // 2025 only has 52 ISO weeks
    expect(getMondayOfIsoWeek(2025, 53)).toBeNull();
    expect(getMondayOfIsoWeek(2026, 0)).toBeNull();
    expect(getMondayOfIsoWeek(2026, 54)).toBeNull();
  });
});

describe('buildPathForPeriod', () => {
  it('builds /dag/YYYY-MM-DD for day mode', () => {
    expect(buildPathForPeriod('day', '2026-12-16')).toBe('/dag/2026-12-16');
  });

  it('builds /week/YYYY-ww without W for week mode', () => {
    expect(buildPathForPeriod('week', '2026-12-16')).toBe('/week/2026-51');
    expect(buildPathForPeriod('week', '2026-01-01')).toBe('/week/2026-01');
    expect(buildPathForPeriod('week', '2024-12-30')).toBe('/week/2025-01');
  });

  it('builds /maand/YYYY-MM for month mode', () => {
    expect(buildPathForPeriod('month', '2026-12-16')).toBe('/maand/2026-12');
    expect(buildPathForPeriod('month', '2026-01-31')).toBe('/maand/2026-01');
  });
});

describe('parseRouteFromPathname', () => {
  const FALLBACK = '2026-12-16';

  it('parses valid /dag/YYYY-MM-DD paths', () => {
    expect(parseRouteFromPathname('/dag/2026-12-16', FALLBACK)).toEqual({
      mode: 'day',
      anchorDate: '2026-12-16',
      matched: true,
    });
    expect(parseRouteFromPathname('/dag/2024-02-29/', FALLBACK)).toEqual({
      mode: 'day',
      anchorDate: '2024-02-29',
      matched: true,
    });
  });

  it('parses valid /week/YYYY-ww and /week/YYYY-Www paths to Monday of ISO week', () => {
    expect(parseRouteFromPathname('/week/2026-51', FALLBACK)).toEqual({
      mode: 'week',
      anchorDate: '2026-12-14',
      matched: true,
    });
    expect(parseRouteFromPathname('/week/2026-W51', FALLBACK)).toEqual({
      mode: 'week',
      anchorDate: '2026-12-14',
      matched: true,
    });
    expect(parseRouteFromPathname('/week/2026-01', FALLBACK)).toEqual({
      mode: 'week',
      anchorDate: '2025-12-29',
      matched: true,
    });
    expect(parseRouteFromPathname('/week/2025-01', FALLBACK)).toEqual({
      mode: 'week',
      anchorDate: '2024-12-30',
      matched: true,
    });
  });

  it('parses valid /maand/YYYY-MM paths to first of month', () => {
    expect(parseRouteFromPathname('/maand/2026-12', FALLBACK)).toEqual({
      mode: 'month',
      anchorDate: '2026-12-01',
      matched: true,
    });
  });

  it('falls back to fallbackDate for root, unknown, and invalid paths', () => {
    const expected = { mode: 'day', anchorDate: FALLBACK, matched: false };

    expect(parseRouteFromPathname('/', FALLBACK)).toEqual(expected);
    expect(parseRouteFromPathname('/onbekend/pad', FALLBACK)).toEqual(expected);
    expect(parseRouteFromPathname('/dag/2026-02-29', FALLBACK)).toEqual(expected);
    expect(parseRouteFromPathname('/dag/2026-13-01', FALLBACK)).toEqual(expected);
    expect(parseRouteFromPathname('/dag/2026-04-31', FALLBACK)).toEqual(expected);
    expect(parseRouteFromPathname('/week/2025-53', FALLBACK)).toEqual(expected);
    expect(parseRouteFromPathname('/week/2026-00', FALLBACK)).toEqual(expected);
    expect(parseRouteFromPathname('/week/2026-54', FALLBACK)).toEqual(expected);
    expect(parseRouteFromPathname('/maand/2026-00', FALLBACK)).toEqual(expected);
    expect(parseRouteFromPathname('/maand/2026-13', FALLBACK)).toEqual(expected);
  });
});

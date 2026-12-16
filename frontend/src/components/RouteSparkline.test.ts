import { describe, expect, it } from 'vitest';
import type { StopDelay } from '../types/api';
import {
  computeDaySparklineScale,
  delayToY,
  formatScaleRangeLabel,
  getSegmentColor,
  SPARKLINE_MAX_DELAY_S,
  SPARKLINE_MIN_DELAY_S,
} from './RouteSparkline';

function makeStop(delayS: number | null, skipped = false): StopDelay {
  return {
    stop_id: 'stop-1',
    stop_name: 'Test Halte',
    stop_sequence: 1,
    scheduled_time: '2026-04-01T08:00:00+02:00',
    delay_s: delayS,
    skipped,
  };
}

describe('RouteSparkline constants', () => {
  it('uses -180s (-3m) to +360s (+6m) as the vertical scale bounds', () => {
    expect(SPARKLINE_MIN_DELAY_S).toBe(-180);
    expect(SPARKLINE_MAX_DELAY_S).toBe(360);
  });
});

describe('delayToY', () => {
  const height = 44;
  const padY = 4; // usable height = 36, span = 540s -> 15s per pixel

  it('maps +360s to padY (top) and -180s to height - padY (bottom)', () => {
    expect(delayToY(SPARKLINE_MAX_DELAY_S, height, padY)).toBeCloseTo(padY, 6);
    expect(delayToY(SPARKLINE_MIN_DELAY_S, height, padY)).toBeCloseTo(
      height - padY,
      6,
    );
  });

  it('clamps delays above +360s to padY and below -180s to height - padY', () => {
    expect(delayToY(600, height, padY)).toBeCloseTo(padY, 6);
    expect(delayToY(3600, height, padY)).toBeCloseTo(padY, 6);
    expect(delayToY(-240, height, padY)).toBeCloseTo(height - padY, 6);
    expect(delayToY(-900, height, padY)).toBeCloseTo(height - padY, 6);
  });

  it('maps 0s, -60s, and +180s to the expected proportional Y positions', () => {
    // span = 540, usable = 36
    // +180s: 180s below top => padY + (180/540)*36 = 4 + 12 = 16
    expect(delayToY(180, height, padY)).toBeCloseTo(16, 6);
    // 0s: 360s below top => padY + (360/540)*36 = 4 + 24 = 28
    expect(delayToY(0, height, padY)).toBeCloseTo(28, 6);
    // -60s: 420s below top => padY + (420/540)*36 = 4 + 28 = 32
    expect(delayToY(-60, height, padY)).toBeCloseTo(32, 6);
  });

  it('is strictly decreasing (higher up in SVG) as delay increases within bounds', () => {
    const yLate = delayToY(300, height, padY);
    const yUpperOnTime = delayToY(180, height, padY);
    const yZero = delayToY(0, height, padY);
    const yLowerOnTime = delayToY(-60, height, padY);
    const yEarly = delayToY(-120, height, padY);

    expect(yLate).toBeLessThan(yUpperOnTime);
    expect(yUpperOnTime).toBeLessThan(yZero);
    expect(yZero).toBeLessThan(yLowerOnTime);
    expect(yLowerOnTime).toBeLessThan(yEarly);
  });

  it('works when padY is 0', () => {
    expect(delayToY(360, 100, 0)).toBeCloseTo(0, 6);
    expect(delayToY(-180, 100, 0)).toBeCloseTo(100, 6);
    expect(delayToY(90, 100, 0)).toBeCloseTo(50, 6);
  });

  it('supports custom dynamic minDelayS and maxDelayS bounds', () => {
    // Custom bounds [-240, +480] => span = 720s, usable = 36 => 20s per pixel
    expect(delayToY(480, height, padY, -240, 480)).toBeCloseTo(padY, 6);
    expect(delayToY(-240, height, padY, -240, 480)).toBeCloseTo(
      height - padY,
      6,
    );
    // 0s: 480s below top => padY + (480/720)*36 = 4 + 24 = 28
    expect(delayToY(0, height, padY, -240, 480)).toBeCloseTo(28, 6);
    // +180s: 300s below top => padY + (300/720)*36 = 4 + 15 = 19
    expect(delayToY(180, height, padY, -240, 480)).toBeCloseTo(19, 6);
    // Clamping still respects the custom bounds
    expect(delayToY(600, height, padY, -240, 480)).toBeCloseTo(padY, 6);
    expect(delayToY(-400, height, padY, -240, 480)).toBeCloseTo(
      height - padY,
      6,
    );
  });
});

describe('computeDaySparklineScale', () => {
  it('returns the default -180..360 scale when trips are empty or within default bounds', () => {
    expect(computeDaySparklineScale([])).toEqual({
      minDelayS: -180,
      maxDelayS: 360,
    });

    expect(
      computeDaySparklineScale([
        {
          stops: [makeStop(-60), makeStop(0), makeStop(180), makeStop(null)],
          earliest_stop: makeStop(-120),
          latest_stop: makeStop(300),
        },
      ]),
    ).toEqual({
      minDelayS: -180,
      maxDelayS: 360,
    });
  });

  it('expands maxDelayS upward to the next whole minute for delays exceeding +360s', () => {
    expect(
      computeDaySparklineScale([
        { stops: [makeStop(0), makeStop(480)] },
      ]),
    ).toEqual({
      minDelayS: -180,
      maxDelayS: 480,
    });

    expect(
      computeDaySparklineScale([
        { latest_stop: makeStop(430) },
      ]),
    ).toEqual({
      minDelayS: -180,
      maxDelayS: 480,
    });
  });

  it('expands minDelayS downward to the next whole minute for early delays below -180s', () => {
    expect(
      computeDaySparklineScale([
        { stops: [makeStop(-300), makeStop(0)] },
      ]),
    ).toEqual({
      minDelayS: -300,
      maxDelayS: 360,
    });

    expect(
      computeDaySparklineScale([
        { earliest_stop: makeStop(-200) },
      ]),
    ).toEqual({
      minDelayS: -240,
      maxDelayS: 360,
    });
  });

  it('expands both minDelayS and maxDelayS simultaneously when both directions exceed defaults', () => {
    expect(
      computeDaySparklineScale([
        { earliest_stop: makeStop(-200), latest_stop: makeStop(300) },
        { stops: [makeStop(-120), makeStop(430)] },
      ]),
    ).toEqual({
      minDelayS: -240,
      maxDelayS: 480,
    });
  });

  it('ignores skipped stops when computing scale bounds', () => {
    expect(
      computeDaySparklineScale([
        { stops: [makeStop(900, true), makeStop(-600, true), makeStop(60)] },
      ]),
    ).toEqual({
      minDelayS: -180,
      maxDelayS: 360,
    });
  });
});

describe('formatScaleRangeLabel', () => {
  it('formats default and expanded scales as whole-minute ranges', () => {
    expect(formatScaleRangeLabel({ minDelayS: -180, maxDelayS: 360 })).toBe(
      '-3m .. +6m',
    );
    expect(formatScaleRangeLabel({ minDelayS: -240, maxDelayS: 480 })).toBe(
      '-4m .. +8m',
    );
    expect(formatScaleRangeLabel({ minDelayS: -300, maxDelayS: 600 })).toBe(
      '-5m .. +10m',
    );
  });
});

describe('getSegmentColor', () => {
  const ON_TIME = '#10b981';
  const EARLY = '#0284c7';
  const SLIGHT_DELAY = '#d97706';
  const LATE = '#dc2626';

  it('returns emerald when both endpoints are within [-60s, +180s]', () => {
    expect(getSegmentColor(0, 0)).toBe(ON_TIME);
    expect(getSegmentColor(-60, 180)).toBe(ON_TIME);
    expect(getSegmentColor(120, -30)).toBe(ON_TIME);
  });

  it('returns sky blue when an early stop (< -60s) is paired with an on-time stop', () => {
    expect(getSegmentColor(-61, 0)).toBe(EARLY);
    expect(getSegmentColor(10, -120)).toBe(EARLY);
    expect(getSegmentColor(-120, 180)).toBe(EARLY);
  });

  it('returns amber when a slight delay (181..300s) is paired with an on-time stop', () => {
    expect(getSegmentColor(181, 0)).toBe(SLIGHT_DELAY);
    expect(getSegmentColor(60, 300)).toBe(SLIGHT_DELAY);
  });

  it('returns red when a late stop (> 300s) is paired with on-time or slight delay', () => {
    expect(getSegmentColor(301, 0)).toBe(LATE);
    expect(getSegmentColor(240, 350)).toBe(LATE);
    expect(getSegmentColor(420, 299)).toBe(LATE);
  });

  it('picks the worse out-of-window violation when pairing early with slight delay or late', () => {
    // -120s has 60s early violation; +210s has 30s late violation -> early is worse
    expect(getSegmentColor(-120, 210)).toBe(EARLY);
    expect(getSegmentColor(210, -120)).toBe(EARLY);

    // -90s has 30s early violation; +240s has 60s late violation -> slight_delay is worse
    expect(getSegmentColor(-90, 240)).toBe(SLIGHT_DELAY);
    expect(getSegmentColor(240, -90)).toBe(SLIGHT_DELAY);

    // -120s has 60s early violation; +360s has 180s late violation -> late is worse
    expect(getSegmentColor(-120, 360)).toBe(LATE);
    expect(getSegmentColor(360, -120)).toBe(LATE);
  });
});

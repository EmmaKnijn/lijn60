import { describe, expect, it } from 'vitest';
import {
  delayToY,
  getSegmentColor,
  SPARKLINE_MAX_DELAY_S,
  SPARKLINE_MIN_DELAY_S,
} from './RouteSparkline';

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

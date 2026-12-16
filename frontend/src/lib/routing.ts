import type { PeriodMode } from './dates';
import { formatDateUTC, getIsoWeek } from './dates';

export interface ParsedRoute {
  mode: PeriodMode;
  anchorDate: string;
  matched: boolean;
}

const DAY_PATH_RE = /^\/dag\/(\d{4})-(\d{2})-(\d{2})$/i;
const WEEK_PATH_RE = /^\/week\/(\d{4})-W?(\d{2})$/i;
const MONTH_PATH_RE = /^\/maand\/(\d{4})-(\d{2})$/i;

function isValidCalendarDate(year: number, month: number, day: number): boolean {
  if (
    !Number.isInteger(year) ||
    !Number.isInteger(month) ||
    !Number.isInteger(day) ||
    year < 1000 ||
    year > 9999 ||
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31
  ) {
    return false;
  }
  const d = new Date(Date.UTC(year, month - 1, day));
  return (
    d.getUTCFullYear() === year &&
    d.getUTCMonth() === month - 1 &&
    d.getUTCDate() === day
  );
}

/**
 * Returns the ISO week-year and ISO week number (1..53) for a YYYY-MM-DD date.
 */
export function getIsoWeekYearAndNumber(dateStr: string): {
  isoYear: number;
  isoWeek: number;
} {
  const { year, week } = getIsoWeek(dateStr);
  return { isoYear: year, isoWeek: week };
}

/**
 * Returns the YYYY-MM-DD date of the Monday of the given ISO week,
 * or null if that ISO week does not exist in isoYear.
 */
export function getMondayOfIsoWeek(isoYear: number, isoWeek: number): string | null {
  if (
    !Number.isInteger(isoYear) ||
    !Number.isInteger(isoWeek) ||
    isoYear < 1000 ||
    isoYear > 9999 ||
    isoWeek < 1 ||
    isoWeek > 53
  ) {
    return null;
  }

  // ISO week 1 always contains January 4th of isoYear.
  const jan4 = new Date(Date.UTC(isoYear, 0, 4));
  const jan4DayNum = jan4.getUTCDay() || 7; // Mon=1..Sun=7
  const monday = new Date(jan4);
  monday.setUTCDate(jan4.getUTCDate() - (jan4DayNum - 1) + (isoWeek - 1) * 7);

  const mondayStr = formatDateUTC(monday);
  const verified = getIsoWeekYearAndNumber(mondayStr);
  if (verified.isoYear !== isoYear || verified.isoWeek !== isoWeek) {
    return null;
  }

  return mondayStr;
}

/**
 * Builds the canonical URL pathname for a period mode and anchor date:
 * - day:   /dag/YYYY-MM-DD
 * - week:  /week/YYYY-ww (2-digit ISO week number, no 'W')
 * - month: /maand/YYYY-MM
 */
export function buildPathForPeriod(mode: PeriodMode, anchorDate: string): string {
  if (mode === 'day') {
    return `/dag/${anchorDate}`;
  }

  if (mode === 'week') {
    const { isoYear, isoWeek } = getIsoWeekYearAndNumber(anchorDate);
    return `/week/${isoYear}-${String(isoWeek).padStart(2, '0')}`;
  }

  const [year, month] = anchorDate.split('-');
  return `/maand/${year}-${month}`;
}

/**
 * Parses a URL pathname into a period mode and anchor date.
 * Accepts:
 * - /dag/YYYY-MM-DD
 * - /week/YYYY-ww (and /week/YYYY-Www)
 * - /maand/YYYY-MM
 * Falls back to { mode: 'day', anchorDate: fallbackDate, matched: false } for
 * '/', unknown paths, or invalid dates.
 */
export function parseRouteFromPathname(
  pathname: string,
  fallbackDate: string,
): ParsedRoute {
  const normalized = pathname.replace(/\/+$/, '') || '/';

  const dayMatch = DAY_PATH_RE.exec(normalized);
  if (dayMatch) {
    const [, yearStr, monthStr, dayStr] = dayMatch;
    const year = Number(yearStr);
    const month = Number(monthStr);
    const day = Number(dayStr);
    if (isValidCalendarDate(year, month, day)) {
      return {
        mode: 'day',
        anchorDate: `${yearStr}-${monthStr}-${dayStr}`,
        matched: true,
      };
    }
    return { mode: 'day', anchorDate: fallbackDate, matched: false };
  }

  const weekMatch = WEEK_PATH_RE.exec(normalized);
  if (weekMatch) {
    const [, yearStr, weekStr] = weekMatch;
    const monday = getMondayOfIsoWeek(Number(yearStr), Number(weekStr));
    if (monday) {
      return {
        mode: 'week',
        anchorDate: monday,
        matched: true,
      };
    }
    return { mode: 'day', anchorDate: fallbackDate, matched: false };
  }

  const monthMatch = MONTH_PATH_RE.exec(normalized);
  if (monthMatch) {
    const [, yearStr, monthStr] = monthMatch;
    const year = Number(yearStr);
    const month = Number(monthStr);
    if (year >= 1000 && year <= 9999 && month >= 1 && month <= 12) {
      return {
        mode: 'month',
        anchorDate: `${yearStr}-${monthStr}-01`,
        matched: true,
      };
    }
    return { mode: 'day', anchorDate: fallbackDate, matched: false };
  }

  return { mode: 'day', anchorDate: fallbackDate, matched: false };
}

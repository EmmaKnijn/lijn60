export type PeriodMode = 'day' | 'week' | 'month';

export interface PeriodRange {
  from: string; // YYYY-MM-DD
  to: string;   // YYYY-MM-DD
  label: string;
  sublabel: string;
  dates: string[]; // All YYYY-MM-DD dates in the period
}

const MONTHS_NL_SHORT = [
  'jan', 'feb', 'mrt', 'apr', 'mei', 'jun',
  'jul', 'aug', 'sep', 'okt', 'nov', 'dec',
];

const MONTHS_NL_LONG = [
  'januari', 'februari', 'maart', 'april', 'mei', 'juni',
  'juli', 'augustus', 'september', 'oktober', 'november', 'december',
];

const WEEKDAYS_NL_SHORT = ['zo', 'ma', 'di', 'wo', 'do', 'vr', 'za'];
const WEEKDAYS_NL_LONG = [
  'zondag', 'maandag', 'dinsdag', 'woensdag', 'donderdag', 'vrijdag', 'zaterdag',
];

/**
 * Returns today's YYYY-MM-DD date in Europe/Amsterdam timezone.
 */
export function getTodayAmsterdam(): string {
  const now = new Date();
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Amsterdam',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);

  const year = parts.find((p) => p.type === 'year')?.value ?? '2026';
  const month = parts.find((p) => p.type === 'month')?.value ?? '01';
  const day = parts.find((p) => p.type === 'day')?.value ?? '01';
  return `${year}-${month}-${day}`;
}

export function parseDateUTC(dateStr: string): Date {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

export function formatDateUTC(date: Date): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function addDays(dateStr: string, delta: number): string {
  const d = parseDateUTC(dateStr);
  d.setUTCDate(d.getUTCDate() + delta);
  return formatDateUTC(d);
}

export function addMonths(dateStr: string, delta: number): string {
  const d = parseDateUTC(dateStr);
  const targetMonth = d.getUTCMonth() + delta;
  const year = d.getUTCFullYear() + Math.floor(targetMonth / 12);
  const month = ((targetMonth % 12) + 12) % 12;
  const lastDayOfTarget = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const day = Math.min(d.getUTCDate(), lastDayOfTarget);
  return formatDateUTC(new Date(Date.UTC(year, month, day)));
}

/**
 * Returns ISO week number (1..53) and ISO week-year for a YYYY-MM-DD string.
 */
export function getIsoWeek(dateStr: string): { week: number; year: number } {
  const d = parseDateUTC(dateStr);
  const dayNum = d.getUTCDay() || 7; // Mon=1..Sun=7
  d.setUTCDate(d.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const week = Math.ceil((((d.getTime() - yearStart.getTime()) / 86400000) + 1) / 7);
  return { week, year: d.getUTCFullYear() };
}

/**
 * Returns Monday (start) and Sunday (end) of the ISO week containing dateStr.
 */
export function getIsoWeekBounds(dateStr: string): { monday: string; sunday: string } {
  const d = parseDateUTC(dateStr);
  const dayNum = d.getUTCDay() || 7; // Mon=1..Sun=7
  const mondayDate = new Date(d);
  mondayDate.setUTCDate(d.getUTCDate() - (dayNum - 1));
  const sundayDate = new Date(mondayDate);
  sundayDate.setUTCDate(mondayDate.getUTCDate() + 6);
  return {
    monday: formatDateUTC(mondayDate),
    sunday: formatDateUTC(sundayDate),
  };
}

export function getMonthBounds(dateStr: string): { first: string; last: string } {
  const d = parseDateUTC(dateStr);
  const first = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0));
  return {
    first: formatDateUTC(first),
    last: formatDateUTC(last),
  };
}

export function enumerateDates(from: string, to: string): string[] {
  const dates: string[] = [];
  let cur = from;
  while (cur <= to) {
    dates.push(cur);
    cur = addDays(cur, 1);
  }
  return dates;
}

export function formatShortDateNL(dateStr: string): string {
  const d = parseDateUTC(dateStr);
  const wd = WEEKDAYS_NL_SHORT[d.getUTCDay()];
  const day = d.getUTCDate();
  const mon = MONTHS_NL_SHORT[d.getUTCMonth()];
  return `${wd} ${day} ${mon}`;
}

export function formatLongDateNL(dateStr: string): string {
  const d = parseDateUTC(dateStr);
  const wd = WEEKDAYS_NL_LONG[d.getUTCDay()];
  const day = d.getUTCDate();
  const mon = MONTHS_NL_LONG[d.getUTCMonth()];
  const year = d.getUTCFullYear();
  return `${wd.charAt(0).toUpperCase() + wd.slice(1)} ${day} ${mon} ${year}`;
}

export function getWeekdayIndexMon0(dateStr: string): number {
  const d = parseDateUTC(dateStr);
  return (d.getUTCDay() + 6) % 7; // Mon=0 .. Sun=6
}

export function getPeriodRange(mode: PeriodMode, anchorDate: string): PeriodRange {
  if (mode === 'day') {
    const d = parseDateUTC(anchorDate);
    const { week } = getIsoWeek(anchorDate);
    return {
      from: anchorDate,
      to: anchorDate,
      label: formatLongDateNL(anchorDate),
      sublabel: `Week ${week} · ${d.getUTCFullYear()}`,
      dates: [anchorDate],
    };
  }

  if (mode === 'week') {
    const { monday, sunday } = getIsoWeekBounds(anchorDate);
    const { week, year } = getIsoWeek(anchorDate);
    const mDate = parseDateUTC(monday);
    const sDate = parseDateUTC(sunday);
    const sameMonth = mDate.getUTCMonth() === sDate.getUTCMonth();
    const rangeText = sameMonth
      ? `${mDate.getUTCDate()}–${sDate.getUTCDate()} ${MONTHS_NL_SHORT[sDate.getUTCMonth()]} ${sDate.getUTCFullYear()}`
      : `${mDate.getUTCDate()} ${MONTHS_NL_SHORT[mDate.getUTCMonth()]} – ${sDate.getUTCDate()} ${MONTHS_NL_SHORT[sDate.getUTCMonth()]} ${sDate.getUTCFullYear()}`;
    return {
      from: monday,
      to: sunday,
      label: `Week ${week} (${year})`,
      sublabel: rangeText,
      dates: enumerateDates(monday, sunday),
    };
  }

  const { first, last } = getMonthBounds(anchorDate);
  const d = parseDateUTC(first);
  const monthName = MONTHS_NL_LONG[d.getUTCMonth()];
  return {
    from: first,
    to: last,
    label: `${monthName.charAt(0).toUpperCase() + monthName.slice(1)} ${d.getUTCFullYear()}`,
    sublabel: `${d.getUTCDate()} – ${parseDateUTC(last).getUTCDate()} ${MONTHS_NL_SHORT[d.getUTCMonth()]}`,
    dates: enumerateDates(first, last),
  };
}

export function shiftAnchorDate(mode: PeriodMode, anchorDate: string, direction: -1 | 1): string {
  if (mode === 'day') return addDays(anchorDate, direction);
  if (mode === 'week') return addDays(anchorDate, direction * 7);
  return addMonths(anchorDate, direction);
}

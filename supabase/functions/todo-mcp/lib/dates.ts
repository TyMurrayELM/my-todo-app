// Date and repeat rules, kept in step with the app's src/lib/dates.js and
// src/lib/frequency.js. The app works on the browser's local calendar; here a
// day is always a plain 'YYYY-MM-DD' string and the math is done in UTC, so the
// answers do not depend on the server's clock zone. parity.test.js checks these
// against the app's own functions.

export const DAY_NAMES = [
  'SUNDAY',
  'MONDAY',
  'TUESDAY',
  'WEDNESDAY',
  'THURSDAY',
  'FRIDAY',
  'SATURDAY',
];

export const TASK_BANK = 'TASK_BANK';

const DAY_CODES = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
const MAX_INTERVAL = 365;
const MAX_MONTH_INTERVAL = 24;
const MAX_YEAR_INTERVAL = 10;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

export type CustomFrequency =
  | { kind: 'interval'; n: number; unit: 'days' | 'weeks' | 'months' | 'years' }
  | { kind: 'weekdays'; days: number[] };

// A real calendar day written as YYYY-MM-DD, between 2000 and 2100.
export const isDateString = (value: unknown): value is string => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number);
  if (year < 2000 || year > 2100) return false;
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
  );
};

export const toUtcDate = (dateString: string): Date => {
  const [year, month, day] = dateString.slice(0, 10).split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day));
};

export const toDateString = (date: Date): string => date.toISOString().slice(0, 10);

export const addDays = (dateString: string, days: number): string => {
  const date = toUtcDate(dateString);
  date.setUTCDate(date.getUTCDate() + days);
  return toDateString(date);
};

export const daysBetween = (from: string, to: string): number =>
  Math.round((toUtcDate(to).getTime() - toUtcDate(from).getTime()) / MS_PER_DAY);

// The day card a date belongs on ('MONDAY', ...), as the app stores in `day`.
export const dayNameOf = (dateString: string): string =>
  DAY_NAMES[toUtcDate(dateString).getUTCDay()];

// What the app writes to `actual_date` for a calendar day (getISOStringForLocalDate).
export const actualDateValue = (dateString: string): string => `${dateString}T12:00:00.000Z`;

// Today's calendar day in the owner's time zone.
export const todayIn = (timeZone: string, now: Date = new Date()): string => {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}`;
};

export const isTimeZone = (value: string): boolean => {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value });
    return true;
  } catch {
    return false;
  }
};

// Same grammar as the app's parseCustomFrequency:
//   'every:N:days|weeks|months|years'  or  'days:MO,WE,FR'
export const parseCustomFrequency = (frequency: unknown): CustomFrequency | null => {
  if (typeof frequency !== 'string') return null;

  if (frequency.startsWith('every:')) {
    const [, nStr, unit] = frequency.split(':');
    const n = Number(nStr);
    if (!Number.isInteger(n) || n < 1) return null;
    if (unit === 'years') {
      if (n > MAX_YEAR_INTERVAL) return null;
    } else if (unit === 'months') {
      if (n > MAX_MONTH_INTERVAL) return null;
    } else if (unit === 'days' || unit === 'weeks') {
      if (n > MAX_INTERVAL) return null;
    } else {
      return null;
    }
    return { kind: 'interval', n, unit };
  }

  if (frequency.startsWith('days:')) {
    const indices = frequency
      .slice('days:'.length)
      .split(',')
      .map((code) => DAY_CODES.indexOf(code));
    if (indices.length === 0 || indices.some((i) => i === -1)) return null;
    return { kind: 'weekdays', days: [...new Set(indices)].sort((a, b) => a - b) };
  }

  return null;
};

export const dayCodes = (days: number[]): string => days.map((i) => DAY_CODES[i]).join(',');

const daysInMonth = (date: Date): number =>
  new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();

type RepeatingRow = {
  recurring?: boolean | null;
  repeat_frequency?: string | null;
  actual_date: string;
};

// Whether a repeating to-do falls on a given day (the app's shouldShowOnDate).
export const occursOn = (task: RepeatingRow, dateString: string): boolean => {
  if (!task.recurring || !task.repeat_frequency) return false;

  const start = toUtcDate(task.actual_date);
  const check = toUtcDate(dateString);
  if (check < start) return false;

  const daysDiff = Math.round((check.getTime() - start.getTime()) / MS_PER_DAY);
  const dayOfWeek = check.getUTCDay();
  const monthsDiff =
    (check.getUTCFullYear() - start.getUTCFullYear()) * 12 +
    (check.getUTCMonth() - start.getUTCMonth());
  const sameDayOfMonth = () =>
    check.getUTCDate() === Math.min(start.getUTCDate(), daysInMonth(check));

  switch (task.repeat_frequency) {
    case 'daily':
      return true;
    case 'every-other-day':
      return daysDiff % 2 === 0;
    case 'weekdays':
      return dayOfWeek !== 0 && dayOfWeek !== 6;
    case 'weekly':
      return daysDiff % 7 === 0;
    case 'bi-weekly':
      return daysDiff % 14 === 0;
    case 'monthly':
      return monthsDiff >= 0 && sameDayOfMonth();
    case 'first-of-month':
      return check.getUTCDate() === 1;
    default: {
      const custom = parseCustomFrequency(task.repeat_frequency);
      if (!custom) return false;
      if (custom.kind === 'weekdays') return custom.days.includes(dayOfWeek);
      if (custom.unit === 'months') {
        if (monthsDiff < 0 || monthsDiff % custom.n !== 0) return false;
        return sameDayOfMonth();
      }
      if (custom.unit === 'years') {
        const yearsDiff = check.getUTCFullYear() - start.getUTCFullYear();
        if (yearsDiff < 0 || yearsDiff % custom.n !== 0) return false;
        if (check.getUTCMonth() !== start.getUTCMonth()) return false;
        return sameDayOfMonth();
      }
      const intervalDays = custom.unit === 'weeks' ? custom.n * 7 : custom.n;
      return daysDiff % intervalDays === 0;
    }
  }
};

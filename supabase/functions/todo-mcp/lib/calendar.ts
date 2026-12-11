// Google Calendar link for a to-do, built the way the app's calendar button
// does it (src/lib/calendar.js): same title, same description, same repeat
// rule. The app has no Google sign-in for calendars and stores no Google keys;
// its button opens Google Calendar with the event filled in and the owner
// presses Save. This does the same, with a start time, end time and guests
// instead of an all-day event.

import { dayCodes, parseCustomFrequency } from './dates.ts';

export type CalendarTask = {
  text: string;
  notes?: string | null;
  url?: string | null;
  recurring?: boolean | null;
  repeatFrequency?: string | null;
  subItems?: { text: string; completed: boolean }[];
};

export type EventTime = {
  // 'utc' when the input carried Z or an offset, 'local' for a wall-clock time
  kind: 'utc' | 'local';
  // Google's stamp: YYYYMMDDTHHMMSSZ (utc) or YYYYMMDDTHHMMSS (local)
  stamp: string;
  // Orders two times of the same kind
  ms: number;
  // Calendar day of the stamp, YYYYMMDD
  day: string;
};

const TIME_PATTERN =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?(?:\.\d{1,3})?(Z|[+-]\d{2}:?\d{2})?$/;

const pad = (n: number, width = 2) => String(n).padStart(width, '0');

const stampOf = (date: Date) =>
  `${pad(date.getUTCFullYear(), 4)}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}` +
  `T${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}`;

// Reads '2026-12-15T14:00', '2026-12-15T14:00:00-07:00' or '...Z'.
// Returns null when the text is not a real date and time.
export const parseEventTime = (value: unknown): EventTime | null => {
  if (typeof value !== 'string') return null;
  const match = TIME_PATTERN.exec(value.trim());
  if (!match) return null;
  const [year, month, day, hour, minute] = match.slice(1, 6).map(Number);
  const second = match[6] ? Number(match[6]) : 0;
  const zone = match[7];
  if (year < 2000 || year > 2100) return null;
  if (hour > 23 || minute > 59 || second > 59) return null;

  const wall = new Date(Date.UTC(year, month - 1, day, hour, minute, second));
  if (wall.getUTCMonth() !== month - 1 || wall.getUTCDate() !== day) return null;

  if (!zone) {
    const stamp = stampOf(wall);
    return { kind: 'local', stamp, ms: wall.getTime(), day: stamp.slice(0, 8) };
  }

  let offsetMinutes = 0;
  if (zone !== 'Z') {
    const sign = zone[0] === '-' ? -1 : 1;
    const digits = zone.slice(1).replace(':', '');
    const offsetHours = Number(digits.slice(0, 2));
    const offsetMins = Number(digits.slice(2, 4));
    if (offsetHours > 14 || offsetMins > 59) return null;
    offsetMinutes = sign * (offsetHours * 60 + offsetMins);
  }
  const utc = new Date(wall.getTime() - offsetMinutes * 60 * 1000);
  const stamp = `${stampOf(utc)}Z`;
  return { kind: 'utc', stamp, ms: utc.getTime(), day: stamp.slice(0, 8) };
};

// Same wording as the app: notes, then the link, then the sub-items.
export const buildDescription = (task: CalendarTask): string => {
  let description = '';
  if (task.notes) {
    description += task.notes;
  }
  if (task.url) {
    if (description) description += '\n\n';
    description += `Link: ${task.url}`;
  }
  if (task.subItems && task.subItems.length > 0) {
    if (description) description += '\n\n';
    description += 'Sub-tasks:\n';
    task.subItems.forEach((sub) => {
      description += `${sub.completed ? '✓' : '○'} ${sub.text}\n`;
    });
  }
  return description;
};

// Repeat rule for a repeating to-do, ending one year after the event day (as
// the app does). `until` is already formatted for the rule.
export const buildRecurrenceRule = (task: CalendarTask, until: string): string | null => {
  if (!task.recurring || !task.repeatFrequency) return null;

  switch (task.repeatFrequency) {
    case 'daily':
      return `RRULE:FREQ=DAILY;UNTIL=${until}`;
    case 'every-other-day':
      return `RRULE:FREQ=DAILY;INTERVAL=2;UNTIL=${until}`;
    case 'weekdays':
      return `RRULE:FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR;UNTIL=${until}`;
    case 'weekly':
      return `RRULE:FREQ=WEEKLY;UNTIL=${until}`;
    case 'bi-weekly':
      return `RRULE:FREQ=WEEKLY;INTERVAL=2;UNTIL=${until}`;
    case 'monthly':
      return `RRULE:FREQ=MONTHLY;UNTIL=${until}`;
    case 'first-of-month':
      return `RRULE:FREQ=MONTHLY;BYMONTHDAY=1;UNTIL=${until}`;
    default: {
      const custom = parseCustomFrequency(task.repeatFrequency);
      if (!custom) return null;
      if (custom.kind === 'interval') {
        const freq = { days: 'DAILY', weeks: 'WEEKLY', months: 'MONTHLY', years: 'YEARLY' }[
          custom.unit
        ];
        return `RRULE:FREQ=${freq};INTERVAL=${custom.n};UNTIL=${until}`;
      }
      return `RRULE:FREQ=WEEKLY;BYDAY=${dayCodes(custom.days)};UNTIL=${until}`;
    }
  }
};

// One year after a YYYYMMDD day, as the end of the repeat rule for a timed
// event (a UTC date-time, which the calendar format asks for there).
const untilOneYearAfter = (day: string): string => {
  const date = new Date(
    Date.UTC(Number(day.slice(0, 4)) + 1, Number(day.slice(4, 6)) - 1, Number(day.slice(6, 8)))
  );
  return `${pad(date.getUTCFullYear(), 4)}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}T235959Z`;
};

// Longest link handed back. Past this the description is shortened.
const MAX_LINK_LENGTH = 6000;

export const buildCalendarLink = (input: {
  task: CalendarTask;
  start: EventTime;
  end: EventTime;
  guests: string[];
  timeZone: string;
}): { url: string; recurrence: string | null } => {
  const { task, start, end, guests, timeZone } = input;
  const recurrence = buildRecurrenceRule(task, untilOneYearAfter(start.day));

  const build = (details: string) => {
    const params = new URLSearchParams({
      action: 'TEMPLATE',
      text: task.text,
      dates: `${start.stamp}/${end.stamp}`,
      details,
    });
    // A wall-clock time needs the zone it is in
    if (start.kind === 'local') params.append('ctz', timeZone);
    if (guests.length > 0) params.append('add', guests.join(','));
    if (recurrence) params.append('recur', recurrence);
    return `https://calendar.google.com/calendar/render?${params.toString()}`;
  };

  let details = buildDescription(task);
  let url = build(details);
  while (url.length > MAX_LINK_LENGTH && details.length > 0) {
    details = `${details.slice(0, Math.max(0, Math.floor(details.length * 0.8) - 1)).trimEnd()}…`;
    if (details === '…') details = '';
    url = build(details);
  }
  return { url, recurrence };
};

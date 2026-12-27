import { getLocalDateString, parseUTCDateAsLocal } from './dates';

// One entry per day: { day: 'YYYY-MM-DD', parts: ['BIS'], note, *_min }.
// A day with parts is a workout. A day with only a note ("Sick") is not.

// What can be trained. The first six are the regular rotation; the app says
// which of those is due. `key` is what the database stores.
export const PARTS = [
  { key: 'BIS', label: 'Bis', rotation: true },
  { key: 'TRIS', label: 'Tris', rotation: true },
  { key: 'DELTS', label: 'Delts', rotation: true },
  { key: 'CHEST', label: 'Chest', rotation: true },
  { key: 'BACK', label: 'Back', rotation: true },
  { key: 'LEGS', label: 'Legs', rotation: true },
  { key: 'ABS', label: 'Abs', rotation: false },
  { key: 'CARDIO', label: 'Cardio', rotation: false },
];

// Optional minutes, matching columns in workout_days
export const EXTRAS = [
  { key: 'cardio_min', label: 'Cardio' },
  { key: 'plunge_min', label: 'Cold plunge' },
  { key: 'sauna_min', label: 'Sauna' },
  { key: 'hang_min', label: 'Hang' },
];

export const MAX_WORKOUT_NOTE = 500;
export const MAX_MINUTES = 999;

export const emptyEntry = (day) => ({
  day,
  parts: [],
  note: '',
  ...Object.fromEntries(EXTRAS.map((x) => [x.key, null])),
});

export const isWorkout = (entry) => !!entry && entry.parts.length > 0;

export const isEmptyEntry = (entry) =>
  entry.parts.length === 0 &&
  !(entry.note || '').trim() &&
  EXTRAS.every((x) => entry[x.key] == null);

// Add or remove a part, keeping the order of PARTS
export const togglePart = (parts, key) =>
  PARTS.map((p) => p.key).filter((k) => (k === key ? !parts.includes(k) : parts.includes(k)));

export const partLabel = (key) => PARTS.find((p) => p.key === key)?.label ?? key;

// '18' -> 18, '3.5' -> 3.5; blank, zero or anything unusable -> null
export const parseMinutes = (text) => {
  const n = Number(String(text).trim());
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.min(Math.round(n * 10) / 10, MAX_MINUTES);
};

export const daysBetween = (from, to) =>
  Math.round((parseUTCDateAsLocal(to) - parseUTCDateAsLocal(from)) / (1000 * 60 * 60 * 24));

// Part -> the last day it was trained, up to and including `upTo`
export const lastTrained = (entries, upTo) => {
  const last = {};
  for (const e of entries) {
    if (e.day > upTo) continue;
    for (const part of e.parts) if (!last[part] || e.day > last[part]) last[part] = e.day;
  }
  return last;
};

// The rotation part left longest before `day`. Null when `day` already has a
// workout, or when nothing has been logged yet.
export const duePart = (entries, day) => {
  if (entries.some((e) => e.day === day && isWorkout(e))) return null;
  const last = lastTrained(entries, day);
  const rotation = PARTS.filter((p) => p.rotation);
  if (!rotation.some((p) => last[p.key])) return null;
  return rotation.reduce((a, b) => ((last[b.key] || '') < (last[a.key] || '') ? b : a)).key;
};

export const formatSince = (from, to) => {
  if (!from) return 'not yet';
  const n = daysBetween(from, to);
  if (n === 0) return 'today';
  return n === 1 ? '1 day ago' : `${n} days ago`;
};

// The weeks of a month, Sunday first; null pads the first and last week
export const monthGrid = (year, month) => {
  const cells = Array(new Date(year, month, 1).getDay()).fill(null);
  const count = new Date(year, month + 1, 0).getDate();
  for (let d = 1; d <= count; d++) cells.push(getLocalDateString(new Date(year, month, d)));
  while (cells.length % 7) cells.push(null);
  return cells;
};

// Workout days in a year and how often each part came up. With `through`
// ('MM-DD') only days up to that point of the year count.
export const yearSummary = (entries, year, through = '12-31') => {
  const counts = Object.fromEntries(PARTS.map((p) => [p.key, 0]));
  let days = 0;
  for (const e of entries) {
    if (!isWorkout(e) || e.day.slice(0, 4) !== String(year) || e.day.slice(5) > through) continue;
    days += 1;
    for (const part of e.parts) counts[part] = (counts[part] || 0) + 1;
  }
  return { days, counts };
};

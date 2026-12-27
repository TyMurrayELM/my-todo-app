import { getLocalDateString, parseUTCDateAsLocal } from './dates';

// One entry per day: { day: 'YYYY-MM-DD', parts: ['BIS'], done, note, *_min,
// cardio_type }. A day with parts is a workout, picked at first and counted
// once `done`. A day with only a note ("Sick") is not a workout.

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

// Optional minutes, matching columns in workout_days. Cardio's sit apart, in
// cardio_min and cardio_type.
export const EXTRAS = [
  { key: 'plunge_min', label: 'Cold plunge' },
  { key: 'sauna_min', label: 'Sauna' },
  { key: 'hang_min', label: 'Hang' },
];

export const MAX_WORKOUT_NOTE = 500;
export const MAX_MINUTES = 999;
export const MAX_CARDIO_TYPE = 40;
const CARDIO_TYPES = ['Bike', 'Run', 'Walk', 'Stairs', 'Row', 'Elliptical'];

export const emptyEntry = (day) => ({
  day,
  parts: [],
  done: false,
  note: '',
  cardio_min: null,
  cardio_type: '',
  ...Object.fromEntries(EXTRAS.map((x) => [x.key, null])),
});

export const isWorkout = (entry) => !!entry && entry.parts.length > 0;
export const isDone = (entry) => isWorkout(entry) && entry.done;

export const isEmptyEntry = (entry) =>
  entry.parts.length === 0 &&
  !(entry.note || '').trim() &&
  !(entry.cardio_type || '').trim() &&
  entry.cardio_min == null &&
  EXTRAS.every((x) => entry[x.key] == null);

// Add or remove a part, keeping the order of PARTS
export const togglePart = (parts, key) =>
  PARTS.map((p) => p.key).filter((k) => (k === key ? !parts.includes(k) : parts.includes(k)));

// What tapping a part changes. A part picked for today is a plan until it is
// marked done; one filled in on an earlier day already happened. Taking
// Cardio off clears its minutes and type with it.
export const partPatch = (entry, key, today) => {
  const parts = togglePart(entry.parts, key);
  const patch = { parts };
  if (parts.length === 0) patch.done = false;
  else if (entry.parts.length === 0) patch.done = entry.day < today;
  if (key === 'CARDIO' && !parts.includes(key)) {
    patch.cardio_min = null;
    patch.cardio_type = '';
  }
  return patch;
};

// Types to offer for cardio: those used before, most used first, then the
// usual ones
export const cardioTypes = (entries, limit = 8) => {
  const used = new Map();
  for (const e of entries) {
    const name = isDone(e) && (e.cardio_type || '').trim();
    if (!name) continue;
    const key = name.toLowerCase();
    used.set(key, { name: used.get(key)?.name ?? name, n: (used.get(key)?.n ?? 0) + 1 });
  }
  const mine = [...used.values()].sort((a, b) => b.n - a.n).map((t) => t.name);
  return [...mine, ...CARDIO_TYPES.filter((t) => !used.has(t.toLowerCase()))].slice(0, limit);
};

export const partLabel = (key) => PARTS.find((p) => p.key === key)?.label ?? key;

// '18' -> 18, '3.5' -> 3.5; blank, zero or anything unusable -> null
export const parseMinutes = (text) => {
  const n = Number(String(text).trim());
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.min(Math.round(n * 10) / 10, MAX_MINUTES);
};

export const daysBetween = (from, to) =>
  Math.round((parseUTCDateAsLocal(to) - parseUTCDateAsLocal(from)) / (1000 * 60 * 60 * 24));

// Part -> the last day it was done, up to and including `upTo`
export const lastTrained = (entries, upTo) => {
  const last = {};
  for (const e of entries) {
    if (e.day > upTo || !isDone(e)) continue;
    for (const part of e.parts) if (!last[part] || e.day > last[part]) last[part] = e.day;
  }
  return last;
};

// The rotation part whose last day is furthest back. Null with no history.
const longestLeft = (last) => {
  const rotation = PARTS.filter((p) => p.rotation);
  if (!rotation.some((p) => last[p.key])) return null;
  return rotation.reduce((a, b) => ((last[b.key] || '') < (last[a.key] || '') ? b : a)).key;
};

// The rotation part left longest before `day`. Null when `day` already has a
// workout picked, or when nothing has been logged yet.
export const duePart = (entries, day) => {
  if (entries.some((e) => e.day === day && isWorkout(e))) return null;
  return longestLeft(lastTrained(entries, day));
};

export const addDays = (day, by) => {
  const date = parseUTCDateAsLocal(day);
  date.setDate(date.getDate() + by);
  return getLocalDateString(date);
};

// The likely rotation part for the days ahead: day -> part key. Each day takes
// the part left longest, as if the days before it went to plan. Includes today
// while nothing is entered for it. Checked against three years of history, this
// beat guessing from weekdays, and past five days it was no better than chance.
export const projectDays = (entries, today, count = 5) => {
  const last = lastTrained(entries, today);
  const now = entries.find((e) => e.day === today);
  // Picked for today but not done yet: expect it to be
  for (const part of now?.parts ?? []) last[part] = today;
  const likely = {};
  for (let i = now && !isEmptyEntry(now) ? 1 : 0; i <= count; i++) {
    const part = longestLeft(last);
    if (!part) break;
    const day = addDays(today, i);
    likely[day] = part;
    last[part] = day;
  }
  return likely;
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

// Workout days done in a year and how often each part came up. With `through`
// ('MM-DD') only days up to that point of the year count.
export const yearSummary = (entries, year, through = '12-31') => {
  const counts = Object.fromEntries(PARTS.map((p) => [p.key, 0]));
  let days = 0;
  for (const e of entries) {
    if (!isDone(e) || e.day.slice(0, 4) !== String(year) || e.day.slice(5) > through) continue;
    days += 1;
    for (const part of e.parts) counts[part] = (counts[part] || 0) + 1;
  }
  return { days, counts };
};

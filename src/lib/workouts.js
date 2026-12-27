import { getLocalDateString, parseUTCDateAsLocal } from './dates';

// One entry per day: { day: 'YYYY-MM-DD', parts: ['BIS'], done, note, details,
// *_min }. A day with parts is a workout, picked at first and counted once
// `done`. A day with only a note ("Sick") is not a workout. `details` holds
// minutes and kind by part: { CARDIO: { min: 15, type: 'Incline Walk' } }.
//
// What a part can be is each person's own list of types: { key, label,
// in_rotation, track_details, choices, hidden }, in the order they want. `key` is what
// a day stores and never changes, so renaming a type keeps its workouts.

export const MAX_TYPES = 20;
export const MAX_TYPE_LABEL = 24;
export const MAX_CHOICES = 20;
export const MAX_DETAIL_TYPE = 40;
const CARDIO_TYPES = ['Bike', 'Run', 'Walk', 'Stairs', 'Row', 'Elliptical'];

// Offered as one-tap additions when editing the list
export const COMMON_TYPES = [
  'Upper body',
  'Lower body',
  'Core',
  'Cardio',
  'Yoga',
  'Pilates',
  'Barre',
  'Strength',
  'HIIT',
  'Cycling',
  'Run',
  'Walk',
  'Stretching',
];

export const hasLabel = (types, label) =>
  types.some((t) => t.label.trim().toLowerCase() === label.trim().toLowerCase());

// Add a type with a key of its own. `taken` are keys past workouts use, which
// a new type must not pick up.
export const addType = (types, label, taken = new Set()) => {
  const name = label.trim().slice(0, MAX_TYPE_LABEL);
  if (!name || hasLabel(types, name) || types.length >= MAX_TYPES) return types;
  const base =
    name
      .toUpperCase()
      .replace(/[^\p{L}\p{N}]+/gu, '_')
      .replace(/^_|_$/g, '') || 'TYPE';
  let key = base;
  for (let n = 2; taken.has(key) || types.some((t) => t.key === key); n++) key = `${base}_${n}`;
  return [
    ...types,
    {
      key,
      label: name,
      in_rotation: false,
      track_details: key === 'CARDIO',
      choices: key === 'CARDIO' ? CARDIO_TYPES : [],
      hidden: false,
    },
  ];
};

// 'Bike, Hike,, bike' -> ['Bike', 'Hike']
export const parseChoices = (text) => {
  const list = [];
  for (const part of text.split(',')) {
    const name = part.trim().slice(0, MAX_DETAIL_TYPE).trim();
    if (name && !list.some((c) => c.toLowerCase() === name.toLowerCase())) list.push(name);
  }
  return list.slice(0, MAX_CHOICES);
};

// What a new person's list starts with, before they change it
export const starterTypes = () =>
  ['Upper body', 'Lower body', 'Core', 'Cardio', 'Yoga'].reduce((list, l) => addType(list, l), []);

// Why a list can't be saved, or null
export const typesProblem = (types) => {
  if (!types.some((t) => !t.hidden)) return 'Keep at least one type.';
  if (types.some((t) => !t.label.trim())) return 'Every type needs a name.';
  const names = types.map((t) => t.label.trim().toLowerCase());
  if (new Set(names).size < names.length) return 'Two types have the same name.';
  return null;
};

// Optional minutes, matching columns in workout_days
export const EXTRAS = [
  { key: 'plunge_min', label: 'Cold plunge' },
  { key: 'sauna_min', label: 'Sauna' },
  { key: 'hang_min', label: 'Hang' },
];

export const MAX_WORKOUT_NOTE = 500;
export const MAX_MINUTES = 999;

export const emptyEntry = (day) => ({
  day,
  parts: [],
  done: false,
  note: '',
  details: {},
  ...Object.fromEntries(EXTRAS.map((x) => [x.key, null])),
});

export const isWorkout = (entry) => !!entry && entry.parts.length > 0;
export const isDone = (entry) => isWorkout(entry) && entry.done;

export const isEmptyEntry = (entry) =>
  entry.parts.length === 0 &&
  !(entry.note || '').trim() &&
  Object.keys(entry.details).length === 0 &&
  EXTRAS.every((x) => entry[x.key] == null);

// Minutes and kind logged for one part of a day
export const detailOf = (entry, key) => entry.details[key] || { min: null, type: '' };

// A day's details with one part's changed; a part left with nothing drops out
export const withDetail = (entry, key, patch) => {
  const { [key]: old, ...rest } = entry.details;
  const next = { min: null, type: '', ...old, ...patch };
  return next.min == null && !next.type.trim() ? rest : { ...rest, [key]: next };
};

// '15 min · Incline Walk', or '' with nothing entered
export const detailText = (entry, key) => {
  const { min, type } = detailOf(entry, key);
  return [min && `${min} min`, type.trim()].filter(Boolean).join(' · ');
};

// A database row as an entry, and back. Cardio's minutes and type used to have
// columns of their own; they are read into `details`, and cleared once saved.
export const fromRow = ({ cardio_min, cardio_type, ...row }) => {
  const entry = { ...row, note: row.note || '', details: row.details || {} };
  if (!entry.details.CARDIO && (cardio_min != null || cardio_type)) {
    entry.details = {
      ...entry.details,
      CARDIO: { min: cardio_min ?? null, type: cardio_type || '' },
    };
  }
  return entry;
};
export const toRow = (entry) => ({
  ...entry,
  note: entry.note.trim() || null,
  details: Object.fromEntries(
    Object.entries(entry.details).map(([key, d]) => [key, { ...d, type: d.type.trim() }])
  ),
  cardio_min: null,
  cardio_type: null,
});

// Add or remove a part, in the order of the list. A part no longer on the
// list stays put, at the end.
export const togglePart = (parts, key, types) => {
  const next = parts.includes(key) ? parts.filter((k) => k !== key) : [...parts, key];
  const place = (k) => {
    const i = types.findIndex((t) => t.key === k);
    return i < 0 ? types.length : i;
  };
  return next.sort((a, b) => place(a) - place(b));
};

// What tapping a part changes. A part picked for today is a plan until it is
// marked done; one filled in on an earlier day already happened. Taking a
// part off clears its minutes and kind with it.
export const partPatch = (entry, key, today, types) => {
  const parts = togglePart(entry.parts, key, types);
  const patch = { parts };
  if (parts.length === 0) patch.done = false;
  else if (entry.parts.length === 0) patch.done = entry.day < today;
  if (!parts.includes(key) && entry.details[key]) {
    patch.details = withDetail(entry, key, { min: null, type: '' });
  }
  return patch;
};

// Kinds to offer for a part: the type's own choices, then a few others that
// were typed in before, most used first
export const detailTypes = (entries, key, choices = [], extra = 6) => {
  const used = new Map();
  for (const e of entries) {
    const name = isDone(e) && detailOf(e, key).type.trim();
    if (!name) continue;
    const id = name.toLowerCase();
    if (choices.some((c) => c.toLowerCase() === id)) continue;
    used.set(id, { name: used.get(id)?.name ?? name, n: (used.get(id)?.n ?? 0) + 1 });
  }
  const others = [...used.values()].sort((a, b) => b.n - a.n).map((t) => t.name);
  return [...choices, ...others.slice(0, extra)];
};

export const partLabel = (key, types) => types.find((t) => t.key === key)?.label ?? key;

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

// The rotation part whose last day is furthest back. Null with no history, or
// with fewer than two parts in rotation: then there is nothing to suggest.
const longestLeft = (last, types) => {
  const rotation = types.filter((t) => t.in_rotation && !t.hidden);
  if (rotation.length < 2 || !rotation.some((t) => last[t.key])) return null;
  return rotation.reduce((a, b) => ((last[b.key] || '') < (last[a.key] || '') ? b : a)).key;
};

// The rotation part left longest before `day`. Null when `day` already has a
// workout picked, or when nothing has been logged yet.
export const duePart = (entries, day, types) => {
  if (entries.some((e) => e.day === day && isWorkout(e))) return null;
  return longestLeft(lastTrained(entries, day), types);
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
export const projectDays = (entries, today, types, count = 5) => {
  const last = lastTrained(entries, today);
  const now = entries.find((e) => e.day === today);
  // Picked for today but not done yet: expect it to be
  for (const part of now?.parts ?? []) last[part] = today;
  const likely = {};
  for (let i = now && !isEmptyEntry(now) ? 1 : 0; i <= count; i++) {
    const part = longestLeft(last, types);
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
  const counts = {};
  let days = 0;
  for (const e of entries) {
    if (!isDone(e) || e.day.slice(0, 4) !== String(year) || e.day.slice(5) > through) continue;
    days += 1;
    for (const part of e.parts) counts[part] = (counts[part] || 0) + 1;
  }
  return { days, counts };
};

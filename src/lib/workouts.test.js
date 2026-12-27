import { describe, it, expect } from 'vitest';
import {
  emptyEntry,
  isWorkout,
  isDone,
  isEmptyEntry,
  togglePart,
  partPatch,
  cardioTypes,
  parseMinutes,
  daysBetween,
  lastTrained,
  duePart,
  projectDays,
  formatSince,
  monthGrid,
  yearSummary,
} from './workouts';

const entry = (day, ...parts) => ({ ...emptyEntry(day), parts, done: true });
const week = [
  entry('2026-12-20', 'LEGS'),
  entry('2026-12-21', 'BIS'),
  entry('2026-12-22', 'DELTS'),
  entry('2026-12-24', 'CHEST'),
  entry('2026-12-19', 'BACK'),
  entry('2026-12-18', 'TRIS'),
];

describe('entries', () => {
  it('counts a day as a workout only when something was trained', () => {
    expect(isWorkout(entry('2026-12-20', 'LEGS'))).toBe(true);
    expect(isWorkout({ ...emptyEntry('2026-12-20'), note: 'Sick' })).toBe(false);
    expect(isWorkout(undefined)).toBe(false);
  });

  it('is empty only with no parts, note or minutes', () => {
    expect(isEmptyEntry(emptyEntry('2026-12-20'))).toBe(true);
    expect(isEmptyEntry({ ...emptyEntry('2026-12-20'), note: '  ' })).toBe(true);
    expect(isEmptyEntry({ ...emptyEntry('2026-12-20'), note: 'Sick' })).toBe(false);
    expect(isEmptyEntry({ ...emptyEntry('2026-12-20'), sauna_min: 11 })).toBe(false);
  });

  it('toggles parts and keeps a steady order', () => {
    expect(togglePart(['TRIS'], 'BIS')).toEqual(['BIS', 'TRIS']);
    expect(togglePart(['BIS', 'TRIS'], 'BIS')).toEqual(['TRIS']);
  });

  it('is a plan until marked done, except on earlier days', () => {
    const today = '2026-12-26';
    expect(partPatch(emptyEntry(today), 'TRIS', today)).toEqual({ parts: ['TRIS'], done: false });
    expect(partPatch(emptyEntry('2026-12-25'), 'TRIS', today).done).toBe(true);
    // adding to a day that is already done leaves it done
    expect(partPatch(entry(today, 'TRIS'), 'CARDIO', today)).toEqual({ parts: ['TRIS', 'CARDIO'] });
    expect(partPatch(entry(today, 'TRIS'), 'TRIS', today)).toEqual({ parts: [], done: false });
  });

  it('clears cardio details when Cardio is taken off', () => {
    const e = { ...entry('2026-12-26', 'TRIS', 'CARDIO'), cardio_min: 30, cardio_type: 'Bike' };
    expect(partPatch(e, 'CARDIO', '2026-12-26')).toEqual({
      parts: ['TRIS'],
      cardio_min: null,
      cardio_type: '',
    });
  });

  it('offers cardio types used before first, without repeats', () => {
    const cardio = (day, type) => ({ ...entry(day, 'CARDIO'), cardio_type: type });
    const list = cardioTypes([
      cardio('2026-12-01', 'Swim'),
      cardio('2026-12-02', 'Run'),
      cardio('2026-12-03', 'run'),
    ]);
    expect(list.slice(0, 3)).toEqual(['Run', 'Swim', 'Bike']);
    expect(new Set(list.map((t) => t.toLowerCase())).size).toBe(list.length);
  });

  it('reads minutes', () => {
    expect(parseMinutes('3.5')).toBe(3.5);
    expect(parseMinutes(' 18 ')).toBe(18);
    expect(parseMinutes('5000')).toBe(999);
    for (const bad of ['', '0', '-4', 'abc', '.']) expect(parseMinutes(bad)).toBe(null);
  });
});

describe('rotation', () => {
  it('finds when each part was last trained, ignoring later days', () => {
    const entries = [...week, entry('2026-12-26', 'LEGS')];
    expect(lastTrained(entries, '2026-12-26').LEGS).toBe('2026-12-26');
    expect(lastTrained(entries, '2026-12-25').LEGS).toBe('2026-12-20');
  });

  it('does not count a workout that was only picked', () => {
    const planned = { ...entry('2026-12-26', 'TRIS'), done: false };
    expect(isDone(planned)).toBe(false);
    expect(lastTrained([...week, planned], '2026-12-26').TRIS).toBe('2026-12-18');
    expect(duePart([...week, planned], '2026-12-26')).toBe(null);
    expect(duePart([...week, planned], '2026-12-27')).toBe('TRIS');
    expect(yearSummary([planned], 2026).days).toBe(0);
  });

  it('suggests the part left longest', () => {
    expect(duePart(week, '2026-12-26')).toBe('TRIS');
  });

  it('projects the days ahead, today included until something is entered', () => {
    expect(projectDays(week, '2026-12-26')).toEqual({
      '2026-12-26': 'TRIS',
      '2026-12-27': 'BACK',
      '2026-12-28': 'LEGS',
      '2026-12-29': 'BIS',
      '2026-12-30': 'DELTS',
      '2026-12-31': 'CHEST',
    });
    expect(projectDays([], '2026-12-26')).toEqual({});
  });

  it('projects from what today holds: a plan counts, a sick day moves on', () => {
    const planned = { ...entry('2026-12-26', 'BACK'), done: false };
    expect(projectDays([...week, planned], '2026-12-26', 2)).toEqual({
      '2026-12-27': 'TRIS',
      '2026-12-28': 'LEGS',
    });
    const sick = { ...emptyEntry('2026-12-26'), note: 'Sick' };
    expect(projectDays([...week, sick], '2026-12-26', 1)).toEqual({ '2026-12-27': 'TRIS' });
  });

  it('puts a part never trained first', () => {
    expect(duePart([entry('2026-12-20', 'BIS')], '2026-12-21')).toBe('TRIS');
  });

  it('suggests nothing once the day is logged, or with no history', () => {
    expect(duePart([...week, entry('2026-12-26', 'ABS')], '2026-12-26')).toBe(null);
    expect(duePart([], '2026-12-26')).toBe(null);
  });

  it('describes the gap, across a clock change too', () => {
    expect(formatSince(undefined, '2026-12-26')).toBe('not yet');
    expect(formatSince('2026-12-26', '2026-12-26')).toBe('today');
    expect(formatSince('2026-12-25', '2026-12-26')).toBe('1 day ago');
    expect(daysBetween('2026-03-01', '2026-03-31')).toBe(30);
  });
});

describe('calendar and totals', () => {
  it('lays a month out in whole weeks from Sunday', () => {
    const cells = monthGrid(2026, 11); // December 2026 starts on a Tuesday
    expect(cells.slice(0, 3)).toEqual([null, null, '2026-12-01']);
    expect(cells.length % 7).toBe(0);
    expect(cells.filter(Boolean)).toHaveLength(31);
  });

  it('totals a year, optionally only up to a point in it', () => {
    const entries = [
      entry('2025-03-01', 'BIS', 'TRIS'),
      entry('2025-11-01', 'BIS'),
      { ...emptyEntry('2025-03-02'), note: 'Sick' },
      entry('2026-01-01', 'LEGS'),
    ];
    expect(yearSummary(entries, 2025).days).toBe(2);
    expect(yearSummary(entries, 2025).counts.BIS).toBe(2);
    expect(yearSummary(entries, 2025, '06-30').days).toBe(1);
  });
});

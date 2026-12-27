import { describe, it, expect } from 'vitest';
import {
  emptyEntry,
  isWorkout,
  isEmptyEntry,
  togglePart,
  parseMinutes,
  daysBetween,
  lastTrained,
  duePart,
  formatSince,
  monthGrid,
  yearSummary,
} from './workouts';

const entry = (day, ...parts) => ({ ...emptyEntry(day), parts });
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

  it('suggests the part left longest', () => {
    expect(duePart(week, '2026-12-26')).toBe('TRIS');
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

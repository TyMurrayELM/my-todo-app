import { describe, it, expect } from 'vitest';
import {
  ROLLOVER_START,
  carriedFrom,
  formatCarriedFrom,
  rolloverPlan,
  rolloverUpdates,
} from './rollover';

describe('rolloverPlan', () => {
  it('moves everything open since the start day onto today', () => {
    expect(rolloverPlan(new Date(2026, 11, 25, 8))).toEqual({
      from: ROLLOVER_START,
      before: '2026-12-25',
      values: { day: 'FRIDAY', actual_date: '2026-12-25T12:00:00.000Z' },
    });
  });

  it('goes by the local day, right up to midnight', () => {
    expect(rolloverPlan(new Date(2026, 11, 25, 23, 59)).before).toBe('2026-12-25');
    expect(rolloverPlan(new Date(2026, 11, 26, 0, 1)).before).toBe('2026-12-26');
  });

  it('still reaches back to the start day after a long time away', () => {
    const plan = rolloverPlan(new Date(2027, 1, 1));
    expect(plan.from).toBe(ROLLOVER_START);
    expect(plan.values.day).toBe('MONDAY');
  });

  it('has nothing to move on or before the start day', () => {
    expect(rolloverPlan(new Date(2026, 11, 18))).toBe(null);
    expect(rolloverPlan(new Date(2026, 11, 1))).toBe(null);
  });
});

describe('rolloverUpdates', () => {
  const plan = rolloverPlan(new Date(2026, 11, 25));
  const row = (id, date, extra) => ({ id, actual_date: `${date}T12:00:00+00:00`, ...extra });

  it('notes the day each to-do came from, one update a day', () => {
    const rows = [
      row('a', '2026-12-24', { rolled_from: null }),
      row('b', '2026-12-20', { rolled_from: null }),
      row('c', '2026-12-24', { rolled_from: null }),
    ];
    expect(rolloverUpdates(rows, plan)).toEqual([
      { ids: ['a', 'c'], values: { ...plan.values, rolled_from: '2026-12-24' } },
      { ids: ['b'], values: { ...plan.values, rolled_from: '2026-12-20' } },
    ]);
  });

  it('keeps the first day when a to-do is carried again', () => {
    const rows = [row('a', '2026-12-24', { rolled_from: '2026-12-20' })];
    expect(rolloverUpdates(rows, plan)).toEqual([{ ids: ['a'], values: plan.values }]);
  });

  it('only moves them while the database has no such column', () => {
    expect(rolloverUpdates([row('a', '2026-12-24')], plan)).toEqual([
      { ids: ['a'], values: plan.values },
    ]);
  });

  it('has nothing to write when nothing is open', () => {
    expect(rolloverUpdates([], plan)).toEqual([]);
  });
});

describe('carriedFrom', () => {
  const at = (actual_date, rolled_from) => carriedFrom({ actual_date, rolled_from });
  it('is the earlier day, and nothing when there is none or it was put back', () => {
    expect(at('2026-12-25T12:00:00Z', '2026-12-24')).toBe('2026-12-24');
    expect(at('2026-12-24T12:00:00Z', '2026-12-24')).toBe(null);
    expect(at('2026-12-25T12:00:00Z', null)).toBe(null);
    expect(at('2026-12-25T12:00:00Z', undefined)).toBe(null);
  });
  it('reads as a short date, with the year only when it differs', () => {
    expect(formatCarriedFrom('2026-12-24', new Date(2026, 11, 25))).toBe('Dec 24');
    expect(formatCarriedFrom('2026-12-24', new Date(2027, 0, 2))).toBe('Dec 24, 2026');
  });
});

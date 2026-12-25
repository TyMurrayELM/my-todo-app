import { describe, it, expect } from 'vitest';
import { ROLLOVER_START, rolloverPlan } from './rollover';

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

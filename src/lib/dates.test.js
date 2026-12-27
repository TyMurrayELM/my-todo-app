import { describe, it, expect } from 'vitest';
import {
  shouldShowOnDate,
  computeMoveTargetDate,
  DAY_NAMES,
  getLocalDateString,
  formatDate,
} from './dates';

const task = (frequency, actualDate) => ({
  recurring: true,
  repeat_frequency: frequency,
  actual_date: actualDate,
});

describe('shouldShowOnDate', () => {
  describe('guards', () => {
    it('returns false for non-recurring tasks', () => {
      expect(
        shouldShowOnDate(
          { recurring: false, repeat_frequency: 'daily', actual_date: '2024-06-15' },
          new Date(2024, 5, 15)
        )
      ).toBe(false);
    });

    it('returns false when repeat_frequency is missing', () => {
      expect(
        shouldShowOnDate({ recurring: true, actual_date: '2024-06-15' }, new Date(2024, 5, 15))
      ).toBe(false);
    });

    it('returns false for dates before the start date', () => {
      expect(shouldShowOnDate(task('daily', '2024-06-15'), new Date(2024, 5, 14))).toBe(false);
    });

    it('returns false for unknown frequency', () => {
      expect(
        shouldShowOnDate(
          { recurring: true, repeat_frequency: 'yearly', actual_date: '2024-06-15' },
          new Date(2025, 5, 15)
        )
      ).toBe(false);
    });
  });

  describe('daily', () => {
    const t = task('daily', '2024-06-15');
    it('shows on start date', () => {
      expect(shouldShowOnDate(t, new Date(2024, 5, 15))).toBe(true);
    });
    it('shows the day after', () => {
      expect(shouldShowOnDate(t, new Date(2024, 5, 16))).toBe(true);
    });
    it('shows a week later', () => {
      expect(shouldShowOnDate(t, new Date(2024, 5, 22))).toBe(true);
    });
  });

  describe('every-other-day', () => {
    const t = task('every-other-day', '2024-06-15');
    it('shows on start date (day 0)', () => {
      expect(shouldShowOnDate(t, new Date(2024, 5, 15))).toBe(true);
    });
    it('does not show on day 1', () => {
      expect(shouldShowOnDate(t, new Date(2024, 5, 16))).toBe(false);
    });
    it('shows on day 2', () => {
      expect(shouldShowOnDate(t, new Date(2024, 5, 17))).toBe(true);
    });
  });

  describe('weekdays', () => {
    // 2024-06-17 is a Monday
    const t = task('weekdays', '2024-06-17');
    it('shows on Monday', () => {
      expect(shouldShowOnDate(t, new Date(2024, 5, 17))).toBe(true);
    });
    it('shows on Friday', () => {
      expect(shouldShowOnDate(t, new Date(2024, 5, 21))).toBe(true);
    });
    it('does not show on Saturday', () => {
      expect(shouldShowOnDate(t, new Date(2024, 5, 22))).toBe(false);
    });
    it('does not show on Sunday', () => {
      expect(shouldShowOnDate(t, new Date(2024, 5, 23))).toBe(false);
    });
  });

  describe('weekly', () => {
    const t = task('weekly', '2024-06-15');
    it('shows on start date', () => {
      expect(shouldShowOnDate(t, new Date(2024, 5, 15))).toBe(true);
    });
    it('shows exactly 7 days later', () => {
      expect(shouldShowOnDate(t, new Date(2024, 5, 22))).toBe(true);
    });
    it('does not show 6 days later', () => {
      expect(shouldShowOnDate(t, new Date(2024, 5, 21))).toBe(false);
    });
  });

  describe('bi-weekly', () => {
    const t = task('bi-weekly', '2024-06-15');
    it('shows on start date', () => {
      expect(shouldShowOnDate(t, new Date(2024, 5, 15))).toBe(true);
    });
    it('shows 14 days later', () => {
      expect(shouldShowOnDate(t, new Date(2024, 5, 29))).toBe(true);
    });
    it('does not show 7 days later', () => {
      expect(shouldShowOnDate(t, new Date(2024, 5, 22))).toBe(false);
    });
  });

  describe('monthly', () => {
    it('shows on the same day next month', () => {
      expect(shouldShowOnDate(task('monthly', '2024-06-15'), new Date(2024, 6, 15))).toBe(true);
    });
    it('clamps Jan 31 -> Feb 29 in a leap year', () => {
      expect(shouldShowOnDate(task('monthly', '2024-01-31'), new Date(2024, 1, 29))).toBe(true);
    });
    it('clamps Jan 31 -> Feb 28 in a non-leap year', () => {
      expect(shouldShowOnDate(task('monthly', '2023-01-31'), new Date(2023, 1, 28))).toBe(true);
    });
    it('shows on Mar 31 for a Jan 31 task (no clamp needed)', () => {
      expect(shouldShowOnDate(task('monthly', '2024-01-31'), new Date(2024, 2, 31))).toBe(true);
    });
    it('does not show on the wrong day', () => {
      expect(shouldShowOnDate(task('monthly', '2024-06-15'), new Date(2024, 6, 14))).toBe(false);
    });
  });

  describe('first-of-month', () => {
    const t = task('first-of-month', '2024-06-01');
    it('shows on the 1st', () => {
      expect(shouldShowOnDate(t, new Date(2024, 6, 1))).toBe(true);
    });
    it('does not show on the 2nd', () => {
      expect(shouldShowOnDate(t, new Date(2024, 6, 2))).toBe(false);
    });
  });

  describe('custom interval (every:N:unit)', () => {
    const t = task('every:3:days', '2024-06-15');
    it('shows on start date (day 0)', () => {
      expect(shouldShowOnDate(t, new Date(2024, 5, 15))).toBe(true);
    });
    it('does not show on days 1-2', () => {
      expect(shouldShowOnDate(t, new Date(2024, 5, 16))).toBe(false);
      expect(shouldShowOnDate(t, new Date(2024, 5, 17))).toBe(false);
    });
    it('shows on day 3', () => {
      expect(shouldShowOnDate(t, new Date(2024, 5, 18))).toBe(true);
    });

    it('every:6:weeks shows 42 days out but not 7 days out', () => {
      const w = task('every:6:weeks', '2024-06-15');
      expect(shouldShowOnDate(w, new Date(2024, 5, 15))).toBe(true);
      expect(shouldShowOnDate(w, new Date(2024, 5, 22))).toBe(false);
      expect(shouldShowOnDate(w, new Date(2024, 6, 27))).toBe(true); // +42 days
    });

    it('rejects malformed intervals', () => {
      expect(shouldShowOnDate(task('every:0:days', '2024-06-15'), new Date(2024, 5, 15))).toBe(
        false
      );
      expect(
        shouldShowOnDate(task('every:2:fortnights', '2024-06-15'), new Date(2024, 5, 15))
      ).toBe(false);
    });
  });

  describe('custom monthly (every:N:months)', () => {
    const q = task('every:3:months', '2024-06-15');
    it('shows every 3 months on the same day', () => {
      expect(shouldShowOnDate(q, new Date(2024, 5, 15))).toBe(true);
      expect(shouldShowOnDate(q, new Date(2024, 8, 15))).toBe(true);
      expect(shouldShowOnDate(q, new Date(2024, 11, 15))).toBe(true);
      expect(shouldShowOnDate(q, new Date(2025, 2, 15))).toBe(true);
    });
    it('skips the months in between and other days', () => {
      expect(shouldShowOnDate(q, new Date(2024, 6, 15))).toBe(false);
      expect(shouldShowOnDate(q, new Date(2024, 7, 15))).toBe(false);
      expect(shouldShowOnDate(q, new Date(2024, 8, 16))).toBe(false);
      expect(shouldShowOnDate(q, new Date(2024, 2, 15))).toBe(false); // before start
    });
    it('a 31st anchor clamps to the last day of shorter months', () => {
      const end = task('every:3:months', '2024-01-31');
      expect(shouldShowOnDate(end, new Date(2024, 3, 30))).toBe(true); // Apr 30
      expect(shouldShowOnDate(end, new Date(2024, 6, 31))).toBe(true); // Jul 31
      expect(shouldShowOnDate(end, new Date(2024, 6, 30))).toBe(false);
    });
  });

  describe('custom yearly (every:N:years)', () => {
    const bday = task('every:1:years', '2024-06-15');
    it('shows on the anchor date and next anniversary', () => {
      expect(shouldShowOnDate(bday, new Date(2024, 5, 15))).toBe(true);
      expect(shouldShowOnDate(bday, new Date(2025, 5, 15))).toBe(true);
    });
    it('does not show a day off or a month off', () => {
      expect(shouldShowOnDate(bday, new Date(2025, 5, 14))).toBe(false);
      expect(shouldShowOnDate(bday, new Date(2025, 5, 16))).toBe(false);
      expect(shouldShowOnDate(bday, new Date(2025, 6, 15))).toBe(false);
    });
    it('calendar-aware across leap years (no 365-day drift)', () => {
      // 2024 is a leap year: day-count math would land on Jun 14, 2025
      expect(shouldShowOnDate(bday, new Date(2025, 5, 15))).toBe(true);
      expect(shouldShowOnDate(bday, new Date(2026, 5, 15))).toBe(true);
    });
    it('every:2:years skips odd anniversaries', () => {
      const biennial = task('every:2:years', '2024-06-15');
      expect(shouldShowOnDate(biennial, new Date(2025, 5, 15))).toBe(false);
      expect(shouldShowOnDate(biennial, new Date(2026, 5, 15))).toBe(true);
    });
    it('Feb 29 anchor clamps to Feb 28 in non-leap years', () => {
      const leapling = task('every:1:years', '2024-02-29');
      expect(shouldShowOnDate(leapling, new Date(2025, 1, 28))).toBe(true);
      expect(shouldShowOnDate(leapling, new Date(2025, 2, 1))).toBe(false);
      expect(shouldShowOnDate(leapling, new Date(2028, 1, 29))).toBe(true);
    });
  });

  describe('custom weekdays (days:CODES)', () => {
    // 2024-06-17 is a Monday
    const t = task('days:MO,WE,FR', '2024-06-17');
    it('shows on Monday, Wednesday, Friday', () => {
      expect(shouldShowOnDate(t, new Date(2024, 5, 17))).toBe(true);
      expect(shouldShowOnDate(t, new Date(2024, 5, 19))).toBe(true);
      expect(shouldShowOnDate(t, new Date(2024, 5, 21))).toBe(true);
    });
    it('does not show on Tuesday or the weekend', () => {
      expect(shouldShowOnDate(t, new Date(2024, 5, 18))).toBe(false);
      expect(shouldShowOnDate(t, new Date(2024, 5, 22))).toBe(false);
      expect(shouldShowOnDate(t, new Date(2024, 5, 23))).toBe(false);
    });
    it('does not show before the start date even on a matching weekday', () => {
      expect(shouldShowOnDate(t, new Date(2024, 5, 14))).toBe(false); // prior Friday
    });
    it('rejects malformed day codes', () => {
      expect(shouldShowOnDate(task('days:XX', '2024-06-17'), new Date(2024, 5, 17))).toBe(false);
    });
  });
});

describe('computeMoveTargetDate', () => {
  // 2024-06-17 is a Monday, 2024-06-21 Friday, 2024-06-22 Saturday, 2024-06-23 Sunday
  const monday = new Date(2024, 5, 17);
  const friday = new Date(2024, 5, 21);
  const saturday = new Date(2024, 5, 22);
  const sunday = new Date(2024, 5, 23);

  const result = (moveType, fromDate) =>
    getLocalDateString(computeMoveTargetDate(moveType, fromDate));

  describe('today', () => {
    it('returns the injected today at local midnight, ignoring fromDate', () => {
      const target = computeMoveTargetDate('today', monday, new Date(2024, 5, 19, 15, 30));
      expect(getLocalDateString(target)).toBe('2024-06-19');
      expect(target.getHours()).toBe(0);
    });
  });

  describe('next-day', () => {
    it('moves forward one day', () => {
      expect(result('next-day', monday)).toBe('2024-06-18');
    });
    it('rolls over a month boundary', () => {
      expect(result('next-day', new Date(2024, 5, 30))).toBe('2024-07-01');
    });
  });

  describe('next-week', () => {
    it('moves forward seven days', () => {
      expect(result('next-week', monday)).toBe('2024-06-24');
    });
    it('rolls over a year boundary', () => {
      expect(result('next-week', new Date(2024, 11, 30))).toBe('2025-01-06');
    });
  });

  describe('next-weekday', () => {
    it('Monday moves to Tuesday', () => {
      expect(result('next-weekday', monday)).toBe('2024-06-18');
    });
    it('Friday skips the weekend to Monday', () => {
      expect(result('next-weekday', friday)).toBe('2024-06-24');
    });
    it('Saturday moves to Monday', () => {
      expect(result('next-weekday', saturday)).toBe('2024-06-24');
    });
  });

  describe('custom', () => {
    it('lands on the exact picked date, ignoring fromDate', () => {
      expect(result('custom:2024-07-04', monday)).toBe('2024-07-04');
    });
    it('returns a local-midnight date that maps to the right day name', () => {
      const target = computeMoveTargetDate('custom:2024-06-22', monday);
      expect(DAY_NAMES[target.getDay()]).toBe('SATURDAY');
      expect(target.getHours()).toBe(0);
    });
  });

  describe('next-weekend', () => {
    it('Monday moves to the coming Saturday', () => {
      expect(result('next-weekend', monday)).toBe('2024-06-22');
    });
    it('Sunday moves to the next Saturday, not backward', () => {
      expect(result('next-weekend', sunday)).toBe('2024-06-29');
    });
    it('Saturday moves a full week out', () => {
      expect(result('next-weekend', saturday)).toBe('2024-06-29');
    });
  });

  it('does not mutate the input date', () => {
    const original = new Date(2024, 5, 17);
    computeMoveTargetDate('next-week', original);
    expect(getLocalDateString(original)).toBe('2024-06-17');
  });

  it('maps every target onto the correct day name', () => {
    expect(DAY_NAMES[computeMoveTargetDate('next-weekend', monday).getDay()]).toBe('SATURDAY');
    expect(DAY_NAMES[computeMoveTargetDate('next-weekday', friday).getDay()]).toBe('MONDAY');
  });
});

describe('formatDate', () => {
  it('writes the day the usual American way', () => {
    expect(formatDate(new Date(2026, 11, 27))).toBe('December 27, 2026');
  });
});

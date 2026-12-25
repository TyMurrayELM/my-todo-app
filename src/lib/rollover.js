import {
  DAY_NAMES,
  getISOStringForLocalDate,
  getLocalDateString,
  parseUTCDateAsLocal,
} from './dates';

// Unfinished one-time to-dos follow the owner: when the app loads on a new
// day, any still open from an earlier day move to today. Repeating to-dos, the
// Task Bank and finished to-dos stay where they are.
//
// The first day the move reaches back to. To-dos left open before it (hundreds,
// from before this existed) stay on their old days. A fixed date, not "the last
// seven days", so a to-do is never left behind by two weeks away from the app.
export const ROLLOVER_START = '2026-12-18';

// Which days to move from (`from` up to but not including `before`) and what
// to write on each row; null when there is no such day yet.
export const rolloverPlan = (today = new Date()) => {
  const before = getLocalDateString(today);
  if (before <= ROLLOVER_START) return null;
  return {
    from: ROLLOVER_START,
    before,
    values: {
      day: DAY_NAMES[today.getDay()],
      actual_date: getISOStringForLocalDate(today),
    },
  };
};

// The updates that carry these rows to today: a list of { ids, values }. Each
// keeps the day it was first left open in rolled_from; a row that already has
// one keeps it, however many days it is carried. Rows without the column (its
// SQL not run yet: section 15 of supabase/people.sql) just move.
export const rolloverUpdates = (rows, plan) => {
  const groups = new Map();
  rows.forEach((row) => {
    const firstDay = row.rolled_from === null ? row.actual_date.slice(0, 10) : '';
    groups.set(firstDay, [...(groups.get(firstDay) || []), row.id]);
  });
  return [...groups].map(([firstDay, ids]) => ({
    ids,
    values: firstDay ? { ...plan.values, rolled_from: firstDay } : plan.values,
  }));
};

// The earlier day (YYYY-MM-DD) a one-time to-do was carried from, or null.
// Nothing to say once it has been put back on that day or before it.
export const carriedFrom = (row) => {
  const from = row.rolled_from?.slice(0, 10);
  return from && from < row.actual_date.slice(0, 10) ? from : null;
};

// "Dec 24", with the year once it is not this one: "Dec 24, 2026"
export const formatCarriedFrom = (dateStr, today = new Date()) => {
  const date = parseUTCDateAsLocal(dateStr);
  return date.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    ...(date.getFullYear() !== today.getFullYear() ? { year: 'numeric' } : {}),
  });
};

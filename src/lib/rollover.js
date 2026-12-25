import { DAY_NAMES, getISOStringForLocalDate, getLocalDateString } from './dates';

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

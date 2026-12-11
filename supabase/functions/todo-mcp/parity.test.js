// The Edge Function cannot import the app's files, so lib/ carries its own
// copy of the date, repeat and calendar rules. These tests run both copies
// side by side: if the app's rules change and the copy does not, they fail.

import { describe, it, expect } from 'vitest';
import {
  DAY_NAMES as APP_DAY_NAMES,
  getISOStringForLocalDate,
  getLocalDateString,
  shouldShowOnDate,
} from '../../../src/lib/dates';
import {
  buildIntervalFrequency,
  buildWeekdaysFrequency,
  describeCustomFrequency,
  parseCustomFrequency as appParseCustomFrequency,
} from '../../../src/lib/frequency';
import { createGoogleCalendarUrl } from '../../../src/lib/calendar';
import { groupTodosByDay } from '../../../src/lib/groupTodosByDay';
import {
  MAX_TASK_LENGTH as APP_MAX_TASK,
  MAX_NOTES_LENGTH as APP_MAX_NOTES,
} from '../../../src/lib/constants';
import {
  DAY_NAMES,
  actualDateValue,
  addDays,
  dayNameOf,
  describeRepeat,
  normalizeRepeat,
  occursOn,
  parseCustomFrequency,
  REPEAT_PRESET_IDS,
} from './lib/dates.ts';
import { buildCalendarLink, buildDescription, parseEventTime } from './lib/calendar.ts';
import { MAX_NOTES_LENGTH, MAX_TASK_LENGTH, setRepeat, stopRepeat } from './tools.ts';
import { createFakeDb } from './testing/fakeDb.js';

const FREQUENCIES = [
  'daily',
  'every-other-day',
  'weekdays',
  'weekly',
  'bi-weekly',
  'monthly',
  'first-of-month',
  'every:1:days',
  'every:3:days',
  'every:120:days',
  'every:1:weeks',
  'every:4:weeks',
  'every:1:months',
  'every:3:months',
  'every:1:years',
  'every:2:years',
  'days:MO,WE,FR',
  'days:SA,SU',
  'days:TU',
  // not valid: never shows
  'every:0:days',
  'every:999:days',
  'every:25:months',
  'every:2:fortnights',
  'days:XX',
  'days:',
  'nonsense',
  '',
  null,
];

// Starts that stress month ends, leap days and year ends
const STARTS = ['2026-11-02', '2024-01-31', '2024-02-29', '2025-12-31', '2026-03-08'];

const localDate = (dateString) => {
  const [y, m, d] = dateString.split('-').map(Number);
  return new Date(y, m - 1, d);
};

describe('date rules match the app', () => {
  it('same day names, limits and stored date format', () => {
    expect(DAY_NAMES).toEqual(APP_DAY_NAMES);
    expect(MAX_TASK_LENGTH).toBe(APP_MAX_TASK);
    expect(MAX_NOTES_LENGTH).toBe(APP_MAX_NOTES);
    for (let i = 0; i < 800; i++) {
      const day = addDays('2025-12-20', i);
      const local = localDate(day);
      expect(getLocalDateString(local)).toBe(day);
      expect(actualDateValue(day)).toBe(getISOStringForLocalDate(local));
      expect(dayNameOf(day)).toBe(APP_DAY_NAMES[local.getDay()]);
    }
  });

  it('parses custom repeats the same way', () => {
    for (const frequency of FREQUENCIES) {
      expect(parseCustomFrequency(frequency)).toEqual(appParseCustomFrequency(frequency));
    }
  });

  it('a repeating to-do falls on the same days', () => {
    let compared = 0;
    for (const start of STARTS) {
      for (const frequency of FREQUENCIES) {
        const task = { recurring: true, repeat_frequency: frequency, actual_date: start };
        const mine = [];
        const theirs = [];
        // from a week before the start to about three years after
        for (let i = -7; i < 1100; i++) {
          const day = addDays(start, i);
          if (occursOn(task, day)) mine.push(day);
          if (shouldShowOnDate(task, localDate(day))) theirs.push(day);
          compared++;
        }
        expect(mine, `${frequency} from ${start}`).toEqual(theirs);
      }
    }
    expect(compared).toBeGreaterThan(100000);
  });

  it('a to-do that does not repeat never falls on a day', () => {
    const task = { recurring: false, repeat_frequency: 'daily', actual_date: '2026-12-01' };
    expect(occursOn(task, '2026-12-01')).toBe(shouldShowOnDate(task, localDate('2026-12-01')));
    expect(occursOn(task, '2026-12-01')).toBe(false);
  });
});

describe('repeat schedules match the app', () => {
  it('every menu schedule is one the app shows on some day', () => {
    expect(REPEAT_PRESET_IDS).toHaveLength(7);
    for (const preset of REPEAT_PRESET_IDS) {
      expect(normalizeRepeat(preset)).toBe(preset);
      expect(appParseCustomFrequency(preset), preset).toBeNull();
      const task = { recurring: true, repeat_frequency: preset, actual_date: '2026-11-02' };
      let shown = 0;
      for (let i = 0; i < 62; i++) {
        if (shouldShowOnDate(task, localDate(addDays('2026-11-02', i)))) shown++;
      }
      expect(shown, preset).toBeGreaterThan(0);
      expect(describeRepeat(preset), preset).toMatch(/^Repeats /);
    }
  });

  it('stores an interval exactly as the app’s picker builds it, within the app’s limits', () => {
    const limits = { days: 365, weeks: 365, months: 24, years: 10 };
    for (const [unit, max] of Object.entries(limits)) {
      for (let n = 0; n <= 400; n++) {
        const built = buildIntervalFrequency(n, unit);
        const allowed = appParseCustomFrequency(built) !== null;
        expect(allowed, built).toBe(n >= 1 && n <= max);
        expect(normalizeRepeat(built), built).toBe(allowed ? built : null);
      }
    }
    expect(normalizeRepeat(' Every:03:Days ')).toBe(buildIntervalFrequency(3, 'days'));
  });

  it('stores weekdays exactly as the app’s picker builds them', () => {
    // every set of weekdays, picked in any order
    for (let mask = 1; mask < 128; mask++) {
      const days = [0, 1, 2, 3, 4, 5, 6].filter((i) => mask & (1 << i));
      const built = buildWeekdaysFrequency(days);
      expect(normalizeRepeat(built)).toBe(built);
      const backwards = `days:${built.slice(5).split(',').reverse().join(',').toLowerCase()}`;
      expect(normalizeRepeat(backwards)).toBe(built);
    }
    expect(normalizeRepeat('days:FR,MO,WE,MO')).toBe(buildWeekdaysFrequency([5, 1, 3, 1]));
  });

  it('describes a custom schedule in the app’s own words', () => {
    for (const frequency of FREQUENCIES) {
      if (REPEAT_PRESET_IDS.includes(frequency)) continue;
      expect(describeRepeat(frequency), String(frequency)).toBe(describeCustomFrequency(frequency));
    }
  });

  it('whatever it accepts, the app can read back', () => {
    for (const frequency of FREQUENCIES) {
      const stored = normalizeRepeat(frequency);
      if (stored === null) continue;
      const known = REPEAT_PRESET_IDS.includes(stored) || appParseCustomFrequency(stored) !== null;
      expect(known, String(frequency)).toBe(true);
    }
    for (const bad of ['nonsense', '', null, undefined, 5, 'every:2:fortnights', 'days:XX']) {
      expect(normalizeRepeat(bad), String(bad)).toBeNull();
    }
  });
});

describe('the app’s own week view after a repeat is set or stopped', () => {
  const ME = '11111111-1111-4111-8111-111111111111';
  const TODO = 'aaaaaaaa-0000-4000-8000-000000000001';
  const SUB = 'aaaaaaaa-0000-4000-8000-000000000002';
  const days = ['SUNDAY', 'MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY'];
  // The week of Sunday 2026-12-13, as the app would have it on screen
  const week = (db) =>
    groupTodosByDay({
      todos: db.tables.todos,
      completions: db.tables.recurring_completions,
      subItemCompletions: db.tables.recurring_subitem_completions,
      days,
      getDateForDay: (i) => new Date(2026, 11, 13 + i),
    });
  const setup = () => {
    const db = createFakeDb({
      seed: {
        todos: [
          { id: TODO, user_id: ME, text: 'Review', day: 'MONDAY', actual_date: '2026-12-14' },
          { id: SUB, user_id: ME, text: 'Agenda', day: 'MONDAY', parent_task_id: TODO },
        ],
        recurring_completions: [],
        recurring_subitem_completions: [],
      },
    });
    const ctx = {
      db,
      userId: ME,
      timeZone: 'America/Phoenix',
      now: () => new Date('2026-12-11T15:00:00.000Z'),
    };
    return { db, ctx };
  };

  it('a repeat set here shows on the same days the tool reports', async () => {
    const { db, ctx } = setup();
    const result = await setRepeat(ctx, { id: TODO, repeat: 'days:MO,WE,FR' });
    const view = week(db);
    const shown = days.flatMap((day) => view[day].map((t) => t.id));
    expect(shown).toEqual(result.next_days.map((d) => d.id));
    expect(view.MONDAY[0]).toMatchObject({
      recurring: true,
      isRecurringInstance: true,
      repeatFrequency: 'days:MO,WE,FR',
    });
  });

  it('a stopped repeat shows once, as an ordinary to-do, with that day’s ticks', async () => {
    const { db, ctx } = setup();
    await setRepeat(ctx, { id: TODO, repeat: 'daily' });
    db.tables.recurring_completions.push({
      user_id: ME,
      todo_id: TODO,
      completion_date: '2026-12-16',
      completed_at: '2026-12-16T17:00:00.000Z',
      skipped: false,
    });
    db.tables.recurring_subitem_completions.push({
      user_id: ME,
      subitem_id: SUB,
      parent_todo_id: TODO,
      completion_date: '2026-12-16',
      completed_at: '2026-12-16T16:00:00.000Z',
    });
    expect(days.flatMap((day) => week(db)[day]).length).toBe(6);

    await stopRepeat(ctx, { id: `${TODO}_2026-12-16` });
    const view = week(db);
    expect(days.map((day) => view[day].length)).toEqual([0, 0, 0, 1, 0, 0, 0]);
    expect(view.WEDNESDAY[0]).toMatchObject({
      id: TODO,
      text: 'Review',
      recurring: false,
      isRecurringInstance: false,
      completed: true,
      completedAt: '2026-12-16T17:00:00.000Z',
    });
    expect(view.WEDNESDAY[0].subItems).toMatchObject([
      { id: SUB, completed: true, isRecurringSubItem: false },
    ]);
  });
});

describe('calendar link matches the app', () => {
  const tasks = [
    { text: 'Plain' },
    { text: 'With notes', notes: 'Line one\nLine two' },
    { text: 'With link', url: 'https://example.com/a?b=c&d=e' },
    {
      text: 'Everything & more',
      notes: 'Notes',
      url: 'https://example.com',
      subItems: [
        { text: 'Done one', completed: true },
        { text: 'Open one', completed: false },
      ],
    },
    ...FREQUENCIES.filter(Boolean).map((frequency) => ({
      text: `Repeats ${frequency}`,
      recurring: true,
      repeatFrequency: frequency,
    })),
  ];

  it('same title, description and repeat rule', () => {
    for (const task of tasks) {
      const app = new URL(createGoogleCalendarUrl(task, new Date(2026, 11, 15))).searchParams;
      const mine = new URL(
        buildCalendarLink({
          task,
          start: parseEventTime('2026-12-15T14:00'),
          end: parseEventTime('2026-12-15T15:00'),
          guests: [],
          timeZone: 'America/Phoenix',
        }).url
      ).searchParams;

      expect(mine.get('action')).toBe(app.get('action'));
      expect(mine.get('text')).toBe(app.get('text'));
      expect(mine.get('details')).toBe(app.get('details'));
      expect(buildDescription(task)).toBe(app.get('details'));
      // The app's all-day event ends its rule on a date; a timed event has to
      // end on a date and time. Same day either way.
      const appRule = app.get('recur');
      const myRule = mine.get('recur');
      if (appRule === null) {
        expect(myRule, task.text).toBeNull();
      } else {
        expect(appRule, task.text).toMatch(/UNTIL=20271215$/);
        expect(myRule, task.text).toBe(`${appRule}T235959Z`);
      }
    }
  });
});

describe('event times', () => {
  it('reads wall-clock and offset times', () => {
    expect(parseEventTime('2026-12-15T14:00')).toMatchObject({
      kind: 'local',
      stamp: '20261215T140000',
      day: '20261215',
    });
    expect(parseEventTime('2026-12-15T23:30:00-07:00')).toMatchObject({
      kind: 'utc',
      stamp: '20261216T063000Z',
      day: '20261216',
    });
    expect(parseEventTime('2026-12-15T14:00:00.000Z').stamp).toBe('20261215T140000Z');
    expect(parseEventTime('2026-12-15T14:00+0530').stamp).toBe('20261215T083000Z');
  });

  it('refuses anything that is not a real date and time', () => {
    for (const bad of [
      '',
      null,
      42,
      '2026-12-15',
      '14:00',
      '2026-12-15 14:00',
      '2026-13-01T10:00',
      '2026-02-29T10:00',
      '2026-12-15T24:00',
      '2026-12-15T10:60',
      '2026-12-15T10:00+25:00',
      '1999-12-15T10:00',
      '2026-12-15T10:00; DROP',
    ]) {
      expect(parseEventTime(bad), String(bad)).toBeNull();
    }
  });

  it('shortens a very long description instead of returning a huge link', () => {
    const { url } = buildCalendarLink({
      task: { text: 'Long', notes: 'word '.repeat(4000) },
      start: parseEventTime('2026-12-15T14:00'),
      end: parseEventTime('2026-12-15T15:00'),
      guests: [],
      timeZone: 'America/Phoenix',
    });
    expect(url.length).toBeLessThanOrEqual(6000);
    expect(new URL(url).searchParams.get('details')).toMatch(/…$/);
  });
});

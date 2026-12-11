import { describe, it, expect } from 'vitest';
import {
  ToolError,
  listTodos,
  addTodo,
  completeTodo,
  addSubtask,
  changeDate,
  createCalendarInvite,
  editTodo,
  moveTodos,
  listRepeating,
  setRepeat,
  stopRepeat,
} from './tools.ts';
import { createFakeDb } from './testing/fakeDb.js';

const ME = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
const id = (n) => `aaaaaaaa-0000-4000-8000-${String(n).padStart(12, '0')}`;

// 8:00 on Friday 2026-12-11 in Phoenix
const NOW = new Date('2026-12-11T15:00:00.000Z');

const todo = (n, fields) => ({ id: id(n), user_id: ME, ...fields });

const seed = () => ({
  todos: [
    todo(1, { text: 'Call the dentist', day: 'FRIDAY', actual_date: '2026-12-11', sort_order: 1 }),
    todo(2, { text: 'Old overdue thing', day: 'MONDAY', actual_date: '2026-11-02' }),
    todo(3, { text: 'Done already', day: 'FRIDAY', actual_date: '2026-12-11', completed: true }),
    todo(4, { text: 'Someday maybe', day: 'TASK_BANK', actual_date: '2026-10-01' }),
    todo(5, {
      text: 'Plan trip ',
      day: 'TUESDAY',
      actual_date: '2026-12-15',
      notes: 'Ask about the dentist too',
      url: 'https://example.com/trip',
    }),
    // sub-items of 5
    todo(6, {
      text: 'Book flights',
      day: 'TUESDAY',
      actual_date: '2026-12-01',
      parent_task_id: id(5),
      sort_order: 1,
    }),
    todo(7, {
      text: 'Book hotel',
      day: 'TUESDAY',
      actual_date: '2026-12-01',
      parent_task_id: id(5),
      sort_order: 0,
      completed: true,
    }),
    // weekly on Mondays since 2026-11-02
    todo(10, {
      text: 'Weekly review',
      day: 'MONDAY',
      actual_date: '2026-11-02',
      recurring: true,
      repeat_frequency: 'weekly',
      notes: 'Bring numbers',
    }),
    todo(11, {
      text: 'Check inbox zero',
      day: 'MONDAY',
      actual_date: '2026-11-03',
      parent_task_id: id(10),
    }),
    // daily since 2026-12-01
    todo(12, {
      text: 'Stretch',
      day: 'TUESDAY',
      actual_date: '2026-12-01',
      recurring: true,
      repeat_frequency: 'daily',
    }),
    // someone else's rows
    { id: id(90), user_id: OTHER, text: 'Not mine', day: 'FRIDAY', actual_date: '2026-12-11' },
    {
      id: id(91),
      user_id: OTHER,
      text: 'Not my daily',
      day: 'FRIDAY',
      actual_date: '2026-12-01',
      recurring: true,
      repeat_frequency: 'daily',
    },
  ],
  recurring_completions: [
    // Stretch done on the 12th, moved away on the 13th
    { user_id: ME, todo_id: id(12), completion_date: '2026-12-12', skipped: false },
    { user_id: ME, todo_id: id(12), completion_date: '2026-12-13', skipped: true },
  ],
  recurring_subitem_completions: [],
});

const setup = (options = {}) => {
  const db = createFakeDb({ seed: seed(), ...options });
  const ctx = { db, userId: ME, timeZone: 'America/Phoenix', now: () => NOW };
  return { db, ctx };
};

const rejects = async (promise, pattern) => {
  const error = await promise.then(
    () => null,
    (e) => e
  );
  expect(error).toBeInstanceOf(ToolError);
  expect(error.message).toMatch(pattern);
};

describe('list_todos', () => {
  it('without dates: open one-time to-dos, repeating for 7 days, Task Bank last', async () => {
    const { ctx } = setup();
    const result = await listTodos(ctx, {});
    expect(result.today).toBe('2026-12-11');
    const titles = result.todos.map((t) => `${t.due_date} ${t.title}`);
    expect(titles).toEqual([
      '2026-11-02 Old overdue thing',
      '2026-12-11 Call the dentist',
      '2026-12-11 Stretch',
      // 12th done, 13th moved away
      '2026-12-14 Weekly review',
      '2026-12-14 Stretch',
      '2026-12-15 Plan trip',
      '2026-12-15 Stretch',
      '2026-12-16 Stretch',
      '2026-12-17 Stretch',
      'null Someday maybe',
    ]);
    expect(result.todos.at(-1)).toMatchObject({ in_task_bank: true, due_date: null });
    expect(result.todos.every((t) => t.status === 'open')).toBe(true);
    expect(result.total_matching).toBe(10);
    expect(result.note).toMatch(/2026-12-11 to 2026-12-17/);
  });

  it('never returns another account’s to-dos', async () => {
    const { ctx } = setup();
    const result = await listTodos(ctx, {});
    expect(JSON.stringify(result)).not.toMatch(/Not mine|Not my daily/);
  });

  it('returns sub-items in their saved order with their status', async () => {
    const { ctx } = setup();
    const result = await listTodos(ctx, { from: '2026-12-15', to: '2026-12-15' });
    const trip = result.todos.find((t) => t.title === 'Plan trip');
    expect(trip).toMatchObject({
      id: id(5),
      due_date: '2026-12-15',
      notes: 'Ask about the dentist too',
      url: 'https://example.com/trip',
    });
    expect(trip.sub_items).toEqual([
      { id: id(7), title: 'Book hotel', status: 'completed' },
      { id: id(6), title: 'Book flights', status: 'open' },
    ]);
  });

  it('gives each day of a repeating to-do its own id and sub-item state', async () => {
    const { ctx, db } = setup();
    db.tables.recurring_subitem_completions.push({
      id: 'x',
      user_id: ME,
      subitem_id: id(11),
      parent_todo_id: id(10),
      completion_date: '2026-12-14',
    });
    const result = await listTodos(ctx, { from: '2026-12-14', to: '2026-12-21' });
    const reviews = result.todos.filter((t) => t.title === 'Weekly review');
    expect(reviews.map((t) => t.id)).toEqual([`${id(10)}_2026-12-14`, `${id(10)}_2026-12-21`]);
    expect(reviews[0]).toMatchObject({ repeats: 'weekly', notes: 'Bring numbers' });
    expect(reviews[0].sub_items).toEqual([
      { id: `${id(11)}_2026-12-14`, title: 'Check inbox zero', status: 'completed' },
    ]);
    expect(reviews[1].sub_items[0]).toMatchObject({
      id: `${id(11)}_2026-12-21`,
      status: 'open',
    });
  });

  it('a date range leaves out the Task Bank and other days', async () => {
    const { ctx } = setup();
    const result = await listTodos(ctx, { from: '2026-12-11', to: '2026-12-11' });
    expect(result.todos.map((t) => t.title)).toEqual(['Call the dentist', 'Stretch']);
    expect(result).toMatchObject({ from: '2026-12-11', to: '2026-12-11' });
    expect(result.note).toBeUndefined();
  });

  it('`from` alone covers that day and the six after; `to` alone starts today', async () => {
    const { ctx } = setup();
    expect(await listTodos(ctx, { from: '2026-12-20' })).toMatchObject({
      from: '2026-12-20',
      to: '2026-12-26',
    });
    expect(await listTodos(ctx, { to: '2026-12-12' })).toMatchObject({
      from: '2026-12-11',
      to: '2026-12-12',
    });
  });

  it('search matches title, notes and sub-item titles, ignoring case', async () => {
    const { ctx } = setup();
    const byTitle = await listTodos(ctx, { search: 'DENTIST' });
    expect(byTitle.todos.map((t) => t.title)).toEqual(['Call the dentist', 'Plan trip']);
    const bySub = await listTodos(ctx, { search: 'flights' });
    expect(bySub.todos.map((t) => t.title)).toEqual(['Plan trip']);
    const none = await listTodos(ctx, { search: 'zzz' });
    expect(none).toMatchObject({ total_matching: 0, todos: [] });
  });

  it('caps the answer and says so', async () => {
    const { ctx } = setup();
    const result = await listTodos(ctx, { limit: 3 });
    expect(result).toMatchObject({ total_matching: 10, returned: 3, truncated: true });
    expect(result.todos).toHaveLength(3);
  });

  it('reads past the database page size', async () => {
    const { ctx, db } = setup();
    for (let i = 0; i < 1500; i++) {
      db.tables.todos.push({
        id: `bbbbbbbb-0000-4000-8000-${String(i).padStart(12, '0')}`,
        user_id: ME,
        text: `Bulk ${i}`,
        day: 'FRIDAY',
        actual_date: '2026-12-18',
        completed: false,
        recurring: false,
        parent_task_id: null,
      });
    }
    const result = await listTodos(ctx, { from: '2026-12-18', to: '2026-12-18', limit: 300 });
    // 1500 one-time + Stretch
    expect(result.total_matching).toBe(1501);
  });

  it('uses the owner’s time zone for today', async () => {
    const { ctx } = setup();
    // 8pm on the 11th in Phoenix is already the 12th in UTC
    const result = await listTodos({ ...ctx, now: () => new Date('2026-12-12T03:00:00.000Z') }, {});
    expect(result.today).toBe('2026-12-11');
  });

  it('says which account and list the connection is, when it knows', async () => {
    const { ctx } = setup();
    const plain = await listTodos(ctx, {});
    expect('account' in plain || 'list' in plain).toBe(false);

    const named = await listTodos({ ...ctx, account: 'me@example.com', list: 'work' }, {});
    expect(named).toMatchObject({ account: 'me@example.com', list: 'work' });
    // A label only: the to-dos are still this account's, whatever the name says
    expect(named.todos.map((t) => t.id)).toEqual(plain.todos.map((t) => t.id));
  });

  it('rejects bad input with a clear message', async () => {
    const { ctx } = setup();
    await rejects(listTodos(ctx, { from: '12/15/2026' }), /YYYY-MM-DD/);
    await rejects(listTodos(ctx, { from: '2026-02-30' }), /real date/);
    await rejects(listTodos(ctx, { from: '2026-12-20', to: '2026-12-01' }), /after/);
    await rejects(listTodos(ctx, { from: '2026-01-01', to: '2026-12-01' }), /too long/);
    await rejects(listTodos(ctx, { to: '2026-12-01' }), /after/);
    await rejects(listTodos(ctx, { limit: 0 }), /limit/);
    await rejects(listTodos(ctx, { limit: 1000 }), /limit/);
    await rejects(listTodos(ctx, { search: 'x'.repeat(101) }), /too long/);
    await rejects(listTodos(ctx, { delete_all: true }), /Unknown field/);
  });

  it('reports a database failure instead of an empty list', async () => {
    const { ctx, db } = setup();
    db.failNext('recurring_completions', 'select');
    await rejects(listTodos(ctx, {}), /Could not load completed days/);
  });
});

describe('add_todo', () => {
  it('writes the same row the app writes for a dated to-do', async () => {
    const { ctx, db } = setup();
    const result = await addTodo(ctx, { title: '  Buy stamps  ', due_date: '2026-12-15' });
    expect(db.writes).toEqual([
      {
        table: 'todos',
        op: 'insert',
        rows: [
          {
            user_id: ME,
            text: 'Buy stamps',
            day: 'TUESDAY',
            actual_date: '2026-12-15T12:00:00.000Z',
            completed: false,
          },
        ],
      },
    ]);
    expect(result).toMatchObject({ title: 'Buy stamps', due_date: '2026-12-15', status: 'open' });
    expect(result.id).toBeTruthy();
    const listed = await listTodos(ctx, { search: 'stamps' });
    expect(listed.todos[0].id).toBe(result.id);
  });

  it('without a date it goes to the Task Bank', async () => {
    const { ctx, db } = setup();
    const result = await addTodo(ctx, { title: 'Learn piano', notes: 'Ask Sam for a teacher' });
    expect(db.writes[0].rows[0]).toEqual({
      user_id: ME,
      text: 'Learn piano',
      day: 'TASK_BANK',
      actual_date: '2026-12-10T12:00:00.000Z',
      completed: false,
      notes: 'Ask Sam for a teacher',
    });
    expect(result).toMatchObject({ due_date: null, in_task_bank: true });
  });

  it('checks the title, notes and date', async () => {
    const { ctx, db } = setup();
    await rejects(addTodo(ctx, {}), /"title" is required/);
    await rejects(addTodo(ctx, { title: '   ' }), /cannot be empty/);
    await rejects(addTodo(ctx, { title: 'x'.repeat(501) }), /limit is 500/);
    await rejects(addTodo(ctx, { title: 'ok', notes: 'n'.repeat(2001) }), /limit is 2000/);
    await rejects(addTodo(ctx, { title: 'ok', notes: 5 }), /"notes" must be text/);
    await rejects(addTodo(ctx, { title: 'ok', due_date: 'tomorrow' }), /YYYY-MM-DD/);
    await rejects(addTodo(ctx, { title: 'ok', user_id: OTHER }), /Unknown field/);
    expect(db.writes).toEqual([]);
  });

  it('accepts a title of exactly 500 characters', async () => {
    const { ctx } = setup();
    const result = await addTodo(ctx, { title: 'x'.repeat(500) });
    expect(result.title).toHaveLength(500);
  });

  it('with a repeat it writes the row the app leaves after its Repeat menu', async () => {
    const { ctx, db } = setup();
    const result = await addTodo(ctx, {
      title: 'Water the plants',
      due_date: '2026-12-15',
      repeat: ' days:th,tu ',
    });
    expect(db.writes).toEqual([
      {
        table: 'todos',
        op: 'insert',
        rows: [
          {
            user_id: ME,
            text: 'Water the plants',
            day: 'TUESDAY',
            actual_date: '2026-12-15T12:00:00.000Z',
            completed: false,
            recurring: true,
            repeat_frequency: 'days:TU,TH',
          },
        ],
      },
    ]);
    expect(result).toMatchObject({
      title: 'Water the plants',
      repeats: 'days:TU,TH',
      repeats_text: 'Repeats on Tue, Thu',
      starts: '2026-12-15',
      next_days: [
        { id: `${result.id}_2026-12-15`, due_date: '2026-12-15' },
        { id: `${result.id}_2026-12-17`, due_date: '2026-12-17' },
        { id: `${result.id}_2026-12-22`, due_date: '2026-12-22' },
      ],
    });
    const listed = await listTodos(ctx, { from: '2026-12-15', to: '2026-12-21', search: 'plants' });
    expect(listed.todos.map((t) => t.id)).toEqual([
      `${result.id}_2026-12-15`,
      `${result.id}_2026-12-17`,
    ]);
  });

  it('a repeat that does not fall on the first day starts on the next day it does', async () => {
    const { ctx } = setup();
    // the 12th is a Saturday
    const result = await addTodo(ctx, {
      title: 'Stand-up',
      due_date: '2026-12-12',
      repeat: 'weekdays',
    });
    expect(result.next_days.map((d) => d.due_date)).toEqual([
      '2026-12-14',
      '2026-12-15',
      '2026-12-16',
    ]);
  });

  it('a repeat needs a first day and a schedule the app has', async () => {
    const { ctx, db } = setup();
    await rejects(addTodo(ctx, { title: 'ok', repeat: 'daily' }), /needs "due_date"/);
    await rejects(
      addTodo(ctx, { title: 'ok', due_date: '2026-12-15', repeat: 'fortnightly' }),
      /not a repeat schedule the app has/
    );
    await rejects(addTodo(ctx, { title: 'ok', due_date: '2026-12-15', repeat: '' }), /"repeat"/);
    expect(db.writes).toEqual([]);
  });
});

describe('complete_todo', () => {
  it('completes a one-time to-do the way the app does', async () => {
    const { ctx, db } = setup();
    const result = await completeTodo(ctx, { id: id(1) });
    expect(db.writes).toEqual([
      {
        table: 'todos',
        op: 'update',
        values: { completed: true, completed_at: NOW.toISOString() },
        ids: [id(1)],
      },
    ]);
    expect(result).toMatchObject({ id: id(1), kind: 'to-do', status: 'completed' });
    expect(result.already_completed).toBeUndefined();
  });

  it('does nothing when it is already complete', async () => {
    const { ctx, db } = setup();
    const result = await completeTodo(ctx, { id: id(3) });
    expect(result).toMatchObject({ status: 'completed', already_completed: true });
    expect(db.writes).toEqual([]);
  });

  it('completes a sub-item', async () => {
    const { ctx, db } = setup();
    const result = await completeTodo(ctx, { id: id(6) });
    expect(db.writes[0]).toMatchObject({ table: 'todos', op: 'update', ids: [id(6)] });
    expect(result).toMatchObject({ kind: 'sub-item', parent_title: 'Plan trip' });
  });

  it('completes one day of a repeating to-do with a row for that day', async () => {
    const { ctx, db } = setup();
    const result = await completeTodo(ctx, { id: `${id(10)}_2026-12-14` });
    expect(db.writes).toEqual([
      {
        table: 'recurring_completions',
        op: 'upsert',
        onConflict: 'todo_id,completion_date',
        rows: [
          {
            user_id: ME,
            todo_id: id(10),
            completion_date: '2026-12-14',
            completed_at: NOW.toISOString(),
            skipped: false,
          },
        ],
      },
    ]);
    expect(result).toMatchObject({ id: `${id(10)}_2026-12-14`, day: '2026-12-14' });
    // the repeating to-do itself is untouched, and the next week is still open
    expect(db.tables.todos.find((t) => t.id === id(10)).completed).toBe(false);
    const next = await listTodos(ctx, { from: '2026-12-14', to: '2026-12-21', search: 'review' });
    expect(next.todos.map((t) => t.due_date)).toEqual(['2026-12-21']);
  });

  it('completes a sub-item of a repeating to-do for one day only', async () => {
    const { ctx, db } = setup();
    await completeTodo(ctx, { id: `${id(11)}_2026-12-14` });
    expect(db.writes).toEqual([
      {
        table: 'recurring_subitem_completions',
        op: 'upsert',
        onConflict: 'subitem_id,completion_date',
        rows: [
          {
            user_id: ME,
            subitem_id: id(11),
            parent_todo_id: id(10),
            completion_date: '2026-12-14',
            completed_at: NOW.toISOString(),
          },
        ],
      },
    ]);
    const again = await completeTodo(ctx, { id: `${id(11)}_2026-12-14` });
    expect(again.already_completed).toBe(true);
    expect(db.writes).toHaveLength(1);
  });

  it('asks for the day when a repeating to-do or its sub-item has none', async () => {
    const { ctx, db } = setup();
    await rejects(completeTodo(ctx, { id: id(10) }), /ends in _YYYY-MM-DD/);
    await rejects(completeTodo(ctx, { id: id(11) }), /ends in _YYYY-MM-DD/);
    expect(db.writes).toEqual([]);
  });

  it('refuses days the to-do does not fall on, was moved from, or already has done', async () => {
    const { ctx, db } = setup();
    await rejects(completeTodo(ctx, { id: `${id(10)}_2026-12-15` }), /does not fall on/);
    await rejects(completeTodo(ctx, { id: `${id(12)}_2026-12-13` }), /already moved/);
    const done = await completeTodo(ctx, { id: `${id(12)}_2026-12-12` });
    expect(done.already_completed).toBe(true);
    await rejects(completeTodo(ctx, { id: `${id(1)}_2026-12-11` }), /does not repeat/);
    expect(db.writes).toEqual([]);
  });

  it('reports ids that do not exist, are malformed, or belong to someone else', async () => {
    const { ctx, db } = setup();
    await rejects(completeTodo(ctx, { id: id(999) }), /No to-do found with id/);
    await rejects(completeTodo(ctx, { id: id(90) }), /No to-do found with id/);
    await rejects(completeTodo(ctx, { id: 'abc' }), /not a valid id/);
    await rejects(completeTodo(ctx, { id: `${id(1)}_2026-13-01` }), /not a valid id/);
    await rejects(completeTodo(ctx, { id: `${id(1)},${id(2)}` }), /not a valid id/);
    await rejects(completeTodo(ctx, {}), /"id" is required/);
    expect(db.writes).toEqual([]);
    expect(db.tables.todos.find((t) => t.id === id(90)).completed).toBe(false);
  });

  it('reports a failed save', async () => {
    const { ctx, db } = setup();
    db.failNext('todos', 'update', 'connection reset');
    await rejects(completeTodo(ctx, { id: id(1) }), /Could not mark it complete: connection reset/);
  });
});

describe('add_subtask', () => {
  it('adds a sub-item the way the app does', async () => {
    const { ctx, db } = setup();
    const result = await addSubtask(ctx, { todo_id: id(1), title: ' Find insurance card ' });
    expect(db.writes).toEqual([
      {
        table: 'todos',
        op: 'insert',
        rows: [
          {
            user_id: ME,
            text: 'Find insurance card',
            day: 'FRIDAY',
            actual_date: NOW.toISOString(),
            completed: false,
            parent_task_id: id(1),
          },
        ],
      },
    ]);
    expect(result).toMatchObject({ title: 'Find insurance card', parent_id: id(1) });
    const listed = await listTodos(ctx, { search: 'insurance' });
    expect(listed.todos[0].sub_items).toEqual([
      { id: result.id, title: 'Find insurance card', status: 'open' },
    ]);
  });

  it('under one day of a repeating to-do it joins the series', async () => {
    const { ctx, db } = setup();
    const result = await addSubtask(ctx, {
      todo_id: `${id(10)}_2026-12-14`,
      title: 'Print agenda',
    });
    expect(db.writes[0].rows[0]).toMatchObject({ day: 'MONDAY', parent_task_id: id(10) });
    expect(result.id).toMatch(/_2026-12-14$/);
    expect(result.note).toMatch(/every day/);
  });

  it('refuses sub-items of sub-items, unknown ids and bad titles', async () => {
    const { ctx, db } = setup();
    await rejects(addSubtask(ctx, { todo_id: id(6), title: 'x' }), /cannot have their own/);
    await rejects(addSubtask(ctx, { todo_id: id(999), title: 'x' }), /No to-do found/);
    await rejects(addSubtask(ctx, { todo_id: id(90), title: 'x' }), /No to-do found/);
    await rejects(addSubtask(ctx, { todo_id: id(1), title: '' }), /cannot be empty/);
    await rejects(addSubtask(ctx, { todo_id: id(1), title: 'x'.repeat(501) }), /limit is 500/);
    expect(db.writes).toEqual([]);
  });
});

describe('edit_todo', () => {
  const noteOf = (db, n) => db.tables.todos.find((row) => row.id === id(n)).notes ?? null;
  const textOf = (db, n) => db.tables.todos.find((row) => row.id === id(n)).text;

  it('renames a to-do the way the app does: one field on its own row', async () => {
    const { ctx, db } = setup();
    const result = await editTodo(ctx, { id: id(1), title: '  Call the dentist about Friday ' });
    expect(db.writes).toEqual([
      {
        table: 'todos',
        op: 'update',
        values: { text: 'Call the dentist about Friday' },
        ids: [id(1)],
      },
    ]);
    expect(result).toEqual({
      id: id(1),
      kind: 'to-do',
      title: 'Call the dentist about Friday',
      notes: null,
      changed: ['title'],
      previous_title: 'Call the dentist',
    });
    const listed = await listTodos(ctx, { search: 'about friday' });
    expect(listed.todos.map((t) => t.id)).toEqual([id(1)]);
  });

  it('writes a first note, replaces a note and clears one', async () => {
    const { ctx, db } = setup();
    const first = await editTodo(ctx, { id: id(1), notes: 'Ask for Dr. Lee\nMornings only' });
    expect(db.writes[0]).toEqual({
      table: 'todos',
      op: 'update',
      values: { notes: 'Ask for Dr. Lee\nMornings only' },
      ids: [id(1)],
    });
    expect(first).toMatchObject({ changed: ['notes'], previous_notes: null });

    const replaced = await editTodo(ctx, { id: id(5), notes: 'Window seat' });
    expect(replaced).toMatchObject({
      notes: 'Window seat',
      changed: ['notes'],
      previous_notes: 'Ask about the dentist too',
    });
    expect(noteOf(db, 5)).toBe('Window seat');

    // Blank clears it, stored as the app stores a cleared sub-item note
    const cleared = await editTodo(ctx, { id: id(5), notes: '   ' });
    expect(cleared).toMatchObject({ notes: null, previous_notes: 'Window seat' });
    expect(db.writes.at(-1).values).toEqual({ notes: null });
  });

  it('adds to a note on a new line, keeping what was there', async () => {
    const { ctx, db } = setup();
    const result = await editTodo(ctx, { id: id(5), add_to_notes: '  Called, left a voicemail ' });
    expect(result).toMatchObject({
      notes: 'Ask about the dentist too\nCalled, left a voicemail',
      previous_notes: 'Ask about the dentist too',
    });
    expect(noteOf(db, 5)).toBe('Ask about the dentist too\nCalled, left a voicemail');

    // With no note yet, the addition is the note
    const fresh = await editTodo(ctx, { id: id(1), add_to_notes: 'Bring the card' });
    expect(fresh).toMatchObject({ notes: 'Bring the card', previous_notes: null });
  });

  it('renames and notes a sub-item, and says which to-do it is under', async () => {
    const { ctx, db } = setup();
    const result = await editTodo(ctx, {
      id: id(6),
      title: 'Book the flights',
      notes: 'Aisle seats',
    });
    expect(db.writes).toEqual([
      {
        table: 'todos',
        op: 'update',
        values: { text: 'Book the flights', notes: 'Aisle seats' },
        ids: [id(6)],
      },
    ]);
    expect(result).toEqual({
      id: id(6),
      kind: 'sub-item',
      title: 'Book the flights',
      notes: 'Aisle seats',
      parent_id: id(5),
      parent_title: 'Plan trip',
      changed: ['title', 'notes'],
      previous_title: 'Book flights',
      previous_notes: null,
    });
    const listed = await listTodos(ctx, { search: 'plan trip' });
    expect(listed.todos[0].sub_items.find((s) => s.id === id(6))).toMatchObject({
      title: 'Book the flights',
      notes: 'Aisle seats',
    });
  });

  it('a repeating to-do changes as a whole series, named by a day or not', async () => {
    const { ctx, db } = setup();
    const byDay = await editTodo(ctx, { id: `${id(10)}_2026-12-14`, title: 'Weekly review call' });
    expect(db.writes[0]).toMatchObject({ ids: [id(10)], values: { text: 'Weekly review call' } });
    expect(byDay.id).toBe(`${id(10)}_2026-12-14`);
    expect(byDay.note).toMatch(/every day it comes up/);
    expect(byDay.notes).toBe('Bring numbers');

    const bySeries = await editTodo(ctx, { id: id(10), add_to_notes: 'And the forecast' });
    expect(bySeries.id).toBe(id(10));
    expect(noteOf(db, 10)).toBe('Bring numbers\nAnd the forecast');

    const sub = await editTodo(ctx, { id: `${id(11)}_2026-12-14`, title: 'Inbox to zero' });
    expect(sub).toMatchObject({
      id: `${id(11)}_2026-12-14`,
      kind: 'sub-item',
      parent_id: `${id(10)}_2026-12-14`,
    });
    expect(sub.note).toMatch(/sub-item changed on every day/);
    // No row for a day is written: the app keeps the name and note on the series
    expect(db.writes.every((w) => w.table === 'todos' && w.op === 'update')).toBe(true);
  });

  it('edits Task Bank and completed to-dos too', async () => {
    const { ctx, db } = setup();
    await editTodo(ctx, { id: id(4), title: 'Someday, maybe' });
    await editTodo(ctx, { id: id(3), notes: 'Went fine' });
    expect(textOf(db, 4)).toBe('Someday, maybe');
    expect(noteOf(db, 3)).toBe('Went fine');
  });

  it('writes nothing when nothing would change', async () => {
    const { ctx, db } = setup();
    // 'Plan trip ' is stored with a trailing space; the same name is no change
    const same = await editTodo(ctx, {
      id: id(5),
      title: 'Plan trip',
      notes: 'Ask about the dentist too',
    });
    expect(same).toMatchObject({ unchanged: true, title: 'Plan trip' });
    expect(same.changed).toBeUndefined();
    expect((await editTodo(ctx, { id: id(1), notes: '' })).unchanged).toBe(true);
    expect(db.writes).toEqual([]);
  });

  it('refuses a rename of a birthday to-do but lets its note change', async () => {
    const { ctx, db } = setup();
    db.tables.todos.push({
      completed: false,
      parent_task_id: null,
      ...todo(20, {
        text: "Sam's birthday",
        day: 'THURSDAY',
        actual_date: '2026-03-05',
        recurring: true,
        repeat_frequency: 'every:1:years',
        person_tag: 'birthday',
      }),
    });
    await rejects(editTodo(ctx, { id: id(20), title: 'Sam turns 40' }), /People screen/);
    await rejects(editTodo(ctx, { id: id(20), title: 'Sam turns 40', notes: 'x' }), /People/);
    expect(db.writes).toEqual([]);
    await editTodo(ctx, { id: id(20), notes: 'Likes lemon cake' });
    expect(noteOf(db, 20)).toBe('Likes lemon cake');
    expect(textOf(db, 20)).toBe("Sam's birthday");
  });

  it('checks its input and changes nothing when it is wrong', async () => {
    const { ctx, db } = setup();
    const edit = (args) => editTodo(ctx, args);
    await rejects(edit({ id: id(1) }), /Nothing to change/);
    await rejects(edit({ id: id(1), title: '   ' }), /cannot be empty/);
    await rejects(edit({ id: id(1), title: 'x'.repeat(501) }), /limit is 500/);
    await rejects(edit({ id: id(1), title: 42 }), /must be text/);
    await rejects(edit({ id: id(1), notes: 'x'.repeat(2001) }), /limit is 2000/);
    await rejects(edit({ id: id(1), notes: 7 }), /"notes" must be text/);
    await rejects(edit({ id: id(1), add_to_notes: '  ' }), /cannot be empty/);
    await rejects(edit({ id: id(1), notes: 'a', add_to_notes: 'b' }), /not both/);
    await rejects(edit({ id: id(1), text: 'x' }), /Unknown field "text"/);
    await rejects(edit({ id: 'nope', title: 'x' }), /not a valid id/);
    await rejects(edit({ title: 'x' }), /"id" is required/);
    // An id with a day on a to-do that does not repeat, or on its sub-item
    await rejects(edit({ id: `${id(1)}_2026-12-11`, title: 'x' }), /does not repeat/);
    await rejects(edit({ id: `${id(6)}_2026-12-15`, title: 'x' }), /does not repeat/);
    expect(db.writes).toEqual([]);
  });

  it('an addition that would pass the limit is refused, with the sizes', async () => {
    const { ctx, db } = setup();
    await editTodo(ctx, { id: id(1), notes: 'x'.repeat(1990) });
    await rejects(
      editTodo(ctx, { id: id(1), add_to_notes: 'y'.repeat(20) }),
      /2011 characters with this added, the limit is 2000\. The note is 1990 characters now/
    );
    expect(noteOf(db, 1)).toBe('x'.repeat(1990));
    // Exactly at the limit is fine
    await editTodo(ctx, { id: id(1), add_to_notes: 'y'.repeat(9) });
    expect(noteOf(db, 1)).toHaveLength(2000);
  });

  it('reports ids that do not exist or belong to someone else', async () => {
    const { ctx, db } = setup();
    await rejects(editTodo(ctx, { id: id(999), title: 'x' }), /No to-do found/);
    await rejects(editTodo(ctx, { id: id(90), title: 'Mine now' }), /No to-do found/);
    await rejects(editTodo(ctx, { id: id(91), notes: 'x' }), /No to-do found/);
    expect(db.writes).toEqual([]);
    expect(db.tables.todos.find((row) => row.id === id(90)).text).toBe('Not mine');
  });

  it('reports a failed save and leaves the to-do as it was', async () => {
    const { ctx, db } = setup();
    db.failNext('todos', 'update');
    await rejects(editTodo(ctx, { id: id(1), title: 'New name' }), /Could not save the to-do/);
    expect(textOf(db, 1)).toBe('Call the dentist');
  });
});

describe('change_date', () => {
  it('moves a one-time to-do the way the app does', async () => {
    const { ctx, db } = setup();
    const result = await changeDate(ctx, { id: id(1), due_date: '2026-12-19' });
    expect(db.writes).toEqual([
      {
        table: 'todos',
        op: 'update',
        values: { day: 'SATURDAY', actual_date: '2026-12-19T12:00:00.000Z' },
        ids: [id(1)],
      },
    ]);
    expect(result).toMatchObject({ id: id(1), due_date: '2026-12-19', moved_from: '2026-12-11' });
  });

  it('gives a Task Bank to-do a day', async () => {
    const { ctx, db } = setup();
    const result = await changeDate(ctx, { id: id(4), due_date: '2026-12-14' });
    expect(db.writes[0].values).toEqual({ day: 'MONDAY', actual_date: '2026-12-14T12:00:00.000Z' });
    expect(result).toMatchObject({ moved_from: null, moved_out_of_task_bank: true });
  });

  it('moves one day of a repeating to-do: a one-time copy, the old day hidden', async () => {
    const { ctx, db } = setup();
    const result = await changeDate(ctx, { id: `${id(10)}_2026-12-14`, due_date: '2026-12-16' });
    const newId = result.id;
    expect(db.writes).toEqual([
      {
        table: 'todos',
        op: 'insert',
        rows: [
          {
            user_id: ME,
            text: 'Weekly review',
            day: 'WEDNESDAY',
            actual_date: '2026-12-16T12:00:00.000Z',
            completed: false,
            recurring: false,
            url: null,
            notes: 'Bring numbers',
          },
        ],
      },
      {
        table: 'recurring_completions',
        op: 'upsert',
        onConflict: 'todo_id,completion_date',
        rows: [
          {
            user_id: ME,
            todo_id: id(10),
            completion_date: '2026-12-14',
            completed_at: NOW.toISOString(),
            skipped: true,
          },
        ],
      },
      {
        table: 'todos',
        op: 'insert',
        rows: [
          {
            user_id: ME,
            text: 'Check inbox zero',
            day: 'WEDNESDAY',
            actual_date: '2026-12-16T12:00:00.000Z',
            completed: false,
            parent_task_id: newId,
          },
        ],
      },
    ]);
    expect(result).toMatchObject({
      due_date: '2026-12-16',
      moved_from: '2026-12-14',
      replaced_id: `${id(10)}_2026-12-14`,
      sub_items_copied: 1,
    });
    const week = await listTodos(ctx, { from: '2026-12-14', to: '2026-12-21', search: 'review' });
    expect(week.todos.map((t) => `${t.due_date} ${t.id}`)).toEqual([
      `2026-12-16 ${newId}`,
      `2026-12-21 ${id(10)}_2026-12-21`,
    ]);
  });

  it('leaves a repeating day alone when the date is the same', async () => {
    const { ctx, db } = setup();
    const result = await changeDate(ctx, { id: `${id(10)}_2026-12-14`, due_date: '2026-12-14' });
    expect(result.unchanged).toBe(true);
    expect(db.writes).toEqual([]);
  });

  it('refuses sub-items, done or moved days, and bad input', async () => {
    const { ctx, db } = setup();
    await rejects(changeDate(ctx, { id: id(6), due_date: '2026-12-19' }), /no date of its own/);
    await rejects(changeDate(ctx, { id: id(10), due_date: '2026-12-19' }), /ends in _YYYY-MM-DD/);
    await rejects(
      changeDate(ctx, { id: `${id(12)}_2026-12-12`, due_date: '2026-12-19' }),
      /already completed/
    );
    await rejects(
      changeDate(ctx, { id: `${id(12)}_2026-12-13`, due_date: '2026-12-19' }),
      /already moved/
    );
    await rejects(changeDate(ctx, { id: id(1) }), /"due_date" is required/);
    await rejects(changeDate(ctx, { id: id(1), due_date: '2026-12-32' }), /real date/);
    await rejects(changeDate(ctx, { id: id(90), due_date: '2026-12-19' }), /No to-do found/);
    expect(db.writes).toEqual([]);
  });

  it('says so when the old day could not be hidden', async () => {
    const { ctx, db } = setup();
    db.failNext('recurring_completions', 'upsert', 'timeout');
    await rejects(
      changeDate(ctx, { id: `${id(10)}_2026-12-14`, due_date: '2026-12-16' }),
      /A copy was made on 2026-12-16 .* shows on both days/
    );
  });
});

describe('move_todos', () => {
  it('moves each to-do the way change_date does, in one call', async () => {
    const { ctx, db } = setup();
    const result = await moveTodos(ctx, {
      ids: [id(1), id(2), id(4), `${id(10)}_2026-12-14`],
      due_date: '2026-12-16',
    });
    expect(result).toMatchObject({
      due_date: '2026-12-16',
      requested: 4,
      moved_count: 4,
      not_moved_count: 0,
      not_moved: [],
    });
    expect(result.moved.map((m) => [m.title, m.moved_from, m.due_date])).toEqual([
      ['Call the dentist', '2026-12-11', '2026-12-16'],
      ['Old overdue thing', '2026-11-02', '2026-12-16'],
      ['Someday maybe', null, '2026-12-16'],
      ['Weekly review', '2026-12-14', '2026-12-16'],
    ]);
    const target = { day: 'WEDNESDAY', actual_date: '2026-12-16T12:00:00.000Z' };
    expect(db.writes.slice(0, 3)).toEqual([
      { table: 'todos', op: 'update', values: target, ids: [id(1)] },
      { table: 'todos', op: 'update', values: target, ids: [id(2)] },
      { table: 'todos', op: 'update', values: target, ids: [id(4)] },
    ]);
    // the repeating one: a copy, the old day hidden, its sub-item copied
    expect(db.writes.slice(3).map((w) => `${w.table} ${w.op}`)).toEqual([
      'todos insert',
      'recurring_completions upsert',
      'todos insert',
    ]);
    const listed = await listTodos(ctx, { from: '2026-12-16', to: '2026-12-16' });
    expect(listed.todos.map((t) => t.title).sort()).toEqual([
      'Call the dentist',
      'Old overdue thing',
      'Someday maybe',
      'Stretch',
      'Weekly review',
    ]);
  });

  it('moves the ones it can and says why the others did not move', async () => {
    const { ctx, db } = setup();
    const result = await moveTodos(ctx, {
      ids: [id(1), id(6), id(999), id(90), `${id(12)}_2026-12-12`, id(10), id(2)],
      due_date: '2026-12-16',
    });
    expect(result).toMatchObject({ requested: 7, moved_count: 2, not_moved_count: 5 });
    expect(result.moved.map((m) => m.id)).toEqual([id(1), id(2)]);
    expect(result.not_moved.map((n) => n.id)).toEqual([
      id(6),
      id(999),
      id(90),
      `${id(12)}_2026-12-12`,
      id(10),
    ]);
    expect(result.not_moved[0].reason).toMatch(/sub-item/);
    expect(result.not_moved[1].reason).toMatch(/No to-do found/);
    expect(result.not_moved[2].reason).toMatch(/No to-do found/);
    expect(result.not_moved[3].reason).toMatch(/already completed/);
    expect(result.not_moved[4].reason).toMatch(/ends in _YYYY-MM-DD/);
    expect(db.writes.map((w) => w.ids)).toEqual([[id(1)], [id(2)]]);
    // someone else's to-do is untouched
    expect(db.tables.todos.find((t) => t.id === id(90)).actual_date).toBe('2026-12-11');
  });

  it('counts a repeated id once', async () => {
    const { ctx, db } = setup();
    const result = await moveTodos(ctx, {
      ids: [id(1), id(1).toUpperCase(), ` ${id(1)} `],
      due_date: '2026-12-16',
    });
    expect(result).toMatchObject({ requested: 1, moved_count: 1 });
    expect(db.writes).toHaveLength(1);
  });

  it('carries on after a database error on one of them', async () => {
    const { ctx, db } = setup();
    db.failNext('todos', 'update', 'connection reset');
    const result = await moveTodos(ctx, { ids: [id(1), id(2)], due_date: '2026-12-16' });
    expect(result.moved.map((m) => m.id)).toEqual([id(2)]);
    expect(result.not_moved).toEqual([
      { id: id(1), reason: 'Could not change the date: connection reset.' },
    ]);
  });

  it('changes nothing when the request itself is wrong', async () => {
    const { ctx, db } = setup();
    await rejects(moveTodos(ctx, { due_date: '2026-12-16' }), /"ids" must be a list/);
    await rejects(moveTodos(ctx, { ids: [], due_date: '2026-12-16' }), /at least one/);
    await rejects(moveTodos(ctx, { ids: id(1), due_date: '2026-12-16' }), /must be a list/);
    await rejects(moveTodos(ctx, { ids: [id(1)] }), /"due_date" is required/);
    await rejects(moveTodos(ctx, { ids: [id(1)], due_date: '12/16/2026' }), /YYYY-MM-DD/);
    await rejects(
      moveTodos(ctx, { ids: [id(1), 'not-an-id'], due_date: '2026-12-16' }),
      /"ids\[1\]" is not a valid id/
    );
    await rejects(
      moveTodos(ctx, { ids: Array(51).fill(id(1)), due_date: '2026-12-16' }),
      /at most 50/
    );
    await rejects(
      moveTodos(ctx, { ids: [id(1)], due_date: '2026-12-16', all: true }),
      /Unknown field/
    );
    expect(db.writes).toEqual([]);
  });

  it('moves a full batch of 50', async () => {
    const { ctx, db } = setup();
    const many = [];
    for (let i = 0; i < 50; i++) {
      const row = todo(500 + i, { text: `Bulk ${i}`, day: 'FRIDAY', actual_date: '2026-12-11' });
      db.tables.todos.push({ completed: false, recurring: false, parent_task_id: null, ...row });
      many.push(row.id);
    }
    const result = await moveTodos(ctx, { ids: many, due_date: '2026-12-14' });
    expect(result).toMatchObject({ requested: 50, moved_count: 50, not_moved_count: 0 });
    expect(db.tables.todos.filter((t) => t.day === 'MONDAY' && /^Bulk/.test(t.text))).toHaveLength(
      50
    );
  });
});

describe('list_repeating', () => {
  const birthday = () => ({
    completed: false,
    parent_task_id: null,
    ...todo(20, {
      text: "Sam's birthday",
      day: 'THURSDAY',
      actual_date: '2026-03-05',
      recurring: true,
      repeat_frequency: 'every:1:years',
      person_tag: 'birthday',
    }),
  });

  it('lists every repeating to-do with its schedule and next open day', async () => {
    const { ctx, db } = setup();
    db.tables.todos.push(birthday());
    const result = await listRepeating(ctx, {});
    expect(result.today).toBe('2026-12-11');
    expect(result.repeating).toEqual([
      {
        id: id(12),
        title: 'Stretch',
        repeats: 'daily',
        repeats_text: 'Repeats every day',
        starts: '2026-12-01',
        next_date: '2026-12-11',
        next_id: `${id(12)}_2026-12-11`,
      },
      {
        id: id(10),
        title: 'Weekly review',
        repeats: 'weekly',
        repeats_text: 'Repeats every week',
        starts: '2026-11-02',
        next_date: '2026-12-14',
        next_id: `${id(10)}_2026-12-14`,
        notes: 'Bring numbers',
      },
      {
        id: id(20),
        title: "Sam's birthday",
        repeats: 'every:1:years',
        repeats_text: 'Repeats every year',
        starts: '2026-03-05',
        next_date: '2027-03-05',
        next_id: `${id(20)}_2027-03-05`,
        birthday: true,
      },
    ]);
    expect(result).toMatchObject({ total_matching: 3, returned: 3 });
    expect(db.writes).toEqual([]);
  });

  it('skips days already done or moved away', async () => {
    const { ctx, db } = setup();
    // Stretch: the 12th is done and the 13th was moved; now the 11th is done too
    db.tables.recurring_completions.push({
      user_id: ME,
      todo_id: id(12),
      completion_date: '2026-12-11',
      skipped: false,
    });
    const result = await listRepeating(ctx, { search: 'stretch' });
    expect(result.repeating[0]).toMatchObject({
      next_date: '2026-12-14',
      next_id: `${id(12)}_2026-12-14`,
    });
  });

  it('a to-do that starts later shows its first day', async () => {
    const { ctx } = setup();
    const added = await addTodo(ctx, {
      title: 'Rent',
      due_date: '2027-01-20',
      repeat: 'first-of-month',
    });
    const result = await listRepeating(ctx, { search: 'rent' });
    expect(result.repeating).toEqual([
      {
        id: added.id,
        title: 'Rent',
        repeats: 'first-of-month',
        repeats_text: 'Repeats on the 1st of each month',
        starts: '2027-01-20',
        next_date: '2027-02-01',
        next_id: `${added.id}_2027-02-01`,
      },
    ]);
  });

  it('leaves out other accounts, one-time to-dos, sub-items and the Task Bank', async () => {
    const { ctx, db } = setup();
    db.tables.todos.push({
      completed: false,
      parent_task_id: null,
      ...todo(21, {
        text: 'Banked repeat',
        day: 'TASK_BANK',
        actual_date: '2026-12-01',
        recurring: true,
        repeat_frequency: 'daily',
      }),
    });
    const result = await listRepeating(ctx, {});
    expect(result.repeating.map((t) => t.title)).toEqual(['Stretch', 'Weekly review']);
    expect(JSON.stringify(result)).not.toMatch(/Not my daily/);
  });

  it('a schedule the app cannot read has no next day and goes last', async () => {
    const { ctx, db } = setup();
    db.tables.todos.push({
      completed: false,
      parent_task_id: null,
      ...todo(22, {
        text: 'Broken',
        day: 'FRIDAY',
        actual_date: '2026-12-01',
        recurring: true,
        repeat_frequency: 'every:2:fortnights',
      }),
    });
    const result = await listRepeating(ctx, {});
    expect(result.repeating.at(-1)).toEqual({
      id: id(22),
      title: 'Broken',
      repeats: 'every:2:fortnights',
      repeats_text: null,
      starts: '2026-12-01',
      next_date: null,
    });
  });

  it('searches, caps the answer and checks its input', async () => {
    const { ctx } = setup();
    const byNotes = await listRepeating(ctx, { search: 'NUMBERS' });
    expect(byNotes.repeating.map((t) => t.title)).toEqual(['Weekly review']);
    const capped = await listRepeating(ctx, { limit: 1 });
    expect(capped).toMatchObject({ total_matching: 2, returned: 1, truncated: true });
    await rejects(listRepeating(ctx, { limit: 0 }), /limit/);
    await rejects(listRepeating(ctx, { search: 'x'.repeat(101) }), /too long/);
    await rejects(listRepeating(ctx, { from: '2026-12-01' }), /Unknown field/);
  });

  it('reports a database failure instead of an empty list', async () => {
    const { ctx, db } = setup();
    db.failNext('todos', 'select');
    await rejects(listRepeating(ctx, {}), /Could not load repeating to-dos/);
  });
});

describe('set_repeat', () => {
  it('makes a one-time to-do repeat the way the app does', async () => {
    const { ctx, db } = setup();
    const result = await setRepeat(ctx, { id: id(1), repeat: 'Weekly' });
    expect(db.writes).toEqual([
      {
        table: 'todos',
        op: 'update',
        values: {
          recurring: true,
          repeat_frequency: 'weekly',
          actual_date: '2026-12-11T12:00:00.000Z',
        },
        ids: [id(1)],
      },
    ]);
    expect(result).toMatchObject({
      id: id(1),
      title: 'Call the dentist',
      repeats: 'weekly',
      repeats_text: 'Repeats every week',
      starts: '2026-12-11',
      next_days: [
        { id: `${id(1)}_2026-12-11`, due_date: '2026-12-11' },
        { id: `${id(1)}_2026-12-18`, due_date: '2026-12-18' },
        { id: `${id(1)}_2026-12-25`, due_date: '2026-12-25' },
      ],
    });
    expect(result.previous_repeats).toBeUndefined();
    expect(result.note).toMatch(/now repeats/);
    const listed = await listTodos(ctx, {
      from: '2026-12-11',
      to: '2026-12-18',
      search: 'call the',
    });
    expect(listed.todos.map((t) => t.id)).toEqual([`${id(1)}_2026-12-11`, `${id(1)}_2026-12-18`]);
    // and each day can then be completed on its own
    await completeTodo(ctx, { id: `${id(1)}_2026-12-11` });
    const after = await listRepeating(ctx, { search: 'dentist' });
    expect(after.repeating[0].next_date).toBe('2026-12-18');
  });

  it('an overdue to-do repeats from its own date; the coming days start today', async () => {
    const { ctx, db } = setup();
    const result = await setRepeat(ctx, { id: id(2), repeat: 'every:3:days' });
    expect(db.writes[0].values).toEqual({
      recurring: true,
      repeat_frequency: 'every:3:days',
      actual_date: '2026-11-02T12:00:00.000Z',
    });
    expect(result.starts).toBe('2026-11-02');
    expect(result.next_days.map((d) => d.due_date)).toEqual([
      '2026-12-11',
      '2026-12-14',
      '2026-12-17',
    ]);
  });

  it('changes a repeating to-do’s schedule and starts it on the day given', async () => {
    const { ctx, db } = setup();
    const result = await setRepeat(ctx, { id: `${id(10)}_2026-12-14`, repeat: 'bi-weekly' });
    expect(db.writes).toEqual([
      {
        table: 'todos',
        op: 'update',
        values: {
          recurring: true,
          repeat_frequency: 'bi-weekly',
          actual_date: '2026-12-14T12:00:00.000Z',
        },
        ids: [id(10)],
      },
    ]);
    expect(result).toMatchObject({
      id: id(10),
      repeats: 'bi-weekly',
      repeats_text: 'Repeats every 2 weeks',
      previous_repeats: 'weekly',
      starts: '2026-12-14',
    });
    expect(result.next_days.map((d) => d.due_date)).toEqual([
      '2026-12-14',
      '2026-12-28',
      '2027-01-11',
    ]);
    expect(result.note).toMatch(/now starts on 2026-12-14/);
    const listed = await listTodos(ctx, { from: '2026-12-14', to: '2026-12-28', search: 'review' });
    expect(listed.todos.map((t) => t.due_date)).toEqual(['2026-12-14', '2026-12-28']);
  });

  it('the coming days leave out ones already done or moved away', async () => {
    const { ctx } = setup();
    // Stretch: the 13th was moved to another day
    const result = await setRepeat(ctx, { id: `${id(12)}_2026-12-11`, repeat: 'every-other-day' });
    expect(result.next_days.map((d) => d.due_date)).toEqual([
      '2026-12-11',
      '2026-12-15',
      '2026-12-17',
    ]);
  });

  it('does nothing when the schedule and start day are already those', async () => {
    const { ctx, db } = setup();
    const result = await setRepeat(ctx, { id: `${id(10)}_2026-11-02`, repeat: 'weekly' });
    expect(result).toMatchObject({ unchanged: true, repeats: 'weekly', starts: '2026-11-02' });
    expect(result.note).toMatch(/nothing changed/);
    expect(db.writes).toEqual([]);
  });

  it('refuses the to-dos the app’s Repeat menu is not for', async () => {
    const { ctx, db } = setup();
    db.tables.todos.push({
      completed: false,
      parent_task_id: null,
      ...todo(20, {
        text: "Sam's birthday",
        day: 'THURSDAY',
        actual_date: '2026-03-05',
        recurring: true,
        repeat_frequency: 'every:1:years',
        person_tag: 'birthday',
      }),
    });
    const set = (itemId) => setRepeat(ctx, { id: itemId, repeat: 'daily' });
    await rejects(set(id(6)), /sub-item/);
    await rejects(set(id(4)), /Task Bank/);
    await rejects(set(`${id(20)}_2027-03-05`), /birthday/);
    await rejects(set(id(10)), /ends in _YYYY-MM-DD/);
    await rejects(set(`${id(10)}_2026-12-15`), /does not fall on/);
    await rejects(set(`${id(12)}_2026-12-13`), /already moved/);
    await rejects(set(`${id(1)}_2026-12-11`), /does not repeat/);
    await rejects(set(id(999)), /No to-do found/);
    await rejects(set(id(90)), /No to-do found/);
    await rejects(set(`${id(91)}_2026-12-11`), /No to-do found/);
    await rejects(set('abc'), /not a valid id/);
    expect(db.writes).toEqual([]);
    expect(db.tables.todos.find((t) => t.id === id(91)).repeat_frequency).toBe('daily');
  });

  it('refuses schedules the app does not have', async () => {
    const { ctx, db } = setup();
    for (const bad of [
      'fortnightly',
      'every:0:days',
      'every:366:days',
      'every:25:months',
      'every:11:years',
      'every:2:fortnights',
      'every:1.5:days',
      'every:3:days:extra',
      'days:XX',
      'days:',
      'days:MO;TU',
      'daily; drop table',
      'x'.repeat(41),
    ]) {
      await rejects(
        setRepeat(ctx, { id: id(1), repeat: bad }),
        /not a repeat schedule the app has/
      );
    }
    await rejects(setRepeat(ctx, { id: id(1) }), /"repeat" is required/);
    await rejects(setRepeat(ctx, { id: id(1), repeat: 7 }), /"repeat" is required/);
    await rejects(setRepeat(ctx, { id: id(1), repeat: '  ' }), /"repeat" is required/);
    await rejects(setRepeat(ctx, { repeat: 'daily' }), /"id" is required/);
    await rejects(setRepeat(ctx, { id: id(1), repeat: 'daily', stop: true }), /Unknown field/);
    expect(db.writes).toEqual([]);
  });

  it('accepts every schedule on the app’s menu and its custom picker', async () => {
    const cases = {
      daily: 'daily',
      'every-other-day': 'every-other-day',
      weekdays: 'weekdays',
      weekly: 'weekly',
      'bi-weekly': 'bi-weekly',
      monthly: 'monthly',
      'first-of-month': 'first-of-month',
      'every:1:days': 'every:1:days',
      'every:365:weeks': 'every:365:weeks',
      'every:24:months': 'every:24:months',
      'every:10:years': 'every:10:years',
      'EVERY:06:Weeks': 'every:6:weeks',
      'days:SA,SU': 'days:SU,SA',
      'days:mo,MO,fr': 'days:MO,FR',
    };
    for (const [given, stored] of Object.entries(cases)) {
      const { ctx, db } = setup();
      const result = await setRepeat(ctx, { id: id(1), repeat: given });
      expect(db.writes[0].values.repeat_frequency, given).toBe(stored);
      expect(result.repeats_text, given).toBeTruthy();
      // a schedule years apart has fewer than three days in the look-ahead
      expect(result.next_days.length, given).toBeGreaterThan(0);
      expect(result.next_days[0].due_date >= '2026-12-11', given).toBe(true);
    }
  });

  it('reports a failed save', async () => {
    const { ctx, db } = setup();
    db.failNext('todos', 'update', 'connection reset');
    await rejects(
      setRepeat(ctx, { id: id(1), repeat: 'daily' }),
      /Could not set the repeat: connection reset/
    );
    expect(db.tables.todos.find((t) => t.id === id(1)).recurring).toBe(false);
  });
});

describe('stop_repeat', () => {
  it('turns the series into a one-time to-do on the day kept', async () => {
    const { ctx, db } = setup();
    const result = await stopRepeat(ctx, { id: `${id(10)}_2026-12-14` });
    expect(db.writes).toEqual([
      {
        table: 'todos',
        op: 'update',
        values: {
          recurring: false,
          day: 'MONDAY',
          actual_date: '2026-12-14T12:00:00.000Z',
          completed: false,
          completed_at: null,
        },
        ids: [id(10)],
      },
    ]);
    expect(result).toMatchObject({
      id: id(10),
      title: 'Weekly review',
      due_date: '2026-12-14',
      status: 'open',
      stopped_repeat: 'weekly',
      replaced_id: `${id(10)}_2026-12-14`,
      sub_items: [{ id: id(11), title: 'Check inbox zero', status: 'open' }],
    });
    expect(result.note).toMatch(/no longer repeats/);
    expect(result.warning).toBeUndefined();

    // it is gone from the repeating list, and only the kept day is left
    const repeating = await listRepeating(ctx, {});
    expect(repeating.repeating.map((t) => t.title)).toEqual(['Stretch']);
    const listed = await listTodos(ctx, { from: '2026-11-01', to: '2026-12-31', search: 'review' });
    expect(listed.todos.map((t) => `${t.due_date} ${t.id}`)).toEqual([`2026-12-14 ${id(10)}`]);
    expect(listed.todos[0].repeats).toBeUndefined();
    expect(listed.todos[0].sub_items).toEqual([
      { id: id(11), title: 'Check inbox zero', status: 'open' },
    ]);

    // and it now behaves like any one-time to-do
    const done = await completeTodo(ctx, { id: id(10) });
    expect(done).toMatchObject({ id: id(10), status: 'completed' });
    const moved = await changeDate(ctx, { id: id(10), due_date: '2026-12-16' });
    expect(moved).toMatchObject({ id: id(10), due_date: '2026-12-16' });
  });

  it('a day that was already done stays done, with its sub-item ticks', async () => {
    const { ctx, db } = setup();
    db.tables.recurring_completions.push({
      id: 'c1',
      user_id: ME,
      todo_id: id(10),
      completion_date: '2026-12-07',
      completed_at: '2026-12-07T16:00:00.000Z',
      skipped: false,
    });
    db.tables.recurring_subitem_completions.push({
      id: 's1',
      user_id: ME,
      subitem_id: id(11),
      parent_todo_id: id(10),
      completion_date: '2026-12-07',
      completed_at: '2026-12-07T15:30:00.000Z',
    });
    const result = await stopRepeat(ctx, { id: `${id(10)}_2026-12-07` });
    expect(db.writes).toEqual([
      {
        table: 'todos',
        op: 'update',
        values: {
          recurring: false,
          day: 'MONDAY',
          actual_date: '2026-12-07T12:00:00.000Z',
          completed: true,
          completed_at: '2026-12-07T16:00:00.000Z',
        },
        ids: [id(10)],
      },
      {
        table: 'todos',
        op: 'update',
        values: { completed: true, completed_at: '2026-12-07T15:30:00.000Z' },
        ids: [id(11)],
      },
    ]);
    expect(result).toMatchObject({
      status: 'completed',
      due_date: '2026-12-07',
      sub_items: [{ id: id(11), status: 'completed' }],
    });
    // nothing is left open
    const listed = await listTodos(ctx, { from: '2026-11-01', to: '2026-12-31', search: 'review' });
    expect(listed.todos).toEqual([]);
    // the earlier ticks are kept, not deleted
    expect(db.tables.recurring_completions.some((c) => c.id === 'c1')).toBe(true);
  });

  it('clears a sub-item tick left over from before the to-do repeated', async () => {
    const { ctx, db } = setup();
    Object.assign(
      db.tables.todos.find((t) => t.id === id(11)),
      { completed: true, completed_at: '2026-10-01T00:00:00.000Z' }
    );
    const result = await stopRepeat(ctx, { id: `${id(10)}_2026-12-14` });
    expect(db.writes[1]).toEqual({
      table: 'todos',
      op: 'update',
      values: { completed: false, completed_at: null },
      ids: [id(11)],
    });
    expect(result.sub_items[0].status).toBe('open');
  });

  it('a completed day with no time recorded is stamped now', async () => {
    const { ctx, db } = setup();
    // Stretch on the 12th was ticked with no time in the seed
    await stopRepeat(ctx, { id: `${id(12)}_2026-12-12` });
    expect(db.writes[0].values).toMatchObject({
      completed: true,
      completed_at: NOW.toISOString(),
      day: 'SATURDAY',
    });
  });

  it('set_repeat brings the series back', async () => {
    const { ctx } = setup();
    await stopRepeat(ctx, { id: `${id(10)}_2026-12-14` });
    const again = await setRepeat(ctx, { id: id(10), repeat: 'weekly' });
    expect(again.next_days.map((d) => d.due_date)).toEqual([
      '2026-12-14',
      '2026-12-21',
      '2026-12-28',
    ]);
    const repeating = await listRepeating(ctx, { search: 'review' });
    expect(repeating.repeating[0]).toMatchObject({ id: id(10), repeats: 'weekly' });
  });

  it('refuses what it should not stop, and changes nothing', async () => {
    const { ctx, db } = setup();
    db.tables.todos.push({
      completed: false,
      parent_task_id: null,
      ...todo(20, {
        text: "Sam's birthday",
        day: 'THURSDAY',
        actual_date: '2026-03-05',
        recurring: true,
        repeat_frequency: 'every:1:years',
        person_tag: 'birthday',
      }),
    });
    const stop = (itemId) => stopRepeat(ctx, { id: itemId });
    await rejects(stop(id(1)), /does not repeat/);
    await rejects(stop(`${id(1)}_2026-12-11`), /does not repeat/);
    await rejects(stop(id(4)), /does not repeat/);
    await rejects(stop(id(11)), /sub-item/);
    await rejects(stop(`${id(11)}_2026-12-14`), /sub-item/);
    await rejects(stop(id(10)), /which day to keep/);
    await rejects(stop(`${id(10)}_2026-12-15`), /does not fall on/);
    await rejects(stop(`${id(12)}_2026-12-13`), /already moved/);
    await rejects(stop(`${id(20)}_2027-03-05`), /birthday/);
    await rejects(stop(id(999)), /No to-do found/);
    await rejects(stop(`${id(91)}_2026-12-11`), /No to-do found/);
    await rejects(stop('abc'), /not a valid id/);
    await rejects(stopRepeat(ctx, {}), /"id" is required/);
    await rejects(stopRepeat(ctx, { id: `${id(10)}_2026-12-14`, delete: true }), /Unknown field/);
    expect(db.writes).toEqual([]);
    expect(db.tables.todos.find((t) => t.id === id(91)).recurring).toBe(true);
  });

  it('reports a failed save and leaves the series as it was', async () => {
    const { ctx, db } = setup();
    db.failNext('todos', 'update', 'connection reset');
    await rejects(
      stopRepeat(ctx, { id: `${id(10)}_2026-12-14` }),
      /Could not stop the repeat: connection reset/
    );
    expect(db.tables.todos.find((t) => t.id === id(10)).recurring).toBe(true);
  });

  it('says so when a sub-item tick could not be saved', async () => {
    const { ctx, db } = setup();
    db.tables.recurring_subitem_completions.push({
      id: 's1',
      user_id: ME,
      subitem_id: id(11),
      parent_todo_id: id(10),
      completion_date: '2026-12-14',
      completed_at: '2026-12-14T15:30:00.000Z',
    });
    // the second update, the sub-item's, fails
    let updates = 0;
    const flaky = {
      from: (table) => {
        const query = db.from(table);
        const update = query.update.bind(query);
        query.update = (values) => {
          if (table === 'todos' && ++updates === 2) db.failNext('todos', 'update', 'timeout');
          return update(values);
        };
        return query;
      },
    };
    const result = await stopRepeat({ ...ctx, db: flaky }, { id: `${id(10)}_2026-12-14` });
    expect(result.status).toBe('open');
    expect(result.warning).toMatch(/1 sub-item\(s\) could not be updated/);
    expect(db.tables.todos.find((t) => t.id === id(10)).recurring).toBe(false);
  });
});

describe('create_calendar_invite', () => {
  const read = (link) => Object.fromEntries(new URL(link).searchParams);

  it('builds the app’s calendar link with a time and guests', async () => {
    const { ctx, db } = setup();
    const result = await createCalendarInvite(ctx, {
      todo_id: id(5),
      start: '2026-12-15T14:00',
      end: '2026-12-15T15:30',
      guests: ['sam@example.com', ' Pat@Example.com ', 'SAM@example.com'],
    });
    expect(result.event_link).toMatch(/^https:\/\/calendar\.google\.com\/calendar\/render\?/);
    expect(read(result.event_link)).toEqual({
      action: 'TEMPLATE',
      text: 'Plan trip',
      dates: '20261215T140000/20261215T153000',
      details:
        'Ask about the dentist too\n\nLink: https://example.com/trip\n\nSub-tasks:\n✓ Book hotel\n○ Book flights\n',
      ctz: 'America/Phoenix',
      add: 'sam@example.com,Pat@Example.com',
    });
    expect(result).toMatchObject({
      title: 'Plan trip',
      time_zone: 'America/Phoenix',
      guests: ['sam@example.com', 'Pat@Example.com'],
    });
    expect(result.next_step).toMatch(/pressing Save/);
    expect(db.writes).toEqual([]);
  });

  it('turns a time with an offset into UTC', async () => {
    const { ctx } = setup();
    const result = await createCalendarInvite(ctx, {
      todo_id: id(1),
      start: '2026-12-15T14:00:00-07:00',
      end: '2026-12-15T15:00:00-07:00',
    });
    const params = read(result.event_link);
    expect(params.dates).toBe('20261215T210000Z/20261215T220000Z');
    expect(params.ctz).toBeUndefined();
    expect(params.add).toBeUndefined();
    expect(result.time_zone).toBeUndefined();
  });

  it('a repeating to-do makes a repeating event', async () => {
    const { ctx } = setup();
    const result = await createCalendarInvite(ctx, {
      todo_id: `${id(10)}_2026-12-14`,
      start: '2026-12-14T09:00',
      end: '2026-12-14T09:30',
    });
    expect(read(result.event_link).recur).toBe('RRULE:FREQ=WEEKLY;UNTIL=20271214T235959Z');
    expect(result.repeats).toBe('weekly');
  });

  it('checks times, guests and the id', async () => {
    const { ctx } = setup();
    const ok = { todo_id: id(1), start: '2026-12-15T14:00', end: '2026-12-15T15:00' };
    await rejects(createCalendarInvite(ctx, { ...ok, start: 'tomorrow 2pm' }), /"start"/);
    await rejects(createCalendarInvite(ctx, { ...ok, end: undefined }), /"end"/);
    await rejects(createCalendarInvite(ctx, { ...ok, end: '2026-12-15T13:00' }), /after "start"/);
    await rejects(createCalendarInvite(ctx, { ...ok, end: '2026-12-15T15:00Z' }), /same way/);
    await rejects(createCalendarInvite(ctx, { ...ok, end: '2027-03-01T15:00' }), /too long/);
    await rejects(createCalendarInvite(ctx, { ...ok, start: '2026-02-30T10:00' }), /"start"/);
    await rejects(
      createCalendarInvite(ctx, { ...ok, guests: ['not-an-email'] }),
      /not a valid email/
    );
    await rejects(
      createCalendarInvite(ctx, { ...ok, guests: ['a@b.co, c@d.co'] }),
      /not a valid email/
    );
    await rejects(
      createCalendarInvite(ctx, { ...ok, guests: 'sam@example.com' }),
      /must be a list/
    );
    await rejects(
      createCalendarInvite(ctx, { ...ok, guests: Array(21).fill('a@b.co') }),
      /Too many guests/
    );
    await rejects(createCalendarInvite(ctx, { ...ok, todo_id: id(6) }), /sub-item/);
    await rejects(createCalendarInvite(ctx, { ...ok, todo_id: id(999) }), /No to-do found/);
    await rejects(createCalendarInvite(ctx, { ...ok, todo_id: id(90) }), /No to-do found/);
  });
});

describe('the database’s own row rules', () => {
  it('the tools work when signed in as the owner', async () => {
    const { ctx, db } = setup({ signedInAs: ME });
    await addTodo(ctx, { title: 'Signed-in add', due_date: '2026-12-15' });
    await completeTodo(ctx, { id: `${id(10)}_2026-12-14` });
    await changeDate(ctx, { id: `${id(12)}_2026-12-11`, due_date: '2026-12-20' });
    expect(db.writes).toHaveLength(4);
    await setRepeat(ctx, { id: id(1), repeat: 'weekly' });
    await addTodo(ctx, { title: 'Signed-in repeat', due_date: '2026-12-15', repeat: 'daily' });
    const repeating = await listRepeating(ctx, {});
    expect(repeating.repeating.map((t) => t.title).sort()).toEqual([
      'Call the dentist',
      'Signed-in repeat',
      'Stretch',
      'Weekly review',
    ]);
    expect(db.writes).toHaveLength(6);
    const stopped = await stopRepeat(ctx, { id: `${id(10)}_2026-12-21` });
    expect(stopped).toMatchObject({ id: id(10), status: 'open', due_date: '2026-12-21' });
    expect(db.writes).toHaveLength(7);
  });
});

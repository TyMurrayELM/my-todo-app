// The to-do tools. Each one reads and writes the same rows, in the same
// shape, as the app's src/hooks/useTodos.js, so a change made here looks like
// any other edit when the app next loads. Nothing here deletes a row, and each
// call works on one to-do (or builds one calendar link), except move_todos.
//
// `db` is a Supabase client signed in as the owner, so the database's own
// row rules apply on top of the user_id filters below.

import {
  TASK_BANK,
  actualDateValue,
  addDays,
  dayNameOf,
  daysBetween,
  describeRepeat,
  isDateString,
  normalizeRepeat,
  occursOn,
  todayIn,
} from './lib/dates.ts';
import { buildCalendarLink, parseEventTime } from './lib/calendar.ts';

// Same limits as the app (src/lib/constants.js)
export const MAX_TASK_LENGTH = 500;
export const MAX_NOTES_LENGTH = 2000;

const MAX_SEARCH_LENGTH = 100;
const MAX_RANGE_DAYS = 92;
const DEFAULT_LIST_LIMIT = 100;
const MAX_LIST_LIMIT = 300;
const MAX_GUESTS = 20;
const MAX_EMAIL_LENGTH = 254;
const MAX_EVENT_DAYS = 31;
export const MAX_BULK_MOVE = 50;
export const MAX_REPEAT_LENGTH = 40;
// The longest gap the app allows between two days of a repeating to-do is ten
// years, so the next day is always found inside this many days.
const NEXT_DAY_SEARCH_DAYS = 3700;
const NEXT_DAYS_SHOWN = 3;
// The People screen keeps each person's birthday to-do in step by itself
const BIRTHDAY_TAG = 'birthday';
const PAGE_SIZE = 1000;
const MAX_PAGES = 20;
const ID_CHUNK = 100;

// A problem the caller can fix or should be told about, in plain words.
export class ToolError extends Error {}

// deno-lint-ignore no-explicit-any
type Row = any;

export type ToolContext = {
  // deno-lint-ignore no-explicit-any
  db: any;
  userId: string;
  timeZone: string;
  now?: () => Date;
  // Which account this connection is, for Claude to tell two apart: the
  // signed-in email and the name on the connector's address. Labels only;
  // every read and write goes by userId.
  account?: string | null;
  list?: string | null;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL = /^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>"]+$/;

const nowOf = (ctx: ToolContext) => (ctx.now ? ctx.now() : new Date());

// ---------- input checks ----------

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const readArgs = (args: unknown, allowed: string[]): Record<string, unknown> => {
  if (args === undefined || args === null) return {};
  if (!isPlainObject(args)) throw new ToolError('The arguments must be an object.');
  for (const key of Object.keys(args)) {
    if (!allowed.includes(key)) {
      throw new ToolError(`Unknown field "${key}". Allowed: ${allowed.join(', ')}.`);
    }
  }
  return args;
};

const requiredText = (value: unknown, name: string, max: number): string => {
  if (typeof value !== 'string') throw new ToolError(`"${name}" is required and must be text.`);
  const trimmed = value.trim();
  if (!trimmed) throw new ToolError(`"${name}" cannot be empty.`);
  if (trimmed.length > max) {
    throw new ToolError(
      `"${name}" is too long: ${trimmed.length} characters, the limit is ${max}.`
    );
  }
  return trimmed;
};

const optionalDate = (value: unknown, name: string): string | null => {
  if (value === undefined || value === null || value === '') return null;
  if (!isDateString(value)) {
    throw new ToolError(`"${name}" must be a real date written as YYYY-MM-DD, like 2026-12-15.`);
  }
  return value;
};

const REPEAT_HELP =
  'Use daily, every-other-day, weekdays, weekly, bi-weekly, monthly or first-of-month; or every:N:days, every:N:weeks, every:N:months, every:N:years (like every:3:days; N is 1 to 365 for days and weeks, 1 to 24 for months, 1 to 10 for years); or days: followed by day codes from SU, MO, TU, WE, TH, FR, SA (like days:MO,WE,FR).';

const requiredRepeat = (value: unknown, name: string): string => {
  if (typeof value !== 'string' || !value.trim()) {
    throw new ToolError(`"${name}" is required and must be text. ${REPEAT_HELP}`);
  }
  const repeat = value.length > MAX_REPEAT_LENGTH ? null : normalizeRepeat(value);
  if (!repeat) {
    throw new ToolError(
      `"${value.trim().slice(0, MAX_REPEAT_LENGTH)}" is not a repeat schedule the app has. ${REPEAT_HELP}`
    );
  }
  return repeat;
};

const optionalSearch = (value: unknown): string => {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string') throw new ToolError('"search" must be text.');
  const search = value.trim().toLowerCase();
  if (search.length > MAX_SEARCH_LENGTH) {
    throw new ToolError(`"search" is too long; the limit is ${MAX_SEARCH_LENGTH} characters.`);
  }
  return search;
};

const optionalLimit = (value: unknown): number => {
  if (value === undefined || value === null) return DEFAULT_LIST_LIMIT;
  if (
    typeof value !== 'number' ||
    !Number.isInteger(value) ||
    value < 1 ||
    value > MAX_LIST_LIMIT
  ) {
    throw new ToolError(`"limit" must be a whole number from 1 to ${MAX_LIST_LIMIT}.`);
  }
  return value;
};

type ItemRef = { uuid: string; date: string | null };

// A to-do id is the row's id. One day of a repeating to-do is that id followed
// by _YYYY-MM-DD, the same form the app uses on screen.
const parseItemId = (value: unknown, name: string): ItemRef => {
  if (typeof value !== 'string' || !value.trim()) {
    throw new ToolError(`"${name}" is required. Use an id returned by list_todos.`);
  }
  const text = value.trim();
  const bad = new ToolError(
    `"${name}" is not a valid id. Use an id exactly as list_todos returned it.`
  );
  if (text.length > 60) throw bad;
  const [uuid, date, ...rest] = text.split('_');
  if (rest.length > 0 || !UUID.test(uuid)) throw bad;
  if (date !== undefined && !isDateString(date)) throw bad;
  return { uuid: uuid.toLowerCase(), date: date ?? null };
};

const formatId = (uuid: string, date: string | null) => (date ? `${uuid}_${date}` : uuid);

// ---------- database helpers ----------

const fail = (action: string, error: { message?: string } | null): never => {
  throw new ToolError(
    `Could not ${action}: ${error?.message || 'the database returned an error'}.`
  );
};

// Runs a list query page by page so a long list is never cut off silently.
// deno-lint-ignore no-explicit-any
const fetchAll = async (makeQuery: () => any, action: string): Promise<Row[]> => {
  const rows: Row[] = [];
  for (let page = 0; page < MAX_PAGES; page++) {
    const { data, error } = await makeQuery().range(
      page * PAGE_SIZE,
      page * PAGE_SIZE + PAGE_SIZE - 1
    );
    if (error) fail(action, error);
    rows.push(...(data || []));
    if (!data || data.length < PAGE_SIZE) break;
  }
  return rows;
};

const loadTodo = async (ctx: ToolContext, uuid: string): Promise<Row | null> => {
  const { data, error } = await ctx.db
    .from('todos')
    .select('*')
    .eq('id', uuid)
    .eq('user_id', ctx.userId)
    .maybeSingle();
  if (error) fail('look up the to-do', error);
  return data ?? null;
};

const loadSubItems = async (ctx: ToolContext, parentIds: string[]): Promise<Row[]> => {
  const rows: Row[] = [];
  for (let i = 0; i < parentIds.length; i += ID_CHUNK) {
    const chunk = parentIds.slice(i, i + ID_CHUNK);
    rows.push(
      ...(await fetchAll(
        () =>
          ctx.db
            .from('todos')
            .select('*')
            .eq('user_id', ctx.userId)
            .in('parent_task_id', chunk)
            .order('id'),
        'load sub-items'
      ))
    );
  }
  return rows;
};

const notFound = (id: unknown) =>
  new ToolError(
    `No to-do found with id ${String(id).trim()}. It may have been deleted, or the id is from another account. Call list_todos to get current ids.`
  );

// The app treats a to-do as repeating only outside the Task Bank.
const isRepeating = (row: Row) => !!row.recurring && row.day !== TASK_BANK;

const bySortOrder = (a: Row, b: Row) => {
  const pa = a.sort_order ?? Number.POSITIVE_INFINITY;
  const pb = b.sort_order ?? Number.POSITIVE_INFINITY;
  if (pa !== pb) return pa < pb ? -1 : 1;
  return String(a.created_at ?? '').localeCompare(String(b.created_at ?? ''));
};

const dateOf = (row: Row): string => String(row.actual_date).slice(0, 10);
const titleOf = (row: Row): string => String(row.text ?? '').trim();

const needsDay = (kind: string) =>
  new ToolError(
    `This ${kind} repeats, so the id must say which day: use the id from list_todos, which ends in _YYYY-MM-DD.`
  );

const dayNotExpected = (uuid: string) =>
  new ToolError(`This to-do does not repeat, so its id has no date on the end. Use ${uuid}.`);

const notOnThatDay = (date: string) =>
  new ToolError(`That repeating to-do does not fall on ${date}. Call list_todos for its days.`);

const movedAway = (date: string) =>
  new ToolError(`The ${date} occurrence of that repeating to-do was already moved to another day.`);

const loadCompletion = async (ctx: ToolContext, todoId: string, date: string) => {
  const { data, error } = await ctx.db
    .from('recurring_completions')
    .select('*')
    .eq('user_id', ctx.userId)
    .eq('todo_id', todoId)
    .eq('completion_date', date)
    .maybeSingle();
  if (error) fail('check that day', error);
  return data ?? null;
};

// The first days, from `from` on, that a repeating to-do falls on. `taken`
// leaves out days that are already done or were moved away.
const nextDays = (
  row: Row,
  from: string,
  count: number,
  taken: (date: string) => boolean = () => false
): string[] => {
  const found: string[] = [];
  if (!describeRepeat(row.repeat_frequency)) return found;
  for (let i = 0; i < NEXT_DAY_SEARCH_DAYS && found.length < count; i++) {
    const date = addDays(from, i);
    if (occursOn(row, date) && !taken(date)) found.push(date);
  }
  return found;
};

// ---------- list_todos ----------

export const listTodos = async (ctx: ToolContext, rawArgs: unknown) => {
  const args = readArgs(rawArgs, ['search', 'from', 'to', 'limit']);

  const search = optionalSearch(args.search);
  const limit = optionalLimit(args.limit);

  const today = todayIn(ctx.timeZone, nowOf(ctx));
  let from = optionalDate(args.from, 'from');
  let to = optionalDate(args.to, 'to');
  const hasRange = !!(from || to);
  if (from && !to) to = addDays(from, 6);
  if (to && !from) from = today;
  if (hasRange && from! > to!) {
    throw new ToolError(`"from" (${from}) is after "to" (${to}). Give both dates.`);
  }
  if (hasRange && daysBetween(from!, to!) > MAX_RANGE_DAYS) {
    throw new ToolError(`The date range is too long; the limit is ${MAX_RANGE_DAYS} days.`);
  }
  // Repeating to-dos have no end, so without dates they are listed for the
  // week the app opens on: today and the six days after.
  const windowFrom = hasRange ? from! : today;
  const windowTo = hasRange ? to! : addDays(today, 6);

  const base = () =>
    ctx.db.from('todos').select('*').eq('user_id', ctx.userId).is('parent_task_id', null);

  const [oneTimeRows, bankRows, templateRows, completions, subCompletions] = await Promise.all([
    fetchAll(() => {
      let query = base().eq('recurring', false).eq('completed', false);
      if (hasRange) query = query.gte('actual_date', from).lte('actual_date', to);
      return query.order('actual_date').order('id');
    }, 'load to-dos'),
    hasRange
      ? Promise.resolve([] as Row[])
      : fetchAll(
          () => base().eq('day', TASK_BANK).eq('completed', false).order('id'),
          'load the Task Bank'
        ),
    fetchAll(
      () => base().eq('recurring', true).lte('actual_date', windowTo).order('id'),
      'load repeating to-dos'
    ),
    fetchAll(
      () =>
        ctx.db
          .from('recurring_completions')
          .select('*')
          .eq('user_id', ctx.userId)
          .gte('completion_date', windowFrom)
          .lte('completion_date', windowTo)
          .order('id'),
      'load completed days'
    ),
    fetchAll(
      () =>
        ctx.db
          .from('recurring_subitem_completions')
          .select('*')
          .eq('user_id', ctx.userId)
          .gte('completion_date', windowFrom)
          .lte('completion_date', windowTo)
          .order('id'),
      'load completed sub-items'
    ),
  ]);

  const dated = oneTimeRows.filter((row) => row.day !== TASK_BANK);
  const templates = templateRows.filter(isRepeating);

  const subRows = await loadSubItems(ctx, [
    ...dated.map((r) => r.id),
    ...bankRows.map((r) => r.id),
    ...templates.map((r) => r.id),
  ]);
  const subsByParent = new Map<string, Row[]>();
  for (const sub of subRows) {
    const list = subsByParent.get(sub.parent_task_id) || [];
    list.push(sub);
    subsByParent.set(sub.parent_task_id, list);
  }
  for (const list of subsByParent.values()) list.sort(bySortOrder);

  const doneDays = new Map<string, Row>();
  for (const c of completions) doneDays.set(`${c.todo_id}|${String(c.completion_date)}`, c);
  const doneSubs = new Set<string>();
  for (const c of subCompletions) doneSubs.add(`${c.subitem_id}|${String(c.completion_date)}`);

  type Item = Record<string, unknown> & { sub_items: Record<string, unknown>[] };
  const extras = (row: Row) => ({
    ...(row.notes ? { notes: row.notes } : {}),
    ...(row.url ? { url: row.url } : {}),
  });
  const plainSubs = (row: Row) =>
    (subsByParent.get(row.id) || []).map((sub) => ({
      id: sub.id,
      title: titleOf(sub),
      status: sub.completed ? 'completed' : 'open',
      ...(sub.notes ? { notes: sub.notes } : {}),
    }));

  const withDates: { item: Item; row: Row }[] = [];
  for (const row of dated) {
    withDates.push({
      row,
      item: {
        id: row.id,
        title: titleOf(row),
        due_date: dateOf(row),
        status: 'open',
        ...extras(row),
        sub_items: plainSubs(row),
      },
    });
  }
  for (let date = windowFrom; date <= windowTo; date = addDays(date, 1)) {
    for (const row of templates) {
      if (!occursOn(row, date)) continue;
      // A row for that day means it is done, or was moved to another day
      if (doneDays.has(`${row.id}|${date}`)) continue;
      withDates.push({
        row,
        item: {
          id: formatId(row.id, date),
          title: titleOf(row),
          due_date: date,
          status: 'open',
          repeats: row.repeat_frequency,
          ...extras(row),
          sub_items: (subsByParent.get(row.id) || []).map((sub) => ({
            id: formatId(sub.id, date),
            title: titleOf(sub),
            status: doneSubs.has(`${sub.id}|${date}`) ? 'completed' : 'open',
            ...(sub.notes ? { notes: sub.notes } : {}),
          })),
        },
      });
    }
  }
  withDates.sort(
    (a, b) =>
      String(a.item.due_date).localeCompare(String(b.item.due_date)) || bySortOrder(a.row, b.row)
  );

  const bank: Item[] = [...bankRows].sort(bySortOrder).map((row) => ({
    id: row.id,
    title: titleOf(row),
    due_date: null,
    in_task_bank: true,
    status: 'open',
    ...extras(row),
    sub_items: plainSubs(row),
  }));

  let items: Item[] = [...withDates.map((entry) => entry.item), ...bank];
  if (search) {
    const has = (value: unknown) =>
      typeof value === 'string' && value.toLowerCase().includes(search);
    items = items.filter(
      (item) => has(item.title) || has(item.notes) || item.sub_items.some((sub) => has(sub.title))
    );
  }

  const total = items.length;
  return {
    today,
    ...(ctx.account ? { account: ctx.account } : {}),
    ...(ctx.list ? { list: ctx.list } : {}),
    ...(hasRange
      ? { from, to }
      : {
          note: `No dates were given: this is every open one-time to-do (oldest first), then the Task Bank (no due date). Repeating to-dos are listed for ${windowFrom} to ${windowTo} only.`,
        }),
    total_matching: total,
    returned: Math.min(total, limit),
    ...(total > limit ? { truncated: true } : {}),
    todos: items.slice(0, limit),
  };
};

// ---------- add_todo ----------

export const addTodo = async (ctx: ToolContext, rawArgs: unknown) => {
  const args = readArgs(rawArgs, ['title', 'notes', 'due_date', 'repeat']);
  const title = requiredText(args.title, 'title', MAX_TASK_LENGTH);
  const dueDate = optionalDate(args.due_date, 'due_date');
  const repeat =
    args.repeat === undefined || args.repeat === null
      ? null
      : requiredRepeat(args.repeat, 'repeat');
  if (repeat && !dueDate) {
    throw new ToolError(
      'A repeating to-do needs "due_date": the first day it is due, which the repeat starts from.'
    );
  }

  let notes: string | null = null;
  if (args.notes !== undefined && args.notes !== null) {
    if (typeof args.notes !== 'string') throw new ToolError('"notes" must be text.');
    if (args.notes.length > MAX_NOTES_LENGTH) {
      throw new ToolError(
        `"notes" is too long: ${args.notes.length} characters, the limit is ${MAX_NOTES_LENGTH}.`
      );
    }
    notes = args.notes.trim() ? args.notes : null;
  }

  // With a date the to-do goes on that day's card. Without one it goes to the
  // Task Bank, the app's list for to-dos with no day. The app stamps a Task
  // Bank row with the day before the week on screen; the stamp is never shown.
  // With a repeat the row ends up as the app leaves it after adding a to-do
  // and then picking a schedule from its Repeat menu.
  const today = todayIn(ctx.timeZone, nowOf(ctx));
  const row = {
    user_id: ctx.userId,
    text: title,
    day: dueDate ? dayNameOf(dueDate) : TASK_BANK,
    actual_date: actualDateValue(dueDate ?? addDays(today, -1)),
    completed: false,
    ...(notes ? { notes } : {}),
    ...(repeat ? { recurring: true, repeat_frequency: repeat } : {}),
  };

  const { data, error } = await ctx.db.from('todos').insert([row]).select().single();
  if (error || !data) fail('add the to-do', error);

  if (repeat && dueDate) {
    const days = nextDays(data, dueDate, NEXT_DAYS_SHOWN);
    return {
      id: data.id,
      title: titleOf(data),
      repeats: repeat,
      repeats_text: describeRepeat(repeat),
      starts: dueDate,
      next_days: days.map((date) => ({ id: formatId(data.id, date), due_date: date })),
      status: 'open',
      ...(data.notes ? { notes: data.notes } : {}),
      note: 'This to-do repeats. Each day has its own id, the id followed by _YYYY-MM-DD; use that form to complete or move one day.',
    };
  }

  return {
    id: data.id,
    title: titleOf(data),
    due_date: dueDate,
    ...(dueDate ? {} : { in_task_bank: true }),
    status: 'open',
    ...(data.notes ? { notes: data.notes } : {}),
  };
};

// ---------- complete_todo ----------

const markRowComplete = async (ctx: ToolContext, row: Row, completedAt: string) => {
  const { data, error } = await ctx.db
    .from('todos')
    .update({ completed: true, completed_at: completedAt })
    .eq('id', row.id)
    .eq('user_id', ctx.userId)
    .select('id');
  if (error) fail('mark it complete', error);
  if (!data || data.length === 0) throw notFound(row.id);
};

export const completeTodo = async (ctx: ToolContext, rawArgs: unknown) => {
  const args = readArgs(rawArgs, ['id']);
  const ref = parseItemId(args.id, 'id');
  const row = await loadTodo(ctx, ref.uuid);
  if (!row) throw notFound(args.id);
  const completedAt = nowOf(ctx).toISOString();

  // --- a sub-item ---
  if (row.parent_task_id) {
    const parent = await loadTodo(ctx, row.parent_task_id);
    if (!parent) throw notFound(args.id);
    const result = (extra: Record<string, unknown>) => ({
      id: formatId(row.id, isRepeating(parent) ? ref.date : null),
      title: titleOf(row),
      kind: 'sub-item',
      parent_title: titleOf(parent),
      status: 'completed',
      ...extra,
    });

    if (!isRepeating(parent)) {
      if (ref.date) throw dayNotExpected(row.id);
      if (row.completed) return result({ already_completed: true, completed_at: row.completed_at });
      await markRowComplete(ctx, row, completedAt);
      return result({ completed_at: completedAt });
    }

    // Under a repeating to-do a sub-item is ticked per day, in its own table
    if (!ref.date) throw needsDay('sub-item');
    if (!occursOn(parent, ref.date)) throw notOnThatDay(ref.date);
    const parentDay = await loadCompletion(ctx, parent.id, ref.date);
    if (parentDay?.skipped) throw movedAway(ref.date);

    const { data: existing, error: existingError } = await ctx.db
      .from('recurring_subitem_completions')
      .select('*')
      .eq('user_id', ctx.userId)
      .eq('subitem_id', row.id)
      .eq('completion_date', ref.date)
      .maybeSingle();
    if (existingError) fail('check that sub-item', existingError);
    if (existing) {
      return result({
        day: ref.date,
        already_completed: true,
        completed_at: existing.completed_at,
      });
    }

    const { error } = await ctx.db.from('recurring_subitem_completions').upsert(
      [
        {
          user_id: ctx.userId,
          subitem_id: row.id,
          parent_todo_id: parent.id,
          completion_date: ref.date,
          completed_at: completedAt,
        },
      ],
      { onConflict: 'subitem_id,completion_date' }
    );
    if (error) fail('mark it complete', error);
    return result({ day: ref.date, completed_at: completedAt });
  }

  // --- a to-do ---
  const result = (extra: Record<string, unknown>) => ({
    id: formatId(row.id, isRepeating(row) ? ref.date : null),
    title: titleOf(row),
    kind: 'to-do',
    status: 'completed',
    ...extra,
  });

  if (!isRepeating(row)) {
    if (ref.date) throw dayNotExpected(row.id);
    if (row.completed) return result({ already_completed: true, completed_at: row.completed_at });
    await markRowComplete(ctx, row, completedAt);
    return result({ completed_at: completedAt });
  }

  // One day of a repeating to-do is ticked with a row for that day
  if (!ref.date) throw needsDay('to-do');
  if (!occursOn(row, ref.date)) throw notOnThatDay(ref.date);
  const existing = await loadCompletion(ctx, row.id, ref.date);
  if (existing?.skipped) throw movedAway(ref.date);
  if (existing) {
    return result({ day: ref.date, already_completed: true, completed_at: existing.completed_at });
  }

  const { error } = await ctx.db.from('recurring_completions').upsert(
    [
      {
        user_id: ctx.userId,
        todo_id: row.id,
        completion_date: ref.date,
        completed_at: completedAt,
        skipped: false,
      },
    ],
    { onConflict: 'todo_id,completion_date' }
  );
  if (error) fail('mark it complete', error);
  return result({ day: ref.date, completed_at: completedAt });
};

// ---------- add_subtask ----------

export const addSubtask = async (ctx: ToolContext, rawArgs: unknown) => {
  const args = readArgs(rawArgs, ['todo_id', 'title']);
  const ref = parseItemId(args.todo_id, 'todo_id');
  const title = requiredText(args.title, 'title', MAX_TASK_LENGTH);

  const parent = await loadTodo(ctx, ref.uuid);
  if (!parent) throw notFound(args.todo_id);
  if (parent.parent_task_id) {
    throw new ToolError(
      'That id is a sub-item. Sub-items cannot have their own sub-items; use the id of the to-do above it.'
    );
  }
  const repeating = isRepeating(parent);
  if (ref.date && !repeating) throw dayNotExpected(parent.id);
  if (ref.date && !occursOn(parent, ref.date)) throw notOnThatDay(ref.date);

  // As the app does: the day card it was added from, and the moment it was added
  const day = ref.date ? dayNameOf(ref.date) : (parent.day ?? dayNameOf(dateOf(parent)));
  const { data, error } = await ctx.db
    .from('todos')
    .insert([
      {
        user_id: ctx.userId,
        text: title,
        day,
        actual_date: nowOf(ctx).toISOString(),
        completed: false,
        parent_task_id: parent.id,
      },
    ])
    .select()
    .single();
  if (error || !data) fail('add the sub-item', error);

  return {
    id: formatId(data.id, repeating ? ref.date : null),
    title: titleOf(data),
    status: 'open',
    parent_id: formatId(parent.id, repeating ? ref.date : null),
    parent_title: titleOf(parent),
    ...(repeating
      ? { note: 'The to-do repeats, so this sub-item shows on every day it comes up.' }
      : {}),
  };
};

// ---------- edit_todo ----------

const optionalNotes = (value: unknown, name: string): string | undefined => {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'string') throw new ToolError(`"${name}" must be text.`);
  if (value.length > MAX_NOTES_LENGTH) {
    throw new ToolError(
      `"${name}" is too long: ${value.length} characters, the limit is ${MAX_NOTES_LENGTH}.`
    );
  }
  return value;
};

// Rename a to-do or sub-item, and write, add to or clear its note. The app
// saves these the same way (updateTaskText, updateTaskNotes, updateSubItemText
// and updateSubItemNotes in src/hooks/useTodos.js): one row's `text` and
// `notes`, so a repeating to-do changes on every day it comes up.
export const editTodo = async (ctx: ToolContext, rawArgs: unknown) => {
  const args = readArgs(rawArgs, ['id', 'title', 'notes', 'add_to_notes']);
  const ref = parseItemId(args.id, 'id');
  const title =
    args.title === undefined || args.title === null
      ? undefined
      : requiredText(args.title, 'title', MAX_TASK_LENGTH);
  const notes = optionalNotes(args.notes, 'notes');
  const addition = optionalNotes(args.add_to_notes, 'add_to_notes');
  if (notes !== undefined && addition !== undefined) {
    throw new ToolError(
      'Give "notes" (the whole new note) or "add_to_notes" (text to add to the note), not both.'
    );
  }
  if (addition !== undefined && !addition.trim()) {
    throw new ToolError('"add_to_notes" cannot be empty.');
  }
  if (title === undefined && notes === undefined && addition === undefined) {
    throw new ToolError('Nothing to change. Give "title", "notes" or "add_to_notes".');
  }

  const row = await loadTodo(ctx, ref.uuid);
  if (!row) throw notFound(args.id);
  const parent = row.parent_task_id ? await loadTodo(ctx, row.parent_task_id) : null;
  if (row.parent_task_id && !parent) throw notFound(args.id);
  // A repeating to-do, or a sub-item of one, may be named by one of its days;
  // the change is to the whole series either way.
  const repeating = isRepeating(parent ?? row);
  if (ref.date && !repeating) throw dayNotExpected(row.id);

  if (title !== undefined && !parent && row.person_tag === BIRTHDAY_TAG) {
    throw new ToolError(
      "That is a birthday to-do, which the app's People screen names after the person and would rename back. Change the person's name there instead. Its note can be edited here."
    );
  }

  const oldTitle = titleOf(row);
  const oldNotes: string | null =
    typeof row.notes === 'string' && row.notes.trim() ? row.notes : null;

  let newNotes = oldNotes;
  if (notes !== undefined) newNotes = notes.trim() ? notes : null;
  if (addition !== undefined) {
    newNotes = oldNotes ? `${oldNotes.replace(/\s+$/, '')}\n${addition.trim()}` : addition.trim();
    if (newNotes.length > MAX_NOTES_LENGTH) {
      throw new ToolError(
        `The note would be too long: ${newNotes.length} characters with this added, the limit is ${MAX_NOTES_LENGTH}. The note is ${oldNotes?.length ?? 0} characters now. Shorten what you add, or rewrite the whole note with "notes".`
      );
    }
  }

  const patch: Record<string, unknown> = {};
  if (title !== undefined && title !== oldTitle) patch.text = title;
  if (newNotes !== oldNotes) patch.notes = newNotes;
  const changed = [...('text' in patch ? ['title'] : []), ...('notes' in patch ? ['notes'] : [])];

  const what = parent ? 'sub-item' : 'to-do';
  const answer = (extra: Record<string, unknown>) => ({
    id: formatId(row.id, repeating ? ref.date : null),
    kind: what,
    title: title ?? oldTitle,
    notes: newNotes,
    ...(parent
      ? {
          parent_id: formatId(parent.id, repeating ? ref.date : null),
          parent_title: titleOf(parent),
        }
      : {}),
    ...extra,
  });

  if (Object.keys(patch).length === 0) return answer({ unchanged: true });

  const { data, error } = await ctx.db
    .from('todos')
    .update(patch)
    .eq('id', row.id)
    .eq('user_id', ctx.userId)
    .select('id');
  if (error) fail(`save the ${what}`, error);
  if (!data || data.length === 0) throw notFound(args.id);

  return answer({
    changed,
    // What it said before, so a wrong edit can be put back
    ...(changed.includes('title') ? { previous_title: oldTitle } : {}),
    ...(changed.includes('notes') ? { previous_notes: oldNotes } : {}),
    ...(repeating
      ? {
          note: parent
            ? 'The to-do above it repeats, so this sub-item changed on every day it comes up.'
            : 'This to-do repeats, so it changed on every day it comes up.',
        }
      : {}),
  });
};

// ---------- change_date ----------

export const changeDate = async (ctx: ToolContext, rawArgs: unknown) => {
  const args = readArgs(rawArgs, ['id', 'due_date']);
  const ref = parseItemId(args.id, 'id');
  const dueDate = optionalDate(args.due_date, 'due_date');
  if (!dueDate) throw new ToolError('"due_date" is required, written as YYYY-MM-DD.');

  const row = await loadTodo(ctx, ref.uuid);
  if (!row) throw notFound(args.id);
  if (row.parent_task_id) {
    throw new ToolError(
      'That id is a sub-item. A sub-item has no date of its own; change the date of the to-do above it.'
    );
  }
  const target = { day: dayNameOf(dueDate), actual_date: actualDateValue(dueDate) };

  if (!isRepeating(row)) {
    if (ref.date) throw dayNotExpected(row.id);
    const movedFrom = row.day === TASK_BANK ? null : dateOf(row);
    const { data, error } = await ctx.db
      .from('todos')
      .update(target)
      .eq('id', row.id)
      .eq('user_id', ctx.userId)
      .select('id');
    if (error) fail('change the date', error);
    if (!data || data.length === 0) throw notFound(args.id);
    return {
      id: row.id,
      title: titleOf(row),
      due_date: dueDate,
      moved_from: movedFrom,
      ...(row.day === TASK_BANK ? { moved_out_of_task_bank: true } : {}),
      status: row.completed ? 'completed' : 'open',
    };
  }

  // One day of a repeating to-do. The app moves it by making a one-time copy
  // on the new day and hiding the repeating to-do on the old day; the rest of
  // the series stays as it is.
  if (!ref.date) throw needsDay('to-do');
  if (!occursOn(row, ref.date)) throw notOnThatDay(ref.date);
  const existing = await loadCompletion(ctx, row.id, ref.date);
  if (existing?.skipped) throw movedAway(ref.date);
  if (existing) {
    throw new ToolError(`The ${ref.date} occurrence is already completed, so it was not moved.`);
  }
  if (dueDate === ref.date) {
    return {
      id: formatId(row.id, ref.date),
      title: titleOf(row),
      due_date: dueDate,
      moved_from: ref.date,
      unchanged: true,
      status: 'open',
    };
  }

  const subItems = (await loadSubItems(ctx, [row.id])).sort(bySortOrder);

  const { data: copy, error: copyError } = await ctx.db
    .from('todos')
    .insert([
      {
        user_id: ctx.userId,
        text: titleOf(row),
        ...target,
        completed: false,
        recurring: false,
        url: row.url,
        notes: row.notes,
        ...(row.person_id ? { person_id: row.person_id } : {}),
      },
    ])
    .select('id')
    .single();
  if (copyError || !copy) fail('move the to-do', copyError);

  const { error: skipError } = await ctx.db.from('recurring_completions').upsert(
    [
      {
        user_id: ctx.userId,
        todo_id: row.id,
        completion_date: ref.date,
        completed_at: nowOf(ctx).toISOString(),
        skipped: true,
      },
    ],
    { onConflict: 'todo_id,completion_date' }
  );
  if (skipError) {
    throw new ToolError(
      `A copy was made on ${dueDate} (id ${copy.id}) but the ${ref.date} occurrence could not be hidden: ${skipError.message}. The to-do now shows on both days; remove one in the app.`
    );
  }

  let subItemsCopied = 0;
  let subItemWarning: string | undefined;
  if (subItems.length > 0) {
    const { error: subError } = await ctx.db.from('todos').insert(
      subItems.map((sub) => ({
        user_id: ctx.userId,
        text: titleOf(sub),
        ...target,
        completed: false,
        parent_task_id: copy.id,
      }))
    );
    if (subError) subItemWarning = `The sub-items were not copied: ${subError.message}.`;
    else subItemsCopied = subItems.length;
  }

  return {
    id: copy.id,
    title: titleOf(row),
    due_date: dueDate,
    moved_from: ref.date,
    replaced_id: formatId(row.id, ref.date),
    status: 'open',
    sub_items_copied: subItemsCopied,
    note: `Only the ${ref.date} occurrence moved. It is now a one-time to-do with a new id; the repeating to-do carries on as before.`,
    ...(subItemWarning ? { warning: subItemWarning } : {}),
  };
};

// ---------- move_todos ----------

// Moves several to-dos to one day. Each is moved by change_date, one after the
// other, so a problem with one (a wrong id, a day already completed) is
// reported for that one and the rest still move.
export const moveTodos = async (ctx: ToolContext, rawArgs: unknown) => {
  const args = readArgs(rawArgs, ['ids', 'due_date']);
  if (!Array.isArray(args.ids) || args.ids.length === 0) {
    throw new ToolError('"ids" must be a list with at least one to-do id.');
  }
  if (args.ids.length > MAX_BULK_MOVE) {
    throw new ToolError(
      `Too many to-dos: ${args.ids.length}. One call moves at most ${MAX_BULK_MOVE}; send the rest in another call.`
    );
  }
  const dueDate = optionalDate(args.due_date, 'due_date');
  if (!dueDate) throw new ToolError('"due_date" is required, written as YYYY-MM-DD.');

  // Every id is checked before anything moves; a repeated id counts once
  const ids: string[] = [];
  args.ids.forEach((value: unknown, index: number) => {
    const ref = parseItemId(value, `ids[${index}]`);
    const id = formatId(ref.uuid, ref.date);
    if (!ids.includes(id)) ids.push(id);
  });

  const moved: Row[] = [];
  const notMoved: { id: string; reason: string }[] = [];
  for (const id of ids) {
    try {
      moved.push(await changeDate(ctx, { id, due_date: dueDate }));
    } catch (error) {
      if (!(error instanceof ToolError)) console.error('todo-mcp: move_todos item failed', error);
      notMoved.push({
        id,
        reason:
          error instanceof ToolError
            ? error.message
            : 'Something went wrong on the server for this one.',
      });
    }
  }

  return {
    due_date: dueDate,
    requested: ids.length,
    moved_count: moved.length,
    not_moved_count: notMoved.length,
    moved,
    not_moved: notMoved,
  };
};

// ---------- list_repeating ----------

// Every repeating to-do with its schedule, however far off its next day is.
// list_todos only shows the days inside its date range.
export const listRepeating = async (ctx: ToolContext, rawArgs: unknown) => {
  const args = readArgs(rawArgs, ['search', 'limit']);
  const search = optionalSearch(args.search);
  const limit = optionalLimit(args.limit);
  const today = todayIn(ctx.timeZone, nowOf(ctx));

  const [templateRows, completions] = await Promise.all([
    fetchAll(
      () =>
        ctx.db
          .from('todos')
          .select('*')
          .eq('user_id', ctx.userId)
          .is('parent_task_id', null)
          .eq('recurring', true)
          .order('id'),
      'load repeating to-dos'
    ),
    fetchAll(
      () =>
        ctx.db
          .from('recurring_completions')
          .select('*')
          .eq('user_id', ctx.userId)
          .gte('completion_date', today)
          .order('id'),
      'load completed days'
    ),
  ]);

  const taken = new Set<string>();
  for (const c of completions) taken.add(`${c.todo_id}|${String(c.completion_date)}`);

  let entries = templateRows.filter(isRepeating).map((row) => {
    const starts = dateOf(row);
    const [next] = nextDays(row, starts > today ? starts : today, 1, (date) =>
      taken.has(`${row.id}|${date}`)
    );
    return {
      row,
      item: {
        id: row.id,
        title: titleOf(row),
        repeats: row.repeat_frequency,
        repeats_text: describeRepeat(row.repeat_frequency),
        starts,
        next_date: next ?? null,
        ...(next ? { next_id: formatId(row.id, next) } : {}),
        ...(row.notes ? { notes: row.notes } : {}),
        ...(row.url ? { url: row.url } : {}),
        ...(row.person_tag === BIRTHDAY_TAG ? { birthday: true } : {}),
      },
    };
  });

  if (search) {
    const has = (value: unknown) =>
      typeof value === 'string' && value.toLowerCase().includes(search);
    entries = entries.filter(({ item }) => has(item.title) || has(item.notes));
  }
  // Soonest first; a to-do with no day ahead goes last
  entries.sort((a, b) => {
    const nextA = a.item.next_date ?? '9999';
    const nextB = b.item.next_date ?? '9999';
    return nextA.localeCompare(nextB) || bySortOrder(a.row, b.row);
  });

  const total = entries.length;
  return {
    today,
    note: 'next_date is the next day, today included, that is not yet done. Use next_id to complete or move that day, in set_repeat to change the schedule, or in stop_repeat to end it.',
    total_matching: total,
    returned: Math.min(total, limit),
    ...(total > limit ? { truncated: true } : {}),
    repeating: entries.slice(0, limit).map((entry) => entry.item),
  };
};

// ---------- set_repeat ----------

// The app's Repeat menu: makes a to-do repeat, or changes how a repeating one
// repeats. Either way the app writes the schedule and starts it on the day
// card the menu was opened from.
export const setRepeat = async (ctx: ToolContext, rawArgs: unknown) => {
  const args = readArgs(rawArgs, ['id', 'repeat']);
  const ref = parseItemId(args.id, 'id');
  const repeat = requiredRepeat(args.repeat, 'repeat');

  const row = await loadTodo(ctx, ref.uuid);
  if (!row) throw notFound(args.id);
  if (row.parent_task_id) {
    throw new ToolError(
      'That id is a sub-item. A sub-item follows the to-do above it; set the repeat on that to-do.'
    );
  }
  if (row.day === TASK_BANK) {
    throw new ToolError(
      'That to-do is in the Task Bank, so it has no day for a repeat to start from. Give it a date with change_date first, then set the repeat.'
    );
  }
  if (row.person_tag === BIRTHDAY_TAG) {
    throw new ToolError(
      "That is a birthday to-do, which the app's People screen keeps on the person's birthday every year. Change the birthday there instead."
    );
  }

  const wasRepeating = isRepeating(row);
  let starts: string;
  if (wasRepeating) {
    if (!ref.date) throw needsDay('to-do');
    if (!occursOn(row, ref.date)) throw notOnThatDay(ref.date);
    const existing = await loadCompletion(ctx, row.id, ref.date);
    if (existing?.skipped) throw movedAway(ref.date);
    starts = ref.date;
  } else {
    if (ref.date) throw dayNotExpected(row.id);
    starts = dateOf(row);
  }

  const previous = wasRepeating ? row.repeat_frequency : null;
  const unchanged = wasRepeating && previous === repeat && dateOf(row) === starts;
  const updated = { ...row, recurring: true, repeat_frequency: repeat, actual_date: starts };

  if (!unchanged) {
    const { data, error } = await ctx.db
      .from('todos')
      .update({
        recurring: true,
        repeat_frequency: repeat,
        actual_date: actualDateValue(starts),
      })
      .eq('id', row.id)
      .eq('user_id', ctx.userId)
      .select('id');
    if (error) fail('set the repeat', error);
    if (!data || data.length === 0) throw notFound(args.id);
  }

  // The coming days, leaving out any already done or moved away
  const today = todayIn(ctx.timeZone, nowOf(ctx));
  const from = starts > today ? starts : today;
  const taken = new Set<string>();
  if (wasRepeating) {
    const { data, error } = await ctx.db
      .from('recurring_completions')
      .select('*')
      .eq('user_id', ctx.userId)
      .eq('todo_id', row.id)
      .gte('completion_date', from);
    // The repeat is already saved; a failed read here only means nothing is left out
    if (!error) for (const c of data || []) taken.add(String(c.completion_date));
  }
  const days = nextDays(updated, from, NEXT_DAYS_SHOWN, (date) => taken.has(date));
  const movedStart = wasRepeating && dateOf(row) !== starts;
  return {
    id: row.id,
    title: titleOf(row),
    repeats: repeat,
    repeats_text: describeRepeat(repeat),
    ...(previous ? { previous_repeats: previous } : {}),
    starts,
    next_days: days.map((date) => ({ id: formatId(row.id, date), due_date: date })),
    ...(unchanged ? { unchanged: true } : {}),
    note: !wasRepeating
      ? 'This to-do now repeats. Each day has its own id, the id followed by _YYYY-MM-DD; use that form to complete or move one day.'
      : unchanged
        ? 'It already repeats this way from that day, so nothing changed.'
        : movedStart
          ? `The schedule now starts on ${starts}, as it does in the app. Days before that no longer show; next_days lists the coming open ones.`
          : 'The schedule changed; next_days lists the coming open days.',
  };
};

// ---------- stop_repeat ----------

// The app has no "stop repeating" button (its only way to end a series is to
// delete it), so this has no app code to copy. It turns the repeating to-do
// into an ordinary one-time to-do on the day named, written the way the app
// writes any one-time to-do, so the app shows it like one. No row is deleted:
// the ticks for earlier days stay in the database and come back if the repeat
// is set again.
export const stopRepeat = async (ctx: ToolContext, rawArgs: unknown) => {
  const args = readArgs(rawArgs, ['id']);
  const ref = parseItemId(args.id, 'id');

  const row = await loadTodo(ctx, ref.uuid);
  if (!row) throw notFound(args.id);
  if (row.parent_task_id) {
    throw new ToolError(
      'That id is a sub-item. A sub-item follows the to-do above it; stop the repeat on that to-do.'
    );
  }
  if (!isRepeating(row)) {
    throw new ToolError(
      'That to-do does not repeat, so there is nothing to stop. It may already have been stopped; call list_repeating to see what repeats.'
    );
  }
  if (row.person_tag === BIRTHDAY_TAG) {
    throw new ToolError(
      "That is a birthday to-do, which the app's People screen keeps on the person's birthday every year. To end it, clear the birthday there instead."
    );
  }
  if (!ref.date) {
    throw new ToolError(
      'This to-do repeats, so the id must say which day to keep as a one-time to-do: use an id ending in _YYYY-MM-DD, such as next_id from list_repeating.'
    );
  }
  if (!occursOn(row, ref.date)) throw notOnThatDay(ref.date);
  const dayRow = await loadCompletion(ctx, row.id, ref.date);
  if (dayRow?.skipped) throw movedAway(ref.date);

  // The kept day's state moves onto the rows themselves, where a one-time
  // to-do and its sub-items hold it.
  const subItems = (await loadSubItems(ctx, [row.id])).sort(bySortOrder);
  const subDone = new Map<string, string | null>();
  if (subItems.length > 0) {
    const { data, error } = await ctx.db
      .from('recurring_subitem_completions')
      .select('*')
      .eq('user_id', ctx.userId)
      .eq('parent_todo_id', row.id)
      .eq('completion_date', ref.date);
    if (error) fail('load the sub-items', error);
    for (const c of data || []) subDone.set(c.subitem_id, c.completed_at ?? null);
  }

  const completedAt = dayRow ? (dayRow.completed_at ?? nowOf(ctx).toISOString()) : null;
  const { data, error } = await ctx.db
    .from('todos')
    .update({
      recurring: false,
      day: dayNameOf(ref.date),
      actual_date: actualDateValue(ref.date),
      completed: !!dayRow,
      completed_at: completedAt,
    })
    .eq('id', row.id)
    .eq('user_id', ctx.userId)
    .select('id');
  if (error) fail('stop the repeat', error);
  if (!data || data.length === 0) throw notFound(args.id);

  let subItemsFailed = 0;
  for (const sub of subItems) {
    const done = subDone.has(sub.id);
    if (!!sub.completed === done) continue;
    const { error: subError } = await ctx.db
      .from('todos')
      .update({
        completed: done,
        completed_at: done ? (subDone.get(sub.id) ?? nowOf(ctx).toISOString()) : null,
      })
      .eq('id', sub.id)
      .eq('user_id', ctx.userId);
    if (subError) subItemsFailed++;
  }

  return {
    id: row.id,
    title: titleOf(row),
    due_date: ref.date,
    status: dayRow ? 'completed' : 'open',
    stopped_repeat: row.repeat_frequency,
    replaced_id: formatId(row.id, ref.date),
    sub_items: subItems.map((sub) => ({
      id: sub.id,
      title: titleOf(sub),
      status: subDone.has(sub.id) ? 'completed' : 'open',
    })),
    note: `It no longer repeats. It is now a one-time to-do on ${ref.date}, ${dayRow ? 'completed, as that day was' : 'still open'}, with the id above (no date on the end); its other days no longer show. Setting a repeat on it again with set_repeat brings the series back.`,
    ...(subItemsFailed > 0
      ? {
          warning: `${subItemsFailed} sub-item(s) could not be updated and may show the wrong tick; check them in the app.`,
        }
      : {}),
  };
};

// ---------- create_calendar_invite ----------

export const createCalendarInvite = async (ctx: ToolContext, rawArgs: unknown) => {
  const args = readArgs(rawArgs, ['todo_id', 'start', 'end', 'guests']);
  const ref = parseItemId(args.todo_id, 'todo_id');

  const timeHelp =
    "Write it as YYYY-MM-DDTHH:MM, like 2026-12-15T14:00 (read in the owner's time zone), or with an offset, like 2026-12-15T14:00:00-07:00.";
  const start = parseEventTime(args.start);
  if (!start) throw new ToolError(`"start" is missing or not a real date and time. ${timeHelp}`);
  const end = parseEventTime(args.end);
  if (!end) throw new ToolError(`"end" is missing or not a real date and time. ${timeHelp}`);
  if (start.kind !== end.kind) {
    throw new ToolError(
      '"start" and "end" must be written the same way: both with an offset, or both without.'
    );
  }
  if (end.ms <= start.ms) throw new ToolError('"end" must be after "start".');
  if (end.ms - start.ms > MAX_EVENT_DAYS * 24 * 60 * 60 * 1000) {
    throw new ToolError(`The event is too long; the limit is ${MAX_EVENT_DAYS} days.`);
  }

  const guests: string[] = [];
  if (args.guests !== undefined && args.guests !== null) {
    if (!Array.isArray(args.guests))
      throw new ToolError('"guests" must be a list of email addresses.');
    if (args.guests.length > MAX_GUESTS) {
      throw new ToolError(`Too many guests; the limit is ${MAX_GUESTS}.`);
    }
    const seen = new Set<string>();
    for (const guest of args.guests) {
      const email = typeof guest === 'string' ? guest.trim() : '';
      if (!email || email.length > MAX_EMAIL_LENGTH || !EMAIL.test(email)) {
        throw new ToolError(`"${String(guest).slice(0, 80)}" is not a valid email address.`);
      }
      if (seen.has(email.toLowerCase())) continue;
      seen.add(email.toLowerCase());
      guests.push(email);
    }
  }

  const row = await loadTodo(ctx, ref.uuid);
  if (!row) throw notFound(args.todo_id);
  if (row.parent_task_id) {
    throw new ToolError(
      'That id is a sub-item. Calendar invites are made from a to-do; use the id of the to-do above it.'
    );
  }
  const repeating = isRepeating(row);
  if (ref.date && !repeating) throw dayNotExpected(row.id);
  if (ref.date && !occursOn(row, ref.date)) throw notOnThatDay(ref.date);

  const subRows = (await loadSubItems(ctx, [row.id])).sort(bySortOrder);
  const doneSubs = new Set<string>();
  if (repeating && ref.date && subRows.length > 0) {
    const { data, error } = await ctx.db
      .from('recurring_subitem_completions')
      .select('*')
      .eq('user_id', ctx.userId)
      .eq('parent_todo_id', row.id)
      .eq('completion_date', ref.date);
    if (error) fail('load the sub-items', error);
    for (const c of data || []) doneSubs.add(c.subitem_id);
  }

  const { url, recurrence } = buildCalendarLink({
    task: {
      text: titleOf(row),
      notes: row.notes,
      url: row.url,
      recurring: repeating,
      repeatFrequency: row.repeat_frequency || 'daily',
      subItems: subRows.map((sub) => ({
        text: titleOf(sub),
        completed: repeating ? doneSubs.has(sub.id) : !!sub.completed,
      })),
    },
    start,
    end,
    guests,
    timeZone: ctx.timeZone,
  });

  return {
    event_link: url,
    title: titleOf(row),
    start: String(args.start).trim(),
    end: String(args.end).trim(),
    ...(start.kind === 'local' ? { time_zone: ctx.timeZone } : {}),
    guests,
    ...(recurrence ? { repeats: row.repeat_frequency || 'daily' } : {}),
    next_step:
      'Nothing is on the calendar yet. Opening event_link shows the event filled in, in Google Calendar; pressing Save there creates it and emails the guests.',
  };
};

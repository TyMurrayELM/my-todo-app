// An in-memory stand-in for the Supabase client, for tests only. It answers
// the handful of query-builder calls tools.ts makes the way the real database
// does: date columns keep only the day, new rows get the table's defaults, and
// a signed-in user can only see and write their own rows. It refuses every
// delete, so a test fails if the tools ever try one.

const DATE_COLUMNS = ['actual_date', 'completion_date'];

const TABLE_DEFAULTS = {
  todos: () => ({
    completed: false,
    recurring: false,
    repeat_frequency: 'daily',
    url: null,
    notes: null,
    completed_at: null,
    parent_task_id: null,
    sort_order: null,
    person_id: null,
    day: null,
  }),
  recurring_completions: () => ({ skipped: false }),
  recurring_subitem_completions: () => ({}),
};

const normalize = (row) => {
  const out = { ...row };
  for (const column of DATE_COLUMNS) {
    if (typeof out[column] === 'string') out[column] = out[column].slice(0, 10);
  }
  return out;
};

export function createFakeDb({ seed = {}, signedInAs = null } = {}) {
  let counter = 0;
  const nextId = () => `00000000-0000-4000-8000-${String(++counter).padStart(12, '0')}`;
  const tables = { todos: [], recurring_completions: [], recurring_subitem_completions: [] };
  const writes = [];
  const failures = [];

  const fill = (table, row) =>
    normalize({
      id: row.id ?? nextId(),
      created_at: new Date(Date.UTC(2026, 0, 1, 0, 0, counter)).toISOString(),
      ...TABLE_DEFAULTS[table](),
      ...row,
    });

  for (const [table, rows] of Object.entries(seed)) {
    tables[table] = rows.map((row) => fill(table, row));
  }

  const rlsError = { message: 'new row violates row-level security policy' };
  const visible = (row) => !signedInAs || row.user_id === signedInAs;

  class Query {
    constructor(table) {
      if (!tables[table]) throw new Error(`fakeDb: unknown table ${table}`);
      this.table = table;
      this.op = 'select';
      this.filters = [];
      this.orders = [];
      this.window = null;
      this.returning = true;
      this.one = null;
    }

    select() {
      this.returning = true;
      return this;
    }
    insert(rows) {
      this.op = 'insert';
      this.payload = rows;
      this.returning = false;
      return this;
    }
    update(values) {
      this.op = 'update';
      this.payload = values;
      this.returning = false;
      return this;
    }
    upsert(rows, options = {}) {
      this.op = 'upsert';
      this.payload = rows;
      this.onConflict = (options.onConflict || 'id').split(',');
      this.returning = false;
      return this;
    }
    delete() {
      throw new Error('fakeDb: delete is not allowed');
    }

    eq(column, value) {
      this.filters.push((row) => row[column] === value);
      return this;
    }
    neq(column, value) {
      // SQL: NULL <> value is not true
      this.filters.push((row) => row[column] != null && row[column] !== value);
      return this;
    }
    is(column, value) {
      this.filters.push((row) => (value === null ? row[column] == null : row[column] === value));
      return this;
    }
    in(column, values) {
      this.filters.push((row) => values.includes(row[column]));
      return this;
    }
    gte(column, value) {
      this.filters.push((row) => row[column] != null && row[column] >= value);
      return this;
    }
    lte(column, value) {
      this.filters.push((row) => row[column] != null && row[column] <= value);
      return this;
    }
    order(column, { ascending = true } = {}) {
      this.orders.push({ column, ascending });
      return this;
    }
    range(from, to) {
      this.window = [from, to];
      return this;
    }
    limit(count) {
      this.window = [0, count - 1];
      return this;
    }
    single() {
      this.one = 'single';
      return this;
    }
    maybeSingle() {
      this.one = 'maybe';
      return this;
    }

    then(resolve, reject) {
      return Promise.resolve()
        .then(() => this.run())
        .then(resolve, reject);
    }

    run() {
      const failAt = failures.findIndex((f) => f.table === this.table && f.op === this.op);
      if (failAt >= 0) {
        const [failure] = failures.splice(failAt, 1);
        return { data: null, error: { message: failure.message } };
      }

      const rows = tables[this.table];
      let result;

      if (this.op === 'select') {
        result = rows.filter((row) => visible(row) && this.filters.every((f) => f(row)));
      } else if (this.op === 'insert') {
        if (this.payload.some((row) => !visible(row))) return { data: null, error: rlsError };
        writes.push({ table: this.table, op: 'insert', rows: this.payload });
        result = this.payload.map((row) => fill(this.table, row));
        rows.push(...result);
      } else if (this.op === 'update') {
        result = rows.filter((row) => visible(row) && this.filters.every((f) => f(row)));
        writes.push({
          table: this.table,
          op: 'update',
          values: this.payload,
          ids: result.map((row) => row.id),
        });
        for (const row of result) Object.assign(row, normalize(this.payload));
      } else {
        if (this.payload.some((row) => !visible(row))) return { data: null, error: rlsError };
        writes.push({
          table: this.table,
          op: 'upsert',
          rows: this.payload,
          onConflict: this.onConflict.join(','),
        });
        result = this.payload.map((row) => {
          const incoming = normalize(row);
          const existing = rows.find((r) => this.onConflict.every((c) => r[c] === incoming[c]));
          if (existing) return Object.assign(existing, incoming);
          const created = fill(this.table, row);
          rows.push(created);
          return created;
        });
      }

      result = [...result];
      for (const { column, ascending } of [...this.orders].reverse()) {
        result.sort((a, b) => {
          const av = a[column];
          const bv = b[column];
          if (av === bv) return 0;
          if (av == null) return 1;
          if (bv == null) return -1;
          return (av < bv ? -1 : 1) * (ascending ? 1 : -1);
        });
      }
      if (this.window) result = result.slice(this.window[0], this.window[1] + 1);
      result = result.map((row) => ({ ...row }));

      if (this.one) {
        if (result.length > 1 || (this.one === 'single' && result.length === 0)) {
          return {
            data: null,
            error: { message: 'JSON object requested, multiple (or no) rows returned' },
          };
        }
        return { data: this.returning ? (result[0] ?? null) : null, error: null };
      }
      return { data: this.returning ? result : null, error: null };
    }
  }

  return {
    from: (table) => new Query(table),
    // test helpers
    tables,
    writes,
    failNext: (table, op, message = 'the database is unavailable') =>
      failures.push({ table, op, message }),
  };
}

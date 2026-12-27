// A delete that can still be undone: which rows it covers, how they leave the
// screen and how they come back. `tasks` is the week as useTodos keeps it (day
// name -> task list). Row ids are database ids, so one id covers every day of a
// repeating task and a sub-item under every day of its parent.

export const rowId = (task) => task.originalId || task.id;

export const withoutRows = (tasks, ids) => {
  const gone = new Set(ids);
  return Object.fromEntries(
    Object.entries(tasks).map(([day, list]) => [
      day,
      list
        .filter((t) => !gone.has(rowId(t)))
        .map((t) =>
          t.subItems?.some((s) => gone.has(s.id))
            ? { ...t, subItems: t.subItems.filter((s) => !gone.has(s.id)) }
            : t
        ),
    ])
  );
};

// Puts the rows back from `before` (the tasks as they were), leaving every
// other change made since. Days missing from `before` are left alone.
export const withRowsBack = (tasks, before, ids) => {
  const back = new Set(ids);
  const next = { ...tasks };
  Object.entries(before).forEach(([day, oldList]) => {
    const oldById = new Map(oldList.map((t) => [t.id, t]));
    const list = (tasks[day] || []).map((t) => {
      const have = new Set((t.subItems || []).map((s) => s.id));
      const subs = (oldById.get(t.id)?.subItems || []).filter(
        (s) => back.has(s.id) && !have.has(s.id)
      );
      return subs.length ? { ...t, subItems: [...(t.subItems || []), ...subs] } : t;
    });
    const have = new Set(list.map((t) => t.id));
    next[day] = [...list, ...oldList.filter((t) => back.has(rowId(t)) && !have.has(t.id))];
  });
  return next;
};

import { useState, useEffect, useLayoutEffect, useCallback, useRef } from 'react';
import { supabase } from '../lib/supabase';
import { isValidUrl } from '../lib/utils';
import {
  DAY_NAMES,
  computeMoveTargetDate,
  getLocalDateString,
  getISOStringForLocalDate,
} from '../lib/dates';
import { groupTodosByDay } from '../lib/groupTodosByDay';
import { rolloverPlan, rolloverUpdates } from '../lib/rollover';
import { log, logError } from '../lib/log';
import { MAX_TASK_LENGTH, MAX_NOTES_LENGTH, MAX_URL_LENGTH } from '../lib/constants';

// localStorage key of the saved copy of the week (cleared on sign-out)
export const WEEK_CACHE_KEY = 'todoWeekCache';

// How long a deleted task can be brought back
const UNDO_MS = 6000;
// The delete waiting for Undo ({ id, user, until }), kept on the device so it
// still happens if the app is closed before it reached the database
const HELD_DELETE_KEY = 'todoHeldDelete';
const writeHeldDelete = (value) => {
  try {
    if (value) localStorage.setItem(HELD_DELETE_KEY, JSON.stringify(value));
    else localStorage.removeItem(HELD_DELETE_KEY);
  } catch {
    // blocked storage: the delete still runs when the time is up
  }
};
const readHeldDelete = () => {
  try {
    return JSON.parse(localStorage.getItem(HELD_DELETE_KEY) || 'null');
  } catch {
    return null;
  }
};
const deleteRow = async ({ id, user }) => {
  const { error } = await supabase.from('todos').delete().eq('id', id).eq('user_id', user);
  return error;
};

// Owns the week's task data and every Supabase read/write. UI-only state
// (day selection, bulk-mode selection, editing/input state, modals) stays
// in App; bulk actions receive explicit task-id lists and report UI resets
// through clearBulkSelection so behavior matches the pre-hook code exactly.
export function useTodos({
  session,
  days,
  currentDate,
  isNavigating,
  getDateForDay,
  clearBulkSelection,
}) {
  const [tasks, setTasks] = useState(() => {
    return {
      ...DAY_NAMES.reduce((acc, day) => ({ ...acc, [day]: [] }), {}),
      TASK_BANK: [],
    };
  });
  const [isLoading, setIsLoading] = useState(false);
  const [fetchError, setFetchError] = useState(null);
  const [isRepeating, setIsRepeating] = useState(false);
  // Track tasks that are visually complete but not yet sorted (for animation delay)
  const [pendingCompletions, setPendingCompletions] = useState({});
  // Toast message shown when a background save fails and the optimistic
  // update is rolled back; auto-dismisses.
  const [saveError, setSaveError] = useState(null);
  const saveErrorTimeoutRef = useRef(null);
  // The deleted task that Undo can still bring back. Its row stays in the
  // database until then; hiddenIds keeps it off the screen meanwhile.
  const [heldDelete, setHeldDelete] = useState(null);
  const heldDeleteRef = useRef(null);
  const hiddenIdsRef = useRef(new Set());

  const reportSaveError = (message) => {
    setSaveError(message);
    if (saveErrorTimeoutRef.current) clearTimeout(saveErrorTimeoutRef.current);
    saveErrorTimeoutRef.current = setTimeout(() => {
      saveErrorTimeoutRef.current = null;
      setSaveError(null);
    }, 5000);
  };

  const dismissSaveError = () => {
    if (saveErrorTimeoutRef.current) {
      clearTimeout(saveErrorTimeoutRef.current);
      saveErrorTimeoutRef.current = null;
    }
    setSaveError(null);
  };

  // Monotonic id so a slow response from an older fetch can't
  // overwrite the result of a newer one (e.g. rapid week navigation).
  const fetchSeqRef = useRef(0);
  // Seq of the last fetch that finished; differs from fetchSeqRef while a
  // fetch is still in flight.
  const fetchDoneSeqRef = useRef(0);
  // True once a week load has succeeded in this session
  const loadedOnceRef = useRef(false);
  const intendedCompletionsRef = useRef({});
  const completionTimeoutsRef = useRef({});
  // Maps a just-added sub-item's temp id to a promise of its real DB id.
  // Actions on the sub-item await this instead of sending the temp id to
  // the database; resolves to null if the insert failed.
  const pendingSubItemIdsRef = useRef(new Map());

  const resolveSubItemId = async (subItemId) => {
    const pending = pendingSubItemIdsRef.current.get(subItemId);
    return pending ? await pending : subItemId;
  };

  // Moves unfinished one-time to-dos from earlier days onto today (the rule is
  // in lib/rollover.js). Runs once per user and day while the app is open;
  // loads that overlap wait for the same run. A failure never blocks the load:
  // the to-dos stay on their old day and the next load tries again.
  const rolloverRef = useRef({ key: null, run: null });
  const rollOverUnfinished = useCallback((userId) => {
    const plan = rolloverPlan();
    if (!plan) return null;
    const key = `${userId}|${plan.before}`;
    if (rolloverRef.current.key === key) return rolloverRef.current.run;
    // The rows the rule covers; an update repeats the checks, so a to-do that
    // was finished a moment ago on another device is left alone.
    const covered = (query) =>
      query
        .eq('user_id', userId)
        .is('parent_task_id', null)
        .eq('recurring', false)
        .eq('completed', false)
        .neq('day', 'TASK_BANK')
        .gte('actual_date', plan.from)
        .lt('actual_date', plan.before);
    const run = (async () => {
      const found = await covered(supabase.from('todos').select('*'));
      const results = found.error
        ? [found]
        : await Promise.all(
            rolloverUpdates(found.data || [], plan).map(({ ids, values }) =>
              covered(supabase.from('todos').update(values)).in('id', ids)
            )
          );
      const error = results.find((r) => r.error)?.error;
      if (error) {
        logError('Error moving unfinished todos to today:', error);
        if (rolloverRef.current.key === key) rolloverRef.current = { key: null, run: null };
      }
    })();
    rolloverRef.current = { key, run };
    return run;
  }, []);

  const fetchTodos = useCallback(async () => {
    if (!session || isNavigating) return;

    const fetchSeq = ++fetchSeqRef.current;
    const isCurrent = () => fetchSeq === fetchSeqRef.current;
    const failFetch = (label, error) => {
      logError(label, error);
      if (isCurrent()) {
        fetchDoneSeqRef.current = fetchSeq;
        setFetchError(error.message || 'Could not load your tasks');
        setIsLoading(false);
      }
    };

    setIsLoading(true);
    setFetchError(null);

    // A delete the app was closed on before it reached the database
    const leftover = readHeldDelete();
    if (leftover?.user === session.user.id && leftover.until <= Date.now()) {
      hiddenIdsRef.current.add(leftover.id);
      const error = await deleteRow(leftover);
      if (error) logError('Error finishing a delete:', error);
      else if (readHeldDelete()?.id === leftover.id) writeHeldDelete(null);
    }

    await rollOverUnfinished(session.user.id);
    if (!isCurrent()) return; // superseded by a newer fetch

    const start = getDateForDay(0);
    const end = getDateForDay(6);
    end.setHours(23, 59, 59, 999);

    const startStr = getLocalDateString(start);
    const endStr = getLocalDateString(end);

    log('Fetching todos between:', startStr, 'and', endStr);

    // Round trip 1, all at once: parent tasks plus the week's completion
    // rows. Completions are filtered by user + week only (not by task id),
    // so they don't have to wait for the parent list.
    // For recurring tasks, we need their start date to be <= endStr (they could have started before our week)
    // For non-recurring tasks, we need them to be within our date range
    const [parentsRes, completionsRes, subCompletionsRes] = await Promise.all([
      supabase
        .from('todos')
        .select('*')
        .eq('user_id', session.user.id)
        .is('parent_task_id', null)
        .or(
          `day.eq.TASK_BANK,and(recurring.eq.true,actual_date.lte.${endStr}T23:59:59.999Z),and(recurring.eq.false,actual_date.gte.${startStr}T00:00:00.000Z,actual_date.lte.${endStr}T23:59:59.999Z)`
        )
        .order('sort_order', { ascending: true, nullsFirst: false })
        .order('created_at'),
      supabase
        .from('recurring_completions')
        .select('*')
        .eq('user_id', session.user.id)
        .gte('completion_date', startStr)
        .lte('completion_date', endStr),
      supabase
        .from('recurring_subitem_completions')
        .select('*')
        .eq('user_id', session.user.id)
        .gte('completion_date', startStr)
        .lte('completion_date', endStr),
    ]);

    if (parentsRes.error) {
      failFetch('Error fetching parent todos:', parentsRes.error);
      return;
    }
    // A failed completions fetch must NOT fall through to rendering —
    // every recurring task would show incomplete and invite re-completes.
    if (completionsRes.error) {
      failFetch('Error fetching completions:', completionsRes.error);
      return;
    }
    if (subCompletionsRes.error) {
      failFetch('Error fetching sub-item completions:', subCompletionsRes.error);
      return;
    }
    const parentTodos = parentsRes.data;
    const completionRecords = completionsRes.data || [];
    const subItemCompletionRecords = subCompletionsRes.data || [];

    // Round trip 2: sub-items of those parents
    const parentIds = parentTodos.map((t) => t.id);
    let subItemTodos = [];

    if (parentIds.length > 0) {
      const { data: subItems, error: subItemsError } = await supabase
        .from('todos')
        .select('*')
        .eq('user_id', session.user.id)
        .in('parent_task_id', parentIds);

      if (subItemsError) {
        failFetch('Error fetching sub-items:', subItemsError);
        return;
      }
      subItemTodos = subItems || [];
    }

    // Combine parent tasks and sub-items
    const allTodos = [...parentTodos, ...subItemTodos].filter(
      (t) => !hiddenIdsRef.current.has(t.id)
    );
    log('Fetched todos:', allTodos);

    const todosByDay = groupTodosByDay({
      todos: allTodos,
      completions: completionRecords,
      subItemCompletions: subItemCompletionRecords,
      days,
      getDateForDay,
    });
    log('Final tasks by day:', todosByDay);
    if (!isCurrent()) return; // superseded by a newer fetch
    fetchDoneSeqRef.current = fetchSeq;
    loadedOnceRef.current = true;
    setTasks(todosByDay);
    setIsLoading(false);
  }, [session, isNavigating, days, getDateForDay, rollOverUnfinished]);

  const fetchTodosRef = useRef(fetchTodos);
  useEffect(() => {
    fetchTodosRef.current = fetchTodos;
  });

  // Send the waiting delete to the database: when the Undo time is up, when
  // another task is deleted, or when the app is left.
  const commitDelete = useCallback(async () => {
    const held = heldDeleteRef.current;
    if (!held) return;
    clearTimeout(held.timer);
    heldDeleteRef.current = null;
    setHeldDelete(null);
    writeHeldDelete({ id: held.id, user: held.user, until: 0 });
    const error = await deleteRow(held);
    // Closing the app can cut the request off: leave it for the next load
    if (error && document.hidden) return;
    if (readHeldDelete()?.id === held.id) writeHeldDelete(null);
    if (error) {
      logError('Error deleting todo:', error);
      reportSaveError("Couldn't delete task");
      hiddenIdsRef.current.delete(held.id);
      await fetchTodosRef.current(); // put the task back
    }
  }, []);
  useEffect(() => {
    const onHide = () => {
      if (document.hidden) commitDelete();
    };
    document.addEventListener('visibilitychange', onHide);
    return () => document.removeEventListener('visibilitychange', onHide);
  }, [commitDelete]);

  // `tasks` is keyed by day name, so when the viewed week changes the old
  // lists would sit under the new dates until the fetch lands. Before the
  // browser paints the new week, file each list under its real date and
  // rebuild the cards from that per-date cache: days already seen show at
  // once, days never seen show empty. The fetch then brings the truth.
  const dayCacheRef = useRef(new Map()); // 'YYYY-MM-DD' -> task list
  const viewDatesRef = useRef(null); // day name -> 'YYYY-MM-DD' of the week on screen
  useLayoutEffect(() => {
    const dateOf = {};
    days.forEach((d, i) => {
      dateOf[d] = getLocalDateString(getDateForDay(i));
    });
    const prev = viewDatesRef.current;
    viewDatesRef.current = dateOf;
    if (!prev || DAY_NAMES.every((d) => prev[d] === dateOf[d])) return;

    fetchSeqRef.current++; // a load of the old week must not land on the new one
    setTasks((cur) => {
      DAY_NAMES.forEach((d) => dayCacheRef.current.set(prev[d], cur[d]));
      const next = { TASK_BANK: cur.TASK_BANK };
      DAY_NAMES.forEach((d) => {
        next[d] = dayCacheRef.current.get(dateOf[d]) || [];
      });
      return next;
    });
  }, [days, getDateForDay]);

  // Instant first paint: the week from today is saved on this device (per
  // user, each day's list under its real date) and shown on the next open
  // while the real load runs. Saved by date, so a copy written yesterday
  // still fills six of today's seven cards.
  const userId = session?.user?.id;
  useLayoutEffect(() => {
    if (!userId || loadedOnceRef.current) return;
    try {
      const saved = JSON.parse(localStorage.getItem(WEEK_CACHE_KEY) || 'null');
      if (!saved || saved.user !== userId || !saved.byDate) return;
      const today = new Date();
      // One-time read of device storage once the user is known, before paint
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setTasks((cur) => {
        const next = { ...cur, TASK_BANK: saved.bank || [] };
        for (let i = 0; i < 7; i++) {
          const date = new Date(today);
          date.setDate(today.getDate() + i);
          next[DAY_NAMES[date.getDay()]] = saved.byDate[getLocalDateString(date)] || [];
        }
        return next;
      });
    } catch {
      // unreadable or blocked storage: just wait for the load
    }
  }, [userId]);

  useEffect(() => {
    if (!userId || !loadedOnceRef.current) return;
    const dates = days.map((_, i) => getLocalDateString(getDateForDay(i)));
    if (dates[0] !== getLocalDateString(new Date())) return; // only the week from today
    const settled = (list) => list.filter((t) => !t.pending);
    try {
      const byDate = {};
      days.forEach((d, i) => {
        byDate[dates[i]] = settled(tasks[d]);
      });
      localStorage.setItem(
        WEEK_CACHE_KEY,
        JSON.stringify({ user: userId, byDate, bank: settled(tasks.TASK_BANK) })
      );
    } catch {
      // storage full or blocked: the app works without the saved copy
    }
  }, [tasks, userId, days, getDateForDay]);

  useEffect(() => {
    if (session && !isNavigating) {
      fetchTodosRef.current();
    }
  }, [session, currentDate, isNavigating]);

  // The date a move counts from. Task Bank tasks have no date of their own,
  // so "Next Day" etc. count from the real today, not the week being viewed.
  const getMoveFromDate = (day) => {
    if (day === 'TASK_BANK') {
      const today = new Date();
      today.setHours(0, 0, 0, 0);
      return today;
    }
    return getDateForDay(days.indexOf(day));
  };

  // Bulk move tasks
  const bulkMoveTasks = async (taskIds, moveType, day) => {
    // Snapshot tasks before removing from UI
    const tasksToMove = taskIds.map((id) => tasks[day].find((t) => t.id === id)).filter(Boolean);

    if (tasksToMove.length === 0) return;

    // Optimistic: remove all selected tasks from UI at once
    const taskIdSet = new Set(taskIds);
    setTasks((prev) => ({
      ...prev,
      [day]: prev[day].filter((t) => !taskIdSet.has(t.id)),
    }));
    clearBulkSelection();

    // Calculate target date (same for all tasks in the batch)
    const targetDate = computeMoveTargetDate(moveType, getMoveFromDate(day));
    const targetDayName = DAY_NAMES[targetDate.getDay()];
    const targetActualDate = getISOStringForLocalDate(targetDate);

    // Fire all DB operations in parallel
    await Promise.all(
      tasksToMove.map(async (task) => {
        try {
          if (task.isRecurringInstance) {
            const { data: newTask } = await supabase
              .from('todos')
              .insert([
                {
                  user_id: session.user.id,
                  text: task.text,
                  day: targetDayName,
                  actual_date: targetActualDate,
                  completed: false,
                  recurring: false,
                  url: task.url,
                  notes: task.notes,
                  ...(task.personId ? { person_id: task.personId } : {}),
                },
              ])
              .select('id')
              .single()
              .throwOnError();
            await supabase
              .from('recurring_completions')
              .upsert(
                [
                  {
                    user_id: session.user.id,
                    todo_id: task.originalId,
                    completion_date: task.instanceDate,
                    completed_at: new Date().toISOString(),
                    skipped: true,
                  },
                ],
                { onConflict: 'todo_id,completion_date' }
              )
              .throwOnError();
            if (newTask && task.subItems && task.subItems.length > 0) {
              await supabase
                .from('todos')
                .insert(
                  task.subItems.map((sub) => ({
                    user_id: session.user.id,
                    text: sub.text,
                    day: targetDayName,
                    actual_date: targetActualDate,
                    completed: false,
                    parent_task_id: newTask.id,
                  }))
                )
                .throwOnError();
            }
          } else {
            await supabase
              .from('todos')
              .update({
                day: targetDayName,
                actual_date: targetActualDate,
              })
              .eq('id', task.id)
              .eq('user_id', session.user.id)
              .throwOnError();
          }
        } catch (error) {
          logError('Error in bulk move:', error);
          reportSaveError("Couldn't move some tasks");
        }
      })
    );

    // Single refresh to sync everything
    await fetchTodos();
  };

  // Bulk repeat tasks
  const bulkRepeatTasks = async (taskIds, frequency, day) => {
    // Snapshot non-recurring tasks to repeat
    const tasksToRepeat = taskIds
      .map((id) => tasks[day].find((t) => t.id === id))
      .filter((t) => t && !t.recurring);

    if (tasksToRepeat.length === 0) {
      clearBulkSelection();
      return;
    }

    const taskIdSet = new Set(tasksToRepeat.map((t) => t.id));
    const clickedTaskDate = new Date(getDateForDay(days.indexOf(day)));
    clickedTaskDate.setHours(0, 0, 0, 0);
    const actualDate = getISOStringForLocalDate(clickedTaskDate);

    // Optimistic: mark all selected tasks as recurring at once
    setTasks((prev) => ({
      ...prev,
      [day]: prev[day].map((t) =>
        taskIdSet.has(t.id) ? { ...t, recurring: true, repeatFrequency: frequency } : t
      ),
    }));
    clearBulkSelection();

    // Fire all DB updates in parallel
    await Promise.all(
      tasksToRepeat.map(async (task) => {
        try {
          const taskId = task.originalId || task.id;
          await supabase
            .from('todos')
            .update({
              recurring: true,
              repeat_frequency: frequency,
              actual_date: actualDate,
            })
            .eq('id', taskId)
            .eq('user_id', session.user.id)
            .throwOnError();
        } catch (error) {
          logError('Error in bulk repeat:', error);
          reportSaveError("Couldn't set repeat on some tasks");
        }
      })
    );

    await fetchTodos();
  };

  // Bulk delete tasks
  const bulkDeleteTasks = async (taskIds, day) => {
    const confirmDelete = window.confirm(
      `Are you sure you want to delete ${taskIds.length} task(s)?`
    );
    if (!confirmDelete) return;

    // Snapshot tasks before removing from UI
    const tasksToDelete = taskIds.map((id) => tasks[day].find((t) => t.id === id)).filter(Boolean);

    if (tasksToDelete.length === 0) return;

    // Optimistic: remove all selected tasks from UI at once
    const taskIdSet = new Set(taskIds);
    const recurringOriginalIds = new Set(
      tasksToDelete.filter((t) => t.recurring).map((t) => t.originalId || t.id)
    );

    setTasks((prev) => {
      const updated = { ...prev };
      if (recurringOriginalIds.size > 0) {
        // Recurring tasks appear across all days
        Object.keys(updated).forEach((dayKey) => {
          updated[dayKey] = updated[dayKey].filter(
            (t) => !taskIdSet.has(t.id) && !recurringOriginalIds.has(t.originalId)
          );
        });
      } else {
        updated[day] = prev[day].filter((t) => !taskIdSet.has(t.id));
      }
      return updated;
    });
    clearBulkSelection();

    // Fire all DB deletes in parallel
    await Promise.all(
      tasksToDelete.map(async (task) => {
        try {
          const actualId = task.isRecurringInstance ? task.originalId : task.id;
          await supabase
            .from('todos')
            .delete()
            .eq('id', actualId)
            .eq('user_id', session.user.id)
            .throwOnError();
        } catch (error) {
          logError('Error in bulk delete:', error);
          reportSaveError("Couldn't delete some tasks");
        }
      })
    );

    await fetchTodos();
  };

  // Bulk complete tasks
  const bulkCompleteTasks = async (taskIds, day) => {
    // Snapshot incomplete tasks to complete
    const tasksToComplete = taskIds
      .map((id) => tasks[day].find((t) => t.id === id))
      .filter((t) => t && !t.completed);

    if (tasksToComplete.length === 0) {
      clearBulkSelection();
      return;
    }

    const completedAt = new Date().toISOString();
    const taskIdSet = new Set(tasksToComplete.map((t) => t.id));

    // Optimistic: mark all selected tasks as completed at once
    setTasks((prev) => ({
      ...prev,
      [day]: prev[day].map((t) =>
        taskIdSet.has(t.id) ? { ...t, completed: true, completedAt } : t
      ),
    }));
    clearBulkSelection();

    // Fire all DB updates in parallel
    let anyFailed = false;
    await Promise.all(
      tasksToComplete.map(async (task) => {
        try {
          if (task.isRecurringInstance) {
            await supabase
              .from('recurring_completions')
              .upsert(
                [
                  {
                    user_id: session.user.id,
                    todo_id: task.originalId,
                    completion_date: task.instanceDate,
                    completed_at: completedAt,
                    skipped: false,
                  },
                ],
                { onConflict: 'todo_id,completion_date' }
              )
              .throwOnError();
          } else {
            await supabase
              .from('todos')
              .update({
                completed: true,
                completed_at: completedAt,
              })
              .eq('id', task.id)
              .eq('user_id', session.user.id)
              .throwOnError();
          }
        } catch (error) {
          logError('Error in bulk complete:', error);
          reportSaveError("Couldn't complete some tasks");
          anyFailed = true;
        }
      })
    );
    // Untick whatever did not save
    if (anyFailed) await fetchTodos();
  };

  const moveTask = async (taskId, fromDay, moveType = 'next-day') => {
    const task = tasks[fromDay].find((t) => t.id === taskId);
    if (!task) return;

    // Calculate the target date based on move type
    const targetDate = computeMoveTargetDate(moveType, getMoveFromDate(fromDay));
    const targetDayName = DAY_NAMES[targetDate.getDay()];

    // The visible card the target date lands on, if it is in this week
    const targetDateStr = getLocalDateString(targetDate);
    const targetIndex = days.findIndex(
      (_, i) => getLocalDateString(getDateForDay(i)) === targetDateStr
    );
    const targetCard = targetIndex >= 0 ? days[targetIndex] : null;
    if (targetCard === fromDay) return; // already on that date

    // Optimistic: the task leaves its card at once and, when the target is
    // on screen, lands there. A moved recurring instance becomes a new row,
    // so it only shows on the target after the refetch below.
    setTasks((prev) => {
      const next = { ...prev, [fromDay]: prev[fromDay].filter((t) => t.id !== taskId) };
      if (targetCard && !task.isRecurringInstance) {
        next[targetCard] = [...next[targetCard], task];
      }
      return next;
    });

    if (task.isRecurringInstance) {
      // For recurring instances: create a one-time task on target date
      // and mark today as skipped

      // 1. Create one-time task on target date
      const { data: newTask, error: createError } = await supabase
        .from('todos')
        .insert([
          {
            user_id: session.user.id,
            text: task.text,
            day: targetDayName,
            actual_date: getISOStringForLocalDate(targetDate),
            completed: false,
            recurring: false,
            url: task.url,
            notes: task.notes,
            ...(task.personId ? { person_id: task.personId } : {}),
          },
        ])
        .select('id')
        .single();

      if (createError) {
        logError('Error creating moved task:', createError);
        reportSaveError("Couldn't move task");
        await fetchTodos(); // put the task back
        return;
      }

      // 2. Mark today's instance as skipped (hidden, not completed)
      const { error: skipError } = await supabase.from('recurring_completions').upsert(
        [
          {
            user_id: session.user.id,
            todo_id: task.originalId,
            completion_date: task.instanceDate,
            completed_at: new Date().toISOString(),
            skipped: true,
          },
        ],
        { onConflict: 'todo_id,completion_date' }
      );

      if (skipError) {
        logError('Error skipping today:', skipError);
        reportSaveError("Couldn't move task");
        await fetchTodos(); // put the task back
        return;
      }

      // 3. Copy sub-items to the new task if any exist
      if (task.subItems && task.subItems.length > 0) {
        if (newTask) {
          const subItemsToCreate = task.subItems.map((sub) => ({
            user_id: session.user.id,
            text: sub.text,
            day: targetDayName,
            actual_date: getISOStringForLocalDate(targetDate),
            completed: false,
            parent_task_id: newTask.id,
          }));

          await supabase.from('todos').insert(subItemsToCreate);
        }
      }
    } else {
      // For regular tasks: just move them normally
      const { error } = await supabase
        .from('todos')
        .update({
          day: targetDayName,
          actual_date: getISOStringForLocalDate(targetDate),
        })
        .eq('id', taskId)
        .eq('user_id', session.user.id);

      if (error) {
        logError('Error moving todo:', error);
        reportSaveError("Couldn't move task");
        await fetchTodos(); // put the task back
        return;
      }
    }

    // Refresh todos to show the change
    await fetchTodos();
  };

  // Add a task; returns true when it was saved (on false the caller puts
  // the text back in its input)
  const addTask = async (text, day) => {
    if (!text.trim()) return false;
    if (typeof text !== 'string' || text.trim().length > MAX_TASK_LENGTH) return false;
    const taskDate = getDateForDay(days.indexOf(day));
    const actualDate = getISOStringForLocalDate(taskDate);

    // Optimistic: show the task at once. It stays `pending` (dimmed, not
    // interactive) until the insert returns its real id, so no action can
    // reach the database with the temp id.
    const tempId = `temp_${Date.now()}`;
    setTasks((prev) => ({
      ...prev,
      [day]: [
        ...prev[day],
        { id: tempId, text: text.trim(), completed: false, subItems: [], pending: true },
      ],
    }));

    const { data, error } = await supabase
      .from('todos')
      .insert([
        {
          user_id: session.user.id,
          text: text.trim(),
          day: day,
          actual_date: actualDate,
          completed: false,
        },
      ])
      .select()
      .single();

    if (error) {
      logError('Error adding todo:', error);
      reportSaveError("Couldn't add task");
      setTasks((prev) => ({ ...prev, [day]: prev[day].filter((t) => t.id !== tempId) }));
      return false;
    }

    // Swap the temp row for the saved one
    setTasks((prev) => ({
      ...prev,
      [day]: prev[day].map((t) =>
        t.id === tempId ? { id: data.id, text: data.text, completed: false, subItems: [] } : t
      ),
    }));
    // A week load that was running during the insert may not include the
    // new row and would wipe the swap above — reload once to be sure.
    if (fetchSeqRef.current !== fetchDoneSeqRef.current) fetchTodos();
    return true;
  };

  // Add a sub-item under a parent task
  const addSubItem = async (parentTaskId, day, text) => {
    if (!text.trim()) return;
    if (typeof text !== 'string' || text.trim().length > MAX_TASK_LENGTH) return;

    const parentTask = tasks[day].find(
      (t) => t.id === parentTaskId || t.originalId === parentTaskId
    );
    if (!parentTask) return;

    // Use originalId for recurring tasks, regular id for one-time tasks
    const actualParentId = parentTask.originalId || parentTask.id;

    // Create temporary ID for optimistic update
    const tempId = `temp_${Date.now()}`;
    let resolveRealId;
    pendingSubItemIdsRef.current.set(
      tempId,
      new Promise((resolve) => {
        resolveRealId = resolve;
      })
    );
    const savedText = text.trim();
    const newSubItem = {
      id: tempId,
      text: savedText,
      completed: false,
      completedAt: null,
      parentTaskId: actualParentId,
      isRecurringSubItem: parentTask.recurring || false,
    };

    // Optimistic update - add to UI immediately
    setTasks((prev) => ({
      ...prev,
      [day]: prev[day].map((task) =>
        task.id === parentTaskId || task.originalId === parentTaskId
          ? { ...task, subItems: [...(task.subItems || []), newSubItem] }
          : task
      ),
    }));

    // Sync to database
    try {
      const { data, error } = await supabase
        .from('todos')
        .insert([
          {
            user_id: session.user.id,
            text: savedText,
            day: day,
            actual_date: new Date().toISOString(),
            completed: false,
            parent_task_id: actualParentId,
          },
        ])
        .select()
        .single();

      if (error) throw error;

      // Replace temp ID with real ID
      setTasks((prev) => ({
        ...prev,
        [day]: prev[day].map((task) =>
          task.id === parentTaskId || task.originalId === parentTaskId
            ? {
                ...task,
                subItems: task.subItems.map((sub) =>
                  sub.id === tempId ? { ...sub, id: data.id } : sub
                ),
              }
            : task
        ),
      }));
      resolveRealId(data.id);
    } catch (error) {
      logError('Error adding sub-item:', error);
      reportSaveError("Couldn't add sub-item");
      // Revert optimistic update on failure
      setTasks((prev) => ({
        ...prev,
        [day]: prev[day].map((task) =>
          task.id === parentTaskId || task.originalId === parentTaskId
            ? { ...task, subItems: task.subItems.filter((sub) => sub.id !== tempId) }
            : task
        ),
      }));
      resolveRealId(null);
    }
  };

  // Toggle sub-item completion
  const toggleSubItem = async (subItemId, day) => {
    const parentTask = tasks[day].find(
      (task) => task.subItems && task.subItems.some((sub) => sub.id === subItemId)
    );

    if (!parentTask) return;

    const subItem = parentTask.subItems.find((sub) => sub.id === subItemId);
    const newCompleted = !subItem.completed;
    const completedAt = newCompleted ? new Date().toISOString() : null;

    // Optimistic update - update UI immediately
    setTasks((prev) => ({
      ...prev,
      [day]: prev[day].map((task) =>
        task.id === parentTask.id
          ? {
              ...task,
              subItems: task.subItems.map((sub) =>
                sub.id === subItemId
                  ? { ...sub, completed: newCompleted, completedAt: completedAt }
                  : sub
              ),
            }
          : task
      ),
    }));

    // Then sync to database in background
    let realId = subItemId;
    try {
      // A just-added sub-item may still be saving; wait for its real id
      realId = await resolveSubItemId(subItemId);
      if (realId === null) return; // insert failed; addSubItem already reverted the UI

      if (subItem.isRecurringSubItem && parentTask.isRecurringInstance) {
        // Handle recurring sub-item - use completion tracking table
        if (newCompleted) {
          const { error } = await supabase.from('recurring_subitem_completions').upsert(
            [
              {
                user_id: session.user.id,
                subitem_id: realId,
                parent_todo_id: parentTask.originalId,
                completion_date: parentTask.instanceDate,
                completed_at: completedAt,
              },
            ],
            { onConflict: 'subitem_id,completion_date' }
          );

          if (error) throw error;
        } else {
          const { error } = await supabase
            .from('recurring_subitem_completions')
            .delete()
            .eq('subitem_id', realId)
            .eq('completion_date', parentTask.instanceDate)
            .eq('user_id', session.user.id);

          if (error) throw error;
        }
      } else {
        // Handle regular sub-item - update the todo directly
        const { error } = await supabase
          .from('todos')
          .update({
            completed: newCompleted,
            completed_at: completedAt,
          })
          .eq('id', realId)
          .eq('user_id', session.user.id);

        if (error) throw error;
      }
    } catch (error) {
      logError('Error updating sub-item:', error);
      reportSaveError("Couldn't update sub-item");
      // Revert optimistic update on failure (the temp id may have been
      // swapped for the real id since the optimistic update)
      setTasks((prev) => ({
        ...prev,
        [day]: prev[day].map((task) =>
          task.id === parentTask.id
            ? {
                ...task,
                subItems: task.subItems.map((sub) =>
                  sub.id === subItemId || sub.id === realId
                    ? { ...sub, completed: !newCompleted, completedAt: subItem.completedAt }
                    : sub
                ),
              }
            : task
        ),
      }));
    }
  };

  // Delete a sub-item
  const deleteSubItem = async (subItemId, day) => {
    // Find the parent task and sub-item for potential revert
    const parentTask = tasks[day].find(
      (task) => task.subItems && task.subItems.some((sub) => sub.id === subItemId)
    );
    const deletedSubItem = parentTask?.subItems.find((sub) => sub.id === subItemId);

    // Optimistic update - remove from UI immediately
    setTasks((prev) => ({
      ...prev,
      [day]: prev[day].map((task) =>
        task.subItems && task.subItems.some((sub) => sub.id === subItemId)
          ? { ...task, subItems: task.subItems.filter((sub) => sub.id !== subItemId) }
          : task
      ),
    }));

    // Sync to database
    try {
      // A just-added sub-item may still be saving; wait for its real id
      const realId = await resolveSubItemId(subItemId);
      if (realId === null) return; // insert failed; nothing in the DB to delete

      const { error } = await supabase
        .from('todos')
        .delete()
        .eq('id', realId)
        .eq('user_id', session.user.id);

      if (error) throw error;
    } catch (error) {
      logError('Error deleting sub-item:', error);
      reportSaveError("Couldn't delete sub-item");
      // Revert optimistic update on failure
      if (parentTask && deletedSubItem) {
        setTasks((prev) => ({
          ...prev,
          [day]: prev[day].map((task) =>
            task.id === parentTask.id
              ? { ...task, subItems: [...task.subItems, deletedSubItem] }
              : task
          ),
        }));
      }
    }
  };

  // Update a sub-item's note. Every day's card that shows the parent gets it
  // (a recurring task's instances share their sub-items).
  const updateSubItemNotes = async (subItemId, day, notes) => {
    if (notes && (typeof notes !== 'string' || notes.length > MAX_NOTES_LENGTH)) return;
    const parentTask = tasks[day]?.find((task) =>
      task.subItems?.some((sub) => sub.id === subItemId)
    );
    if (!parentTask) return;
    const oldNotes = parentTask.subItems.find((sub) => sub.id === subItemId)?.notes ?? null;
    const value = notes && notes.trim() ? notes : null;

    const apply = (ids, v) =>
      setTasks((prev) =>
        Object.fromEntries(
          Object.entries(prev).map(([d, list]) => [
            d,
            Array.isArray(list)
              ? list.map((task) =>
                  task.subItems?.some((sub) => ids.includes(sub.id))
                    ? {
                        ...task,
                        subItems: task.subItems.map((sub) =>
                          ids.includes(sub.id) ? { ...sub, notes: v } : sub
                        ),
                      }
                    : task
                )
              : list,
          ])
        )
      );

    apply([subItemId], value);

    let realId = subItemId;
    try {
      // A just-added sub-item may still be saving; wait for its real id
      realId = await resolveSubItemId(subItemId);
      if (realId === null) return;
      const { error } = await supabase
        .from('todos')
        .update({ notes: value })
        .eq('id', realId)
        .eq('user_id', session.user.id);
      if (error) throw error;
    } catch (error) {
      logError('Error updating sub-item notes:', error);
      reportSaveError("Couldn't save note");
      apply([subItemId, realId], oldNotes);
    }
  };

  // Update sub-item text
  const updateSubItemText = async (subItemId, day, newText) => {
    if (!newText.trim()) return;
    if (typeof newText !== 'string' || newText.trim().length > MAX_TASK_LENGTH) return;

    const parentTask = tasks[day].find(
      (task) => task.subItems && task.subItems.some((sub) => sub.id === subItemId)
    );
    if (!parentTask) return;

    const oldSubItem = parentTask.subItems.find((sub) => sub.id === subItemId);
    const oldText = oldSubItem?.text;

    // Optimistic update
    setTasks((prev) => ({
      ...prev,
      [day]: prev[day].map((task) =>
        task.id === parentTask.id
          ? {
              ...task,
              subItems: task.subItems.map((sub) =>
                sub.id === subItemId ? { ...sub, text: newText.trim() } : sub
              ),
            }
          : task
      ),
    }));

    // Sync to database
    let realId = subItemId;
    try {
      // A just-added sub-item may still be saving; wait for its real id
      realId = await resolveSubItemId(subItemId);
      if (realId === null) return; // insert failed; addSubItem already reverted the UI

      const { error } = await supabase
        .from('todos')
        .update({ text: newText.trim() })
        .eq('id', realId)
        .eq('user_id', session.user.id);

      if (error) throw error;
    } catch (error) {
      logError('Error updating sub-item text:', error);
      reportSaveError("Couldn't save sub-item");
      // Revert on failure (the temp id may have been swapped for the real id)
      setTasks((prev) => ({
        ...prev,
        [day]: prev[day].map((task) =>
          task.id === parentTask.id
            ? {
                ...task,
                subItems: task.subItems.map((sub) =>
                  sub.id === subItemId || sub.id === realId ? { ...sub, text: oldText } : sub
                ),
              }
            : task
        ),
      }));
    }
  };

  // Toggle a task's completion (mobile double-tap priming stays in App)
  const toggleTask = async (taskId, day) => {
    const task = tasks[day].find((t) => t.id === taskId);
    if (!task) return;

    // Read the latest intended state — during the 400ms commit window, a fresh
    // click should toggle from the in-flight value, not the not-yet-committed
    // task.completed value.
    const currentlyCompleted = Object.prototype.hasOwnProperty.call(
      intendedCompletionsRef.current,
      taskId
    )
      ? intendedCompletionsRef.current[taskId]
      : task.completed;

    const newCompleted = !currentlyCompleted;
    const completedAt = newCompleted ? new Date().toISOString() : null;
    intendedCompletionsRef.current[taskId] = newCompleted;

    // Cancel any pending commit for this task — we're updating the intent
    if (completionTimeoutsRef.current[taskId]) {
      clearTimeout(completionTimeoutsRef.current[taskId]);
      delete completionTimeoutsRef.current[taskId];
    }

    if (newCompleted) {
      // COMPLETING: Show visual feedback immediately, delay the reorder
      // (skip the delay for users who prefer reduced motion)
      setPendingCompletions((prev) => ({
        ...prev,
        [taskId]: true,
      }));

      const reorderDelay = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 400;

      // After delay, actually update the task state (this triggers reorder)
      completionTimeoutsRef.current[taskId] = setTimeout(() => {
        delete completionTimeoutsRef.current[taskId];
        delete intendedCompletionsRef.current[taskId];

        setPendingCompletions((prev) => {
          const next = { ...prev };
          delete next[taskId];
          return next;
        });

        setTasks((prev) => ({
          ...prev,
          [day]: prev[day].map((t) =>
            t.id === taskId ? { ...t, completed: true, completedAt: completedAt } : t
          ),
        }));
      }, reorderDelay);
    } else {
      // UNCOMPLETING: Update immediately, no delay needed
      delete intendedCompletionsRef.current[taskId];
      setPendingCompletions((prev) => {
        const next = { ...prev };
        delete next[taskId];
        return next;
      });
      setTasks((prev) => ({
        ...prev,
        [day]: prev[day].map((t) =>
          t.id === taskId ? { ...t, completed: false, completedAt: null } : t
        ),
      }));
    }

    // Sync to database in background
    try {
      if (task.isRecurringInstance) {
        // Handle recurring instance
        if (newCompleted) {
          const { error } = await supabase.from('recurring_completions').upsert(
            [
              {
                user_id: session.user.id,
                todo_id: task.originalId,
                completion_date: task.instanceDate,
                completed_at: completedAt,
                skipped: false,
              },
            ],
            { onConflict: 'todo_id,completion_date' }
          );

          if (error) throw error;
        } else {
          const { error } = await supabase
            .from('recurring_completions')
            .delete()
            .eq('todo_id', task.originalId)
            .eq('completion_date', task.instanceDate)
            .eq('user_id', session.user.id);

          if (error) throw error;
        }
      } else {
        // Handle regular task
        const { error } = await supabase
          .from('todos')
          .update({
            completed: newCompleted,
            completed_at: completedAt,
          })
          .eq('id', taskId)
          .eq('user_id', session.user.id);

        if (error) throw error;
      }
    } catch (error) {
      logError('Error updating todo:', error);
      reportSaveError("Couldn't update task");
      // Clear in-flight state, then put the task back to what the server
      // still holds. The 400ms commit has usually fired by the time a save
      // fails, so without this the task would stay ticked until a refresh.
      delete intendedCompletionsRef.current[taskId];
      if (completionTimeoutsRef.current[taskId]) {
        clearTimeout(completionTimeoutsRef.current[taskId]);
        delete completionTimeoutsRef.current[taskId];
      }
      setPendingCompletions((prev) => {
        const next = { ...prev };
        delete next[taskId];
        return next;
      });
      setTasks((prev) => ({
        ...prev,
        [day]: prev[day].map((t) =>
          t.id === taskId ? { ...t, completed: !newCompleted, completedAt: task.completedAt } : t
        ),
      }));
    }
  };

  const deleteTask = async (taskId, day, task) => {
    // Get the actual task ID (template ID for recurring instances)
    const actualId = task.isRecurringInstance ? task.originalId : taskId;

    // Confirm deletion for recurring tasks
    if (task.recurring) {
      const confirmDelete = window.confirm(
        'This is a recurring task. Deleting it will remove it from all future dates. Are you sure?'
      );
      if (!confirmDelete) return;
    }

    // Optimistic update - remove from UI immediately
    // For recurring tasks, remove all instances across all days
    if (task.recurring) {
      setTasks((prev) => {
        const updated = { ...prev };
        Object.keys(updated).forEach((dayKey) => {
          updated[dayKey] = updated[dayKey].filter(
            (t) => t.id !== taskId && t.originalId !== actualId
          );
        });
        return updated;
      });
    } else {
      setTasks((prev) => ({
        ...prev,
        [day]: prev[day].filter((t) => t.id !== taskId),
      }));
    }

    // The database delete waits out the Undo bar
    commitDelete(); // one Undo at a time: an earlier delete goes through now
    const held = {
      id: actualId,
      user: session.user.id,
      task,
      day,
      date: viewDatesRef.current?.[day], // undefined for the Task Bank
    };
    hiddenIdsRef.current.add(actualId);
    writeHeldDelete({ id: held.id, user: held.user, until: Date.now() + UNDO_MS });
    held.timer = setTimeout(commitDelete, UNDO_MS);
    heldDeleteRef.current = held;
    setHeldDelete(held);
  };

  const undoDelete = () => {
    const held = heldDeleteRef.current;
    if (!held) return;
    clearTimeout(held.timer);
    heldDeleteRef.current = null;
    setHeldDelete(null);
    hiddenIdsRef.current.delete(held.id);
    writeHeldDelete(null);
    // Back at once if its day is still on screen; the reload brings the rest
    // (every day of a repeating task, or the right week)
    if (!held.task.recurring && viewDatesRef.current?.[held.day] === held.date) {
      setTasks((prev) =>
        prev[held.day].some((t) => t.id === held.task.id)
          ? prev
          : { ...prev, [held.day]: [...prev[held.day], held.task] }
      );
    }
    fetchTodos();
  };

  const repeatTask = useCallback(
    async (task, day, frequency = 'daily') => {
      if (isRepeating) return;
      setIsRepeating(true);

      try {
        const taskId = task.originalId || task.id;
        const clickedTaskDate = new Date(getDateForDay(days.indexOf(day)));
        clickedTaskDate.setHours(0, 0, 0, 0);

        // Optimistic: show the repeat badge on the clicked task at once
        setTasks((prev) => ({
          ...prev,
          [day]: prev[day].map((t) =>
            t.id === task.id ? { ...t, recurring: true, repeatFrequency: frequency } : t
          ),
        }));

        // Update the task to be recurring
        const { error: updateError } = await supabase
          .from('todos')
          .update({
            recurring: true,
            repeat_frequency: frequency,
            actual_date: getISOStringForLocalDate(clickedTaskDate),
          })
          .eq('id', taskId)
          .eq('user_id', session.user.id);

        if (updateError) {
          logError('Error updating task:', updateError);
          throw updateError;
        }

        await fetchTodosRef.current();
      } catch (error) {
        logError('RepeatTask failed:', error);
        reportSaveError("Couldn't set repeat");
        await fetchTodosRef.current(); // drop the optimistic badge
      } finally {
        setIsRepeating(false);
      }
    },
    [session, days, isRepeating, getDateForDay]
  );

  // Update task text (editing-state UI reset stays in App)
  const updateTaskText = async (taskId, day, newText) => {
    if (!newText.trim()) return;
    if (typeof newText !== 'string' || newText.trim().length > MAX_TASK_LENGTH) return;

    const task = tasks[day].find((t) => t.id === taskId);
    if (!task) return;

    const actualId = task.originalId || task.id;
    const oldText = task.text;

    // Optimistic update - update UI immediately
    // For recurring tasks, update all instances
    if (task.recurring || task.isRecurringInstance) {
      setTasks((prev) => {
        const updated = { ...prev };
        Object.keys(updated).forEach((dayKey) => {
          updated[dayKey] = updated[dayKey].map((t) =>
            t.id === taskId || t.originalId === actualId ? { ...t, text: newText.trim() } : t
          );
        });
        return updated;
      });
    } else {
      setTasks((prev) => ({
        ...prev,
        [day]: prev[day].map((t) => (t.id === taskId ? { ...t, text: newText.trim() } : t)),
      }));
    }

    // Sync to database
    try {
      const { error } = await supabase
        .from('todos')
        .update({ text: newText.trim() })
        .eq('id', actualId)
        .eq('user_id', session.user.id);

      if (error) throw error;
    } catch (error) {
      logError('Error updating todo:', error);
      reportSaveError("Couldn't save task");
      // Revert optimistic update on failure
      setTasks((prev) => ({
        ...prev,
        [day]: prev[day].map((t) => (t.id === taskId ? { ...t, text: oldText } : t)),
      }));
    }
  };

  const updateTaskUrl = async (taskId, day, url) => {
    if (url && (typeof url !== 'string' || url.length > MAX_URL_LENGTH || !isValidUrl(url))) return;
    const task = tasks[day].find((t) => t.id === taskId);
    if (!task) return;

    const actualId = task.originalId || task.id;
    const oldUrl = task.url;

    // Optimistic update - update UI immediately
    if (task.recurring || task.isRecurringInstance) {
      setTasks((prev) => {
        const updated = { ...prev };
        Object.keys(updated).forEach((dayKey) => {
          updated[dayKey] = updated[dayKey].map((t) =>
            t.id === taskId || t.originalId === actualId ? { ...t, url: url } : t
          );
        });
        return updated;
      });
    } else {
      setTasks((prev) => ({
        ...prev,
        [day]: prev[day].map((t) => (t.id === taskId ? { ...t, url: url } : t)),
      }));
    }

    // Sync to database
    try {
      const { error } = await supabase
        .from('todos')
        .update({ url: url })
        .eq('id', actualId)
        .eq('user_id', session.user.id);

      if (error) throw error;
    } catch (error) {
      logError('Error updating todo URL:', error);
      reportSaveError("Couldn't save URL");
      // Revert optimistic update on failure
      setTasks((prev) => ({
        ...prev,
        [day]: prev[day].map((t) => (t.id === taskId ? { ...t, url: oldUrl } : t)),
      }));
    }
  };

  const updateTaskNotes = async (taskId, day, notes) => {
    if (notes && (typeof notes !== 'string' || notes.length > MAX_NOTES_LENGTH)) return;
    const task = tasks[day].find((t) => t.id === taskId);
    if (!task) return;

    const actualId = task.originalId || task.id;
    const oldNotes = task.notes;

    // Optimistic update - update UI immediately
    if (task.recurring || task.isRecurringInstance) {
      setTasks((prev) => {
        const updated = { ...prev };
        Object.keys(updated).forEach((dayKey) => {
          updated[dayKey] = updated[dayKey].map((t) =>
            t.id === taskId || t.originalId === actualId ? { ...t, notes: notes } : t
          );
        });
        return updated;
      });
    } else {
      setTasks((prev) => ({
        ...prev,
        [day]: prev[day].map((t) => (t.id === taskId ? { ...t, notes: notes } : t)),
      }));
    }

    // Sync to database
    try {
      const { error } = await supabase
        .from('todos')
        .update({ notes: notes })
        .eq('id', actualId)
        .eq('user_id', session.user.id);

      if (error) throw error;
    } catch (error) {
      logError('Error updating todo notes:', error);
      reportSaveError("Couldn't save note");
      // Revert optimistic update on failure
      setTasks((prev) => ({
        ...prev,
        [day]: prev[day].map((t) => (t.id === taskId ? { ...t, notes: oldNotes } : t)),
      }));
    }
  };

  // Persist a drag-reorder of one day's incomplete list. orderedTasks is the
  // full new order (task objects, so recurring instances resolve to their
  // template row via originalId). Sequential integers, no fractions —
  // rebuild the day's positions on every drop.
  const reorderTasks = async (day, orderedTasks) => {
    const positionById = new Map(orderedTasks.map((t, i) => [t.id, i]));
    setTasks((prev) => ({
      ...prev,
      [day]: [...prev[day]]
        .map((t) => (positionById.has(t.id) ? { ...t, sortOrder: positionById.get(t.id) } : t))
        .sort((a, b) => {
          const pa = positionById.has(a.id) ? positionById.get(a.id) : Infinity;
          const pb = positionById.has(b.id) ? positionById.get(b.id) : Infinity;
          return pa - pb;
        }),
    }));
    try {
      const {
        data: { session },
      } = await supabase.auth.getSession();
      if (!session) return;
      await Promise.all(
        orderedTasks.map((t, i) =>
          supabase
            .from('todos')
            .update({ sort_order: i })
            .eq('id', t.originalId || t.id)
            .eq('user_id', session.user.id)
            .throwOnError()
        )
      );
    } catch (error) {
      logError('Error saving order:', error);
      reportSaveError("Couldn't save the new order");
      fetchTodos(); // fall back to server truth
    }
  };

  // Persist a drag-reorder of one task's active sub-items. Sub-items keep
  // their real row ids even under recurring instances, and a template's
  // sub-items are shared by every instance, so the optimistic update touches
  // every card the parent appears on. Sequential integers, rebuilt per drop.
  const reorderSubItems = async (parentTask, orderedSubItems) => {
    const parentKey = parentTask.originalId || parentTask.id;
    const positionById = new Map(orderedSubItems.map((s, i) => [s.id, i]));
    setTasks((prev) => {
      const next = {};
      for (const d of Object.keys(prev)) {
        next[d] = prev[d].map((t) =>
          t.id === parentKey || t.originalId === parentKey
            ? {
                ...t,
                subItems: (t.subItems || []).map((s) =>
                  positionById.has(s.id) ? { ...s, sortOrder: positionById.get(s.id) } : s
                ),
              }
            : t
        );
      }
      return next;
    });
    try {
      const {
        data: { session },
      } = await supabase.auth.getSession();
      if (!session) return;
      await Promise.all(
        orderedSubItems.map((s, i) =>
          supabase
            .from('todos')
            .update({ sort_order: i })
            .eq('id', s.id)
            .eq('user_id', session.user.id)
            .throwOnError()
        )
      );
    } catch (error) {
      logError('Error saving sub-item order:', error);
      reportSaveError("Couldn't save the new order");
      fetchTodos(); // fall back to server truth
    }
  };

  return {
    tasks,
    isLoading,
    fetchError,
    setFetchError,
    fetchTodos,
    pendingCompletions,
    saveError,
    dismissSaveError,
    addTask,
    toggleTask,
    deleteTask,
    heldDelete,
    undoDelete,
    commitDelete,
    moveTask,
    reorderTasks,
    reorderSubItems,
    repeatTask,
    updateTaskText,
    updateTaskUrl,
    updateTaskNotes,
    addSubItem,
    toggleSubItem,
    deleteSubItem,
    updateSubItemText,
    updateSubItemNotes,
    bulkCompleteTasks,
    bulkMoveTasks,
    bulkRepeatTasks,
    bulkDeleteTasks,
  };
}

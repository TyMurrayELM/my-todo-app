import { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { supabase } from '../lib/supabase';
import { logError } from '../lib/log';
import { EXTRAS, emptyEntry, isEmptyEntry, fromRow, toRow } from '../lib/workouts';

// Remembers which account has the Workouts screen, so its button shows at
// once on the next visit (same idea as People). Holds a user id.
const ACCESS_KEY = 'workoutAccess';
const COLUMNS = [
  'day',
  'parts',
  'done',
  'note',
  'details',
  'cardio_min',
  'cardio_type',
  ...EXTRAS.map((x) => x.key),
].join(',');
const TYPE_COLUMNS = 'key,label,in_rotation,track_details,choices,hidden';
// The database hands back at most this many rows a request
const PAGE = 1000;

const fetchAll = async (userId) => {
  const rows = [];
  for (;;) {
    const { data, error } = await supabase
      .from('workout_days')
      .select(COLUMNS)
      .eq('user_id', userId)
      .order('day', { ascending: false })
      .range(rows.length, rows.length + PAGE - 1);
    if (error) return { error };
    rows.push(...data);
    if (data.length < PAGE) return { rows };
  }
};

// Owns the Workouts screen's data: who may see it, one entry per
// day, and the person's own list of workout types.
//
// Access is a row in workout_access (supabase/people.sql, section 16). The
// database refuses everyone else, so `hasAccess` only decides whether to show
// the UI.
export function useWorkouts(session) {
  const userId = session?.user?.id ?? null;
  const [accessFor, setAccessFor] = useState(() => localStorage.getItem(ACCESS_KEY));
  const hasAccess = !!userId && accessFor === userId;

  // day -> entry. The ref is the same map, readable straight after a change.
  const [byDay, setByDay] = useState({});
  const latest = useRef({});
  const [types, setTypes] = useState([]);
  // Whose data is on screen. Two people can use one browser, and neither
  // should see, or save, the other's days.
  const [loadedFor, setLoadedFor] = useState(null);
  const loaded = !!userId && loadedFor === userId;
  const dataOf = useRef(null);
  const loadSeq = useRef(0);
  const [saving, setSaving] = useState(false);
  // The day last saved, so the screen can say so
  const [savedDay, setSavedDay] = useState(null);
  const [error, setError] = useState(null);
  // Days changed here and not saved yet, and whether a save is running
  const unsaved = useRef(new Set());
  const running = useRef(false);
  // Counts changes, and notes which one last touched each day
  const changes = useRef(0);
  const changedAt = useRef(new Map());

  useEffect(() => {
    if (!userId) return;
    let alive = true;
    supabase
      .from('workout_access')
      .select('user_id')
      .eq('user_id', userId)
      .maybeSingle()
      .then(({ data, error: accessError }) => {
        if (!alive) return;
        if (data) {
          localStorage.setItem(ACCESS_KEY, userId);
          setAccessFor(userId);
        } else if (!accessError || accessError.code) {
          // No row, or no table yet: no access. A dropped connection keeps
          // the remembered answer.
          localStorage.removeItem(ACCESS_KEY);
          setAccessFor(null);
        }
      });
    return () => {
      alive = false;
    };
  }, [userId]);

  const load = useCallback(async () => {
    if (!userId) return;
    if (dataOf.current !== userId) {
      dataOf.current = userId;
      latest.current = {};
      unsaved.current.clear();
      changedAt.current.clear();
    }
    const seq = ++loadSeq.current;
    const startedAt = changes.current;
    const [{ rows, error: daysError }, typesRes] = await Promise.all([
      fetchAll(userId),
      supabase.from('workout_types').select(TYPE_COLUMNS).eq('user_id', userId).order('sort'),
    ]);
    if (seq !== loadSeq.current) return;
    const loadError = daysError || typesRes.error;
    if (loadError) {
      logError('Error loading workouts:', loadError);
      setError("Couldn't load your workouts");
      return;
    }
    const next = Object.fromEntries(rows.map((r) => [r.day, fromRow(r)]));
    // A day changed since this load began, or still unsaved, keeps what was
    // just entered: the rows may have been read before it was saved
    for (const [day, at] of changedAt.current) {
      if (at > startedAt || unsaved.current.has(day)) next[day] = latest.current[day];
    }
    latest.current = next;
    setByDay(next);
    setTypes(typesRes.data);
    setLoadedFor(userId);
    if (unsaved.current.size === 0) setError(null);
  }, [userId]);

  useEffect(() => {
    // load only sets state once the database has answered
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (hasAccess) load();
  }, [hasAccess, load]);

  // Save changed days one request at a time, always sending the newest
  // version, so quick taps can't land out of order. A failed day stays in
  // `unsaved` and goes again with the next change or Retry.
  const flush = useCallback(async () => {
    if (running.current || !userId) return;
    running.current = true;
    setSaving(true);
    let failed = false;
    while (unsaved.current.size > 0) {
      const [day] = unsaved.current;
      const entry = latest.current[day];
      const table = supabase.from('workout_days');
      let result;
      try {
        result = isEmptyEntry(entry)
          ? await table.delete().eq('user_id', userId).eq('day', day)
          : await table.upsert({ ...toRow(entry), user_id: userId }, { onConflict: 'user_id,day' });
      } catch (e) {
        result = { error: e };
      }
      if (result.error) {
        logError('Error saving workout:', result.error);
        failed = true;
        break;
      }
      // Changed again while saving: leave it marked, and send it once more
      if (latest.current[day] === entry) unsaved.current.delete(day);
      setSavedDay(day);
    }
    running.current = false;
    setSaving(false);
    setError(failed ? "Couldn't save. Your change is still here, but only on this screen." : null);
  }, [userId]);

  const saveDay = useCallback(
    (day, patch) => {
      const entry = { ...(latest.current[day] || emptyEntry(day)), ...patch };
      latest.current = { ...latest.current, [day]: entry };
      setByDay(latest.current);
      unsaved.current.add(day);
      changedAt.current.set(day, ++changes.current);
      flush();
    },
    [flush]
  );

  // Save the whole list of types, in its order. Resolves true once saved.
  const saveTypes = async (list) => {
    const rows = list.map((t) => ({ ...t, label: t.label.trim() }));
    const table = () => supabase.from('workout_types');
    const { error: saveError } = await table().upsert(
      rows.map((t, sort) => ({ ...t, sort, user_id: userId })),
      { onConflict: 'user_id,key' }
    );
    if (saveError) {
      logError('Error saving workout types:', saveError);
      return false;
    }
    const gone = types.filter((t) => !rows.some((r) => r.key === t.key)).map((t) => t.key);
    if (gone.length > 0) {
      const { error: goneError } = await table().delete().eq('user_id', userId).in('key', gone);
      if (goneError) {
        logError('Error removing workout types:', goneError);
        return false;
      }
    }
    loadSeq.current += 1; // a load under way may hold the old list
    setTypes(rows);
    return true;
  };

  const retry = useCallback(async () => {
    await flush();
    if (unsaved.current.size === 0) load();
  }, [flush, load]);

  const entries = useMemo(() => Object.values(byDay), [byDay]);

  return {
    hasAccess,
    byDay,
    entries,
    types,
    saveTypes,
    loaded,
    saving,
    savedDay,
    error,
    saveDay,
    reload: load,
    retry,
  };
}

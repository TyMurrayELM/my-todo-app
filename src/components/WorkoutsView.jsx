import { useState, useEffect } from 'react';
import { ChevronLeft, ChevronRight, ChevronDown, Check } from 'lucide-react';
import { accentVars } from '../lib/accents';
import WorkoutTypesEditor from './WorkoutTypesEditor';
import { getLocalDateString, parseUTCDateAsLocal } from '../lib/dates';
import {
  EXTRAS,
  MAX_WORKOUT_NOTE,
  MAX_DETAIL_TYPE,
  emptyEntry,
  isWorkout,
  isDone,
  partPatch,
  detailTypes,
  detailOf,
  detailText,
  withDetail,
  starterTypes,
  partLabel,
  parseMinutes,
  daysBetween,
  lastTrained,
  duePart,
  addDays,
  projectDays,
  formatSince,
  monthGrid,
  yearSummary,
} from '../lib/workouts';

const cardCls = 'rounded-2xl bg-white border border-gray-200 shadow-sm p-4';
const inputCls =
  'w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-base text-gray-800 placeholder-gray-400 focus:border-[color:var(--pa-500)] focus:outline-none focus:ring-2 focus:ring-[color:var(--pa-200)]';
const arrowCls =
  'rounded-lg p-2 text-gray-500 hover:bg-gray-100 hover:text-gray-700 disabled:opacity-30 disabled:hover:bg-transparent';

const longDate = (day) =>
  parseUTCDateAsLocal(day).toLocaleDateString('default', {
    weekday: 'long',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });

// Minutes and kind for one part ("15 min, Incline Walk"), opened from its
// button. Typing saves as it goes, like the rest of the screen; Save closes
// the box, and the button then shows what was entered.
function PartDetails({ label, detail, kinds, onChange, onClose, onRemove }) {
  const [minutes, setMinutes] = useState(() => detail.min ?? '');
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        onClose();
      }}
      className="mt-3 rounded-xl border border-[color:var(--pa-200)] bg-[color:var(--pa-50)] p-3"
    >
      <div className="grid grid-cols-[6.5rem_1fr] gap-2">
        <label className="text-[11px] font-medium text-gray-600">
          Minutes
          <input
            type="text"
            inputMode="decimal"
            value={minutes}
            maxLength={5}
            onChange={(e) => {
              setMinutes(e.target.value);
              onChange({ min: parseMinutes(e.target.value) });
            }}
            className={`${inputCls} mt-1 text-center`}
          />
        </label>
        <label className="text-[11px] font-medium text-gray-600">
          Type
          <input
            type="text"
            value={detail.type}
            maxLength={MAX_DETAIL_TYPE}
            onChange={(e) => onChange({ type: e.target.value })}
            placeholder={kinds.length ? 'Pick or type one' : 'Optional'}
            className={`${inputCls} mt-1`}
          />
        </label>
      </div>
      <div className="mt-2 flex flex-wrap gap-1.5">
        {kinds.map((t) => {
          const on = t.toLowerCase() === detail.type.trim().toLowerCase();
          return (
            <button
              key={t}
              type="button"
              onClick={() => onChange({ type: on ? '' : t })}
              aria-pressed={on}
              className={`rounded-full border px-3 py-1 text-xs font-medium ${
                on
                  ? 'border-[color:var(--pa-700)] bg-[color:var(--pa-700)] text-white'
                  : 'border-gray-300 bg-white text-gray-600 hover:bg-gray-50'
              }`}
            >
              {t}
            </button>
          );
        })}
      </div>
      <button
        type="submit"
        disabled={detail.min == null && !detail.type.trim()}
        className="mt-3 w-full rounded-lg bg-[color:var(--pa-700)] px-4 py-2 text-sm font-semibold text-white hover:bg-[color:var(--pa-800)] disabled:opacity-40"
      >
        Save {label}
      </button>
      <button
        type="button"
        onClick={onRemove}
        className="mt-1 w-full py-1 text-xs font-medium text-gray-500 hover:text-gray-700"
      >
        Remove {label} from this day
      </button>
    </form>
  );
}

// Note and minutes for one day. Keyed by day, so the minutes being typed
// start fresh on each one.
function DayDetails({ entry, onChange }) {
  const [minutes, setMinutes] = useState(() =>
    Object.fromEntries(EXTRAS.map((x) => [x.key, entry[x.key] ?? '']))
  );
  const [showExtras, setShowExtras] = useState(() => EXTRAS.some((x) => entry[x.key] != null));
  return (
    <>
      <input
        type="text"
        value={entry.note}
        maxLength={MAX_WORKOUT_NOTE}
        onChange={(e) => onChange({ note: e.target.value })}
        placeholder="Note (sick, travel, golf…)"
        aria-label="Note"
        className={`${inputCls} mt-3`}
      />
      <button
        type="button"
        onClick={() => setShowExtras(!showExtras)}
        aria-expanded={showExtras}
        className="mt-2 flex items-center gap-1 py-1 text-xs font-medium text-gray-500 hover:text-gray-700"
      >
        <ChevronDown size={14} className={showExtras ? '' : '-rotate-90'} />
        Minutes: cold plunge, sauna, hang
      </button>
      {showExtras && (
        <div className="mt-1 grid grid-cols-3 gap-2">
          {EXTRAS.map((x) => (
            <label key={x.key} className="text-[11px] font-medium text-gray-500">
              {x.label}
              <input
                type="text"
                inputMode="decimal"
                value={minutes[x.key]}
                maxLength={5}
                onChange={(e) => {
                  setMinutes({ ...minutes, [x.key]: e.target.value });
                  onChange({ [x.key]: parseMinutes(e.target.value) });
                }}
                className={`${inputCls} mt-1 px-2 text-center`}
              />
            </label>
          ))}
        </div>
      )}
    </>
  );
}

export default function WorkoutsView({ workouts, colorTheme }) {
  const { byDay, entries, types, saveTypes, loaded, saving, savedDay, error, saveDay, retry } =
    workouts;
  const [today, setToday] = useState(() => getLocalDateString(new Date()));
  const [day, setDay] = useState(today);
  // The part whose minutes box is open, if any
  const [openPart, setOpenPart] = useState(null);
  const [editingTypes, setEditingTypes] = useState(false);
  const [month, setMonth] = useState(today.slice(0, 7));
  const [year, setYear] = useState(Number(today.slice(0, 4)));

  const pickDay = (next) => {
    setOpenPart(null);
    setDay(next);
    setMonth(next.slice(0, 7));
  };

  // Left open past midnight: move on to the new today, unless another day was
  // picked on purpose
  useEffect(() => {
    const check = () => {
      const now = getLocalDateString(new Date());
      if (document.hidden || now === today) return;
      setToday(now);
      if (day === today) {
        setOpenPart(null);
        setDay(now);
        setMonth(now.slice(0, 7));
      }
    };
    document.addEventListener('visibilitychange', check);
    window.addEventListener('focus', check);
    return () => {
      document.removeEventListener('visibilitychange', check);
      window.removeEventListener('focus', check);
    };
  }, [today, day]);

  const errorBar = error && (
    <div
      role="alert"
      className="flex items-center justify-between gap-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800"
    >
      {error}
      <button onClick={retry} className="font-medium hover:underline">
        Retry
      </button>
    </div>
  );

  // Nothing can be entered until the saved days are here, or a tap could
  // replace a day that just hasn't arrived yet
  if (!loaded) {
    return (
      <div className="mx-auto max-w-md pb-16" style={accentVars(colorTheme)}>
        {errorBar || <p className="py-10 text-center text-sm text-gray-500">Loading workouts…</p>}
      </div>
    );
  }

  const usedKeys = new Set(entries.flatMap((e) => e.parts));
  if (editingTypes || types.length === 0) {
    const first = types.length === 0;
    const close = () => {
      setOpenPart(null);
      setEditingTypes(false);
      window.scrollTo(0, 0);
    };
    return (
      <div className="mx-auto max-w-md pb-16" style={accentVars(colorTheme)}>
        <WorkoutTypesEditor
          initial={first ? starterTypes() : types}
          usedKeys={usedKeys}
          first={first}
          onSave={async (list) => {
            const ok = await saveTypes(list);
            if (ok) close();
            return ok;
          }}
          onCancel={close}
        />
      </div>
    );
  }

  const entry = byDay[day] || emptyEntry(day);
  const last = lastTrained(entries, day);
  const due = duePart(entries, day, types);
  const likely = projectDays(entries, today, types);
  // The last month worth opening: this one, or the next once projections reach it
  const lastMonth = (Object.keys(likely).sort().at(-1) || today).slice(0, 7);

  const [monthYear, monthNumber] = month.split('-').map(Number);
  const shiftMonth = (by) =>
    setMonth(getLocalDateString(new Date(monthYear, monthNumber - 1 + by, 1)).slice(0, 7));

  const thisYear = Number(today.slice(0, 4));
  const years = [...new Set([thisYear, ...entries.map((e) => Number(e.day.slice(0, 4)))])].sort(
    (a, b) => b - a
  );
  const summary = yearSummary(entries, year);
  // Hidden types still show where they have something to show
  const dayTypes = types.filter((t) => !t.hidden || entry.parts.includes(t.key));
  const yearTypes = types.filter((t) => !t.hidden || summary.counts[t.key]);
  const openType = entry.parts.includes(openPart) && types.find((t) => t.key === openPart);
  // The year under way is compared with the same stretch of the one before
  const through = year === thisYear ? today.slice(5) : '12-31';
  const before = years.includes(year - 1) ? yearSummary(entries, year - 1, through).days : null;

  return (
    <div className="mx-auto max-w-md space-y-4 pb-16" style={accentVars(colorTheme)}>
      {errorBar}

      <section className={cardCls}>
        <div className="flex items-center justify-between">
          <button
            onClick={() => pickDay(addDays(day, -1))}
            className={arrowCls}
            aria-label="Previous day"
          >
            <ChevronLeft size={20} />
          </button>
          <div className="text-center">
            <h2 className="text-base font-semibold text-gray-800">
              {day === today ? 'Today' : longDate(day)}
            </h2>
            {day === today ? (
              <p className="text-xs text-gray-500">{longDate(day)}</p>
            ) : (
              <button
                onClick={() => pickDay(today)}
                className="text-xs text-[color:var(--pa-700)] hover:underline"
              >
                Back to today
              </button>
            )}
          </div>
          <button
            onClick={() => pickDay(addDays(day, 1))}
            disabled={day >= today}
            className={arrowCls}
            aria-label="Next day"
          >
            <ChevronRight size={20} />
          </button>
        </div>

        <div className="mt-3 grid grid-cols-2 gap-2">
          {dayTypes.map((p) => {
            const on = entry.parts.includes(p.key);
            const details = detailText(entry, p.key);
            return (
              <button
                key={p.key}
                onClick={() => {
                  // A part with minutes, once picked, opens and closes them
                  // instead of coming off, so a stray tap can't lose them
                  const opens = p.track_details || !!details;
                  if (opens) setOpenPart(on && openPart === p.key ? null : p.key);
                  if (!opens || !on) saveDay(day, partPatch(entry, p.key, today, types));
                }}
                aria-pressed={on}
                className={`flex items-center justify-between rounded-xl border px-3 py-2.5 text-left ${
                  on && entry.done
                    ? 'border-emerald-300 bg-emerald-100 text-emerald-800'
                    : on
                      ? 'border-[color:var(--pa-700)] bg-[color:var(--pa-100)] text-[color:var(--pa-800)]'
                      : due === p.key
                        ? 'border-[color:var(--pa-500)] bg-[color:var(--pa-50)] text-gray-800'
                        : 'border-gray-300 bg-white text-gray-800 hover:bg-gray-50'
                }`}
              >
                <span className="min-w-0">
                  <span className="block break-words text-sm font-semibold">{p.label}</span>
                  {details && <span className="block break-words text-xs">{details}</span>}
                </span>
                {on && entry.done && (
                  <Check size={16} className="order-last flex-shrink-0" aria-hidden="true" />
                )}
                <span className="flex-shrink-0 text-xs text-gray-500">
                  {due === p.key ? (
                    <span className="font-semibold text-[color:var(--pa-800)]">
                      Next up{last[p.key] && ` · ${daysBetween(last[p.key], day)}d`}
                    </span>
                  ) : (
                    !on && formatSince(last[p.key], day)
                  )}
                </span>
              </button>
            );
          })}
        </div>

        {openType && (
          <PartDetails
            key={`${day}-${openPart}`}
            label={openType.label}
            detail={detailOf(entry, openPart)}
            kinds={detailTypes(
              entries.filter((e) => e.day !== day),
              openPart,
              openType.choices
            )}
            onChange={(patch) => saveDay(day, { details: withDetail(entry, openPart, patch) })}
            onClose={() => setOpenPart(null)}
            onRemove={() => {
              setOpenPart(null);
              saveDay(day, partPatch(entry, openPart, today, types));
            }}
          />
        )}

        {isWorkout(entry) && !entry.done && (
          <button
            onClick={() => saveDay(day, { done: true })}
            className="mt-3 flex w-full items-center justify-center gap-2 rounded-xl bg-[color:var(--pa-700)] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[color:var(--pa-800)]"
          >
            <Check size={18} /> Mark done
          </button>
        )}

        <DayDetails key={day} entry={entry} onChange={(patch) => saveDay(day, patch)} />
        <div className="mt-2 flex h-5 items-center justify-between text-xs">
          {isDone(entry) ? (
            <button
              onClick={() => saveDay(day, { done: false })}
              className="font-medium text-gray-500 underline hover:text-gray-700"
            >
              Mark as not done
            </button>
          ) : (
            <span />
          )}
          <span className="font-medium text-emerald-700" aria-live="polite">
            {saving ? 'Saving…' : !error && savedDay === day ? 'Saved' : ''}
          </span>
          <button
            onClick={() => {
              setEditingTypes(true);
              window.scrollTo(0, 0);
            }}
            className="font-medium text-gray-500 underline hover:text-gray-700"
          >
            Edit workout types
          </button>
        </div>
      </section>

      <section className={cardCls}>
        <div className="mb-2 flex items-center justify-between">
          <button onClick={() => shiftMonth(-1)} className={arrowCls} aria-label="Previous month">
            <ChevronLeft size={20} />
          </button>
          <h3 className="text-sm font-semibold text-gray-800">
            {new Date(monthYear, monthNumber - 1, 1).toLocaleDateString('default', {
              month: 'long',
              year: 'numeric',
            })}
          </h3>
          <button
            onClick={() => shiftMonth(1)}
            disabled={month >= lastMonth}
            className={arrowCls}
            aria-label="Next month"
          >
            <ChevronRight size={20} />
          </button>
        </div>
        <div className="grid grid-cols-7 gap-1">
          {['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((d, i) => (
            <span key={i} className="text-center text-[11px] font-medium text-gray-400">
              {d}
            </span>
          ))}
          {monthGrid(monthYear, monthNumber - 1).map((cell, i) => {
            if (!cell) return <span key={i} />;
            const e = byDay[cell];
            const guess = likely[cell] && partLabel(likely[cell], types);
            const text = e
              ? [
                  ...e.parts.map((k) =>
                    [partLabel(k, types), detailText(e, k)].filter(Boolean).join(' ')
                  ),
                  isWorkout(e) && !e.done && 'not marked done',
                  e.note,
                ]
                  .filter(Boolean)
                  .join(', ')
              : '';
            return (
              <button
                key={cell}
                disabled={cell > today}
                onClick={() => {
                  pickDay(cell);
                  window.scrollTo({ top: 0, behavior: 'smooth' });
                }}
                aria-label={`${longDate(cell)}${text ? `: ${text}` : guess ? `: likely ${guess}` : ''}`}
                title={text || (guess && `Likely ${guess}`) || undefined}
                className={`flex h-14 min-w-0 flex-col items-center overflow-hidden rounded-lg px-0.5 pt-1 ${cell > today && !guess ? 'opacity-40' : ''} ${
                  isDone(e)
                    ? 'bg-emerald-100 text-emerald-800'
                    : isWorkout(e)
                      ? 'border border-dashed border-[color:var(--pa-500)] bg-white text-gray-600'
                      : 'bg-gray-50 text-gray-500'
                } ${cell === day ? 'ring-2 ring-[color:var(--pa-700)]' : ''}`}
              >
                <span className={`text-[11px] ${cell === today ? 'font-bold underline' : ''}`}>
                  {Number(cell.slice(8))}
                </span>
                {isWorkout(e) ? (
                  e.parts.slice(0, 2).map((part, n) => (
                    <span
                      key={part}
                      className="w-full truncate text-center text-[10px] font-semibold leading-[13px]"
                    >
                      {partLabel(part, types)}
                      {n === 1 && e.parts.length > 2 ? '+' : ''}
                    </span>
                  ))
                ) : (
                  <span className="w-full truncate text-center text-[10px] leading-[13px]">
                    {text || (guess && <span className="italic">{guess}</span>)}
                  </span>
                )}
              </button>
            );
          })}
        </div>
        {Object.keys(likely).some((d) => d.startsWith(month)) && (
          <p className="mt-2 text-[11px] text-gray-500">
            <span className="italic">Italic</span> days are a guess: whatever you&apos;ve left
            longest.
          </p>
        )}
      </section>

      <section className={cardCls}>
        <div className="mb-3 flex flex-wrap gap-2">
          {years.map((y) => (
            <button
              key={y}
              onClick={() => setYear(y)}
              aria-pressed={y === year}
              className={`rounded-full border px-3 py-1 text-xs font-medium ${
                y === year
                  ? 'border-[color:var(--pa-700)] bg-[color:var(--pa-700)] text-white'
                  : 'border-gray-300 bg-white text-gray-600 hover:bg-gray-50'
              }`}
            >
              {y}
            </button>
          ))}
        </div>
        <p className="text-2xl font-bold text-gray-800">
          {summary.days}{' '}
          <span className="text-sm font-medium text-gray-500">
            workout {summary.days === 1 ? 'day' : 'days'}
          </span>
        </p>
        {before != null && (
          <p className="text-xs text-gray-500">
            {before} {year === thisYear ? `by this date in ${year - 1}` : `in ${year - 1}`}
          </p>
        )}
        <dl className="mt-3 grid grid-cols-4 gap-2">
          {yearTypes.map((p) => (
            <div key={p.key} className="rounded-lg bg-gray-50 py-2 text-center">
              <dd className="text-base font-semibold text-gray-800">
                {summary.counts[p.key] || 0}
              </dd>
              <dt className="break-words px-1 text-[11px] text-gray-500">{p.label}</dt>
            </div>
          ))}
        </dl>
      </section>
    </div>
  );
}

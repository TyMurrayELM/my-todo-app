import { useState } from 'react';
import { ArrowUp, ArrowDown, Plus, X } from 'lucide-react';
import {
  COMMON_TYPES,
  MAX_TYPES,
  MAX_TYPE_LABEL,
  addType,
  hasLabel,
  parseChoices,
  typesProblem,
} from '../lib/workouts';

const iconCls =
  'rounded-lg p-2 text-gray-500 hover:bg-gray-100 hover:text-gray-700 disabled:opacity-30';

// The kinds offered for one type, typed as a list
function ChoicesInput({ type, onChange }) {
  const [text, setText] = useState(() => type.choices.join(', '));
  return (
    <label className="mt-1 block text-[11px] font-medium text-gray-500">
      Choices, separated by commas
      <textarea
        rows={2}
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          onChange(parseChoices(e.target.value));
        }}
        aria-label={`Choices for ${type.label}`}
        placeholder="Optional"
        className="mt-1 w-full rounded-lg border border-gray-300 px-2 py-1.5 text-base text-gray-800 placeholder-gray-400"
      />
    </label>
  );
}

// A person's own list of workout types. Nothing changes until Save.
// `first` is the first visit: no list yet, so there is nothing to cancel to.
export default function WorkoutTypesEditor({ initial, usedKeys, first, onSave, onCancel }) {
  const [draft, setDraft] = useState(initial);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  const change = (key, patch) =>
    setDraft(draft.map((t) => (t.key === key ? { ...t, ...patch } : t)));
  const move = (index, by) => {
    const next = [...draft];
    [next[index], next[index + by]] = [next[index + by], next[index]];
    setDraft(next);
  };
  const add = (label) => setDraft(addType(draft, label, usedKeys));
  const canAdd = name.trim() && !hasLabel(draft, name) && draft.length < MAX_TYPES;
  const problem = typesProblem(draft);

  const save = async () => {
    setBusy(true);
    setFailed(false);
    const ok = await onSave(draft);
    if (ok) return; // the screen moves on
    setBusy(false);
    setFailed(true);
  };

  return (
    <section className="rounded-2xl border border-gray-200 bg-white p-4 shadow-sm">
      <h2 className="text-base font-semibold text-gray-800">
        {first ? 'Set up your workout types' : 'Edit workout types'}
      </h2>
      <p className="mt-1 text-xs text-gray-500">
        {first && 'Here are a few to start with. Keep, rename or remove them, and add your own. '}
        <b>Rotation</b> types take turns as Next up. <b>Details</b> lets you log minutes and pick
        from your own choices.
      </p>

      <ul className="mt-3 space-y-2">
        {draft.map((t, i) => (
          <li
            key={t.key}
            className={`rounded-xl border border-gray-200 p-2 ${t.hidden ? 'bg-gray-50' : ''}`}
          >
            <div className="flex items-center gap-1">
              <input
                type="text"
                value={t.label}
                maxLength={MAX_TYPE_LABEL}
                onChange={(e) => change(t.key, { label: e.target.value })}
                aria-label={`Name of ${t.label || 'type'}`}
                className={`min-w-0 flex-1 rounded-lg border border-gray-300 px-2 py-1.5 text-base ${
                  t.hidden ? 'text-gray-400' : 'text-gray-800'
                }`}
              />
              <button
                type="button"
                onClick={() => move(i, -1)}
                disabled={i === 0}
                className={iconCls}
                aria-label={`Move ${t.label} up`}
              >
                <ArrowUp size={16} />
              </button>
              <button
                type="button"
                onClick={() => move(i, 1)}
                disabled={i === draft.length - 1}
                className={iconCls}
                aria-label={`Move ${t.label} down`}
              >
                <ArrowDown size={16} />
              </button>
            </div>
            <div className="mt-2 flex items-center gap-4 text-xs text-gray-600">
              {[
                ['in_rotation', 'Rotation'],
                ['track_details', 'Details'],
              ].map(([field, label]) => (
                <label key={field} className="flex items-center gap-1.5 py-1">
                  <input
                    type="checkbox"
                    checked={t[field]}
                    onChange={(e) => change(t.key, { [field]: e.target.checked })}
                    className="h-4 w-4 accent-[color:var(--pa-700)]"
                  />
                  {label}
                </label>
              ))}
              {/* A type with workouts can only be hidden, so they keep their name */}
              {usedKeys.has(t.key) ? (
                <button
                  type="button"
                  onClick={() => change(t.key, { hidden: !t.hidden })}
                  className="ml-auto px-1 py-1 font-medium text-gray-500 underline"
                >
                  {t.hidden ? 'Show' : 'Hide'}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setDraft(draft.filter((x) => x.key !== t.key))}
                  className="ml-auto px-1 py-1 font-medium text-gray-500 underline"
                >
                  Remove
                </button>
              )}
            </div>
            {t.track_details && (
              <ChoicesInput type={t} onChange={(choices) => change(t.key, { choices })} />
            )}
          </li>
        ))}
      </ul>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!canAdd) return;
          add(name);
          setName('');
        }}
        className="mt-3 flex gap-2"
      >
        <input
          type="text"
          value={name}
          maxLength={MAX_TYPE_LABEL}
          onChange={(e) => setName(e.target.value)}
          placeholder="Add your own"
          aria-label="New type"
          className="min-w-0 flex-1 rounded-lg border border-gray-300 px-3 py-2 text-base text-gray-800 placeholder-gray-400"
        />
        <button
          type="submit"
          disabled={!canAdd}
          className="rounded-lg border border-gray-300 px-4 text-sm font-semibold text-gray-700 hover:bg-gray-50 disabled:opacity-40"
        >
          Add
        </button>
      </form>
      {draft.length < MAX_TYPES && (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {COMMON_TYPES.filter((label) => !hasLabel(draft, label)).map((label) => (
            <button
              key={label}
              type="button"
              onClick={() => add(label)}
              className="flex items-center gap-1 rounded-full border border-gray-300 px-3 py-1 text-xs font-medium text-gray-600 hover:bg-gray-50"
            >
              <Plus size={12} /> {label}
            </button>
          ))}
        </div>
      )}

      {(failed || problem) && (
        <p role="alert" className="mt-3 flex items-center gap-1 text-sm text-red-700">
          <X size={14} /> {problem || "Couldn't save your types. Try again."}
        </p>
      )}
      <div className="mt-4 flex gap-2">
        <button
          type="button"
          onClick={save}
          disabled={busy || !!problem}
          className="flex-1 rounded-xl bg-[color:var(--pa-700)] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[color:var(--pa-800)] disabled:opacity-40"
        >
          {busy ? 'Saving…' : first ? 'Save and start' : 'Save types'}
        </button>
        {!first && (
          <button
            type="button"
            onClick={onCancel}
            disabled={busy}
            className="rounded-xl border border-gray-300 px-4 py-2.5 text-sm font-semibold text-gray-600 hover:bg-gray-50"
          >
            Cancel
          </button>
        )}
      </div>
    </section>
  );
}

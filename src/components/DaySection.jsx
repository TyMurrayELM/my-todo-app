import { useCallback, useContext, useEffect, useRef, useState } from 'react';
import { Check, Layers, Trash2, ChevronRight, ChevronDown } from 'lucide-react';
import { formatDate, getLocalDateString } from '../lib/dates';
import { isDatePickerActive } from '../lib/utils';
import { AppContext } from './AppContext';
import TaskItem from './TaskItem';
import ProgressBar from './ProgressBar';
import AddTaskForm from './AddTaskForm';
import MoveMenu from './MoveMenu';
import RepeatMenu from './RepeatMenu';

// One card in the week list. Weekday cards (index 0-6) show a date row and
// date picker; the Task Bank card (isTaskBank, index 7) is black and
// dateless, and its tasks move onto a day counted from today.
export default function DaySection({ day, index, isTaskBank = false }) {
  const {
    tasks,
    selectedDay,
    selectDay,
    isMobile,
    setExpandedTaskId,
    setPrimedTaskId,
    getDateForDay,
    handleJumpToDate,
    getBackgroundColor,
    isDarkCard,
    isStrongCard,
    progressGradient,
    strongProgress,
    bulkMode,
    toggleBulkMode,
    selectedTasks,
    bulkCompleteTasks,
    bulkMoveTasks,
    bulkRepeatTasks,
    bulkDeleteTasks,
    reorderTasks,
    selectAllTasks,
    deselectAllTasks,
    expandedCompletedSections,
    setExpandedCompletedSections,
  } = useContext(AppContext);

  const dayTasks = tasks[day];
  const isDark = isDarkCard(index);
  const isStrong = isStrongCard(index);
  const isSelected = isTaskBank ? selectedDay === 'task_bank' : selectedDay === index;
  const isCompletedExpanded = expandedCompletedSections[day] || false;
  // Manual order first (sort_order), then alphabetical for anything never
  // dragged — so the list feels unchanged until the first reorder.
  const incompleteTasks = dayTasks
    .filter((t) => !t.completed)
    .sort(
      (a, b) =>
        (a.sortOrder ?? Infinity) - (b.sortOrder ?? Infinity) || a.text.localeCompare(b.text)
    );
  const completedTasks = dayTasks
    .filter((t) => t.completed)
    .sort((a, b) => a.text.localeCompare(b.text));

  // --- drag-to-reorder (grip handle, pointer events; no library) ---
  // The list does NOT live-reorder mid-drag (that felt clunky): the dragged
  // row lifts and follows the pointer, everything else holds still, and a
  // glowing insertion bar marks the exact gap it will drop into.
  const [drag, setDrag] = useState(null); // { taskId, dy, barTop } | null
  const rowRefs = useRef({});
  const listRef = useRef(null);

  const handleGripDown = (task) => (e) => {
    e.stopPropagation();
    e.preventDefault();
    const grip = e.currentTarget;
    grip.setPointerCapture(e.pointerId);
    const startY = e.clientY;
    const others = incompleteTasks.filter((t) => t.id !== task.id);
    let insertAt = incompleteTasks.findIndex((t) => t.id === task.id);
    let lastInsertAt = insertAt;

    const barTopFor = (idx) => {
      const listRect = listRef.current?.getBoundingClientRect();
      if (!listRect) return 0;
      if (others.length === 0) return 0;
      if (idx < others.length) {
        const r = rowRefs.current[others[idx].id]?.getBoundingClientRect();
        return r ? r.top - listRect.top - 7 : 0;
      }
      const r = rowRefs.current[others[others.length - 1].id]?.getBoundingClientRect();
      return r ? r.bottom - listRect.top - 5 : 0;
    };

    setDrag({ taskId: task.id, dy: 0, barTop: barTopFor(insertAt) });

    const onMove = (ev) => {
      insertAt = others.length;
      for (let i = 0; i < others.length; i++) {
        const el = rowRefs.current[others[i].id];
        if (!el) continue;
        const r = el.getBoundingClientRect();
        if (ev.clientY < r.top + r.height / 2) {
          insertAt = i;
          break;
        }
      }
      if (insertAt !== lastInsertAt) {
        lastInsertAt = insertAt;
        // Slot changed — tiny haptic tick where supported (Android)
        if (navigator.vibrate) navigator.vibrate(8);
      }
      setDrag({ taskId: task.id, dy: ev.clientY - startY, barTop: barTopFor(insertAt) });
    };
    const finish = (commit) => {
      grip.removeEventListener('pointermove', onMove);
      grip.removeEventListener('pointerup', onUp);
      grip.removeEventListener('pointercancel', onCancel);
      if (commit) {
        const next = [...others.slice(0, insertAt), task, ...others.slice(insertAt)];
        if (next.map((t) => t.id).join() !== incompleteTasks.map((t) => t.id).join()) {
          reorderTasks(day, next);
        }
      }
      setDrag(null);
    };
    const onUp = () => finish(true);
    const onCancel = () => finish(false);
    grip.addEventListener('pointermove', onMove);
    grip.addEventListener('pointerup', onUp);
    grip.addEventListener('pointercancel', onCancel);
  };

  // TaskItem is memoised, so it gets one grip handler that never changes
  // identity; the ref always points at this render's handleGripDown.
  const gripHandlerRef = useRef(null);
  useEffect(() => {
    gripHandlerRef.current = handleGripDown;
  });
  const onGripDown = useCallback((task, e) => gripHandlerRef.current(task)(e), []);

  return (
    <div
      onClick={() => {
        selectDay(isTaskBank ? 'task_bank' : index);
        if (isMobile) setPrimedTaskId(null);
      }}
      className={
        isTaskBank
          ? 'bg-black p-6 space-y-2 transition-colors duration-200 cursor-pointer hover:bg-opacity-90'
          : `${getBackgroundColor(index)} p-6 space-y-2 transition-colors duration-200 cursor-pointer overflow-visible ${isStrong ? 'card-strong' : ''}
                  ${isSelected ? 'bg-opacity-100' : 'bg-opacity-90'}`
      }
    >
      <div className="flex items-center justify-between">
        <h2
          className={`text-2xl font-bold ${
            isTaskBank ? 'text-white' : isDark ? 'text-gray-100' : 'text-gray-800'
          } flex items-center gap-2`}
        >
          {isTaskBank ? 'Task Bank' : day}
          {!isTaskBank && dayTasks.length > 0 && dayTasks.every((task) => task.completed) && (
            <Check size={24} className="text-green-500 stroke-2" />
          )}
        </h2>

        {/* Bulk action buttons and Layers icon */}
        <div className="flex items-center gap-1">
          {/* Inline bulk action buttons - shown when bulk mode active and tasks selected */}
          {bulkMode && selectedTasks.length > 0 && isSelected && (
            <>
              {/* Complete button */}
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  bulkCompleteTasks(day);
                }}
                className="p-2 text-green-500 hover:text-green-600 transition-colors"
                title="Complete selected"
              >
                <Check size={20} />
              </button>

              {/* Task Bank moves count from today */}
              <MoveMenu bulk onSelect={(moveType) => bulkMoveTasks(moveType, day)} />

              {/* No Repeat in the Task Bank: it has no date to start from */}
              {!isTaskBank && (
                <RepeatMenu bulk onSelect={(frequency) => bulkRepeatTasks(frequency, day)} />
              )}

              {/* Delete button */}
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  bulkDeleteTasks(day);
                }}
                className="p-2 text-red-500 hover:text-red-600 transition-colors"
                title="Delete selected"
              >
                <Trash2 size={20} />
              </button>

              {/* Divider */}
              <div className={`w-px h-5 ${isDark ? 'bg-white/30' : 'bg-gray-300'} mx-1`}></div>
            </>
          )}

          {/* Layers (bulk mode toggle) button */}
          {isSelected && dayTasks.length > 0 && (
            <button
              onClick={(e) => {
                e.stopPropagation();
                toggleBulkMode();
              }}
              className={`p-2 rounded-lg transition-colors ${
                bulkMode
                  ? 'bg-blue-500 text-white'
                  : isDark
                    ? 'text-white/70 hover:text-white hover:bg-white/10'
                    : 'text-gray-500 hover:text-gray-700 hover:bg-gray-200/50'
              }`}
              title={bulkMode ? 'Exit bulk mode' : 'Bulk actions'}
            >
              <Layers size={20} />
            </button>
          )}
        </div>
      </div>
      {isSelected && (
        <>
          {!isTaskBank && (
            <p
              className={`text-sm mb-4 cursor-pointer hover:underline relative ${isDark ? 'text-white' : 'text-gray-500'}`}
              onClick={(e) => {
                e.stopPropagation();
                const input = e.currentTarget.querySelector('input');
                if (input) {
                  try {
                    input.showPicker();
                  } catch {
                    input.focus();
                    input.click();
                  }
                }
              }}
            >
              {formatDate(getDateForDay(index))}
              <input
                type="date"
                className="absolute inset-0 opacity-0 w-full h-full cursor-pointer"
                value={getLocalDateString(getDateForDay(index))}
                onChange={(e) => {
                  if (e.target.value) handleJumpToDate(e.target.value);
                }}
              />
            </p>
          )}
          <ProgressBar
            dayTasks={dayTasks}
            isDark={isDark}
            isStrong={isStrong}
            gradient={isStrong ? strongProgress : progressGradient}
          />

          {/* Select All / Deselect All in bulk mode */}
          {bulkMode && dayTasks.length > 0 && (
            <div className="flex items-center gap-2 pb-2">
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  selectAllTasks(day);
                }}
                className={`text-xs px-2 py-1 rounded ${
                  isDark
                    ? 'bg-white/20 text-white hover:bg-white/30'
                    : 'bg-gray-200 text-gray-700 hover:bg-gray-300'
                }`}
              >
                Select All
              </button>
              {selectedTasks.length > 0 && (
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    deselectAllTasks();
                  }}
                  className={`text-xs px-2 py-1 rounded ${
                    isDark
                      ? 'bg-white/20 text-white hover:bg-white/30'
                      : 'bg-gray-200 text-gray-700 hover:bg-gray-300'
                  }`}
                >
                  Deselect All ({selectedTasks.length})
                </button>
              )}
            </div>
          )}

          <div
            ref={listRef}
            className={`relative ${isTaskBank ? 'space-y-3' : 'space-y-3 overflow-visible'}`}
            onClick={(e) => {
              // Close expanded task when clicking empty space on mobile.
              // Skipped while a native date picker is up: the tap that opened
              // it is followed by a delayed synthetic click that can land
              // here, and collapsing the task would unmount the picker's
              // input and dismiss the picker.
              if (isMobile && e.target === e.currentTarget && !isDatePickerActive()) {
                setExpandedTaskId(null);
                setPrimedTaskId(null);
              }
            }}
          >
            {incompleteTasks.map((task) => (
              <div
                key={task.id}
                ref={(el) => (rowRefs.current[task.id] = el)}
                className={
                  drag?.taskId === task.id
                    ? 'relative z-40'
                    : task.pending
                      ? 'opacity-60 pointer-events-none'
                      : ''
                }
                style={
                  drag?.taskId === task.id
                    ? {
                        transform: `translateY(${drag.dy}px) scale(1.02)`,
                        boxShadow: '0 8px 24px rgba(0,0,0,0.25)',
                        borderRadius: '0.5rem',
                        opacity: 0.95,
                      }
                    : undefined
                }
              >
                <TaskItem
                  task={task}
                  day={day}
                  index={index}
                  onGripDown={bulkMode ? null : onGripDown}
                  isDragging={drag?.taskId === task.id}
                  dragActive={!!drag}
                />
              </div>
            ))}
            {/* Insertion bar: marks the exact gap the dragged task drops
                into. Always rendered (display-toggled) so the space-y
                sibling margins never shift mid-drag. */}
            <div
              className="absolute left-0 right-0 h-1 rounded-full shadow-md pointer-events-none z-30"
              style={{
                top: drag ? drag.barTop : 0,
                display: drag ? 'block' : 'none',
                margin: 0,
                background: progressGradient,
              }}
            />
            {completedTasks.length > 0 && (
              <>
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    setExpandedCompletedSections((prev) => ({
                      ...prev,
                      [day]: !prev[day],
                    }));
                  }}
                  className={`flex items-center gap-1.5 text-xs font-medium pt-2 ${
                    isDark
                      ? 'text-white/70 hover:text-white/90'
                      : 'text-gray-500 hover:text-gray-700'
                  } transition-colors`}
                >
                  {isCompletedExpanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                  COMPLETED ({completedTasks.length})
                </button>
                {isCompletedExpanded &&
                  completedTasks.map((task) => (
                    <TaskItem key={task.id} task={task} day={day} index={index} />
                  ))}
              </>
            )}
            {!bulkMode && <AddTaskForm day={day} isDark={isDark} isTaskBank={isTaskBank} />}
          </div>
        </>
      )}
    </div>
  );
}

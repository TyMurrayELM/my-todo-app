import { useContext } from 'react';
import { X, Link, Pencil, StickyNote, Calendar } from 'lucide-react';
import { isValidUrl } from '../lib/utils';
import RepeatMenu from './RepeatMenu';
import MoveMenu from './MoveMenu';
import { AppContext } from './AppContext';

// The row of actions under a task: on hover on a computer, under the opened
// task on a phone. TaskItem decides when it shows.
export default function TaskActions({ task, day, isDark, onMenuOpenChange }) {
  const {
    setPrimedTaskId,
    setCurrentNoteTask,
    setShowNoteModal,
    setCurrentUrlTask,
    setCurrentUrlDay,
    setShowUrlModal,
    repeatTask,
    openGoogleCalendar,
    moveTask,
    deleteTask,
  } = useContext(AppContext);

  // Any action also disarms the two-tap checkbox
  const act = (action) => (e) => {
    e.stopPropagation();
    setPrimedTaskId(null);
    action();
  };
  const editLink = () => {
    setCurrentUrlTask(task);
    setCurrentUrlDay(day);
    setShowUrlModal(true);
  };
  const buttonCls = `p-2 rounded transition-colors ${
    isDark ? 'text-white/80 hover:text-white' : 'text-gray-600 hover:text-gray-800'
  }`;
  const noteLabel = task.notes ? 'Edit Note' : 'Add Note';
  // The Task Bank has no date, so nothing there can repeat or go on a calendar.
  // Move the task to a day first.
  const hasDate = day !== 'TASK_BANK';

  return (
    <div className="flex flex-wrap items-center justify-around sm:gap-x-2">
      {hasDate && (
        <RepeatMenu
          onSelect={(frequency) => {
            setPrimedTaskId(null);
            repeatTask(task, day, frequency);
          }}
          onOpenChange={onMenuOpenChange}
        />
      )}
      <button
        type="button"
        onClick={act(() => {
          setCurrentNoteTask(task);
          setShowNoteModal(true);
        })}
        className={buttonCls}
        title={noteLabel}
        aria-label={noteLabel}
      >
        <StickyNote
          size={20}
          fill={task.notes ? '#10b981' : 'none'}
          className={task.notes ? 'text-gray-600' : ''}
        />
      </button>
      {/* A saved link opens; the pencil beside it edits it */}
      {task.url && isValidUrl(task.url) ? (
        <div className="flex items-center">
          <a
            href={task.url}
            target="_blank"
            rel="noopener noreferrer"
            onClick={act(() => {})}
            className={buttonCls}
            title="Open link"
            aria-label="Open link"
          >
            <Link size={20} color="#10b981" />
          </a>
          <button
            type="button"
            onClick={act(editLink)}
            className={`${buttonCls} !px-1`}
            title="Edit link"
            aria-label="Edit link"
          >
            <Pencil size={14} />
          </button>
        </div>
      ) : (
        <button
          type="button"
          onClick={act(editLink)}
          className={buttonCls}
          title={task.url ? 'Edit link' : 'Add link'}
          aria-label={task.url ? 'Edit link' : 'Add link'}
        >
          <Link size={20} />
        </button>
      )}
      {hasDate && (
        <button
          type="button"
          onClick={act(() => openGoogleCalendar(task, day))}
          className={buttonCls}
          title="Add to Google Calendar"
          aria-label="Add to Google Calendar"
        >
          <Calendar size={20} />
        </button>
      )}
      <MoveMenu
        onSelect={(moveType) => {
          setPrimedTaskId(null);
          moveTask(task.id, day, moveType);
        }}
        onOpenChange={onMenuOpenChange}
      />
      <button
        type="button"
        onClick={act(() => deleteTask(task))}
        className="p-2 rounded text-red-500 hover:text-red-600 transition-colors"
        title="Delete task"
        aria-label="Delete task"
      >
        <X size={20} />
      </button>
    </div>
  );
}

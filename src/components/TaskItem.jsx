import { memo, useState, useEffect, useRef, useContext } from 'react';
import {
  Check,
  X,
  Plus,
  ChevronRight,
  ChevronDown,
  GripVertical,
  Link,
  StickyNote,
  Calendar,
  User,
} from 'lucide-react';
import { isValidUrl, formatCompletionTime } from '../lib/utils';
import { formatCarriedFrom } from '../lib/rollover';
import RecurringIndicator from './RecurringIndicator';
import RepeatMenu from './RepeatMenu';
import MoveMenu from './MoveMenu';
import { AppContext } from './AppContext';
import LengthNote from './LengthNote';
import { charsOver } from '../lib/limits';

function TaskItem({ task, day, index, onGripDown = null, isDragging = false, dragActive = false }) {
  const {
    expandedTaskId,
    setExpandedTaskId,
    isMobile,
    selectedTasks,
    bulkMode,
    editingTaskId,
    setEditingTaskId,
    editingSubItemId,
    setEditingSubItemId,
    addingSubItemTo,
    setAddingSubItemTo,
    pendingCompletions,
    primedTaskId,
    setPrimedTaskId,
    expandedSubItems,
    setCurrentNoteTask,
    setShowNoteModal,
    setCurrentUrlTask,
    setCurrentUrlDay,
    setShowUrlModal,
    toggleTaskSelection,
    toggleTask,
    toggleSubItems,
    toggleSubItem,
    updateTaskText,
    updateSubItemText,
    deleteSubItem,
    addSubItem,
    repeatTask,
    openGoogleCalendar,
    moveTask,
    deleteTask,
    progressGradient,
    reorderSubItems,
    isDarkCard,
    personNames,
    openPerson,
    blankEditId,
  } = useContext(AppContext);

  // Local, so typing a sub-item redraws only this task
  const [newSubItemText, setNewSubItemText] = useState('');
  // Text of the open edit box, only to say when it is too long to save
  const [editText, setEditText] = useState('');
  const editTooLong = charsOver(editText) > 0;

  const isExpanded = expandedTaskId === task.id;
  const isDarkBackground = isDarkCard(index);
  const [isHovered, setIsHovered] = useState(false);
  // Keeps the hover-revealed action bar open while a dropdown menu is up,
  // so moving the mouse off the task doesn't collapse an open menu.
  const [actionMenuOpen, setActionMenuOpen] = useState(false);
  const [completedSubExpanded, setCompletedSubExpanded] = useState(false);
  const editInputRef = useRef(null);
  const subItemInputRef = useRef(null);
  // Sub-item drag-to-reorder: same pointer-capture scheme as the task list
  // in DaySection (lifted row + insertion bar, no live reorder mid-drag).
  const [subDrag, setSubDrag] = useState(null); // { subId, dy, barTop } | null
  const subRowRefs = useRef({});
  const subListRef = useRef(null);
  const isSelected = selectedTasks.includes(task.id);

  useEffect(() => {
    if (editingTaskId === task.id && editInputRef.current) {
      editInputRef.current.focus();
      editInputRef.current.setSelectionRange(0, 0);
      editInputRef.current.style.height = 'auto';
      editInputRef.current.style.height = editInputRef.current.scrollHeight + 'px';
    }
  }, [editingTaskId, task.id]);

  // The too-long look adds padding, so fit the box to its text again
  useEffect(() => {
    const box = editInputRef.current;
    if (!box) return;
    box.style.height = 'auto';
    box.style.height = box.scrollHeight + 'px';
  }, [editTooLong]);

  useEffect(() => {
    if (addingSubItemTo === task.id && subItemInputRef.current) {
      subItemInputRef.current.focus();
    }
  }, [addingSubItemTo, task.id]);

  const hasSubItems = task.subItems && task.subItems.length > 0;
  const isSubItemsExpanded = expandedSubItems[task.id];

  const visuallyCompleted = Object.prototype.hasOwnProperty.call(pendingCompletions, task.id)
    ? pendingCompletions[task.id]
    : task.completed;

  // Grip visibility: hover-reveal on desktop, primed-reveal on mobile
  // (primed = the tap-to-arm state that also shows a task's actions).
  const gripVisible =
    isDragging || (isMobile ? primedTaskId === task.id : isHovered || actionMenuOpen);

  return (
    <div
      className="relative group pb-3"
      onMouseEnter={() => !isMobile && setIsHovered(true)}
      onMouseLeave={() => !isMobile && setIsHovered(false)}
    >
      {onGripDown && !visuallyCompleted && (
        <button
          type="button"
          onPointerDown={(e) => onGripDown(task, e)}
          onClick={(e) => e.stopPropagation()}
          title="Drag to reorder"
          aria-label="Drag to reorder"
          style={{ touchAction: 'none' }}
          className={`absolute cursor-grab active:cursor-grabbing rounded transition-opacity duration-150
            ${isMobile ? '-left-6 -top-1 p-2' : '-left-5 top-0.5 p-0.5'}
            ${gripVisible ? 'opacity-100' : 'opacity-0 pointer-events-none'}
            ${
              isDarkBackground
                ? 'text-white/50 hover:text-white/90'
                : 'text-gray-400 hover:text-gray-600'
            }`}
        >
          <GripVertical size={isMobile ? 18 : 16} />
        </button>
      )}
      <div className={`flex items-start gap-3 relative`}>
        {bulkMode ? (
          <button
            onClick={(e) => {
              e.stopPropagation();
              toggleTaskSelection(task.id);
            }}
            className={`w-5 h-5 mt-0.5 border rounded flex-shrink-0 flex items-center justify-center transition-all duration-200
              ${
                isSelected
                  ? 'bg-blue-500 border-blue-500'
                  : isDarkBackground
                    ? 'bg-white/20 border-white/50 hover:border-blue-400'
                    : 'bg-white border-gray-400 hover:border-blue-400'
              }`}
          >
            {isSelected && <Check size={16} className="text-white" />}
          </button>
        ) : (
          <button
            onClick={(e) => {
              e.stopPropagation();
              toggleTask(task.id, day);
            }}
            className={`w-5 h-5 mt-0.5 border rounded flex-shrink-0 flex items-center justify-center transition-all duration-200
              ${
                visuallyCompleted
                  ? 'bg-green-500 border-green-500 scale-110'
                  : primedTaskId === task.id
                    ? 'bg-white border-green-500'
                    : isDarkBackground
                      ? 'bg-white border-white hover:border-green-500'
                      : 'bg-white border-black hover:border-green-500'
              }`}
            style={{
              transform: visuallyCompleted ? 'scale(1.1)' : 'scale(1)',
              transition: 'all 0.2s ease-out',
            }}
          >
            {visuallyCompleted && (
              <Check
                size={16}
                className="text-white animate-check"
                style={{ animation: 'checkPop 0.3s ease-out' }}
              />
            )}
          </button>
        )}

        {editingTaskId === task.id ? (
          <div className="flex-grow">
            <textarea
              ref={editInputRef}
              defaultValue={task.text}
              rows={1}
              onFocus={(e) => {
                setEditText(e.target.value);
                e.target.style.height = 'auto';
                e.target.style.height = e.target.scrollHeight + 'px';
              }}
              onInput={(e) => {
                setEditText(e.target.value);
                e.target.style.height = 'auto';
                e.target.style.height = e.target.scrollHeight + 'px';
              }}
              onBlur={(e) => {
                const value = e.target.value;
                requestAnimationFrame(() => updateTaskText(task.id, day, value));
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  updateTaskText(task.id, day, e.target.value);
                } else if (e.key === 'Escape') {
                  setEditingTaskId(null);
                }
              }}
              aria-label="Edit task"
              aria-invalid={editTooLong}
              className={`block w-full focus:outline-none resize-none overflow-hidden ${
                editTooLong
                  ? 'rounded-lg bg-white p-2 text-gray-800 ring-2 ring-red-700'
                  : `bg-transparent border-none ${isDarkBackground ? 'text-white' : 'text-gray-700'}`
              }`}
              onClick={(e) => e.stopPropagation()}
            />
            <LengthNote text={editText} onDark={isDarkBackground} />
          </div>
        ) : (
          <div
            className="flex-grow flex items-center gap-2 min-w-0 cursor-pointer"
            onClick={() => {
              if (bulkMode) {
                toggleTaskSelection(task.id);
              } else if (isMobile) {
                setExpandedTaskId(expandedTaskId === task.id ? null : task.id);
                setPrimedTaskId(null);
              }
            }}
          >
            {hasSubItems && !bulkMode && (
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  toggleSubItems(task.id);
                }}
                className={`flex-shrink-0 ${isDarkBackground ? 'text-white/60' : 'text-gray-400'} hover:text-gray-600`}
              >
                {isSubItemsExpanded ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
              </button>
            )}

            <span
              onClick={(e) => {
                if (bulkMode) {
                  e.stopPropagation();
                  toggleTaskSelection(task.id);
                  return;
                }
                e.stopPropagation();
                if (isMobile) {
                  if (editingTaskId === task.id && expandedTaskId === task.id) {
                    setExpandedTaskId(null);
                    setEditingTaskId(null);
                  } else if (expandedTaskId === task.id) {
                    setEditingTaskId(task.id);
                  } else {
                    setExpandedTaskId(task.id);
                    setPrimedTaskId(null);
                  }
                } else {
                  setEditingTaskId(task.id);
                }
              }}
              className={`${
                visuallyCompleted
                  ? 'line-through text-gray-400'
                  : isDarkBackground
                    ? 'text-white'
                    : 'text-gray-700'
              } ${isSelected ? 'font-medium' : ''} transition-all duration-200`}
              title={task.text}
            >
              {task.text}
            </span>
            {visuallyCompleted && task.completedAt && !bulkMode && (
              <span className="ml-1 text-[10px] opacity-75 flex-shrink-0">
                ({formatCompletionTime(task.completedAt)})
              </span>
            )}
            {!bulkMode && (
              <div className="flex items-center gap-1 flex-shrink-0">
                {task.carriedFrom && !visuallyCompleted && (
                  <span
                    title="Not finished that day, so it moved forward"
                    className={`text-[10px] whitespace-nowrap ${
                      isDarkBackground ? 'text-white/60' : 'text-gray-500'
                    }`}
                  >
                    from {formatCarriedFrom(task.carriedFrom)}
                  </span>
                )}
                {hasSubItems && (
                  <span
                    className={`text-xs ${isDarkBackground ? 'text-white/60' : 'text-gray-400'}`}
                  >
                    ({task.subItems.filter((s) => s.completed).length}/{task.subItems.length})
                  </span>
                )}
                {task.personId && personNames?.[task.personId] && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      openPerson(task.personId);
                    }}
                    title={`Open ${personNames[task.personId]} in People`}
                    className={`flex items-center gap-0.5 max-w-[6rem] rounded-full px-1.5 py-0.5 text-[10px] font-medium ${
                      isDarkBackground
                        ? 'bg-white/20 text-white hover:bg-white/30'
                        : 'bg-black/10 text-gray-700 hover:bg-black/20'
                    }`}
                  >
                    <User size={10} className="flex-shrink-0" />
                    <span className="truncate">{personNames[task.personId].split(' ')[0]}</span>
                  </button>
                )}
                {task.recurring && (
                  <RecurringIndicator
                    frequency={task.repeatFrequency || 'daily'}
                    isDarkBackground={isDarkBackground}
                  />
                )}
                {task.notes && (
                  <span className={`${isDarkBackground ? 'text-white/60' : 'text-gray-400'}`}>
                    <StickyNote size={14} fill="#10b981" />
                  </span>
                )}
                {task.url && (
                  <span className={`${isDarkBackground ? 'text-white/60' : 'text-gray-400'}`}>
                    <Link size={14} color="#10b981" />
                  </span>
                )}
              </div>
            )}

            {!bulkMode && (
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  setAddingSubItemTo(addingSubItemTo === task.id ? null : task.id);
                }}
                className={`flex-shrink-0 p-1 rounded ${isDarkBackground ? 'text-white/60 hover:text-white' : 'text-gray-400 hover:text-gray-600'}`}
                title="Add sub-item"
              >
                <Plus size={14} />
              </button>
            )}
          </div>
        )}
      </div>

      {blankEditId === task.id && editingTaskId !== task.id && (
        <p
          role="status"
          className={`ml-8 mt-1 text-sm ${isDarkBackground ? 'text-white' : 'text-gray-600'}`}
        >
          A task can’t be blank, so we kept the old text.
        </p>
      )}

      {!bulkMode &&
        isSubItemsExpanded &&
        hasSubItems &&
        (() => {
          const renderSubItem = (subItem) => (
            <div
              key={subItem.id}
              ref={(el) => (subRowRefs.current[subItem.id] = el)}
              className={`group/sub relative flex items-center gap-2 ${
                subDrag?.subId === subItem.id ? 'z-40' : ''
              }`}
              style={
                subDrag?.subId === subItem.id
                  ? {
                      transform: `translateY(${subDrag.dy}px) scale(1.02)`,
                      boxShadow: '0 8px 24px rgba(0,0,0,0.25)',
                      borderRadius: '0.5rem',
                      opacity: 0.95,
                    }
                  : undefined
              }
            >
              {!subItem.completed && !editingSubItemId && (
                <button
                  type="button"
                  onPointerDown={handleSubGripDown(subItem)}
                  onClick={(e) => e.stopPropagation()}
                  title="Drag to reorder"
                  aria-label="Drag to reorder"
                  style={{ touchAction: 'none' }}
                  className={`absolute cursor-grab active:cursor-grabbing rounded transition-opacity duration-150
                    ${isMobile ? '-left-6 -top-1.5 p-1.5' : '-left-5 top-0 p-0.5'}
                    ${
                      subDrag?.subId === subItem.id
                        ? 'opacity-100'
                        : isMobile
                          ? primedTaskId === subItem.id
                            ? 'opacity-100'
                            : 'opacity-0 pointer-events-none'
                          : 'opacity-0 group-hover/sub:opacity-100'
                    }
                    ${
                      isDarkBackground
                        ? 'text-white/50 hover:text-white/90'
                        : 'text-gray-400 hover:text-gray-600'
                    }`}
                >
                  <GripVertical size={isMobile ? 16 : 14} />
                </button>
              )}
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  toggleSubItem(subItem.id, day);
                }}
                className={`w-4 h-4 border rounded flex-shrink-0 flex items-center justify-center transition-colors duration-200
                  ${
                    subItem.completed
                      ? 'bg-green-500 border-green-500'
                      : primedTaskId === subItem.id
                        ? 'bg-white border-green-500'
                        : isDarkBackground
                          ? 'bg-white border-white/50 hover:border-green-500'
                          : 'bg-white border-gray-400 hover:border-green-500'
                  }`}
              >
                {subItem.completed && <Check size={12} className="text-white" />}
              </button>
              {editingSubItemId === subItem.id ? (
                <div className="flex-grow">
                  <input
                    type="text"
                    defaultValue={subItem.text}
                    autoFocus
                    aria-label="Edit sub-item"
                    onFocus={(e) => setEditText(e.target.value)}
                    onInput={(e) => setEditText(e.target.value)}
                    onBlur={(e) => updateSubItemText(subItem.id, day, e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        updateSubItemText(subItem.id, day, e.target.value);
                      } else if (e.key === 'Escape') {
                        setEditingSubItemId(null);
                      }
                    }}
                    onClick={(e) => e.stopPropagation()}
                    className={`text-sm w-full bg-transparent border-none focus:outline-none ${
                      isDarkBackground ? 'text-white/80' : 'text-gray-600'
                    }`}
                  />
                  <LengthNote text={editText} onDark={isDarkBackground} />
                </div>
              ) : (
                <span
                  onClick={(e) => {
                    e.stopPropagation();
                    setEditingSubItemId(subItem.id);
                  }}
                  className={`text-sm flex-grow cursor-pointer ${
                    subItem.completed
                      ? 'line-through text-gray-400'
                      : isDarkBackground
                        ? 'text-white/80'
                        : 'text-gray-600'
                  }`}
                >
                  {subItem.text}
                  {blankEditId === subItem.id && (
                    <span role="status" className="block text-xs mt-0.5">
                      A sub-item can’t be blank, so we kept the old text.
                    </span>
                  )}
                  {subItem.notes && (
                    <span
                      className={`block text-xs whitespace-pre-wrap break-words mt-0.5 ${
                        isDarkBackground ? 'text-white/60' : 'text-gray-400'
                      }`}
                    >
                      {subItem.notes}
                    </span>
                  )}
                </span>
              )}
              {editingSubItemId !== subItem.id && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setCurrentNoteTask({ ...subItem, isSubItem: true });
                    setShowNoteModal(true);
                  }}
                  title={subItem.notes ? 'Edit Note' : 'Add Note'}
                  aria-label={subItem.notes ? 'Edit note' : 'Add note'}
                  className={`p-1 rounded transition-opacity ${
                    subItem.notes || isMobile
                      ? 'opacity-100'
                      : 'opacity-0 group-hover/sub:opacity-100 focus:opacity-100'
                  } ${isDarkBackground ? 'text-white/40 hover:text-white/80' : 'text-gray-400 hover:text-gray-600'}`}
                >
                  <StickyNote size={14} fill={subItem.notes ? '#10b981' : 'none'} />
                </button>
              )}
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  deleteSubItem(subItem.id, day);
                }}
                className={`p-1 rounded ${isDarkBackground ? 'text-white/40 hover:text-red-400' : 'text-gray-400 hover:text-red-500'}`}
              >
                <X size={14} />
              </button>
            </div>
          );

          // Manual order first (sort_order), then alphabetical for anything
          // never dragged — same rule as the task list.
          const activeSubItems = task.subItems
            .filter((s) => !s.completed)
            .sort(
              (a, b) =>
                (a.sortOrder ?? Infinity) - (b.sortOrder ?? Infinity) ||
                a.text.localeCompare(b.text)
            );

          // Pointer-capture drag on the grip: the row follows the pointer,
          // the bar marks the gap, drop commits reorderSubItems.
          const handleSubGripDown = (subItem) => (e) => {
            e.stopPropagation();
            e.preventDefault();
            const grip = e.currentTarget;
            grip.setPointerCapture(e.pointerId);
            const startY = e.clientY;
            const others = activeSubItems.filter((s) => s.id !== subItem.id);
            let insertAt = activeSubItems.findIndex((s) => s.id === subItem.id);
            let lastInsertAt = insertAt;

            // space-y-2 gaps are 8px: centre the 4px bar in the gap
            const barTopFor = (idx) => {
              const listRect = subListRef.current?.getBoundingClientRect();
              if (!listRect || others.length === 0) return 0;
              if (idx < others.length) {
                const r = subRowRefs.current[others[idx].id]?.getBoundingClientRect();
                return r ? r.top - listRect.top - 6 : 0;
              }
              const r = subRowRefs.current[others[others.length - 1].id]?.getBoundingClientRect();
              return r ? r.bottom - listRect.top + 2 : 0;
            };

            setSubDrag({ subId: subItem.id, dy: 0, barTop: barTopFor(insertAt) });

            const onMove = (ev) => {
              insertAt = others.length;
              for (let i = 0; i < others.length; i++) {
                const el = subRowRefs.current[others[i].id];
                if (!el) continue;
                const r = el.getBoundingClientRect();
                if (ev.clientY < r.top + r.height / 2) {
                  insertAt = i;
                  break;
                }
              }
              if (insertAt !== lastInsertAt) {
                lastInsertAt = insertAt;
                if (navigator.vibrate) navigator.vibrate(8);
              }
              setSubDrag({
                subId: subItem.id,
                dy: ev.clientY - startY,
                barTop: barTopFor(insertAt),
              });
            };
            const finish = (commit) => {
              grip.removeEventListener('pointermove', onMove);
              grip.removeEventListener('pointerup', onUp);
              grip.removeEventListener('pointercancel', onCancel);
              if (commit) {
                const next = [...others.slice(0, insertAt), subItem, ...others.slice(insertAt)];
                if (next.map((s) => s.id).join() !== activeSubItems.map((s) => s.id).join()) {
                  reorderSubItems(task, next);
                }
              }
              setSubDrag(null);
            };
            const onUp = () => finish(true);
            const onCancel = () => finish(false);
            grip.addEventListener('pointermove', onMove);
            grip.addEventListener('pointerup', onUp);
            grip.addEventListener('pointercancel', onCancel);
          };
          const completedSubItems = task.subItems
            .filter((s) => s.completed)
            .sort((a, b) => a.text.localeCompare(b.text));

          return (
            <div ref={subListRef} className="ml-8 mt-2 space-y-2 relative">
              {activeSubItems.map(renderSubItem)}
              {/* Insertion bar for sub-item drags (display-toggled so the
                  space-y margins never shift mid-drag) */}
              <div
                className="absolute left-0 right-0 h-1 rounded-full shadow-md pointer-events-none z-30"
                style={{
                  top: subDrag ? subDrag.barTop : 0,
                  display: subDrag ? 'block' : 'none',
                  margin: 0,
                  background: progressGradient,
                }}
              />
              {completedSubItems.length > 0 && (
                <>
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      setCompletedSubExpanded((prev) => !prev);
                    }}
                    className={`flex items-center gap-1.5 text-xs font-medium pt-1 ${
                      isDarkBackground
                        ? 'text-white/60 hover:text-white/90'
                        : 'text-gray-400 hover:text-gray-600'
                    } transition-colors`}
                  >
                    {completedSubExpanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                    Completed ({completedSubItems.length})
                  </button>
                  {completedSubExpanded && completedSubItems.map(renderSubItem)}
                </>
              )}
            </div>
          );
        })()}

      {!bulkMode && (
        <div
          className={`ml-8 transition-all duration-200 ${addingSubItemTo === task.id ? 'mt-2 min-h-7' : 'h-0 overflow-hidden'}`}
        >
          {addingSubItemTo === task.id && (
            <input
              ref={subItemInputRef}
              type="text"
              value={newSubItemText}
              onChange={(e) => setNewSubItemText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  if (charsOver(newSubItemText)) return; // the note below says why
                  addSubItem(task.id, day, newSubItemText);
                  setNewSubItemText('');
                } else if (e.key === 'Escape') {
                  setAddingSubItemTo(null);
                  setNewSubItemText('');
                }
              }}
              onBlur={() => {
                if (charsOver(newSubItemText)) return;
                if (newSubItemText.trim()) {
                  addSubItem(task.id, day, newSubItemText);
                  setNewSubItemText('');
                } else {
                  setAddingSubItemTo(null);
                  setNewSubItemText('');
                }
              }}
              placeholder="Add sub-item..."
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="off"
              spellCheck="false"
              className={`w-full text-sm bg-transparent border-b h-7 ${
                isDarkBackground
                  ? 'border-white/30 text-white placeholder-white/50'
                  : 'border-gray-300 text-gray-700 placeholder-gray-400'
              } focus:outline-none focus:border-green-500`}
            />
          )}
          {addingSubItemTo === task.id && (
            <LengthNote text={newSubItemText} onDark={isDarkBackground} />
          )}
        </div>
      )}

      {!isMobile && !bulkMode && (
        <div
          className={`transition-all duration-200 ${!dragActive && !subDrag && (isHovered || actionMenuOpen || addingSubItemTo === task.id) ? 'max-h-20 opacity-100' : 'max-h-0 opacity-0'} overflow-visible`}
        >
          <div className={`ml-8 p-3 rounded-lg relative z-50`}>
            <div className="flex items-center justify-around gap-2">
              {/* No Repeat in the Task Bank: it has no date for a repeat to
                  start from. Move the task to a day, then set it there. */}
              {day !== 'TASK_BANK' && (
                <div className="relative">
                  <RepeatMenu
                    onSelect={(frequency) => repeatTask(task, day, frequency)}
                    onOpenChange={setActionMenuOpen}
                  />
                </div>
              )}
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  setCurrentNoteTask(task);
                  setShowNoteModal(true);
                }}
                className={`p-2 rounded ${isDarkBackground ? 'text-white/80 hover:text-white' : 'text-gray-600 hover:text-gray-800'} transition-colors`}
                title={task.notes ? 'Edit Note' : 'Add Note'}
              >
                <StickyNote
                  size={20}
                  fill={task.notes ? '#10b981' : 'none'}
                  className={task.notes ? 'text-gray-600' : ''}
                />
              </button>
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  if (task.url) {
                    if (isValidUrl(task.url))
                      window.open(task.url, '_blank', 'noopener,noreferrer');
                  } else {
                    setCurrentUrlTask(task);
                    setCurrentUrlDay(day);
                    setShowUrlModal(true);
                  }
                }}
                onContextMenu={(e) => {
                  if (task.url) {
                    e.preventDefault();
                    e.stopPropagation();
                    setCurrentUrlTask(task);
                    setCurrentUrlDay(day);
                    setShowUrlModal(true);
                  }
                }}
                className={`p-2 rounded ${isDarkBackground ? 'text-white/80 hover:text-white' : 'text-gray-600 hover:text-gray-800'} transition-colors`}
                title={task.url ? 'Open URL (right-click to edit)' : 'Add URL'}
              >
                <Link size={20} color={task.url ? '#10b981' : 'currentColor'} />
              </button>
              {day !== 'TASK_BANK' && (
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    openGoogleCalendar(task, day);
                  }}
                  className={`p-2 rounded ${isDarkBackground ? 'text-white/80 hover:text-white' : 'text-gray-600 hover:text-gray-800'} transition-colors`}
                  title="Add to Google Calendar"
                >
                  <Calendar size={20} />
                </button>
              )}
              <div className="relative">
                <MoveMenu
                  onSelect={(moveType) => moveTask(task.id, day, moveType)}
                  onOpenChange={setActionMenuOpen}
                />
              </div>
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  deleteTask(task.id, day, task);
                }}
                className={`p-2 rounded text-red-500 hover:text-red-600 transition-colors`}
              >
                <X size={20} />
              </button>
            </div>
          </div>
        </div>
      )}

      {isMobile && isExpanded && !bulkMode && (
        <div className={`mt-2 ml-8 p-3 rounded-lg transition-all duration-200`}>
          <div className="flex items-center justify-around gap-2">
            {day !== 'TASK_BANK' && (
              <div className="relative">
                <RepeatMenu
                  onSelect={(frequency) => {
                    if (isMobile) setPrimedTaskId(null);
                    repeatTask(task, day, frequency);
                  }}
                />
              </div>
            )}
            <button
              onClick={(e) => {
                e.stopPropagation();
                setCurrentNoteTask(task);
                setShowNoteModal(true);
                if (isMobile) setPrimedTaskId(null);
              }}
              className={`p-2 rounded ${isDarkBackground ? 'text-white/80 hover:text-white' : 'text-gray-600 hover:text-gray-800'} transition-colors`}
              title={task.notes ? 'Edit Note' : 'Add Note'}
            >
              <StickyNote
                size={20}
                fill={task.notes ? '#10b981' : 'none'}
                className={task.notes ? 'text-gray-600' : ''}
              />
            </button>
            <button
              onClick={(e) => {
                e.stopPropagation();
                if (isMobile) setPrimedTaskId(null);
                setCurrentUrlTask(task);
                setCurrentUrlDay(day);
                setShowUrlModal(true);
              }}
              className={`p-2 rounded ${isDarkBackground ? 'text-white/80 hover:text-white' : 'text-gray-600 hover:text-gray-800'} transition-colors`}
              title={task.url ? 'Edit URL' : 'Add URL'}
            >
              <Link size={20} color={task.url ? '#10b981' : 'currentColor'} />
            </button>
            {day !== 'TASK_BANK' && (
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  if (isMobile) setPrimedTaskId(null);
                  openGoogleCalendar(task, day);
                }}
                className={`p-2 rounded ${isDarkBackground ? 'text-white/80 hover:text-white' : 'text-gray-600 hover:text-gray-800'} transition-colors`}
                title="Add to Google Calendar"
              >
                <Calendar size={20} />
              </button>
            )}
            <div className="relative">
              <MoveMenu
                onSelect={(moveType) => {
                  if (isMobile) setPrimedTaskId(null);
                  moveTask(task.id, day, moveType);
                }}
              />
            </div>
            <button
              onClick={(e) => {
                e.stopPropagation();
                if (isMobile) setPrimedTaskId(null);
                deleteTask(task.id, day, task);
              }}
              className={`p-2 rounded text-red-500 hover:text-red-600 transition-colors`}
            >
              <X size={20} />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

// Memoised: a drag or a keystroke elsewhere in the card re-renders the
// card, not every task in it.
export default memo(TaskItem);

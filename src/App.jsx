import { useState, useEffect, useCallback, useRef } from 'react';
import { ArrowLeft, ArrowRight, Users, Dumbbell } from 'lucide-react';
import { supabase } from './lib/supabase';
import { DAY_NAMES, getLocalDateString } from './lib/dates';
import ThemeSelector from './components/ThemeSelector';
import DaySection from './components/DaySection';
import { useTodos, WEEK_CACHE_KEY } from './hooks/useTodos';
import { usePeople } from './hooks/usePeople';
import PeopleView from './components/PeopleView';
import { useWorkouts } from './hooks/useWorkouts';
import WorkoutsView from './components/WorkoutsView';
import { isDone } from './lib/workouts';
import { AppProvider } from './components/AppContext';
import NoteModal from './components/NoteModal';
import UrlModal from './components/UrlModal';
import { isDatePickerActive } from './lib/utils';
import { log, logError } from './lib/log';
import { cardInk } from './lib/cardInk';
import { createGoogleCalendarUrl } from './lib/calendar';
import { MAX_TASK_LENGTH, BG_THEMES, PROGRESS_GRADIENTS, STRONG_PROGRESS } from './lib/constants';

function App() {
  const [session, setSession] = useState(null);
  // False until the stored session has been read, so a signed-in user never
  // sees the login screen flash on load.
  const [authReady, setAuthReady] = useState(false);
  const [selectedDay, setSelectedDay] = useState(0);
  const [currentDate, setCurrentDate] = useState(new Date());
  const [isNavigating, setIsNavigating] = useState(false);
  const [colorTheme, setColorTheme] = useState(() => {
    return localStorage.getItem('todoTheme') || 'amber';
  });
  const [expandedTaskId, setExpandedTaskId] = useState(null);
  const [isMobile, setIsMobile] = useState(false);
  // First tap of the mobile two-tap confirm; holds a task OR sub-item id
  // (ids never collide), so only one checkbox is ever primed at a time.
  const [primedTaskId, setPrimedTaskId] = useState(null);

  // Bulk action state
  const [bulkMode, setBulkMode] = useState(false);
  const [selectedTasks, setSelectedTasks] = useState([]);
  const [showBulkMoveOptions, setShowBulkMoveOptions] = useState(false);
  const [showBulkRepeatOptions, setShowBulkRepeatOptions] = useState(false);

  // State for managing which tasks have their sub-items expanded
  const [expandedSubItems, setExpandedSubItems] = useState({});
  // State for adding new sub-items
  const [addingSubItemTo, setAddingSubItemTo] = useState(null);
  // State for editing sub-items
  const [editingSubItemId, setEditingSubItemId] = useState(null);
  // Track which days have their completed section expanded (collapsed by default)
  const [expandedCompletedSections, setExpandedCompletedSections] = useState({});

  const getCurrentDayIndex = () => {
    const today = currentDate.getDay();
    return today;
  };

  const [days, setDays] = useState(() => {
    const currentIndex = getCurrentDayIndex();
    return [...DAY_NAMES.slice(currentIndex), ...DAY_NAMES.slice(0, currentIndex)];
  });

  const [editingTaskId, setEditingTaskId] = useState(null);

  // Which screen is up: the week's tasks, People (relationship notes and
  // reminders) or Workouts. The last two are only for accounts given access,
  // see hooks/usePeople.js and hooks/useWorkouts.js.
  // Kept for the tab (sessionStorage), so a refresh stays on People and on the
  // person that was open; a freshly opened app starts on the tasks.
  const [view, setView] = useState(() => {
    const saved = sessionStorage.getItem('tabsView');
    return ['people', 'workouts'].includes(saved) ? saved : 'tasks';
  });
  const [openPersonId, setOpenPersonId] = useState(
    () => sessionStorage.getItem('tabsOpenPerson') || null
  );
  useEffect(() => {
    sessionStorage.setItem('tabsView', view);
    if (openPersonId) sessionStorage.setItem('tabsOpenPerson', openPersonId);
    else sessionStorage.removeItem('tabsOpenPerson');
  }, [view, openPersonId]);

  // Notes modal state
  const [showNoteModal, setShowNoteModal] = useState(false);
  const [currentNoteTask, setCurrentNoteTask] = useState(null);

  // URL modal state
  const [showUrlModal, setShowUrlModal] = useState(false);
  const [currentUrlTask, setCurrentUrlTask] = useState(null);
  const [currentUrlDay, setCurrentUrlDay] = useState(null);

  // Check if mobile on mount and resize
  useEffect(() => {
    const checkMobile = () => {
      setIsMobile(window.innerWidth <= 768 || 'ontouchstart' in window);
    };

    checkMobile();
    window.addEventListener('resize', checkMobile);

    return () => window.removeEventListener('resize', checkMobile);
  }, []);

  // Touch browsers fire a delayed synthetic click after the tap that opens
  // a native date picker. The page often scrolls the focused input into
  // view first, so that click lands on whatever moved under the tap point —
  // collapsing the expanded task or closing the menu that hosts the
  // picker's input, which dismisses the picker itself. For a short window
  // after a date input gains focus, swallow (capture-phase, before any
  // other handler) every mouse/click event not aimed at that input.
  useEffect(() => {
    if (!('ontouchstart' in window)) return;
    let armedUntil = 0;
    const arm = (e) => {
      if (e.target instanceof HTMLInputElement && e.target.type === 'date') {
        armedUntil = Date.now() + 1200;
      }
    };
    const shield = (e) => {
      if (Date.now() > armedUntil) return;
      if (e.target !== document.activeElement) {
        e.stopPropagation();
        e.preventDefault();
      }
    };
    document.addEventListener('focusin', arm, true);
    document.addEventListener('mousedown', shield, true);
    document.addEventListener('click', shield, true);
    return () => {
      document.removeEventListener('focusin', arm, true);
      document.removeEventListener('mousedown', shield, true);
      document.removeEventListener('click', shield, true);
    };
  }, []);

  // Auto-reset primed task after 3 seconds
  useEffect(() => {
    if (primedTaskId) {
      const timer = setTimeout(() => {
        setPrimedTaskId(null);
      }, 3000);

      return () => clearTimeout(timer);
    }
  }, [primedTaskId]);

  // Task or sub-item whose text was just cleared: it kept its old text, and a
  // short note under it says so for a few seconds
  const [blankEditId, setBlankEditId] = useState(null);
  useEffect(() => {
    if (!blankEditId) return;
    const timer = setTimeout(() => setBlankEditId(null), 5000);
    return () => clearTimeout(timer);
  }, [blankEditId]);

  // Select a day and clear any bulk-mode state from the previous day
  const selectDay = (value) => {
    if (value !== selectedDay) {
      setBulkMode(false);
      setSelectedTasks([]);
      setShowBulkMoveOptions(false);
      setShowBulkRepeatOptions(false);
    }
    setSelectedDay(value);
  };

  // Close bulk action dropdowns when clicking outside
  useEffect(() => {
    const handleClickOutside = () => {
      // Never close while a native date picker is up — the stray click that
      // follows opening it would unmount the input and dismiss the picker
      if (isDatePickerActive()) return;
      setShowBulkMoveOptions(false);
      setShowBulkRepeatOptions(false);
    };

    if (showBulkMoveOptions || showBulkRepeatOptions) {
      // Add a small delay to prevent immediate closing when opening
      const timer = setTimeout(() => {
        document.addEventListener('click', handleClickOutside);
      }, 100);

      return () => {
        clearTimeout(timer);
        document.removeEventListener('click', handleClickOutside);
      };
    }
  }, [showBulkMoveOptions, showBulkRepeatOptions]);

  const getBackgroundColor = (index) => BG_THEMES[colorTheme][index];
  // Whether a card takes white text, or near-black in place of the usual greys
  const isDarkCard = (index) => cardInk(colorTheme, index) === 'white';
  const isStrongCard = (index) => cardInk(colorTheme, index) === 'strong';

  const getDateForDay = useCallback(
    (dayIndex) => {
      const date = new Date(currentDate);
      date.setHours(0, 0, 0, 0);
      date.setDate(date.getDate() + dayIndex);
      return date;
    },
    [currentDate]
  );

  // Clear bulk-mode UI state; passed to useTodos so bulk actions reset the
  // selection at the same point the optimistic update lands.
  const clearBulkSelection = () => {
    setBulkMode(false);
    setSelectedTasks([]);
  };

  const {
    tasks,
    isLoading,
    fetchError,
    setFetchError,
    fetchTodos,
    pendingCompletions,
    saveError,
    dismissSaveError,
    addTask: saveTask,
    toggleTask: toggleTaskCompletion,
    deleteTask,
    heldDelete,
    undoDelete,
    commitDelete,
    moveTask,
    reorderTasks,
    reorderSubItems,
    repeatTask,
    updateTaskText: saveTaskText,
    updateTaskUrl,
    updateTaskNotes,
    addSubItem: saveSubItem,
    toggleSubItem: toggleSubItemCompletion,
    deleteSubItem,
    updateSubItemText: saveSubItemText,
    updateSubItemNotes,
    bulkCompleteTasks: bulkComplete,
    bulkMoveTasks: bulkMove,
    bulkRepeatTasks: bulkRepeat,
    bulkDeleteTasks: bulkDelete,
  } = useTodos({ session, days, currentDate, isNavigating, getDateForDay, clearBulkSelection });
  const peopleData = usePeople(session);
  const workouts = useWorkouts(session);
  const workoutDone = workouts.loaded && isDone(workouts.byDay[getLocalDateString(new Date())]);
  const openPerson = useCallback((personId) => {
    setOpenPersonId(personId);
    setView('people');
    window.scrollTo(0, 0);
  }, []);
  // Back to the week: reminders set or removed in People are tasks, so reload
  const showTasks = () => {
    setView('tasks');
    setOpenPersonId(null);
    fetchTodos();
    window.scrollTo(0, 0);
  };
  const showPeople = () => {
    setOpenPersonId(null);
    setView('people');
    // A delete still waiting for Undo goes through first, or it would show there
    commitDelete().then(peopleData.reload); // tasks checked off since the last look count as contact
    window.scrollTo(0, 0);
  };
  const showWorkouts = () => {
    setView('workouts');
    workouts.reload(); // days logged on another device since the last look
    window.scrollTo(0, 0);
  };
  useEffect(() => {
    supabase.auth
      .getSession()
      .then(({ data: { session } }) => setSession(session))
      .finally(() => setAuthReady(true));

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, session) => {
      setSession(session);
    });

    return () => subscription.unsubscribe();
  }, []);

  // Resolve the task's date, then build the Google Calendar URL
  const openGoogleCalendar = (task, day) => {
    const dayIndex = days.indexOf(day);
    const taskDate = dayIndex >= 0 ? getDateForDay(dayIndex) : new Date();

    // For recurring instances, use the instance date
    if (task.instanceDate) {
      const [year, month, dayNum] = task.instanceDate.split('-');
      taskDate.setFullYear(parseInt(year), parseInt(month) - 1, parseInt(dayNum));
    }

    const url = createGoogleCalendarUrl(task, taskDate);
    window.open(url, '_blank', 'noopener,noreferrer');
  };
  const handleNavigation = async (direction) => {
    setIsNavigating(true);
    setBulkMode(false);
    setSelectedTasks([]);
    setShowBulkMoveOptions(false);
    setShowBulkRepeatOptions(false);
    const newDate = new Date(currentDate);
    newDate.setDate(currentDate.getDate() + direction);

    const newIndex = newDate.getDay();
    const newDays = [...DAY_NAMES.slice(newIndex), ...DAY_NAMES.slice(0, newIndex)];

    setCurrentDate(newDate);
    setDays(newDays);
    setSelectedDay(0);
    setExpandedTaskId(null);
    setPrimedTaskId(null);

    setTimeout(() => {
      setIsNavigating(false);
    }, 50);
  };

  const handleJumpToDate = (dateString) => {
    const [year, month, day] = dateString.split('-');
    const newDate = new Date(parseInt(year), parseInt(month) - 1, parseInt(day));
    newDate.setHours(0, 0, 0, 0);

    setIsNavigating(true);
    setBulkMode(false);
    setSelectedTasks([]);
    setShowBulkMoveOptions(false);
    setShowBulkRepeatOptions(false);

    const newIndex = newDate.getDay();
    const newDays = [...DAY_NAMES.slice(newIndex), ...DAY_NAMES.slice(0, newIndex)];

    setCurrentDate(newDate);
    setDays(newDays);
    setSelectedDay(0);
    setExpandedTaskId(null);
    setPrimedTaskId(null);

    setTimeout(() => {
      setIsNavigating(false);
    }, 50);
  };

  // If the tab sits open past midnight, jump to the new "today" when the
  // user comes back — but only if they were viewing the old today, so we
  // never yank them away from a week they navigated to deliberately.
  const lastKnownDateRef = useRef(getLocalDateString(new Date()));
  useEffect(() => {
    const checkDateRollover = () => {
      if (document.hidden) return;
      const realToday = getLocalDateString(new Date());
      if (realToday !== lastKnownDateRef.current) {
        const wasViewingToday = getLocalDateString(currentDate) === lastKnownDateRef.current;
        lastKnownDateRef.current = realToday;
        if (wasViewingToday) handleJumpToDate(realToday);
      }
    };

    document.addEventListener('visibilitychange', checkDateRollover);
    window.addEventListener('focus', checkDateRollover);
    return () => {
      document.removeEventListener('visibilitychange', checkDateRollover);
      window.removeEventListener('focus', checkDateRollover);
    };
  });

  // Toggle bulk mode
  const toggleBulkMode = () => {
    setBulkMode(!bulkMode);
    setSelectedTasks([]);
  };

  // Toggle task selection in bulk mode
  const toggleTaskSelection = (taskId) => {
    setSelectedTasks((prev) => {
      if (prev.includes(taskId)) {
        return prev.filter((id) => id !== taskId);
      } else {
        return [...prev, taskId];
      }
    });
  };

  // Select all tasks in current day
  const selectAllTasks = (day) => {
    const dayTasks = tasks[day]
      .filter((task) => !task.completed || expandedCompletedSections[day])
      .map((task) => task.id);
    setSelectedTasks(dayTasks);
  };

  // Deselect all tasks
  const deselectAllTasks = () => {
    setSelectedTasks([]);
  };

  // Thin wrappers: pass the current selection / input state into the hook
  // and reset the related UI state at the same points the old inline
  // implementations did.
  const bulkMoveTasks = (moveType, day) => bulkMove(selectedTasks, moveType, day);
  const bulkRepeatTasks = (frequency, day) => bulkRepeat(selectedTasks, frequency, day);
  const bulkDeleteTasks = (day) => bulkDelete(selectedTasks, day);
  const bulkCompleteTasks = (day) => bulkComplete(selectedTasks, day);

  // Resolves true when the task was saved. The add-task box clears itself
  // at once and puts the text back on false.
  const addTask = (text, day) => saveTask(text, day);

  const addSubItem = (parentTaskId, day, text) => {
    if (!text.trim() || text.trim().length > MAX_TASK_LENGTH) return;
    const parentTask = tasks[day].find(
      (t) => t.id === parentTaskId || t.originalId === parentTaskId
    );
    if (!parentTask) return;

    saveSubItem(parentTaskId, day, text);
    setAddingSubItemTo(null);
  };

  // Toggle sub-items expansion
  const toggleSubItems = (taskId) => {
    setExpandedSubItems((prev) => ({
      ...prev,
      [taskId]: !prev[taskId],
    }));
  };

  const toggleTask = (taskId, day) => {
    // Mobile double-click logic
    if (isMobile) {
      if (primedTaskId === taskId) {
        // Second click - complete the task
        setPrimedTaskId(null);
      } else {
        // First click - prime the task
        setPrimedTaskId(taskId);
        return; // Don't complete yet
      }
    }
    toggleTaskCompletion(taskId, day);
  };

  // Sub-items get the same two-tap confirm on mobile as tasks
  const toggleSubItem = (subItemId, day) => {
    if (isMobile) {
      if (primedTaskId === subItemId) {
        setPrimedTaskId(null);
      } else {
        setPrimedTaskId(subItemId);
        return;
      }
    }
    toggleSubItemCompletion(subItemId, day);
  };

  const updateTaskText = (taskId, day, newText) => {
    if (newText.trim().length > MAX_TASK_LENGTH) return; // stays open, with a note
    if (!newText.trim()) {
      setBlankEditId(taskId);
      setEditingTaskId(null);
      return;
    }
    saveTaskText(taskId, day, newText);
    setEditingTaskId(null);
  };

  const updateSubItemText = (subItemId, day, newText) => {
    if (newText.trim().length > MAX_TASK_LENGTH) return; // stays open, with a note
    if (!newText.trim()) {
      setBlankEditId(subItemId);
      setEditingSubItemId(null);
      return;
    }
    saveSubItemText(subItemId, day, newText);
    setEditingSubItemId(null);
  };
  const handleLogin = async () => {
    const { error } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: {
        queryParams: {
          prompt: 'select_account',
        },
        redirectTo: window.location.origin,
      },
    });
    if (error) logError('Error logging in:', error);
  };

  const handleLogout = async () => {
    log('Logout button clicked');
    try {
      await commitDelete(); // needs the sign-in
      // signOut clears its own session storage; don't wipe all of
      // localStorage — that would lose the theme preference too.
      // "local" ends this browser's sign-in only. The default ends every
      // sign-in the account has: other devices and Claude's connector too.
      await supabase.auth.signOut({ scope: 'local' });
      localStorage.removeItem(WEEK_CACHE_KEY); // saved copy of this user's week
      sessionStorage.removeItem('tabsView'); // the next sign-in starts on the tasks
      sessionStorage.removeItem('tabsOpenPerson');
      log('Logout completed');
    } catch (error) {
      logError('Error logging out:', error);
    } finally {
      window.location.replace('/');
    }
  };

  if (!session && !authReady) {
    return <div className="min-h-screen bg-gray-50" />;
  }

  if (!session) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center bg-gray-50">
        <div
          className={`w-80 p-8 mb-8 rounded-2xl ${getBackgroundColor(2)} bg-opacity-10 border-2 border-gray-200 shadow-lg`}
        >
          <h1 className="text-3xl font-bold text-center mb-2 text-gray-800">Welcome to tabs.day</h1>
          <p className="text-center text-gray-600 mb-8">Your to-do organizer</p>
          <button
            onClick={handleLogin}
            className="w-full flex items-center justify-center px-6 py-3 bg-white border border-gray-300 rounded-lg hover:bg-gray-50 transition-colors shadow-sm"
          >
            <img src="https://www.google.com/favicon.ico" alt="Google" className="w-5 h-5 mr-3" />
            <span className="text-gray-600 font-medium">Continue with Google</span>
          </button>
        </div>
      </div>
    );
  }

  const appCtx = {
    // task data
    tasks,
    // day selection / navigation
    selectedDay,
    selectDay,
    getDateForDay,
    handleJumpToDate,
    // theming
    getBackgroundColor,
    isDarkCard,
    isStrongCard,
    strongProgress: STRONG_PROGRESS[colorTheme],
    progressGradient: PROGRESS_GRADIENTS[colorTheme],
    // task item UI state
    expandedTaskId,
    setExpandedTaskId,
    isMobile,
    editingTaskId,
    setEditingTaskId,
    blankEditId,
    editingSubItemId,
    setEditingSubItemId,
    addingSubItemTo,
    setAddingSubItemTo,
    pendingCompletions,
    primedTaskId,
    setPrimedTaskId,
    expandedSubItems,
    expandedCompletedSections,
    setExpandedCompletedSections,
    // modals
    setCurrentNoteTask,
    setShowNoteModal,
    setCurrentUrlTask,
    setCurrentUrlDay,
    setShowUrlModal,
    // bulk mode
    bulkMode,
    toggleBulkMode,
    selectedTasks,
    toggleTaskSelection,
    selectAllTasks,
    deselectAllTasks,
    showBulkMoveOptions,
    setShowBulkMoveOptions,
    showBulkRepeatOptions,
    setShowBulkRepeatOptions,
    bulkCompleteTasks,
    bulkMoveTasks,
    bulkRepeatTasks,
    bulkDeleteTasks,
    // task mutations
    addTask,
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
    reorderTasks,
    reorderSubItems,
    deleteTask,
    // people linked to tasks (empty for accounts without the People screen)
    personNames: peopleData.personNames,
    openPerson,
  };

  return (
    <AppProvider value={appCtx}>
      <div className="min-h-screen bg-gray-50">
        <div className="fixed top-0 left-0 right-0 h-16 bg-gray-50 shadow-sm z-50">
          {isLoading && (
            <div className="absolute bottom-0 left-0 right-0 h-0.5 overflow-hidden bg-gray-200">
              <div
                className="h-full w-1/4 animate-loading-bar"
                style={{ background: PROGRESS_GRADIENTS[colorTheme] }}
              />
            </div>
          )}
          <div className="max-w-md mx-auto relative h-full flex items-center justify-between px-4">
            {view !== 'tasks' ? (
              <button
                onClick={showTasks}
                className="flex items-center gap-1 text-sm font-medium text-gray-500 hover:text-gray-700"
              >
                <ArrowLeft size={18} /> Tasks
              </button>
            ) : (
              <div className="flex items-center">
                <button
                  onClick={() => handleNavigation(-1)}
                  disabled={isNavigating}
                  className="text-gray-500 hover:text-gray-700 mr-2"
                >
                  <ArrowLeft size={20} />
                </button>
                <button
                  onClick={() => handleNavigation(1)}
                  disabled={isNavigating}
                  className="text-gray-500 hover:text-gray-700"
                >
                  <ArrowRight size={20} />
                </button>
                {/* Only shown when the first card is not today */}
                {getLocalDateString(currentDate) !== getLocalDateString(new Date()) && (
                  <button
                    onClick={() => handleJumpToDate(getLocalDateString(new Date()))}
                    disabled={isNavigating}
                    className="ml-3 flex items-center gap-1.5 text-xs font-medium text-gray-500 hover:text-gray-700"
                    title="Back to today"
                  >
                    <span
                      className="inline-block w-1.5 h-1.5 rounded-full"
                      style={{ background: PROGRESS_GRADIENTS[colorTheme] }}
                    />
                    Today
                  </button>
                )}
              </div>
            )}

            {/* Centred on its own so the Today button never nudges it */}
            <div className="absolute left-1/2 -translate-x-1/2 flex items-center gap-5">
              <ThemeSelector
                value={colorTheme}
                onChange={(value) => {
                  setColorTheme(value);
                  localStorage.setItem('todoTheme', value);
                }}
              />
            </div>

            <div className="flex items-center">
              {workouts.hasAccess && view === 'tasks' && (
                <button
                  onClick={showWorkouts}
                  className={`px-1 py-2 ${
                    workoutDone
                      ? 'text-emerald-600 hover:text-emerald-700'
                      : 'text-gray-500 hover:text-gray-700'
                  }`}
                  title={workoutDone ? 'Workouts (done today)' : 'Workouts'}
                  aria-label={workoutDone ? 'Workouts (done today)' : 'Workouts'}
                >
                  <Dumbbell size={20} />
                </button>
              )}
              {peopleData.hasAccess && view === 'tasks' && (
                <button
                  onClick={showPeople}
                  className="text-gray-500 hover:text-gray-700 px-1 py-2"
                  title="People"
                  aria-label="People"
                >
                  <Users size={20} />
                </button>
              )}
              <button
                onClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  handleLogout();
                }}
                className="text-gray-500 hover:text-gray-700 px-2 py-1 z-50 relative"
                style={{
                  touchAction: 'manipulation',
                  WebkitTapHighlightColor: 'rgba(0,0,0,0)',
                  WebkitTouchCallout: 'none',
                  cursor: 'pointer',
                }}
              >
                Sign Out
              </button>
            </div>
          </div>
        </div>

        {view === 'people' && peopleData.hasAccess ? (
          <div className="pt-20 px-4">
            <PeopleView
              peopleData={peopleData}
              colorTheme={colorTheme}
              openPersonId={openPersonId}
              setOpenPersonId={setOpenPersonId}
              onOpenDate={(dateString) => {
                handleJumpToDate(dateString);
                setView('tasks');
                setOpenPersonId(null);
                window.scrollTo(0, 0);
              }}
            />
          </div>
        ) : view === 'workouts' && workouts.hasAccess ? (
          <div className="pt-20 px-4">
            <WorkoutsView workouts={workouts} colorTheme={colorTheme} />
          </div>
        ) : (
          <div className="pt-16 px-4">
            <div className="max-w-md mx-auto rounded-3xl shadow-lg">
              <div className="divide-y divide-gray-200 overflow-visible">
                {days.map((day, index) => (
                  <DaySection key={day} day={day} index={index} />
                ))}
                <DaySection day="TASK_BANK" index={7} isTaskBank />
              </div>
            </div>
          </div>
        )}
        {heldDelete && (
          <div
            role="status"
            className="fixed bottom-4 left-1/2 -translate-x-1/2 z-50 w-[calc(100%-2rem)] max-w-md bg-gray-900 text-white rounded-xl shadow-lg pl-4 pr-1.5 py-1.5 flex items-center justify-between"
          >
            <span className="text-sm">Task deleted</span>
            <button
              onClick={undoDelete}
              className="h-11 px-4 text-sm font-semibold text-amber-300 hover:text-amber-200"
            >
              Undo
            </button>
          </div>
        )}
        {saveError && !fetchError && (
          <div
            className={`fixed ${heldDelete ? 'bottom-20' : 'bottom-4'} left-1/2 -translate-x-1/2 z-50 bg-red-50 border border-red-200 rounded-lg shadow-lg px-4 py-2 flex items-center gap-3`}
          >
            <span className="text-sm text-red-800">{saveError}</span>
            <button
              onClick={dismissSaveError}
              className="text-xs text-red-500 hover:text-red-700 px-1 rounded hover:bg-red-100"
            >
              Dismiss
            </button>
          </div>
        )}
        {fetchError && (
          <div
            className={`fixed ${heldDelete ? 'bottom-20' : 'bottom-4'} left-1/2 -translate-x-1/2 z-50 max-w-md w-[calc(100%-2rem)] bg-red-50 border border-red-200 rounded-lg shadow-lg p-3 flex items-start gap-3`}
          >
            <div className="flex-grow text-sm text-red-800">
              <div className="font-medium">Couldn&apos;t sync your tasks</div>
              <div className="text-red-600 text-xs mt-0.5 break-words">{fetchError}</div>
            </div>
            <div className="flex flex-col gap-1 flex-shrink-0">
              <button
                onClick={() => fetchTodos()}
                className="text-xs font-medium text-red-700 hover:text-red-900 px-2 py-1 rounded hover:bg-red-100"
              >
                Retry
              </button>
              <button
                onClick={() => setFetchError(null)}
                className="text-xs text-red-500 hover:text-red-700 px-2 py-1 rounded hover:bg-red-100"
              >
                Dismiss
              </button>
            </div>
          </div>
        )}
        {showNoteModal && (
          <NoteModal
            task={currentNoteTask}
            day={selectedDay === 'task_bank' ? 'TASK_BANK' : days[selectedDay]}
            updateTaskNotes={currentNoteTask?.isSubItem ? updateSubItemNotes : updateTaskNotes}
            onClose={() => {
              setShowNoteModal(false);
              setCurrentNoteTask(null);
            }}
          />
        )}
        {showUrlModal && (
          <UrlModal
            task={currentUrlTask}
            day={currentUrlDay}
            updateTaskUrl={updateTaskUrl}
            onClose={() => {
              setShowUrlModal(false);
              setCurrentUrlTask(null);
              setCurrentUrlDay(null);
            }}
          />
        )}
      </div>
    </AppProvider>
  );
}

export default App;

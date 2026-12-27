import { useState, useEffect } from 'react';
import { MAX_NOTES_LENGTH } from '../lib/constants';
import LengthNote from './LengthNote';

export default function NoteModal({ task, day, onClose, updateTaskNotes }) {
  const [localNote, setLocalNote] = useState(task?.notes || '');

  // Close on Escape
  useEffect(() => {
    const onKeyDown = (e) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  if (!task) return null;

  return (
    <div
      className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center p-4 z-50"
      onClick={(e) => {
        // Close when clicking the backdrop, not the dialog
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="bg-white rounded-lg shadow-xl max-w-md w-full p-6">
        <h3 className="text-lg font-semibold mb-1">Edit Note</h3>
        <p className="text-sm text-gray-500 mb-3 truncate">{task.text}</p>
        <textarea
          value={localNote}
          onChange={(e) => setLocalNote(e.target.value)}
          placeholder="Add your notes here..."
          className="w-full p-3 border border-gray-300 rounded-lg resize-none focus:outline-none focus:ring-2 focus:ring-blue-500"
          rows="6"
          autoFocus
        />
        <LengthNote text={localNote} max={MAX_NOTES_LENGTH} />
        <div className="flex justify-end gap-3 mt-4">
          <button onClick={onClose} className="px-4 py-2 text-gray-600 hover:text-gray-800">
            Cancel
          </button>
          <button
            disabled={localNote.length > MAX_NOTES_LENGTH}
            onClick={() => {
              updateTaskNotes(task.id, day, localNote);
              onClose();
            }}
            className="px-4 py-2 bg-blue-500 text-white rounded-lg hover:bg-blue-600 disabled:opacity-40"
          >
            Save
          </button>
        </div>
      </div>
    </div>
  );
}

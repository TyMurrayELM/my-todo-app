import { useState, useEffect } from 'react';
import { isValidUrl } from '../lib/utils';
import { parseLink } from '../lib/limits';

export default function UrlModal({ task, day, onClose, updateTaskUrl }) {
  const [localUrl, setLocalUrl] = useState(task?.url || '');
  // Why the last Save was refused; gone as soon as the text changes
  const [error, setError] = useState(null);

  // Close on Escape (the input handles its own Escape while focused)
  useEffect(() => {
    const onKeyDown = (e) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  if (!task) return null;

  const handleSave = () => {
    const link = parseLink(localUrl);
    if (link.error) {
      setError(link.error); // stay open, with the text still there to fix
      return;
    }
    // Emptying the box takes the link off, like Remove
    if (link.url || task.url) updateTaskUrl(task.id, day, link.url);
    onClose();
  };

  return (
    <div
      className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center p-4 z-50"
      onClick={(e) => {
        // Close when clicking the backdrop, not the dialog
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="bg-white rounded-lg shadow-xl max-w-md w-full p-6">
        <h3 className="text-lg font-semibold mb-4">{task.url ? 'Edit URL' : 'Add URL'}</h3>
        <input
          type="text"
          value={localUrl}
          onChange={(e) => {
            setLocalUrl(e.target.value);
            setError(null);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') handleSave();
            if (e.key === 'Escape') onClose();
          }}
          placeholder="example.com"
          aria-label="Web address"
          aria-invalid={!!error}
          className={`w-full p-3 border rounded-lg focus:outline-none focus:ring-2 ${
            error ? 'border-red-600 focus:ring-red-600' : 'border-gray-300 focus:ring-blue-500'
          }`}
          autoFocus
        />
        {error && (
          <p role="alert" className="text-red-600 text-sm mt-2">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-3 mt-4">
          {task.url && (
            <button
              onClick={() => {
                updateTaskUrl(task.id, day, '');
                onClose();
              }}
              className="px-4 py-2 text-red-500 hover:text-red-700 mr-auto"
            >
              Remove
            </button>
          )}
          {task.url && isValidUrl(task.url) && (
            <button
              onClick={() => {
                window.open(task.url, '_blank', 'noopener,noreferrer');
                onClose();
              }}
              className="px-4 py-2 bg-green-500 text-white rounded-lg hover:bg-green-600"
            >
              Open
            </button>
          )}
          <button onClick={onClose} className="px-4 py-2 text-gray-600 hover:text-gray-800">
            Cancel
          </button>
          <button
            onClick={handleSave}
            className="px-4 py-2 bg-blue-500 text-white rounded-lg hover:bg-blue-600"
          >
            Save
          </button>
        </div>
      </div>
    </div>
  );
}

import { MAX_TASK_LENGTH } from '../lib/constants';
import { charsOver } from '../lib/limits';

// Shown under a text box once its text is too long to save
export default function LengthNote({ text, max = MAX_TASK_LENGTH, onDark = false }) {
  const over = charsOver(text, max);
  if (!over) return null;
  return (
    <div
      role="status"
      className={`mt-1 flex justify-between gap-3 text-sm ${onDark ? 'text-white' : 'text-red-900'}`}
    >
      <span>
        Shorten by {over} {over === 1 ? 'character' : 'characters'} to save
      </span>
      <span>
        {max + over}/{max}
      </span>
    </div>
  );
}

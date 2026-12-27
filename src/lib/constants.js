// Security: Input length limits
export const MAX_TASK_LENGTH = 500;
export const MAX_NOTES_LENGTH = 2000;
export const MAX_URL_LENGTH = 2000;

export const BG_THEMES = {
  amber: [
    'bg-amber-100',
    'bg-amber-200',
    'bg-amber-300',
    'bg-amber-400',
    'bg-amber-500',
    'bg-amber-600',
    'bg-amber-700',
  ],
  blue: [
    'bg-blue-100',
    'bg-blue-200',
    'bg-blue-300',
    'bg-blue-400',
    'bg-blue-500',
    'bg-blue-600',
    'bg-blue-700',
  ],
  green: [
    'bg-green-100',
    'bg-green-200',
    'bg-green-300',
    'bg-green-400',
    'bg-green-500',
    'bg-green-600',
    'bg-green-700',
  ],
  purple: [
    'bg-purple-100',
    'bg-purple-200',
    'bg-purple-300',
    'bg-purple-400',
    'bg-purple-500',
    'bg-purple-600',
    'bg-purple-700',
  ],
  pink: [
    'bg-pink-100',
    'bg-pink-200',
    'bg-pink-300',
    'bg-pink-400',
    'bg-pink-500',
    'bg-pink-600',
    'bg-pink-700',
  ],
};

// First card index (0-6) that takes white text in each theme. White is hard to
// read on the 500 and 600 shades of amber and green, so those two cards take
// near-black there. Every piece of card text follows this (lib/cardInk.js).
export const DARK_FROM = { amber: 6, blue: 4, green: 6, purple: 4, pink: 4 };

// Progress bar fill on the near-black-text cards, where the theme gradient
// would vanish into the card
export const STRONG_PROGRESS = { amber: '#b45309', green: '#15803d' };

export const PROGRESS_GRADIENTS = {
  amber:
    'linear-gradient(to right, #fcd34d 0%, #fbbf24 20%, #f59e0b 40%, #d97706 60%, #b45309 80%, #92400e 100%)',
  blue: 'linear-gradient(to right, #93c5fd 0%, #60a5fa 20%, #3b82f6 40%, #2563eb 60%, #1d4ed8 80%, #1e3a8a 100%)',
  green:
    'linear-gradient(to right, #86efac 0%, #4ade80 20%, #22c55e 40%, #16a34a 60%, #15803d 80%, #14532d 100%)',
  purple:
    'linear-gradient(to right, #d8b4fe 0%, #c084fc 20%, #a855f7 40%, #9333ea 60%, #7e22ce 80%, #3b0764 100%)',
  pink: 'linear-gradient(to right, #fbcfe8 0%, #f9a8d4 20%, #ec4899 40%, #db2777 60%, #be185d 80%, #500724 100%)',
};

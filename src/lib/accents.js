// The People and Workouts screens take their accent from the colour theme
// picked in the header. The shades are set once as CSS variables on the
// screen's outer element (--pa-50 ... --pa-800) and its classes read them.
const ACCENTS = {
  amber: ['#fffbeb', '#fef3c7', '#fde68a', '#fbbf24', '#f59e0b', '#b45309', '#92400e'],
  blue: ['#eff6ff', '#dbeafe', '#bfdbfe', '#60a5fa', '#3b82f6', '#1d4ed8', '#1e40af'],
  green: ['#f0fdf4', '#dcfce7', '#bbf7d0', '#4ade80', '#22c55e', '#15803d', '#166534'],
  purple: ['#faf5ff', '#f3e8ff', '#e9d5ff', '#c084fc', '#a855f7', '#7e22ce', '#6b21a8'],
  pink: ['#fdf2f8', '#fce7f3', '#fbcfe8', '#f472b6', '#ec4899', '#be185d', '#9d174d'],
};
const ACCENT_SHADES = [50, 100, 200, 400, 500, 700, 800];
export const accentVars = (theme) =>
  Object.fromEntries(
    (ACCENTS[theme] || ACCENTS.amber).map((hex, i) => [`--pa-${ACCENT_SHADES[i]}`, hex])
  );

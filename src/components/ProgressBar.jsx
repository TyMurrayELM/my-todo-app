import { calculateProgress } from '../lib/utils';

export default function ProgressBar({ dayTasks, isDark, isStrong = false, gradient }) {
  const { percentage, completed, total } = calculateProgress(dayTasks);
  const isDarkBackground = isDark;

  if (total === 0) return null;

  return (
    <div className="mb-3">
      <div className="flex justify-between items-center mb-1">
        <span className={`text-xs ${isDarkBackground ? 'text-white/70' : 'text-gray-600'}`}>
          {completed}/{total} completed
        </span>
        <span
          className={`text-xs font-medium ${isDarkBackground ? 'text-white/70' : 'text-gray-600'}`}
        >
          {Math.round(percentage)}%
        </span>
      </div>
      <div
        className={`w-full h-2 rounded-full ${isDarkBackground ? 'bg-white/20' : isStrong ? 'bg-white/40' : 'bg-gray-200'} overflow-hidden`}
      >
        <div
          className="h-full transition-all duration-500 ease-out rounded-full"
          style={{
            width: `${percentage}%`,
            background: gradient,
            backgroundSize: percentage > 0 ? `${10000 / percentage}% 100%` : '100% 100%',
            backgroundPosition: 'left',
          }}
        />
      </div>
    </div>
  );
}

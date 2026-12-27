// RepeatMenu.jsx
import { Repeat, Calendar, Settings2 } from 'lucide-react';
import DropdownMenu from './DropdownMenu';
import CustomFrequencyPicker from './CustomFrequencyPicker';

// Used under each task, and in the card header for all selected tasks (`bulk`)
const RepeatMenu = ({ onSelect, onOpenChange, bulk = false }) => {
  const options = [
    {
      id: 'daily',
      label: 'Daily',
      icon: <Repeat size={14} />,
      subtitle: 'Every day',
    },
    {
      id: 'every-other-day',
      label: 'Every Other Day',
      icon: <Repeat size={14} />,
      subtitle: 'Every 2 days',
    },
    {
      id: 'weekdays',
      label: 'Weekdays',
      icon: <Calendar size={14} />,
      subtitle: 'Mon-Fri',
    },
    {
      id: 'weekly',
      label: 'Weekly',
      icon: <Calendar size={14} />,
      subtitle: 'Same day weekly',
    },
    {
      id: 'bi-weekly',
      label: 'Bi-weekly',
      icon: <Calendar size={14} />,
      subtitle: 'Every 2 weeks',
    },
    {
      id: 'monthly',
      label: 'Monthly',
      icon: <Calendar size={14} />,
      subtitle: 'Same day monthly',
    },
    {
      id: 'first-of-month',
      label: '1st of Month',
      icon: <Calendar size={14} />,
      subtitle: 'Every 1st',
    },
    {
      id: 'custom',
      label: 'Custom',
      icon: <Settings2 size={14} />,
      subtitle: 'Choose…',
      renderPanel: ({ onSelect: onPanelSelect, onBack }) => (
        <CustomFrequencyPicker onConfirm={onPanelSelect} onBack={onBack} />
      ),
    },
  ];

  return (
    <DropdownMenu
      triggerIcon={<Repeat size={bulk ? 20 : 16} />}
      triggerTitle={bulk ? 'Repeat selected' : 'Set repeat frequency'}
      compact={bulk}
      colorClass={bulk ? 'text-purple-500' : undefined}
      buttonClass="p-2"
      options={options}
      onSelect={onSelect}
      hoverClass={bulk ? 'hover:text-purple-600' : 'hover:text-green-500'}
      onOpenChange={onOpenChange}
    />
  );
};

export default RepeatMenu;

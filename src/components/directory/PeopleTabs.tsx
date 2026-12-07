import React from 'react';
import { NavLink } from 'react-router-dom';
import { useLanguage } from '../LanguageProvider';
import { cn } from '../../lib/utils';

/** The two People pages a Full-timer moves between: the roster and the
 *  Trainees by step table. Trainees see neither tab; their People is the roster. */
export const PeopleTabs: React.FC = () => {
  const { t } = useLanguage();
  const tabs = [
    { to: '/directory', label: t('directory.tab_everyone', 'Everyone') },
    { to: '/directory/trainees', label: t('directory.tab_trainees', 'Trainees by step') },
  ];
  return (
    <nav aria-label={t('directory.title')} className="mt-3 inline-flex rounded-[14px] bg-surface-variant p-1">
      {tabs.map((tab) => (
        <NavLink
          key={tab.to}
          to={tab.to}
          end
          className={({ isActive }) =>
            cn(
              'h-9 px-4 inline-flex items-center rounded-[10px] text-sm font-medium transition-colors',
              isActive ? 'bg-primary text-on-primary' : 'text-on-surface-variant hover:text-on-surface',
            )
          }
        >
          {tab.label}
        </NavLink>
      ))}
    </nav>
  );
};

export default PeopleTabs;

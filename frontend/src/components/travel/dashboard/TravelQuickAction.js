import React from 'react';
import { useNavigate } from 'react-router-dom';

import { t } from '../../../i18n/i18n';
import { travelToneClasses } from './travelDashboardConfig';

const TravelQuickAction = ({ action }) => {
  const Icon = action.icon;
  const tone = travelToneClasses[action.tone] || travelToneClasses.neutral;
  const navigate = useNavigate();
  const canOpen = Boolean(action.route && !action.disabled);

  return (
    <button
      type="button"
      disabled={action.disabled}
      aria-disabled={action.disabled}
      onClick={canOpen ? () => navigate(action.route) : undefined}
      title={action.disabled ? t('travel.dashboard.actions.unavailableHint') : t('travel.dashboard.actions.open')}
      data-travel-quick-action={action.key}
      className={`group relative min-h-[126px] w-full overflow-hidden rounded-lg border ${tone.borderClass} bg-gradient-to-br ${tone.surfaceClass} p-4 text-left shadow-sm transition duration-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-500 ${
        canOpen ? 'hover:-translate-y-0.5 hover:shadow-md' : 'disabled:cursor-not-allowed disabled:opacity-90'
      }`}
    >
      <span className={`absolute inset-x-0 top-0 h-1 bg-gradient-to-r ${tone.accentClass}`} />

      <span className="flex h-full flex-col justify-between gap-2 pt-1">
        <span className="flex items-start justify-end gap-3">
          {action.disabled && (
            <span className="mr-auto min-w-0 text-xs font-bold uppercase tracking-normal text-slate-500">
              {t('travel.dashboard.actions.comingSoon')}
            </span>
          )}
          <span className={`inline-flex h-12 w-12 flex-shrink-0 items-center justify-center rounded-lg text-lg shadow-sm ring-2 ${tone.iconClass}`}>
            <Icon aria-hidden="true" className="drop-shadow-sm" />
          </span>
        </span>

        <span className="min-w-0">
          <span className="block break-words text-2xl font-extrabold leading-tight text-slate-950">
            {t(action.labelKey)}
          </span>
          <span className={`mt-3 block h-1 w-12 rounded-full bg-gradient-to-r ${tone.accentClass}`} />
        </span>
      </span>
    </button>
  );
};

export default TravelQuickAction;

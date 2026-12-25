import React from 'react';
import { t } from '../i18n/i18n';

export default function BillNumberMode({ settings, onChange }) {
  return (
    <label className="flex flex-wrap items-center gap-2 text-sm">
      {t('book.mode')}
      <select className="border rounded p-1" value={settings.billNumberMode || 'system'}
        onChange={event => onChange(event.target.value)}>
        {['system', 'book', 'both'].map(mode => <option key={mode} value={mode}>{t('book.' + mode)}</option>)}
      </select>
    </label>
  );
}

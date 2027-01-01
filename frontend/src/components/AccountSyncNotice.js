import React from 'react';
import { t } from '../i18n/i18n';

// Says plainly when the displayed balances are not verified yet. It also prints, so a copy cannot pass as verified.
const AccountSyncNotice = ({ status, onRetry }) => {
  if (!['checking', 'stale'].includes(status)) return null;
  const stale = status === 'stale';

  return (
    <div
      role="status"
      className={`mb-2 flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-1.5 text-xs font-semibold ${
        stale ? 'border-amber-300 bg-amber-50 text-amber-800' : 'border-sky-200 bg-sky-50 text-sky-800'
      }`}
    >
      <span>{t(stale ? 'accounts.staleData' : 'accounts.checkingLatest')}</span>
      {stale && (
        <button type="button" onClick={onRetry} className="rounded-md border border-amber-400 bg-white px-2 py-1 font-bold print:hidden">
          {t('common.refresh')}
        </button>
      )}
    </div>
  );
};

export default AccountSyncNotice;

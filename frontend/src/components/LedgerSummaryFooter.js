import React from 'react';
import { t } from '../i18n/i18n';
import { formatMoneyDisplay } from '../utils/money';

const LedgerSummaryFooter = ({ moneyIn = 0, moneyOut = 0, closing = 0 }) => (
  <div className="screen-only shrink-0 overflow-x-auto rounded-b-lg border border-slate-200 bg-gradient-to-r from-slate-100 via-blue-50 to-slate-100 shadow-sm">
    <div className="grid min-w-[620px] grid-cols-[1fr_160px_160px_170px] items-stretch text-sm font-bold">
      <div className="flex items-center justify-end border-r border-slate-200 px-3 py-2 text-slate-700">
        {t('ledger.totals')}:
      </div>
      <div className="border-r border-slate-200 px-3 py-2 text-right text-emerald-700">
        {t('ledger.totalDebit')}: {formatMoneyDisplay(moneyIn)}
      </div>
      <div className="border-r border-slate-200 px-3 py-2 text-right text-rose-700">
        {t('ledger.totalCredit')}: {formatMoneyDisplay(moneyOut)}
      </div>
      <div className="px-3 py-2 text-right text-blue-700">
        {t('ledger.closing')}: {formatMoneyDisplay(closing)}
      </div>
    </div>
  </div>
);

export default LedgerSummaryFooter;

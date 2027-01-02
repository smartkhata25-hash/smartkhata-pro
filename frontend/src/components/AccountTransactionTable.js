import React, { useEffect, useMemo, useState } from 'react';
import { flushSync } from 'react-dom';
import { useLocation, useNavigate } from 'react-router-dom';
import { formatWeavingDate } from '../utils/weaving/dateDisplay';
import { FaFilePdf, FaPrint } from 'react-icons/fa';
import WindowedRows from './WindowedRows';
import { t } from '../i18n/i18n';
import { hasPermission } from '../utils/permissionHelper';
import { buildTravelRouteState } from '../utils/travelContext';
import { buildWeavingRouteState } from '../utils/weavingContext';
import { formatMoneyDisplay } from '../utils/money';
import { formatInstallmentsDisplayRef } from '../utils/installmentsDisplay';
import { formatDocumentReference, formatReferenceText } from '../utils/referenceDisplay';
import {
  formatBusinessDateForDisplay,
  getBusinessDateInputValue,
} from '../utils/localDateTime';
import {
  attachAccountRunningBalances,
  compareAccountTransactionsChronologically,
  getAccountOpeningBalance,
} from '../utils/accountRunningBalance';
import {
  resolveTransactionSource,
  TRANSACTION_SOURCE_REASONS,
} from '../utils/transactionSourceResolver';

const MOBILE_WIDTH = 768;
const MOBILE_PRINT_HOLD = 60 * 1000;

const getRowKey = (txn, index) =>
  `${txn._id || txn.referenceId || index}-${txn.accountId || ''}-${txn.lineIndex ?? ''}-${txn.date || ''}-${txn.time || ''}-${txn.debit || 0}-${txn.credit || 0}`;

// Mobile cards only: dd/mm/yy of the business date.
const formatCompactDate = (date) => {
  if (!date || Number.isNaN(new Date(date).getTime())) return '-';
  const [year, month, day] = getBusinessDateInputValue(date).split('-');
  return `${day}/${month}/${year.slice(-2)}`;
};

const AccountTransactionTable = ({
  transactions = [],
  accounts = [],
  selectedAccount = null,
  onAccountChange,
  isCashView = false,
  isBankView = false,
  isTravelScoped = false,
  isWeavingScoped = false,
  isInstallmentsScoped = false,
  transactionsAreOrdered = false,
}) => {
  const navigate = useNavigate();
  const location = useLocation();

  const accountFilters = new URLSearchParams(isTravelScoped ? location.search : '');
  const [searchText, setSearchText] = useState(accountFilters.get('accountSearch') || '');
  const [typeFilter, setTypeFilter] = useState(accountFilters.get('accountType') || 'all');
  const [quickPeriod, setQuickPeriod] = useState(accountFilters.get('accountPeriod') || 'all');
  const [startDate, setStartDate] = useState(accountFilters.get('accountFrom') || '');
  const [endDate, setEndDate] = useState(accountFilters.get('accountTo') || '');
  const [navigationFeedback, setNavigationFeedback] = useState(null);
  const [isMobile, setIsMobile] = useState(window.innerWidth < MOBILE_WIDTH);
  const [printing, setPrinting] = useState(false);

  // One cash account needs no account or payment-type label on every row; a combined list still names the account.
  const showSource = !isCashView || Boolean(selectedAccount?.isCombined);
  const showPaymentType = !isCashView;

  useEffect(() => {
    const handleResize = () => setIsMobile(window.innerWidth < MOBILE_WIDTH);
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  // The screen renders only nearby rows; print and PDF always receive the complete filtered list.
  useEffect(() => {
    let timer;
    const beforePrint = () => {
      clearTimeout(timer);
      flushSync(() => setPrinting(true));
    };
    const afterPrint = () => {
      // Mobile browsers may report the end before the preview has read the page.
      timer = setTimeout(() => setPrinting(false), window.innerWidth < MOBILE_WIDTH ? MOBILE_PRINT_HOLD : 0);
    };
    window.addEventListener('beforeprint', beforePrint);
    window.addEventListener('afterprint', afterPrint);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('beforeprint', beforePrint);
      window.removeEventListener('afterprint', afterPrint);
    };
  }, []);

  // Same module, same page: only the last part of the address changes. The selected account belongs to the page being
  // left, so it is not carried over.
  const openAccountView = (view) => {
    if (view === (isCashView ? 'cash' : 'bank')) return;
    const scope = new URLSearchParams(location.search).get('moduleScope');
    navigate(location.pathname.replace(/\/(cash|bank)$/, `/${view}`) + (scope ? `?moduleScope=${encodeURIComponent(scope)}` : ''));
  };

  const printTransactions = () => {
    flushSync(() => setPrinting(true));
    window.print();
  };

  const getSafeNumber = (value) => {
    const number = Number(value);
    return Number.isFinite(number) ? number : 0;
  };

  const formatMoney = formatMoneyDisplay;
  const displayMoney = (value) => `${isWeavingScoped ? 'Rs. ' : ''}${formatMoney(value)}`;
  const displayBillNo = (value) => formatDocumentReference(
    isInstallmentsScoped ? formatInstallmentsDisplayRef(value, 'reference') : value,
  );
  const displayDescription = (value) => formatReferenceText(value) || '-';
  const getAccountDisplayName = (account = {}) => {
    const name = String(account.name || '').trim();
    const code = String(account.code || '').trim();
    if (name && code && name.toLowerCase() === code.toLowerCase()) return name;

    const duplicatedParts = name.split(/\s*[·|]\s*/).filter(Boolean);
    if (
      duplicatedParts.length === 2 &&
      duplicatedParts[0].toLowerCase() === duplicatedParts[1].toLowerCase()
    ) {
      return duplicatedParts[0];
    }

    return name || code || '-';
  };

  const formatDateForInput = (date) => {
    return getBusinessDateInputValue(date);
  };

  const getTransactionDateKey = (date) => {
    if (!date) return '';

    const parsed = new Date(date);

    return Number.isNaN(parsed.getTime()) ? '' : getBusinessDateInputValue(date);
  };

  const handleQuickPeriodChange = (value) => {
    setQuickPeriod(value);

    const today = new Date();
    today.setHours(0, 0, 0, 0);

    let from = '';
    let to = '';

    if (value === 'today') {
      from = formatDateForInput(today);
      to = formatDateForInput(today);
    }

    if (value === 'thisWeek') {
      const dayNumber = today.getDay();
      const mondayDifference = dayNumber === 0 ? -6 : 1 - dayNumber;

      const firstDay = new Date(today);
      firstDay.setDate(today.getDate() + mondayDifference);

      from = formatDateForInput(firstDay);
      to = formatDateForInput(today);
    }

    if (value === 'thisMonth') {
      const firstDay = new Date(today.getFullYear(), today.getMonth(), 1);

      from = formatDateForInput(firstDay);
      to = formatDateForInput(today);
    }

    if (value === 'lastMonth') {
      const firstDay = new Date(today.getFullYear(), today.getMonth() - 1, 1);
      const lastDay = new Date(today.getFullYear(), today.getMonth(), 0);

      from = formatDateForInput(firstDay);
      to = formatDateForInput(lastDay);
    }

    if (value === 'thisYear') {
      const firstDay = new Date(today.getFullYear(), 0, 1);

      from = formatDateForInput(firstDay);
      to = formatDateForInput(today);
    }

    if (value === 'all') {
      from = '';
      to = '';
    }

    setStartDate(from);
    setEndDate(to);
  };

  const handleStartDateChange = (value) => {
    setStartDate(value);
    setQuickPeriod('custom');
  };

  const handleEndDateChange = (value) => {
    setEndDate(value);
    setQuickPeriod('custom');
  };

  const clearFilters = () => {
    setSearchText('');
    setTypeFilter('all');
    setQuickPeriod('all');
    setStartDate('');
    setEndDate('');
  };

  const transactionsWithBalances = useMemo(() => {
    if (!Array.isArray(transactions)) {
      return [];
    }

    if (transactionsAreOrdered) return transactions;

    if (transactions.every((transaction) => Number.isFinite(Number(transaction?.runningBalance)))) {
      return [...transactions].sort(compareAccountTransactionsChronologically);
    }

    return attachAccountRunningBalances(transactions, {
      closingBalance: selectedAccount?.balance,
      normalBalance: selectedAccount?.normalBalance || 'debit',
    });
  }, [selectedAccount?.balance, selectedAccount?.normalBalance, transactions, transactionsAreOrdered]);

  const datedTransactions = useMemo(() => transactionsWithBalances.map(transaction => ({
    transaction, dateKey: getTransactionDateKey(transaction.date),
  })), [transactionsWithBalances]);

  const { periodTransactions, prior } = useMemo(() => {
    const rows = [];
    let prior = null;
    for (const { transaction, dateKey } of datedTransactions) {
      if (startDate && dateKey && dateKey < startDate) prior = transaction;
      if (startDate && (!dateKey || dateKey < startDate)) continue;
      if (endDate && (!dateKey || dateKey > endDate)) continue;
      rows.push(transaction);
    }
    return { periodTransactions: rows, prior };
  }, [datedTransactions, endDate, startDate]);

  const filtered = useMemo(() => {
    let result = [...periodTransactions];

    const normalizedSearch = searchText.trim().toLowerCase();

    if (normalizedSearch) {
      result = result.filter((txn) => {
        const searchableText = [
          txn.description,
          txn.billNo,
          txn.counterpartyName,
          txn.accountName,
          txn.paymentType,
          txn.referenceType,
          txn.sourceType,
          txn.module,
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();

        return searchableText.includes(normalizedSearch);
      });
    }

    if (typeFilter === 'debit') {
      result = result.filter((txn) => getSafeNumber(txn.debit) > 0);
    }

    if (typeFilter === 'credit') {
      result = result.filter((txn) => getSafeNumber(txn.credit) > 0);
    }

    // Already chronological: filtering keeps the order of transactionsWithBalances.
    return result;
  }, [periodTransactions, searchText, typeFilter]);

  const summary = useMemo(() => {
    return filtered.reduce(
      (totals, txn) => {
        if (
          isInstallmentsScoped &&
          txn.originModule === 'installments_account_opening_balance'
        ) {
          return totals;
        }

        totals.moneyIn += getSafeNumber(txn.debit);
        totals.moneyOut += getSafeNumber(txn.credit);

        return totals;
      },
      {
        moneyIn: 0,
        moneyOut: 0,
      }
    );
  }, [filtered, isInstallmentsScoped]);

  // Date, time, bill number, received/paid and description, plus the optional labels.
  const leadingColumns = 5 + (showSource ? 1 : 0) + (showPaymentType ? 1 : 0);
  const normalBalance = selectedAccount?.normalBalance || 'debit';
  const balanceBeforeEmptyPeriod = prior
    ? getSafeNumber(prior.runningBalance)
    : getAccountOpeningBalance(transactionsWithBalances.slice(0, 1), normalBalance);
  const periodOpeningBalance = periodTransactions.length
    ? getAccountOpeningBalance(periodTransactions.slice(0, 1), normalBalance)
    : balanceBeforeEmptyPeriod;
  const periodClosingBalance = periodTransactions.length
    ? getSafeNumber(periodTransactions[periodTransactions.length - 1]?.runningBalance)
    : periodOpeningBalance;

  const isInstallmentsCashAccount = isCashView || isBankView || ['cash', 'bank', 'online', 'cheque'].includes(String(selectedAccount?.category || '').toLowerCase());
  const isCreditNormalAccount = selectedAccount?.normalBalance === 'credit';
  const netMovement = isInstallmentsScoped && !isInstallmentsCashAccount && isCreditNormalAccount
    ? summary.moneyOut - summary.moneyIn
    : summary.moneyIn - summary.moneyOut;
  const installmentsDebitLabel = isInstallmentsCashAccount ? t('installments.moneyIn') : t(isCreditNormalAccount ? 'installments.nonCashDecrease' : 'installments.nonCashIncrease');
  const installmentsCreditLabel = isInstallmentsCashAccount ? t('installments.moneyOut') : t(isCreditNormalAccount ? 'installments.nonCashIncrease' : 'installments.nonCashDecrease');
  const moneyInLabel = isInstallmentsScoped && !isInstallmentsCashAccount
    ? installmentsDebitLabel
    : t('accounts.moneyIn');

  const moneyOutLabel = isInstallmentsScoped && !isInstallmentsCashAccount
    ? installmentsCreditLabel
    : t('accounts.moneyOut');

  const netMovementLabel = isInstallmentsScoped ? t('installments.netMovement') : isTravelScoped ? t('travel.accounts.travelNetMovement') : 'Cash In Hand';
  const openingBalance = getSafeNumber(selectedAccount?.manualOpeningBalance);

  const travelActivityBalance = getSafeNumber(selectedAccount?.balance);

  const currentModule = isInstallmentsScoped
    ? 'installments'
    : isWeavingScoped
      ? 'weaving'
      : isTravelScoped
        ? 'travel'
        : 'trading';

  const resolveTransaction = (txn) =>
    resolveTransactionSource(currentModule === 'travel' ? { ...txn, accountId: txn.accountId || selectedAccount?._id } : txn, { currentModule, permissionChecker: hasPermission });

  const getTransactionRoute = (txn) => resolveTransaction(txn).route || null;

  const buildTravelAccountReturn = () => {
    const params = new URLSearchParams(location.search);
    if (/^[a-f0-9]{24}$/i.test(selectedAccount?._id || '')) params.set('accountId', selectedAccount._id);
    for (const [key, value] of Object.entries({ accountSearch: searchText, accountType: typeFilter, accountPeriod: quickPeriod, accountFrom: startDate, accountTo: endDate })) {
      if (value && value !== 'all') params.set(key, value); else params.delete(key);
    }
    return location.pathname + (params.size ? '?' + params.toString() : '');
  };
  const handleTransactionClick = (txn) => {
    const resolution = resolveTransaction(txn);
    const route = resolution.route;

    if (route) {
      if (resolution.manualType) {
        const params = new URLSearchParams(location.search);
        if (/^[a-f0-9]{24}$/i.test(selectedAccount?._id || '')) params.set('accountId', selectedAccount._id);
        const returnTo = currentModule === 'travel' ? buildTravelAccountReturn() : location.pathname + (params.size ? '?' + params.toString() : '');
        const context = route.startsWith('/weaving/') ? buildWeavingRouteState(returnTo)
          : route.startsWith('/travel/') ? buildTravelRouteState(returnTo) : {};
        navigate(route, { state: { ...context, manualReturnTo: returnTo } });
      } else {
        const returnTo = currentModule === 'travel' ? buildTravelAccountReturn() : location.pathname + location.search;
        const context = currentModule === 'weaving'
          ? buildWeavingRouteState(returnTo)
          : currentModule === 'travel'
            ? buildTravelRouteState(returnTo)
            : {};
        navigate(route, { state: context });
      }
      return;
    }

    setNavigationFeedback(resolution);
  };

  const renderClickableAmount = (txn, amount, moneyType) => {
    const safeAmount = getSafeNumber(amount);

    if (safeAmount <= 0) {
      return '-';
    }

    const route = getTransactionRoute(txn);

    return (
      <span
        title={route ? 'Open related entry' : undefined}
        className={`font-semibold ${route ? 'underline underline-offset-2' : ''} ${
          moneyType === 'in' ? 'text-emerald-700' : 'text-rose-700'
        }`}
      >
        {displayMoney(safeAmount)}
      </span>
    );
  };

  const getBalanceTextClass = (value) => {
    const balance = getSafeNumber(value);
    if (balance > 0) return 'text-blue-700';
    if (balance < 0) return 'text-red-600';
    return 'text-slate-500';
  };

  const renderMobileTransactionCard = (txn, index) => {
    const resolution = resolveTransaction(txn);
    const isClickable = Boolean(resolution.route || resolution.reason);
    const billNo = displayBillNo(txn.billNo);
    const description = displayDescription(txn.description);
    const name = txn.counterpartyName || '';
    const title = !name || description.toLowerCase().includes(name.toLowerCase())
      ? description
      : description === '-' ? name : `${description} — ${name}`;
    const badges = [
      showSource && selectedAccount?.isCombined ? txn.accountName : '',
      showPaymentType && txn.paymentType !== '-' ? txn.paymentType : '',
    ].filter(Boolean);

    return (
      <div key={getRowKey(txn, index)} className="pb-2">
      <article
        onClick={() => {
          if (isClickable) {
            handleTransactionClick(txn);
          }
        }}
        className={`w-full min-w-0 overflow-hidden rounded-xl border border-slate-200 bg-gradient-to-br from-white via-white to-slate-50 p-2.5 shadow-sm ${
          isClickable ? 'cursor-pointer transition active:bg-blue-50' : ''
        }`}
      >
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
          {billNo && (
            <p className="min-w-0 break-words text-sm font-extrabold leading-5 text-slate-950">{billNo}</p>
          )}
          {badges.map((badge) => (
            <span key={badge} className="min-w-0 break-words rounded-full border border-slate-200 bg-white px-2 py-0.5 text-[10px] font-bold text-slate-700">
              {badge}
            </span>
          ))}
          <p className="ml-auto shrink-0 text-[11px] font-semibold text-slate-500">
            {formatCompactDate(txn.date)}
            {txn.time ? ` - ${txn.time}` : ''}
          </p>
        </div>

        <p className="mt-1 break-words text-[13px] font-semibold leading-5 text-slate-700">{title}</p>

        <div className="mt-2 grid min-w-0 grid-cols-3 gap-1.5">
          <div className="min-w-0 rounded-lg border border-emerald-100 bg-gradient-to-br from-emerald-50 to-green-100/70 px-1.5 py-1">
            <p className="break-words text-[9px] font-extrabold uppercase leading-4 text-emerald-700">
              {moneyInLabel}
            </p>

            <p className="break-words text-[clamp(11px,3.5vw,14px)] font-extrabold leading-5 text-emerald-700">
              {getSafeNumber(txn.debit) > 0 ? displayMoney(txn.debit) : '-'}
            </p>
          </div>

          <div className="min-w-0 rounded-lg border border-rose-100 bg-gradient-to-br from-rose-50 to-red-100/70 px-1.5 py-1">
            <p className="break-words text-[9px] font-extrabold uppercase leading-4 text-rose-700">
              {moneyOutLabel}
            </p>

            <p className="break-words text-[clamp(11px,3.5vw,14px)] font-extrabold leading-5 text-rose-700">
              {getSafeNumber(txn.credit) > 0 ? displayMoney(txn.credit) : '-'}
            </p>
          </div>

          <div className="min-w-0 rounded-lg border border-blue-100 bg-gradient-to-br from-blue-50 to-slate-100/70 px-1.5 py-1">
            <p className="break-words text-[9px] font-extrabold uppercase leading-4 text-blue-700">
              {t('accounts.balance')}
            </p>

            <p className={`break-words text-[clamp(11px,3.5vw,14px)] font-extrabold leading-5 ${getBalanceTextClass(txn.runningBalance)}`}>
              {displayMoney(txn.runningBalance)}
            </p>
          </div>
        </div>
      </article>
      </div>
    );
  };

  const renderDesktopRow = (txn, index) => {
    const resolution = resolveTransaction(txn);
    const isClickable = Boolean(resolution.route || resolution.reason);

    return (
      <tr
        key={getRowKey(txn, index)}
        onClick={() => {
          if (isClickable) {
            handleTransactionClick(txn);
          }
        }}
        onKeyDown={(event) => {
          if (isClickable && (event.key === 'Enter' || event.key === ' ')) {
            event.preventDefault();
            handleTransactionClick(txn);
          }
        }}
        tabIndex={isClickable ? 0 : undefined}
        role={isClickable ? 'button' : undefined}
        title={isClickable ? 'Open related entry' : undefined}
        className={`border-b border-slate-200 transition ${
          index % 2 === 0 ? 'bg-white' : 'bg-slate-50/70'
        } ${
          isClickable
            ? 'cursor-pointer hover:bg-blue-50 focus:bg-blue-50 focus:outline-none'
            : 'hover:bg-sky-50/60'
        }`}
      >
        <td className={`${cellClass} whitespace-nowrap`}>
          {isWeavingScoped ? formatWeavingDate(txn.date) : formatBusinessDateForDisplay(txn.date)}
        </td>

        <td className={cellClass}>{txn.time || '-'}</td>

        <td className={cellClass}>
          <span
            className={
              isClickable && txn.billNo
                ? 'font-semibold text-blue-700 underline underline-offset-2'
                : ''
            }
          >
            {displayBillNo(txn.billNo) || '-'}
          </span>
        </td>

        {showSource && <td className={cellClass}>{txn.accountName || '-'}</td>}

        {showPaymentType && <td className={cellClass}>
          <span className="inline-flex rounded-full border border-slate-200 bg-slate-100 px-2 py-1 text-xs font-semibold text-slate-700">
            {txn.paymentType || '-'}
          </span>
        </td>}

        <td className={`${cellClass} font-semibold`}>{txn.counterpartyName || '-'}</td>

        <td className={cellClass}>{displayDescription(txn.description)}</td>

        <td className={`${cellClass} whitespace-nowrap ${moneyAlignClass}`}>
          {renderClickableAmount(txn, txn.debit, 'in')}
        </td>

        <td className={`${cellClass} whitespace-nowrap ${moneyAlignClass}`}>
          {renderClickableAmount(txn, txn.credit, 'out')}
        </td>

        <td className={`${cellClass} whitespace-nowrap ${moneyAlignClass} font-extrabold ${getBalanceTextClass(txn.runningBalance)}`}>
          {displayMoney(txn.runningBalance)}
        </td>
      </tr>
    );
  };

  const accountInfoCardClass = isTravelScoped
    ? 'flex min-h-[82px] flex-col justify-center gap-1.5 rounded-xl border border-cyan-200 bg-gradient-to-br from-white via-cyan-50/60 to-sky-50 px-4 py-2.5 shadow-sm'
    : 'flex min-h-[82px] flex-col justify-center gap-1.5 rounded-xl border border-blue-200 bg-gradient-to-br from-white via-blue-50/50 to-indigo-50 px-4 py-2.5 shadow-sm';

  const moneyInCardClass =
    'flex min-h-[82px] flex-col justify-center rounded-xl border border-emerald-200 bg-gradient-to-br from-emerald-50 via-green-50 to-emerald-100/70 px-3 py-2.5 shadow-sm';

  const moneyOutCardClass =
    'flex min-h-[82px] flex-col justify-center rounded-xl border border-rose-200 bg-gradient-to-br from-rose-50 via-red-50 to-rose-100/70 px-3 py-2.5 shadow-sm';

  const netMovementCardClass = `flex min-h-[82px] flex-col justify-center rounded-xl border px-3 py-2.5 shadow-sm ${
    netMovement >= 0
      ? 'border-blue-200 bg-gradient-to-br from-blue-50 via-sky-50 to-indigo-100/70'
      : 'border-orange-200 bg-gradient-to-br from-orange-50 via-amber-50 to-yellow-100/70'
  }`;

  return (
    <div className="min-w-0 space-y-2 md:flex md:h-full md:min-h-0 md:flex-1 md:flex-col md:space-y-0 md:gap-2 md:overflow-hidden print:block print:h-auto print:overflow-visible">
      {/* ================= SUMMARY ================= */}
      <div className="grid min-w-0 grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-[300px_minmax(0,1fr)]">
        <div className={accountInfoCardClass}>
          <div className="flex min-w-0 items-center gap-2">
          {accounts.length > 1 ? (
            <select
              className="h-9 w-full min-w-0 flex-1 rounded-lg border border-cyan-200 bg-white px-3 text-sm font-semibold leading-normal text-slate-800 outline-none shadow-sm focus:border-cyan-400 focus:ring-2 focus:ring-cyan-100"
              value={selectedAccount?._id || ''}
              onChange={onAccountChange}
            >
              {accounts.map((account) => (
                <option key={account._id} value={account._id}>
                  {getAccountDisplayName(account)}
                </option>
              ))}
            </select>
          ) : (
            <div className="min-w-0 flex-1 break-words text-sm font-extrabold text-slate-900">
              {getAccountDisplayName(selectedAccount)}
            </div>
          )}
          {(isCashView || isBankView) && (
            <div className="flex shrink-0 gap-1 print:hidden">
              {[['cash', 'Cash', isCashView], ['bank', 'Bank', isBankView]].map(([view, label, active]) => (
                <button
                  key={view}
                  type="button"
                  onClick={() => openAccountView(view)}
                  aria-current={active ? 'page' : undefined}
                  className={`h-8 whitespace-nowrap rounded-lg border px-2.5 text-xs font-bold shadow-sm transition ${
                    active
                      ? 'border-blue-600 bg-blue-600 text-white'
                      : 'border-blue-200 bg-blue-50 text-blue-700 hover:bg-blue-100'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          )}
          </div>

          {selectedAccount ? (
            isTravelScoped ? (
              <div
                className={`break-words text-lg font-extrabold ${
                  travelActivityBalance >= 0 ? 'text-blue-700' : 'text-red-600'
                }`}
              >
                Balance {displayMoney(travelActivityBalance)}
              </div>
            ) : isInstallmentsScoped ? (
              <div>
                <div className="text-[10px] font-bold uppercase tracking-wide text-slate-500">
                  {t('installments.accounts.scopedBalance')}
                </div>
                <div
                  className={`break-words text-lg font-extrabold ${
                    Number(selectedAccount.balance || 0) >= 0 ? 'text-blue-700' : 'text-red-600'
                  }`}
                >
                  {displayMoney(selectedAccount.balance)}
                </div>
                <div className="text-[10px] font-semibold text-slate-500">
                  {t('accounts.openingBalance')}: {displayMoney(openingBalance)}
                </div>
              </div>
            ) : (
              <div
                className={`break-words text-lg font-extrabold ${
                  Number(selectedAccount.balance || 0) >= 0 ? 'text-blue-700' : 'text-red-600'
                }`}
              >
                Balance {displayMoney(selectedAccount.balance)}
              </div>
            )
          ) : (
            <div className="text-xs text-slate-500">No account selected</div>
          )}
        </div>

        <div className="grid min-w-0 grid-cols-1 gap-2 sm:col-span-2 sm:grid-cols-3 xl:col-span-1">
          <div className={moneyInCardClass}>
            <div className="flex items-center justify-between gap-2">
              <span className="min-w-0 text-xs font-bold text-emerald-800 sm:text-sm">
                {moneyInLabel}
              </span>

              <span className="shrink-0 text-base">📥</span>
            </div>

            <div className="mt-1 break-words text-xl font-extrabold text-emerald-700">
              {displayMoney(summary.moneyIn)}
            </div>
          </div>

          <div className={moneyOutCardClass}>
            <div className="flex items-center justify-between gap-2">
              <span className="min-w-0 text-xs font-bold text-rose-800 sm:text-sm">
                {moneyOutLabel}
              </span>

              <span className="shrink-0 text-base">📤</span>
            </div>

            <div className="mt-1 break-words text-xl font-extrabold text-rose-700">
              {displayMoney(summary.moneyOut)}
            </div>
          </div>

          <div className={netMovementCardClass}>
            <div className="flex items-center justify-between gap-2">
              <span
                className={`min-w-0 text-xs font-bold sm:text-sm ${
                  netMovement >= 0 ? 'text-blue-800' : 'text-orange-800'
                }`}
              >
                {netMovementLabel}
              </span>

              <span className="shrink-0 text-base">💰</span>
            </div>

            <div
              className={`mt-1 break-words text-xl font-extrabold ${
                netMovement >= 0 ? 'text-blue-700' : 'text-orange-700'
              }`}
            >
              {displayMoney(netMovement)}
            </div>
          </div>
        </div>
      </div>

      {/* ================= FILTERS ================= */}
      <div className="min-w-0 rounded-xl border border-sky-200 bg-gradient-to-r from-slate-50 via-sky-50/70 to-cyan-50/70 p-2 shadow-sm print:hidden">
        {/* MOBILE — Compact 2 Row Filters */}
        <div className="space-y-1.5 md:hidden">
          <input
            type="text"
            placeholder={t('ledger.search')}
            value={searchText}
            onChange={(e) => setSearchText(e.target.value)}
            className="h-9 w-full min-w-0 rounded-lg border border-sky-200 bg-white/95 px-3 text-sm font-medium text-slate-700 outline-none shadow-sm placeholder:text-slate-400 focus:border-blue-400 focus:ring-2 focus:ring-blue-100"
          />

          <div className="grid min-w-0 grid-cols-5 gap-1.5">
            <select
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value)}
              className="col-span-3 h-9 min-w-0 rounded-lg border border-violet-200 bg-gradient-to-r from-white to-violet-50 px-2 text-xs font-semibold leading-normal text-slate-700 outline-none shadow-sm focus:border-violet-400 focus:ring-2 focus:ring-violet-100"
            >
              <option value="all">{t('ledger.all')}</option>
              <option value="debit">{moneyInLabel}</option>
              <option value="credit">{moneyOutLabel}</option>
            </select>

            <select
              value={quickPeriod}
              onChange={(e) => handleQuickPeriodChange(e.target.value)}
              className="col-span-2 h-9 min-w-0 rounded-lg border border-indigo-200 bg-gradient-to-r from-white to-indigo-50 px-2 text-xs font-semibold leading-normal text-slate-700 outline-none shadow-sm focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100"
            >
              <option value="all">All Time</option>
              <option value="today">Today</option>
              <option value="thisWeek">This Week</option>
              <option value="thisMonth">This Month</option>
              <option value="lastMonth">Last Month</option>
              <option value="thisYear">This Year</option>
              <option value="custom">Custom</option>
            </select>

            {/* FROM DATE */}
            <label
              title={startDate ? `From: ${startDate}` : 'From Date'}
              className={`relative flex h-9 w-9 cursor-pointer items-center justify-center rounded-lg border shadow-sm transition ${
                startDate
                  ? 'border-emerald-400 bg-gradient-to-br from-emerald-400 to-green-600 text-white'
                  : 'border-emerald-200 bg-gradient-to-br from-emerald-50 to-green-100 text-emerald-700'
              }`}
            >
              <span className="pointer-events-none text-base">📅</span>

              <input
                type="date"
                value={startDate}
                onChange={(e) => handleStartDateChange(e.target.value)}
                className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
                aria-label="From Date"
              />
            </label>

            {/* TO DATE */}
            <label
              title={endDate ? `To: ${endDate}` : 'To Date'}
              className={`relative flex h-9 w-9 cursor-pointer items-center justify-center rounded-lg border shadow-sm transition ${
                endDate
                  ? 'border-amber-400 bg-gradient-to-br from-amber-400 to-orange-500 text-white'
                  : 'border-amber-200 bg-gradient-to-br from-amber-50 to-orange-100 text-amber-700'
              }`}
            >
              <span className="pointer-events-none text-base">📆</span>

              <input
                type="date"
                value={endDate}
                min={startDate || undefined}
                onChange={(e) => handleEndDateChange(e.target.value)}
                className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
                aria-label="To Date"
              />
            </label>

            <button
              type="button"
              onClick={printTransactions}
              title={t('common.print')}
              aria-label={t('common.print')}
              className="flex h-9 w-full items-center justify-center rounded-lg border border-indigo-600 bg-gradient-to-br from-indigo-500 to-indigo-700 text-sm text-white shadow-sm transition active:scale-95"
            >
              <FaPrint aria-hidden="true" />
            </button>

            <button
              type="button"
              onClick={printTransactions}
              title={t('common.pdf')}
              aria-label={t('common.pdf')}
              className="flex h-9 w-full items-center justify-center rounded-lg border border-rose-600 bg-gradient-to-br from-rose-500 to-red-700 text-sm text-white shadow-sm transition active:scale-95"
            >
              <FaFilePdf aria-hidden="true" />
            </button>

            {/* CLEAR */}
            <button
              type="button"
              onClick={clearFilters}
              title="Clear Filters"
              aria-label="Clear Filters"
              className="flex h-9 w-full items-center justify-center rounded-lg border border-slate-700 bg-gradient-to-br from-slate-700 to-slate-950 text-sm text-white shadow-sm transition active:scale-95"
            >
              🧹
            </button>
          </div>
        </div>

        {/* TABLET / DESKTOP — KEEP EXISTING LAYOUT */}
        <div className="hidden min-w-0 md:grid md:grid-cols-2 md:gap-2 lg:grid-cols-[minmax(150px,2fr)_minmax(90px,1fr)_minmax(100px,1fr)_minmax(110px,1fr)_minmax(110px,1fr)_40px_40px_40px]">
          <input
            type="text"
            placeholder={t('ledger.search')}
            value={searchText}
            onChange={(e) => setSearchText(e.target.value)}
            className="h-10 min-w-0 rounded-lg border border-sky-200 bg-white/95 px-3 text-sm font-medium text-slate-700 outline-none shadow-sm transition placeholder:text-slate-400 focus:border-blue-400 focus:ring-2 focus:ring-blue-100"
          />

          <select
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value)}
            className="h-10 min-w-0 rounded-lg border border-violet-200 bg-gradient-to-r from-white to-violet-50 px-3 text-sm font-semibold leading-normal text-slate-700 outline-none shadow-sm focus:border-violet-400 focus:ring-2 focus:ring-violet-100"
          >
            <option value="all">{t('ledger.all')}</option>
              <option value="debit">{moneyInLabel}</option>
              <option value="credit">{moneyOutLabel}</option>
          </select>

          <select
            value={quickPeriod}
            onChange={(e) => handleQuickPeriodChange(e.target.value)}
            className="h-10 min-w-0 rounded-lg border border-indigo-200 bg-gradient-to-r from-white to-indigo-50 px-3 text-sm font-semibold leading-normal text-slate-700 outline-none shadow-sm focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100"
          >
            <option value="all">All Time</option>
            <option value="today">Today</option>
            <option value="thisWeek">This Week</option>
            <option value="thisMonth">This Month</option>
            <option value="lastMonth">Last Month</option>
            <option value="thisYear">This Year</option>
            <option value="custom">Custom Dates</option>
          </select>

          <input
            type="date"
            value={startDate}
            onChange={(e) => handleStartDateChange(e.target.value)}
            className="block h-10 w-full min-w-0 rounded-lg border border-emerald-200 bg-gradient-to-r from-white to-emerald-50 px-2.5 text-sm font-medium text-slate-700 outline-none shadow-sm focus:border-emerald-400 focus:ring-2 focus:ring-emerald-100"
            title="From Date"
          />

          <input
            type="date"
            value={endDate}
            min={startDate || undefined}
            onChange={(e) => handleEndDateChange(e.target.value)}
            className="block h-10 w-full min-w-0 rounded-lg border border-amber-200 bg-gradient-to-r from-white to-amber-50 px-2.5 text-sm font-medium text-slate-700 outline-none shadow-sm focus:border-amber-400 focus:ring-2 focus:ring-amber-100"
            title="To Date"
          />

          <button
            type="button"
            onClick={printTransactions}
            title={t('common.print')}
            aria-label={t('common.print')}
            className="flex h-10 w-10 items-center justify-center rounded-lg border border-indigo-600 bg-gradient-to-br from-indigo-500 to-indigo-700 text-base text-white shadow-sm transition hover:-translate-y-0.5 hover:shadow-md"
          >
            <FaPrint aria-hidden="true" />
          </button>

          <button
            type="button"
            onClick={printTransactions}
            title={t('common.pdf')}
            aria-label={t('common.pdf')}
            className="flex h-10 w-10 items-center justify-center rounded-lg border border-rose-600 bg-gradient-to-br from-rose-500 to-red-700 text-base text-white shadow-sm transition hover:-translate-y-0.5 hover:shadow-md"
          >
            <FaFilePdf aria-hidden="true" />
          </button>

          <button
            type="button"
            onClick={clearFilters}
            title="Clear Filters"
            aria-label="Clear Filters"
            className="flex h-10 w-10 items-center justify-center rounded-lg border border-slate-700 bg-gradient-to-br from-slate-700 to-slate-900 text-base text-white shadow-sm transition hover:-translate-y-0.5 hover:shadow-md"
          >
            🧹
          </button>
        </div>
      </div>

      <div className="hidden min-w-0 items-center justify-between gap-2 text-xs font-bold print:flex">
        <span className={getBalanceTextClass(periodOpeningBalance)}>
          {t('accounts.periodOpeningBalance')}: {displayMoney(periodOpeningBalance)}
        </span>
        <span className={getBalanceTextClass(periodClosingBalance)}>
          {t('accounts.periodClosingBalance')}: {displayMoney(periodClosingBalance)}
        </span>
      </div>

      {/* ================= TRANSACTIONS ================= */}
      {filtered.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-gradient-to-br from-slate-50 to-white py-8 text-center text-sm text-slate-500 md:flex md:min-h-0 md:flex-1 md:items-center md:justify-center">
          {t('ledger.noTransactions')}
        </div>
      ) : (
        <>
          {/* ================= DESKTOP TABLE ================= */}
          {(!isMobile || printing) && <div className="hidden min-h-0 min-w-0 flex-1 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm md:flex md:flex-col print:block print:h-auto print:overflow-visible">
            <div className="min-h-0 flex-1 overflow-auto print:h-auto print:overflow-visible">
              <table className={`w-full table-fixed border-collapse text-sm print:min-w-0 print:text-[9px] ${showSource ? 'min-w-[1280px]' : 'min-w-[1080px]'}`}>
                <colgroup>
                  {(showSource
                    ? ['9%', '6%', '9%', '11%', ...(showPaymentType ? ['8%'] : []), '14%', null, '9.5%', '9.5%', '10%']
                    : ['10.5%', '7%', '10%', '19%', null, '11%', '11%', '11.5%']
                  ).map((width, index) => <col key={index} style={width ? { width } : undefined} />)}
                </colgroup>
                <thead className="sticky top-0 z-20 bg-gradient-to-r from-slate-100 via-sky-50 to-slate-100">
                  <tr>
                    <th className={headerClass}>{t('date')}</th>
                    <th className={headerClass}>{t('time')}</th>
                    <th className={headerClass}>{t('billNo')}</th>
                    {showSource && <th className={headerClass}>{t('ledger.source')}</th>}
                    {showPaymentType && <th className={headerClass}>{t('ledger.paymentType')}</th>}
                    <th className={headerClass}>{t('accounts.receivedPaid')}</th>
                    <th className={headerClass}>{t('description')}</th>
                    <th className={`${headerClass} ${moneyAlignClass}`}>{moneyInLabel}</th>
                    <th className={`${headerClass} ${moneyAlignClass}`}>{moneyOutLabel}</th>
                    <th className={`${headerClass} ${moneyAlignClass}`}>{t('accounts.balance')}</th>
                  </tr>
                </thead>

                <WindowedRows
                  as="tbody"
                  rows={filtered}
                  renderRow={renderDesktopRow}
                  colSpan={leadingColumns + 3}
                  showAll={printing}
                />

                <tfoot className="sticky bottom-0 z-10">
                  <tr className="bg-gradient-to-r from-slate-100 via-blue-50 to-slate-100">
                    <td
                      colSpan={3}
                      className="border-t-2 border-slate-300 px-3 py-2 text-left text-xs font-semibold text-slate-600"
                    >
                      Showing{' '}
                      <span className="font-extrabold text-slate-900">{filtered.length}</span> of{' '}
                      <span className="font-extrabold text-slate-900">
                        {Array.isArray(transactions) ? transactions.length : 0}
                      </span>{' '}
                      transactions
                    </td>

                    <td
                      colSpan={leadingColumns - 3}
                      className="border-t-2 border-slate-300 px-3 py-2 text-right font-extrabold text-slate-800"
                    >
                      {isInstallmentsScoped
                        ? t('installments.accounts.movementTotals')
                        : t('accounts.filteredTotals')}
                    </td>

                    <td className={`whitespace-nowrap border-t-2 border-slate-300 px-3 py-2 font-extrabold text-emerald-700 ${moneyAlignClass}`}>
                      {displayMoney(summary.moneyIn)}
                    </td>

                    <td className={`whitespace-nowrap border-t-2 border-slate-300 px-3 py-2 font-extrabold text-rose-700 ${moneyAlignClass}`}>
                      {displayMoney(summary.moneyOut)}
                    </td>

                    <td className={`whitespace-nowrap border-t-2 border-slate-300 px-3 py-2 font-extrabold ${moneyAlignClass} ${getBalanceTextClass(periodClosingBalance)}`}>
                      {displayMoney(periodClosingBalance)}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>}

          {/* ================= MOBILE CARDS ================= */}
          {isMobile && <div className="min-w-0 space-y-2 md:hidden print:hidden">
            <div className="flex min-w-0 items-center justify-between gap-2 rounded-lg border border-sky-100 bg-gradient-to-r from-sky-50 to-cyan-50 px-3 py-2">
              <p className="min-w-0 text-[11px] font-semibold text-slate-600">
                Showing <span className="font-extrabold text-slate-900">{filtered.length}</span> of{' '}
                <span className="font-extrabold text-slate-900">
                  {Array.isArray(transactions) ? transactions.length : 0}
                </span>
              </p>

              <div className="flex shrink-0 items-center gap-3 text-[11px] font-bold">
                <span className="text-emerald-700">
                  {moneyInLabel}: {displayMoney(summary.moneyIn)}
                </span>

                <span className="text-rose-700">
                  {moneyOutLabel}: {displayMoney(summary.moneyOut)}
                </span>
              </div>
            </div>

            <WindowedRows rows={filtered} renderRow={renderMobileTransactionCard} estimate={124} />
          </div>}
        </>
      )}
      {navigationFeedback && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/55 p-4" role="dialog" aria-modal="true">
          <div className="w-full max-w-md rounded-2xl border border-amber-200 bg-white p-5 text-center shadow-2xl">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-amber-100 text-2xl font-black text-amber-700">!</div>
            <h3 className="mt-3 text-lg font-black text-slate-900">{t('accounts.transactionUnavailableTitle')}</h3>
            <p className="mt-2 text-sm font-medium leading-6 text-slate-600">
              {t(`accounts.transactionUnavailable.${navigationFeedback.reason}`)}
              {navigationFeedback.reason === TRANSACTION_SOURCE_REASONS.OTHER_MODULE && navigationFeedback.sourceModule
                ? ` (${navigationFeedback.sourceModule})`
                : ''}
            </p>
            <button type="button" onClick={() => setNavigationFeedback(null)} className="mt-5 h-10 rounded-xl bg-amber-600 px-6 text-sm font-bold text-white hover:bg-amber-700">{t('close')}</button>
          </div>
        </div>
      )}
    </div>
  );
};

// Money In, Money Out and Balance: centered on screen, right-aligned in print and PDF as before.
const moneyAlignClass = 'text-center print:text-right';

const headerClass =
  'border border-slate-200 bg-transparent px-3 py-2.5 text-left font-extrabold leading-tight text-slate-700';

const cellClass = 'break-words border-x border-slate-200 px-3 py-2 text-slate-700';

export default AccountTransactionTable;

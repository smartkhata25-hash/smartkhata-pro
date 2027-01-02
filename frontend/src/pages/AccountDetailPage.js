import React, { useEffect, useState, useCallback, useMemo, useRef } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { getAccountLedger, getCachedAccountLedger } from '../services/accountService';
import AccountTransactionTable from '../components/AccountTransactionTable';
import AccountSyncNotice from '../components/AccountSyncNotice';
import useAccountRevalidation from '../hooks/useAccountRevalidation';
import { t } from '../i18n/i18n';
import { hasPermission } from '../utils/permissionHelper';
import { attachAccountRunningBalances } from '../utils/accountRunningBalance';
import { unpackAccountLedger } from '../utils/accountLedger';
import { tradingLocal, useTradingLocal } from '../offline/tradingData';

const BANK_ACCOUNT_CATEGORIES = new Set(['bank', 'online', 'cheque', 'wallet']);

const toBalance = (value) => {
  const balance = Number(value || 0);
  return Number.isFinite(balance) ? balance : 0;
};

const sumBy = (rows, pick) => rows.reduce((sum, row) => sum + toBalance(pick(row)), 0);

// Installments shows operational entries only: a reversed entry and its reversal cancel each other.
const removeReversedPairs = (transactions) => {
  const byId = new Map(transactions.map((transaction) => [String(transaction._id), transaction]));
  const paired = new Set();

  transactions.forEach((transaction) => {
    if (!transaction.isReversal || !transaction.reversalOf) return;
    const original = byId.get(String(transaction.reversalOf));
    if (!original?.isReversed) return;
    paired.add(String(transaction._id));
    paired.add(String(original._id));
  });

  return paired.size ? transactions.filter(({ _id }) => !paired.has(String(_id))) : transactions;
};

const AccountDetailPage = () => {
  const location = useLocation();
  const navigate = useNavigate();
  const offlineWriter = useTradingLocal();

  const { pathname } = location;
  const queryParams = useMemo(() => new URLSearchParams(location.search), [location.search]);
  const pathIsInstallments = pathname.startsWith('/installments/accounts');
  const canViewAccountTransactions = pathIsInstallments
    ? hasPermission('installments.accounts.view_transactions')
    : hasPermission('accounts.view_transactions');

  const isCashView =
    pathname === '/accounts/cash' ||
    pathname === '/travel/accounts/cash' ||
    pathname === '/weaving/accounts/cash' ||
    pathname === '/installments/accounts/cash';
  const isBankView =
    pathname === '/accounts/bank' ||
    pathname === '/travel/accounts/bank' ||
    pathname === '/weaving/accounts/bank' ||
    pathname === '/installments/accounts/bank';
  const isTravelScoped =
    pathname.startsWith('/travel/accounts') || queryParams.get('moduleScope') === 'travel';
  const isWeavingScoped =
    pathname.startsWith('/weaving/accounts') || queryParams.get('moduleScope') === 'weaving';
  const isInstallmentsScoped =
    pathIsInstallments || queryParams.get('moduleScope') === 'installments';
  const moduleScope = isInstallmentsScoped ? 'installments' : isWeavingScoped ? 'weaving' : isTravelScoped ? 'travel' : 'trading';
  const requestedAccountId = queryParams.get('accountId') || '';
  const view = isCashView ? 'cash' : isBankView ? 'bank' : '';
  const local = Boolean(offlineWriter && moduleScope === 'trading' && view);

  // loadId: the history to request ('' = the page's default). showId: the account shown from a loaded combined history.
  const pageKey = [moduleScope, view, requestedAccountId].join(':');
  const [choice, setChoice] = useState({ pageKey: '', loadId: '', showId: '' });
  const active = choice.pageKey === pageKey
    ? choice
    : { pageKey, loadId: requestedAccountId, showId: requestedAccountId };
  const { loadId } = active;
  const [data, setData] = useState(null);
  const shownData = useRef(null);
  shownData.current = data;
  const [localView, setLocalView] = useState(null);
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    if (!canViewAccountTransactions) {
      navigate('/dashboard');
    }
  }, [canViewAccountTransactions, navigate]);

  const revalidate = useCallback((identityChanged) => {
    if (identityChanged) setData(null);
    setRefresh((value) => value + 1);
  }, []);
  useAccountRevalidation(revalidate);

  /* ================= ONLINE ================= */
  useEffect(() => {
    if (!canViewAccountTransactions || local || !view) return undefined;
    let current = true;
    const options = { moduleScope, view, accountId: loadId };
    const cached = getCachedAccountLedger(options);

    setData((previous) => {
      if (previous?.pageKey === pageKey && previous.loadId === loadId) return { ...previous, status: 'checking' };
      if (cached) return { pageKey, loadId, head: cached.head, rows: cached.rows, status: 'checking' };
      // Another account of the same page stays visible under its own name until the new one arrives.
      return previous?.pageKey === pageKey ? { ...previous, status: 'checking' } : null;
    });

    getAccountLedger(options)
      .then(({ head, rows }) => {
        if (!current) return;
        const missing = !head.accounts.length || (!head.combined && !head.selectedId);
        if (missing) {
          setData(null);
          alert(isCashView ? t('alerts.cashAccountNotFound') : t('alerts.noBankAccounts'));
          return;
        }
        setData({ pageKey, loadId, head, rows, status: 'ready' });
      })
      .catch((error) => {
        if (!current) return;
        console.error(error);
        const denied = [401, 403].includes(error.response?.status);
        setData((previous) => (denied || !previous ? null : { ...previous, status: 'stale' }));
        // With data on screen the notice above the table already says it is not verified.
        if (denied || !shownData.current) alert(t('alerts.accountsLoadFailed'));
      });

    return () => {
      current = false;
    };
  }, [canViewAccountTransactions, isCashView, loadId, local, moduleScope, pageKey, refresh, view]);

  /* ================= OFFLINE ================= */
  // Offline (Windows writer, Trading): the verified balance when the offline copy was taken, then every entry saved
  // on this computer. The engine refuses a ledger that does not end at the current balance.
  const loadLocalAccount = useCallback(async (account, accounts) => {
    const result = await tradingLocal('accountLedger', account._id, { from: '', through: '' });
    const asOf = new Date(result.asOf).toISOString().slice(0, 10);
    // With the downloaded history the ledger starts at its first real entry; without it, at the verified balance.
    return {
      accounts,
      selectedAccount: { ...account, balance: result.account.balance, actualBalance: result.account.balance },
      transactions: [
        ...(result.historyComplete ? [] : [{ _id: 'verified-' + account._id, date: asOf, billNo: '', description: t('offline.verifiedBalance'),
          debit: 0, credit: 0, runningBalance: result.openingBalance }]),
        ...result.ledger.map((row) => ({ ...row, description: row.type ? t('offline.savedOnComputer') : row.description, runningBalance: row.balance })),
      ],
    };
  }, []);

  useEffect(() => {
    if (!canViewAccountTransactions || !local) {
      setLocalView(null);
      return undefined;
    }
    let current = true;

    (async () => {
      try {
        const options = await tradingLocal('invoiceOptions');
        const rows = options.balanceAccounts.filter(({ category }) => isCashView ? category === 'cash'
          : BANK_ACCOUNT_CATEGORIES.has(String(category || '').toLowerCase())).map((account) => ({ ...account, _id: account.id }));
        if (!current) return;
        if (!rows.length) {
          alert(isCashView ? t('alerts.cashAccountNotFound') : t('alerts.noBankAccounts'));
          return;
        }
        const next = await loadLocalAccount(rows.find(({ _id }) => _id === loadId) || rows[0], rows);
        if (current) setLocalView({ ...next, pageKey });
      } catch (error) {
        if (!current) return;
        console.error(error);
        alert(error.message);
      }
    })();

    return () => {
      current = false;
    };
  }, [canViewAccountTransactions, isCashView, loadId, loadLocalAccount, local, pageKey, refresh]);

  /* ================= DISPLAY ================= */
  const visible = !local && data?.pageKey === pageKey ? data : null;
  const head = visible?.head;
  const rows = visible?.rows;
  const entries = useMemo(() => {
    if (!head || !rows) return [];
    const unpacked = unpackAccountLedger({ head, rows });
    return isInstallmentsScoped ? removeReversedPairs(unpacked) : unpacked;
  }, [head, isInstallmentsScoped, rows]);

  const accounts = useMemo(() => {
    if (!head) return [];
    const list = head.accounts.map((account) => ({
      ...account,
      // Travel shows the real account balance; the other modules show the balance of their own entries.
      balance: toBalance(isTravelScoped ? account.actualBalance : account.balance),
      actualBalance: toBalance(account.actualBalance),
    }));
    if (!isBankView && !(isTravelScoped && list.length > 1)) return list;

    return [
      {
        _id: isBankView ? 'ALL_BANKS' : 'ALL_CASH',
        name: isBankView ? 'All Banks (Combined)' : 'All Cash (Combined)',
        isCombined: true,
        balance: isTravelScoped || isInstallmentsScoped
          ? sumBy(list, (account) => account.balance)
          : head.combined ? sumBy(entries, (entry) => entry.debit - entry.credit) : undefined,
        actualBalance: sumBy(list, (account) => account.actualBalance),
        manualOpeningBalance: sumBy(list, (account) => account.manualOpeningBalance),
      },
      ...list,
    ];
  }, [entries, head, isBankView, isInstallmentsScoped, isTravelScoped]);

  const shownId = visible?.loadId === loadId ? active.showId : visible?.loadId;
  const selectedAccount = useMemo(() => {
    if (!head) return null;
    const combined = head.combined ? accounts.find((account) => account.isCombined) : null;
    const wanted = head.combined ? shownId : head.selectedId;
    return accounts.find((account) => !account.isCombined && String(account._id) === String(wanted || '')) || combined;
  }, [accounts, head, shownId]);

  const transactions = useMemo(() => {
    if (!selectedAccount) return [];
    if (selectedAccount.isCombined) {
      return attachAccountRunningBalances(entries, {
        closingBalance: selectedAccount.balance,
        normalBalance: 'debit',
      });
    }
    return entries.filter((entry) => String(entry.accountId) === String(selectedAccount._id));
  }, [entries, selectedAccount]);

  const handleAccountChange = (event) => {
    if (!canViewAccountTransactions) {
      alert('You do not have permission to view account transactions');
      return;
    }

    const { value } = event.target;
    const id = value.startsWith('ALL_') ? '' : value;
    // A loaded combined history already contains every account completely, so no further request is needed.
    if (head?.combined && visible.loadId === loadId) setChoice({ ...active, showId: id });
    else setChoice({ pageKey, loadId: id, showId: id });
  };

  const shown = local ? (localView?.pageKey === pageKey ? localView : null) : selectedAccount && { accounts, selectedAccount, transactions };

  return (
    <div className="min-h-0 p-3 md:flex md:h-full md:flex-1 md:flex-col md:overflow-hidden md:p-3 print:block print:h-auto print:overflow-visible">
      {shown ? (
        <>
          <AccountSyncNotice status={local ? 'ready' : visible.status} onRetry={() => revalidate(false)} />
          <AccountTransactionTable
            transactions={shown.transactions}
            transactionsAreOrdered={!local && moduleScope === 'trading'}
            accounts={shown.accounts}
            selectedAccount={shown.selectedAccount}
            onAccountChange={handleAccountChange}
            isCashView={isCashView}
            isBankView={isBankView}
            isTravelScoped={isTravelScoped}
            isWeavingScoped={isWeavingScoped}
            isInstallmentsScoped={isInstallmentsScoped}
          />
        </>
      ) : (
        <div className="rounded-xl border border-gray-200 bg-white p-10 text-center text-gray-500">
          Loading account details...
        </div>
      )}
    </div>
  );
};

export default AccountDetailPage;

import React, { useEffect, useState, useCallback, useMemo, useRef } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { getCashSummary, getAccountTransactions, getAccounts } from '../services/accountService';
import AccountTransactionTable from '../components/AccountTransactionTable';
import { t } from '../i18n/i18n';
import { hasPermission } from '../utils/permissionHelper';
import { attachAccountRunningBalances } from '../utils/accountRunningBalance';
import { tradingLocal, useTradingLocal } from '../offline/tradingData';

const AccountDetailPage = () => {
  const location = useLocation();

  const navigate = useNavigate();
  const offlineWriter = useTradingLocal();

  const pathIsInstallments = location.pathname.startsWith('/installments/accounts');
  const canViewAccountTransactions = pathIsInstallments
    ? hasPermission('installments.accounts.view_transactions')
    : hasPermission('accounts.view_transactions');

  const [accounts, setAccounts] = useState([]);
  const [selectedAccount, setSelectedAccount] = useState(null);
  const [transactions, setTransactions] = useState([]);
  const txnCacheRef = useRef({});

  const pathname = location.pathname;
  const queryParams = useMemo(() => new URLSearchParams(location.search), [location.search]);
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
    pathname.startsWith('/installments/accounts') || queryParams.get('moduleScope') === 'installments';
  const moduleScope = isInstallmentsScoped ? 'installments' : isWeavingScoped ? 'weaving' : isTravelScoped ? 'travel' : 'trading';
  const requestedAccountId = queryParams.get('accountId') || '';
  const bankAccountCategories = useMemo(() => new Set(['bank', 'online', 'cheque', 'wallet']), []);

  useEffect(() => {
    if (!canViewAccountTransactions) {
      navigate('/dashboard');
    }
  }, [canViewAccountTransactions, navigate]);

  const calculateBalanceFromTxns = useCallback((txns = []) => {
    let bal = 0;

    txns.forEach((t) => {
      bal += Number(t.debit || 0);
      bal -= Number(t.credit || 0);
    });

    return bal;
  }, []);

  const getSafeBalance = useCallback((account = {}) => {
    const balance = Number(account.balance || 0);

    return Number.isFinite(balance) ? balance : 0;
  }, []);

  const getTxnCacheKey = useCallback(
    (accountId) => `${moduleScope}:${accountId}`,
    [moduleScope]
  );

  const buildOperationalTransactions = useCallback((txns = []) => {
    const safeTransactions = Array.isArray(txns) ? txns.filter(Boolean) : [];
    if (!isInstallmentsScoped) return safeTransactions;

    const transactionsById = new Map(
      safeTransactions
        .filter((transaction) => transaction?._id)
        .map((transaction) => [String(transaction._id), transaction])
    );
    const pairedReversalIds = new Set();

    safeTransactions.forEach((transaction) => {
      if (!transaction?.isReversal || !transaction?.reversalOf) return;
      const original = transactionsById.get(String(transaction.reversalOf));
      if (!original?.isReversed) return;

      pairedReversalIds.add(String(transaction._id));
      pairedReversalIds.add(String(original._id));
    });

    return safeTransactions.filter(
      (transaction) => !pairedReversalIds.has(String(transaction?._id || ''))
    );
  }, [isInstallmentsScoped]);

  const buildAccountState = useCallback(
    (account, txns = []) => {
      const activityBalance = calculateBalanceFromTxns(txns);

      const scopedBalance = getSafeBalance(account);
      const actualBalance = Number.isFinite(Number(account.actualBalance)) ? Number(account.actualBalance) : scopedBalance;

      if (!isTravelScoped && !isInstallmentsScoped) {
        return {
          ...account,
          actualBalance,
          accountActivityBalance: activityBalance,
          balance: scopedBalance,
        };
      }

      if (isInstallmentsScoped) {
        return {
          ...account,
          actualBalance,
          installmentsActivityBalance: activityBalance,
          balance: scopedBalance,
        };
      }

      return {
        ...account,
        actualBalance,
        travelActivityBalance: activityBalance,
        balance: actualBalance,
      };
    },
    [calculateBalanceFromTxns, getSafeBalance, isInstallmentsScoped, isTravelScoped]
  );

  // Offline (Windows writer, Trading): the verified balance when the offline copy was taken, then every entry saved
  // on this computer. The engine refuses a ledger that does not end at the current balance.
  const local = offlineWriter && moduleScope === 'trading' && (isCashView || isBankView);
  const loadLocalAccount = useCallback(async (account) => {
    const result = await tradingLocal('accountLedger', account._id, { from: '', through: '' });
    const asOf = new Date(result.asOf).toISOString().slice(0, 10);
    // With the downloaded history the ledger starts at its first real entry; without it, at the verified balance.
    setTransactions([
      ...(result.historyComplete ? [] : [{ _id: 'verified-' + account._id, date: asOf, billNo: '', description: t('offline.verifiedBalance'),
        debit: 0, credit: 0, runningBalance: result.openingBalance }]),
      ...result.ledger.map((row) => ({ ...row, description: row.type ? t('offline.savedOnComputer') : row.description, runningBalance: row.balance })),
    ]);
    setSelectedAccount({ ...account, balance: result.account.balance, actualBalance: result.account.balance });
  }, []);

  const loadSingleAccount = useCallback(
    async (account) => {
      if (!canViewAccountTransactions) {
        return;
      }
      if (local) {
        await loadLocalAccount(account);
        return;
      }

      const cacheKey = getTxnCacheKey(account._id);

      // ✅ CACHE CHECK
      if (txnCacheRef.current[cacheKey]) {
        const cached = txnCacheRef.current[cacheKey];

        setTransactions(cached);

        setSelectedAccount(buildAccountState(account, cached));

        return;
      }

      // 🔄 API call (only first time)
      const txns = await getAccountTransactions(
        account._id,
        { moduleScope }
      );
      const safeTxns = buildOperationalTransactions(txns);

      txnCacheRef.current[cacheKey] = safeTxns;

      setTransactions(safeTxns);

      setSelectedAccount(buildAccountState(account, safeTxns));
    },
    [buildAccountState, buildOperationalTransactions, canViewAccountTransactions, getTxnCacheKey, moduleScope, local, loadLocalAccount]
  );

  useEffect(() => {
    const loadData = async () => {
      if (!canViewAccountTransactions) {
        return;
      }

      try {
        if (local) {
          const options = await tradingLocal('invoiceOptions');
          const rows = options.balanceAccounts.filter(({ category }) => isCashView ? category === 'cash'
            : bankAccountCategories.has(String(category || '').toLowerCase())).map((account) => ({ ...account, _id: account.id }));
          if (!rows.length) {
            alert(isCashView ? t('alerts.cashAccountNotFound') : t('alerts.noBankAccounts'));
            return;
          }
          setAccounts(rows);
          await loadLocalAccount(rows.find(({ _id }) => _id === requestedAccountId) || rows[0]);
          return;
        }

        /* ================= CASH ================= */
        if (isCashView && isTravelScoped) {
          const all = await getAccounts(true, { moduleScope });
          const cashAccounts = all.filter((account) => account.category === 'cash');

          if (!cashAccounts.length) {
            alert(t('alerts.cashAccountNotFound'));
            return;
          }

          const txnResults = await Promise.all(
            cashAccounts.map(async (acc) => {
              const cacheKey = getTxnCacheKey(acc._id);

              if (txnCacheRef.current[cacheKey]) {
                return txnCacheRef.current[cacheKey];
              }

              const txns = await getAccountTransactions(acc._id, { moduleScope });

              return buildOperationalTransactions(txns);
            })
          );

          cashAccounts.forEach((acc, i) => {
            const txns = Array.isArray(txnResults[i]) ? txnResults[i] : [];

            txnCacheRef.current[getTxnCacheKey(acc._id)] = txns;
          });

          const accountsWithBalance = cashAccounts.map((acc, i) => {
            const txns = Array.isArray(txnResults[i]) ? txnResults[i] : [];

            return buildAccountState(acc, txns);
          });

          let allTxns = txnResults.flat().filter(Boolean);

          allTxns.sort((a, b) => new Date(a.date) - new Date(b.date));

          const combinedActualBalance = accountsWithBalance.reduce(
            (sum, account) => sum + getSafeBalance(account),
            0
          );
          const combinedTravelActivityBalance = calculateBalanceFromTxns(allTxns);
          const combinedWithBalance = {
            _id: 'ALL_CASH',
            name: 'All Cash (Combined)',
            isCombined: true,
            balance: combinedActualBalance,
            actualBalance: combinedActualBalance,
            travelActivityBalance: combinedTravelActivityBalance,
          };
          const selectableAccounts =
            accountsWithBalance.length > 1 ? [combinedWithBalance, ...accountsWithBalance] : accountsWithBalance;
          const selectedFromQuery = requestedAccountId
            ? accountsWithBalance.find((account) => String(account._id) === String(requestedAccountId))
            : null;

          if (requestedAccountId && !selectedFromQuery) {
            alert(t('alerts.cashAccountNotFound'));
            return;
          }

          const selected = selectedFromQuery || selectableAccounts[0];

          setAccounts(selectableAccounts);
          setSelectedAccount(selected);
          setTransactions(
            selected?.isCombined
              ? attachAccountRunningBalances(allTxns, {
                  closingBalance: selected.balance,
                  normalBalance: 'debit',
                })
              : txnCacheRef.current[getTxnCacheKey(selected?._id)] || []
          );
          return;
        }

        if (isCashView && isWeavingScoped) {
          const all = await getAccounts(true, { moduleScope });
          const cashAccounts = all.filter((account) => account.category === 'cash');

          if (!cashAccounts.length) {
            alert(t('alerts.cashAccountNotFound'));
            return;
          }

          const selectedCash = requestedAccountId
            ? cashAccounts.find((account) => String(account._id) === String(requestedAccountId))
            : cashAccounts[0];

          if (!selectedCash) {
            alert(t('alerts.cashAccountNotFound'));
            return;
          }

          setAccounts(cashAccounts);
          await loadSingleAccount(selectedCash);
          return;
        }

        if (isCashView) {
          if (requestedAccountId) {
            const all = await getAccounts(true, { moduleScope });
            const cashAccounts = all.filter((account) => account.category === 'cash');
            const selectedCash = cashAccounts.find(
              (account) => String(account._id) === String(requestedAccountId)
            );

            if (!selectedCash) {
              alert(t('alerts.cashAccountNotFound'));
              return;
            }

            setAccounts(cashAccounts);
            await loadSingleAccount(selectedCash);
            return;
          }

          const cash = await getCashSummary({ moduleScope });
          if (!cash?._id) {
            alert(t('alerts.cashAccountNotFound'));
            return;
          }
          setAccounts([cash]);
          await loadSingleAccount(cash);
          return;
        }

        /* ================= BANK ================= */
        if (isBankView) {
          const all = await getAccounts(true, { moduleScope });

          const bankAccounts = all.filter((account) =>
            bankAccountCategories.has(String(account.category || '').trim().toLowerCase())
          );

          const txnResults = await Promise.all(
            bankAccounts.map(async (acc) => {
              const cacheKey = getTxnCacheKey(acc._id);

              if (txnCacheRef.current[cacheKey]) {
                return txnCacheRef.current[cacheKey];
              }

              const txns = await getAccountTransactions(
                acc._id,
                { moduleScope }
              );
              return buildOperationalTransactions(txns);
            })
          );

          bankAccounts.forEach((acc, i) => {
            const txns = Array.isArray(txnResults[i]) ? txnResults[i] : [];

            txnCacheRef.current[getTxnCacheKey(acc._id)] = txns;
          });

          const accountsWithBalance = bankAccounts.map((acc, i) => {
            const txns = Array.isArray(txnResults[i]) ? txnResults[i] : [];

            return buildAccountState(acc, txns);
          });

          if (!bankAccounts.length) {
            alert(t('alerts.noBankAccounts'));
            return;
          }

          const combined = {
            _id: 'ALL_BANKS',
            name: 'All Banks (Combined)',
            isCombined: true,
          };

          let allTxns = txnResults.flat().filter(Boolean);

          allTxns.sort((a, b) => new Date(a.date) - new Date(b.date));

          const combinedDisplayBalance = accountsWithBalance.reduce(
            (sum, account) => sum + getSafeBalance(account),
            0
          );
          const combinedActualBalance = accountsWithBalance.reduce(
            (sum, account) => sum + Number(account.actualBalance || 0),
            0
          );
          const combinedOpeningBalance = accountsWithBalance.reduce(
            (sum, account) => sum + Number(account.manualOpeningBalance || 0),
            0
          );
          const combinedTravelActivityBalance = calculateBalanceFromTxns(allTxns);

          const combinedWithBalance = {
            ...combined,
            balance: isTravelScoped ? combinedActualBalance : isInstallmentsScoped ? combinedDisplayBalance : combinedTravelActivityBalance,
            actualBalance: combinedActualBalance,
            manualOpeningBalance: combinedOpeningBalance,
            travelActivityBalance: combinedTravelActivityBalance,
          };

          const selectedFromQuery = requestedAccountId
            ? accountsWithBalance.find((account) => String(account._id) === String(requestedAccountId))
            : null;

          setAccounts([combinedWithBalance, ...accountsWithBalance]);

          if (selectedFromQuery) {
            setSelectedAccount(selectedFromQuery);
            setTransactions(txnCacheRef.current[getTxnCacheKey(selectedFromQuery._id)] || []);
          } else {
            setSelectedAccount(combinedWithBalance);
            setTransactions(
              attachAccountRunningBalances(allTxns, {
                closingBalance: combinedWithBalance.balance,
                normalBalance: 'debit',
              })
            );
          }
        }
      } catch (err) {
        console.error(err);
        alert(local ? err.message : t('alerts.accountsLoadFailed'));
      }
    };

    loadData();
  }, [
    local,
    loadLocalAccount,
    pathname,
    isCashView,
    isBankView,
    loadSingleAccount,
    canViewAccountTransactions,
    calculateBalanceFromTxns,
    buildAccountState,
    buildOperationalTransactions,
    getSafeBalance,
    getTxnCacheKey,
    isTravelScoped,
    isWeavingScoped,
    isInstallmentsScoped,
    bankAccountCategories,
    moduleScope,
    requestedAccountId,
  ]);

  const handleAccountChange = async (e) => {
    if (!canViewAccountTransactions) {
      alert('You do not have permission to view account transactions');
      return;
    }

    const acc = accounts.find((a) => a._id === e.target.value);
    if (!acc) return;

    if (acc.isCombined) {
      let allTxns = [];
      const real = accounts.filter((a) => !a.isCombined);

      for (const r of real) {
        const cached = txnCacheRef.current[getTxnCacheKey(r._id)] || [];
        allTxns.push(...cached);
      }

      const combinedBalance = getSafeBalance(acc);
      setTransactions(
        attachAccountRunningBalances(allTxns, {
          closingBalance: combinedBalance,
          normalBalance: 'debit',
        })
      );

      setSelectedAccount({
        ...acc,
        balance: combinedBalance,
         actualBalance: Number.isFinite(Number(acc.actualBalance)) ? Number(acc.actualBalance) : getSafeBalance(acc),
        travelActivityBalance: calculateBalanceFromTxns(allTxns),
      });
    } else {
      await loadSingleAccount(acc);
    }
  };

  return (
    <div className="min-h-0 p-3 md:flex md:h-full md:flex-1 md:flex-col md:overflow-hidden md:p-3 print:block print:h-auto print:overflow-visible">
      {selectedAccount ? (
        <AccountTransactionTable
          transactions={transactions}
          accounts={accounts}
          selectedAccount={selectedAccount}
          onAccountChange={handleAccountChange}
          isCashView={isCashView}
          isBankView={isBankView}
          isTravelScoped={isTravelScoped}
          isWeavingScoped={isWeavingScoped}
          isInstallmentsScoped={isInstallmentsScoped}
        />
      ) : (
        <div className="rounded-xl border border-gray-200 bg-white p-10 text-center text-gray-500">
          Loading account details...
        </div>
      )}
    </div>
  );
};

export default AccountDetailPage;

import { getAccountTransactionEffect } from './accountRunningBalance';

// Decodes the verified ledger response. Each account keeps its own running balance, exactly as the server computed it
// before: opening balance first, then every entry in order, rounded at each step.
export function unpackAccountLedger({ head, rows }) {
  const accounts = new Map(head.accounts.map((account) => [String(account._id), account]));
  const balances = new Map(Object.entries(head.openings || {}));

  return rows.map(([_id, date, time, description, billNo, debit, credit, sourceType, originModule, moduleScope,
    referenceId, invoiceId, invoiceModel, paymentComponentId, customerId, supplierId, partyId, flags, reversalOf,
    paymentType, accountId, createdAt, lineIndex, counterpartyName]) => {
    const account = accounts.get(String(accountId)) || {};
    const normalBalance = account.normalBalance || 'debit';
    const runningBalance = Number(
      ((balances.get(String(accountId)) || 0) + getAccountTransactionEffect({ debit, credit }, normalBalance)).toFixed(2)
    );
    balances.set(String(accountId), runningBalance);

    return {
      _id, journalId: _id, date, time, description, billNo, debit, credit, sourceType, referenceType: sourceType,
      originModule, moduleScope, referenceId, invoiceId, invoiceModel, paymentComponentId, customerId, supplierId,
      partyId, isReversed: (flags & 1) === 1, isReversal: (flags & 2) === 2, reversalOf, paymentType, accountId,
      accountName: account.name || '', accountModuleScope: account.moduleScope || 'trading', normalBalance, createdAt,
      lineIndex, counterpartyName, runningBalance,
    };
  });
}

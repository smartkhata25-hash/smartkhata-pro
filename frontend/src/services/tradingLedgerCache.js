import axios from 'axios';
import { BUSINESS_TIME_ZONE } from '../utils/localDateTime';

const formatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: BUSINESS_TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit',
});
const businessDate = value => {
  const parts = formatter.formatToParts(new Date(value));
  const get = type => parts.find(part => part.type === type).value;
  return [get('year'), get('month'), get('day')].join('-');
};

const snapshots = new Map();
const pending = new Map();
const lifetime = 10 * 60 * 1000;
let session = '';
let generation = 0;

export function clearTradingLedgerCache() {
  snapshots.clear();
  pending.clear();
  session = '';
  generation++;
}

export function ledgerSession() {
  const identity = JSON.stringify(['token', 'userId', 'user', 'mode'].map(key => localStorage.getItem(key)));
  if (identity !== session) {
    clearTradingLedgerCache();
    session = identity;
  }
  return generation;
}

if (typeof window !== 'undefined') {
  window.addEventListener('storage', ledgerSession);
  window.addEventListener('pagehide', clearTradingLedgerCache);
}

function remember(key, value) {
  snapshots.delete(key);
  if (value.weight > 24000) return;
  snapshots.set(key, { ...value, expires: Date.now() + lifetime });
  let available = 24000;
  for (const [id, snapshot] of Array.from(snapshots).reverse()) {
    available -= snapshot.weight;
    if (available < 0) snapshots.delete(id);
  }
  while (snapshots.size > 12) snapshots.delete(snapshots.keys().next().value);
}

// Full and delta responses both use the same immutable wire tuples.
export function mergeLedger(previous, data) {
  if (!data.revision) throw new Error('ledger.unverified');
  if (!data.rows) {
    if (previous?.revision !== data.revision) throw new Error('ledger.unverified');
    return previous;
  }
  let rows = data.rows;
  if (data.base) {
    if (previous?.revision !== data.base) throw new Error('ledger.unverified');
    rows = previous.rows.slice(0, data.prefix).concat(rows,
      previous.rows.slice(previous.rows.length - data.suffix));
  }
  return { revision: data.revision, rows, weight: rows.length + 1 };
}

export function loadTradingLedger(type, id, dates = false, asOfDate = '') {
  const current = ledgerSession();
  const key = JSON.stringify(['trading', type, id, dates, asOfDate]);
  if (pending.has(key)) return pending.get(key);
  const snapshot = snapshots.get(key);
  const previous = snapshot?.expires > Date.now() ? snapshot : null;
  if (!previous) snapshots.delete(key);
  const path = dates ? 'bill-wise-aging/' + type : type + '-ledger';
  const task = axios.get(process.env.REACT_APP_API_BASE_URL + '/api/' + path + '/' + id, {
    headers: { Authorization: 'Bearer ' + localStorage.getItem('token') },
    params: {
      ...(dates ? { daysOnly: 1, asOfDate: asOfDate || undefined } : { compact: 1 }),
      revision: previous?.revision,
    },
  }).then(({ data }) => {
    if (ledgerSession() !== current) throw new Error('ledger.unverified');
    let result;
    if (dates) {
      if (asOfDate && asOfDate !== data.asOfDate) throw new Error('ledger.ageUnavailable');
      const pairs = data.dates || (previous?.revision === data.revision && previous.pairs);
      if (!pairs || !data.asOfDate) throw new Error('ledger.ageUnavailable');
      result = { revision: data.revision, pairs, asOfDate: data.asOfDate, weight: pairs.length + 1 };
    } else {
      result = mergeLedger(previous, data);
      if (data.bookEnabled || result.bookEnabled) {
        result = { ...result, bookEnabled: data.bookEnabled === true };
      }
    }
    // Reuse decoded rows only after the server verified the entire revision.
    if (!dates && !result.ledger) result.ledger = unpackLedger(result.rows, type);
    remember(key, result);
    return result;
  }).catch(error => {
    if (ledgerSession() === current && [401, 403, 404].includes(error.response?.status)) {
      snapshots.clear();
    }
    throw error;
  }).finally(() => {
    if (pending.get(key) === task) pending.delete(key);
  });
  pending.set(key, task);
  return task;
}

const accountPrefix = '["accounts",';
const accountKey = (path, params) => JSON.stringify(['accounts', path, params]);
const joinWindow = 3000;

// Accounts use the same bounded memory, session isolation and revision checks as the ledgers above.
// The cached copy is unverified until loadAccountData() confirms its revision.
export function peekAccountData(path, params) {
  ledgerSession();
  const snapshot = snapshots.get(accountKey(path, params));
  return snapshot?.expires > Date.now() ? snapshot : null;
}

// After a local change an answer that is still on its way may be older than that change, so nobody may join it.
export function forgetPendingAccounts() {
  for (const key of Array.from(pending.keys())) if (key.startsWith(accountPrefix)) pending.delete(key);
}

export function loadAccountData(path, params) {
  const current = ledgerSession();
  const key = accountKey(path, params);
  const joined = pending.get(key);
  if (joined && Date.now() - joined.startedAt < joinWindow) return joined;
  const previous = peekAccountData(path, params);
  const task = axios.get(process.env.REACT_APP_API_BASE_URL + '/api/accounts' + path, {
    headers: { Authorization: 'Bearer ' + localStorage.getItem('token') },
    params: { ...params, compact: 1, revision: previous?.revision },
  }).then(({ data }) => {
    if (ledgerSession() !== current) throw new Error('ledger.unverified');
    // A server without revisions answers with the plain result, which is complete but not cacheable.
    if (!data?.revision) return { rows: Array.isArray(data) ? data : [data] };
    let result = mergeLedger(previous, data);
    if (data.head) result = { ...result, head: data.head };
    remember(key, result);
    return result;
  }).catch(error => {
    if (ledgerSession() === current && [401, 403, 404].includes(error.response?.status)) snapshots.clear();
    throw error;
  }).finally(() => {
    if (pending.get(key) === task) pending.delete(key);
  });
  task.startedAt = Date.now();
  pending.set(key, task);
  return task;
}

export function unpackLedger(rows, type) {
  let balance = 0;
  const occurrences = new Map();
  const debits = new Set();
  return rows.map(([_id, date, time, billNo, description, sourceType, originModule, sourceLabel,
    debit, credit, paymentType, attachmentUrl, attachmentType, invoiceId, invoiceModel, referenceId,
    partyId, customerId, supplierId, refundBlocked, billBookNo]) => {
    balance += debit - credit;
    const sequence = occurrences.get(_id) || 0;
    occurrences.set(_id, sequence + 1);
    const duplicateDebit = debits.has(_id);
    if (debit > 0) debits.add(_id);
    return {
      duplicateDebit,
      _id, rowKey: _id + ':' + sequence, date, dateKey: businessDate(date),
      time, billNo, description, sourceType, originModule, sourceLabel, debit, credit, paymentType,
      attachmentUrl, attachmentType, invoiceId, invoiceModel, referenceId, partyId, customerId, supplierId,
      refundBlocked, billBookNo, moduleScope: 'trading', balance: type === 'party' ? Number(balance.toFixed(2)) : balance,
      runningBalance: Number(balance.toFixed(2)),
    };
  });
}

export function ledgerRange(rows, start, end) {
  const ledger = [];
  let opening = 0;
  let debit = 0;
  let credit = 0;
  for (const row of rows) {
    if (end && row.dateKey > end) break;
    if (start && row.dateKey < start) {
      opening = row.balance;
      continue;
    }
    ledger.push(row);
    debit += row.debit;
    credit += row.credit;
  }
  return { ledger, opening, debit, credit, closing: ledger.length ? ledger[ledger.length - 1].balance : opening };
}

export function ageByJournal({ pairs, asOfDate }) {
  const asOf = Date.parse(asOfDate);
  return new Map(pairs.map(([id, key]) => [id, (asOf - Date.parse(key)) / 86400000]));
}

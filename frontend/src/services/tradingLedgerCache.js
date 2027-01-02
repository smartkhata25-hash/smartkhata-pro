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
let session = '';
let generation = 0;

export function clearTradingLedgerCache() {
  snapshots.clear();
  pending.clear();
  session = '';
  generation++;
}

export function ledgerSession() {
  const identity = JSON.stringify(['token', 'userId', 'businessOwnerId', 'user', 'mode'].map(key => localStorage.getItem(key)));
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

function discardUnauthorized(key, error) {
  const status = error.response?.status;
  if (status === 401 || status === 403) clearTradingLedgerCache();
  if (status === 404) snapshots.delete(key);
}

const maxSnapshotBytes = 8 * 1024 * 1024;
const estimateBytes = (value) => {
  if (typeof value === 'string') return value.length * 2;
  if (!value || typeof value !== 'object') return 8;
  return Object.values(value).reduce((bytes, entry) => bytes + estimateBytes(entry) + 8, 24);
};

function remember(key, value) {
  snapshots.delete(key);
  if (value.weight > 24000) return;
  value.bytes ??= estimateBytes(value);
  if (value.bytes > maxSnapshotBytes) return;
  snapshots.set(key, value);
  let availableRows = 24000;
  let availableBytes = maxSnapshotBytes;
  for (const [id, snapshot] of Array.from(snapshots).reverse()) {
    availableRows -= snapshot.weight;
    availableBytes -= snapshot.bytes;
    if (availableRows < 0 || availableBytes < 0) snapshots.delete(id);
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
  const previous = snapshots.get(key);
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
    if (ledgerSession() === current) discardUnauthorized(key, error);
    throw error;
  }).finally(() => {
    if (pending.get(key) === task) pending.delete(key);
  });
  pending.set(key, task);
  return task;
}

const accountPrefix = '["accounts",';
const accountKey = (path, params) => JSON.stringify(['accounts', path, params]);


// Accounts use the same bounded memory, session isolation and revision checks as the ledgers above.
// The cached copy is unverified until loadAccountData() confirms its revision.
export function peekAccountData(path, params) {
  ledgerSession();
  return snapshots.get(accountKey('/accounts' + path, params)) || null;
}

// After a local change an answer that is still on its way may be older than that change, so nobody may join it.
export function forgetPendingAccounts() {
  for (const key of Array.from(pending.keys())) if (key.startsWith(accountPrefix)) pending.delete(key);
}

export function loadAccountData(path, params) {
  return loadVerifiedData('/accounts' + path, params);
}

export async function loadSupplierLedgerData(id, params) {
  const { head, rows } = await loadVerifiedData('/supplier-ledger/' + id, params);
  return head ? { ...head, ledger: rows } : rows[0];
}

export async function loadProfitSummaryData(params) {
  const { rows } = await loadVerifiedData('/profit/summary', params);
  return rows[0];
}

function loadVerifiedData(path, params) {
  const current = ledgerSession();
  const key = accountKey(path, params);
  const joined = pending.get(key);
  if (joined) return joined;
  const previous = snapshots.get(key) || null;
  const newerResult = () => {
    const currentRequest = pending.get(key);
    if (currentRequest === task) return null;
    const verified = snapshots.get(key);
    return currentRequest || (verified !== previous ? verified : null);
  };
  const task = axios.get(process.env.REACT_APP_API_BASE_URL + '/api' + path, {
    headers: { Authorization: 'Bearer ' + localStorage.getItem('token') },
    params: { ...params, compact: 1, revision: previous?.revision },
  }).then(({ data }) => {
    if (ledgerSession() !== current) throw new Error('ledger.unverified');
    if (pending.get(key) !== task) return newerResult() || loadVerifiedData(path, params);
    // A server without revisions answers with the plain result, which is complete but not cacheable.
    if (!data?.revision) return { rows: Array.isArray(data) ? data : [data] };
    const result = { ...mergeLedger(previous, data), ...(data.head ? { head: data.head } : {}) };
    remember(key, result);
    return result;
  }).catch(error => {
    if (ledgerSession() === current) {
      if (pending.get(key) === task) discardUnauthorized(key, error);
      else {
        const currentResult = newerResult();
        if (currentResult) return currentResult;
      }
    }
    throw error;
  }).finally(() => {
    if (pending.get(key) === task) pending.delete(key);
  });
  pending.set(key, task);
  return task;
}

export function joinTradingRequest(domain, params, load) {
  const current = ledgerSession();
  const key = JSON.stringify([domain, Object.entries(params).sort(([left], [right]) => left.localeCompare(right))]);
  if (pending.has(key)) return pending.get(key);
  const task = Promise.resolve().then(() => {
    if (ledgerSession() !== current) throw new Error('ledger.unverified');
    return load();
  }).then(result => {
    if (ledgerSession() !== current) throw new Error('ledger.unverified');
    return result;
  }).catch(error => {
    if (ledgerSession() === current) discardUnauthorized(key, error);
    throw error;
  }).finally(() => {
    if (pending.get(key) === task) pending.delete(key);
  });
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

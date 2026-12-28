import { useEffect, useMemo, useState, useCallback } from 'react';
import { bookChanged } from './useBillBook';
import { ageByJournal, ledgerRange, ledgerSession, loadTradingLedger } from '../services/tradingLedgerCache';
import { getBusinessDateInputValue } from '../utils/localDateTime';

const empty = [];
export default function useTradingLedger(type, id, start, end, enabled) {
  const session = enabled ? ledgerSession() : 0;
  const [refresh, setRefresh] = useState(0);
  const reload = useCallback(() => setRefresh(value => value + 1), []);
  const preference = 'ledger_visible_columns:trading:' + (localStorage.getItem('userId') || 'default');
  const [choice, setChoice] = useState(() => ({
    preference, days: enabled && localStorage.getItem(preference) === '1',
  }));
  const days = enabled && choice.preference === preference && choice.days;
  const [snapshot, setSnapshot] = useState(null);
  const [ages, setAges] = useState(null);
  const key = enabled && id ? JSON.stringify([session, type, id, refresh]) : '';
  const current = key && snapshot?.key === key ? snapshot : null;

  useEffect(() => {
    let active = true;
    setSnapshot(null);
    if (key) {
      loadTradingLedger(type, id).then(data => {
        if (active) setSnapshot({ key, rows: data.ledger, bookEnabled: data.bookEnabled });
      }).catch(() => {
        if (active) setSnapshot({ key, error: true });
      });
    }
    return () => { active = false; };
  }, [key, type, id]);

  useEffect(() => {
    if (!key) return undefined;
    // Cross-tab authentication changes and a restored browser page must re-authorize.
    const changed = event => {
      if (ledgerSession() !== session || event.type === bookChanged || event.key === bookChanged) {
        setSnapshot(null);
        setAges(null);
        reload();
      }
    };
    window.addEventListener(bookChanged, changed);
    window.addEventListener('storage', changed);
    window.addEventListener('pageshow', changed);
    return () => {
      window.removeEventListener(bookChanged, changed);
      window.removeEventListener('storage', changed);
      window.removeEventListener('pageshow', changed);
    };
  }, [key, session, reload]);

  const rows = current?.rows || empty;
  const range = useMemo(() => ledgerRange(rows, start, end), [rows, start, end]);
  const [today, setToday] = useState(() => days && !end ? getBusinessDateInputValue() : null);
  useEffect(() => {
    if (!days || end) return undefined;
    const now = getBusinessDateInputValue();
    if (now !== today) setToday(now);
    const midnight = Date.parse(now + 'T00:00:00+05:00') + 86400000;
    const timer = setTimeout(() => setToday(getBusinessDateInputValue()), midnight - Date.now() + 50);
    return () => clearTimeout(timer);
  }, [days, end, today]);
  const date = days ? end || today || getBusinessDateInputValue() : '';
  const ageKey = days && current?.rows?.length ? JSON.stringify([key, date]) : '';
  useEffect(() => {
    let active = true;
    if (ageKey) {
      setAges(null);
      loadTradingLedger(type, id, true, date).then(data => {
        if (active) setAges({ key: ageKey, values: ageByJournal(data) });
      }).catch(() => {
        if (active) setAges({ key: ageKey, error: true });
      });
    }
    return () => { active = false; };
  }, [ageKey, date, type, id]);

  const status = current?.error ? 'ledger.unverified' : '';
  const bookKey = preference + ':book';
  const [bookChoice, setBookChoice] = useState(null);
  const bookEnabled = Boolean(current?.bookEnabled);
  const book = bookEnabled && (bookChoice?.key === bookKey ? bookChoice.visible : localStorage.getItem(bookKey) === '1');
  const columns = enabled ? {
    days, bookEnabled, book,
    toggleBook: () => {
      localStorage.setItem(bookKey, book ? '0' : '1');
      setBookChoice({ key: bookKey, visible: !book });
    },
    toggle: () => {
      localStorage.setItem(preference, days ? '0' : '1');
      setChoice({ preference, days: !days });
    },
    ages: ageKey && ages?.key === ageKey ? ages.values : undefined,
    message: ageKey && ages?.key !== ageKey ? 'ledger.ageLoading' :
      ageKey && ages?.error ? 'ledger.ageUnavailable' : '',
  } : null;
  return { ...range, columns, days, book, reload, status, loading: Boolean(key && !current) };
}

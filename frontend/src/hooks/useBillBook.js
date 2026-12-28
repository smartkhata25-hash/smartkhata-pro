import { useEffect, useState } from 'react';

const base = (process.env.REACT_APP_API_BASE_URL || '').replace(/\/+$/, '') + '/api/print-settings';
const readUrl = base + '/bill-book';
const writeUrl = base + '/sales/bill-book';
export const bookChanged = 'sales:book:changed';
// Share just the verified flag across online sale screens for this sign-in.
let session;
let request;
const subscribers = new Set();

function refreshOtherTab(event) {
  if (event.key !== bookChanged || !session || session !== localStorage.getItem('token')) return;
  request = null;
  if (!subscribers.size) return;
  const token = session;
  const pending = access(token);
  request = pending;
  pending.then(value => {
    if (request === pending) subscribers.forEach(update => update({ token, value }));
  }).catch(error => {
    if (request !== pending) return;
    request = null;
    subscribers.forEach(update => update({ token, error }));
  });
}

async function access(token, enabled) {
  if (!token) throw new Error('book.auth');
  const saving = enabled !== undefined;
  let response;
  try {
    response = await fetch(saving ? writeUrl : readUrl, {
      method: saving ? 'PUT' : 'GET',
      headers: { Authorization: 'Bearer ' + token, ...(saving ? { 'Content-Type': 'application/json' } : {}) },
      body: saving ? JSON.stringify({ enabled }) : undefined,
      cache: 'no-store',
    });
  } catch {
    throw new Error('book.unreachable');
  }
  if (!response.ok) {
    const labels = { 401: 'book.auth', 403: 'book.denied', 404: 'book.missing', 405: 'book.missing' };
    throw Object.assign(new Error(labels[response.status] || 'book.server'), { status: response.status });
  }
  const data = await response.json().catch(() => null);
  if (typeof data?.enabled !== 'boolean' || (saving && data.enabled !== enabled)) {
    throw new Error('book.response');
  }
  return data.enabled;
}

export async function saveBillBook(enabled) {
  const token = localStorage.getItem('token');
  const value = await access(token, enabled);
  if (token !== localStorage.getItem('token')) throw new Error('book.auth');
  session = token;
  request = Promise.resolve(value);
  subscribers.forEach(update => update({ token, value }));
  window.dispatchEvent(new Event(bookChanged));
  // A successful server write stays successful even if the browser blocks cross-tab storage.
  try {
    localStorage.setItem(bookChanged, String(Date.now()));
  } catch {
    // The current tab has already received the confirmed value.
  }
}

export default function useBillBook(online = true, verify = false, attempt = 0) {
  const token = online ? localStorage.getItem('token') : null;
  const [state, setState] = useState(null);
  useEffect(() => {
    if (!token) return undefined;
    if (attempt) setState(null);
    if (verify || session !== token || !request) {
      session = token;
      request = access(token);
    }
    const pending = request;
    subscribers.add(setState);
    window.addEventListener('storage', refreshOtherTab);
    pending.then(value => {
      if (pending === request && subscribers.has(setState)) setState({ token, value });
    }).catch(error => {
      if (pending !== request) return;
      request = null;
      if (subscribers.has(setState)) setState({ token, error });
    });
    return () => {
      subscribers.delete(setState);
      if (!subscribers.size) window.removeEventListener('storage', refreshOtherTab);
    };
  }, [token, verify, attempt]);
  if (online && !token) return { error: new Error('book.auth') };
  return state?.token === token ? state : null;
}

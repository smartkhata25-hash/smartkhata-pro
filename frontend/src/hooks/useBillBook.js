import { useEffect, useState } from 'react';

const url = process.env.REACT_APP_API_BASE_URL + '/api/print-settings/bill-book';
// Share just the verified flag across online sale screens for this sign-in.
let session;
let request;
const subscribers = new Set();
const settingsKey = 'sales:book:changed';

function refreshOtherTab(event) {
  if (event.key !== settingsKey || !session || session !== localStorage.getItem('token')) return;
  request = null;
  if (!subscribers.size) return;
  const token = session;
  const pending = access(token);
  request = pending;
  pending.then(value => {
    if (request === pending) subscribers.forEach(update => update({ token, value }));
  }).catch(() => {
    if (request !== pending) return;
    request = null;
    subscribers.forEach(update => update({ token, error: true }));
  });
}


async function access(token, enabled) {
  const response = await fetch(url, {
    method: enabled === undefined ? 'GET' : 'PUT',
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: enabled === undefined ? undefined : JSON.stringify({ enabled }),
    cache: 'no-store',
  });
  if (!response.ok) throw new Error('book.failed');
  return (await response.json()).enabled === true;
}

export async function saveBillBook(enabled) {
  const token = localStorage.getItem('token');
  const value = await access(token, enabled);
  if (token !== localStorage.getItem('token')) return;
  session = token;
  request = Promise.resolve(value);
  localStorage.setItem(settingsKey, String(Date.now()));
  subscribers.forEach(update => update({ token, value }));
}

export default function useBillBook(online = true, verify = false) {
  const token = online ? localStorage.getItem('token') : null;
  const [state, setState] = useState(null);
  useEffect(() => {
    if (!token) return undefined;
    if (verify || session !== token || !request) {
      session = token;
      request = access(token);
    }
    const pending = request;
    subscribers.add(setState);
    window.addEventListener('storage', refreshOtherTab);
    pending.then(value => {
      if (pending === request && subscribers.has(setState)) setState({ token, value });
    }).catch(() => {
      if (pending !== request) return;
      request = null;
      if (subscribers.has(setState)) setState({ token, error: true });
    });
    return () => {
      subscribers.delete(setState);
      if (!subscribers.size) window.removeEventListener('storage', refreshOtherTab);
    };
  }, [token, verify]);
  return state?.token === token ? state : null;
}

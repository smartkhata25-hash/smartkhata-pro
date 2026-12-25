import { useEffect, useState } from 'react';
import axios from 'axios';
import { getStoredUser, hasPermission, isOwner } from '../utils/permissionHelper';
import { isModuleEnabled, MODULE_KEYS } from '../utils/moduleConfig';
import { eraseInventory, mergeInventory, persistSnapshot, readSnapshot } from './inventoryCache';

const url = process.env.REACT_APP_API_BASE_URL + '/api/products/sync';
const mutationKey = 'trading:inventory:changed';
const empty = { products: [], settings: { enabled: false, lastUsed: 0 } };
const listeners = new Set();
let session;
let generation = 0;
let pending;
let snapshot;
let memoryAt = 0;
let loading;

export function inventoryIdentity() {
  const user = getStoredUser();
  const token = localStorage.getItem('token');
  const actor = user?._id || user?.id || localStorage.getItem('userId');
  if (!user || !token || !actor || !isModuleEnabled(user, MODULE_KEYS.TRADING) ||
      !(hasPermission('products.view') || hasPermission('inventory.view'))) return '';
  try {
    const payload = JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
    if (String(payload.id) !== String(actor) || !payload.exp || payload.exp * 1000 <= Date.now()) return '';
  } catch {
    return '';
  }
  return JSON.stringify([url, token, actor, user.businessOwnerId || actor,
    user.accountRole || 'owner', user.permissions, user.permissionModules, user.enabledModules]);
}

export function clearInventoryCache() {
  session = null;
  generation++;
  snapshot = pending = loading = null;
  try {
    sessionStorage.removeItem('products');
    sessionStorage.removeItem('inventory_version');
  } catch {
    // The legacy cache is never used by this module.
  }
  void eraseInventory();
}

function publish(identity, status, data) {
  listeners.forEach(listener => listener({ identity, status, data }));
}

export function inventoryChanged(notify = true) {
  generation++;
  pending = null;
  if (notify) {
    try {
      localStorage.setItem(mutationKey, String(Date.now()));
    } catch {
      // The authoritative revision is always checked on re-entry.
    }
  }
  if (listeners.size) void synchronize();
}

function inMemory(identity) {
  return session === identity && Date.now() - memoryAt < 86400000 ? snapshot : null;
}

function synchronize() {
  const identity = inventoryIdentity();
  if (!identity) {
    clearInventoryCache();
    publish(identity, 'denied', null);
    return Promise.resolve();
  }
  if (identity !== session) {
    if (session) clearInventoryCache();
    session = identity;
    loading = null;
  }
  if (pending) return pending;
  const stamp = ++generation;
  const valid = () => generation === stamp && session === identity && inventoryIdentity() === identity;
  const cost = hasPermission('products.view_cost') || hasPermission('products.edit');
  const owner = isOwner();
  const token = localStorage.getItem('token');
  const cached = inMemory(identity);
  // A staff permission may be revoked on another device. Do not reveal persisted
  // rows to a returning staff session until this request confirms its visibility.
  if (!cached && !loading) loading = readSnapshot(identity, cost);
  pending = (async () => {
    const base = cached || await loading;
    if (!valid()) return;
    if (base && owner) publish(identity, 'refreshing', base);
    else publish(identity, 'refreshing', null);
    const fetchSync = revision => axios.get(url, {
      headers: { Authorization: 'Bearer ' + token },
      params: revision ? { revision } : {},
    });
    try {
      const { data } = await fetchSync(base?.revision);
      if (!valid()) return;
      let next;
      try {
        next = mergeInventory(base, data, cost);
      } catch (error) {
        if (!base) throw error;
        // An unusable delta must never advance the revision on its own.
        const full = await fetchSync();
        if (!valid()) return;
        next = mergeInventory(null, full.data, cost);
      }
      if (!valid()) return;
      loading = null;
      snapshot = next;
      memoryAt = Date.now();
      publish(identity, 'ready', next);
      if (next !== base) {
        void persistSnapshot(identity, next, () => session === identity && snapshot === next);
      }
    } catch (error) {
      if (!valid()) return;
      if ([401, 403].includes(error.response?.status)) {
        clearInventoryCache();
        publish(identity, 'denied', null);
        return;
      }
      publish(identity, 'stale', owner ? base : null);
    }
  })().finally(() => {
    if (stamp === generation) pending = null;
  });
  return pending;
}

if (typeof window !== 'undefined') {
  window.addEventListener('storage', event => {
    if (event.key === mutationKey) {
      inventoryChanged(false);
    } else if (session && session !== inventoryIdentity()) {
      clearInventoryCache();
      publish('', 'denied', null);
    }
  });
}

export function useInventorySync(active, routeKey) {
  const identity = active ? inventoryIdentity() : '';
  const [view, setView] = useState(null);
  useEffect(() => {
    if (!active) return undefined;
    // Re-check the token on expiry too, even when this tab never loses focus.
    let timer;
    const expire = () => {
      if (inventoryIdentity() !== identity) {
        setView(null);
        clearInventoryCache();
        return;
      }
      const claims = JSON.parse(atob(localStorage.getItem('token').split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
      timer = setTimeout(expire, Math.min(claims.exp * 1000 - Date.now() + 1, 2147483647));
    };
    if (identity) expire();
    listeners.add(setView);
    void synchronize();
    const onReturn = event => {
      if (event.persisted || event.type === 'online') void synchronize();
    };
    window.addEventListener('pageshow', onReturn);
    window.addEventListener('online', onReturn);
    return () => {
      clearTimeout(timer);
      listeners.delete(setView);
      window.removeEventListener('pageshow', onReturn);
      window.removeEventListener('online', onReturn);
    };
  }, [active, identity, routeKey]);

  const current = active && view?.identity === identity ? view : null;
  const data = current ? current.data : (identity && isOwner() ? inMemory(identity) : null);
  return { ...(data || empty), status: active ? (identity ? current?.status || 'refreshing' : 'denied') : '', retry: synchronize };
}

// Only the online Trading inventory owns this schema. Never seed it from an
// invoice dropdown, a local/offline store, or an earlier unscoped product list.
const version = 1;
const database = 'trading-inventory-v1';
const table = 'snapshots';
const maxAge = 7 * 86400000;
const validId = id => typeof id === 'string' && /^[0-9a-f]{24}$/i.test(id);
const validRevision = key => typeof key === 'string' && /^[A-Za-z0-9_-]{43}$/.test(key);

function check(ok) {
  if (!ok) throw new Error('inventory.invalidSnapshot');
}

function decodeRows(rows, settings, canSeeCost) {
  const ids = new Set();
  return rows.map(row => {
    check(Array.isArray(row) && (row.length === 13 || row.length === 14));
    const [_id, name, rackNo, description, category, categoryName, unit, unitCost, salePrice,
      lowStockThreshold, stock, url, mimeType, itemCode] = row;
    check(validId(_id) && !ids.has(_id) && (!category || validId(category)));
    ids.add(_id);
    check([name, rackNo, description, categoryName, unit, url, mimeType].every(v => typeof v === 'string'));
    check([salePrice, lowStockThreshold, stock].every(Number.isFinite));
    check(unitCost === null || (canSeeCost && Number.isFinite(unitCost)));
    check(itemCode === undefined || (settings.enabled && typeof itemCode === 'string'));
    return {
      _id, name, rackNo, description, unit, salePrice, lowStockThreshold, stock,
      ...(unitCost !== null ? { unitCost } : {}),
      ...(itemCode ? { itemCode } : {}),
      isLowStock: stock <= lowStockThreshold, isNegativeStock: stock < 0,
      categoryId: category ? { _id: category, name: categoryName } : null,
      image: { url, mimeType },
    };
  });
}

function patch(previous, data) {
  check(data.base === previous?.revision && previous && Array.isArray(data.changes) && Array.isArray(data.removed));
  const skip = new Set(data.removed);
  check(skip.size === data.removed.length);
  const rows = new Array(data.count);
  for (const [position, row] of data.changes) {
    check(Number.isInteger(position) && position >= 0 && position < data.count && !rows[position]);
    check(!skip.has(row[0]));
    rows[position] = row;
    skip.add(row[0]);
  }
  let pos = 0;
  for (const row of previous.rows) {
    if (skip.delete(row[0])) continue;
    while (rows[pos]) pos++;
    check(pos < rows.length);
    rows[pos++] = row;
  }
  check(data.removed.every(id => !skip.has(id)) && !rows.includes(undefined));
  return rows;
}

export function mergeInventory(previous, response, canSeeCost) {
  check(validRevision(response?.revision));
  if (response.revision === previous?.revision) return previous;
  const { revision, settings, count } = response;
  check(Number.isSafeInteger(count) && count >= 0 && count <= 1000000);
  check(typeof settings?.enabled === 'boolean' && Number.isSafeInteger(settings.lastUsed));
  const rows = response.rows || patch(previous, response);
  check(Array.isArray(rows) && rows.length === count);
  return { revision, settings, rows, products: decodeRows(rows, settings, canSeeCost) };
}

// The sign-in credential and full permission context never enter IndexedDB.
// Authenticated encryption also rejects partial records or modified stock values.
async function credentials(identity) {
  const source = new TextEncoder().encode('trading:products:' + version + ':' + identity);
  const material = await crypto.subtle.digest('SHA-256', source);
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', material));
  const key = await crypto.subtle.importKey('raw', material, 'AES-GCM', false, ['encrypt', 'decrypt']);
  return { key, id: Array.from(digest, b => b.toString(16).padStart(2, '0')).join('') };
}

let connection;
function open() {
  if (!connection) {
    connection = new Promise((resolve, reject) => {
      const req = indexedDB.open(database, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(table);
      req.onblocked = req.onerror = () => reject(new Error('Inventory storage unavailable'));
      req.onsuccess = () => {
        const db = req.result;
        db.onversionchange = () => { db.close(); connection = null; };
        resolve(db);
      };
    }).catch(error => {
      connection = null;
      throw error;
    });
  }
  return connection;
}

async function transaction(mode, command) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(table, mode);
    const result = command(tx.objectStore(table));
    tx.oncomplete = () => resolve(result?.result);
    tx.onabort = () => reject(tx.error || new Error('Inventory storage failed'));
  });
}

export async function readSnapshot(identity, cost) {
  if (typeof indexedDB === 'undefined' || !window.crypto?.subtle) return null;
  try {
    const { key, id } = await credentials(identity);
    const entry = await transaction('readonly', store => store.get(id));
    if (!entry) return null;
    const bytes = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: entry.iv }, key, entry.ciphertext);
    const parsed = JSON.parse(new TextDecoder().decode(bytes));
    check(parsed.version === version && parsed.saved <= Date.now() && Date.now() - parsed.saved < maxAge);
    return mergeInventory(null, parsed, cost);
  } catch {
    return null;
  }
}

export async function persistSnapshot(identity, snapshot, active) {
  if (typeof indexedDB === 'undefined' || !window.crypto?.subtle) return;
  try {
    const { key, id } = await credentials(identity);
    if (!active()) return;
    const { rows, revision, settings } = snapshot;
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const bytes = new TextEncoder().encode(JSON.stringify({
      version, saved: Date.now(), revision, settings, count: rows.length, rows,
    }));
    const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, bytes);
    await transaction('readwrite', store => {
      if (!active()) return undefined;
      const put = store.put({ iv, ciphertext }, id);
      // Keep a bounded set of session snapshots; older logins cannot be decrypted.
      const keys = store.getAllKeys();
      keys.onsuccess = () => keys.result.filter(value => value !== id).slice(0, -2)
        .forEach(value => store.delete(value));
      return put;
    });
  } catch {
    // A blocked or full browser store must not prevent the online ledger from loading.
  }
}

export async function eraseInventory() {
  if (typeof indexedDB === 'undefined') return;
  try {
    await transaction('readwrite', store => store.clear());
  } catch {
    // Session changes have already discarded the in-memory key.
  }
}

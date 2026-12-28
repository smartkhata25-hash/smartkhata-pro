const MUTATION_METHODS = new Set(['post', 'put', 'patch', 'delete']);
const FINANCE = ['accounts', 'outstanding'];
const COMMERCIAL = ['operations', ...FINANCE, 'yarn', 'fabric'];

export const weavingMutationSources = ({ url = '', method, params, data } = {}) => {
  if (!MUTATION_METHODS.has(method?.toLowerCase())) return [];
  const path = url.split('?')[0];
  const scoped = path.match(/\/api\/weaving\/([^/]+)(?:\/([^/]+))?/);
  if (scoped) {
    const [, area, section] = scoped;
    if (path.endsWith('/precheck')) return [];
    if (area === 'commercial') {
      if (section === 'payments' || section === 'parties') return FINANCE;
      if (section === 'purchases') return COMMERCIAL;
      if (section === 'sizing') return ['operations', ...FINANCE, 'yarn', 'sizing'];
    }
    if (area === 'employees') return ['employee', 'accounts', 'operations', 'attendance'];
    if (area === 'attendance') return ['attendance'];
    if (area === 'operations' && section === 'looms') return ['looms'];
    if (area === 'operations' && section === 'masters') return ['yarn', 'sizing', 'fabric'];
    if (area === 'folding') return ['operations', 'fabric'];
    if (area === 'stock-control') return ['operations', 'yarn', 'fabric'];
    if (area === 'yarn-stock') return ['operations', 'yarn'];
    if (area === 'sales' || area === 'beams' || area === 'operations') return COMMERCIAL;
    if (area === 'reports' && section === 'costing') return ['operations'];
    return [];
  }

  const sharedPath = path.match(/\/api\/(accounts|expense|journal)(?:\/|$)/)?.[1];
  if (!sharedPath) return [];
  let body = data;
  if (typeof data === 'string') {
    try { body = JSON.parse(data); } catch { body = null; }
  }
  const query = new URLSearchParams(url.split('?')[1] || '');
  const scope = params?.moduleScope || params?.scope || query.get('moduleScope') || query.get('scope') ||
    body?.get?.('moduleScope') || body?.moduleScope;
  if (sharedPath === 'accounts' && ['weaving', 'shared', 'both'].includes(scope)) return ['accounts'];
  if (scope !== 'weaving') return [];
  return sharedPath === 'expense' ? ['accounts', 'operations'] : ['accounts', 'operations', 'employee', 'outstanding'];
};

// Keep one request per source, even when both views subscribe. A write during
// an in-flight read invalidates that read and queues one replacement.
export const createWeavingOverviewStore = (loaders) => {
  let snapshot = {};
  let timer;
  const listeners = new Set();
  const demand = new Map();
  const versions = new Map();
  const pending = new Set();

  const publish = (next) => {
    snapshot = next;
    listeners.forEach((listener) => listener());
  };

  const startRequest = (key) => {
    const version = versions.get(key);
    pending.add(key);
    Promise.resolve().then(loaders[key]).catch(() => null).then((value) => {
      if (versions.get(key) === version) publish({ ...snapshot, [key]: value ?? null });
    }).finally(() => {
      pending.delete(key);
      if (demand.get(key) && !(key in snapshot)) schedule();
    });
  };

  function schedule() {
    if (timer !== undefined) return;
    timer = setTimeout(() => {
      timer = undefined;
      for (const [key, count] of demand) {
        if (!count || key in snapshot || pending.has(key)) continue;
        startRequest(key);
      }
    }, 60);
  }

  return {
    getSnapshot: () => snapshot,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    observe(keys) {
      keys.forEach((key) => demand.set(key, (demand.get(key) || 0) + 1));
      schedule();
      return () => keys.forEach((key) => demand.set(key, demand.get(key) - 1));
    },
    invalidate(keys = Object.keys(loaders)) {
      const next = { ...snapshot };
      keys.forEach((key) => {
        delete next[key];
        versions.set(key, (versions.get(key) || 0) + 1);
      });
      publish(next);
      schedule();
    },
  };
};

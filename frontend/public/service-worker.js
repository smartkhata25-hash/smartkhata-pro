/* eslint-disable no-restricted-globals */
const scope = new URL(self.registration.scope);
const prefix = `smartkhata-public-shell:${scope.pathname}:`;
const pointer = `${prefix}active`;
const pointerKey = new URL('__offline_public_shell_version', scope).href;
const indexKey = new URL('index.html', scope).href;
let updating;

function publicAsset(url) {
  return url.origin === scope.origin && url.pathname.startsWith(scope.pathname) && !url.search &&
    /^static\/(js|css|media)\/[A-Za-z0-9_-][A-Za-z0-9._-]*\.(js|css|png|jpg|jpeg|webp|svg|ttf|woff2?)$/.test(url.pathname.slice(scope.pathname.length));
}

async function publicFetch(url, cache = 'no-store') {
  const response = await fetch(url, { credentials: 'omit', cache, redirect: 'error' });
  if (!response.ok) throw new Error('Public shell unavailable.');
  return response;
}

async function activeCache() {
  const current = await (await caches.open(pointer)).match(pointerKey);
  return current?.text();
}

async function update() {
  const manifestResponse = await publicFetch(new URL('asset-manifest.json', scope));
  const raw = await manifestResponse.text();
  const index = await publicFetch(indexKey);
  if (!/^text\/html/i.test(index.headers.get('Content-Type') || '')) throw new Error('Public shell index invalid.');
  const html = await index.clone().text();
  const versionInput = new TextEncoder().encode(JSON.stringify([raw, html]));
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', versionInput));
  const version = prefix + [...hash].map((byte) => byte.toString(16).padStart(2, '0')).join('');
  const previous = await activeCache();
  if (previous === version && await caches.has(version)) return;
  const manifest = JSON.parse(raw);
  const urls = [...new Set(Object.values(manifest.files || {}).map((path) => new URL(path, scope).href))]
    .filter((url) => publicAsset(new URL(url)));
  if (!urls.length) throw new Error('Public shell manifest invalid.');
  const candidate = await caches.open(version);
  const kept = previous && await caches.has(previous) ? await caches.open(previous) : null;
  try {
    await candidate.put(indexKey, index);
    for (const url of urls) {
      // A content-hashed name never changes its bytes, so an already saved copy is reused.
      const hashed = /\.[a-f0-9]{8,}\./.test(new URL(url).pathname);
      const saved = hashed && kept && await kept.match(url);
      if (saved) { await candidate.put(url, saved); continue; }
      const response = await publicFetch(url, hashed ? 'default' : 'no-store');
      if (/^text\/html/i.test(response.headers.get('Content-Type') || '')) throw new Error('Public asset invalid.');
      await candidate.put(url, response);
    }
    await (await caches.open(pointer)).put(pointerKey, new Response(version));
  } catch (error) {
    await caches.delete(version);
    throw error;
  }
  for (const key of await caches.keys()) {
    if (key.startsWith(prefix) && ![pointer, previous, version].includes(key)) await caches.delete(key);
  }
}

function refresh() {
  if (!updating) updating = update().finally(() => { updating = undefined; });
  return updating;
}

self.addEventListener('install', (event) => event.waitUntil(refresh().then(() => self.skipWaiting())));
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));
self.addEventListener('message', (event) => {
  if (event.data === 'UPDATE_PUBLIC_SHELL') event.waitUntil(refresh().catch(() => {}));
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET' || event.request.headers.has('Authorization')) return;
  const url = new URL(event.request.url);
  const navigation = event.request.mode === 'navigate' && url.origin === scope.origin &&
    [scope.pathname, new URL(indexKey).pathname].includes(url.pathname) && !url.search;
  if (!navigation && !publicAsset(url)) return;
  event.respondWith((async () => {
    const current = await activeCache();
    const cached = current && await (await caches.open(current)).match(navigation ? indexKey : url.href);
    if (navigation) {
      try { return await fetch(event.request); } catch (error) { if (cached) return cached; throw error; }
    }
    return cached || fetch(event.request);
  })());
});

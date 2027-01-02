// Complete, integrity-checked releases. Open pages stay pinned to their release;
// a refresh selects the new release for the next navigation, never per-file.
const CACHE = 'today-dashboard-v16';
const SHELL = [
  './', 'index.html', 'styles.css', 'styles/daylight.css', 'styles/tools.css', 'styles/family.css', 'styles/family-story.css', 'fonts/BricolageGrotesque.woff2', 'fonts/Figtree.woff2', 'fonts/Rubik-Hebrew.woff2', 'manifest.webmanifest',
  'icons/icon.svg', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/badge-96.png',
  'js/app.js', 'js/commit.js', 'js/data.js', 'js/doc.js', 'js/dates.js', 'js/parse.js', 'js/schedule.js',
  'js/record.js', 'js/merge.js', 'js/archive.js', 'js/sync.js', 'js/hebrewSync.js', 'js/hebrew-voice.js', 'js/duolingo.js', 'js/gemini.js', 'js/look.js', 'js/layout.js', 'js/flags.js', 'js/changes.js', 'js/calendar.js', 'js/attention.js', 'js/connections.js', 'js/gym.js', 'js/checkins.js',
  'js/plan-state.js', 'js/ui/agenda.js', 'js/push-client.js',
  'js/workflow.js', 'js/goal-review.js', 'js/ui/outcome.js',
  'js/version.js', 'js/ui/dom.js', 'js/ui/today.js', 'js/ui/side.js', 'js/ui/edit.js', 'js/ui/settings.js', 'js/ui/checkin.js', 'js/ui/note.js',
  'js/ui/widgets.js', 'js/ui/flags.js', 'js/ui/changes.js', 'js/ui/claude.js', 'js/ui/sources.js', 'js/ui/gym.js', 'js/ui/hebrew.js', 'js/ui/countdown.js', 'js/ui/big.js',
  'js/ui/training.js',
  'js/usage.js', 'js/close.js', 'js/ui/close.js', 'js/morning.js', 'js/ui/morning.js', 'js/sky.js', 'js/timeline.js', 'js/header.js', 'js/needs.js', 'js/tiles.js', 'js/ui/sky.js', 'js/ui/timeline.js', 'js/ui/tiles.js', 'js/ui/needs.js', 'js/food.js', 'js/photos.js', 'js/ui/snap.js', 'js/ui/fuel.js', 'js/coach.js', 'js/ui/coach.js', 'js/ui/hebrewlog.js', 'js/travel.js', 'js/eu.js', 'js/ui/eu.js', 'js/hours.js', 'js/money.js', 'js/money-rules.js', 'js/money-import.js', 'js/statements.js', 'js/pdftext.js', 'js/ui/statements.js', 'js/london.js', 'js/private.js', 'js/family.js', 'js/family-images.js', 'js/family-story.js', 'js/cites.js', 'js/ui/family.js', 'js/ui/family-images.js', 'js/ui/family-story.js', 'js/ui/cites.js', 'js/ui/money.js', 'js/forecast.js', 'js/ui/forecast.js', 'js/home-money.js', 'js/ui/home-money.js', 'js/ui/today-tile.js', 'js/ui/london.js', 'js/ui/svg.js', 'js/vendor/leaflet/leaflet.js', 'js/vendor/leaflet/leaflet.css', 'js/nudges.js', 'js/review.js', 'js/ui/review.js', 'js/letter.js', 'js/ui/letter.js', 'js/docstore.js', 'js/jobs.js', 'js/library.js', 'js/ui/timedrag.js', 'js/glance.js',
  'js/map/hex.js', 'js/map/engine.js', 'js/map/files.js', 'js/bigstore.js', 'js/map/summary.js', 'js/map/points.js', 'js/ui/map.js', 'js/ui/map-art.js', 'js/map/terrain-atlas.js', 'icons/terrain.webp', 'js/map/finds-atlas.js', 'icons/finds.webp', 'js/map/roads-atlas.js', 'icons/roads.webp',
];

const META = 'today-dashboard-meta';
const scope = self.registration.scope;
const absolute = (path) => new URL(path, scope).href;
const metaKey = (name) => absolute('__cache/' + encodeURIComponent(name));
const shellKeys = new Set(SHELL.map(absolute));
const owned = (name) => /^today-dashboard-v\d+-[a-f0-9]{64}$/.test(name) || /^dash-v[1-9]$/.test(name);
const digest = async (data) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', data)), (b) => b.toString(16).padStart(2, '0')).join('');
let refreshing = null;

async function readMeta(name) {
  const value = await (await caches.open(META)).match(metaKey(name));
  return value ? value.text() : null;
}
async function writeMeta(name, value) {
  await (await caches.open(META)).put(metaKey(name), new Response(value));
}
async function activeCache() {
  return await readMeta('active') || ((await caches.keys()).includes('dash-v9') ? 'dash-v9' : null);
}

async function publish(name) {
  const previous = await activeCache();
  // Persist pins before publishing. They survive the worker being suspended.
  for (const client of await self.clients.matchAll({ type: 'window', includeUncontrolled: true })) {
    if (client.url.startsWith(scope) && !await readMeta('client:' + client.id)) {
      await writeMeta('client:' + client.id, previous || name);
    }
  }
  if (previous && previous !== name) await writeMeta('previous', previous);
  await writeMeta('active', name);
}

async function cleanup() {
  const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  const keep = new Set([await activeCache(), await readMeta('previous')]);
  for (const client of clients) keep.add(await readMeta('client:' + client.id));
  for (const key of await caches.keys()) if (owned(key) && !keep.has(key)) await caches.delete(key);
  const live = new Set(clients.map((c) => metaKey('client:' + c.id)));
  const meta = await caches.open(META);
  for (const request of await meta.keys()) {
    if (decodeURIComponent(new URL(request.url).pathname).includes('/__cache/client:') && !live.has(request.url)) await meta.delete(request);
  }
}

async function download() {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), 25000);
  try {
    const manifestResponse = await fetch(absolute('release.json'), { cache: 'no-store', signal: abort.signal });
    if (!manifestResponse.ok) throw new Error('Release manifest unavailable');
    const manifest = await manifestResponse.json();
    if (!/^[a-f0-9]{64}$/.test(manifest.id) || !manifest.files || Object.keys(manifest.files).length !== SHELL.length
      || !SHELL.every((path) => /^[a-f0-9]{64}$/.test(manifest.files[path]))) throw new Error('Invalid release manifest');
    const name = CACHE + '-' + manifest.id;
    // All responses must match this manifest. A deployment changing halfway through
    // download fails safely, leaving the prior release active.
    const responses = await Promise.all(SHELL.map(async (path) => {
      const response = await fetch(absolute(path), { cache: 'reload', signal: abort.signal });
      if (!response.ok || await digest(await response.clone().arrayBuffer()) !== manifest.files[path]) throw new Error('Incomplete release: ' + path);
      return [absolute(path), response];
    }));
    const cache = await caches.open(name);
    await Promise.all(responses.map(([url, response]) => cache.put(url, response)));
    await publish(name);
    // Publication succeeded. Cleanup is best effort and must not hide the update.
    await cleanup().catch(() => {});
  } finally { clearTimeout(timer); }
}

function refresh() {
  if (!refreshing) refreshing = download().finally(() => { refreshing = null; });
  return refreshing;
}

self.addEventListener('install', (e) => {
  e.waitUntil(refresh().then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(cleanup().then(() => self.clients.claim()));
});
self.addEventListener('message', (e) => {
  if (e.data?.type !== 'refresh') return;
  e.waitUntil(refresh().then(() => e.ports[0]?.postMessage({ ok: true }), () => e.ports[0]?.postMessage({ ok: false })));
});
// Check-in pings (docs/superpowers/specs/2026-09-26-checkins-design.md): the planner encrypts each
// one for this device; the browser decrypts it and hands over { title, body, url, tag }.
self.addEventListener('push', (e) => {
  let data = {};
  try { data = e.data ? e.data.json() : {}; } catch { data = { body: e.data?.text?.() ?? '' }; }
  e.waitUntil(self.registration.showNotification(data.title || 'Dashboard', {
    body: data.body || '', tag: data.tag || 'checkin', data: { url: data.url || './' }, icon: 'icons/icon-192.png',
    // The status-bar icon is drawn from transparency alone, so the opaque app icon showed as a
    // white square; badge-96 is the logo's silhouette in white on transparent.
    badge: 'icons/badge-96.png',
  }));
});
// A tap: the open app shows that check-in, or the app opens at it.
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = new URL(e.notification.data?.url || './', scope).href;
  e.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const open = windows.find((c) => c.url.startsWith(scope));
    if (open) {
      await open.focus();
      open.postMessage({ type: 'open-checkin', url });
      return;
    }
    await self.clients.openWindow(url);
  })());
});
self.addEventListener('fetch', (e) => {
  const req = e.request;
  const url = new URL(req.url);
  const key = url.origin + url.pathname;
  if (req.method !== 'GET' || !shellKeys.has(key)) return;
  const response = (async () => {
    const navigation = req.mode === 'navigate';
    const name = navigation ? await activeCache() : (e.clientId && await readMeta('client:' + e.clientId)) || await activeCache();
    if (!name) return fetch(req); // no installed release yet
    if (navigation && e.resultingClientId) await writeMeta('client:' + e.resultingClientId, name);
    else if (e.clientId && !await readMeta('client:' + e.clientId)) await writeMeta('client:' + e.clientId, name);
    const cached = await (await caches.open(name)).match(key);
    // Never fill a missing file from an unrelated live release.
    return cached || new Response('This offline copy is incomplete. Reconnect and update the app.', { status: 503 });
  })();
  e.respondWith(response);
  e.waitUntil(response.then(() => {}, () => {}));
});

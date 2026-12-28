// Boot: one store, one render loop, the header, sync, and the day rollover.

import { createStore, DATA_KEY } from './data.js';
import { askGemini, geminiKeys, hebrewKeys } from './gemini.js';
import { longDate } from './dates.js';
import { dayCompletion, dayScore } from './schedule.js';
import { ensureCommitment } from './commit.js';
import { createGitHubClient, syncOnce, createSyncScheduler, mergeStoredEvents } from './sync.js';
import { syncHebrewProgress } from './hebrewSync.js';
import { renderToday } from './ui/today.js';
import { openTaskCard } from './ui/agenda.js';
import { renderSide, WIDGET_IDS, setArranging } from './ui/widgets.js';
import { openEditor } from './ui/edit.js';
import { openSettings } from './ui/settings.js';
import { repairPush } from './push-client.js';
import { checkinState, openCheckin } from './ui/checkin.js';
import { noteState } from './ui/note.js';
import { paintBig } from './ui/big.js';
import { resolveLook, THEME_COLORS } from './look.js';
import { LAYOUT_KEY, loadLayout, saveLayout, normalizeLayout } from './layout.js';
import { readLastSynced, writeLastSynced, waitingFlags, APP_VERSION } from './flags.js';
import { openFlagPanel } from './ui/flags.js';
import { createUpdater, runningBuild, IDLE_CHECK_GAP } from './version.js';
import { h } from './ui/dom.js';
import { plannerNotes, staleSince, visibleNotes, briefFor, offLine } from './calendar.js';
import { LOGOS } from './ui/sources.js';
import { syncLabel, headerModel, progressText } from './header.js';
import { placeFor } from './sky.js';
import { runMealPass } from './photos.js';
import { renderSky } from './ui/sky.js';
import { renderTiles, openTile } from './ui/tiles.js';
import { paintSnap, openSnap } from './ui/snap.js';
import { openHebrewLog } from './ui/hebrewlog.js';
import { openMorning } from './ui/morning.js';
import { chooseZoneRecord } from './travel.js';
import { TILES_KEY, loadTiles, saveTiles, normalizeTiles } from './tiles.js';
import { MAPS_KEY, loadCachedMaps, refreshMaps, ensureDayPlace } from './map/files.js';
import { createBigStore, idbBackend } from './bigstore.js';
import { loadCached, refreshFile, saveCached } from './private.js';
import { RULES_PATH, RULES_KEY, validRules } from './money-rules.js';
import { MONEY_PATH, MONEY_KEY, validMoney } from './money.js';
import { LONDON_PATH, LONDON_KEY, validLondon } from './london.js';
import { FAMILY_PATH, FAMILY_KEY, validFamily } from './family.js';
import { createImageLoader, fetchImage } from './family-images.js';
import { LETTERS_PATH, LETTERS_KEY, validLetters } from './letter.js';
import { openLetter } from './ui/letter.js';
import { createUsage, deviceOf } from './usage.js';
import { createDocStore, idbDocBackend, CHANNEL } from './docstore.js';
import { createArchiveLoader, archiveCache } from './archive.js';

// The document lives in IndexedDB (js/docstore.js), not localStorage, whose small allowance is shared
// with the Hebrew app at this address. Read before anything else starts: the store needs it whole.
// Where IndexedDB can't be used it stays in localStorage, as before.
const docStorage = createDocStore({
  backend: idbDocBackend(), legacy: localStorage,
  channel: typeof BroadcastChannel === 'function' ? new BroadcastChannel(CHANNEL) : null,
  onError: (message) => { try { usage.error(message, 'docstore'); } catch { /* only a measurement */ } },
});
await docStorage.ready();
const store = createStore({ storage: docStorage });
const ui = {
  noteFor: null, expandedGoals: new Set(), historyDay: null, editorDirty: false, closeEditor: null,
  // A past day Today's column shows, gone back to with ‹ (js/ui/timeline.js); null for today.
  viewDay: null,
  // The widget opened big (js/ui/big.js): its registry entry, or null.
  big: null,
  // Arrange mode (js/ui/widgets.js): toggled by #arrange-button, Escape, or Done.
  arranging: false,
  // The check-in card's page-only state (js/ui/checkin.js): what's typed or said, so a re-render
  // never loses it.
  checkin: checkinState(),
  // The note for Claude's draft (js/ui/note.js).
  note: noteState(),
};
const sync = { state: 'off', at: null, error: null };
// How the app gets used, in counts (js/usage.js): kept here as it happens, synced now and then.
const usage = createUsage({
  storage: localStorage,
  device: deviceOf(localStorage, { touch: typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches }),
  today: () => store.today(),
});
// The read-only pull from the Hebrew app's own sync file (js/hebrewSync.js): a separate repo and
// token from the main sync above, so its own state and words-known count for ⚙ to show.
const hebrew = { state: 'off', at: null, error: null, words: null, strong: null, live: null, gold: null };

// The widget arrangement (js/layout.js): kept on this device, never synced. A window at least
// 1500px wide shows two widget columns (the same media query as styles.css), a smaller one one.
const WIDE = matchMedia('(min-width: 1500px)');
let layout = loadLayout(localStorage, WIDGET_IDS);
// Daylight's tiles (js/tiles.js): this device's own too, started from the arrangement above.
let tiles = loadTiles(localStorage);
// The map's private files (js/map/files.js): the last good copies, refreshed with sync now and then.
// Kept in IndexedDB (js/bigstore.js), not localStorage: they are big, and localStorage's allowance is
// shared with the Hebrew app at this address. Read a moment after the page starts, so empty until then.
const bigFiles = createBigStore({ backend: idbBackend(), legacy: localStorage, keys: [MAPS_KEY] });
let maps = [];
bigFiles.ready().then(() => {
  if (maps.length) return;
  maps = loadCachedMaps(bigFiles);
  if (maps.length) { lockDay(); if (canRun()) render(); }
}).catch(() => { /* no saved maps: the next sync fetches them */ });
let mapsAt = 0;
// Money's ledger and London's areas (js/private.js): private files too, read on the same half-hour beat.
let money = loadCached(localStorage, MONEY_KEY, validMoney);
let rules = loadCached(localStorage, RULES_KEY, validRules);
let london = loadCached(localStorage, LONDON_KEY, validLondon);
// The family tree (js/family.js), researched with Claude: null until the sync repo has it.
let family = loadCached(localStorage, FAMILY_KEY, validFamily);
// Its pictures (js/family-images.js): downloaded with the sync key when first looked at, then kept here.
const familyFiles = idbBackend();
const familyImage = createImageLoader({
  kept: { get: (file) => familyFiles.get(`family-image:${file}`), put: (file, blob) => familyFiles.put(`family-image:${file}`, blob) },
  get(file) {
    const { token, repo } = store.settings();
    if (FAKE || !token || !repo) throw new Error('Pictures come from your sync repo: set up GitHub sync in ⚙ first.');
    return fetchImage({ token, repo, file });
  },
});
// The Sunday letters (js/letter.js), Claude's, null until there.
let letters = loadCached(localStorage, LETTERS_KEY, validLetters);
const MAPS_EVERY = 30 * 60 * 1000;

// Canned Gemini for local testing: only on localhost, only with ?fakegemini (or =<mode>). In
// fake mode the real keys are never read, and dev/fake-gemini.js answers instead of Google (the
// check-in summaries, js/ui/checkin.js).
const params = new URLSearchParams(location.search);
const FAKE = (['localhost', '127.0.0.1'].includes(location.hostname) && params.has('fakegemini'))
  ? (params.get('fakegemini') || 'ok') : null;

// Updates (js/version.js): the build this page was served, checked against the site on open, on
// focus and every ten minutes. A newer one is cached whole, then offered in the header and in ⚙.
// Read once, now: with no date on the page, document.lastModified is "the time you asked".
const updater = createUpdater({
  running: runningBuild(document.lastModified, performance.timeOrigin),
  worker: navigator.serviceWorker ?? null,
  onReady: () => renderHeader(),
});

const ctx = {
  store,
  ui,
  usage,
  render,
  updater,
  applyUpdate: () => updater.apply(() => location.reload()),
  openEditor: (opts) => openEditor(ctx, opts),
  openSettings: () => openSettings(ctx),
  syncNow: () => scheduler.now(),
  syncProblem: () => (sync.state === 'failing' ? sync.error : ''),
  // For Daylight's sky (js/ui/sky.js): the sync state, the header's words, whether flags are
  // waiting, hiding a line for today, and where the sun is reckoned from.
  syncState: () => sync,
  headerModel: () => headerModel({
    doc: store.doc(), today: store.today(), now: new Date(), hiddenNotes: hiddenNotes(), dayStartHour: store.settings().dayStartHour,
    saveProblem: store.saveError() ? "Couldn't save on this device. Export a backup from settings." : store.loadError(),
  }),
  flagWaiting: () => ctx.syncOn() && waitingFlags(store.doc(), ctx.lastSynced()).length > 0,
  hideNote: (day, text) => hideNote(day, text),
  place: () => placeFor(Intl.DateTimeFormat().resolvedOptions().timeZone, store.settings().place),
  hebrewSyncNow: () => scheduler.now(),
  hebrewSyncProblem: () => (hebrew.state === 'failing' ? hebrew.error : ''),
  hebrewStatus: () => ({ words: hebrew.words, at: hebrew.at }),
  // Whether sync is actually set up (never true in fake mode, which never syncs), and when it
  // last succeeded (js/flags.js): together these decide the ⚑'s teal "waiting" state.
  syncOn: () => !FAKE && !!store.settings().token && !!store.settings().repo,
  lastSynced: () => readLastSynced(localStorage),
  // What the app was doing right now, for the ⚑ panel (js/ui/flags.js) to capture the instant it
  // opens (js/flags.js's flagContext reads exactly this shape).
  flagState: () => ({
    now: new Date(),
    today: store.today(),
    settings: store.settings(),
    look: document.documentElement.dataset.theme,
    window: { width: innerWidth, height: innerHeight },
    columns: ctx.columnCount(),
    layout: ctx.layout(),
    arranging: ui.arranging,
    day: dayCompletion(store.doc(), store.today()),
    expandedGoals: ui.expandedGoals.size,
    historyDay: ui.historyDay,
    checkin: { error: ui.checkin.error },
    sync: { state: sync.state, error: sync.error, lastSynced: readLastSynced(localStorage) },
    hebrewKey: hebrewKeys(localStorage).length > 0,
    version: APP_VERSION,
    userAgent: navigator.userAgent,
  }),
  whenIdle,
  // Meals waiting to be estimated or uploaded (js/photos.js): a pass now, quietly.
  mealPass: () => runMealPass({ ctx }).catch(() => {}),
  // The widget arrangement, how many widget columns show, and every change to it: normalised,
  // saved on this device, drawn (js/ui/widgets.js).
  layout: () => layout,
  columnCount: () => (WIDE.matches ? 2 : 1),
  tiles: () => tiles,
  // The map's cities (js/ui/map.js): none until the sync repo has map files.
  maps: () => maps,
  // Money's ledger (js/money.js) and London's areas (js/london.js): null until the sync repo has them.
  money: () => money,
  // His rules for sorting statements (js/money-rules.js), null until the first import writes them.
  rules: () => rules,
  // Changes the ledger and the rules in the sync repo (js/ui/statements.js): `change(money, rules)`
  // gets the latest of both and returns { money?, rules? }. With `backup`, the ledger as it was is
  // kept first in money-backup.json, for "Undo the import".
  saveMoney: (opts) => saveMoney(opts),
  undoMoneyImport: (at) => undoMoneyImport(at),
  london: () => london,
  family: () => family,
  familyImage,
  letters: () => letters,
  setTiles(next) {
    tiles = normalizeTiles(next);
    saveTiles(localStorage, tiles);
    render();
  },
  setLayout(next) {
    layout = normalizeLayout(next, WIDGET_IDS);
    saveLayout(localStorage, layout);
    render();
  },
  // Gemini, for tidying a check-in's answer into a short note (js/ui/checkin.js).
  gemini: {
    fake: FAKE,
    // Every key to try, in order: the one in ⚙, then the Hebrew app's on this device.
    keys: () => (FAKE ? (FAKE === 'nokey' ? [] : ['fake-key']) : geminiKeys(store.settings(), localStorage)),
    async ask({ system, prompt, image = null, models, temperature, think }) {
      // The fake module is only ever loaded in fake mode; otherwise askGemini uses the real fetch.
      const fetch = FAKE ? (await import('../dev/fake-gemini.js')).fakeGeminiFetch(FAKE) : undefined;
      return askGemini({ keys: ctx.gemini.keys(), system, prompt, image, fetch, models, temperature, think });
    },
  },
};

// The app's own mic and its on-device speech model went on 27 Nov 2026 (the phone's keyboard dictates
// far better). A device that downloaded the model lets it go, once.
try {
  if (localStorage.getItem('dash_stt')) {
    localStorage.removeItem('dash_stt');
    globalThis.caches?.delete('transformers-cache').catch(() => {});
  }
} catch { /* nothing to let go */ }

let shownDay = store.today();


// The planner's notes under the date (js/calendar.js), each hidden with × on this device until the
// next day. Kept as "<day>|<note>"; only today's are kept.
const NOTES_HIDDEN_KEY = 'dash_notes_hidden';

function hiddenNotes() {
  try { return JSON.parse(localStorage.getItem(NOTES_HIDDEN_KEY)) ?? []; } catch { return []; }
}

function hideNote(day, text) {
  const keep = hiddenNotes().filter((k) => k.startsWith(`${day}|`));
  try { localStorage.setItem(NOTES_HIDDEN_KEY, JSON.stringify([...keep, `${day}|${text}`])); } catch { /* best effort */ }
  renderHeader();
}

// Which screen is showing (index.html's <head> script and applyLook keep data-screen right).
const daylight = () => document.documentElement.dataset.screen === 'daylight';

function renderHeader() {
  // In Daylight the sky is the header: every caller that refreshes the header (sync, updates) redraws it.
  if (daylight()) { renderSky(ctx); return; }
  const today = store.today();
  document.getElementById('date').textContent = longDate(today);
  const { done, total, pushed } = dayScore(store.doc(), today);
  document.getElementById('count').textContent = progressText(done, total, pushed.length);
  document.title = total ? `Dashboard · ${done}/${total}` : 'Dashboard';

  const warning = document.getElementById('save-warning');
  const problem = store.saveError() ? "Couldn't save on this device. Export a backup from settings." : store.loadError();
  warning.hidden = !problem;
  warning.textContent = problem ?? '';
  document.getElementById('update-ready').hidden = !updater.state().ready;
  document.getElementById('update-ready').title = updater.state().error ?? 'Reload into the downloaded update';

  // Under the date: Claude's brief, any time off today, then the planner's latest notes — each hidden with × for the rest of the day on this device.
  // The × leads each line, so it sits in the same place however long the note is.
  const notes = visibleNotes(plannerNotes(store.doc(), today), hiddenNotes(), today);
  const hidden = new Set(hiddenNotes());
  const shown = (text) => text && !hidden.has(`${today}|${text}`);
  const brief = briefFor(store.doc(), today);
  const off = offLine(store.doc(), today);
  const line = (cls, text, lead = null, action = null) => h('p', { class: cls },
    h('button', { class: 'link hide-note', type: 'button', title: 'Hide this note', 'aria-label': `Hide: ${text}`, onclick: () => hideNote(today, text) }, '×'),
    lead,
    h('span', {}, text),
    action);
  const mark = (logo, label) => {
    const el = h('span', { class: 'src', title: label, role: 'img', 'aria-label': label });
    el.innerHTML = LOGOS[logo]; // a fixed string from js/ui/sources.js, never data
    return el;
  };
  const notesEl = document.getElementById('planner-notes');
  notesEl.replaceChildren(...[
    shown(brief) ? line('brief', brief, mark('claude', 'From Claude')) : null,
    shown(off) ? line('off', off) : null,
    ...notes.map((text) => line('', text)),
  ].filter(Boolean));
  notesEl.hidden = !notesEl.children.length;
  const stale = staleSince(store.doc(), new Date());
  const plannerWarning = document.getElementById('planner-warning');
  plannerWarning.hidden = !stale;
  plannerWarning.textContent = stale ? `calendar planner hasn't run since ${stale}` : '';

  const status = document.getElementById('sync-status');
  const [text, title] = syncLabel(sync);
  status.textContent = text;
  status.title = title;
  status.classList.toggle('sync-failing', sync.state === 'failing');

  document.getElementById('flag-button').classList.toggle(
    'waiting', ctx.syncOn() && waitingFlags(store.doc(), ctx.lastSynced()).length > 0);

  const arrangeButton = document.getElementById('arrange-button');
  arrangeButton.textContent = ui.arranging ? 'Done' : 'Arrange';
  arrangeButton.setAttribute('aria-pressed', String(ui.arranging));
  document.querySelector('.today').classList.toggle('arranging', ui.arranging);
  document.getElementById('arrange-note').hidden = !ui.arranging;
  // pointer-events: none (styles.css) dims the list to the mouse while arranging;
  // inert keeps Tab off them too, and comes off again as soon as render() runs with Arrange off.
  document.getElementById('list').inert = ui.arranging;
}

// The look (js/look.js): data-theme on <html>, and the title bar's colour. index.html's inline
// script has already set both before the first paint; this keeps them right as the hours pass,
// on focus, and whenever ⚙ changes. Only touches the page when something actually changes.
// The screen not showing is emptied when the screen changes, so its old boxes (the classic note,
// a check-in card) can't catch dictation or a notification's focus while hidden.
function clearOtherScreen(screen) {
  const ids = screen === 'daylight' ? ['list', 'under', 'side'] : ['dl-sky', 'timeline', 'tiles'];
  for (const id of ids) document.getElementById(id)?.replaceChildren();
}

function applyLook() {
  const look = resolveLook(new Date(), store.settings());
  const root = document.documentElement;
  if (root.dataset.theme !== look) root.dataset.theme = look;
  // Daylight or the classic screen: ⚙ → Look → Screen, or ?daylight / ?classic for this visit (index.html's
  // <head> script made the same choice before the first paint).
  const screen = params.has('classic') ? 'classic' : params.has('daylight') || store.settings().screen !== 'classic' ? 'daylight' : 'classic';
  if (root.dataset.screen !== screen) {
    root.dataset.screen = screen;
    clearOtherScreen(screen);
    // The classic list is always today's, so a past day shown on Daylight goes with it.
    ui.viewDay = null;
  }
  const meta = document.querySelector('meta[name="theme-color"]');
  // On Daylight the sky sets it (js/ui/sky.js), so the title bar is the sky's own colour.
  if (meta && !daylight() && meta.getAttribute('content') !== THEME_COLORS[look]) meta.setAttribute('content', THEME_COLORS[look]);
}

function render() {
  if (daylight()) {
    renderSky(ctx);
    renderTiles(ctx);
  } else {
    renderHeader();
    renderToday(ctx);
    renderSide(ctx);
  }
  paintBig(ctx);
  paintSnap(ctx);
  if (!ui.openedLinkedTask && params.has('task') && store.doc().items[params.get('task')]) {
    ui.openedLinkedTask = true;
    queueMicrotask(() => openTaskCard(ctx, params.get('task')));
  }
}

// A storage-event save held back while typing/editing (see below), absorbed as soon as a sync
// is allowed to run rather than being lost.
let pendingStored = null;

// One GitHub client per file while the repo and key stay the same: each remembers the last version it
// read or wrote (js/sync.js), so a check that finds nothing new downloads nothing.
const clients = new Map();
function clientFor(token, repo, path = 'data.json') {
  const key = JSON.stringify([token, repo, path]);
  if (!clients.has(key)) clients.set(key, createGitHubClient({ token, repo, path }));
  return clients.get(key);
}

// The archive's year files (js/archive.js), kept in IndexedDB and downloaded once per version: merged
// into this copy on the first sync after a load and whenever the planner moves records, and left out
// of what this device writes to data.json.
const archive = createArchiveLoader({ cache: archiveCache(idbBackend()) });

async function runSync() {
  if (pendingStored) {
    store.absorbStored(pendingStored);
    pendingStored = null;
  }
  // Fake mode never contacts GitHub: it's local-only, testing Gemini, not sync.
  if (FAKE) { sync.state = 'off'; renderHeader(); return; }
  const { token, repo } = store.settings();
  if (!token || !repo) { sync.state = 'off'; renderHeader(); return; }
  if (!navigator.onLine) { sync.state = 'offline'; renderHeader(); return; }
  sync.state = 'syncing';
  renderHeader();
  try {
    // Recorded before the request, so a flag saved while this sync is still in flight still
    // counts as "waiting" (js/flags.js's waitingFlags).
    const started = new Date().toISOString();
    const t0 = performance.now();
    const result = await syncOnce({ store, client: clientFor(token, repo), archive });
    usage.synced({ ok: result.ok, ms: performance.now() - t0, kb: (docStorage.getItem(DATA_KEY)?.length ?? 0) / 1024, error: result.error ?? null });
    Object.assign(sync, result.ok
      ? { state: 'ok', at: new Date(), error: null }
      : { state: 'failing', error: result.error });
    if (result.ok) writeLastSynced(localStorage, started);
    return result;
  } catch (e) {
    Object.assign(sync, { state: 'failing', error: e.message });
    usage.synced({ ok: false, error: e.message });
    return { ok: false, error: e.message };
  } finally {
    renderHeader();
  }
}

// Read-only, so no conflicts and no push: just fetch, apply, and remember whether it worked. Runs
// alongside the main sync above (same schedule), but never blocks or is blocked by it.
async function runHebrewSync() {
  const { hebrewRepo, hebrewToken } = store.settings();
  if (FAKE || !hebrewRepo || !hebrewToken) { hebrew.state = 'off'; return; }
  if (!navigator.onLine) { hebrew.state = 'offline'; return; }
  hebrew.state = 'syncing';
  try {
    const result = await syncHebrewProgress({ store, client: clientFor(hebrewToken, hebrewRepo, 'progress.json'), seen: hebrew.seen });
    Object.assign(hebrew, result.ok
      ? {
        state: 'ok', at: new Date(), error: null, words: result.words ?? hebrew.words,
        strong: result.strong ?? hebrew.strong, live: result.live ?? hebrew.live, gold: result.gold ?? hebrew.gold,
        seen: result.sha ? { sha: result.sha, day: store.today() } : null,
      }
      : { state: 'failing', error: result.error });
  } catch (e) {
    Object.assign(hebrew, { state: 'failing', error: e.message });
  }
}

// The map's files change rarely: read them at most every half hour, and keep the last good ones.
async function runMapSync() {
  const { token, repo } = store.settings();
  if (FAKE || !token || !repo || navigator.onLine === false || Date.now() - mapsAt < MAPS_EVERY) return;
  mapsAt = Date.now();
  // Each file on its own: one that can't be fetched keeps its cached copy without stopping the others
  // (a map blip used to leave money and London unread until the next half hour).
  const files = (path) => clientFor(token, repo, path);
  const [nextMaps, nextMoney, nextLondon, nextLetters, nextRules, nextFamily] = await Promise.all([
    refreshMaps({ clientFor: files, storage: bigFiles }).catch(() => maps),
    refreshFile({ clientFor: files, storage: localStorage, key: MONEY_KEY, path: MONEY_PATH, valid: validMoney }).catch(() => money),
    refreshFile({ clientFor: files, storage: localStorage, key: LONDON_KEY, path: LONDON_PATH, valid: validLondon }).catch(() => london),
    refreshFile({ clientFor: files, storage: localStorage, key: LETTERS_KEY, path: LETTERS_PATH, valid: validLetters }).catch(() => letters),
    refreshFile({ clientFor: files, storage: localStorage, key: RULES_KEY, path: RULES_PATH, valid: validRules }).catch(() => rules),
    refreshFile({ clientFor: files, storage: localStorage, key: FAMILY_KEY, path: FAMILY_PATH, valid: validFamily }).catch(() => family),
  ]);
  maps = nextMaps;
  money = nextMoney;
  rules = nextRules;
  london = nextLondon;
  letters = nextLetters;
  family = nextFamily;
  if (canRun()) render();
}

// Money written from the app (docs/superpowers/specs/2026-12-09-money-without-claude-design.md): the
// latest money.json and money-rules.json are read, changed, and written back; the copies on this
// device follow. A file someone else wrote in between makes GitHub refuse, and nothing is half-saved
// beyond the backup.
const BACKUP_PATH = 'money-backup.json';
async function saveMoney({ change, backup = false }) {
  const { token, repo } = store.settings();
  if (FAKE || !token || !repo) throw new Error('Money lives in your sync repo: set up GitHub sync in ⚙ first.');
  if (navigator.onLine === false) throw new Error("You're offline. Saving needs the internet.");
  const mc = clientFor(token, repo, MONEY_PATH), rc = clientFor(token, repo, RULES_PATH);
  const [mf, rf] = await Promise.all([mc.get(), rc.get()]);
  const cur = mf && validMoney(mf.doc) ? mf.doc : null;
  if (mf && !cur) throw new Error("money.json in your sync repo doesn't look right, so nothing was changed.");
  const curRules = rf && validRules(rf.doc) ? rf.doc : null;
  const next = change(cur, curRules);
  if (next.money && !validMoney(next.money)) throw new Error("That change doesn't fit the ledger, so nothing was saved.");
  if (next.rules && !validRules(next.rules)) throw new Error("Those rules don't look right, so nothing was saved.");
  const said = (e) => (/409|sha/i.test(e.message) ? new Error('Money changed somewhere else just now. Try again.') : e);
  try {
    if (backup && cur && next.money) {
      const bc = clientFor(token, repo, BACKUP_PATH);
      const bf = await bc.get().catch(() => null);
      await bc.put({ v: 1, for: next.money.lastImport?.at ?? null, money: cur }, bf?.sha);
    }
    if (next.money) { next.money.updated = new Date().toISOString(); await mc.put(next.money, mf?.sha); money = next.money; saveCached(localStorage, MONEY_KEY, money); }
    if (next.rules) { await rc.put(next.rules, rf?.sha); rules = next.rules; saveCached(localStorage, RULES_KEY, rules); }
  } catch (e) { throw said(e); }
  if (canRun()) render();
}

async function undoMoneyImport(at) {
  const { token, repo } = store.settings();
  if (FAKE || !token || !repo) throw new Error('Set up GitHub sync in ⚙ first.');
  const bf = await clientFor(token, repo, BACKUP_PATH).get();
  if (!bf || bf.doc?.for !== at || !validMoney(bf.doc.money)) throw new Error("There's no copy from before that import to go back to.");
  await saveMoney({ change: () => ({ money: bf.doc.money }) });
}

// Something half-typed must never be wiped by a sync landing and re-rendering. Only inside the
// re-rendered areas (#list, #under, #side) — the check-in box included.
function typing() {
  const el = document.activeElement;
  return !!el && el.matches('input[type=text], input:not([type]), textarea') && el.value !== ''
    && !!el.closest('#list, #under, #side, #timeline, #tiles, #dl-sky');
}

// The minute redraw moves the now line, but never under a focused row or a drag in progress.
let dragging = false;
document.addEventListener('dragstart', () => { dragging = true; });
document.addEventListener('dragend', () => { dragging = false; });
// The tiles hold still while he's arranging them or typing in one.
function tilesBusy() {
  return dragging || !!ui.arranging || !!document.activeElement?.closest?.('#tiles');
}

function canRun() {
  return !ui.editorDirty && !typing();
}

// A promise that resolves once nothing is being typed or edited — immediately if canRun() is
// already true, otherwise re-checked every 400ms. A check-in's summary lands only after this, so a
// background Gemini reply can never wipe a half-typed goal amount, milestone or Today input.
function whenIdle() {
  return new Promise((resolve) => {
    const check = () => {
      if (canRun()) resolve();
      else setTimeout(check, 400);
    };
    check();
  });
}

let pushChecked = false;
const scheduler = createSyncScheduler({
  run: async () => {
    // Hebrew first: a goal or target it creates on its first run then rides along on this same
    // pass's push to the main sync repo, rather than waiting for the next one.
    await runHebrewSync();
    const result = await runSync();
    await runMapSync();
    ctx.mealPass();
    // Once per open, after the planner's view of this device has arrived: is the subscription
    // it sends to still the one this browser holds? (js/push-client.js, repairPush)
    if (!pushChecked) { pushChecked = true; setTimeout(() => { repairPush(ctx).catch(() => {}); }, 0); }
    return result;
  },
  canRun,
  canPoll: () => ctx.syncOn() && !document.hidden && navigator.onLine !== false,
});

// The app sits open all day: when the logical day changes, rebuild.
function checkRollover() {
  const day = store.today();
  if (day !== shownDay) {
    shownDay = day;
    ui.historyDay = null;
    ui.viewDay = null;
    // A new day: yesterday's check-in drafts no longer apply, nor a back question asked for yesterday.
    ui.checkin = checkinState();
    ui.backAsk = false;
    render();
  }
}

// The time zone this device is in, written down when it changes, so Claude's attention list can
// warn when the planner books in another (js/travel.js).
function reportZone() {
  try {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const touch = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
    const next = chooseZoneRecord(store.doc().calendar?.['device-zone'], { zone, touch }, new Date());
    if (next) store.putCalendar('device-zone', next, 'me');
  } catch { /* no zone to report */ }
}

// Where this visit came from (a widget, a notification, a shortcut), read before the address is tidied.
const cameFrom = params.has('big') ? 'widget' : params.has('checkin') ? 'notification' : params.has('do') ? 'shortcut' : params.has('task') ? 'calendar-link' : null;
const seen = (from = null) => usage.visible({ from, hour: new Date().getHours(), size: { width: innerWidth, height: innerHeight } });
// The counts go into the synced document with a sync that was happening anyway (never more than
// every three hours), with this device's tile arrangement beside them.
function flushUsage() {
  try { usage.flush(store, { extra: { tiles: { order: tiles.order, hidden: tiles.hidden } } }); } catch { /* only a measurement */ }
}

function wake() {
  applyLook();
  checkRollover();
  reportZone();
  if (!document.hidden) seen();
  flushUsage();
  scheduler.now();
  updater.check();
}

// The day's list locks at 11:00 (js/commit.js): checked after every change and once a minute.
function lockDay() {
  try { ensureCommitment(store, store.today(), new Date()); } catch { /* the planner locks it too */ }
  // Which country the day was in, for the map (js/map/files.js): once a day, only once there's a map.
  if (maps.length) try { ensureDayPlace(store, store.today(), Intl.DateTimeFormat().resolvedOptions().timeZone); } catch { /* next time */ }
}

store.subscribe((reason) => {
  queueMicrotask(lockDay);
  // A change of screen or look applies before the redraw, so the right screen is drawn.
  if (reason === 'settings') applyLook();
  // A request may have started before typing began. Gate the redraw when it
  // finishes too; the saved data can safely advance while an input stays put.
  if (reason === 'sync' && !canRun()) { renderHeader(); whenIdle().then(render); }
  else render();
  if (reason === 'local') scheduler.changed();
  // A local change has just re-rendered anyway (the edit panel is never re-rendered from here),
  // so this is a safe moment to absorb a held other-window save rather than losing it.
  if (reason === 'local' && pendingStored) { const p = pendingStored; pendingStored = null; store.absorbStored(p); }
  if (reason === 'settings') wake();
});

document.getElementById('settings-button').addEventListener('click', () => ctx.openSettings());
document.getElementById('sync-status').addEventListener('click', () => (sync.state === 'failing' ? ctx.openSettings() : scheduler.now()));
document.getElementById('flag-button').addEventListener('click', () => openFlagPanel(ctx));
document.getElementById('arrange-button').addEventListener('click', () => setArranging(ctx, !ui.arranging));
document.getElementById('update-ready').addEventListener('click', () => ctx.applyUpdate());
// Escape leaves Arrange mode, unless a dialog or the edit panel is using it for something else.
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || !ui.arranging) return;
  if (document.querySelector('dialog[open]')) return;
  if (!document.getElementById('editor').hidden) return;
  setArranging(ctx, false);
});
// A click off a menu closes it, as Escape does. A modal (Settings, Flags, a task card, a widget
// opened big) closes when the click lands on its backdrop, outside the box. The edit panel closes on a
// press anywhere outside it, unless something in it has been changed and not saved; an open note
// under a row closes too.
document.addEventListener('click', (e) => {
  const dlg = e.target instanceof HTMLDialogElement && e.target.open ? e.target : null;
  if (!dlg) return;
  const r = dlg.getBoundingClientRect();
  const outside = e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
  if (outside && (e.clientX || e.clientY)) dlg.close();
});
document.addEventListener('click', (e) => {
  if (ui.noteFor && !e.target.closest?.('.note-mark, .note-row')) { ui.noteFor = null; render(); }
});
document.addEventListener('pointerdown', (e) => {
  const editor = document.getElementById('editor');
  if (!editor.hidden && !ui.editorDirty && !editor.contains(e.target) && !e.target.closest?.('dialog')) ui.closeEditor?.();
});
window.addEventListener('focus', wake);
window.addEventListener('online', () => { scheduler.now(); ctx.mealPass(); });
// Crossing 1500px changes the number of widget columns: redrawn once nothing is being typed
// (until then the old columns stay on screen, every widget still showing, in the same order).
WIDE.addEventListener('change', () => { whenIdle().then(render); });
// The page may never come back (backgrounded tab killed, tab closed): a held other-window save
// must be absorbed here unconditionally, not left for `now()` to reschedule and never run.
function absorbPending() {
  if (!pendingStored) return;
  const p = pendingStored;
  pendingStored = null;
  store.absorbStored(p);
}

document.addEventListener('visibilitychange', () => {
  if (document.hidden) { usage.hidden(); absorbPending(); scheduler.flush(); docStorage.guard(); }
  else wake();
});
window.addEventListener('pagehide', () => { usage.hidden(); absorbPending(); scheduler.flush(); docStorage.guard(); });
// Every tap on a control, by where it is and what it is (js/usage.js's tapName); and anything that breaks.
document.addEventListener('click', (e) => { try { usage.tap(e.target); } catch { /* only a measurement */ } }, true);
window.addEventListener('error', (e) => { try { usage.error(e.message, e.filename, e.lineno); } catch { /* only a measurement */ } });
window.addEventListener('unhandledrejection', (e) => { try { usage.error(e.reason?.message ?? e.reason, 'promise'); } catch { /* only a measurement */ } });
window.addEventListener('storage', (e) => {
  // Another window on this device rearranged the widgets: follow it, once nothing is being typed.
  if (e.key === TILES_KEY) {
    tiles = loadTiles(localStorage);
    whenIdle().then(render);
    return;
  }
  if (e.key === LAYOUT_KEY) {
    layout = loadLayout(localStorage, WIDGET_IDS);
    tiles = loadTiles(localStorage);
    whenIdle().then(render);
    return;
  }
  if (e.key !== DATA_KEY || !e.newValue) return;
  absorbOther(e.newValue);
});
// Another window's save: through localStorage's event where the document is still kept there, and
// through the document store's channel where it is in IndexedDB.
function absorbOther(raw) {
  // Same hold-back as the sync scheduler: absorbing another window's save must not wipe
  // something half-typed either, so queue it and let it through once a sync is allowed to run.
  if (!canRun()) { pendingStored = mergeStoredEvents(pendingStored, raw); scheduler.changed(); return; }
  store.absorbStored(raw);
}
docStorage.onRemote((key, raw) => { if (key === DATA_KEY) absorbOther(raw); });
// Once a minute: roll over to a new day and lock the day's list when it's time. The update check
// only actually asks the site every ten minutes.
setInterval(() => {
  applyLook();
  checkRollover();
  usage.tick();
  // The sun and what's left of today move: Daylight's sky and tiles redraw each minute, never over typing.
  if (daylight() && canRun()) { renderSky(ctx); if (!tilesBusy()) renderTiles(ctx); }
  lockDay();
  if (!document.hidden) updater.check({ gap: IDLE_CHECK_GAP });
  scheduler.poll().catch(() => {});
}, 60000);

applyLook();
if (!document.hidden) seen(cameFrom);
// The retired Coach's conversations lose their messages after 30 days, as they always did.
store.pruneTalks(30);
store.pruneChanges();
render();
flushUsage();
scheduler.now();
ctx.mealPass();

// ?nosw on localhost: no offline copy, so a check in the browser always runs the files on disk.
const NO_SW = ['localhost', '127.0.0.1'].includes(location.hostname) && params.has('nosw');
if (NO_SW && 'serviceWorker' in navigator) navigator.serviceWorker.getRegistrations().then((rs) => rs.forEach((r) => r.unregister())).catch(() => {});
if ('serviceWorker' in navigator && !NO_SW) {
  navigator.serviceWorker.register('sw.js').catch(() => {});
  // A tapped notification with the app already open: sw.js asks this page to show that check-in.
  navigator.serviceWorker.addEventListener('message', (e) => {
    if (e.data?.type !== 'open-checkin') return;
    const target = new URL(e.data.url, location.href).searchParams;
    usage.count('from', 'notification');
    if (target.get('checkin')) openCheckin(ctx, target.get('checkin'));
    else if (target.get('do')) runShortcut(target.get('do')); // a nudge (js/nudges.js)
  });
}
// Opened from a notification: straight to the check-in it was about, then tidy the address.
if (params.has('checkin')) {
  const id = params.get('checkin');
  const url = new URL(location.href);
  url.searchParams.delete('checkin');
  history.replaceState(null, '', url.pathname + url.search + url.hash);
  openCheckin(ctx, id);
}
// Opened from a home-screen shortcut (manifest.webmanifest): snap a meal, log Hebrew time, or the
// Start the day (the morning push, and the old back shortcut, open it); then tidy the address.
// A nudge tapped while the app is open comes the same way (the service worker's message, above).
function runShortcut(shortcut) {
  if (shortcut === 'snap') openSnap(ctx);
  else if (shortcut === 'hebrew') openHebrewLog(ctx);
  else if (shortcut === 'morning' || shortcut === 'back') openMorning(ctx);
}
if (params.has('do')) {
  const shortcut = params.get('do');
  const url = new URL(location.href);
  url.searchParams.delete('do');
  history.replaceState(null, '', url.pathname + url.search + url.hash);
  runShortcut(shortcut);
}
// A home-screen widget tapped (android/): its tile, big.
if (params.has('big')) {
  const tile = params.get('big');
  const url = new URL(location.href);
  url.searchParams.delete('big');
  history.replaceState(null, '', url.pathname + url.search + url.hash);
  if (tile === 'letter') {
    // The Sunday letter's notification: open it at once (the copy kept here, if any), and fetch the
    // newest straight away rather than waiting for the half-hourly read.
    openLetter(ctx);
    const { token, repo } = store.settings();
    if (!FAKE && token && repo) {
      refreshFile({ clientFor: (path) => clientFor(token, repo, path), storage: localStorage, key: LETTERS_KEY, path: LETTERS_PATH, valid: validLetters })
        .then((next) => { letters = next; paintBig(ctx); }).catch(() => {});
    }
  } else openTile(ctx, tile);
}
reportZone();
updater.check();

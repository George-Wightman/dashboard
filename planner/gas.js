// The planner inside Google Apps Script. George's calendars come through the Calendar advanced
// service, the dashboard through the app's own GitHub client and sync, and the planner's memory of
// its last run lives in script properties. Every Apps Script service comes in as a parameter, so the
// tests run all of this in Node against fakes; planner/entry.js hands in the real ones.

import { createStore, DATA_KEY, SETTINGS_KEY } from '../js/data.js';
import { emptyDoc, isDoc, stableStringify } from '../js/doc.js';
import { createGitHubClient, syncOnce, encodeBase64, decodeBase64 } from '../js/sync.js';
import { readPlannerConfig, dayRecordId, plannerStatus, CALENDAR_DEFAULTS } from '../js/calendar.js';
import { scrubText } from '../js/flags.js';
import { MODELS, ENDPOINT, readReply } from '../js/gemini.js';
import { addDays, logicalDay } from '../js/dates.js';
import { taskInput } from '../js/plan-state.js';
import { reconcileCalendar } from './reconcile.js';
import { adoptEvents } from './adopt.js';
import { ensureCommitment } from '../js/commit.js';
import { plan, fillIds } from './plan.js';
import { resolveCalendars } from './calendars.js';
import { P, atText } from './events.js';
import { at } from './time.js';
import { tagPrompt, readArea } from './tag.js';
import { syncHevy } from './hevy.js';
import { syncRoutines } from './routines.js';
import { syncLibrary } from './library.js';
import { syncHealth } from './health.js';
import { recordShifts } from './work.js';
import { recordUpcoming } from './hours.js';
import { ROTA_DAYS_ID } from '../js/hours.js';
import { syncRota, rotaDays } from './rota.js';
import { syncDuolingo } from './duolingo.js';
import { readProperty, writeProperty, deleteProperty, propertyParts } from './properties.js';
import { processWorkflows } from '../js/workflow.js';
import { runGoalReviews } from './reviews.js';
import { createCheckins, makePusher, pushSubscriptions } from './checkins.js';
import { createNudges } from './nudges.js';
import { createLetterPush } from './letter.js';
import { gasCrypto } from './webpush.js';
import { handleRelay } from './relay.js';
import { handleGlance, glanceKeyProblem, applyGlanceAct } from './glance.js';
import { importDrags, webAppUrl, tickLink, handleTick } from './ticks.js';
import { readHebrewProgress, readHebrewPhrases, HEBREW_REPO, HEBREW_CONTENT, tickHebrew } from './hebrew-progress.js';
import { textCache, cachedRequest, addFetches } from './cache.js';
import { createHebrewNudges } from './hebrew-nudges.js';
import { hebrewInputFrom } from '../js/hebrew-voice.js';
import { stopwatch, addPhases } from './timing.js';
import { runArchive } from './archive.js';
import { archiveFiles, createArchiveLoader } from '../js/archive.js';
import { mergeDocs } from '../js/merge.js';

const HEARTBEAT_MS = 55 * 60000;
const ECHO_MS = 2 * 60000;
const TAG_PER_RUN = 5;
const HEVY_RETRY_MS = 30 * 60000;
const HEALTH_EVERY_MS = 60 * 60000;
// Steps whose answers barely change between runs: at most this often (24 Nov 2026, web calls).
const HOURLY_MS = 55 * 60000;
// A widget's answer is kept this long; the map files and the course's phrases, this long.
const GLANCE_SECONDS = 5 * 60;
const SLOW_FILE_SECONDS = 6 * 3600;

class MemoryStorage {
  constructor(initial = {}) { this.map = new Map(Object.entries(initial)); }
  getItem(key) { return this.map.has(key) ? this.map.get(key) : null; }
  setItem(key, value) { this.map.set(key, String(value)); }
  removeItem(key) { this.map.delete(key); }
}

export function createPlanner({
  Calendar, UrlFetchApp, PropertiesService, LockService, ScriptApp, Logger = { log() {} },
  fetch = (...args) => globalThis.fetch(...args), now = () => new Date(), version = 'dev',
  Utilities = null, pushCrypto = null, clockMs = () => Date.now(), ContentService = null, CacheService = null,
  // Web calls made so far in this execution (planner/entry.js counts them), and the loader's own.
  fetchCount = () => 0, loadFetches = 0,
  sha256Hex = (text) => Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, Utilities.newBlob(String(text)).getBytes())
    .map((b) => ((b + 256) % 256).toString(16).padStart(2, '0')).join(''),
  hmacHex = (text, key) => Utilities.computeHmacSha256Signature(Utilities.newBlob(String(text)).getBytes(), Utilities.newBlob(String(key)).getBytes())
    .map((b) => ((b + 256) % 256).toString(16).padStart(2, '0')).join(''),
  newSecret = () => Utilities.getUuid() + Utilities.getUuid(),
  gunzip = (b64) => Utilities.ungzip(Utilities.newBlob(Utilities.base64Decode(b64), 'application/x-gzip')).getDataAsString('UTF-8'),
}) {
  const props = () => PropertiesService.getScriptProperties();
  const get = (k) => props().getProperty(k);
  const put = (k, v) => props().setProperty(k, String(v));
  const drop = (k) => props().deleteProperty(k);
  const clean = (text) => scrubText(String(text), [get('TICK_SECRET'), get('HEBREW_TOKEN'), get('GITHUB_TOKEN'), get('GEMINI_KEY'), get('HEVY_KEY'), get('HEALTH_CLIENT_SECRET'), get('HEALTH_REFRESH_TOKEN'), get('MIND_ROUTINE_TOKEN'), get('VAPID_PRIVATE'), get('ROTA_FEED_URL')].filter(Boolean));
  const log = (text) => Logger.log(clean(text));
  const cache = textCache((() => { try { return CacheService?.getScriptCache?.() ?? null; } catch { return null; } })(), (s) => sha256Hex(s));
  const dayStartHour = () => {
    const n = Number(get('DAY_START_HOUR') ?? 4);
    return Number.isInteger(n) && n >= 0 && n <= 12 ? n : 4;
  };

  // The ✓ links' key (planner/ticks.js), made the first time it's needed.
  function signer() {
    let secret = get('TICK_SECRET');
    if (!secret) { secret = newSecret(); put('TICK_SECRET', secret); }
    return (text) => hmacHex(text, secret);
  }

  // A blocking GitHub request, as the relay and the widgets make them.
  const fetchSync = (url, init) => {
    const res = UrlFetchApp.fetch(url, { method: String(init.method ?? 'GET').toLowerCase(), headers: init.headers, muteHttpExceptions: true });
    return { status: res.getResponseCode(), text: res.getContentText() };
  };
  // The Hebrew app's own progress (planner/hebrew-progress.js), with its own token if it has one.
  const hebrewProgress = (today) => readHebrewProgress({ request: fetchSync, repo: get('HEBREW_REPO') || HEBREW_REPO,
    token: get('HEBREW_TOKEN') || get('GITHUB_TOKEN'), gunzip, today });

  // Hebrew's own pings (planner/hebrew-nudges.js). The status goes in the dashboard only when it
  // changes, so a quiet run writes nothing. Never stops the planner.
  function hebrewPings(store, t, today, events, cals, progress = hebrewProgress(today)) {
    const busy = events.filter((e) => e.status !== 'cancelled' && e.transparency !== 'transparent' && e.start?.dateTime && e.end?.dateTime
      && e.extendedProperties?.private?.[P.mine] !== '1' && logicalDay(new Date(e.start.dateTime), 0) === today)
      .map((e) => ({ title: e.summary || 'Busy', calendar: cals.find((c) => c.id === e.calendarId)?.name ?? '', start: e.start.dateTime, end: e.end.dateTime }));
    const input = hebrewInputFrom({ doc: store.doc(), now: t, today, progress: progress.ok ? progress : null, busy });
    const r = createHebrewNudges({ UrlFetchApp, Utilities, props: { get, put }, log, crypto: pushCrypto, t })
      .send({ devices: progress.ok ? progress.push : [], practising: progress.ok ? progress.device : null, input });
    const lastError = progress.ok ? r.error : progress.error;
    const prev = store.doc().calendar?.['hebrew:status'];
    const same = prev?.status === 'active' && prev.day === today && prev.devices === r.devices && prev.lastError === lastError;
    if (r.sent || !same) {
      store.putCalendar('hebrew:status', { day: today, lastRun: t.toISOString(), sent: (same ? prev.sent ?? 0 : 0) + r.sent, devices: r.devices, lastError }, 'planner');
      return true;
    }
    return false;
  }

  // Google's calendar list as it gives it (the RotaCloud step needs a subscription's own name, its URL).
  function calendarEntries() {
    const out = [];
    let pageToken;
    do {
      const res = Calendar.CalendarList.list({ maxResults: 250, pageToken });
      out.push(...(res.items ?? []));
      pageToken = res.nextPageToken;
    } while (pageToken);
    return out;
  }

  function calendars(entries = calendarEntries()) {
    return entries.map((c) => ({ id: c.id, name: c.summaryOverride || c.summary || c.id, primary: !!c.primary, backgroundColor: c.backgroundColor, accessRole: c.accessRole }));
  }

  // Shifts from RotaCloud's feed into the planner's own calendar (planner/rota.js), before the
  // calendars are read, so a shift booked a minute ago is planned around in this run. Returns the
  // calendar list with the copy it isn't reading left out. Never stops the planner: a problem goes in
  // `rota-status`, which the app's attention list shows, written only when it changes.
  function rota(store, t) {
    let entries = calendarEntries();
    let hide = new Set();
    try {
      const r = syncRota({
        Calendar, cals: entries, props: { get, put, drop }, now, log,
        request: (url) => { const res = UrlFetchApp.fetch(url, { muteHttpExceptions: true }); return { status: res.getResponseCode(), text: res.getContentText() }; },
        hash: (text) => sha256Hex(text).slice(0, 32),
        needFeed: store.doc().calendar?.[ROTA_DAYS_ID]?.status !== 'active',
      });
      // RotaCloud's minutes by day, for the payslip check (js/hours.js), when the feed changed.
      if (r.feed) {
        const days = rotaDays(r.feed, dayStartHour());
        if (stableStringify(store.doc().calendar?.[ROTA_DAYS_ID]?.days ?? null) !== stableStringify(days)) store.putCalendar(ROTA_DAYS_ID, { days });
      }
      hide = r.hide;
      if (r.wrote) put('LAST_WRITE', now().getTime());
      if (r.created) entries = calendarEntries();
      const lastError = r.error ? clean(r.error) : null;
      if (lastError) log(lastError);
      // `checked` (the last good read, for ⚙ → Connections) at most hourly, like the planner's own status.
      const prev = store.doc().calendar?.['rota-status'];
      const checked = lastError ? prev?.checked ?? null : t.toISOString();
      const due = !prev?.checked || t.getTime() - Date.parse(prev.checked) > HEARTBEAT_MS;
      if (r.active && ((prev?.lastError ?? null) !== lastError || r.wrote || (!lastError && due))) {
        store.putCalendar('rota-status', { lastError, checked, lastChange: r.wrote ? t.toISOString() : prev?.lastChange ?? null });
      }
    } catch (err) {
      log(clean(`RotaCloud step failed: ${err?.message ?? err}`));
    }
    return calendars(entries.filter((c) => !hide.has(c.id)));
  }

  function eventColors() {
    return Object.fromEntries(Object.entries(Calendar.Colors.get().event ?? {}).map(([id, c]) => [id, c.background]));
  }

  function listEvents(ids, timeMin, timeMax, extra = {}) {
    const out = [];
    for (const calendarId of ids) {
      let pageToken;
      do {
        const res = Calendar.Events.list(calendarId, { timeMin, timeMax, singleEvents: true, showDeleted: false, maxResults: 2500, pageToken, ...extra });
        for (const e of res.items ?? []) out.push({ ...e, calendarId });
        pageToken = res.nextPageToken;
      } while (pageToken);
    }
    return out;
  }

  // A missing window result may have been dragged outside the window. Ask by
  // event identity before treating absence as deletion; an API error stops the pass.
  function resolveMissing(events, memory, watchedIds, t) {
    if (!Calendar.Events.get) return [];
    const present = new Set(events.map((e) => e.calendarId + '|' + e.id));
    const removed = [];
    for (const b of Object.values(memory).flatMap((d) => d.blocks ?? [])) {
      const key = b.calendarId + '|' + b.eventId;
      if (!b.eventId || present.has(key) || !watchedIds.includes(b.calendarId)
        || Date.parse(b.end) < t.getTime() || ['done', 'partial'].includes(b.state)) continue;
      present.add(key);
      let raw;
      try { raw = Calendar.Events.get(b.calendarId, b.eventId); }
      catch (error) {
        if (!/404|410|not found|gone/i.test(String(error?.message ?? error))) throw error;
      }
      if (raw && raw.status !== 'cancelled') events.push({ ...raw, calendarId: b.calendarId });
      else removed.push({ id: b.eventId, calendarId: b.calendarId, status: 'cancelled',
        extendedProperties: { private: { [P.mine]: '1', [P.items]: b.items.join(','), [P.state]: b.state,
          [P.key]: b.key, [P.title]: b.title, ...(b.start && b.end ? { [P.at]: atText(b.start, b.end) } : {}),
          ...(b.input ? { [P.input]: JSON.stringify(b.input) } : {}) } } });
    }
    return removed;
  }

  // The dashboard, in a store over memory, as the Claude tool opens it: data.json and the archive files it
  // names (js/archive.js), so Hevy's ticks, the Hebrew day logs and goal reviews find every record where
  // it always was, and none is written afresh. Stops, as for data.json, when a named file can't be read.
  async function open() {
    const token = get('GITHUB_TOKEN');
    const repo = get('SYNC_REPO');
    if (!token || !repo) throw new Error('The planner needs GITHUB_TOKEN and SYNC_REPO in its script properties');
    const client = createGitHubClient({ token, repo, fetch });
    const remote = await client.get();
    if (remote && !isDoc(remote.doc)) throw new Error("The sync file isn't a dashboard document — nothing was changed");
    let doc = remote?.doc ?? emptyDoc();
    const archive = createArchiveLoader();
    const files = archiveFiles(doc);
    if (files) {
      let loaded;
      try { loaded = await archive.load(files, (sha) => client.blob(sha)); }
      catch (err) { throw new Error(`Couldn't read the dashboard's archive — nothing was changed: ${err?.message ?? err}`); }
      doc = mergeDocs(doc, loaded.doc);
      archive.merged(loaded.key);
    }
    const storage = new MemoryStorage({
      [DATA_KEY]: JSON.stringify(doc),
      [SETTINGS_KEY]: JSON.stringify({ dayStartHour: dayStartHour() }),
    });
    const store = createStore({ storage, now });
    let changed = false;
    store.subscribe((reason) => { if (reason === 'local') changed = true; });
    return { client, store, archive, changed: () => changed, clientFor: (path) => createGitHubClient({ token, repo, path, fetch }) };
  }

  // The dashboard back to data.json, less what the archive holds (js/sync.js).
  const save = (session) => syncOnce({ store: session.store, client: session.client, archive: session.archive });

  function askArea(key, title, areas) {
    const { system, prompt } = tagPrompt(title, areas);
    const payload = JSON.stringify({
      systemInstruction: { parts: [{ text: system }] },
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: { responseMimeType: 'application/json', temperature: 0 },
    });
    for (const model of MODELS) {
      try {
        const res = UrlFetchApp.fetch(`${ENDPOINT}/${model}:generateContent?key=${encodeURIComponent(key)}`,
          { method: 'post', contentType: 'application/json', payload, muteHttpExceptions: true });
        if (res.getResponseCode() === 200) return readArea(readReply(res.getContentText()), areas);
      } catch {
        // the next model
      }
    }
    return '';
  }

  // Untagged tasks in the window get an area, at most TAG_PER_RUN a run; each is asked about once.
  function tag(store, t) {
    const key = get('GEMINI_KEY');
    if (!key) return;
    const active = Object.values(store.doc().items ?? {}).filter((i) => i.status === 'active');
    const areas = [...new Set(active.map((i) => String(i.area ?? '').trim()).filter(Boolean))].sort();
    if (!areas.length) return;
    const asked = readProperty(props(), 'TAGGED');
    const last = addDays(logicalDay(t, dayStartHour()), 6);
    const todo = active
      .filter((i) => i.type === 'task' && !String(i.area ?? '').trim() && i.date <= last && !Object.hasOwn(asked, i.id))
      .slice(0, TAG_PER_RUN);
    if (!todo.length) return;
    for (const item of todo) {
      const area = askArea(key, item.title, areas);
      asked[item.id] = area;
      if (area) store.updateItem(item.id, { area });
    }
    const live = new Set(active.map((i) => i.id));
    writeProperty(props(), 'TAGGED', Object.fromEntries(Object.entries(asked).filter(([id]) => live.has(id)).slice(-500)));
  }

  // Hevy first, so a workout's tick is planned around in the same run, then the coach's routines. With no HEVY_KEY it's
  // skipped; its problems go in the gym's status for the dashboard and never stop the planner.
  // While Hevy keeps failing it's tried every half hour, not every run.
  async function hevy(store) {
    const key = get('HEVY_KEY');
    if (!key) return;
    const failing = store.doc().gym?.status?.lastError;
    if (failing && now().getTime() - Number(get('HEVY_TRIED') ?? 0) < HEVY_RETRY_MS) return;
    put('HEVY_TRIED', now().getTime());
    const s = await syncHevy({ fetch, key, store, now, dayStartHour: dayStartHour(), scrub: clean });
    if (s.lastError) { log(`Hevy: ${s.lastError}`); return; }
    // Then the coach's sessions into Hevy as routines, and the routines George keeps.
    const r = await syncRoutines({ fetch, key, store, now, dayStartHour: dayStartHour(), scrub: clean });
    if (r.lastError) log(`Hevy routines: ${r.lastError}`);
    const l = await syncLibrary({ fetch, key, store, now, scrub: clean });
    if (l.lastError) log(`Hevy standing routines: ${l.lastError}`);
  }

  // Google Health after Hevy, so its records can tell which of its runs Hevy already has. Hourly:
  // cardio minutes don't need ten-minute freshness. Skipped until the HEALTH_ properties are set.
  async function health(store) {
    const creds = { clientId: get('HEALTH_CLIENT_ID'), clientSecret: get('HEALTH_CLIENT_SECRET'), refreshToken: get('HEALTH_REFRESH_TOKEN') };
    if (!creds.clientId || !creds.clientSecret || !creds.refreshToken) return;
    if (now().getTime() - Number(get('HEALTH_TRIED') ?? 0) < HEALTH_EVERY_MS) return;
    put('HEALTH_TRIED', now().getTime());
    const cache = {
      get: () => { try { return JSON.parse(get('HEALTH_ACCESS') ?? 'null'); } catch { return null; } },
      put: (v) => put('HEALTH_ACCESS', JSON.stringify(v)),
    };
    const s = await syncHealth({ fetch, creds, cache, store, now, dayStartHour: dayStartHour(), scrub: clean });
    if (s.lastError) log(`Google Health: ${s.lastError}`);
  }

  // Duolingo every run: one small request, and a Duolingo-only day should show before the evening's
  // Hebrew push. Skipped until the planner setting `duolingo` has his username.
  async function duolingo(store) {
    const user = readPlannerConfig(store.doc()).config.duolingo;
    if (!user) return;
    const s = await syncDuolingo({ fetch, user, store, now, dayStartHour: dayStartHour(), scrub: clean });
    if (s.lastError) log(`Duolingo: ${s.lastError}`);
  }

  function apply(actions, events) {
    const byKey = {};
    const errors = [];
    const eventKey = (calendarId, id) => `${calendarId}|${id}`;
    const actual = new Map(events.map((e) => [eventKey(e.calendarId, e.id), e]));
    const deleted = new Set();
    for (const a of actions) {
      if (a.afterDelete && !deleted.has(eventKey(a.afterDeleteCalendar ?? a.calendarId, a.afterDelete))) continue;
      try {
        if (a.op === 'insert') {
          const event = Calendar.Events.insert(a.body, a.calendarId);
          byKey[a.key] = event.id;
          actual.set(eventKey(a.calendarId, event.id), { ...a.body, ...event, calendarId: a.calendarId });
        } else if (a.op === 'patch') {
          const event = Calendar.Events.patch(a.body, a.calendarId, a.eventId);
          const key = eventKey(a.calendarId, a.eventId);
          actual.set(key, { ...actual.get(key), ...a.body, ...event, calendarId: a.calendarId });
        } else {
          Calendar.Events.remove(a.calendarId, a.eventId);
          const key = eventKey(a.calendarId, a.eventId);
          deleted.add(key);
          actual.delete(key);
        }
      } catch (err) {
        errors.push(`${a.op} "${a.body?.summary ?? a.eventId}": ${err?.message ?? err}`);
      }
    }
    return { byKey, errors, actual: [...actual.values()] };
  }

  // Publish only confirmed calendar state, including an old block whose deletion failed.
  function confirmedDays(planned, actual, cals) {
    const days = Object.fromEntries(Object.entries(planned).map(([d, rec]) => [d, { ...rec, blocks: [] }]));
    for (const ev of actual) {
      const p = ev.extendedProperties?.private;
      if (ev.status === 'cancelled' || p?.[P.mine] !== '1' || !ev.start?.dateTime || !ev.end?.dateTime) continue;
      let input = null;
      try { input = JSON.parse(p[P.input] || 'null'); } catch {}
      const day = logicalDay(new Date(ev.start.dateTime), 0);
      if (!days[day]) days[day] = { day, blocks: [], skipped: [], missed: [], notes: [] };
      days[day].blocks.push({ key: p[P.key], eventId: ev.id, calendarId: ev.calendarId,
        calendar: cals.find((c) => c.id === ev.calendarId)?.name ?? '', title: ev.summary ?? '',
        start: new Date(ev.start.dateTime).toISOString(), end: new Date(ev.end.dateTime).toISOString(),
        state: p[P.state], ...(input ? { input } : {}), items: String(p[P.items] ?? '').split(',').filter(Boolean) });
    }
    for (const rec of Object.values(days)) rec.blocks.sort((a, b) => a.start.localeCompare(b.start) || a.key.localeCompare(b.key));
    return days;
  }

  // The planner's status for the dashboard, at most hourly unless something in it changed. It
  // carries the colours George's calendars take, so Claude's tool can refuse a clashing area colour,
  // and the calendars themselves — the planner sees them every ten minutes, and without them written
  // down anyone reading the dashboard has to guess what George's calendars are even called. A whole
  // session once decided the planner was broken after looking at one calendar out of seven.
  const calendarList = (cals, watchedIds) => cals
    .map((c) => ({ name: String(c.name), watched: watchedIds.has(c.id), primary: !!c.primary }))
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));

  function heartbeat(store, t, lastError, takenColors = [], calendars = []) {
    const prev = plannerStatus(store.doc());
    const same = JSON.stringify(prev?.calendars ?? []) === JSON.stringify(calendars);
    const due = !prev || !prev.lastRun || prev.lastError !== lastError || prev.version !== version || prev.paused
      || (prev.takenColors ?? []).join() !== takenColors.join() || !same
      || t.getTime() - Date.parse(prev.lastRun) > HEARTBEAT_MS;
    // Its time zone too: the app warns when George's device is in another (js/travel.js).
    // Apps Script's own word for the project's zone first; plain JavaScript's where it has none (tests).
    let timeZone = null;
    try { timeZone = globalThis.Session?.getScriptTimeZone?.() || null; } catch { /* not in Apps Script */ }
    timeZone ??= Intl.DateTimeFormat().resolvedOptions().timeZone;
    const moved = prev?.timeZone !== timeZone;
    if (due || moved) store.putCalendar('status', { lastRun: t.toISOString(), lastError, version, paused: false, takenColors, calendars, timeZone });
  }

  // The agenda (what's booked and what's busy, for the app's Upcoming and the phone's widgets). Its
  // `syncedAt` used to be stamped on every run, so every run rewrote the whole synced file even when
  // nothing had changed: on 19 Nov 2026 nine commits an hour, almost all of them only that stamp, each
  // one a full upload here and a full download on every device. Now it is written when what it holds
  // changes, and otherwise hourly, like the planner's status (plannerLastRun reads the newer of the two,
  // and staleSince allows 70 minutes).
  function writeAgenda(store, t, content) {
    const prev = store.doc().calendar?.agenda;
    const same = prev?.status === 'active' && Object.keys(content).every((k) => stableStringify(prev[k]) === stableStringify(content[k]));
    if (same && t.getTime() - Date.parse(prev.syncedAt ?? 0) < HEARTBEAT_MS) return;
    store.putCalendar('agenda', { ...content, syncedAt: t.toISOString() });
  }

  // How long the planner's runs have taken today, so ⚙ → Claude can show it against Apps Script's
  // daily allowance (planner/checkins.js reads it), and which steps took it: `phases` is the day's
  // milliseconds by step (planner/timing.js), so the next saving goes where the time actually goes.
  function countRunTime(startedMs, phases = {}) {
    try {
      const day = logicalDay(now(), dayStartHour());
      const prev = JSON.parse(get('RUN_MS') ?? 'null');
      const same = prev?.day === day;
      put('RUN_MS', JSON.stringify({
        day, ms: (same ? prev.ms : 0) + Math.max(0, clockMs() - startedMs), n: (same ? prev.n ?? 0 : 0) + 1,
        phases: addPhases(same ? prev.phases : null, phases),
      }));
    } catch { /* only a measurement */ }
  }

  // The day's web calls by where they came from (planner/cache.js addFetches): Google allows 20,000.
  function countFetches(kind) {
    try {
      let prev = null;
      try { prev = JSON.parse(get('FETCHES') ?? 'null'); } catch { /* only a measurement */ }
      put('FETCHES', JSON.stringify(addFetches(prev, logicalDay(now(), dayStartHour()), kind, fetchCount() + loadFetches)));
    } catch { /* only a measurement */ }
  }
  // Each execution's calls counted once, when it's done, whatever it returns.
  const counted = (kindOf, fn) => (e) => {
    let out;
    try { out = fn(e); } catch (err) { countFetches(kindOf(e)); throw err; }
    if (out && typeof out.then === 'function') return out.finally(() => countFetches(kindOf(e)));
    countFetches(kindOf(e));
    return out;
  };
  // Not more than hourly: true when it's time, and then marks it done.
  const hourly = (name, t) => {
    if (t.getTime() - Number(get(name) ?? 0) < HOURLY_MS) return false;
    put(name, t.getTime());
    return true;
  };

  async function run(e) {
    const lock = LockService.getScriptLock();
    if (!lock.tryLock(1000)) return 'busy';
    const startedMs = clockMs();
    const watch = stopwatch(clockMs);
    let checkins = null;
    try {
      if (get('PAUSED') === '1') return 'paused';
      const t = now();
      if (e && e.calendarId && Number(get('LAST_WRITE') ?? 0) > t.getTime() - ECHO_MS) return 'echo';
      // Overnight (00:00 to 06:00) only the first run of each hour does anything: nothing then needs a
      // ten-minute answer, and Apps Script allows 90 minutes of runs a day (69 were gone by 21:00 on
      // 25 Sep). A calendar edit still runs at once.
      if (!(e && e.calendarId) && t.getHours() < 6 && t.getMinutes() >= 10) return 'night';
      const session = await open();
      const { store } = session;
      watch.lap('open');
      await hevy(store);
      watch.lap('hevy');
      await health(store);
      watch.lap('health');
      await duolingo(store);
      watch.lap('duolingo');
      // The Hebrew app's progress, read once a run: today's tick before planning, so a session he
      // has done isn't moved or removed as missed, and the pings after it.
      let hebrew = null;
      try {
        const day = logicalDay(t, dayStartHour());
        hebrew = hebrewProgress(day);
        tickHebrew(store, hebrew, day, t);
      } catch (err) {
        log(clean(`Hebrew tick failed: ${err?.message ?? err}`));
      }
      watch.lap('hebrewTick');
      processWorkflows(store);
      const reviewKey = get('GEMINI_KEY');
      try {
        await runGoalReviews({ store, props: props(), request: reviewKey ? async ({ system, prompt }) => {
        // One call, no fallback loop: the review budget counts actual requests.
        const response = UrlFetchApp.fetch(`${ENDPOINT}/${MODELS[0]}:generateContent?key=${encodeURIComponent(reviewKey)}`, {
          method: 'post', contentType: 'application/json', muteHttpExceptions: true,
          payload: JSON.stringify({ systemInstruction: { parts: [{ text: system }] }, contents: [{ role: 'user', parts: [{ text: prompt }] }],
            generationConfig: { responseMimeType: 'application/json', temperature: 0.2 } }),
        });
        if (response.getResponseCode() !== 200) throw new Error('Goal review request failed');
        return readReply(response.getContentText());
        } : null });
        if (store.doc().calendar['review-status']?.lastError) store.putCalendar('review-status', { lastError: null });
      } catch (error) {
        log(`Goal reviews paused: ${error?.message ?? error}`);
        store.putCalendar('review-status', { lastError: 'Goal reviews could not run; calendar planning continues. Check the planner logs.' });
      }
      watch.lap('workflows');
      tag(store, t);
      watch.lap('tag');
      let doc = store.doc();
      const { config } = readPlannerConfig(doc);
      const cals = rota(store, t);
      watch.lap('rota');
      const { watched, find } = resolveCalendars(cals, config);
      const today = logicalDay(t, dayStartHour());
      const events = listEvents(watched.map((c) => c.id), at(addDays(today, -1), '00:00').toISOString(), at(addDays(today, config.days), '04:00').toISOString());
      const memory = readProperty(props(), 'DAYS');
      const removed = resolveMissing(events, memory, watched.map((c) => c.id), t);
      watch.lap('calendarRead');
      // A block dragged to when he did it ticks it, before the drag is read as a move.
      importDrags(store, events, { now: t, dayStartHour: dayStartHour() });
      reconcileCalendar(store, events, removed);
      adoptEvents(store, events, { calendars: cals, config, today, lastDay: addDays(today, config.days - 1) });
      // The 11:00 fallback for locking the day's list, when the app hasn't (js/commit.js).
      ensureCommitment(store, today, t);
      watch.lap('reconcile');
      // Persist inbound edits before making outbound Calendar changes. Never
      // export from a draft that failed to reach the other interfaces.
      if (session.changed()) {
        const saved = await save(session);
        if (!saved.ok) throw new Error('Could not save incoming calendar edits: ' + saved.error);
      }
      watch.lap('inboundSave');
      // Work shifts for the map (planner/work.js): saved with the run's own push, not before it.
      recordShifts(store, events, { calendarId: find(config.workCalendar)?.id ?? null, today, now: t, dayStartHour: dayStartHour() });
      // Shifts booked ahead for Hours (planner/hours.js): the shifts calendar only, six weeks out.
      try {
        const workId = find(config.workCalendar)?.id ?? null;
        if (workId) recordUpcoming(store, listEvents([workId], t.toISOString(), new Date(t.getTime() + 42 * 86400000).toISOString()), { calendarId: workId, now: t, dayStartHour: dayStartHour() });
      } catch (error) {
        log(`Shifts ahead skipped: ${error?.message ?? error}`);
      }
      watch.lap('shifts');
      doc = store.doc();
      const base = webAppUrl(doc, get('WEB_APP_URL'));
      const sign = base ? signer() : null;
      const result = plan({
        doc, now: t, dayStartHour: dayStartHour(), calendars: cals, events, eventColors: eventColors(),
        memory, tickUrl: base ? (id, day) => tickLink(base, sign, id, day) : null,
      });
      // Check the storage budget before mutating Calendar; reserve room for Google's event IDs.
      propertyParts(fillIds(result.days, Object.fromEntries(result.actions.filter((a) => a.key).map((a) => [a.key, 'x'.repeat(128)]))));
      watch.lap('plan');
      const { errors, actual } = apply(result.actions, events);
      watch.lap('calendarWrite');
      const days = confirmedDays(result.days, actual, cals);
      for (const c of Object.values(store.doc().calendar).filter((c) => c.resolution)) {
        const ev = actual.find((e) => e.status !== 'cancelled' && e.extendedProperties?.private?.[P.mine] === '1'
            && (e.id === c.eventId && e.calendarId === c.calendarId || String(e.extendedProperties.private[P.items] ?? '').split(',').includes(c.itemId))
            && e.extendedProperties.private[P.input] === JSON.stringify(taskInput(store.doc().items[c.itemId] ?? {})));
        let baseline = null;
        try { baseline = JSON.parse(ev?.extendedProperties?.private?.[P.input] || 'null'); } catch {}
        const item = store.doc().items[c.itemId];
        if (baseline && item && JSON.stringify(baseline) === JSON.stringify(taskInput(item))) store.putCalendar(c.id, { resolution: null });
      }
      writeProperty(props(), 'DAYS', days);
      writeAgenda(store, t, { from: today, through: addDays(today, config.days - 1),
        busy: events.filter((e) => e.extendedProperties?.private?.[P.mine] !== '1' && e.status !== 'cancelled' && e.transparency !== 'transparent')
          .flatMap((e) => {
            const common = { title: e.summary || 'Busy', calendar: cals.find(c => c.id === e.calendarId)?.name ?? '' };
            if (e.start?.dateTime && e.end?.dateTime) return [{ ...common, start: e.start.dateTime, end: e.end.dateTime }];
            const out = [];
            if (e.start?.date && e.end?.date) for (let d = e.start.date < today ? today : e.start.date; d < e.end.date && d < addDays(today, config.days); d = addDays(d, 1)) {
              out.push({ ...common, allDay: true, start: at(d, '00:00').toISOString(), end: at(addDays(d, 1), '00:00').toISOString() });
            }
            return out;
          }), blocks: Object.values(days).filter((d) => d.day >= today).flatMap((d) => d.blocks) });
      if (result.actions.length) put('LAST_WRITE', now().getTime());
      // Day records are keyed by weekday (day:1 … day:7) and everything that reads them — the app's
      // list, Claude's week — looks seven days at most. Writing a longer plan into them
      // put two dates in every slot and the second week won, so the days that actually matter read
      // as nothing booked. The planner's own memory is the DAYS property, not these, so keeping them
      // to the week costs it nothing.
      const lastRecorded = addDays(today, 7);
      for (const [day, rec] of Object.entries(days)) {
        if (day >= today && day < lastRecorded) store.putCalendar(dayRecordId(day), rec);
      }
      if (!doc.calendar?.config) store.putCalendar('config', JSON.parse(JSON.stringify(CALENDAR_DEFAULTS)));
      watch.lap('record');
      // Check-ins (planner/checkins.js): a question for each task whose block has passed unticked. It
      // can never stop planning.
      try {
        checkins = createCheckins({ UrlFetchApp, Utilities, props: { get, put }, log, now, dayStartHour: dayStartHour(), crypto: pushCrypto });
        checkins.ask(store);
      } catch (err) {
        checkins = null;
        log(clean(`Check-ins stopped: ${err?.message ?? err}`));
      }
      watch.lap('checkins');
      // Hebrew's own pings, before the save, so their status goes in the same push.
      try {
        hebrewPings(store, t, today, events, cals, ...(hebrew ? [hebrew] : []));
      } catch (err) {
        log(clean(`Hebrew pings failed: ${err?.message ?? err}`));
      }
      watch.lap('hebrew');
      // The archive (planner/archive.js): once a week, records about days more than four weeks back move
      // into archive/<year>.json, and the save below leaves them out of data.json. Never stops the planner.
      try {
        const moved = await runArchive({ store, loader: session.archive, clientFor: session.clientFor,
          readBlob: (sha) => session.client.blob(sha), today, now: t });
        if (moved.error) log(clean(moved.error));
      } catch (err) {
        log(clean(`The archive step failed: ${err?.message ?? err}`));
      }
      watch.lap('archive');
      const problem = errors.length
        ? `${errors.length} calendar change${errors.length === 1 ? '' : 's'} failed — first: ${errors[0]}`
        : get('LAST_ERROR');
      heartbeat(store, t, problem ? clean(problem) : null, result.takenColors ?? [], calendarList(cals, new Set(watched.map((c) => c.id))));
      drop('LAST_ERROR');
      if (session.changed()) {
        const pushed = await save(session);
        if (!pushed.ok) {
          put('LAST_ERROR', clean(pushed.error));
          log(`Couldn't save to the dashboard: ${pushed.error}`);
          return 'failed';
        }
      }
      watch.lap('save');
      // Pings only once data.json holds the questions they open.
      if (checkins) {
        try {
          if (checkins.ping(store).changed) await save(session);
        } catch (err) {
          log(clean(`Check-in pings failed: ${err?.message ?? err}`));
        }
      }
      watch.lap('pings');
      // Nudges (planner/nudges.js): a push before a miss. Never stops the planner.
      try {
        const nudges = createNudges({ UrlFetchApp, Utilities, props: { get, put }, log, now, dayStartHour: dayStartHour(), crypto: pushCrypto });
        if (nudges.send(store).changed) await save(session);
      } catch (err) {
        log(clean(`Nudges failed: ${err?.message ?? err}`));
      }
      watch.lap('nudges');
      // A push to his devices, and a GitHub request, for the step below (the Sunday letter).
      const send = (message) => {
        const tools = pushCrypto ?? (Utilities ? gasCrypto(Utilities) : null);
        const privateKey = get('VAPID_PRIVATE'); const publicKey = get('VAPID_PUBLIC');
        const subs = pushSubscriptions(store.doc());
        if (!tools || !privateKey || !publicKey || !subs.length) return false;
        return makePusher({ UrlFetchApp, Utilities, tools, keys: { privateKey, publicKey }, t: now() })(subs, message).ok;
      };
      const fetchFor = (url, init) => {
        const res = UrlFetchApp.fetch(url, { method: String(init.method ?? 'GET').toLowerCase(), headers: init.headers, muteHttpExceptions: true,
          ...(init.body !== undefined ? { payload: init.body, contentType: 'application/json' } : {}) });
        return { status: res.getResponseCode(), text: res.getContentText() };
      };
      // The Sunday letter (planner/letter.js): one push when Claude's Sunday routine has written a new
      // one. Never stops the planner.
      if (hourly('LETTER_RAN', t)) try {
        createLetterPush({ request: fetchFor, props: { get, put }, now, send, log, today: logicalDay(now(), dayStartHour()) }).run();
      } catch (err) {
        log(clean(`Sunday letter failed: ${err?.message ?? err}`));
      }
      watch.lap('letter');

      if (errors.length) log(problem);
      return errors.length ? 'partly' : 'ok';
    } catch (err) {
      const message = clean(err?.message ?? err);
      put('LAST_ERROR', message);
      log(`The planner stopped: ${message}`);
      return 'failed';
    } finally {
      watch.lap('other');
      countRunTime(startedMs, watch.phases());
      lock.releaseLock();
    }
  }

  async function install() {
    for (const tr of ScriptApp.getProjectTriggers()) if (tr.getHandlerFunction() === 'run') ScriptApp.deleteTrigger(tr);
    ScriptApp.newTrigger('run').timeBased().everyMinutes(10).create();
    let config = CALENDAR_DEFAULTS;
    try {
      config = readPlannerConfig((await open()).store.doc()).config;
    } catch (err) {
      throw new Error(clean(err?.message ?? err));
    }
    const unwatched = [];
    // Its own copy of RotaCloud isn't watched: only the planner writes it (planner/rota.js).
    for (const c of resolveCalendars(calendars(), config).watched.filter((x) => x.id !== get('ROTA_CALENDAR_ID'))) {
      try {
        ScriptApp.newTrigger('run').forUserCalendar(c.id).onEventUpdated().create();
      } catch {
        unwatched.push(c.name.trim());
      }
    }
    drop('PAUSED');
    const first = await run();
    const also = unwatched.length
      ? ` Couldn't watch ${unwatched.join(', ')} for changes — the 10-minute run covers them.`
      : ' It also runs whenever one of your calendars changes.';
    return `Installed: the planner runs every 10 minutes.${also} First run: ${first}.`;
  }

  async function pause() {
    put('PAUSED', '1');
    try {
      const s = await open();
      const prev = plannerStatus(s.store.doc());
      s.store.putCalendar('status', { lastRun: prev?.lastRun ?? null, lastError: prev?.lastError ?? null, version, paused: true, takenColors: prev?.takenColors ?? [] });
      if (s.changed()) await save(s);
    } catch (err) {
      log(`Paused, but couldn't tell the dashboard: ${err?.message ?? err}`);
    }
    return 'Paused. Run resume() to start again.';
  }

  async function resume() {
    drop('PAUSED');
    return `Resumed. First run: ${await run()}.`;
  }

  // Every future event the planner made goes, and it pauses (nothing it made in the past is touched).
  async function removeAll() {
    put('PAUSED', '1');
    const t = now();
    let config = CALENDAR_DEFAULTS;
    try { config = readPlannerConfig((await open()).store.doc()).config; } catch { /* the defaults will do */ }
    const today = logicalDay(t, dayStartHour());
    const found = listEvents(resolveCalendars(calendars(), config).watched.map((c) => c.id),
      at(today, '00:00').toISOString(), at(addDays(today, 60), '00:00').toISOString(), { privateExtendedProperty: `${P.mine}=1` });
    let n = 0;
    for (const ev of found) {
      if (!(Date.parse(ev.start?.dateTime ?? '') > t.getTime())) continue;
      try {
        Calendar.Events.remove(ev.calendarId, ev.id);
        n++;
      } catch (err) {
        log(`Couldn't remove "${ev.summary}": ${err?.message ?? err}`);
      }
    }
    deleteProperty(props(), 'DAYS');
    return `Removed ${n} planned block${n === 1 ? '' : 's'} and paused the planner. Run resume() to start again.`;
  }

  // The web app's doPost (planner/relay.js): Claude's GitHub requests, made with this script's key.
  // Never throws: whatever goes wrong comes back as { error }, with the keys scrubbed out of it.
  function relay(e) {
    const request = (url, init) => {
      const res = UrlFetchApp.fetch(url, {
        method: init.method.toLowerCase(), headers: init.headers, muteHttpExceptions: true,
        ...(init.body !== undefined ? { payload: init.body, contentType: 'application/json' } : {}),
      });
      return { status: res.getResponseCode(), text: res.getContentText() };
    };
    let text;
    try {
      // The phone's widgets ask with { glance: key } (planner/glance.js); everything else is the relay.
      let req = null;
      try { req = JSON.parse(String(e?.postData?.contents ?? '')); } catch { /* the relay says so */ }
      // The map files and the course's phrases barely change: kept for hours. The answer itself is kept
      // a few minutes for the key that asked, so a widget asking again soon costs nothing.
      const slow = (url) => (/\/contents\/map\//.test(url) || url === HEBREW_CONTENT ? SLOW_FILE_SECONDS : 0);
      const glance = () => handleGlance({ req, repo: get('SYNC_REPO'), token: get('GITHUB_TOKEN'), request: cachedRequest(request, cache, slow), sha256Hex, now: now(), dayStartHour: dayStartHour(), hebrew: (today) => ({ ...hebrewProgress(today), phrases: readHebrewPhrases({ request: cachedRequest(fetchSync, cache, slow) }) }) });
      const answerKey = typeof req?.glance === 'string' ? `glance:${req.glance}` : null;
      const keep = (reply) => {
        try { if (answerKey && !JSON.parse(reply).error) cache.put(answerKey, reply, GLANCE_SECONDS); } catch { /* not kept */ }
        return reply;
      };
      if (req && typeof req === 'object' && 'glance' in req && req.act) {
        // A widget doing something (planner/glance.js, applyGlanceAct): the change, then the tiles as
        // they now are, with a line saying what happened.
        const problem = glanceKeyProblem({ req, repo: get('SYNC_REPO'), token: get('GITHUB_TOKEN'), request, sha256Hex });
        const acted = problem ? { ok: false, text: problem } : glanceAct(req.act);
        let out = {};
        try { out = JSON.parse(keep(glance())); } catch { out = {}; }
        text = JSON.stringify({ ...out, acted });
      } else {
        text = req && typeof req === 'object' && 'glance' in req
          ? (answerKey && cache.get(answerKey)) || keep(glance())
          : handleRelay({ raw: e?.postData?.contents, repo: get('SYNC_REPO'), token: get('GITHUB_TOKEN'), request, sha256Hex });
      }
    } catch (err) {
      text = JSON.stringify({ error: `The relay failed: ${clean(err?.message ?? err)}` });
    }
    if (!ContentService) return text;
    return ContentService.createTextOutput(text).setMimeType(ContentService.MimeType.JSON);
  }

  // A widget's action (planner/glance.js, applyGlanceAct), written straight through UrlFetchApp as the
  // ✓ links are (see tick below): read data.json, apply, write with its sha, again on a clash.
  // { ok, text }; never throws.
  function glanceAct(act) {
    const lock = LockService.getScriptLock();
    if (!lock.tryLock(30000)) return { ok: false, text: 'The planner is busy: try again in a minute.' };
    try {
      const repo = get('SYNC_REPO');
      const url = `https://api.github.com/repos/${repo}/contents/data.json`;
      const headers = { Authorization: `Bearer ${get('GITHUB_TOKEN')}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' };
      const call = (method, to, body) => {
        const res = UrlFetchApp.fetch(to, { method, headers, muteHttpExceptions: true, ...(body ? { payload: JSON.stringify(body), contentType: 'application/json' } : {}) });
        return { status: res.getResponseCode(), json: () => JSON.parse(res.getContentText()) };
      };
      const t = now();
      const today = logicalDay(t, dayStartHour());
      for (let attempt = 0; attempt < 3; attempt++) {
        const got = call('get', url);
        if (got.status !== 200) return { ok: false, text: `Couldn't read the dashboard (GitHub ${got.status}).` };
        const file = got.json();
        const content = file.content && file.encoding !== 'none' ? file.content : call('get', `https://api.github.com/repos/${repo}/git/blobs/${file.sha}`).json().content;
        const store = createStore({ storage: new MemoryStorage({ [DATA_KEY]: decodeBase64(content), [SETTINGS_KEY]: JSON.stringify({ dayStartHour: dayStartHour() }) }), now });
        let changed = false;
        store.subscribe((reason) => { if (reason === 'local') changed = true; });
        const res = applyGlanceAct(store, act, { today, now: t });
        if (!changed) return res;
        const put = call('put', url, { message: 'sync', content: encodeBase64(JSON.stringify(store.doc())), sha: file.sha });
        if (put.status === 200 || put.status === 201) return res;
        if (put.status !== 409 && put.status !== 422) return { ok: false, text: `Couldn't save it (GitHub ${put.status}).` };
      }
      return { ok: false, text: 'Another device kept writing at the same moment: try again.' };
    } catch (err) {
      return { ok: false, text: `Couldn't do it: ${clean(err?.message ?? err)}` };
    } finally {
      lock.releaseLock();
    }
  }

  // The web app's doGet: a tap on a block's ✓ link. Apps Script can't wait for a promise in doGet (2 Nov
  // 2026: "the returned value is not a supported return type"), so this reads and writes data.json
  // straight through UrlFetchApp, as the relay does: read, tick, write with its sha, again on a clash.
  // The calendar follows at the next run. Never throws: George sees a line saying what happened.
  function tick(e) {
    const say = (text) => (ContentService ? ContentService.createTextOutput(text) : text);
    const lock = LockService.getScriptLock();
    if (!lock.tryLock(30000)) return say('The planner is busy — tap the link again in a minute.');
    try {
      const repo = get('SYNC_REPO');
      const url = `https://api.github.com/repos/${repo}/contents/data.json`;
      const headers = { Authorization: `Bearer ${get('GITHUB_TOKEN')}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' };
      const call = (method, to, body) => {
        const res = UrlFetchApp.fetch(to, { method, headers, muteHttpExceptions: true, ...(body ? { payload: JSON.stringify(body), contentType: 'application/json' } : {}) });
        return { status: res.getResponseCode(), json: () => JSON.parse(res.getContentText()) };
      };
      for (let attempt = 0; attempt < 3; attempt++) {
        const got = call('get', url);
        if (got.status !== 200) return say(`Couldn't read the dashboard (GitHub ${got.status}). Tap the link again.`);
        const file = got.json();
        // Over 1 MB, the Contents API leaves the content out: read it as a blob.
        const content = file.content && file.encoding !== 'none' ? file.content : call('get', `https://api.github.com/repos/${repo}/git/blobs/${file.sha}`).json().content;
        const store = createStore({ storage: new MemoryStorage({ [DATA_KEY]: decodeBase64(content), [SETTINGS_KEY]: JSON.stringify({ dayStartHour: dayStartHour() }) }), now });
        let changed = false;
        store.subscribe((reason) => { if (reason === 'local') changed = true; });
        const res = handleTick({ params: e?.parameter ?? {}, store, hmacHex: signer(), now: now() });
        if (!changed) return say(res.text);
        const put = call('put', url, { message: 'sync', content: encodeBase64(JSON.stringify(store.doc())), sha: file.sha });
        if (put.status === 200 || put.status === 201) return say(res.text);
        if (put.status !== 409 && put.status !== 422) return say(`Couldn't save the tick (GitHub ${put.status}). Tap the link again.`);
      }
      return say('Another device kept writing at the same moment — tap the link again.');
    } catch (err) {
      return say(`Couldn't tick it: ${clean(err?.message ?? err)}`);
    } finally {
      lock.releaseLock();
    }
  }

  const relayKind = (e) => (/"glance"/.test(String(e?.postData?.contents ?? '')) ? 'widget' : 'relay');
  return {
    run: counted((e) => (e?.calendarId ? 'calendar' : 'timer'), run), install, pause, resume, removeAll,
    relay: counted(relayKind, relay), tick: counted(() => 'tick', tick),
  };
}

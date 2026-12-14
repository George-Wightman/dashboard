// Shifts straight from RotaCloud (14 Dec 2026). George's rota reached Google Calendar as a subscribed
// "From URL" calendar, which Google re-reads when it likes: hours, sometimes most of a day. Here the
// planner reads the same feed itself, each run, and keeps a calendar of its own in step with it, so a
// shift booked or moved in RotaCloud is in his calendar (and the dashboard's Hours) within ten minutes.
//
// The feed's address is read once from the subscribed calendar's own name (Google names a subscription
// after its URL) and kept in the ROTA_FEED_URL script property: it is a key to his rota, so it never goes
// in the repo. The planner's calendar takes the subscription's name and colour. Until it holds every
// shift the planner reads the subscription as before; then the subscription is hidden from the planner
// and removed from his calendar list once, so the shifts don't show twice.
//
// Pure apart from the services handed in. Never throws: problems come back as `error`.

import { logicalDay } from '../js/dates.js';

export const FEED = /^(?:https?|webcal):\/\/feeds\.rotacloud\.com\/\S+$/i;
// Calendar writes per run: the first fill (about 190 shifts) takes two runs, not a burst Google refuses.
export const WRITES_PER_RUN = 100;
// With the feed unchanged, the calendar itself is checked against it this often (a hand edit is put back).
const CHECK_MS = 55 * 60000;
const PROP = 'rota';

// ---- The feed --------------------------------------------------------------------------------------

const unescape = (v) => v.replace(/\\([\\;,nN])/g, (_, c) => (c === 'n' || c === 'N' ? '\n' : c));

// One content line: name, parameters and value. A colon inside a quoted parameter isn't the split.
function contentLine(line) {
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === '"') quoted = !quoted;
    else if (c === ':' && !quoted) {
      const [name, ...params] = line.slice(0, i).split(';');
      const p = {};
      for (const kv of params) {
        const eq = kv.indexOf('=');
        if (eq > 0) p[kv.slice(0, eq).toUpperCase()] = kv.slice(eq + 1).replace(/^"|"$/g, '');
      }
      return { name: name.toUpperCase(), params: p, value: line.slice(i + 1) };
    }
  }
  return null;
}

// Wall-clock parts in an IANA zone to the moment they name (two passes cover a clock change).
function zoned(y, mo, d, h, mi, s, zone) {
  const guess = Date.UTC(y, mo - 1, d, h, mi, s);
  let fmt;
  try {
    fmt = new Intl.DateTimeFormat('en-GB', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
  } catch {
    return new Date(y, mo - 1, d, h, mi, s).getTime();
  }
  const offset = (ms) => {
    const p = Object.fromEntries(fmt.formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
    return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - ms;
  };
  let t = guess - offset(guess);
  t = guess - offset(t);
  return t;
}

// A DTSTART or DTEND: { dateTime } (an ISO moment) or { date } for an all-day one; null when unreadable.
function when(prop) {
  if (!prop) return null;
  const v = prop.value.trim();
  const day = /^(\d{4})(\d\d)(\d\d)$/.exec(v);
  if (day) return { date: `${day[1]}-${day[2]}-${day[3]}` };
  const m = /^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)(Z?)$/.exec(v);
  if (!m) return null;
  const [y, mo, d, h, mi, s] = m.slice(1, 7).map(Number);
  // UTC (what RotaCloud sends), a named zone, or floating: his own local time.
  const ms = m[7] ? Date.UTC(y, mo - 1, d, h, mi, s)
    : prop.params.TZID ? zoned(y, mo, d, h, mi, s, prop.params.TZID)
      : new Date(y, mo - 1, d, h, mi, s).getTime();
  return Number.isFinite(ms) ? { dateTime: new Date(ms).toISOString() } : null;
}

// The feed's shifts: [{ uid, summary, description, location, start, end }], cancelled ones left out.
// A repeating event (RotaCloud sends none) keeps only its first time. Throws when it isn't a calendar.
export function parseIcs(text) {
  const lines = String(text ?? '').replace(/\r?\n[ \t]/g, '').split(/\r?\n/);
  if (!lines.some((l) => /^BEGIN:VCALENDAR\s*$/i.test(l))) throw new Error("The RotaCloud feed didn't send a calendar");
  const out = [];
  let ev = null;
  for (const raw of lines) {
    const line = contentLine(raw);
    if (!line) continue;
    if (line.name === 'BEGIN' && /^VEVENT$/i.test(line.value)) { ev = {}; continue; }
    if (line.name === 'END' && /^VEVENT$/i.test(line.value)) {
      const start = when(ev.DTSTART);
      let end = when(ev.DTEND);
      if (start && !end) end = start.date ? { date: start.date } : start;
      const uid = ev.UID ? unescape(ev.UID.value).trim() : '';
      if (uid && start && end && !/^CANCELLED$/i.test(ev.STATUS?.value ?? '')) {
        out.push({
          uid, start, end,
          summary: unescape(ev.SUMMARY?.value ?? '').trim(),
          description: unescape(ev.DESCRIPTION?.value ?? '').trim(),
          location: unescape(ev.LOCATION?.value ?? '').trim(),
        });
      }
      ev = null;
      continue;
    }
    // The first of each property wins: a nested alarm's own lines come after.
    if (ev && !ev[line.name]) ev[line.name] = line;
  }
  return out;
}

// What a run compares: the feed less its DTSTAMP lines, which change on every fetch.
export const feedKey = (text) => String(text ?? '').replace(/\r?\n[ \t]/g, '').split(/\r?\n/).filter((l) => !/^DTSTAMP[:;]/i.test(l)).join('\n');

// ---- The calendar ------------------------------------------------------------------------------------

const moment = (t) => (t?.date ? `d:${t.date}` : `t:${Date.parse(t?.dateTime ?? '')}`);
const startMs = (t) => (t?.date ? Date.parse(`${t.date}T00:00:00Z`) : Date.parse(t?.dateTime ?? ''));

// The event as the planner writes it. No reminders: the subscription never had any.
export function eventBody(s) {
  return {
    summary: s.summary, description: s.description, location: s.location,
    start: s.start.date ? { date: s.start.date } : { dateTime: s.start.dateTime },
    end: s.end.date ? { date: s.end.date } : { dateTime: s.end.dateTime },
    reminders: { useDefault: false },
    extendedProperties: { private: { [PROP]: s.uid } },
  };
}

const same = (e, s) => (e.summary ?? '') === s.summary && (e.description ?? '') === s.description
  && (e.location ?? '') === s.location && moment(e.start) === moment(s.start) && moment(e.end) === moment(s.end);

// The changes that put the calendar's events in step with the feed: [{ op, eventId?, body? }], and how
// many are left for the next run. Events without the planner's mark (his own) are never touched. One
// gone from the feed is removed only if it starts after the feed's first shift, so a feed that drops
// its old months can't take his history with it. Inserts go soonest first, so the shifts that matter
// now are there after the first run.
export function rotaActions(feed, events, { limit = WRITES_PER_RUN, now = Date.now() } = {}) {
  const byUid = new Map(feed.map((s) => [s.uid, s]));
  const first = feed.reduce((lo, s) => Math.min(lo, startMs(s.start)), Infinity);
  const seen = new Set();
  const actions = [];
  for (const e of events) {
    const uid = e.extendedProperties?.private?.[PROP];
    if (!uid || e.status === 'cancelled') continue;
    const s = byUid.get(uid);
    if (!s) {
      if (startMs(e.start) >= first) actions.push({ op: 'remove', eventId: e.id });
      continue;
    }
    if (seen.has(uid)) { actions.push({ op: 'remove', eventId: e.id }); continue; }
    seen.add(uid);
    if (!same(e, s)) actions.push({ op: 'patch', eventId: e.id, body: eventBody(s) });
  }
  const distance = (s) => Math.abs(startMs(s.start) - now);
  for (const s of feed.filter((x) => !seen.has(x.uid)).sort((a, b) => distance(a) - distance(b))) {
    actions.push({ op: 'insert', body: eventBody(s) });
  }
  return { actions: actions.slice(0, limit), left: Math.max(0, actions.length - limit) };
}

// Minutes of shifts by day (his day, which starts at `dayStartHour`), for the payslip check.
export function rotaDays(feed, dayStartHour = 4) {
  const out = {};
  for (const s of feed) {
    if (!s.start.dateTime || !s.end.dateTime) continue;
    const min = Math.round((Date.parse(s.end.dateTime) - Date.parse(s.start.dateTime)) / 60000);
    if (!(min > 0)) continue;
    const day = logicalDay(new Date(s.start.dateTime), dayStartHour);
    out[day] = (out[day] ?? 0) + min;
  }
  return Object.fromEntries(Object.entries(out).sort(([a], [b]) => a.localeCompare(b)));
}

// ---- A run -------------------------------------------------------------------------------------------

// cals: Google's calendar list entries ({ id, summary, summaryOverride, backgroundColor, foregroundColor }).
// request(url) → { status, text }. props: { get, put, drop }. hash(text) → a short digest.
// needFeed: parse the feed even when it hasn't changed. Returns { hide: Set of calendar ids the planner
// should not read, wrote, created, feed (the shifts, when it was read), error }.
export function syncRota({ Calendar, cals, request, props, hash, now = () => new Date(), log = () => {}, needFeed = false }) {
  const out = { hide: new Set(), wrote: 0, created: false, feed: null, error: null, active: false };
  const subs = cals.filter((c) => FEED.test(String(c.summary ?? '').trim()));
  let url = props.get('ROTA_FEED_URL');
  if (!url && subs.length) { url = subs[0].summary.trim(); props.put('ROTA_FEED_URL', url); }
  if (!url) return out;
  out.active = true;
  url = url.replace(/^webcal:/i, 'https:');
  let mirrorId = props.get('ROTA_CALENDAR_ID');
  if (mirrorId && !cals.some((c) => c.id === mirrorId)) {
    // He deleted it: start again, and read the subscription meanwhile.
    props.drop('ROTA_CALENDAR_ID'); props.drop('ROTA_READY'); props.drop('ROTA_KEY');
    mirrorId = null;
  }
  const ready = () => props.get('ROTA_READY') === '1';
  const hide = () => {
    out.hide = new Set(ready() ? subs.map((c) => c.id) : mirrorId ? [mirrorId] : []);
    return out;
  };
  try {
    const res = request(url);
    if (res.status !== 200) throw new Error(`RotaCloud answered ${res.status}`);
    const key = hash(feedKey(res.text));
    const t = now().getTime();
    const fresh = props.get('ROTA_KEY') !== key;
    if (mirrorId && ready() && !fresh && !needFeed && t - Number(props.get('ROTA_CHECKED') ?? 0) < CHECK_MS) return hide();
    const feed = parseIcs(res.text);
    if (fresh || needFeed) out.feed = feed;
    if (!mirrorId) {
      const sub = subs[0];
      const made = Calendar.Calendars.insert({ summary: (sub?.summaryOverride || 'RotaCloud shifts').trim(), timeZone: 'Europe/London' });
      mirrorId = made.id;
      props.put('ROTA_CALENDAR_ID', mirrorId);
      out.created = true;
      if (sub?.backgroundColor) {
        try { Calendar.CalendarList.patch({ backgroundColor: sub.backgroundColor, foregroundColor: sub.foregroundColor || '#000000' }, mirrorId, { colorRgbFormat: true }); }
        catch { /* only its colour */ }
      }
    }
    const events = [];
    let pageToken;
    do {
      const page = Calendar.Events.list(mirrorId, { singleEvents: true, showDeleted: false, maxResults: 2500, pageToken });
      events.push(...(page.items ?? []));
      pageToken = page.nextPageToken;
    } while (pageToken);
    const { actions, left } = rotaActions(feed, events, { now: t });
    const errors = [];
    for (const a of actions) {
      try {
        if (a.op === 'insert') Calendar.Events.insert(a.body, mirrorId);
        else if (a.op === 'patch') Calendar.Events.patch(a.body, mirrorId, a.eventId);
        else Calendar.Events.remove(mirrorId, a.eventId);
        out.wrote++;
      } catch (err) {
        errors.push(`${a.op}: ${err?.message ?? err}`);
      }
    }
    props.put('ROTA_CHECKED', t);
    if (!left && !errors.length) {
      props.put('ROTA_KEY', key);
      if (!ready()) {
        props.put('ROTA_READY', '1');
        // The subscription goes from his list once, now the planner's calendar holds every shift.
        if (props.get('ROTA_SUBSCRIPTION_GONE') !== '1') {
          for (const c of subs) {
            try { Calendar.CalendarList.remove(c.id); } catch (err) { log(`Couldn't remove the old RotaCloud subscription: ${err?.message ?? err}`); }
          }
          props.put('ROTA_SUBSCRIPTION_GONE', '1');
        }
      }
    } else {
      props.drop('ROTA_KEY');
    }
    if (errors.length) out.error = `${errors.length} shift change${errors.length === 1 ? '' : 's'} failed — first: ${errors[0]}`;
  } catch (err) {
    out.error = `RotaCloud: ${err?.message ?? err}`;
  }
  return hide();
}

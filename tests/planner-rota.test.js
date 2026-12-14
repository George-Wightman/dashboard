// Shifts straight from RotaCloud (planner/rota.js): the feed read each run and copied into the
// planner's own calendar, instead of waiting for Google to re-read a subscribed one.

process.env.TZ = 'Europe/London';

import { test } from 'node:test';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import { parseIcs, feedKey, rotaActions, syncRota, eventBody, WRITES_PER_RUN } from '../planner/rota.js';
import { createPlanner } from '../planner/gas.js';
import { attention } from '../js/attention.js';
import { at } from '../planner/time.js';
import { fixture } from './helpers.js';
import { FakeCalendar, CALS } from './planner-fakes.js';
import { FakeRepo, appsScript } from './planner-apps.js';

const sha = (t) => crypto.createHash('sha256').update(t).digest('hex');
const URL = 'https://feeds.rotacloud.com/calendar/abc123/feed.ics';
const SUB = 'sub@import.calendar.google.com';

const vevent = (uid, from, to, summary = 'Shift', extra = '') =>
  `BEGIN:VEVENT\r\nUID:${uid}\r\nDTSTART:${from}\r\nDTEND:${to}\r\nDTSTAMP:20261214T111710Z\r\nDESCRIPTION:\r\nSUMMARY:${summary}\r\n${extra}END:VEVENT\r\n`;
const ics = (...events) => `BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//RotaCloud//RotaCloud//EN\r\n${events.join('')}END:VCALENDAR\r\n`;

test('parseIcs: UTC times, a named zone, an all-day event, folded and escaped text; cancelled ones left out', () => {
  const text = ics(
    vevent('1', '20261215T090000Z', '20261215T130000Z', 'Shift (WT)'),
    'BEGIN:VEVENT\r\nUID:2\r\nDTSTART;TZID=Europe/Vienna:20260701T090000\r\nDTEND;TZID="Europe/Vienna":20260701T100000\r\n'
      + 'SUMMARY:Long\r\n  title\\, with a comma\r\nDESCRIPTION:line one\\nline two\r\nEND:VEVENT\r\n',
    'BEGIN:VEVENT\r\nUID:3\r\nDTSTART;VALUE=DATE:20261224\r\nDTEND;VALUE=DATE:20261225\r\nSUMMARY:Off\r\nEND:VEVENT\r\n',
    vevent('4', '20261216T090000Z', '20261216T100000Z', 'Gone', 'STATUS:CANCELLED\r\n'),
  );
  const got = parseIcs(text);
  assert.deepEqual(got.map((s) => s.uid), ['1', '2', '3']);
  assert.deepEqual(got[0], { uid: '1', summary: 'Shift (WT)', description: '', location: '',
    start: { dateTime: '2026-12-15T09:00:00.000Z' }, end: { dateTime: '2026-12-15T13:00:00.000Z' } });
  // Vienna is UTC+2 in July.
  assert.equal(got[1].start.dateTime, '2026-07-01T07:00:00.000Z');
  assert.equal(got[1].end.dateTime, '2026-07-01T08:00:00.000Z');
  assert.equal(got[1].summary, 'Long title, with a comma');
  assert.equal(got[1].description, 'line one\nline two');
  assert.deepEqual([got[2].start, got[2].end], [{ date: '2026-12-24' }, { date: '2026-12-25' }]);
  assert.throws(() => parseIcs('<html>Not found</html>'), /didn't send a calendar/);
});

test('feedKey ignores DTSTAMP, which changes on every fetch, and nothing else', () => {
  const a = ics(vevent('1', '20261215T090000Z', '20261215T130000Z'));
  assert.equal(feedKey(a), feedKey(a.replace(/DTSTAMP:\d+T\d+Z/, 'DTSTAMP:20261215T000000Z')));
  assert.notEqual(feedKey(a), feedKey(a.replace('T130000Z', 'T140000Z')));
});

const shift = (uid, from, to, summary = 'Shift') => ({ uid, summary, description: '', location: '', start: { dateTime: from }, end: { dateTime: to } });
const mirrored = (id, s) => ({ id, ...eventBody(s), status: 'confirmed' });

test('rotaActions: new shifts in, moved ones patched, dropped ones out — his own events and old history kept', () => {
  const now = Date.parse('2026-12-14T12:00:00Z');
  const a = shift('a', '2026-12-15T09:00:00.000Z', '2026-12-15T13:00:00.000Z');
  const b = shift('b', '2026-12-16T09:00:00.000Z', '2026-12-16T13:00:00.000Z');
  const c = shift('c', '2026-12-17T09:00:00.000Z', '2026-12-17T13:00:00.000Z');
  const events = [
    mirrored('ea', a),
    mirrored('eb', { ...b, end: { dateTime: '2026-12-16T12:00:00.000Z' } }), // moved in RotaCloud
    mirrored('egone', shift('gone', '2026-12-18T09:00:00.000Z', '2026-12-18T10:00:00.000Z')), // deleted there
    mirrored('eold', shift('old', '2026-03-01T09:00:00.000Z', '2026-03-01T10:00:00.000Z')), // before the feed's first shift
    mirrored('edupe', a), // the same shift twice
    { id: 'mine', summary: 'Note to self', start: { dateTime: '2026-12-15T08:00:00Z' }, end: { dateTime: '2026-12-15T08:30:00Z' } },
  ];
  const { actions, left } = rotaActions([a, b, c], events, { now });
  assert.equal(left, 0);
  assert.deepEqual(actions.map((x) => [x.op, x.eventId ?? x.body.extendedProperties.private.rota]),
    [['patch', 'eb'], ['remove', 'egone'], ['remove', 'edupe'], ['insert', 'c']]);
  // In step: nothing to do.
  assert.deepEqual(rotaActions([a], [mirrored('ea', a)], { now }).actions, []);
});

test('rotaActions: at most the limit a run, the shifts nearest now first', () => {
  const now = Date.parse('2026-12-14T12:00:00Z');
  const feed = Array.from({ length: 5 }, (_, i) => shift(`s${i}`, `2026-12-${10 + i * 2}T09:00:00.000Z`, `2026-12-${10 + i * 2}T10:00:00.000Z`));
  const { actions, left } = rotaActions(feed, [], { limit: 2, now });
  assert.equal(left, 3);
  // The 14th (3 hours off), then the 16th (2 days), before the 12th (4 days ago).
  assert.deepEqual(actions.map((x) => x.body.extendedProperties.private.rota), ['s2', 's3']);
});

// Google's calendar list and the Calendar service, with what syncRota adds on top of the planner's fake.
function google(entries = [{ id: SUB, summary: URL, summaryOverride: 'Shifts', backgroundColor: '#ff0000' }]) {
  const cal = new FakeCalendar([], CALS.map((c) => ({ ...c })));
  for (const e of entries) cal.calendars.push({ ...e, name: e.summaryOverride ?? e.summary });
  const svc = cal.service();
  svc.CalendarList.list = () => ({ items: cal.calendars.map((c) => ({ id: c.id, summary: c.summary ?? c.name, summaryOverride: c.summaryOverride, primary: c.primary || undefined, backgroundColor: c.backgroundColor, accessRole: 'owner' })) });
  svc.CalendarList.patch = (body, id) => Object.assign(cal.calendars.find((c) => c.id === id), body);
  svc.CalendarList.remove = (id) => { cal.calendars = cal.calendars.filter((c) => c.id !== id); };
  svc.Calendars = { insert: (body) => { const id = `rota${cal.calendars.length}@group`; cal.calendars.push({ id, summary: body.summary, name: body.summary }); return { id }; } };
  return { cal, svc };
}

function propsOf(initial = {}) {
  const map = new Map(Object.entries(initial));
  return { map, get: (k) => (map.has(k) ? map.get(k) : null), put: (k, v) => map.set(k, String(v)), drop: (k) => map.delete(k) };
}

test('syncRota: finds the feed from the subscription, fills its own calendar, then hides and removes the subscription', () => {
  const { cal, svc } = google();
  const props = propsOf();
  const feed = Array.from({ length: WRITES_PER_RUN + 20 }, (_, i) => vevent(`u${i}`, `2026${String(1 + (i % 12)).padStart(2, '0')}${String(1 + (i % 28)).padStart(2, '0')}T${String(i % 20).padStart(2, '0')}0000Z`, `2026${String(1 + (i % 12)).padStart(2, '0')}${String(1 + (i % 28)).padStart(2, '0')}T${String((i % 20) + 2).padStart(2, '0')}0000Z`));
  let text = ics(...feed);
  const fetched = [];
  const args = () => ({ Calendar: svc, cals: svc.CalendarList.list().items, props, hash: sha, now: () => new Date('2026-12-14T12:00:00Z'),
    request: (url) => { fetched.push(url); return { status: 200, text }; } });

  const first = syncRota(args());
  assert.equal(props.get('ROTA_FEED_URL'), URL);
  assert.deepEqual(fetched, [URL]);
  const mirror = props.get('ROTA_CALENDAR_ID');
  assert.ok(first.created && mirror);
  const made = cal.calendars.find((c) => c.id === mirror);
  assert.equal(made.summary, 'Shifts');
  assert.equal(made.backgroundColor, '#ff0000');
  assert.equal(first.wrote, WRITES_PER_RUN);
  // Not all there yet: the planner keeps reading the subscription, and doesn't read the half-filled copy.
  assert.deepEqual([...first.hide], [mirror]);
  assert.ok(cal.calendars.some((c) => c.id === SUB));

  const second = syncRota(args());
  assert.equal(second.wrote, 20);
  assert.equal(cal.all().filter((e) => e.calendarId === mirror).length, WRITES_PER_RUN + 20);
  assert.equal(props.get('ROTA_READY'), '1');
  assert.ok(!cal.calendars.some((c) => c.id === SUB), 'the subscription is removed from his list');

  // Unchanged feed: one fetch, nothing listed or written.
  const listed = svc.Events.list;
  let lists = 0;
  svc.Events.list = (...a) => { lists++; return listed(...a); };
  assert.equal(syncRota(args()).wrote, 0);
  assert.equal(lists, 0);

  // A shift moved in RotaCloud is moved here at the next run.
  text = text.replace('UID:u0\r\nDTSTART:20260101T000000Z', 'UID:u0\r\nDTSTART:20260101T010000Z');
  assert.equal(syncRota(args()).wrote, 1);
  const u0 = cal.all().find((e) => e.extendedProperties?.private?.rota === 'u0');
  assert.equal(u0.start.dateTime, '2026-01-01T01:00:00.000Z');

  // He re-adds the subscription some day: the planner still doesn't read it twice, and leaves it be.
  cal.calendars.push({ id: SUB, summary: URL, summaryOverride: 'Shifts', name: 'Shifts' });
  const again = syncRota(args());
  assert.deepEqual([...again.hide], [SUB]);
  assert.ok(cal.calendars.some((c) => c.id === SUB));
});

test('syncRota: no RotaCloud subscription and no address, nothing happens; a feed that fails changes nothing', () => {
  const { svc } = google([]);
  const props = propsOf();
  const r = syncRota({ Calendar: svc, cals: svc.CalendarList.list().items, props, hash: String, request: () => assert.fail('no fetch') });
  assert.deepEqual([r.wrote, r.error, r.hide.size], [0, null, 0]);

  const g = google();
  const p = propsOf();
  const bad = syncRota({ Calendar: g.svc, cals: g.svc.CalendarList.list().items, props: p, hash: String, request: () => ({ status: 503, text: '' }) });
  assert.match(bad.error, /RotaCloud answered 503/);
  assert.equal(p.get('ROTA_CALENDAR_ID'), null);
  assert.deepEqual([...bad.hide], []);
});

test('syncRota: his copy deleted, it starts again and reads the subscription meanwhile', () => {
  const { cal, svc } = google();
  const props = propsOf({ ROTA_FEED_URL: URL, ROTA_CALENDAR_ID: 'deleted@group', ROTA_READY: '1' });
  const r = syncRota({ Calendar: svc, cals: svc.CalendarList.list().items, props, hash: String, now: () => new Date('2026-12-14T12:00:00Z'),
    request: () => ({ status: 200, text: ics(vevent('1', '20261215T090000Z', '20261215T130000Z')) }) });
  assert.ok(r.created);
  assert.notEqual(props.get('ROTA_CALENDAR_ID'), 'deleted@group');
  assert.equal(cal.all().length, 1);
});

test('the planner run: a shift booked in RotaCloud a minute ago is in Hours this run, and the shifts are read once', async () => {
  const { cal, svc } = google();
  const TUE = '2026-12-15';
  const doc = fixture({ items: [] });
  doc.calendar = { config: { status: 'active', id: 'config', workCalendar: 'Shifts' } };
  const repo = new FakeRepo(doc);
  let t = at('2026-12-14', '12:00');
  const feed = ics(vevent('9', '20261215T090000Z', '20261215T130000Z'));
  const env = appsScript({ cal, repo, props: { GITHUB_TOKEN: 'ghp_dummy_token_1234567890', SYNC_REPO: 'o/r' }, now: () => t,
    gemini: (url) => (url === URL ? { status: 200, body: feed } : { status: 500, body: {} }) });
  // The subscription as Google has it, a day behind: nothing yet.
  const planner = createPlanner({ ...env, Calendar: svc, version: 'test1' });
  assert.equal(await planner.run(), 'ok');
  const upcoming = repo.doc().calendar['hours:upcoming'].list;
  assert.deepEqual(upcoming.map((s) => [s.day, s.minutes]), [[TUE, 240]]);
  assert.equal(upcoming[0].title, 'Shift');
  const status = repo.doc().calendar.status;
  assert.equal(status.calendars.filter((c) => c.name === 'Shifts').length, 1);
  assert.ok(!env.lines.some((l) => l.includes('abc123')), 'the feed address never reaches the log');
});

test('a RotaCloud problem shows in the attention list', () => {
  const doc = fixture({ items: [] });
  doc.calendar = { 'rota-status': { id: 'rota-status', status: 'active', lastError: 'RotaCloud: RotaCloud answered 503' } };
  assert.ok(attention(doc, '2026-12-14').some((l) => /RotaCloud answered 503/.test(l)));
});

test('rotaDays: minutes by his day (a shift starting after midnight but before 4am is the day before)', async () => {
  const { rotaDays } = await import('../planner/rota.js');
  const feed = parseIcs(ics(
    vevent('1', '20261215T090000Z', '20261215T130000Z'),
    vevent('2', '20261215T150000Z', '20261215T170000Z'),
    vevent('3', '20261217T010000Z', '20261217T020000Z'),
  ));
  assert.deepEqual(rotaDays(feed, 4), { '2026-12-15': 360, '2026-12-16': 60 });
});

test('the planner run keeps RotaCloud\'s days, and a payslip is checked against them', async () => {
  const { hoursSummary, ROTA_DAYS_ID, PAY_ID, payslipId } = await import('../js/hours.js');
  const { cal, svc } = google();
  const doc = fixture({ items: [] });
  doc.calendar = { config: { status: 'active', id: 'config', workCalendar: 'Shifts' } };
  const repo = new FakeRepo(doc);
  const feed = ics(vevent('8', '20261120T090000Z', '20261120T130000Z'), vevent('9', '20261215T090000Z', '20261215T130000Z'));
  const env = appsScript({ cal, repo, props: { GITHUB_TOKEN: 'ghp_dummy_token_1234567890', SYNC_REPO: 'o/r' }, now: () => at('2026-12-14', '12:00'),
    gemini: (url) => (url === URL ? { status: 200, body: feed } : { status: 500, body: {} }) });
  await createPlanner({ ...env, Calendar: svc, version: 'test1' }).run();
  const saved = repo.doc();
  assert.deepEqual(saved.calendar[ROTA_DAYS_ID].days, { '2026-11-20': 240, '2026-12-15': 240 });
  saved.calendar[PAY_ID] = { id: PAY_ID, status: 'active', rate: 10, holidayPct: 0, cutoff: 23 };
  saved.calendar[payslipId('2026-11')] = { id: payslipId('2026-11'), status: 'active', period: '2026-11', hours: 6, gross: 60, net: 60 };
  const slip = hoursSummary(saved, '2026-12-14').slips[0];
  assert.deepEqual([slip.rotaHours, slip.rotaDiff], [4, 2]);
});

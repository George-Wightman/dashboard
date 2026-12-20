import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  TILE_IDS, DEFAULT_TILES, PARKED_BY_DEFAULT, normalizeTiles, moveTile, nudgeTile, hideTile, showTile, loadTiles, saveTiles, TILES_KEY,
  bodyHero, hebrewHero,
} from '../js/tiles.js';
import { MemoryStorage, fixture } from './helpers.js';

test('Money leads as three tiles, then EU days, London, the family tree and Today; the rest are parked', () => {
  assert.deepEqual(TILE_IDS.slice(0, 7), ['pay', 'forecast', 'spending', 'eu', 'london', 'family', 'today']);
  assert.ok(!PARKED_BY_DEFAULT.includes('family'));
  assert.deepEqual(DEFAULT_TILES.hidden, PARKED_BY_DEFAULT);
  for (const id of ['review', 'needs', 'body', 'fuel', 'hebrew', 'goals', 'weeks', 'countdown', 'week', 'map']) assert.ok(PARKED_BY_DEFAULT.includes(id), id);
  assert.ok(!TILE_IDS.includes('money'));
});

test('an arrangement saved before Money led is replaced once; a v2 one is kept', () => {
  const v1 = { v: 1, order: ['hebrew', 'money', 'body', 'eu'], hidden: ['body'] };
  assert.deepEqual(normalizeTiles(v1), DEFAULT_TILES);
  const mine = { v: 2, order: ['eu', 'pay', 'forecast', 'spending', 'london', 'today'], hidden: ['body'] };
  const kept = normalizeTiles(mine);
  assert.deepEqual(kept.order.slice(0, 6), mine.order);
  assert.deepEqual(kept.hidden, ['body']);
  assert.equal(kept.order.length, TILE_IDS.length);
  assert.deepEqual(normalizeTiles(kept), kept);
  // A tile new since then (the family tree) arrives after the saved ones, showing.
  assert.equal(kept.order[6], 'family');
  assert.ok(!kept.hidden.includes('family'));
});

test('normalising drops strangers and repeats, adds the missing at the end, and rejects junk', () => {
  const t = normalizeTiles({ v: 2, order: ['body', 'body', 'nope', 'money'], hidden: ['nope'] });
  assert.deepEqual(t.order, ['body', ...TILE_IDS.filter((id) => id !== 'body')]);
  assert.deepEqual(t.hidden, []);
  assert.deepEqual(normalizeTiles('junk'), DEFAULT_TILES);
});

test('moving, nudging, parking and bringing back', () => {
  let t = normalizeTiles(DEFAULT_TILES);
  t = moveTile(t, 'eu', 'pay');
  assert.deepEqual(t.order.slice(0, 2), ['eu', 'pay']);
  t = nudgeTile(t, 'eu', 1);
  assert.deepEqual(t.order.slice(0, 2), ['pay', 'eu']);
  t = hideTile(t, 'london');
  assert.ok(t.hidden.includes('london'));
  t = showTile(t, 'hebrew');
  assert.ok(!t.hidden.includes('hebrew'));
  // Straight after the tiles showing (pay, eu, forecast, spending, today), before the parked ones.
  const shown = t.order.filter((id) => !t.hidden.includes(id));
  assert.equal(shown.at(-1), 'hebrew');
  assert.equal(t.order.indexOf('hebrew'), t.order.indexOf('today') + 1);
});

test('loading prefers the saved tiles, and otherwise starts from the default', () => {
  const storage = new MemoryStorage();
  assert.deepEqual(loadTiles(storage), DEFAULT_TILES);
  saveTiles(storage, { v: 2, order: ['hebrew', ...TILE_IDS.filter((id) => id !== 'hebrew')], hidden: [] });
  assert.equal(JSON.parse(storage.getItem(TILES_KEY)).order[0], 'hebrew');
  assert.equal(loadTiles(storage).order[0], 'hebrew');
  storage.setItem(TILES_KEY, '{not json');
  assert.deepEqual(loadTiles(storage), DEFAULT_TILES);
});

test("Body's hero: cardio minutes this week against the target", () => {
  const doc = fixture({
    items: [{ id: 'cardio', type: 'quota', title: 'Cardio', unit: 'minutes', target: 150 }],
    logs: [{ id: 'l1', itemId: 'cardio', kind: 'amount', amount: 25, day: '2026-10-19' }, { id: 'l2', itemId: 'cardio', kind: 'amount', amount: 13, day: '2026-10-20' }],
  });
  doc.gym.config = { id: 'config', status: 'active', cardioQuota: 'cardio' };
  assert.deepEqual(bodyHero(doc, '2026-10-20'), { number: '38', caption: 'of 150 cardio minutes this week' });
  assert.equal(bodyHero(fixture(), '2026-10-20'), null);
});

test("Hebrew's hero: hours and minutes this week against the target in hours", () => {
  const doc = fixture({
    items: [{ id: 'hebrew-minutes', type: 'quota', title: 'Hebrew learning time', unit: 'minutes', target: 420 }],
    logs: [{ id: 'h1', itemId: 'hebrew-minutes', kind: 'amount', amount: 230, day: '2026-10-19' }, { id: 'h2', itemId: 'hebrew-minutes', kind: 'amount', amount: 62, day: '2026-10-20' }],
  });
  assert.deepEqual(hebrewHero(doc, '2026-10-20'), { number: '4:52', caption: 'of 7 h this week' });
  assert.equal(hebrewHero(fixture(), '2026-10-20'), null);
});

test('final review: what Daylight shows elsewhere decides This week, not the classic hidden list', async () => {
  const { daylightShows } = await import('../js/tiles.js');
  const { weekTargets } = await import('../js/ui/side.js');
  const doc = fixture({ items: [{ id: 'cardio', type: 'quota', title: 'Cardio', unit: 'minutes', target: 150 }] });
  doc.gym.config = { id: 'config', status: 'active', cardioQuota: 'cardio' };
  const shown = { v: 1, order: [...TILE_IDS], hidden: [] };
  // Body shows cardio as its big number even with no workouts yet, so This week leaves it out.
  assert.deepEqual(daylightShows(shown, doc, '2026-10-20'), { cardio: true, hebrew: false });
  assert.deepEqual(weekTargets(doc, '2026-10-20', [], daylightShows(shown, doc, '2026-10-20')).map((q) => q.id), []);
  // Body hidden: cardio comes back to This week.
  const hidden = hideTile(shown, 'body');
  assert.deepEqual(weekTargets(doc, '2026-10-20', [], daylightShows(hidden, doc, '2026-10-20')).map((q) => q.id), ['cardio']);
});

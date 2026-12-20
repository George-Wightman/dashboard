// Daylight's tiles: their order and which are hidden ("parked"), kept on this device in
// localStorage['dash_tiles'] as { v: 2, order: [ids], hidden: [ids] } (every known id is in `order`;
// the parked ones are listed in `hidden` too). Since 9 Dec 2026 (v2,
// docs/superpowers/specs/2026-12-09-money-first-home-design.md) Money leads as three tiles, and
// anything saved before that is replaced once by the new arrangement. Also the big number at the top
// of Body and Hebrew. Pure apart from loadTiles/saveTiles' storage.

import { weekTotal } from './schedule.js';
import { cardioQuotaId } from './gym.js';

export const TILES_KEY = 'dash_tiles';
// `pay`, `forecast` and `spending` are Money (js/money.js, js/hours.js, js/forecast.js), split up.
// `eu` is days in the EU (js/eu.js); `london` is where to live (js/london.js); `family` is the family
// tree (js/family.js), a picture that opens big; `today` is what's left
// of the day and the next shift. After those, the tiles parked by default: `review` (the week in
// review, Saturday to Monday), `map` (once the sync repo has a map file), and the routine ones.
export const TILE_IDS = ['pay', 'forecast', 'spending', 'eu', 'london', 'family', 'today',
  'review', 'needs', 'body', 'fuel', 'hebrew', 'goals', 'weeks', 'countdown', 'week', 'map'];
export const PARKED_BY_DEFAULT = Object.freeze(TILE_IDS.slice(TILE_IDS.indexOf('today') + 1));
export const DEFAULT_TILES = Object.freeze({ v: 2, order: Object.freeze([...TILE_IDS]), hidden: Object.freeze([...PARKED_BY_DEFAULT]) });

const list = (v) => (Array.isArray(v) ? v : []);
const unique = (ids) => [...new Set(ids)];
const fresh = () => ({ v: 2, order: [...DEFAULT_TILES.order], hidden: [...DEFAULT_TILES.hidden] });

// A v2 arrangement as saved, tidied: unknown ids dropped, repeats dropped, a tile new since it was
// saved added at the end. Anything else (a v1 arrangement from before Money led, junk) gives the
// default, once: it is saved as v2 from then on.
export function normalizeTiles(saved, known = TILE_IDS) {
  if (!saved || typeof saved !== 'object' || saved.v !== 2 || !Array.isArray(saved.order)) return fresh();
  const order = unique(saved.order.filter((id) => known.includes(id)));
  return {
    v: 2,
    order: [...order, ...known.filter((id) => !order.includes(id))],
    hidden: unique(list(saved.hidden).filter((id) => known.includes(id))),
  };
}

// `id` goes just before `beforeId`, or to the end when beforeId is null or unknown.
export function moveTile(tiles, id, beforeId) {
  const rest = tiles.order.filter((x) => x !== id);
  const at = beforeId == null ? -1 : rest.indexOf(beforeId);
  if (at === -1) rest.push(id);
  else rest.splice(at, 0, id);
  return { ...tiles, order: rest };
}

// One step up (-1) or down (1) among the tiles that show.
export function nudgeTile(tiles, id, dir) {
  const shown = tiles.order.filter((x) => !tiles.hidden.includes(x));
  const i = shown.indexOf(id);
  const j = i + dir;
  if (i === -1 || j < 0 || j >= shown.length) return tiles;
  return dir < 0 ? moveTile(tiles, id, shown[j]) : moveTile(tiles, id, shown[j + 1] ?? null);
}

export const hideTile = (tiles, id) => ({ ...tiles, hidden: unique([...tiles.hidden, id]) });
// Brought back from Parked: shown again, straight after the tiles already showing.
export function showTile(tiles, id) {
  const rest = tiles.order.filter((x) => x !== id);
  const lastShown = rest.filter((x) => !tiles.hidden.includes(x)).at(-1);
  rest.splice(lastShown == null ? 0 : rest.indexOf(lastShown) + 1, 0, id);
  return { ...tiles, order: rest, hidden: tiles.hidden.filter((x) => x !== id) };
}

export function loadTiles(storage) {
  try {
    return normalizeTiles(JSON.parse(storage.getItem(TILES_KEY)));
  } catch {
    return fresh();
  }
}

export function saveTiles(storage, tiles) {
  try { storage.setItem(TILES_KEY, JSON.stringify(tiles)); } catch { /* best effort, like the classic layout */ }
}

// ---- The hero numbers ----------------------------------------------------------------------------

const minutesQuota = (doc, id) => {
  const q = id ? doc?.items?.[id] : null;
  return q && q.type === 'quota' && q.status === 'active' && q.unit === 'minutes' ? q : null;
};

// The weekly Hebrew minutes target (the Hebrew Reader's sync fills it; time away from the app — a
// conversation, a podcast — is logged by hand, from the home-screen shortcut or the Hebrew tile).
export const hebrewMinutesId = (doc) => minutesQuota(doc, 'hebrew-minutes')?.id ?? null;

export function logHebrewByHand(store, minutes) {
  const id = hebrewMinutesId(store.doc());
  if (!id) throw new Error('No weekly Hebrew target yet: ask Claude to set one');
  return store.logAmount({ itemId: id, amount: minutes, note: 'logged by hand' });
}

export function bodyHero(doc, today) {
  const q = minutesQuota(doc, cardioQuotaId(doc));
  if (!q) return null;
  return { number: String(Math.round(weekTotal(doc, q.id, today))), caption: `of ${q.target} cardio minutes this week` };
}

// What Daylight's tiles already show, for This week to leave out: cardio when Body shows its big
// number, Hebrew's targets when the Hebrew tile shows (as the classic Hebrew widget does).
export function daylightShows(tiles, doc, today) {
  const shown = (id) => !tiles.hidden.includes(id);
  return {
    cardio: shown('body') && bodyHero(doc, today) != null,
    hebrew: shown('hebrew') && doc?.goals?.['hebrew-goal']?.status === 'active',
  };
}

// Hebrew today, for the top of the screen: minutes so far against the day's share. The share is the
// Hebrew habit's own length when it has one, else a seventh of the week's target.
export function hebrewToday(doc, today) {
  const q = minutesQuota(doc, 'hebrew-minutes');
  if (!q) return null;
  const minutes = Math.round(Object.values(doc.logs ?? {}).filter((l) => l.status === 'active' && l.kind === 'amount' && l.itemId === q.id && l.day === today)
    .reduce((sum, l) => sum + (l.amount ?? 0), 0));
  const habit = doc.items?.['hebrew-habit'];
  const goal = Math.round(habit?.status === 'active' && habit.minutes > 0 ? habit.minutes : q.target / 7);
  if (!(goal > 0)) return null;
  const clock = (m) => `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`;
  return { minutes, goal, done: minutes >= goal, text: `${clock(minutes)} of ${clock(goal)} today`, share: Math.min(1, minutes / goal) };
}

export function hebrewHero(doc, today) {
  const q = minutesQuota(doc, 'hebrew-minutes');
  if (!q) return null;
  const total = Math.round(weekTotal(doc, q.id, today));
  const hours = Number((q.target / 60).toFixed(1));
  return { number: `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`, caption: `of ${hours} h this week` };
}

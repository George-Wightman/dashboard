// Daylight's tiles, the whole home screen under the sky since 9 Dec 2026
// (docs/superpowers/specs/2026-12-09-money-first-home-design.md): Money as Pay, Forecast and
// Spending, then EU days, London and Today; the rest parked (Body, Hebrew, Goals, …), each a chip in
// the Parked row at the bottom that brings it back. Each tile is a coloured card with one job; those
// with a long view open it big with ⤢. In Arrange mode tiles can be dragged (or nudged with ↑ ↓ on
// touch and narrow windows) and parked. The arrangement is this device's own (js/tiles.js).

import { h } from './dom.js';
import { moveTile, nudgeTile, hideTile, showTile, bodyHero, hebrewHero, daylightShows } from '../tiles.js';
import { renderNeeds } from './needs.js';
import { renderGym, renderGymBig } from './gym.js';
import { renderMuscles, renderCardioTrend } from './training.js';
import { renderHebrew, renderHebrewBig } from './hebrew.js';
import { renderGoals, renderHistory, renderHistoryBig, renderWeek, keptFocus, restoreFocus } from './side.js';
import { renderCountdown } from './countdown.js';
import { renderFuel, renderFuelBig } from './fuel.js';
import { renderCoach, renderCoachBig } from './coach.js';
import { openHebrewLog } from './hebrewlog.js';
import { renderReview, renderReviewBig } from './review.js';
import { hebrewMinutesId } from '../tiles.js';
import { openBig } from './big.js';
import { renderMapTile, renderMapBig } from './map.js';
import { renderEuTile, renderEuBig } from './eu.js';
import { renderPayBig, renderForecastBig, renderSpendingBig } from './money.js';
import { renderPayTile, renderForecastTile, renderSpendingTile } from './home-money.js';
import { renderTodayTile } from './today-tile.js';
import { renderLondonTile, renderLondonBig } from './london.js';
import { renderFamilyTile, renderFamilyBig } from './family.js';

// Parts of a tile one under the other, or nothing when none has anything to show.
const stacked = (...parts) => {
  const shown = parts.filter(Boolean);
  return shown.length ? h('div', { class: 'tile-parts' }, shown) : null;
};


function mapSafely(draw) {
  try {
    return draw();
  } catch (e) {
    console.error(e);
    return h('p', { class: 'muted' }, `The map couldn't be drawn: ${e.message}`);
  }
}

// A widget's content with its big number above it.
const withHero = (hero, content) => {
  if (!content && !hero) return null;
  return h('div', { class: 'tile-stack' },
    hero ? h('p', { class: 'tile-hero' }, h('span', { class: 'tile-num' }, hero.number), h('span', { class: 'tile-cap' }, hero.caption)) : null,
    content);
};

export const TILES = [
  // Money, split in three (js/ui/home-money.js); each opens its slice of the old Money view.
  { id: 'pay', title: 'Pay', area: 'money', render: (ctx) => renderPayTile(ctx, { openPay: () => openBig(ctx, BY_ID.get('pay')) }), big: renderPayBig },
  { id: 'forecast', title: 'Forecast to London', area: 'money', render: renderForecastTile, big: renderForecastBig },
  { id: 'spending', title: 'Spending', area: 'money', render: renderSpendingTile, big: renderSpendingBig },
  { id: 'today', title: 'Today', area: 'today', render: renderTodayTile },
  { id: 'review', title: 'Week in review', area: 'review', render: renderReview, big: renderReviewBig },
  { id: 'needs', title: 'Needs you', area: 'needs', render: renderNeeds },
  {
    id: 'body', title: 'Body', area: 'body',
    render: (ctx) => withHero(bodyHero(ctx.store.doc(), ctx.store.today()), stacked(renderCoach(ctx), renderGym(ctx))),
    big: (ctx) => h('div', { class: 'tile-big' }, renderCoachBig(ctx), renderGymBig(ctx), renderMuscles(ctx), renderCardioTrend(ctx)),
  },
  { id: 'fuel', title: 'Fuel', area: 'fuel', render: renderFuel, big: renderFuelBig },
  {
    id: 'hebrew', title: 'Hebrew', area: 'hebrew',
    render: (ctx) => withHero(hebrewHero(ctx.store.doc(), ctx.store.today()), stacked(renderHebrew(ctx),
      hebrewMinutesId(ctx.store.doc()) ? h('button', { class: 'dl-btn', type: 'button', onclick: () => openHebrewLog(ctx) }, 'Log time away from the app') : null)),
    big: renderHebrewBig,
  },
  { id: 'goals', title: 'Goals', area: 'goals', render: renderGoals },
  { id: 'weeks', title: 'Your weeks', area: 'weeks', render: renderHistory, big: renderHistoryBig },
  { id: 'countdown', title: 'Countdown', area: 'countdown', render: renderCountdown },
  // Days in the EU (js/ui/eu.js): the calendar to mark them is its big view.
  { id: 'eu', title: 'EU days', area: 'eu', render: (ctx) => renderEuTile({ ...ctx, openEu: () => openBig(ctx, BY_ID.get('eu')) }), big: renderEuBig },
  // Where to live in London (js/ui/london.js).
  { id: 'london', title: 'London', area: 'london', render: renderLondonTile, big: (ctx) => mapSafely(() => renderLondonBig(ctx)) },
  // The family tree (js/ui/family.js): the tile is only a picture; everything is in the big view.
  {
    id: 'family', title: 'Ancestry tree', area: 'family',
    render: (ctx) => renderFamilyTile({ ...ctx, openFamily: () => openBig(ctx, BY_ID.get('family')) }),
    big: (ctx) => mapSafely(() => renderFamilyBig(ctx)),
  },
  // The map (js/ui/map.js): its picture opens it big too. A map that can't draw says so in its own
  // tile rather than taking the rest of the screen with it.
  {
    id: 'map', title: 'Map', area: 'map',
    render: (ctx) => mapSafely(() => renderMapTile({ ...ctx, openMap: () => openBig(ctx, BY_ID.get('map')) })),
    big: (ctx) => mapSafely(() => renderMapBig(ctx)),
  },
  {
    id: 'week', title: 'This week', area: 'week',
    // Only the targets no other tile shows (each number in one place).
    render: (ctx) => renderWeek({ ...ctx, weekShows: () => daylightShows(ctx.tiles(), ctx.store.doc(), ctx.store.today()) }),
  },
];
const BY_ID = new Map(TILES.map((t) => [t.id, t]));

// A tile asked for from outside (a home-screen widget's ?big=fuel): opened big when it has a big
// view, otherwise brought into view and lit for a moment.
export function openTile(ctx, id) {
  // Money was one tile until 9 Dec 2026: an old ?big=money link opens the forecast.
  const tile = BY_ID.get(id === 'money' ? 'forecast' : id);
  if (!tile) return;
  if (tile.big) { openBig(ctx, tile); return; }
  const el = document.querySelector(`[data-tile="${id}"]`);
  if (!el) return;
  el.scrollIntoView({ block: 'center' });
  el.classList.add('tile-flash');
  setTimeout(() => el.classList.remove('tile-flash'), 1600);
}

const useNudge = () => (typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches) || innerWidth < 760;

function tileEl(ctx, tile, content, arranging) {
  const head = h('div', { class: 'tile-head' },
    // The title opens the big view too, a bigger target than ⤢.
    h('h2', {}, tile.big && !arranging ? h('button', { type: 'button', onclick: () => openBig(ctx, tile) }, tile.title) : tile.title),
    tile.big && !arranging ? h('button', { class: 'tile-open', type: 'button', title: `Open ${tile.title} big`, 'aria-label': `Open ${tile.title} big`, onclick: () => openBig(ctx, tile) }, '⤢') : null);
  return h('section', { class: 'tile', 'data-tile': tile.id, 'data-area': tile.area, 'aria-label': tile.title }, head, content);
}

// The bar a tile gets in Arrange mode, and where a dragged tile can land.
function arrangeBar(ctx, tile) {
  const tiles = ctx.tiles();
  const bar = h('div', { class: 'tile-bar' });
  if (useNudge()) {
    bar.append(
      h('button', { class: 'dl-btn', type: 'button', 'aria-label': `Move ${tile.title} up`, onclick: () => ctx.setTiles(nudgeTile(tiles, tile.id, -1)) }, '↑'),
      h('button', { class: 'dl-btn', type: 'button', 'aria-label': `Move ${tile.title} down`, onclick: () => ctx.setTiles(nudgeTile(tiles, tile.id, 1)) }, '↓'));
  } else {
    const grip = h('span', { class: 'tile-grip', draggable: 'true', title: 'Drag to move' }, '⋮⋮');
    grip.addEventListener('dragstart', (e) => { e.dataTransfer.setData('text/x-tile', tile.id); e.dataTransfer.effectAllowed = 'move'; });
    bar.append(grip);
  }
  bar.append(h('button', { class: 'link', type: 'button', onclick: () => ctx.setTiles(hideTile(tiles, tile.id)) }, 'Park'));
  return bar;
}

function dropBefore(el, ctx, beforeId) {
  el.addEventListener('dragover', (e) => { if (e.dataTransfer.types.includes('text/x-tile')) { e.preventDefault(); el.classList.add('drop-before'); } });
  el.addEventListener('dragleave', () => el.classList.remove('drop-before'));
  el.addEventListener('drop', (e) => {
    e.preventDefault();
    el.classList.remove('drop-before');
    const id = e.dataTransfer.getData('text/x-tile');
    if (id) ctx.setTiles(moveTile(ctx.tiles(), id, beforeId));
  });
}

export function renderTiles(ctx) {
  const root = document.getElementById('tiles');
  const kept = keptFocus(root);
  const arranging = ctx.ui.arranging;
  const tiles = ctx.tiles();
  const els = [];
  for (const id of tiles.order) {
    if (tiles.hidden.includes(id)) continue;
    const tile = BY_ID.get(id);
    if (!tile) continue;
    const content = tile.render(ctx);
    if (!arranging) {
      if (content) els.push(tileEl(ctx, tile, content, false));
      continue;
    }
    const inner = content ?? h('p', { class: 'muted' }, 'Nothing to show yet');
    inner.inert = true;
    const el = tileEl(ctx, tile, inner, true);
    el.classList.add('arranging');
    el.prepend(arrangeBar(ctx, tile));
    dropBefore(el, ctx, id);
    els.push(el);
  }
  if (arranging) {
    const end = h('div', { class: 'tile-drop' }, 'Drop here to put it last');
    dropBefore(end, ctx, null);
    els.push(end);
  }
  // Parked: the tiles not on the screen now, kept with their data. One tap brings one back.
  const parked = tiles.hidden.map((id) => BY_ID.get(id)).filter(Boolean);
  if (parked.length) {
    els.push(h('div', { class: 'tile-parked', role: 'group', 'aria-label': 'Parked tiles' }, h('span', { class: 'muted' }, 'Parked'),
      parked.map((t) => h('button', { class: 'dl-chip-btn', type: 'button', title: `Bring ${t.title} back`, onclick: () => ctx.setTiles(showTile(ctx.tiles(), t.id)) }, t.title))));
  }
  root.replaceChildren(...els);
  restoreFocus(root, kept);
}

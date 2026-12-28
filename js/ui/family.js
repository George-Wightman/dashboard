// The family tree (js/family.js): a tile that is just a picture and a name, and a big view that is
// the whole tree on a canvas that moves like a map (drag, pinch, glide, wheel). The tree grows upward
// from George, a generation a row, named down the left edge. Tapping a person opens what we know
// about them beside the tree on a wide screen and in a pull-up sheet on a phone: their life, their
// timeline, the records, how sure each link is, and a box to flag something to Claude.
// Ported from the tree artifact the family-tree project built (Dec 2026), minus its line timeline.
//
// The canvas outlives the big view's repaints (js/ui/big.js redraws on every render): it is built
// once, kept in `S.root`, and handed back each time, so where it was moved to and what was open stay
// put. What is open and where the camera was are kept on this device (VIEW_KEY) between visits.

import { h, grow } from './dom.js';
import {
  CARD, RANK, tidyFamily, lineInfo, lineGrade, weakestJoint, jointGrade, spineOf, stepsTo, relation, chainText, genLabel, layoutTree, familyStats, GRADES,
} from '../family.js';
import { clockLabel } from '../calendar.js';
import { chapterOf } from '../family-story.js';
import { renderStory } from './family-story.js';
import { citedIn } from '../cites.js';
import { citation, citedText, references } from './cites.js';
import { imagesOf } from '../family-images.js';
import { cardPicture, gallery, viewer } from './family-images.js';

const { NW, NH, SW, VG, ROW } = CARD;
const MINS = 0.15; const MAXS = 2.2;
export const VIEW_KEY = 'dash_family_view';
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const ease = (t) => 1 - (1 - t) ** 3;
const reduce = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
const coarse = () => typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
const svgNS = 'http://www.w3.org/2000/svg';

const LINE_LABEL = { certain: 'Certain in your line', confirmed: 'Documented in your line', probable: 'Probably in your line', possible: 'Possibly in your line' };
const ID_LABEL = { confirmed: 'Identified', probable: 'Probably identified', possible: 'Possible identification', open: 'Not identified', living: 'Living — index entry only' };
const JOINT = { certain: 'Certain', confirmed: 'Documented', probable: 'Probable', possible: 'A lead only', open: 'Open' };
const DASH = { certain: '', confirmed: '', probable: '7 4', possible: '2 5', open: '2 5' };

// Everything the canvas keeps between repaints.
const S = {
  root: null, doc: null, info: null, ctx: null,
  opened: new Set(), kin: new Set(), sel: null, sheet: 'closed', panelMode: 'person',
  cam: { x: 0, y: 0, s: 1 }, started: false,
  els: new Map(), cur: {}, LAY: null, edgesDraw: {}, sibsDraw: {}, posA: null, camA: null, momentum: null, raf: 0, lastT: 0,
  genEls: [], q: '', hits: [], act: 0, menu: false, draft: '', sent: '', panelScroll: 0,
  view: null, // the picture open over the tree: { el, key }
  story: null, storyOn: false, storyScroll: 0, fromStory: false, // the line's story: its page, whether it's open, where it was read to
};
let dom = null; // the canvas's own elements, made once

// --- The tile ------------------------------------------------------------------------------------
const treeIcon = () => {
  const svg = document.createElementNS(svgNS, 'svg');
  svg.setAttribute('viewBox', '0 0 64 64');
  svg.setAttribute('class', 'ft-icon');
  svg.setAttribute('aria-hidden', 'true');
  svg.innerHTML = '<path d="M32 60V34M32 44l-9-7M32 40l9-6" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" fill="none"/>'
    + '<circle cx="32" cy="20" r="14" fill="currentColor" opacity=".22"/><circle cx="18" cy="30" r="10" fill="currentColor" opacity=".3"/>'
    + '<circle cx="46" cy="28" r="11" fill="currentColor" opacity=".26"/><circle cx="32" cy="12" r="7" fill="currentColor" opacity=".18"/>';
  return svg;
};

export function renderFamilyTile(ctx) {
  return h('button', { class: 'ft-tile', type: 'button', onclick: () => ctx.openFamily?.(), 'aria-label': 'Open the ancestry tree' },
    treeIcon(), h('span', { class: 'ft-banner' }, 'Ancestry tree'));
}

// --- The big view ----------------------------------------------------------------------------------
export function renderFamilyBig(ctx) {
  const doc = ctx.family?.() ?? null;
  if (!doc) return h('p', { class: 'muted' }, 'The tree isn\'t on this device yet. It comes down with the next sync.');
  S.ctx = ctx;
  if (!dom) build();
  if (S.raw !== doc) { S.raw = doc; useTree(tidyFamily(doc).doc); }
  if (dom.pbody.isConnected) S.panelScroll = dom.pbody.scrollTop;
  // Opening the view (rather than a repaint while it's open) always frames the tree afresh: a camera
  // kept from last time points at empty space once the tree has grown, or the phone has turned.
  const fresh = !document.getElementById('widget-sheet')?.open;
  if (fresh) { S.refit = true; S.fromStory = false; closeStory(); closePicture(); }
  // The sheet takes a few frames to reach its size as it opens; framing the tree before then put it
  // far off-centre, so wait until the canvas has measured the same on two frames running.
  let last = -1;
  const whenSized = (tries) => requestAnimationFrame(() => {
    if (!S.root.isConnected) return;
    if (S.storyOn && S.story.el.scrollTop !== S.storyScroll) S.story.el.scrollTop = S.storyScroll; // a repaint loses it
    const size = dom.stage.clientWidth * 10000 + dom.stage.clientHeight;
    const settled = dom.stage.clientHeight >= 80 && size === last;
    last = size;
    if (!settled && (!S.started || S.refit) && tries < 40) { whenSized(tries + 1); return; }
    if (!S.started) start();
    if (S.refit) { S.refit = false; S.camA = null; S.momentum = null; Object.assign(S.cam, fitCam(false)); applyCam(); }
    dom.pbody.scrollTop = S.panelScroll;
  });
  whenSized(0);
  return S.root;
}

// A new copy of the tree (first open, or a sync brought one): what was open stays open.
function useTree(doc) {
  const first = !S.doc;
  S.doc = doc;
  S.info = lineInfo(doc);
  for (const [, el] of S.els) el.remove();
  S.els.clear(); S.cur = {}; S.LAY = null; S.posA = null;
  if (first) restoreView();
  S.opened = new Set([...S.opened].filter((id) => doc.people[id]));
  S.kin = new Set([...S.kin].filter((id) => doc.people[id]));
  if (!doc.people[S.sel]) S.sel = doc.root;
  const open = doc.research?.open?.length ?? 0;
  dom.researchBtn.replaceChildren('Research', open ? h('span', { class: 'ft-count' }, ` · ${open} open`) : '');
  useStory(doc.story);
  if (S.started) { render({ instant: true }); if (S.panelMode === 'research') showResearch(true); else if (S.panelMode === 'stats') showStats(true); else showPerson(S.sel, true); }
}

function defaultOpen(doc) {
  // Open to the great-grandparents: enough to see the shape without the whole tree at once.
  const open = new Set([doc.root]);
  let level = [doc.root];
  for (let g = 0; g < 3; g++) {
    level = level.flatMap((id) => doc.people[id]?.parents ?? []).filter((id) => doc.people[id]);
    level.forEach((id) => open.add(id));
  }
  return open;
}

function restoreView() {
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem(VIEW_KEY)); } catch { /* none */ }
  if (saved?.o) {
    S.opened = new Set(saved.o); S.kin = new Set(saved.k ?? []); S.sel = saved.sel;
  } else {
    S.opened = defaultOpen(S.doc); S.kin = new Set(); S.sel = S.doc.root;
  }
}
function save() {
  try { localStorage.setItem(VIEW_KEY, JSON.stringify({ o: [...S.opened], k: [...S.kin], sel: S.sel })); } catch { /* full: not kept */ }
}
let saveT = 0;
const saveSoon = () => { clearTimeout(saveT); saveT = setTimeout(save, 300); };

function start() {
  S.started = true;
  render({ instant: true });
  if (!S.LAY.T[`n:${S.sel}`]) S.sel = S.doc.root;
  refreshSel(); showPerson(S.sel);
  Object.assign(S.cam, fitCam(false));
  applyCam(); placeEls(); drawWires();
  if (typeof ResizeObserver === 'function') new ResizeObserver(() => { syncWide(); placeGens(); }).observe(S.root);
  syncWide();
}

// --- Building the canvas, once ----------------------------------------------------------------------
function build() {
  const q = h('input', { type: 'search', class: 'ft-q', placeholder: 'Find a person', autocomplete: 'off', spellcheck: 'false', 'aria-label': 'Find a person' });
  const results = h('ul', { class: 'ft-results', role: 'listbox' });
  const menu = h('div', { class: 'ft-menu', role: 'menu' });
  const menuBtn = h('button', { class: 'ft-btn', type: 'button', 'aria-expanded': 'false', 'aria-haspopup': 'true' }, 'More ▾');
  const researchBtn = h('button', { class: 'ft-btn ft-research-btn', type: 'button', onclick: () => { closeMenu(); showResearch(); } }, 'Research');
  const statsBtn = h('button', { class: 'ft-btn', type: 'button', onclick: () => { closeMenu(); showStats(); } }, 'Stats');
  const storyBtn = h('button', { class: 'ft-btn', type: 'button', hidden: true, onclick: () => { closeMenu(); openStory(); } }, 'Story');
  const wires = document.createElementNS(svgNS, 'svg');
  wires.setAttribute('class', 'ft-wires');
  wires.setAttribute('aria-hidden', 'true');
  const world = h('div', { class: 'ft-world' }, wires);
  const gens = h('div', { class: 'ft-gens', 'aria-hidden': 'true' });
  const ctrl = (label, icon, fn) => h('button', { type: 'button', 'aria-label': label, title: label, onclick: fn }, icon);
  const ctrls = h('div', { class: 'ft-ctrls' },
    ctrl('Zoom in', '+', () => zoomAt(1.3, null, null, true)),
    ctrl('Zoom out', '−', () => zoomAt(1 / 1.3, null, null, true)),
    ctrl('Fit the whole tree', '⤢', () => flyTo(fitCam(true))),
    ctrl('Back to you', '◎', goHome));
  const legend = h('div', { class: 'ft-legend' },
    ...[['confirmed', 'Documented link'], ['probable', 'Probable, reasoned'], ['possible', 'A lead only'], ['offline', 'Side branch']]
      .map(([c, t]) => h('span', {}, h('i', { class: `ft-sw ${c}` }), t)));
  const stage = h('div', { class: 'ft-stage', 'aria-label': 'Family tree canvas' }, world, gens, legend, ctrls);
  const pbody = h('div', { class: 'ft-pbody' });
  const grab = h('div', { class: 'ft-grab', 'aria-hidden': 'true' }, h('span'));
  const closeSheet = h('button', { class: 'ft-close', type: 'button', 'aria-label': 'Close' }, '×');
  const panel = h('aside', { class: 'ft-panel', 'aria-label': 'Person details' }, grab, closeSheet, pbody);
  const bar = h('div', { class: 'ft-bar' },
    h('div', { class: 'ft-search', role: 'search' }, q, results),
    h('div', { class: 'ft-more' }, storyBtn, researchBtn, statsBtn, menuBtn, menu));
  const main = h('div', { class: 'ft-main' }, stage, panel);
  S.root = h('div', { class: 'ft', 'data-sheet': 'closed' }, bar, main);
  dom = { q, results, menu, menuBtn, researchBtn, storyBtn, bar, main, wires, world, gens, stage, pbody, panel, grab };

  // The menu: the essays, the view, and how to move around.
  const item = (label, fn) => h('button', { type: 'button', role: 'menuitem', onclick: () => { closeMenu(); fn(); } }, label);
  menuBtn.addEventListener('click', () => { S.menu ? closeMenu() : openMenu(item); });
  closeSheet.addEventListener('click', () => setSheet('closed'));
  pbody.addEventListener('click', onPanelClick);
  pbody.addEventListener('scroll', () => { if (!wide() && S.sheet === 'half' && pbody.scrollTop > 24) setSheet('full'); });
  wireSheet(grab, panel);
  wireGestures(stage);
  wireSearch(q, results);
  S.root.addEventListener('keydown', onKey);
  S.root.addEventListener('pointerdown', (e) => {
    if (!e.target.closest('.ft-search')) hideResults();
    if (!e.target.closest('.ft-more')) closeMenu();
  });
  // iOS Safari's own pinch would zoom the whole page.
  ['gesturestart', 'gesturechange'].forEach((t) => S.root.addEventListener(t, (e) => e.preventDefault(), { passive: false }));
}

// --- The line's story (js/ui/family-story.js): a page over the tree ------------------------------------
function useStory(story) {
  const on = S.storyOn;
  closePicture();
  closeStory();
  S.story?.stop(); S.story = null;
  dom.storyBtn.hidden = !story;
  if (!story) { S.fromStory = false; return; }
  S.story = renderStory(story, {
    sources: S.doc.sources,
    back: () => { closeStory(); dom.storyBtn.focus(); },
    person: (id) => { closeStory(); S.fromStory = true; reveal(id); dom.pbody.querySelector('.ft-back')?.focus({ preventScroll: true }); },
  });
  S.story.el.addEventListener('scroll', () => { if (S.storyOn && S.story.el.isConnected && S.story.el.clientHeight) S.storyScroll = S.story.el.scrollTop; }, { passive: true });
  if (on) openStory();
}
// Opens it where it was left, or at a chapter.
function openStory(chapter = null) {
  if (!S.story) return;
  S.storyOn = true;
  S.root.append(S.story.el);
  dom.bar.inert = true; dom.main.inert = true;
  S.story.size();
  S.story.el.scrollTop = S.storyScroll;
  if (chapter != null) S.story.go(chapter, true); else S.story.el.querySelector('.fs-back').focus({ preventScroll: true });
}
function closeStory() {
  if (!S.storyOn) return;
  S.storyOn = false;
  S.story.el.remove();
  dom.bar.inert = false; dom.main.inert = false;
}

// --- The pictures (js/ui/family-images.js) -------------------------------------------------------------
const loadPicture = (file) => { if (!S.ctx?.familyImage) throw new Error('No pictures here'); return S.ctx.familyImage(file); };
function openPicture(id, at) {
  closePicture();
  const from = document.activeElement;
  S.view = viewer({ images: imagesOf(S.doc, id), at, load: loadPicture, nameOf: (k) => P(k).name,
    close: () => { closePicture(); if (from?.isConnected) from.focus({ preventScroll: true }); },
    person: (k) => { closePicture(); reveal(k); } });
  S.root.append(S.view.el);
  dom.bar.inert = true; dom.main.inert = true;
  S.view.el.querySelector('.ft-view-x').focus({ preventScroll: true });
}
function closePicture() {
  if (!S.view) return;
  S.view.el.remove(); S.view = null;
  dom.bar.inert = false; dom.main.inert = false;
}

function openMenu(item) {
  const essays = (S.doc.essays ?? []).map((e) => item(e.title, () => showEssay(e)));
  const allKin = Object.keys(S.doc.people).filter((k) => S.doc.people[k].siblings?.length);
  dom.menu.replaceChildren(
    ...essays,
    essays.length ? h('hr') : null,
    item('Open every branch', () => { S.opened = new Set(Object.keys(S.doc.people).filter((k) => S.doc.people[k].parents?.length)); render(); setTimeout(() => flyTo(fitCam(true), 600), 60); save(); }),
    item('Close back to great-grandparents', () => {
      S.opened = defaultOpen(S.doc); S.kin = new Set(); render();
      if (!S.LAY.T[`n:${S.sel}`]) { S.sel = S.doc.root; refreshSel(); showPerson(S.sel); }
      setTimeout(() => flyTo(fitCam(true), 600), 60); save();
    }),
    item(S.kin.size >= allKin.length ? 'Hide everyone\'s brothers and sisters' : 'Show everyone\'s brothers and sisters', () => {
      S.kin = S.kin.size >= allKin.length ? new Set() : new Set(allKin); render();
      if (!S.LAY.T[`n:${S.sel}`]) { S.sel = S.doc.root; refreshSel(); showPerson(S.sel); }
      setTimeout(() => flyTo(fitCam(true), 600), 60); save();
    }),
    h('hr'),
    item('How to move around', showHelp));
  S.menu = true;
  dom.menu.classList.add('on');
  dom.menuBtn.setAttribute('aria-expanded', 'true');
}
function closeMenu() {
  if (!dom) return;
  S.menu = false;
  dom.menu.classList.remove('on');
  dom.menuBtn.setAttribute('aria-expanded', 'false');
}

// The panel sits beside the tree when there's room, as a sheet over it when there isn't.
// A wide but short screen (a phone turned sideways) gives the tree the whole width, and the panel
// slides in over its right-hand side as a drawer instead of taking a column.
const wide = () => (S.root?.clientWidth ?? 0) >= 760;
const drawer = () => wide() && (S.root?.clientHeight ?? 0) < 560;
const overlay = () => !wide() || drawer();
const openState = () => (drawer() ? 'full' : 'half');
function syncWide() {
  S.root.classList.toggle('wide', wide());
  S.root.classList.toggle('drawer', drawer());
  if (!overlay()) setSheet('closed', true);
  // Turning the phone refits the tree to the new shape.
  const shape = drawer() ? 'drawer' : wide() ? 'wide' : 'tall';
  if (S.shape && S.shape !== shape && S.LAY) flyTo(fitCam(false), 300);
  S.shape = shape;
}

// --- Laying out and drawing ------------------------------------------------------------------------
const P = (id) => S.doc.people[id];

function originNode(key) {
  const kind = key[0]; const id = key.slice(2);
  if (kind !== 'n') return id;
  if (S.info.direct.has(id)) return S.info.child[id] ?? id;
  return S.info.sibOf[id] ?? id;
}
function landing(key, T) {
  let id = key.slice(2); let k = key;
  for (let guard = 0; guard < 30; guard++) {
    if (k[0] !== 'n') { k = `n:${id}`; continue; }
    if (T[k] && k !== key) return T[k];
    const o = originNode(k);
    if (o === id) return T[k] ?? { x: 0, y: 0 };
    id = o; k = `n:${o}`;
  }
  return { x: 0, y: 0 };
}

function makeEl(key, t) {
  const el = h('button', { type: 'button' });
  if (t.kind === 'n') {
    const p = P(t.id);
    el.dataset.id = t.id;
    el.append(h('span', { class: 'nm' }, p.name), h('span', { class: 'dt' }, p.dates ?? ''));
    const pics = imagesOf(S.doc, t.id);
    if (pics.length) el.append(cardPicture(pics[0], loadPicture));
    el.setAttribute('aria-label', `${p.name}, ${p.dates ?? ''}. ${relation(S.info, t.id)}${pics.length ? `. ${pics.length} picture${pics.length > 1 ? 's' : ''}` : ''}`);
    // A keyboard press; pointer taps go through the gesture code.
    el.addEventListener('click', (e) => { if (e.detail === 0) select(t.id, { focus: true }); });
  } else {
    el._act = t.kind === 'p' ? () => toggleParents(t.id) : () => toggleKin(t.id);
    el.addEventListener('click', (e) => { if (e.detail === 0) el._act(); });
  }
  dom.world.append(el);
  return el;
}

function styleEl(t, el) {
  const id = t.id; const p = P(id);
  if (t.kind === 'n') {
    const lg = lineGrade(S.doc, S.info, id);
    el.className = `ft-node ${lg ?? 'offline'}${t.sib ? ' sib' : ''}${id === S.doc.root ? ' you' : ''}${p.war?.length || p.role?.length ? ' mark' : ''}${imagesOf(S.doc, id).length ? ' pic' : ''}`;
  } else if (t.kind === 'p') {
    const o = S.opened.has(id);
    el.className = `ft-pip${o ? ' open' : ''}`;
    el.textContent = o ? '−' : '+';
    el.setAttribute('aria-label', `${o ? 'Hide' : 'Show'} ${p.name}’s parents`);
    el.title = `${o ? 'Hide' : 'Show'} parents`;
  } else {
    const o = S.kin.has(id);
    el.className = `ft-pip kin${o ? ' open' : ''}`;
    el.textContent = o ? '−' : String(p.siblings.length);
    el.setAttribute('aria-label', `${o ? 'Hide' : 'Show'} ${p.name}’s brothers and sisters`);
    el.title = `${o ? 'Hide' : 'Show'} brothers and sisters`;
  }
}

function render(opts = {}) {
  const prev = S.LAY;
  S.LAY = layoutTree(S.doc, S.opened, S.kin);
  const { T } = S.LAY;
  const dur = (opts.instant || reduce() || !prev) ? 0 : 420;
  const from = {}; const to = {};
  for (const [key, t] of Object.entries(T)) {
    let el = S.els.get(key);
    if (!el) { el = makeEl(key, t); S.els.set(key, el); }
    styleEl(t, el);
    if (!S.cur[key]) {
      const ok = `n:${originNode(key)}`; const base = S.cur[ok] ?? T[ok] ?? t;
      const own = S.cur[`n:${t.id}`] ?? T[`n:${t.id}`];
      S.cur[key] = key[0] === 'n' ? { x: base.x, y: base.y, o: 0 }
        : { x: own.x + (t.x - T[`n:${t.id}`].x), y: own.y + (t.y - T[`n:${t.id}`].y), o: 0 };
      if (dur === 0) S.cur[key] = { x: t.x, y: t.y, o: 1 };
    }
    from[key] = { ...S.cur[key] }; to[key] = { x: t.x, y: t.y, o: 1 };
  }
  const gone = [];
  for (const [key] of S.els) {
    if (T[key]) continue;
    const land = landing(key, T); const c = S.cur[key] ?? land;
    let tx = land.x; let ty = land.y;
    if (key[0] !== 'n') {
      const own = T[`n:${key.slice(2)}`];
      if (own) { const t0 = prev?.T[key]; const o0 = prev?.T[`n:${key.slice(2)}`]; tx = own.x + (t0 && o0 ? t0.x - o0.x : 0); ty = own.y + (t0 && o0 ? t0.y - o0.y : 0); }
    }
    from[key] = { ...c }; to[key] = { x: tx, y: ty, o: 0 }; gone.push(key);
  }
  // The card that was pressed stays exactly where it was on screen.
  if (opts.anchor && prev) {
    const k = `n:${opts.anchor}`; const a = S.cur[k]; const b = T[k];
    if (a && b) {
      const dx = (b.x - a.x) * S.cam.s; const dy = (b.y - a.y) * S.cam.s;
      if (dx || dy) S.camA = { from: { ...S.cam }, to: { x: S.cam.x - dx, y: S.cam.y - dy, s: S.cam.s }, t0: performance.now(), dur };
    }
  }
  // While things move, old and new joints are drawn together, so wires shrink and grow rather than blink.
  S.edgesDraw = {}; S.sibsDraw = {};
  const merge = (src, dst) => { for (const c in src) dst[c] = [...new Set([...(dst[c] ?? []), ...src[c]])]; };
  if (prev && dur) { merge(prev.E, S.edgesDraw); merge(prev.S, S.sibsDraw); }
  merge(S.LAY.E, S.edgesDraw); merge(S.LAY.S, S.sibsDraw);
  S.posA = { from, to, gone, t0: performance.now(), dur };
  refreshSel(); renderGens(); kick();
}

function placeEls() {
  for (const [key, el] of S.els) {
    const c = S.cur[key];
    if (!c) continue;
    el.style.transform = `translate(${c.x}px,${c.y}px)`;
    el.style.opacity = c.o < 1 ? c.o : '';
    el.style.pointerEvents = c.o < 0.5 ? 'none' : '';
  }
}

function pathSet() {
  const edges = new Set(); let x = spineOf(S.info, S.sel); const nodes = new Set([x]);
  while (x !== S.doc.root && S.info.child[x]) { edges.add(`${S.info.child[x]}>${x}`); x = S.info.child[x]; nodes.add(x); }
  return { edges, nodes };
}

function drawWires() {
  const up = { certain: '', confirmed: '', probable: '', possible: '', open: '' }; let across = ''; let hl = '';
  const ps = pathSet().edges;
  for (const c in S.edgesDraw) {
    const a = S.cur[`n:${c}`];
    if (!a) continue;
    const ax = a.x + NW / 2; const { y } = a; const g = jointGrade(S.doc, c);
    for (const k of S.edgesDraw[c]) {
      const p = S.cur[`n:${k}`];
      if (!p) continue;
      const px = p.x + NW / 2; const pb = p.y + NH;
      if (pb >= y) continue;
      const my = (y + pb) / 2; const seg = `M${ax} ${y}V${my}H${px}V${pb}`;
      up[g in up ? g : 'possible'] += seg;
      if (ps.has(`${c}>${k}`)) hl += seg;
    }
  }
  for (const a in S.sibsDraw) {
    const c = S.cur[`n:${a}`];
    if (!c) continue;
    let far = null;
    for (const s of S.sibsDraw[a]) { const q = S.cur[`n:${s}`]; if (q && (!far || q.x > far.x)) far = q; }
    if (far && far.x > c.x + NW) across += `M${c.x + NW} ${c.y + NH / 2}H${far.x}`;
  }
  const path = (d, attrs) => { const p = document.createElementNS(svgNS, 'path'); p.setAttribute('d', d); p.setAttribute('fill', 'none'); for (const [k, v] of Object.entries(attrs)) if (v) p.setAttribute(k, v); return p; };
  dom.wires.replaceChildren(
    ...Object.keys(up).filter((g) => up[g]).map((g) => path(up[g], { class: `w-${g}`, 'stroke-dasharray': DASH[g] })),
    ...(across ? [path(across, { class: 'w-across', 'stroke-dasharray': '3 4' })] : []),
    ...(hl ? [path(hl, { class: 'w-path' })] : []));
}

function applyCam() {
  const { cam } = S;
  dom.world.style.transform = `translate(${cam.x}px,${cam.y}px) scale(${cam.s})`;
  let g = 24 * cam.s;
  while (g < 14) g *= 2;
  dom.stage.style.backgroundSize = `${g}px ${g}px`;
  dom.stage.style.backgroundPosition = `${cam.x}px ${cam.y}px`;
  placeGens();
}
function renderGens() {
  const n = S.LAY.maxD + 1;
  while (S.genEls.length < n) { const d = h('div', {}, genLabel(S.genEls.length)); dom.gens.append(d); S.genEls.push(d); }
  S.genEls.forEach((d, i) => { d.style.display = i < n ? '' : 'none'; });
  placeGens();
}
function placeGens() {
  const show = S.cam.s >= 0.3;
  S.genEls.forEach((d, i) => { d.style.top = `${S.cam.y + (-i * ROW) * S.cam.s - Math.max(12, VG * 0.28 * S.cam.s)}px`; d.style.opacity = show ? '1' : '0'; });
}
function refreshSel() {
  const pn = pathSet().nodes;
  for (const [key, el] of S.els) {
    if (key[0] !== 'n') continue;
    const id = key.slice(2);
    el.classList.toggle('sel', id === S.sel);
    el.classList.toggle('onpath', pn.has(id) && id !== S.sel);
    el.setAttribute('aria-current', id === S.sel ? 'true' : 'false');
  }
  drawWires();
}

// --- One animation loop for cards, camera and glide --------------------------------------------------
function kick() { if (!S.raf) S.raf = requestAnimationFrame(tick); }
function tick(now) {
  S.raf = 0; let more = false; const dt = S.lastT ? Math.min(40, now - S.lastT) : 16; S.lastT = now;
  if (S.posA) {
    const a = S.posA; const t = a.dur ? clamp((now - a.t0) / a.dur, 0, 1) : 1; const e = ease(t);
    for (const key in a.to) { const f = a.from[key]; const g = a.to[key]; S.cur[key] = { x: f.x + (g.x - f.x) * e, y: f.y + (g.y - f.y) * e, o: f.o + (g.o - f.o) * e }; }
    placeEls(); drawWires();
    if (t < 1) more = true;
    else {
      a.gone.forEach((k) => { S.els.get(k)?.remove(); S.els.delete(k); delete S.cur[k]; });
      S.edgesDraw = { ...S.LAY.E }; S.sibsDraw = { ...S.LAY.S };
      S.posA = null; drawWires();
    }
  }
  if (S.camA) {
    const a = S.camA; const t = a.dur ? clamp((now - a.t0) / a.dur, 0, 1) : 1; const e = ease(t);
    // Zoom eases in log space, so it feels even.
    S.cam.s = Math.exp(Math.log(a.from.s) + (Math.log(a.to.s) - Math.log(a.from.s)) * e);
    S.cam.x = a.from.x + (a.to.x - a.from.x) * e; S.cam.y = a.from.y + (a.to.y - a.from.y) * e;
    if (t < 1) more = true; else { S.camA = null; save(); }
  }
  if (S.momentum) {
    const m = S.momentum;
    S.cam.x += m.vx * dt; S.cam.y += m.vy * dt;
    const k = 0.93 ** (dt / 16); m.vx *= k; m.vy *= k;
    if (Math.hypot(m.vx, m.vy) < 0.02) { S.momentum = null; save(); } else more = true;
  }
  applyCam();
  if (more) S.raf = requestAnimationFrame(tick); else S.lastT = 0;
}
function flyTo(to, dur = 480) { S.momentum = null; S.camA = { from: { ...S.cam }, to, t0: performance.now(), dur: reduce() ? 0 : dur }; kick(); }

// --- Camera helpers -------------------------------------------------------------------------------
function view() {
  // Its own size, not getBoundingClientRect's: the sheet scales in as it opens, and that would read small.
  const full = dom.stage.clientHeight;
  const w = dom.stage.clientWidth - (drawer() && S.sheet !== 'closed' ? dom.panel.offsetWidth : 0);
  return { w, h: !wide() && S.sheet === 'half' ? Math.max(160, full * 0.55) : full };
}
function boxOf(id) { const t = S.LAY.T[`n:${id}`]; return t ? { x: t.x, y: t.y, w: t.sib ? SW : NW, h: NH } : null; }
function ensureVisible(id, center) {
  const b = boxOf(id);
  if (!b) return;
  const v = view(); const m = 40;
  let s = S.cam.s;
  if (center && overlay()) s = Math.max(s, drawer() ? 0.6 : 0.72);
  const sx = S.cam.x + b.x * s; const sy = S.cam.y + b.y * s;
  const inside = sx > m && sy > m && sx + b.w * s < v.w - m && sy + b.h * s < v.h - m;
  if (inside && s === S.cam.s && (!center || !overlay())) return;
  flyTo({ x: v.w / 2 - (b.x + b.w / 2) * s, y: v.h / 2 - (b.y + b.h / 2) * s, s });
}
function bounds() {
  let x0 = 1e9; let y0 = 1e9; let x1 = -1e9; let y1 = -1e9;
  for (const t of Object.values(S.LAY.T)) {
    if (t.kind !== 'n') continue;
    const w = t.sib ? SW : NW;
    x0 = Math.min(x0, t.x); y0 = Math.min(y0, t.y); x1 = Math.max(x1, t.x + w); y1 = Math.max(y1, t.y + NH);
  }
  return { x0, y0, w: x1 - x0, h: y1 - y0 };
}
function fitCam(whole) {
  const v = view(); const b = bounds(); const pad = wide() && !drawer() ? 56 : 24;
  let s = Math.min((v.w - pad * 2) / b.w, (v.h - pad * 2 - 20) / b.h, 1);
  s = clamp(s, whole ? MINS : (drawer() ? 0.42 : wide() ? 0.72 : 0.5), 1);
  const g = S.LAY.T[`n:${S.doc.root}`];
  const x = (b.w * s <= v.w - pad * 2) ? (v.w - b.w * s) / 2 - b.x0 * s : v.w / 2 - (g.x + NW / 2) * s;
  const y = (b.h * s <= v.h - pad * 2) ? (v.h - b.h * s) / 2 - b.y0 * s : v.h - pad - 36 - (g.y + NH) * s;
  return { x, y, s };
}
function zoomAt(f, ox, oy, animate) {
  const v = view();
  if (ox == null) { ox = v.w / 2; oy = v.h / 2; }
  const base = S.camA ? S.camA.to : S.cam;
  const ns = clamp(base.s * f, MINS, MAXS);
  const to = { x: ox - (ox - base.x) * (ns / base.s), y: oy - (oy - base.y) * (ns / base.s), s: ns };
  if (animate) flyTo(to, 260);
  else { S.camA = null; S.momentum = null; Object.assign(S.cam, to); applyCam(); saveSoon(); }
}
function goHome() {
  const v = view(); const s = Math.max(S.cam.s, wide() ? 0.85 : 0.72); const g = S.LAY.T[`n:${S.doc.root}`];
  flyTo({ x: v.w / 2 - (g.x + NW / 2) * s, y: v.h - 60 - (g.y + NH) * s, s });
}

// --- Actions --------------------------------------------------------------------------------------
function toggleParents(id) {
  if (S.opened.has(id)) S.opened.delete(id); else S.opened.add(id);
  render({ anchor: id });
  if (S.sel === id) showPerson(id, true);
  save();
}
function toggleKin(id) {
  if (S.kin.has(id)) S.kin.delete(id); else S.kin.add(id);
  render({ anchor: id });
  if (S.sel === id) showPerson(id, true);
  save();
}
function select(id, o = {}) {
  S.sel = id; S.draft = ''; S.sent = '';
  refreshSel(); showPerson(id);
  if (overlay() && S.sheet === 'closed') setSheet(openState());
  requestAnimationFrame(() => ensureVisible(id, overlay() || o.center));
  if (o.focus) S.els.get(`n:${id}`)?.focus({ preventScroll: true });
  save();
}
// Opens the branches on the way to someone, then goes there.
function reveal(id) {
  let changed = false; const sp = spineOf(S.info, id);
  if (!S.info.direct.has(id) && S.info.sibOf[id] && !S.kin.has(sp)) { S.kin.add(sp); changed = true; }
  for (let c = sp; c !== S.doc.root && S.info.child[c]; c = S.info.child[c]) {
    const ch = S.info.child[c];
    if (!S.opened.has(ch)) { S.opened.add(ch); changed = true; }
  }
  if (changed) render();
  select(id, { center: true });
}

// --- The panel: one person, an essay, or how to move around ------------------------------------------
const sec = (title, ...content) => [h('h3', {}, title), ...content];
const said = (s) => citedText(s, S.doc.sources); // text with its citations as links
const famList = (ids) => h('ul', { class: 'ft-fam' }, ids.filter((k) => P(k)).map((k) =>
  h('li', {}, h('button', { type: 'button', 'data-go': k }, h('b', {}, P(k).name), h('small', {}, P(k).dates && P(k).dates !== '—' ? P(k).dates : '')))));

function personNodes(id) {
  const n = P(id); const { info, doc } = S;
  const lg = lineGrade(doc, info, id); const ct = chainText(info, id);
  const out = [S.fromStory ? h('button', { class: 'ft-back', type: 'button', 'data-act': 'story' }, '← Back to the story') : null, h('p', { class: 'ft-kick' }, relation(info, id)), h('h2', {}, n.name), h('p', { class: 'ft-sub' }, n.dates ?? '')];
  if (ct && info.direct.has(id) && stepsTo(info, id).length > 2) out.push(h('p', { class: 'ft-chain' }, ct));
  out.push(h('div', { class: 'ft-chips' },
    lg ? h('span', { class: `ft-chip ${lg}` }, LINE_LABEL[lg]) : h('span', { class: 'ft-chip soft' }, 'Side branch, not your direct line'),
    h('span', { class: 'ft-chip soft' }, ID_LABEL[n.status] ?? n.status)));
  const acts = [];
  if (n.parents?.length && info.direct.has(id)) acts.push(h('button', { class: 'ft-btn', type: 'button', 'data-act': 'par' }, S.opened.has(id) ? 'Hide parents' : 'Show parents'));
  if (n.siblings?.length) acts.push(h('button', { class: 'ft-btn', type: 'button', 'data-act': 'kin' }, S.kin.has(id) ? 'Hide brothers and sisters' : `Show brothers and sisters (${n.siblings.length})`));
  if (!S.fromStory && chapterOf(doc.story, id) >= 0) acts.push(h('button', { class: 'ft-btn', type: 'button', 'data-act': 'chapter' }, 'Read their chapter'));
  if (acts.length) out.push(h('div', { class: 'ft-acts' }, acts));
  const pics = imagesOf(doc, id);
  if (pics.length) out.push(...sec('Pictures', gallery(pics, loadPicture, (i) => openPicture(id, i))));
  if (n.life) out.push(...sec('Their life', h('p', { class: 'ft-life' }, said(n.life))));
  if (n.events?.length) {
    out.push(...sec('Their timeline', h('ol', { class: 'ft-tl' }, n.events.map((e) =>
      h('li', { class: e.conf }, h('span', { class: 'ty' }, e.year),
        h('span', { class: 'tt' }, e.text, h('small', {}, citation(e.refs, doc.sources) ?? e.source ?? '', e.conf !== 'confirmed' ? ` · ${e.conf}` : '')))))));
  }
  if (n.note) out.push(...sec('What the records say', h('p', {}, said(n.note))));
  for (const x of n.extra ?? []) out.push(h('p', {}, said(x)));
  if (n.war?.length) out.push(...sec('In the wars', ...n.war.map((x) => h('p', { class: 'ft-life' }, said(x)))));
  if (n.role?.length) out.push(...sec('Of note', ...n.role.map((x) => h('p', { class: 'ft-life' }, said(x)))));
  if (n.parents?.length && n.link) {
    const g = jointGrade(doc, id);
    out.push(...sec('How we know these are their parents',
      h('p', { class: 'ft-src' }, 'This joint: ', h('strong', {}, JOINT[g] ?? g)), h('p', { class: `ft-why ${g}` }, said(n.link.why))));
  }
  if (lg && id !== doc.root) {
    const w = weakestJoint(doc, info, id); const wg = jointGrade(doc, w);
    const pr = (P(w).parents ?? []).map((k) => P(k)?.name).filter(Boolean);
    out.push(...sec('And that they are in your line', h('p', { class: 'ft-weak' }, RANK[wg] >= 3
      ? `Every joint between you and ${n.name} is carried by a record, this one included. Nothing in the chain rests on an inference.`
      : `The chain from you up to ${n.name} is only as strong as its softest joint, and that is ${P(w).name}’s parentage: whether ${pr.join(' and ')} really were ${P(w).name}’s parents, which is ${(JOINT[wg] ?? wg).toLowerCase()}. Nothing further up can be surer than that, and that is what sets the colour of this card.`)));
  }
  if (n.parents?.length) out.push(...sec('Parents', famList(n.parents)));
  else if (info.direct.has(id)) out.push(...sec('Parents', h('p', { class: 'ft-src' }, 'Not traced. This is where the free records stop on this branch.')));
  if (n.siblings?.length) out.push(...sec('Brothers and sisters', famList(n.siblings)));
  if (info.direct.has(id) && info.child[id]) out.push(...sec('Their child in your line', famList([info.child[id]])));
  if (!info.direct.has(id) && info.sibOf[id]) out.push(...sec('In your line through', famList([info.sibOf[id]])));
  // The parents' link is only shown when there are parents, so only then is what it cites listed.
  out.push(references(citedIn(n.parents?.length ? n : { ...n, link: null }), doc.sources));
  out.push(flagBox(id));
  return out;
}

// A note to Claude about this person: a For Claude flag, like the Note for Claude widget's.
// With no id, a note about the tree as a whole (from the research panel).
function flagBox(id) {
  const n = id ? P(id) : null;
  const about = n ? `Family tree, ${n.name}` : 'Family tree';
  const doing = n ? `the family tree, reading ${n.name} (${id})` : 'the family tree, its research';
  const box = h('textarea', { rows: 2, maxlength: 900, class: 'ft-flag-text', 'aria-label': n ? `A note to Claude about ${n.name}` : 'A note to Claude about the tree', placeholder: n ? 'Something to check, a question, a correction…' : 'A lead, a question, something a relative said…' });
  box.value = S.draft;
  box.addEventListener('input', () => { S.draft = box.value; grow(box); });
  const status = h('p', { class: 'ft-sent', role: 'status' }, S.sent);
  const send = () => {
    const text = S.draft.trim();
    if (!text) { box.focus(); return; }
    const ctx = S.ctx;
    try {
      ctx.store.addFlag(`${about}: ${text}`, ctx.flagState?.(), 'me', 'claude', { doing });
    } catch (e) { status.textContent = e.message; return; }
    S.draft = ''; box.value = ''; grow(box);
    S.sent = `Sent to Claude at ${clockLabel(new Date().toISOString())}.`;
    status.textContent = S.sent;
    ctx.render?.();
  };
  box.addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); send(); } });
  return h('section', { class: 'ft-flag' }, h('h3', {}, 'Flag something to Claude'), box,
    h('div', { class: 'ft-flag-acts' }, h('button', { class: 'ft-btn primary', type: 'button', onclick: send }, 'Send')), status);
}

function showPerson(id, keepScroll) {
  S.panelMode = 'person';
  const top = dom.pbody.scrollTop;
  dom.pbody.replaceChildren(...personNodes(id).filter(Boolean));
  dom.pbody.scrollTop = keepScroll ? top : 0;
}
// '2026-12-22' or '22 Dec 2026' as '22 Dec'; anything else as written.
function shortDate(d) {
  const iso = /^\d{4}-\d{2}-\d{2}$/.test(d) ? new Date(`${d}T12:00:00`) : null;
  if (iso && !Number.isNaN(iso.getTime())) return iso.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
  return String(d).replace(/\s+\d{4}$/, '');
}
// The research: what's still open (and what would answer it), and the latest finds.
function showResearch(keepScroll) {
  S.panelMode = 'research';
  const r = S.doc.research ?? {};
  const who = (ids) => (ids?.length ? h('div', { class: 'ft-who' }, ids.filter((k) => P(k)).map((k) => h('button', { type: 'button', 'data-go': k }, P(k).name))) : null);
  const top = dom.pbody.scrollTop;
  dom.pbody.replaceChildren(h('button', { class: 'ft-back', type: 'button', 'data-go': S.sel }, `← ${P(S.sel).name}`),
    h('h2', {}, 'Research'),
    ...sec('Still open', (r.open ?? []).length
      ? h('ol', { class: 'ft-open' }, r.open.map((q) => h('li', {}, q.q ? h('p', { class: 'ft-q-title' }, q.q) : null, q.text ? h('p', {}, q.text) : null,
        q.next ? h('p', { class: 'ft-next' }, h('b', {}, 'Next: '), q.next) : null, who(q.people))))
      : h('p', { class: 'ft-src' }, 'Nothing open just now.')),
    ...((r.recent ?? []).length ? sec('Latest finds', h('ul', { class: 'ft-recent' }, r.recent.map((x) =>
      h('li', {}, x.date ? h('span', { class: 'ft-date' }, shortDate(x.date)) : null,
        h('div', { class: 'ft-find' }, x.t ? h('b', {}, x.t) : null, h('span', {}, x.text), who(x.people)))))) : []),
    flagBox(null));
  dom.pbody.scrollTop = keepScroll ? top : 0;
  if (overlay() && S.sheet !== 'full') setSheet('full');
}
const GRADE_WORDS = { certain: 'Certain', confirmed: 'Documented', probable: 'Probable', possible: 'A lead only', open: 'Not known', ungraded: 'Not graded' };
const STATUS_WORDS = { confirmed: 'Identified from records', probable: 'Probably right', possible: 'A lead only', open: 'Not yet known', living: 'Living' };
// A bar split by grade, with its counts underneath.
function stack(counts, words) {
  const keys = Object.keys(counts).filter((k) => counts[k]);
  const total = keys.reduce((a, k) => a + counts[k], 0) || 1;
  return [h('div', { class: 'ft-stack', role: 'img', 'aria-label': keys.map((k) => `${words[k]} ${counts[k]}`).join(', ') },
    keys.map((k) => h('span', { class: k, style: `width:${(counts[k] / total) * 100}%` }))),
  h('ul', { class: 'ft-keyc' }, keys.map((k) => h('li', {}, h('i', { class: `ft-sw ${k}` }), words[k], h('b', {}, String(counts[k])))))];
}
function nameList(ids, note) {
  return h('ul', { class: 'ft-who ft-who-list' }, ids.map((x) => {
    const id = typeof x === 'string' ? x : x.id;
    return h('li', {}, h('button', { type: 'button', 'data-go': id }, P(id).name), note ? h('small', {}, note(x)) : null);
  }));
}
function showStats(keepScroll) {
  S.panelMode = 'stats';
  const st = familyStats(S.doc);
  const top = dom.pbody.scrollTop;
  const fig = (n, label) => h('div', { class: 'ft-fig' }, h('b', {}, String(n)), h('span', {}, label));
  const gaps = (label, ids) => (ids.length ? h('details', { class: 'ft-gap' }, h('summary', {}, `${label}: ${ids.length}`), nameList(ids)) : h('p', { class: 'ft-gap ft-src' }, `${label}: none`));
  const endsBy = new Map();
  for (const e of st.ends) { if (!endsBy.has(e.gen)) endsBy.set(e.gen, []); endsBy.get(e.gen).push(e); }
  dom.pbody.replaceChildren(h('button', { class: 'ft-back', type: 'button', 'data-go': S.sel }, `← ${P(S.sel).name}`),
    h('h2', {}, 'Stats'),
    h('div', { class: 'ft-figs' },
      fig(st.people, 'people'), fig(st.direct, 'direct ancestors'), fig(st.relatives, 'other relatives'),
      fig(st.generations, 'generations back'), fig(st.eventCount, 'life events'), fig(st.open, 'open questions')),
    ...sec('How sure each ancestor is in your line', h('p', { class: 'ft-src' }, `All ${st.direct} direct ancestors, each graded by the weakest parent link between them and you.`), ...stack(st.line, GRADE_WORDS)),
    ...sec('Each parent link on its own', h('p', { class: 'ft-src' }, `${Object.values(st.joints).reduce((a, b) => a + b, 0)} links from a child to their parents, across the whole tree.`), ...stack(st.joints, GRADE_WORDS)),
    ...sec('Who people are', h('p', { class: 'ft-src' }, `How sure each of the ${st.people} people is as a person, whether or not they are in your line.`), ...stack(st.status, STATUS_WORDS)),
    ...sec('Life events', ...stack(st.events, { confirmed: 'Documented', probable: 'Probable', possible: 'A lead only', unset: 'Not graded' })),
    ...sec('Generation by generation', h('p', { class: 'ft-src' }, 'Found against the number of places in that generation. The bar is coloured by how sure each one is.'),
      h('ul', { class: 'ft-gens-list' }, st.byGen.map((r) => h('li', {},
        h('span', { class: 'ft-gl' }, genLabel(r.g)), h('span', { class: 'ft-gn' }, `${r.found} of ${r.slots}`),
        h('div', { class: 'ft-stack ft-gbar' }, GRADES.filter((k) => r.grades[k]).map((k) => h('span', { class: k, style: `width:${(r.grades[k] / r.slots) * 100}%` }))))))),
    ...sec(`The ${st.lines.length} ${genLabel(st.lineGen).toLowerCase()} lines`, h('p', { class: 'ft-src' }, 'How many ancestors are found above each one, and how far back the line goes.'),
      nameList(st.lines, (l) => (l.above ? `${l.above} above · ${l.back} generations back` : 'nothing found above yet'))),
    ...sec('Where the lines stop', h('p', { class: 'ft-src' }, `${st.ends.length} people in your direct line are missing one or both parents. Nearest first.`),
      ...[...endsBy].map(([g, es]) => h('div', { class: 'ft-ends' }, h('h4', {}, genLabel(g)), nameList(es, (e) => (e.found ? 'one parent found' : 'no parents found'))))),
    ...sec('Gaps in what we have', h('p', { class: 'ft-src' }, 'Across your direct ancestors. Tap a line to see who.'),
      gaps('No dates', st.gaps.dates), gaps('No timeline events', st.gaps.events), gaps('No written life', st.gaps.life)));
  dom.pbody.scrollTop = keepScroll ? top : 0;
  if (overlay() && S.sheet !== 'full') setSheet('full');
}
function showEssay(e) {
  S.panelMode = 'essay';
  dom.pbody.replaceChildren(h('button', { class: 'ft-back', type: 'button', 'data-go': S.sel }, `← ${P(S.sel).name}`),
    h('h2', {}, e.title), ...(e.body ?? []).map((t) => h('p', {}, t)));
  dom.pbody.scrollTop = 0;
  if (overlay()) setSheet('full');
}
function showHelp() {
  S.panelMode = 'help';
  const touch = coarse();
  dom.pbody.replaceChildren(h('button', { class: 'ft-back', type: 'button', 'data-go': S.sel }, `← ${P(S.sel).name}`),
    h('h2', {}, 'Moving around the tree'),
    h('p', { class: 'ft-src' }, 'The tree grows upward from you. Each row is a generation, named down the left edge.'),
    h('ul', { class: 'ft-keys' },
      touch ? [h('li', {}, 'Drag with one finger to move, pinch to zoom, double-tap to zoom in.'), h('li', {}, 'Tap a name to read about them. Pull the sheet up for the full story, or down to get back to the tree.')]
        : [h('li', {}, 'Drag anywhere to move, even over a card. Scroll or pinch on a trackpad; a mouse wheel zooms.'), h('li', {}, 'Double-click empty space to zoom in.')],
      h('li', {}, 'The + above a card opens their parents. The number to the right opens their brothers and sisters.'),
      h('li', {}, 'Search finds anyone, opens the branches on the way to them, and goes there.'),
      touch ? null : h('li', {}, '↑ father, Shift+↑ mother, ↓ back towards you, ← → along the row, Enter opens or closes parents, / searches.')),
    h('p', { class: 'ft-src' }, 'The highlighted line traces the selected person back down to you. The colour of a card is how sure it is that they are in your line; the star marks someone with a war record or a role of note. A small picture on a card means there is a document, a photograph or a place to see: open the person and tap it.'));
  dom.pbody.scrollTop = 0;
  if (overlay()) setSheet('full');
}
function onPanelClick(e) {
  const g = e.target.closest('[data-go]');
  // On a phone, the sheet drops to half so the person can be seen on the tree.
  if (g) { reveal(g.dataset.go); if (!wide() && S.sheet === 'full') setSheet('half'); return; }
  const a = e.target.closest('[data-act]');
  if (a?.dataset.act === 'story') openStory();
  else if (a?.dataset.act === 'chapter') openStory(chapterOf(S.doc.story, S.sel));
  else if (a) { if (a.dataset.act === 'par') toggleParents(S.sel); else toggleKin(S.sel); }
}

// --- The sheet on a phone ----------------------------------------------------------------------------
function setSheet(s, quiet) {
  if (!overlay()) s = 'closed';
  S.sheet = s;
  if (!S.root) return;
  S.root.dataset.sheet = s;
  if (!quiet) { dom.panel.style.transform = ''; dom.panel.style.transition = ''; }
}
function wireSheet(grab, panel) {
  let sd = null;
  const H = () => panel.offsetHeight;
  const sheetY = (s) => (s === 'full' ? 0 : s === 'half' ? H() * 0.45 : H());
  grab.addEventListener('pointerdown', (e) => {
    if (wide()) return;
    e.preventDefault(); grab.setPointerCapture(e.pointerId);
    sd = { y0: e.clientY, base: sheetY(S.sheet), last: e.clientY, lt: e.timeStamp, v: 0 };
    panel.style.transition = 'none';
  });
  grab.addEventListener('pointermove', (e) => {
    if (!sd) return;
    const y = Math.max(0, sd.base + e.clientY - sd.y0);
    sd.v = (e.clientY - sd.last) / Math.max(1, e.timeStamp - sd.lt); sd.last = e.clientY; sd.lt = e.timeStamp;
    panel.style.transform = `translateY(${y}px)`;
  });
  const end = (e) => {
    if (!sd) return;
    const dy = e.clientY - sd.y0; const y = sd.base + dy; const { v } = sd; sd = null;
    if (Math.abs(dy) < 6) { setSheet(S.sheet === 'full' ? 'half' : 'full'); return; }
    let best = ['full', 'half', 'closed'].reduce((a, s) => (Math.abs(sheetY(s) - y) < Math.abs(sheetY(a) - y) ? s : a), 'full');
    if (v > 0.6) best = S.sheet === 'full' ? 'half' : 'closed';
    else if (v < -0.6) best = S.sheet === 'closed' ? 'half' : 'full';
    setSheet(best);
  };
  grab.addEventListener('pointerup', end);
  grab.addEventListener('pointercancel', end);
}

// --- Gestures: drag, pinch, glide, tap ---------------------------------------------------------------
function wireGestures(stage) {
  const ptrs = new Map(); let gesture = null; let moved = false; let lastTap = { t: 0, x: 0, y: 0 };
  const startPinch = () => {
    const [a, b] = [...ptrs.values()]; const r = stage.getBoundingClientRect();
    const mx = (a.x + b.x) / 2 - r.left; const my = (a.y + b.y) / 2 - r.top;
    gesture = { type: 'pinch', d0: Math.max(10, Math.hypot(a.x - b.x, a.y - b.y)), s0: S.cam.s, wx: (mx - S.cam.x) / S.cam.s, wy: (my - S.cam.y) / S.cam.s };
    moved = true; stage.classList.add('dragging');
  };
  stage.addEventListener('pointerdown', (e) => {
    if (e.target.closest('.ft-ctrls,.ft-legend')) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.preventDefault(); // stops the browser starting a text selection
    if (document.activeElement === dom.q) dom.q.blur();
    S.momentum = null; S.camA = null;
    ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (ptrs.size === 1) { moved = false; gesture = { type: 'pan', sx: e.clientX, sy: e.clientY, cx: S.cam.x, cy: S.cam.y, samples: [{ x: e.clientX, y: e.clientY, t: e.timeStamp }], target: e.target, pt: e.pointerType }; } else if (ptrs.size === 2) startPinch();
  });
  stage.addEventListener('pointermove', (e) => {
    const p = ptrs.get(e.pointerId);
    if (!p || !gesture) return;
    p.x = e.clientX; p.y = e.clientY;
    if (gesture.type === 'pan' && ptrs.size === 1) {
      const dx = p.x - gesture.sx; const dy = p.y - gesture.sy;
      if (!moved && Math.hypot(dx, dy) > (gesture.pt === 'mouse' ? 4 : 9)) {
        moved = true; stage.classList.add('dragging');
        try { stage.setPointerCapture(e.pointerId); } catch { /* fine */ }
        Object.assign(gesture, { sx: p.x, sy: p.y, cx: S.cam.x, cy: S.cam.y }); // no jump as the drag begins
      }
      if (moved) {
        S.cam.x = gesture.cx + (p.x - gesture.sx); S.cam.y = gesture.cy + (p.y - gesture.sy); applyCam();
        gesture.samples.push({ x: p.x, y: p.y, t: e.timeStamp });
        if (gesture.samples.length > 6) gesture.samples.shift();
      }
    } else if (gesture.type === 'pinch' && ptrs.size >= 2) {
      const [a, b] = [...ptrs.values()]; const r = stage.getBoundingClientRect();
      const mx = (a.x + b.x) / 2 - r.left; const my = (a.y + b.y) / 2 - r.top;
      const s = clamp(gesture.s0 * Math.hypot(a.x - b.x, a.y - b.y) / gesture.d0, MINS, MAXS);
      S.cam.s = s; S.cam.x = mx - gesture.wx * s; S.cam.y = my - gesture.wy * s; applyCam();
    }
  });
  const endPtr = (e) => {
    if (!ptrs.has(e.pointerId)) return;
    ptrs.delete(e.pointerId);
    if (!gesture) return;
    if (gesture.type === 'pan' && ptrs.size === 0) {
      if (!moved && e.type === 'pointerup') tap(gesture.target, e);
      else if (moved) {
        const sm = gesture.samples; const last = sm[sm.length - 1];
        if (last) {
          const first = sm.find((q) => last.t - q.t < 90) ?? sm[0]; const dt = last.t - first.t;
          if (dt > 0 && e.timeStamp - last.t < 60) {
            const vx = (last.x - first.x) / dt; const vy = (last.y - first.y) / dt;
            if (Math.hypot(vx, vy) > 0.15 && !reduce()) { S.momentum = { vx: clamp(vx, -3, 3), vy: clamp(vy, -3, 3) }; kick(); }
          }
        }
      }
      gesture = null;
    } else if (gesture.type === 'pinch') {
      if (ptrs.size === 1) { const [r] = [...ptrs.values()]; gesture = { type: 'pan', sx: r.x, sy: r.y, cx: S.cam.x, cy: S.cam.y, samples: [], pt: 'touch' }; moved = true; } else if (ptrs.size === 0) gesture = null;
    }
    if (ptrs.size === 0) { stage.classList.remove('dragging'); save(); }
  };
  stage.addEventListener('pointerup', endPtr);
  stage.addEventListener('pointercancel', endPtr);
  const tap = (target, e) => {
    const pip = target.closest?.('.ft-pip'); const node = target.closest?.('.ft-node');
    if (pip?._act) { pip._act(); return; }
    if (node) { const { id } = node.dataset; if (id === S.sel && overlay() && S.sheet === 'closed') setSheet(openState()); select(id); return; }
    const r = stage.getBoundingClientRect(); const x = e.clientX - r.left; const y = e.clientY - r.top;
    if (e.timeStamp - lastTap.t < 330 && Math.hypot(x - lastTap.x, y - lastTap.y) < 30) { zoomAt(1.8, x, y, true); lastTap.t = 0; return; }
    lastTap = { t: e.timeStamp, x, y };
    if (overlay() && S.sheet !== 'closed') setSheet('closed');
  };
  let trackpad = false;
  stage.addEventListener('wheel', (e) => {
    e.preventDefault(); S.momentum = null;
    const r = stage.getBoundingClientRect(); const ox = e.clientX - r.left; const oy = e.clientY - r.top;
    let dx = e.deltaX; let dy = e.deltaY;
    if (e.deltaMode === 1) { dx *= 16; dy *= 16; } else if (e.deltaMode === 2) { dx *= r.width; dy *= r.height; }
    if (e.ctrlKey || e.metaKey) { zoomAt(Math.exp(-dy * 0.01), ox, oy, false); return; } // a trackpad pinch, or ctrl + wheel
    if (dx !== 0 || !Number.isInteger(dy) || Math.abs(dy) < 16) trackpad = true;
    if (trackpad || e.shiftKey) { S.camA = null; S.cam.x -= e.shiftKey && !dx ? dy : dx; S.cam.y -= e.shiftKey && !dx ? 0 : dy; applyCam(); saveSoon(); } else zoomAt(dy < 0 ? 1.15 : 1 / 1.15, ox, oy, true); // a mouse wheel zooms
  }, { passive: false });
}

// --- Keyboard ------------------------------------------------------------------------------------
function onKey(e) {
  if (S.view) {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); S.view.el.querySelector('.ft-view-x').click(); } else S.view.key(e);
    return;
  }
  if (S.storyOn) {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeStory(); dom.storyBtn.focus(); }
    return;
  }
  const inInput = e.target.closest?.('input,textarea');
  if (e.key === '/' && !inInput) { e.preventDefault(); dom.q.focus(); return; }
  if (inInput) return;
  if (e.key === 'Escape' && (S.menu || (overlay() && S.sheet !== 'closed'))) {
    e.preventDefault(); e.stopPropagation(); // the first Escape closes the menu or the sheet, not the whole view
    if (S.menu) closeMenu(); else setSheet('closed');
    return;
  }
  if (e.target.closest?.('.ft-panel,.ft-bar,.ft-ctrls')) return;
  if (e.key === '+' || e.key === '=') { zoomAt(1.2, null, null, true); return; }
  if (e.key === '-' || e.key === '_') { zoomAt(1 / 1.2, null, null, true); return; }
  const k = e.key;
  if (!k.startsWith('Arrow')) return;
  e.preventDefault();
  const { sel } = S; let next = null;
  if (k === 'ArrowUp' && S.info.direct.has(sel) && P(sel).parents?.length) { if (!S.opened.has(sel)) toggleParents(sel); next = P(sel).parents[e.shiftKey ? 1 : 0]; } else if (k === 'ArrowDown') next = S.info.direct.has(sel) ? S.info.child[sel] : S.info.sibOf[sel];
  else if (k === 'ArrowLeft' || k === 'ArrowRight') {
    const me = S.LAY.T[`n:${sel}`];
    if (!me) return;
    const dir = k === 'ArrowRight' ? 1 : -1; let best = null;
    for (const t of Object.values(S.LAY.T)) {
      if (t.kind !== 'n' || t.y !== me.y || t.id === sel) continue;
      const d = (t.x - me.x) * dir;
      if (d > 0 && (!best || d < best.d)) best = { d, id: t.id };
    }
    if (best) next = best.id;
  }
  if (next) select(next, { focus: true });
}

// --- Search --------------------------------------------------------------------------------------
const norm = (s) => String(s).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9 ]/g, ' ');
function runSearch() {
  const v = norm(dom.q.value).trim().split(/\s+/).filter(Boolean);
  if (!v.length) { hideResults(); return; }
  const { people } = S.doc; const { direct } = S.info;
  S.hits = Object.keys(people).filter((k) => { const t = norm(`${people[k].name} ${people[k].dates ?? ''}`); return v.every((w) => t.includes(w)); })
    .sort((a, b) => (direct.has(b) - direct.has(a)) || (norm(people[b].name).startsWith(v[0]) - norm(people[a].name).startsWith(v[0])) || people[a].name.localeCompare(people[b].name))
    .slice(0, 10);
  S.act = 0; drawResults();
}
function drawResults() {
  dom.results.replaceChildren(...(S.hits.length
    ? S.hits.map((k, i) => h('li', {}, h('button', { type: 'button', role: 'option', 'data-k': k, class: i === S.act ? 'act' : '' },
      h('span', { class: 'rn' }, P(k).name), h('span', { class: 'rm' }, `${relation(S.info, k)}${P(k).dates ? ` · ${P(k).dates}` : ''}`))))
    : [h('li', { class: 'none' }, 'Nobody by that name on the tree yet.')]));
  dom.results.classList.add('on');
}
function hideResults() { dom?.results.classList.remove('on'); }
function pick(k) { dom.q.value = ''; hideResults(); dom.q.blur(); reveal(k); }
function wireSearch(q, results) {
  q.addEventListener('input', runSearch);
  q.addEventListener('focus', () => { closeMenu(); if (q.value) runSearch(); });
  q.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' && S.hits.length) { e.preventDefault(); S.act = (S.act + 1) % S.hits.length; drawResults(); } else if (e.key === 'ArrowUp' && S.hits.length) { e.preventDefault(); S.act = (S.act - 1 + S.hits.length) % S.hits.length; drawResults(); } else if (e.key === 'Enter' && S.hits.length) { e.preventDefault(); pick(S.hits[S.act]); } else if (e.key === 'Escape' && q.value) { e.preventDefault(); e.stopPropagation(); q.value = ''; hideResults(); }
  });
  results.addEventListener('pointerdown', (e) => e.preventDefault()); // keeps focus, so the tap lands
  results.addEventListener('click', (e) => { const b = e.target.closest('[data-k]'); if (b) pick(b.dataset.k); });
}

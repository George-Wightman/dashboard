// The line's story (js/family-story.js): one illustrated page over the family tree, a chapter a
// generation. It starts in a field, goes underground with the chapters marked `below`, and comes back
// up. Everything it says and draws comes from the private tree file; names that carry an id open that
// person on the tree. Drawn once per story: js/ui/family.js keeps it, and where it was read to.

import { h } from './dom.js';
import { svg } from './svg.js';
import { storyText } from '../family-story.js';
import { citedIn } from '../cites.js';
import { citedText, references } from './cites.js';

const reduce = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

// --- Words --------------------------------------------------------------------------------------------
const nameLink = (label, id) => (id ? h('button', { class: 'fs-name', type: 'button', 'data-person': id }, label) : label);
let sources = {}; // the tree's, while a story is being drawn
const words = (s) => citedText(s, sources, (t) => storyText(t).map((x) => (typeof x === 'string' ? x : nameLink(x.label, x.id))));
const paras = (list) => list.map((t) => h('p', {}, words(t)));

// --- Figures ------------------------------------------------------------------------------------------
const steps = (list) => h('ol', { class: 'fs-steps' }, list.map((s) =>
  h('li', { class: `${s.open ? 'open ' : ''}${s.dashed ? 'dashed' : ''}` }, h('b', {}, words(s.title)), words(s.text))));
const groups = (list) => h('div', { class: 'fs-groups' }, list.map((g) =>
  h('div', { class: g.dashed ? 'dashed' : '' }, h('h4', {}, words(g.title)), h('ul', {}, g.rows.map((r) => h('li', { class: r.line ? 'line' : '' }, words(r.text)))))));

const FIGURES = {
  map(f) {
    const note = (x, t) => svg('tspan', { class: 'fs-dim', x, dy: '1.15em' }, t);
    const { x: cx, y: cy } = f.centre;
    return svg('svg', { class: 'fs-map', viewBox: `0 0 ${f.w} ${f.h}`, role: 'img', 'aria-label': `Map: ${[...f.places, ...(f.away ?? [])].map((p) => `${p.name}, ${p.note}`).join('; ')} from ${f.centre.name}` },
      f.border ? [svg('path', { class: 'fs-beyond', d: f.border.fill }), svg('path', { class: 'fs-border', d: f.border.d }), svg('text', { class: 'fs-dim', x: f.border.x, y: f.border.y }, f.border.label)] : null,
      (f.rings ?? []).map((r) => [svg('circle', { class: 'fs-ring', cx, cy, r: r.r }), svg('text', { class: 'fs-dim fs-ring-l', x: cx, y: cy - r.r + 5, 'text-anchor': 'middle' }, r.label)]),
      f.places.map((p) => [svg('circle', { class: 'fs-dot', cx: p.x, cy: p.y, r: 6 }),
        svg('text', { x: p.x + p.dx, y: p.y + p.dy, 'text-anchor': p.anchor ?? 'start' }, p.name, note(p.x + p.dx, p.note))]),
      svg('circle', { class: 'fs-dot home', cx, cy, r: 9 }), svg('text', { x: cx + 15, y: cy + 5 }, f.centre.name),
      (f.away ?? []).map((a) => [svg('path', { class: 'fs-arrow', d: a.d }), svg('text', { x: 10, y: a.y }, a.name, note(10, a.note))]));
  },
  table: (f) => h('table', { class: 'fs-table' }, h('thead', {}, h('tr', {}, f.cols.map((c) => h('th', { scope: 'col' }, c)))),
    h('tbody', {}, f.rows.map((r) => h('tr', { class: r.line ? 'line' : '' }, r.cells.map((c, i) => (i ? h('td', {}, words(c)) : h('th', { scope: 'row' }, nameLink(c, r.id)))))))),
  steps: (f) => steps(f.steps),
  houses: (f) => [h('div', { class: 'fs-houses', 'aria-hidden': 'true' }, Array.from({ length: f.count }, (_, i) =>
    svg('svg', { viewBox: '0 0 24 22', class: f.marked.includes(i) ? 'on' : '' }, svg('path', { d: 'M12 0 24 9V22H15V14H9V22H0V9z' })))), groups(f.groups)],
  bars(f) {
    const max = Math.max(1, ...f.rows.map((r) => r.value ?? 0));
    return h('ul', { class: 'fs-bars' }, f.rows.map((r) => (r.note ? h('li', { class: 'note' }, words(r.note))
      : h('li', { class: r.alt ? 'alt' : '' }, h('span', {}, r.label), h('div', { style: `--v:${r.value / max}` }, r.value.toLocaleString('en-GB'))))));
  },
  ages: (f) => h('div', { class: 'fs-grow' }, f.people.map((p) => h('div', {}, h('h4', {}, nameLink(p.name, p.id)),
    p.at.map((a, i) => h('p', {}, h('span', {}, f.years[i]), h('b', { class: i ? 'later' : '' }, a.age), a.text))))),
  couples(f) {
    const one = (p) => h('div', { class: 'fs-spouse' }, h('b', {}, nameLink(p.name, p.id)), h('span', {}, p.dates ?? ''));
    return h('div', { class: 'fs-couples' }, h('div', { class: 'fs-sibs' }, h('span', {}, f.left)),
      h('div', { class: 'fs-pairs' }, f.couples.map((c) => h('div', { class: 'fs-pair' }, one(c.a), h('div', { class: 'fs-wed' }, h('span', {}, 'm. ', c.year)), one(c.b)))),
      h('div', { class: 'fs-sibs right' }, h('span', {}, f.right)));
  },
  groups: (f) => groups(f.groups),
};
const figure = (f) => h('figure', { class: 'fs-fig' }, h('h4', { class: 'fs-fig-t' }, f.title), FIGURES[f.kind](f), f.caption ? h('figcaption', {}, words(f.caption)) : null);

// --- The work line: across on a wide page, down on a narrow one ------------------------------------------
// The words under a dot, broken so they stay between the line's own verticals.
function wrap(s, max = 15) {
  const out = [''];
  for (const w of s.split(' ')) { const last = out[out.length - 1]; if (last && `${last} ${w}`.length > max) out.push(w); else out[out.length - 1] = last ? `${last} ${w}` : w; }
  return out;
}
function drawWork(el, w, go) {
  const W = el.clientWidth;
  if (!W) return;
  const across = W >= 820; const n = w.jobs.length; const out = [];
  const act = (j, ...kids) => (j.chapter == null ? svg('g', {}, kids) : svg('g', {
    class: 'fs-job', role: 'button', tabindex: 0, 'data-chapter': j.chapter, 'aria-label': `${j.year}, ${j.name}, ${j.job}. Go to this chapter`,
    onclick: () => go(j.chapter), onkeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(j.chapter); } },
  }, kids));
  const line = (P) => P.slice(1).map(([x, y], i) => {
    const [a, b] = P[i];
    return svg('path', { class: `fs-line${w.jobs[i].unsure ? ' unsure' : ''}`, d: across ? `M${a} ${b}H${(a + x) / 2}V${y}H${x}` : `M${a} ${b}V${(b + y) / 2}H${x}V${y}` });
  });
  let H;
  if (across) {
    const gap = 92; const top = 58; const ground = top + (w.below - 1) * gap + 80;
    const laneY = (l) => (l < w.below ? top + l * gap : ground + 66 + (l - w.below) * gap);
    H = laneY(w.lanes.length - 1) + 82;
    const m = Math.max(28, (W - 1240) / 2 + 28); const x0 = m + 150; const cw = (W - m - x0 - 50) / (n - 1);
    const P = w.jobs.map((j, i) => [x0 + i * cw, laneY(j.lane)]);
    out.push(svg('rect', { class: 'fs-under', y: ground, width: W, height: H - ground }), svg('rect', { class: 'fs-earth', y: ground, width: W, height: 14 }), svg('rect', { class: 'fs-grass', y: ground - 6, width: W, height: 9 }),
      w.lanes.map((t, i) => svg('text', { class: `fs-lane${i >= w.below ? ' under' : ''}`, x: m, y: laneY(i) + 5 }, t)), line(P),
      w.jobs.map((j, i) => {
        const [x, y] = P[i]; const under = j.lane >= w.below ? 'under' : '';
        return act(j, svg('rect', { class: 'fs-hit', x: x - cw / 2 + 4, y: y - 36, width: cw - 8, height: 98, rx: 8 }), svg('circle', { cx: x, cy: y, r: 9 }),
          svg('text', { class: `fs-y ${under}`, x, y: y - 18, 'text-anchor': 'middle' }, j.year), svg('text', { class: `fs-n ${under}`, x, y: y + 27, 'text-anchor': 'middle' }, j.name),
          svg('text', { class: under, x, y: y + 43, 'text-anchor': 'middle' }, wrap(j.job).map((t, k) => svg('tspan', { x, dy: k ? 15 : 0 }, t))));
      }));
  } else {
    const row = 58; H = n * row + 50;
    const seam = 26 + w.below * 30; const laneX = (l) => (l < w.below ? 28 + l * 30 : seam + 26 + (l - w.below) * 30); const tx = laneX(w.lanes.length - 1) + 38;
    const P = w.jobs.map((j, i) => [laneX(j.lane), 68 + i * row]);
    out.push(svg('rect', { class: 'fs-under', x: seam, width: tx - 14 - seam, height: H }), svg('rect', { class: 'fs-grass', x: seam - 6, width: 6, height: H }),
      svg('text', { class: 'fs-lane', x: 18, y: 24 }, 'Above'), svg('text', { class: 'fs-lane', x: tx, y: 24 }, 'Black is underground'), line(P),
      w.jobs.map((j, i) => act(j, svg('rect', { class: 'fs-hit', x: tx - 8, y: P[i][1] - 25, width: W - tx - 4, height: 50, rx: 8 }), svg('circle', { cx: P[i][0], cy: P[i][1], r: 9 }),
        svg('text', { class: 'fs-n', x: tx, y: P[i][1] - 3 }, j.name), svg('text', { x: tx, y: P[i][1] + 16 }, `${j.year}, ${j.job}`))));
  }
  el.setAttribute('height', H);
  el.replaceChildren(...out.flat(Infinity));
}

// --- The page ------------------------------------------------------------------------------------------
// The ground between a chapter in the open and one underground; upside down on the way back up.
const strata = (up) => svg('svg', { class: `fs-strata${up ? ' up' : ''}`, viewBox: '0 0 1200 150', preserveAspectRatio: 'none', 'aria-hidden': 'true' },
  svg('path', { class: 'fs-grass', d: 'M0 22Q300 6 600 20T1200 14V150H0z' }), svg('path', { class: 'fs-earth', d: 'M0 34Q300 18 600 32T1200 26V150H0z' }),
  svg('path', { class: 'fs-clay', d: 'M0 74Q340 54 640 70T1200 62V150H0z' }), svg('path', { class: 'fs-under', d: 'M0 100Q340 84 640 98T1200 90V108Q860 116 640 114T0 116z' }),
  svg('path', { class: 'fs-under', d: 'M0 134Q340 120 640 132T1200 126V150H0z' }));

// `person(id)` opens someone on the tree; `back()` leaves the page. Returns { el, go(chapter), stop() }.
export function renderStory(story, { person, back, sources: from = {} }) {
  sources = from;
  const { chapters } = story;
  const secs = chapters.map((c) => h('section', { class: `fs-ch${c.below ? ' fs-below' : ''}`, tabindex: '-1', 'aria-label': `${c.years}: ${c.title}` },
    h('div', { class: 'fs-in fs-grid' },
      h('div', { class: 'fs-text' }, h('p', { class: 'fs-years' }, c.years), h('h3', {}, c.title), paras(c.body),
        references(citedIn(c), sources) ?? (c.sources?.length ? h('details', {}, h('summary', {}, 'Records used'), h('ul', {}, c.sources.map((s) => h('li', {}, s)))) : null)),
      c.figure ? figure(c.figure) : null),
    c.then?.length ? h('div', { class: 'fs-then' }, h('div', { class: 'fs-in' }, h('h4', { class: 'fs-fig-t' }, 'What was happening, and how old they were'),
      h('div', { class: 'fs-evs' }, c.then.map((e) => h('div', {}, h('div', { class: 'fs-ev-y' }, e.year), h('p', {}, words(e.text)),
        e.ages?.length ? h('ul', { class: 'fs-ages' }, e.ages.map((a) => h('li', {}, nameLink(a.name, a.id), ' ', h('b', {}, a.age)))) : null))))) : null));

  const go = (i, quick) => {
    el.scrollTo({ top: Math.max(0, secs[i].offsetTop - bar.offsetHeight + 1), behavior: quick || reduce() ? 'auto' : 'smooth' });
    secs[i].focus({ preventScroll: true });
  };
  const links = chapters.map((c, i) => h('button', { type: 'button', class: 'fs-seg', 'aria-label': `${c.nav}, ${c.years}`, onclick: () => go(i) }, h('span', {}, c.nav)));
  const bar = h('nav', { class: 'fs-bar', 'aria-label': 'Chapters' }, h('div', { class: 'fs-in' }, h('button', { class: 'fs-back', type: 'button', onclick: back }, 'Back to the tree'), h('div', { class: 'fs-segs' }, links)));
  const work = story.work ? svg('svg', { class: 'fs-work', role: 'group', 'aria-label': story.work.title }) : null;
  const body = [];
  chapters.forEach((c, i) => {
    if (Boolean(c.below) !== Boolean(chapters[i - 1]?.below)) body.push(strata(!c.below));
    body.push(secs[i]);
  });
  if (chapters.at(-1).below) body.push(strata(true));

  const ending = citedIn([story.intro, story.work, story.joints, story.next]).filter((id) => sources[id]);
  const el = h('div', { class: 'fs', role: 'region', 'aria-label': story.title }, bar,
    h('header', { class: 'fs-top' }, h('div', { class: 'fs-in' }, h('h2', {}, story.title), story.intro ? h('p', {}, words(story.intro)) : null, work ? h('h4', { class: 'fs-fig-t' }, story.work.title) : null), work,
      story.work?.note ? h('div', { class: 'fs-work-note' }, h('div', { class: 'fs-in' }, h('p', {}, words(story.work.note)))) : null),
    body,
    story.joints || story.next ? h('section', { class: 'fs-end' }, h('div', { class: 'fs-in fs-grid' },
      story.joints ? h('div', {}, h('h3', {}, story.joints.title), steps(story.joints.steps)) : null,
      story.next ? h('div', {}, h('h3', {}, story.next.title), h('dl', { class: 'fs-next' }, story.next.items.map((x) => [h('dt', {}, words(x.title)), h('dd', {}, words(x.text))]))) : null)) : null,
    // What the opening and the ending cite: the chapters list their own.
    ending.length ? h('div', { class: 'fs-refs' }, h('div', { class: 'fs-in' }, references(ending, sources))) : null);

  el.addEventListener('click', (e) => { const b = e.target.closest('[data-person]'); if (b) person(b.dataset.person); });
  const mark = () => {
    const at = el.scrollTop + el.clientHeight * 0.4;
    const now = secs.findLastIndex((s) => s.offsetTop < at);
    links.forEach((b, i) => { b.classList.toggle('past', i < now); b.classList.toggle('on', i === now); if (i === now) b.setAttribute('aria-current', 'true'); else b.removeAttribute('aria-current'); });
    bar.classList.toggle('started', now >= 0);
  };
  el.addEventListener('scroll', mark, { passive: true });
  let ro = null; let drawn = 0;
  const size = () => { if (work && el.clientWidth && drawn !== work.clientWidth) { drawn = work.clientWidth; drawWork(work, story.work, go); } if (el.clientWidth) mark(); };
  if (typeof ResizeObserver === 'function') { ro = new ResizeObserver(size); ro.observe(el); }
  return { el, go, size, stop: () => ro?.disconnect() };
}

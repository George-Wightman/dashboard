// The family tree: George's ancestry, researched in a Claude project and kept as one private file
// beside data.json in the sync repo (family/tree.json). The app reads it for the Family tree tile and
// its big view; Claude writes it whole with `family-write`. Nothing about the family is in this
// public repo: the tests use invented people. Pure.
//
// The file (v1):
//   { v: 1, updated, root: '<id>', people: { <id>: Person }, essays: [Essay], context: [Context] }
//   Person: { name, dates, status, life?, note?, extra?: [text], parents?: [id, id], siblings?: [id],
//             war?: [text], role?: [text], link?: { grade, why }, events?: [Event] }
//     status: living | open | confirmed | probable | possible (how sure the person is)
//     parents: [father, mother] where known; a sibling carries no parents of its own
//     link: how strong the joint to the parents is, with what carries it
//   Event: { year: '1933', text, source, conf: confirmed | probable | possible, refs?: [source id] }
//   Essay: { id, title, body: [paragraph] }   Context: { year: 1842, text } (what the country was doing)
//   research?: { open: [{ q?: question, text, people?: [id], next? }], recent: [{ t?: title, text, date?, people?: [id] }] }
//     the questions still open and what would answer each, and the latest finds, newest first
//   sources?: { <id>: { cite, ref, url? } }, what the text and events cite: life, note, extra, war, role,
//     link.why and the story mark a citation as [@id] or [@id; @id], an event as refs: [id] (js/cites.js)
//   images?: [{ file, thumb?, kind, title, text?, credit?, url?, people: [id] }], the pictures (js/family-images.js)
//   story?: the line told as one illustrated page (its shape is in js/family-story.js)

import { storyProblem, tidyStory } from './family-story.js';
import { imagesProblem, tidyImages } from './family-images.js';
import { citedIn, mapCites, sourceProblem, soundSources } from './cites.js';

export const FAMILY_PATH = 'family/tree.json';
export const FAMILY_KEY = 'dash_family';
export const STATUSES = ['living', 'open', 'confirmed', 'probable', 'possible'];
export const CONFS = ['confirmed', 'probable', 'possible'];

const str = (v) => typeof v === 'string';
const strs = (v) => v == null || (Array.isArray(v) && v.every(str));
const obj = (v) => v != null && typeof v === 'object' && !Array.isArray(v);

// The first thing wrong with the file, in words, or null when it's sound.
export function familyProblem(doc) {
  if (!obj(doc) || doc.v !== 1) return 'not a v1 family tree';
  if (!obj(doc.people)) return 'no people';
  if (!str(doc.root) || !doc.people[doc.root]) return `the root "${doc.root}" isn't one of the people`;
  for (const [id, p] of Object.entries(doc.people)) {
    if (!obj(p) || !str(p.name) || !p.name.trim()) return `${id} has no name`;
    if (!STATUSES.includes(p.status)) return `${id}'s status "${p.status}" isn't one of ${STATUSES.join(', ')}`;
    if (p.dates != null && !str(p.dates)) return `${id}'s dates aren't text`;
    for (const k of ['life', 'note']) if (p[k] != null && !str(p[k])) return `${id}'s ${k} isn't text`;
    for (const k of ['extra', 'war', 'role']) if (!strs(p[k])) return `${id}'s ${k} isn't a list of text`;
    for (const k of ['parents', 'siblings']) {
      if (!strs(p[k])) return `${id}'s ${k} isn't a list of ids`;
      const missing = (p[k] ?? []).find((x) => !doc.people[x]);
      if (missing) return `${id}'s ${k} names "${missing}", who isn't one of the people`;
    }
    if (p.parents && p.parents.length > 2) return `${id} has more than two parents`;
    if (p.link != null && (!obj(p.link) || !str(p.link.grade) || !str(p.link.why))) return `${id}'s link needs a grade and a why`;
    if (p.events != null) {
      if (!Array.isArray(p.events)) return `${id}'s events aren't a list`;
      const bad = p.events.findIndex((e) => !obj(e) || !/^\d{3,4}$/.test(String(e.year)) || !str(e.text) || !str(e.source ?? '') || (e.conf != null && !CONFS.includes(e.conf)));
      if (bad >= 0) return `${id}'s event ${bad + 1} needs a year (digits), text, source, and a conf of ${CONFS.join(', ')} if it has one`;
    }
  }
  if (!Array.isArray(doc.essays ?? []) || !(doc.essays ?? []).every((e) => obj(e) && str(e.id) && str(e.title) && strs(e.body))) return 'an essay needs an id, a title and a body of paragraphs';
  if (!Array.isArray(doc.context ?? []) || !(doc.context ?? []).every((c) => obj(c) && Number.isInteger(c.year) && str(c.text))) return 'each context line needs a whole-number year and text';
  const r = doc.research;
  if (r != null) {
    if (!obj(r)) return 'research is not an object';
    if (!Array.isArray(r.open ?? []) || !Array.isArray(r.recent ?? [])) return 'research.open and research.recent are lists';
    for (const [i, q] of (r.open ?? []).entries()) {
      if (!obj(q) || !(str(q.text) || str(q.q)) || (q.q != null && !str(q.q)) || (q.next != null && !str(q.next)) || !strs(q.people)) return `open question ${i + 1} needs a question (q) or text, and any next or people as text`;
      const missing = (q.people ?? []).find((x) => !doc.people[x]);
      if (missing) return `open question ${i + 1} names "${missing}", who isn't one of the people`;
    }
    for (const [i, x] of (r.recent ?? []).entries()) {
      if (!obj(x) || !str(x.text) || (x.t != null && !str(x.t)) || (x.date != null && !str(x.date)) || !strs(x.people)) return `recent find ${i + 1} needs text, and any title (t), date or people as text`;
    }
  }
  if (doc.sources != null && !obj(doc.sources)) return 'sources is not an object';
  for (const [id, s] of Object.entries(doc.sources ?? {})) { const bad = sourceProblem(s); if (bad) return `the source "${id}" ${bad}`; }
  for (const [who, part] of [...Object.entries(doc.people), ['the story', doc.story]]) {
    const missing = citedIn(part).find((id) => !Object.hasOwn(doc.sources ?? {}, id));
    if (missing) return `${who} cites "${missing}", which isn't one of the sources`;
  }
  return imagesProblem(doc.images, doc.people) ?? storyProblem(doc.story, doc.people);
}

// The small faults a long research session can leave (a sibling or a research question naming
// someone who was renamed or removed, an event with no grade, a story the app
// can't draw), mended in a copy so one slip never hides the whole tree: names that point at no one
// are dropped, so are citations of sources that aren't listed and pictures that can't be shown, an ungraded event stays ungraded, and a broken story is left out. Returns { doc, fixes: [what was mended, in words] }; `doc` is the original when nothing was.
export function tidyFamily(doc) {
  if (!obj(doc) || !obj(doc.people)) return { doc, fixes: [] };
  const fixes = [];
  const sources = soundSources(doc.sources);
  for (const [id, s] of Object.entries(obj(doc.sources) ? doc.sources : {})) if (sources[id] !== s) fixes.push(`the source "${id}" ${sourceProblem(s)}`);
  if (doc.sources != null && !obj(doc.sources)) fixes.push('sources is not an object');
  const cited = (part, what) => {
    const lost = citedIn(part).filter((id) => !Object.hasOwn(sources, id));
    if (!lost.length) return part;
    lost.forEach((id) => fixes.push(`${what} cited "${id}", which isn't one of the sources`));
    return mapCites(part, (list) => list.filter((id) => Object.hasOwn(sources, id)));
  };
  const known = (list, what) => {
    if (!Array.isArray(list)) return list;
    const kept = list.filter((x) => doc.people[x]);
    for (const x of list) if (!doc.people[x]) fixes.push(`${what} named "${x}", who isn't one of the people`);
    return kept.length === list.length ? list : kept;
  };
  const people = {};
  for (const [id, was] of Object.entries(doc.people)) {
    if (!obj(was)) { people[id] = was; continue; }
    const p = cited(was, id);
    const parents = known(p.parents, `${id}'s parents`);
    const siblings = known(p.siblings, `${id}'s siblings`);
    const events = Array.isArray(p.events) ? p.events.map((e, i) => {
      if (obj(e) && e.conf != null && !CONFS.includes(e.conf)) { fixes.push(`${id}'s event ${i + 1} had the grade "${e.conf}"`); const { conf, ...rest } = e; return rest; }
      return e;
    }) : p.events;
    people[id] = (parents === p.parents && siblings === p.siblings && events?.every((e, i) => e === p.events[i]) !== false) ? p : { ...p, parents, siblings, events };
  }
  let research = doc.research;
  if (obj(research) && Array.isArray(research.open)) {
    const open = research.open.map((q, i) => (obj(q) && Array.isArray(q.people) ? { ...q, people: known(q.people, `open question ${i + 1}`) } : q));
    const recent = Array.isArray(research.recent) ? research.recent.map((x, i) => (obj(x) && Array.isArray(x.people) ? { ...x, people: known(x.people, `recent find ${i + 1}`) } : x)) : research.recent;
    research = { ...research, open, recent };
  }
  const { story, fixes: storyFixes } = tidyStory(cited(doc.story, 'the story'), doc.people);
  const { images, fixes: imageFixes } = tidyImages(doc.images, doc.people);
  fixes.push(...storyFixes, ...imageFixes);
  return fixes.length ? { doc: { ...doc, people, research, story, images, ...(doc.sources == null ? {} : { sources }) }, fixes } : { doc, fixes };
}

// Sound once its small faults are mended: what the app accepts from the sync repo.
export const validFamily = (doc) => familyProblem(tidyFamily(doc).doc) === null;

// Everyone directly above the root (parents, their parents, …), with the generation each is in
// (1 = parents). Siblings aren't ancestors. A person reached twice keeps the nearer generation.
export function ancestors(doc, from = doc.root) {
  const gen = new Map();
  let level = [from];
  for (let g = 1; level.length; g += 1) {
    const next = [];
    for (const id of level) {
      for (const pid of doc.people[id]?.parents ?? []) {
        if (gen.has(pid) || pid === from) continue;
        gen.set(pid, g);
        next.push(pid);
      }
    }
    level = next;
  }
  return gen;
}

// Who calls this person child: the people listing them as a parent, or for a sibling entry, the
// parents of whoever lists them as a sibling.
export function parentsOf(doc, id) {
  const own = doc.people[id]?.parents;
  if (own?.length) return own;
  const via = Object.values(doc.people).find((p) => p.siblings?.includes(id) && p.parents?.length);
  return via?.parents ?? [];
}

export function childrenOf(doc, id) {
  const kids = new Set();
  for (const [cid, p] of Object.entries(doc.people)) {
    if (!p.parents?.includes(id)) continue;
    kids.add(cid);
    for (const s of p.siblings ?? []) kids.add(s);
  }
  return [...kids];
}

const fold = (s) => String(s).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

// People whose name (or id) holds every word, best first: whole-name matches, then by name.
export function findPeople(doc, words) {
  const ws = fold(words).split(/\s+/).filter(Boolean);
  if (!ws.length) return [];
  return Object.entries(doc.people)
    .filter(([id, p]) => ws.every((w) => fold(p.name).includes(w) || fold(id) === w))
    .sort(([, a], [, b]) => a.name.localeCompare(b.name))
    .map(([id]) => id);
}

export function familyCounts(doc) {
  const status = Object.fromEntries(STATUSES.map((s) => [s, 0]));
  let events = 0;
  for (const p of Object.values(doc.people)) {
    status[p.status] += 1;
    events += p.events?.length ?? 0;
  }
  const gens = ancestors(doc);
  return { people: Object.keys(doc.people).length, status, events, generations: gens.size ? Math.max(...gens.values()) : 0 };
}

// What a generation is called from the root's point of view: 1 parent, 2 grandparent, 3 great-grandparent, 4 2× great-.
export function generationName(g) {
  if (g === 1) return 'parent';
  if (g === 2) return 'grandparent';
  if (g === 3) return 'great-grandparent';
  return `${g - 2}× great-grandparent`;
}

// --- The chart (js/ui/family.js) -------------------------------------------------------------------
// Two different questions: who a person was (their status), and whether they are really in the
// root's line. The second is no stronger than the weakest joint between them and the root.
export const RANK = { certain: 4, confirmed: 3, probable: 2, possible: 1, open: 0 };

// Who is who, worked out once per tree: each direct ancestor's child towards the root, whether they
// are that child's father ('f', first parent) or mother ('m'), and whose sibling each sibling is.
export function lineInfo(doc) {
  const child = {}; const step = {}; const direct = new Set(); const sibOf = {};
  const walk = (id) => {
    direct.add(id);
    (doc.people[id]?.parents ?? []).forEach((k, i) => {
      if (direct.has(k)) return;
      child[k] = id; step[k] = i === 0 ? 'f' : 'm'; walk(k);
    });
  };
  walk(doc.root);
  for (const [id, p] of Object.entries(doc.people)) for (const s of p.siblings ?? []) sibOf[s] ??= id;
  return { root: doc.root, child, step, direct, sibOf };
}

export const jointGrade = (doc, id) => doc.people[id]?.link?.grade ?? 'possible';

// How sure it is that a direct ancestor is in the root's line; null for anyone off it.
export function lineGrade(doc, info, id) {
  if (!info.direct.has(id)) return null;
  let g = 'certain';
  for (let cur = id; cur !== info.root; cur = info.child[cur]) {
    const c = info.child[cur];
    if (RANK[jointGrade(doc, c)] < RANK[g]) g = jointGrade(doc, c);
  }
  return g;
}

// The child whose parentage is the weakest joint between this ancestor and the root.
export function weakestJoint(doc, info, id) {
  let worst = null;
  for (let cur = id; cur !== info.root; cur = info.child[cur]) {
    const c = info.child[cur];
    if (!worst || RANK[jointGrade(doc, c)] < RANK[jointGrade(doc, worst)]) worst = c;
  }
  return worst;
}

export const spineOf = (info, id) => (info.direct.has(id) ? id : (info.sibOf[id] ?? info.root));

export function stepsTo(info, id) {
  const s = [];
  for (let c = id; c !== info.root && info.child[c]; c = info.child[c]) s.unshift(info.step[c]);
  return s;
}

// "Your paternal great-grandmother", "Sibling of your father", from the root's point of view.
export function relation(info, id) {
  if (id === info.root) return 'You';
  if (info.direct.has(id)) {
    const s = stepsTo(info, id); const n = s.length; const male = s[n - 1] === 'f';
    if (n === 1) return male ? 'Your father' : 'Your mother';
    const side = s[0] === 'f' ? 'paternal ' : 'maternal '; const g = male ? 'grandfather' : 'grandmother';
    if (n === 2) return `Your ${side}${g}`;
    if (n === 3) return `Your ${side}great-${g}`;
    return `Your ${side}${n - 2}× great-${g}`;
  }
  const a = info.sibOf[id];
  if (a) return a === info.root ? 'Your brother or sister' : `Sibling of ${relation(info, a).replace(/^Your/, 'your')}`;
  return '';
}

// "Your father’s mother’s father", for ancestors three or more steps up.
export function chainText(info, id) {
  const s = stepsTo(info, spineOf(info, id));
  return s.length < 2 ? '' : `Your ${s.map((x) => (x === 'f' ? 'father' : 'mother')).join('’s ')}`;
}

export const genLabel = (d) => ['You', 'Parents', 'Grandparents', 'Great-grandparents'][d] ?? `${d - 2}× great-grandparents`;

// The numbers behind the Stats panel: how much is known, how sure it is, and where the record stops.
// Line grades are about the direct line (the weakest joint between an ancestor and the root); joint
// grades are every parent link on its own; status is how sure each person's identity is.
export const GRADES = ['certain', 'confirmed', 'probable', 'possible', 'open'];
const blank = (v) => !v || !String(v).trim() || /^[—–-]+$/.test(String(v).trim());

export function familyStats(doc) {
  const info = lineInfo(doc);
  const gen = ancestors(doc);
  const ids = Object.keys(doc.people);
  const direct = [...gen.keys()];
  const zero = (keys) => Object.fromEntries(keys.map((k) => [k, 0]));
  const status = zero(STATUSES); const line = zero(GRADES); const joints = { ...zero(GRADES), ungraded: 0 };
  const events = { ...zero(CONFS), unset: 0 };
  for (const id of ids) {
    const p = doc.people[id];
    status[p.status] = (status[p.status] ?? 0) + 1;
    if (p.parents?.length) { const g = p.link?.grade; if (g in joints) joints[g] += 1; else joints.ungraded += 1; }
    for (const e of p.events ?? []) events[CONFS.includes(e.conf) ? e.conf : 'unset'] += 1;
  }
  const maxGen = direct.length ? Math.max(...gen.values()) : 0;
  const byGen = Array.from({ length: maxGen }, (_, i) => ({ g: i + 1, slots: 2 ** (i + 1), found: 0, grades: zero(GRADES) }));
  for (const id of direct) {
    const lg = lineGrade(doc, info, id);
    if (lg in line) line[lg] += 1;
    const row = byGen[gen.get(id) - 1];
    row.found += 1;
    if (lg in row.grades) row.grades[lg] += 1;
  }
  // Where each line stops: direct ancestors (and the root) with fewer than two parents recorded.
  const ends = [doc.root, ...direct]
    .map((id) => ({ id, gen: id === doc.root ? 0 : gen.get(id), found: doc.people[id].parents?.length ?? 0 }))
    .filter((e) => e.found < 2)
    .sort((a, b) => a.gen - b.gen || doc.people[a.id].name.localeCompare(doc.people[b.id].name));
  const gaps = {
    dates: direct.filter((id) => blank(doc.people[id].dates)),
    events: direct.filter((id) => !doc.people[id].events?.length),
    life: direct.filter((id) => blank(doc.people[id].life)),
  };
  // One row per great-grandparent (or the furthest generation reached, if that's nearer): how many
  // ancestors stand above them and how far back their line goes.
  const lineGen = Math.min(3, maxGen);
  const lines = direct.filter((id) => gen.get(id) === lineGen).map((id) => {
    const up = ancestors(doc, id);
    return { id, above: up.size, back: lineGen + (up.size ? Math.max(...up.values()) : 0) };
  }).sort((a, b) => stepsTo(info, a.id).join('').localeCompare(stepsTo(info, b.id).join('')));
  return {
    people: ids.length, direct: direct.length, relatives: ids.length - direct.length - 1,
    generations: maxGen, events, eventCount: Object.values(events).reduce((a, b) => a + b, 0),
    open: doc.research?.open?.length ?? 0, status, line, joints, byGen, ends, gaps, lines, lineGen,
  };
}

// Card sizes and gaps for the chart, in its own units (pixels at zoom 1).
export const CARD = { NW: 196, NH: 66, SW: 148, SG: 10, HG: 26, VG: 70 };
CARD.ROW = CARD.NH + CARD.VG;

// Where every card goes. `opened` holds the people whose parents show; `kin` those whose brothers
// and sisters show beside them. Returns T (key → {x, y, id, kind, sib}: 'n:' a card, 'p:' its
// parents button, 'k:' its siblings button), E (child → parents drawn), S (person → siblings drawn)
// and maxD, the highest generation showing. The tree grows upward: generation d sits at y = -d × ROW.
export function layoutTree(doc, opened, kin) {
  const { NW, NH, SW, SG, HG, ROW } = CARD;
  const parentsShown = (id) => (opened.has(id) && doc.people[id].parents?.length ? doc.people[id].parents : []);
  const sibsShown = (id) => (kin.has(id) && doc.people[id].siblings?.length ? doc.people[id].siblings : []);
  const ownW = (id) => NW + (sibsShown(id).length ? sibsShown(id).length * (SW + SG) + SG : 0);
  const pos = {}; const xmin = {}; let cursor = 0; let maxD = 0;
  const place = (id, d, seen) => {
    if (seen.has(id)) return;
    seen.add(id);
    maxD = Math.max(maxD, d);
    const ks = parentsShown(id).filter((k) => !seen.has(k));
    ks.forEach((k) => place(k, d + 1, seen));
    const placed = ks.filter((k) => pos[k]);
    let x = placed.length ? (pos[placed[0]].a + pos[placed[placed.length - 1]].a) / 2 - NW / 2 : cursor;
    if (x < (xmin[d] ?? 0)) x = xmin[d] ?? 0;
    pos[id] = { x, a: x + NW / 2, d, y: -d * ROW };
    xmin[d] = x + ownW(id) + HG;
    if (!placed.length) cursor = Math.max(cursor, x + ownW(id) + HG);
  };
  place(doc.root, 0, new Set());
  const T = {}; const E = {}; const S = {};
  for (const [id, c] of Object.entries(pos)) {
    const p = doc.people[id];
    T[`n:${id}`] = { x: c.x, y: c.y, id, kind: 'n' };
    if (p.parents?.length) T[`p:${id}`] = { x: c.a, y: c.y, id, kind: 'p' };
    if (p.siblings?.length) T[`k:${id}`] = { x: c.x + NW, y: c.y + NH / 2, id, kind: 'k' };
    const ks = parentsShown(id).filter((k) => pos[k]);
    if (ks.length) E[id] = ks;
    const sb = sibsShown(id).filter((s) => !pos[s]);
    sb.forEach((s, i) => { T[`n:${s}`] = { x: c.x + NW + SG + i * (SW + SG), y: c.y, id: s, kind: 'n', sib: true }; });
    if (sb.length) S[id] = sb;
  }
  return { T, E, S, maxD };
}

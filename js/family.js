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
//   Event: { year: '1933', text, source, conf: confirmed | probable | possible }
//   Essay: { id, title, body: [paragraph] }   Context: { year: 1842, text } (what the country was doing)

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
      const bad = p.events.findIndex((e) => !obj(e) || !/^\d{3,4}$/.test(String(e.year)) || !str(e.text) || !str(e.source ?? '') || !CONFS.includes(e.conf));
      if (bad >= 0) return `${id}'s event ${bad + 1} needs a year (digits), text, source and a conf of ${CONFS.join(', ')}`;
    }
  }
  if (!Array.isArray(doc.essays ?? []) || !(doc.essays ?? []).every((e) => obj(e) && str(e.id) && str(e.title) && strs(e.body))) return 'an essay needs an id, a title and a body of paragraphs';
  if (!Array.isArray(doc.context ?? []) || !(doc.context ?? []).every((c) => obj(c) && Number.isInteger(c.year) && str(c.text))) return 'each context line needs a whole-number year and text';
  return null;
}
export const validFamily = (doc) => familyProblem(doc) === null;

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

// The line's story: one narrative page inside the family tree (js/ui/family-story.js draws it). The
// words, figures and places are all part of the private tree file (family/tree.json, `story`), never
// of this public repo: this file only knows the shapes. Pure.
//
//   story: { title, intro, work?: Work, chapters: [Chapter], joints?: { title, steps: [Step] },
//            next?: { title, items: [{ title, text }] } }
//   Chapter: { nav, years, title, body: [Text], below?: true (told underground), people?: [id],
//              figure?: Figure, then?: [{ year, text, ages: [Person + age] }], sources?: [text] }
//   Work: { title, lanes: [text], below: the first lane that is underground, note?,
//           jobs: [{ year, name, job, lane, chapter?, unsure?: true (dashed on to the next) }] }
//   Step: { title, text, open?: true (a hollow dot), dashed?: true (the line down from it) }
//   Person: { name, id? }, where an id makes the name open that person on the tree
//   Text: may name someone as [label](id), for the same, and cite a source as [@id] (js/cites.js).
//   A chapter that cites anything lists its references under the account, in place of `sources`.
//   Figure: { kind, title, caption?, … }:
//     map     { w, h, centre: { x, y, name }, rings: [{ r, label }], border?: { d, fill, label, x, y },
//               places: [{ x, y, name, note, dx, dy, anchor? }], away: [{ y, name, note, d }] }
//     table   { cols: [text], rows: [{ cells: [text], id?, line?: true }] }
//     steps   { steps: [Step] }
//     houses  { count, marked: [index], groups: [Group] }
//     bars    { rows: [{ label, value, alt?: true } | { note }] }
//     ages    { years: [text, text], people: [Person + at: [{ age, text }, { age, text }]] }
//     couples { left, right, couples: [{ year, a: Person + dates, b: Person + dates }] }
//     groups  { groups: [Group] }
//   Group: { title, rows: [{ text, line?: true }], dashed?: true }

const str = (v) => typeof v === 'string';
const text = (v) => str(v) && v.trim() !== '';
const obj = (v) => v != null && typeof v === 'object' && !Array.isArray(v);
const list = (v, ok) => Array.isArray(v) && v.every(ok);
const maybe = (v, ok) => v == null || ok(v);
const num = (v) => Number.isFinite(v);

const step = (s) => obj(s) && text(s.title) && maybe(s.text, str);
const person = (p) => obj(p) && text(p.name);
const group = (g) => obj(g) && text(g.title) && list(g.rows, (r) => obj(r) && text(r.text));
const FIGURES = {
  map: (f) => num(f.w) && num(f.h) && obj(f.centre) && num(f.centre.x) && num(f.centre.y) && text(f.centre.name)
    && maybe(f.rings, (v) => list(v, (r) => obj(r) && num(r.r) && text(r.label)))
    && maybe(f.border, (b) => obj(b) && str(b.d) && str(b.fill) && str(b.label) && num(b.x) && num(b.y))
    && list(f.places, (p) => person(p) && num(p.x) && num(p.y) && num(p.dx) && num(p.dy))
    && maybe(f.away, (v) => list(v, (a) => person(a) && num(a.y) && str(a.d))),
  table: (f) => list(f.cols, str) && list(f.rows, (r) => obj(r) && list(r.cells, str) && r.cells.length === f.cols.length),
  steps: (f) => list(f.steps, step),
  houses: (f) => Number.isInteger(f.count) && f.count > 0 && f.count <= 500 && list(f.marked, Number.isInteger) && list(f.groups, group),
  bars: (f) => list(f.rows, (r) => obj(r) && (text(r.note) || (text(r.label) && num(r.value) && r.value >= 0))),
  ages: (f) => list(f.years, str) && list(f.people, (p) => person(p) && list(p.at, (a) => obj(a) && str(a.age) && str(a.text)) && p.at.length === f.years.length),
  couples: (f) => str(f.left) && str(f.right) && list(f.couples, (c) => obj(c) && str(c.year) && person(c.a) && person(c.b)),
  groups: (f) => list(f.groups, group),
};

const LINK = /\[([^\]]+)\]\(([^)\s]+)\)/g;

// 'Ada married [Ben](ben).' as ['Ada married ', { label: 'Ben', id: 'ben' }, '.'].
export function storyText(s) {
  const out = []; let at = 0;
  for (const m of String(s).matchAll(LINK)) {
    if (m.index > at) out.push(s.slice(at, m.index));
    out.push({ label: m[1], id: m[2] });
    at = m.index + m[0].length;
  }
  if (at < s.length) out.push(s.slice(at));
  return out;
}

// A copy with every mention of someone who isn't on the tree left as plain words. `lost` collects them.
function mend(v, people, lost) {
  if (str(v)) return v.replace(LINK, (all, label, id) => { if (people[id]) return all; lost.push(id); return label; });
  if (Array.isArray(v)) return v.map((x) => mend(x, people, lost));
  if (!obj(v)) return v;
  const out = {};
  for (const [k, x] of Object.entries(v)) {
    if (k === 'id' && str(x)) { if (people[x]) out.id = x; else lost.push(x); } else if (k === 'people' && Array.isArray(x) && x.every(str)) {
      out.people = x.filter((id) => people[id] || (lost.push(id), false));
    } else out[k] = mend(x, people, lost);
  }
  return out;
}

// The first thing wrong with the story, in words, or null when it's sound (or there isn't one).
export function storyProblem(story, people) {
  if (story == null) return null;
  if (!obj(story) || !text(story.title) || !maybe(story.intro, str)) return 'the story needs a title, and any intro as text';
  if (!Array.isArray(story.chapters) || !story.chapters.length) return 'the story needs chapters';
  for (const [i, c] of story.chapters.entries()) {
    const at = `the story's chapter ${i + 1}`;
    if (!obj(c) || !text(c.nav) || !str(c.years) || !text(c.title) || !list(c.body, str)) return `${at} needs a nav, years, a title and a body of paragraphs`;
    if (!maybe(c.people, (v) => list(v, str)) || !maybe(c.sources, (v) => list(v, str))) return `${at}'s people and sources are lists of text`;
    if (!maybe(c.then, (v) => list(v, (e) => obj(e) && text(e.year) && str(e.text) && maybe(e.ages, (a) => list(a, (p) => person(p) && text(p.age)))))) return `${at}'s events each need a year, text, and ages with a name and an age`;
    if (c.figure != null && !(obj(c.figure) && text(c.figure.title) && Object.hasOwn(FIGURES, c.figure.kind) && FIGURES[c.figure.kind](c.figure))) return `${at}'s figure (${c.figure?.kind}) isn't one the app can draw`;
  }
  const w = story.work;
  if (w != null && !(obj(w) && text(w.title) && list(w.lanes, str) && Number.isInteger(w.below) && w.below > 0 && w.below < w.lanes.length
    && list(w.jobs, (j) => obj(j) && text(j.year) && text(j.name) && text(j.job) && Number.isInteger(j.lane) && j.lane >= 0 && j.lane < w.lanes.length
      && maybe(j.chapter, (n) => Number.isInteger(n) && n >= 0 && n < story.chapters.length)) && w.jobs.length > 1)) return 'the story\'s work needs a title, lanes, the first lane below ground, and jobs that each have a year, name, job and lane';
  if (story.joints != null && !(obj(story.joints) && text(story.joints.title) && list(story.joints.steps, step))) return 'the story\'s joints need a title and steps';
  if (story.next != null && !(obj(story.next) && text(story.next.title) && list(story.next.items, step))) return 'the story\'s next needs a title and items';
  const lost = [];
  mend(story, people, lost);
  return lost.length ? `the story names "${lost[0]}", who isn't one of the people` : null;
}

// What the app shows: names of people who have gone from the tree become plain words, and a story it
// can't draw is left out, so neither ever hides the tree. Returns { story, fixes }.
export function tidyStory(story, people) {
  if (story == null) return { story, fixes: [] };
  const lost = [];
  const mended = mend(story, people, lost);
  const problem = storyProblem(mended, people);
  if (problem) return { story: undefined, fixes: [`the story was left out: ${problem}`] };
  return lost.length ? { story: mended, fixes: lost.map((id) => `the story named "${id}", who isn't one of the people`) } : { story, fixes: [] };
}

// The chapter that tells this person's part, or -1.
export const chapterOf = (story, id) => (story?.chapters ?? []).findIndex((c) => c.people?.includes(id));

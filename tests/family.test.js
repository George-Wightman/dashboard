import { test } from 'node:test';
import assert from 'node:assert/strict';
import { familyProblem, validFamily, tidyFamily, ancestors, parentsOf, childrenOf, findPeople, familyCounts, generationName } from '../js/family.js';
import { readFamily, writeFamily, familyLines } from '../claude/family.js';

// Invented people: Ada, her parents Ben and Cora, Ben's sister Dot, and Ben's parents Eli and Fay.
function tree() {
  return {
    v: 1, updated: '2026-12-20T10:00:00Z', root: 'ada',
    people: {
      ada: { name: 'Ada Example', dates: 'b. 1990', status: 'living', parents: ['ben', 'cora'] },
      ben: { name: 'Ben Example', dates: '1950 – 2010', status: 'confirmed', parents: ['eli', 'fay'], siblings: ['dot'],
        link: { grade: 'confirmed', why: 'Two records agree.' },
        events: [{ year: '1950', text: 'Born', source: 'Birth index', conf: 'confirmed' }] },
      dot: { name: 'Dot Example', dates: 'b. 1952', status: 'probable' },
      cora: { name: 'Cora Sample', dates: 'b. 1955', status: 'confirmed' },
      eli: { name: 'Eli Example', dates: 'c. 1920', status: 'possible', war: ['Served in the navy.'] },
      fay: { name: 'Fay Élan', dates: 'c. 1922', status: 'open' },
    },
    essays: [{ id: 'how', title: 'How we know', body: ['One.', 'Two.'] }],
    context: [{ year: 1950, text: 'Something national happened' }],
  };
}

const fakeFiles = () => {
  const files = new Map();
  return { files, async read(p) { return files.has(p) ? { text: files.get(p) } : null; }, async write(p, text) { files.set(p, text); } };
};

test('a sound tree passes; each fault is named', () => {
  assert.equal(familyProblem(tree()), null);
  const t = (f) => { const d = tree(); f(d); return familyProblem(d); };
  assert.match(t((d) => { d.v = 2; }), /v1/);
  assert.match(t((d) => { d.root = 'zed'; }), /root "zed"/);
  assert.match(t((d) => { d.people.ben.status = 'sure'; }), /ben's status/);
  assert.match(t((d) => { d.people.ben.parents = ['eli', 'nobody']; }), /"nobody"/);
  assert.match(t((d) => { d.people.ben.events[0].year = 'c1950'; }), /ben's event 1/);
  assert.match(t((d) => { d.people.ben.events[0].conf = 'sure'; }), /ben's event 1/);
  assert.match(t((d) => { d.context[0].year = '1950'; }), /context/);
  assert.match(t((d) => { d.people.ben.link = { grade: 'x' }; }), /link/);
  assert.equal(t((d) => { d.research = { open: [{ text: 'Who was Eli\'s father?', people: ['eli'], next: 'The 1921 census' }], recent: [{ date: '2026-12-20', text: 'Found Fay' }] }; }), null);
  assert.match(t((d) => { d.research = { open: [{ text: 'x', people: ['zed'] }] }; }), /open question 1 names "zed"/);
  assert.equal(t((d) => { d.research = { open: [{ q: 'Who?', text: 'Why it matters' }], recent: [{ t: 'Found', date: '20 Dec 2026', text: 'x' }] }; }), null);
  assert.match(t((d) => { d.research = { recent: [{ t: 3, text: 'x' }] }; }), /recent find 1/);
  // An event with no grade is fine; a made-up grade isn't.
  assert.equal(t((d) => { delete d.people.ben.events[0].conf; }), null);
  assert.equal(validFamily(null), false);
});

test('ancestors, parents, children and names', () => {
  const d = tree();
  assert.deepEqual([...ancestors(d).entries()], [['ben', 1], ['cora', 1], ['eli', 2], ['fay', 2]]);
  assert.deepEqual(parentsOf(d, 'dot'), ['eli', 'fay']);
  assert.deepEqual(childrenOf(d, 'eli').sort(), ['ben', 'dot']);
  assert.deepEqual(findPeople(d, 'example'), ['ada', 'ben', 'dot', 'eli']);
  assert.deepEqual(findPeople(d, 'elan'), ['fay']);
  assert.deepEqual(familyCounts(d), { people: 6, status: { living: 1, open: 1, confirmed: 2, probable: 1, possible: 1 }, events: 1, generations: 2 });
  assert.equal(generationName(4), '2× great-grandparent');
});

test('family-write saves a sound tree, refuses a bad one, and family reads it', async () => {
  const f = fakeFiles();
  assert.match(familyLines(await readFamily(f)).join('\n'), /no family tree yet/);
  assert.match(await writeFamily(f, JSON.stringify(tree())), /6 people, 1 events, 2 generations \(new\)/);
  const bad = tree(); bad.people.ada.name = '';
  await assert.rejects(writeFamily(f, JSON.stringify(bad)), /ada has no name.*Nothing was saved/);
  const slip = tree(); slip.people.ben.siblings = ['dot', 'ghost'];
  assert.match(await writeFamily(f, JSON.stringify(slip)), /the app will skip these.*"ghost"/s);
  assert.match(familyLines(await readFamily(f)).join('\n'), /small faults.*"ghost"/);
  await writeFamily(f, JSON.stringify(tree()));
  await assert.rejects(writeFamily(f, 'nope'), /needs a JSON file/);
  const doc = await readFamily(f);
  assert.match(familyLines(doc).join('\n'), /6 people, 2 generations above Ada Example, 1 timeline events/);
  const ben = familyLines(doc, 'ben example').join('\n');
  assert.match(ben, /Ben Example \(ben\) · 1950 – 2010 · confirmed · parent/);
  assert.match(ben, /Children on the tree: Ada Example \(ada\)/);
  assert.match(ben, /1950 Born \(Birth index; confirmed\)/);
  assert.match(familyLines(doc, 'example').join('\n'), /4 people match/);
  assert.match(familyLines(doc, 'zzz').join('\n'), /No one on the tree/);
});

import { lineInfo, lineGrade, weakestJoint, relation, chainText, layoutTree, CARD } from '../js/family.js';

test('who is who: relations, line grades and the weakest joint', () => {
  const d = tree();
  d.people.ada.link = { grade: 'confirmed', why: 'x' };
  d.people.ben.link = { grade: 'probable', why: 'y' };
  const info = lineInfo(d);
  assert.equal(relation(info, 'ada'), 'You');
  assert.equal(relation(info, 'ben'), 'Your father');
  assert.equal(relation(info, 'cora'), 'Your mother');
  assert.equal(relation(info, 'fay'), 'Your paternal grandmother');
  assert.equal(relation(info, 'dot'), 'Sibling of your father');
  assert.equal(chainText(info, 'eli'), 'Your father’s father');
  assert.equal(lineGrade(d, info, 'ben'), 'confirmed');
  assert.equal(lineGrade(d, info, 'eli'), 'probable');
  assert.equal(lineGrade(d, info, 'dot'), null);
  assert.equal(weakestJoint(d, info, 'eli'), 'ben');
});

test('the chart: parents above their child, siblings beside, nothing hidden drawn', () => {
  const d = tree();
  const shut = layoutTree(d, new Set(), new Set());
  assert.deepEqual(Object.keys(shut.T).sort(), ['n:ada', 'p:ada']);
  const open = layoutTree(d, new Set(['ada', 'ben']), new Set(['ben']));
  const { T, E, S, maxD } = open;
  assert.equal(maxD, 2);
  assert.equal(T['n:eli'].y, -2 * CARD.ROW);
  assert.ok(T['n:eli'].x < T['n:fay'].x);
  // Ben sits centred under his parents; his sister to his right.
  assert.equal(T['n:ben'].x + CARD.NW / 2, (T['n:eli'].x + T['n:fay'].x) / 2 + CARD.NW / 2);
  assert.equal(T['n:dot'].sib, true);
  assert.ok(T['n:dot'].x > T['n:ben'].x);
  assert.deepEqual(E, { ada: ['ben', 'cora'], ben: ['eli', 'fay'] });
  assert.deepEqual(S, { ben: ['dot'] });
  // No card overlaps another on its row.
  const row = Object.values(T).filter((t) => t.kind === 'n' && t.y === T['n:ben'].y).sort((a, b) => a.x - b.x);
  for (let i = 1; i < row.length; i++) assert.ok(row[i].x >= row[i - 1].x + (row[i - 1].sib ? CARD.SW : CARD.NW));
});

test('small faults are mended in a copy, so one slip never hides the tree', () => {
  const d = tree();
  d.people.ben.siblings = ['dot', 'gone'];
  d.people.ben.events[0].conf = 'sure';
  d.research = { open: [{ q: 'Who?', text: 'x', people: ['eli', 'renamed'] }], recent: [{ text: 'y', people: ['nobody'] }] };
  assert.match(familyProblem(d), /"gone"/);
  const { doc, fixes } = tidyFamily(d);
  assert.equal(fixes.length, 4);
  assert.equal(familyProblem(doc), null);
  assert.deepEqual(doc.people.ben.siblings, ['dot']);
  assert.equal(doc.people.ben.events[0].conf, undefined);
  assert.deepEqual(doc.research.open[0].people, ['eli']);
  assert.ok(validFamily(d));
  assert.deepEqual(d.people.ben.siblings, ['dot', 'gone'], 'the original is untouched');
  const sound = tree();
  assert.equal(tidyFamily(sound).doc, sound);
  // A missing root or a person with no name can't be mended.
  assert.equal(validFamily({ ...tree(), root: 'zed' }), false);
});

import { familyStats } from '../js/family.js';

test('stats: counts, grades, generations and where the record stops', () => {
  const doc = tree();
  doc.people.ada.link = { grade: 'certain', why: 'Known.' };
  const s = familyStats(doc);
  assert.equal(s.people, 6);
  assert.equal(s.direct, 4);
  assert.equal(s.relatives, 1);
  assert.equal(s.generations, 2);
  assert.equal(s.eventCount, 1);
  assert.deepEqual(s.joints, { certain: 1, confirmed: 1, probable: 0, possible: 0, open: 0, ungraded: 0 });
  assert.deepEqual(s.line, { certain: 2, confirmed: 2, probable: 0, possible: 0, open: 0 });
  assert.deepEqual(s.byGen.map((r) => [r.g, r.found, r.slots]), [[1, 2, 2], [2, 2, 4]]);
  // Cora has no parents, Eli and Fay neither: three line ends, nearest first.
  assert.deepEqual(s.ends.map((e) => [e.id, e.gen, e.found]), [['cora', 1, 0], ['eli', 2, 0], ['fay', 2, 0]]);
  assert.deepEqual(s.gaps.events, ['cora', 'eli', 'fay']);
  assert.equal(s.lineGen, 2);
  assert.deepEqual(s.lines.map((l) => [l.id, l.above, l.back]), [['eli', 0, 2], ['fay', 0, 2]]);
});

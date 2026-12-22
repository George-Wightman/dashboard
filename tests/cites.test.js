import { test } from 'node:test';
import assert from 'node:assert/strict';
import { citeParts, citedIn, mapCites, sourceProblem } from '../js/cites.js';
import { familyProblem, tidyFamily } from '../js/family.js';
import { personLines } from '../claude/family.js';

// Invented people and sources.
const sources = {
  cen: { cite: '1851 Census', ref: 'Census of Exampleshire, 1851.', url: 'https://example.org/1851' },
  mem: { cite: 'A. Example, personal communication', ref: 'Example, A. Personal communication.' },
};
const tree = () => ({
  v: 1, root: 'ada', sources,
  people: {
    ada: { name: 'Ada Example', status: 'living', parents: ['ben'], link: { grade: 'probable', why: 'She said so [@mem].' } },
    ben: { name: 'Ben Example', status: 'confirmed', life: 'He farmed [@cen; @mem]. Then he stopped.', extra: ['He had a dog.'],
      events: [{ year: '1851', text: 'Farmer', source: '1851 census', conf: 'confirmed', refs: ['cen'] }] },
  },
  story: { title: 'The Examples', chapters: [{ nav: 'Ben', years: '1851', title: 'Ben farms', body: ['[Ben](ben) had a farm [@cen].'] }] },
});

test('markers split out of the text, and names beside them are left alone', () => {
  assert.deepEqual(citeParts('[Ben](ben) farmed [@cen; @mem]. Then'), ['[Ben](ben) farmed ', { refs: ['cen', 'mem'] }, '. Then']);
  assert.deepEqual(citeParts('No sources.'), ['No sources.']);
  assert.deepEqual(citeParts(undefined), []);
  assert.deepEqual(citedIn(tree().people.ben), ['cen', 'mem']);
});

test('a marker with nothing left goes, with the space before it', () => {
  const t = mapCites({ a: 'He farmed [@cen; @x]. Then [@x].', refs: ['x'] }, (l) => l.filter((id) => id !== 'x'));
  assert.deepEqual(t, { a: 'He farmed [@cen]. Then.', refs: [] });
});

test('a sound tree passes untouched; each fault is named and mended', () => {
  const d = tree();
  assert.equal(familyProblem(d), null);
  assert.equal(tidyFamily(d).doc, d);
  d.people.ben.life = 'He farmed [@gone].';
  d.people.ben.events[0].refs = ['gone'];
  d.story.chapters[0].body = ['A farm [@cen; @lost].'];
  assert.match(familyProblem(d), /ben cites "gone"/);
  const { doc, fixes } = tidyFamily(d);
  assert.equal(familyProblem(doc), null);
  assert.equal(doc.people.ben.life, 'He farmed.');
  assert.deepEqual(doc.people.ben.events[0].refs, []);
  assert.equal(doc.story.chapters[0].body[0], 'A farm [@cen].');
  assert.equal(fixes.length, 2);
  assert.equal(d.people.ben.life, 'He farmed [@gone].', 'the original is untouched');
});

test('a tree with markers and no sources loses the markers, never the tree', () => {
  const d = tree(); delete d.sources;
  const { doc } = tidyFamily(d);
  assert.equal(familyProblem(doc), null);
  assert.equal(doc.people.ben.life, 'He farmed. Then he stopped.');
});

test('only a web address can be a link; the source stays without it', () => {
  assert.match(sourceProblem({ cite: 'A', ref: 'B', url: 'javascript:alert(1)' }), /web address/);
  assert.match(sourceProblem({ cite: 'A' }), /cite and a ref/);
  const d = tree(); d.sources = { ...sources, cen: { ...sources.cen, url: 'javascript:alert(1)' } };
  const { doc } = tidyFamily(d);
  assert.deepEqual(doc.sources.cen, { cite: sources.cen.cite, ref: sources.cen.ref });
  assert.equal(doc.people.ben.life, tree().people.ben.life);
});

test('Claude reads a citation as words', () => {
  const t = personLines(tree(), 'ben').join('\n');
  assert.match(t, /He farmed \(1851 Census; A\. Example, personal communication\)\./);
  assert.doesNotMatch(t, /\[@/);
});

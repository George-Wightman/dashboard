import { test } from 'node:test';
import assert from 'node:assert/strict';
import { storyProblem, tidyStory, storyText, chapterOf } from '../js/family-story.js';
import { familyProblem, tidyFamily, validFamily } from '../js/family.js';

// Invented people and places.
const people = {
  ada: { name: 'Ada Example', status: 'living', parents: ['ben'] },
  ben: { name: 'Ben Example', status: 'confirmed' },
};
const story = () => ({
  title: 'The Example line', intro: 'Two generations.',
  work: { title: 'What they did', lanes: ['On the land', 'Underground'], below: 1, note: 'A note.',
    jobs: [{ year: '1900', name: 'Ben', job: 'farmer', lane: 0, chapter: 0, unsure: true }, { year: '1930', name: 'Ada', job: 'miner', lane: 1 }] },
  chapters: [
    { nav: 'Ben', years: '1900 to 1950', title: 'Ben farms', body: ['[Ben](ben) had a farm.'], people: ['ben'],
      figure: { kind: 'bars', title: 'Sheep', rows: [{ label: '1900', value: 3 }, { note: 'A hard winter' }, { label: '1910', value: 1, alt: true }] },
      then: [{ year: '1914', text: 'War.', ages: [{ name: 'Ben', id: 'ben', age: 'about 14' }] }], sources: ['A census'] },
    { nav: 'Ada', years: '1930', title: 'Ada digs', body: ['Down she went.'], below: true, people: ['ada'] },
  ],
  joints: { title: 'How sure', steps: [{ title: 'Ada to Ben', text: 'Probable.', open: true, dashed: true }] },
  next: { title: 'Next', items: [{ title: 'Before 1900', text: 'Look up [Ben](ben).' }] },
});

test('a sound story passes, and no story is fine', () => {
  assert.equal(storyProblem(story(), people), null);
  assert.equal(storyProblem(undefined, people), null);
  const doc = { v: 1, root: 'ada', people, story: story() };
  assert.equal(familyProblem(doc), null);
  assert.equal(tidyFamily(doc).doc, doc);
});

test('each fault in a story is named', () => {
  const t = (f) => { const s = story(); f(s); return storyProblem(s, people); };
  assert.match(t((s) => { s.title = ''; }), /title/);
  assert.match(t((s) => { s.chapters = []; }), /chapters/);
  assert.match(t((s) => { delete s.chapters[1].body; }), /chapter 2/);
  assert.match(t((s) => { s.chapters[0].figure.kind = 'pie'; }), /figure \(pie\)/);
  assert.match(t((s) => { s.chapters[0].figure.kind = 'toString'; }), /figure/);
  assert.match(t((s) => { s.chapters[0].figure.rows[0].value = 'three'; }), /figure \(bars\)/);
  assert.match(t((s) => { s.chapters[0].then[0].ages[0].age = 14; }), /events/);
  assert.match(t((s) => { s.work.jobs[0].lane = 5; }), /work/);
  assert.match(t((s) => { s.work.jobs[0].chapter = 9; }), /work/);
  assert.match(t((s) => { s.joints.steps = [{}]; }), /joints/);
  assert.match(t((s) => { s.chapters[0].body[0] = '[Zed](zed)'; }), /"zed"/);
  assert.match(t((s) => { s.chapters[0].then[0].ages[0].id = 'zed'; }), /"zed"/);
});

test('someone gone from the tree becomes plain words; a broken story never hides the tree', () => {
  const s = story();
  s.chapters[0].body = ['[Zed](zed) and [Ben](ben).'];
  s.chapters[0].people = ['zed', 'ben'];
  s.chapters[0].then[0].ages[0].id = 'zed';
  const { story: mended, fixes } = tidyStory(s, people);
  assert.equal(fixes.length, 3);
  assert.equal(mended.chapters[0].body[0], 'Zed and [Ben](ben).');
  assert.deepEqual(mended.chapters[0].people, ['ben']);
  assert.equal('id' in mended.chapters[0].then[0].ages[0], false);
  assert.equal(storyProblem(mended, people), null);

  const doc = { v: 1, root: 'ada', people, story: { title: 'No chapters' } };
  assert.match(familyProblem(doc), /story/);
  assert.equal(validFamily(doc), true);
  const tidy = tidyFamily(doc);
  assert.equal(tidy.doc.story, undefined);
  assert.match(tidy.fixes[0], /story was left out/);
});

test('names in the text, and the chapter someone is in', () => {
  assert.deepEqual(storyText('Ada, [Ben](ben).'), ['Ada, ', { label: 'Ben', id: 'ben' }, '.']);
  assert.deepEqual(storyText('Plain (words) [here].'), ['Plain (words) [here].']);
  assert.equal(chapterOf(story(), 'ada'), 1);
  assert.equal(chapterOf(story(), 'zed'), -1);
  assert.equal(chapterOf(undefined, 'ada'), -1);
});

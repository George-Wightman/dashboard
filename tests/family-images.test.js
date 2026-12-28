import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { imagesOf, fetchImage, createImageLoader } from '../js/family-images.js';
import { familyProblem, tidyFamily, validFamily } from '../js/family.js';
import { personLines, familyLines } from '../claude/family.js';

// Invented people and pictures.
const tree = () => ({
  v: 1, root: 'ada',
  people: { ada: { name: 'Ada Example', status: 'living', parents: ['ben'] }, ben: { name: 'Ben Example', status: 'confirmed' } },
  images: [
    { file: 'mill-lane.jpg', kind: 'place', title: 'Mill Lane', people: ['ben'] },
    { file: 'register-1851.jpg', thumb: 'register-1851-t.jpg', kind: 'document', title: 'The register', text: 'Ben is on line 3.', credit: 'Public domain', url: 'https://example.org/1851', people: ['ben', 'ada'] },
  ],
});

test('a sound list passes; each fault is named', () => {
  assert.equal(familyProblem(tree()), null);
  const t = (f) => { const d = tree(); f(d.images[0], d); return familyProblem(d); };
  assert.match(t((im) => { im.file = '../data.json'; }), /picture 1 has a file/);
  assert.match(t((im) => { im.thumb = 'https://example.org/x.jpg'; }), /picture 1 has a thumb/);
  assert.match(t((im) => { im.kind = 'video'; }), /kind "video"/);
  assert.match(t((im) => { im.title = ' '; }), /no title/);
  assert.match(t((im) => { im.url = 'javascript:alert(1)'; }), /url/);
  assert.match(t((im) => { im.people = []; }), /no people/);
  assert.match(t((im) => { im.people = ['toString']; }), /"toString"/);
  assert.match(t((im, d) => { d.images = {}; }), /list/);
});

test('a bad picture never hides the tree: someone gone is dropped from it, and one with nobody left goes', () => {
  const d = tree();
  d.images[0].people = ['zed'];
  d.images[1].people = ['zed', 'ben'];
  d.images.push(null);
  const { doc, fixes } = tidyFamily(d);
  assert.equal(fixes.length, 3);
  assert.deepEqual(doc.images.map((im) => [im.file, im.people]), [['register-1851.jpg', ['ben']]]);
  assert.equal(validFamily(d), true);
  assert.equal(validFamily({ ...tree(), images: 'none' }), true);
});

test('someone\'s pictures, documents before places, for the app and for Claude', () => {
  assert.deepEqual(imagesOf(tree(), 'ben').map((im) => im.kind), ['document', 'place']);
  assert.deepEqual(imagesOf(tree(), 'ada').map((im) => im.title), ['The register']);
  assert.deepEqual(imagesOf({ people: {} }, 'ada'), []);
  assert.ok(personLines(tree(), 'ben').includes('Picture (document): The register. Ben is on line 3. [family/images/register-1851.jpg]'));
  assert.match(familyLines(tree()).join('\n'), /Pictures: 2/);
});

test('a picture is asked for with the key, from the private repo', async () => {
  let asked;
  const fetch = async (url, init) => { asked = { url, init }; return new Response(new Uint8Array([1, 2, 3])); };
  const blob = await fetchImage({ token: 'k', repo: 'me/sync', file: 'a.png', fetch });
  assert.equal(asked.url, 'https://api.github.com/repos/me/sync/contents/family/images/a.png');
  assert.equal(asked.init.headers.Authorization, 'Bearer k');
  assert.match(asked.init.headers.Accept, /raw/);
  assert.deepEqual([blob.type, blob.size], ['image/png', 3]);
  await assert.rejects(fetchImage({ token: 'k', repo: 'me/sync', file: 'a.png', fetch: async () => new Response('', { status: 404 }) }), /404/);
});

test('a picture downloads once, is kept, and a failure is tried again', async () => {
  const store = new Map(); let gets = 0; let up = false;
  const make = (kept) => createImageLoader({ kept, toUrl: (b) => `blob:${b}`, get: async (f) => { gets += 1; if (!up) throw new Error('offline'); return f; } });
  const kept = { get: async (f) => store.get(f), put: async (f, b) => { store.set(f, b); } };
  const load = make(kept);
  await assert.rejects(load('a.jpg'), /offline/);
  up = true;
  assert.deepEqual(await Promise.all([load('a.jpg'), load('a.jpg')]), ['blob:a.jpg', 'blob:a.jpg']);
  assert.equal(gets, 2);
  up = false; // the next visit, offline
  assert.equal(await make(kept)('a.jpg'), 'blob:a.jpg');
  up = true; // a private window, which keeps nothing
  const none = async () => { throw new Error('no IndexedDB'); };
  assert.equal(await make({ get: none, put: none })('b.jpg'), 'blob:b.jpg');
});

test('both modules ship in the offline release', () => {
  const sw = readFileSync(new URL('../sw.js', import.meta.url), 'utf8');
  for (const f of ['js/family-images.js', 'js/ui/family-images.js']) assert.ok(sw.includes(`'${f}'`), f);
});

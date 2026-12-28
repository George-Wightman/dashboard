// The family tree for Claude (js/family.js): reading it, one person in full, and saving a new copy.
// The tree is researched in its own Claude project, which keeps the file whole and writes it back
// whole with `family-write`; there is no merge, because only that project ever changes it.

import { IMAGE_DIR, imagesOf } from '../js/family-images.js';
import { FAMILY_PATH, familyProblem, tidyFamily, familyCounts, findPeople, ancestors, parentsOf, childrenOf, generationName } from '../js/family.js';

export async function readFamily(files) {
  const f = await files.read(FAMILY_PATH);
  if (!f) return null;
  let doc;
  try { doc = JSON.parse(f.text); } catch { throw new Error(`${FAMILY_PATH} in the sync repo isn't JSON`); }
  const { doc: tidy, fixes } = tidyFamily(doc);
  const problem = familyProblem(tidy);
  if (problem) throw new Error(`${FAMILY_PATH} in the sync repo is malformed: ${problem}`);
  if (fixes.length) tidy.fixes = fixes;
  return tidy;
}

const named = (doc, ids) => ids.map((id) => `${doc.people[id]?.name ?? id} (${id})`).join(', ');

// Citations read as (Census, 1851) here too.
const spelled = (doc, v) => JSON.parse(JSON.stringify(v).replace(/\[@([^\]]*)\]/g, (all, inner) => `(${inner.split(';').map((x) => JSON.stringify(doc.sources?.[x.trim().replace(/^@/, '')]?.cite ?? x.trim()).slice(1, -1)).join('; ')})`));

export function personLines(doc, id) {
  const p = spelled(doc, doc.people[id]);
  const gen = ancestors(doc).get(id);
  const out = [`${p.name} (${id}) · ${p.dates || 'no dates'} · ${p.status}${gen ? ` · ${generationName(gen)}` : ''}`];
  const par = parentsOf(doc, id);
  if (par.length) out.push(`Parents: ${named(doc, par)}`);
  if (p.siblings?.length) out.push(`Brothers and sisters: ${named(doc, p.siblings)}`);
  const kids = childrenOf(doc, id);
  if (kids.length) out.push(`Children on the tree: ${named(doc, kids)}`);
  if (p.link) out.push(`Link to parents: ${p.link.grade}. ${p.link.why}`);
  if (p.life) out.push(`Life: ${p.life}`);
  if (p.note) out.push(`Record: ${p.note}`);
  for (const x of p.extra ?? []) out.push(`Also: ${x}`);
  for (const x of p.war ?? []) out.push(`War: ${x}`);
  for (const x of p.role ?? []) out.push(`Role: ${x}`);
  for (const im of imagesOf(doc, id)) out.push(`Picture (${im.kind}): ${im.title}${im.text ? `. ${im.text}` : ''} [${IMAGE_DIR}/${im.file}]`);
  if (p.events?.length) {
    out.push('Timeline:');
    for (const e of p.events) out.push(`  ${e.year} ${e.text} (${e.source}; ${e.conf})`);
  }
  return out;
}

// No words: the tree in numbers. Words: the one person they name in full, or the people they match.
export function familyLines(doc, words = '') {
  if (!doc) return ['There is no family tree yet: the sync repo has no family/tree.json.'];
  const w = words.trim();
  if (w) {
    const ids = doc.people[w] ? [w] : findPeople(doc, w);
    if (!ids.length) return [`No one on the tree matches "${w}".`];
    if (ids.length === 1) return personLines(doc, ids[0]);
    return [`${ids.length} people match "${w}":`, ...ids.map((id) => `  ${doc.people[id].name} (${id}) · ${doc.people[id].dates || 'no dates'} · ${doc.people[id].status}`)];
  }
  const c = familyCounts(doc);
  return [
    `Family tree, updated ${String(doc.updated ?? '').slice(0, 10) || 'unknown'}: ${c.people} people, ${c.generations} generations above ${doc.people[doc.root].name}, ${c.events} timeline events`,
    `  ${Object.entries(c.status).map(([s, n]) => `${s} ${n}`).join(' · ')}`,
    `Essays: ${(doc.essays ?? []).map((e) => e.title).join(' · ') || 'none'}`,
    ...(doc.images?.length ? [`Pictures: ${doc.images.length} (files in ${IMAGE_DIR}/)`] : []),
    ...(doc.story ? [`Story: ${doc.story.title} (${doc.story.chapters.length} chapters)`] : []),
    ...(doc.research?.open?.length ? ['Still open (the Research panel):', ...doc.research.open.map((q, i) => `  ${i + 1}. ${[q.q, q.text].filter(Boolean).join(' ')}${q.next ? ` Next: ${q.next}` : ''}`)] : []),
    ...(doc.research?.recent?.length ? [`Latest find${doc.research.recent[0].date ? ` (${doc.research.recent[0].date})` : ''}: ${[doc.research.recent[0].t, doc.research.recent[0].text].filter(Boolean).join('. ')}`] : []),
    'Name someone (`family <words>` or `family <id>`) for everything on them.',
    ...(doc.fixes?.length ? [`The app skips these small faults (fix them in the next family-write): ${doc.fixes.join('; ')}`] : []),
  ];
}

// Replaces the tree with a local file, once it checks out. Returns what was saved in words.
export async function writeFamily(files, text) {
  let doc;
  try { doc = JSON.parse(text); } catch { throw new Error('family-write needs a JSON file'); }
  const { doc: tidy, fixes } = tidyFamily(doc);
  const problem = familyProblem(tidy);
  if (problem) throw new Error(`That file doesn't fit family/tree.json: ${problem}. Nothing was saved.`);
  const before = await readFamily(files).catch(() => null);
  doc.updated = new Date().toISOString();
  await files.write(FAMILY_PATH, `${JSON.stringify(doc)}\n`, 'family: update');
  const c = familyCounts(doc);
  const was = before ? ` (was ${familyCounts(before).people} people, ${familyCounts(before).events} events)` : ' (new)';
  const warn = fixes.length ? `\nSaved as written, but the app will skip these (fix them in the next write): ${fixes.join('; ')}` : '';
  return `Saved ${FAMILY_PATH}: ${c.people} people, ${c.events} events, ${c.generations} generations${was}${warn}`;
}

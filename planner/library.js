// George's standing routines into Hevy, for the planner's run (js/library.js). Each is sent once, and
// again only when Claude changes it, so what he edits in Hevy himself stays until then. They go in a
// folder of their own: planner/routines.js reuses any routine it finds in the "Dashboard" folder.
// Hevy's API deletes nothing, so an exercise or a routine is looked for by name before it's made. A
// failure is a sentence in `library-state` and never stops the planner.

import { libraryOf, libraryState, libraryBody, exerciseBody, byTitle } from '../js/library.js';
import { stableStringify } from '../js/doc.js';
import { HevyError, call, first, gone, hash, findFolder } from './routines.js';

export const LIBRARY_FOLDER = 'My routines';
const PAGES = 30;
const RETRY_MS = 30 * 60000;

const norm = (s) => String(s ?? '').trim().toLowerCase();
const pages = (r) => Math.max(0, Math.floor(Number(r?.page_count) || 0));

async function listTemplates(fetch, key) {
  const list = {};
  for (let page = 1, count = 1; page <= count && page <= PAGES; page++) {
    const r = await call(fetch, key, 'GET', `/exercise_templates?page=${page}&pageSize=100`);
    if (!Array.isArray(r?.exercise_templates)) throw new HevyError("Hevy's exercise list didn't make sense");
    for (const x of r.exercise_templates) {
      if (x && typeof x.id === 'string') list[x.id] = [String(x.title ?? ''), String(x.type ?? ''), String(x.primary_muscle_group ?? '')];
    }
    count = pages(r);
  }
  return list;
}

// A routine of this title already in the folder: one whose reply never reached the planner.
async function findRoutine(fetch, key, folderId, title, known) {
  for (let page = 1, count = 1; page <= count && page <= PAGES; page++) {
    const r = await call(fetch, key, 'GET', `/routines?page=${page}&pageSize=10`);
    const hit = (r?.routines ?? []).find((x) => x?.id != null && x.folder_id === folderId && norm(x.title) === norm(title) && !known.has(String(x.id)));
    if (hit) return String(hit.id);
    count = pages(r);
  }
  return null;
}

// One run. Returns the state as it now stands.
export async function syncLibrary({ fetch, key, store, now = () => new Date(), scrub = (s) => s }) {
  const prev = libraryState(store.doc());
  const wanted = Object.entries(libraryOf(store.doc())).map(([k, r]) => [k, r, hash(stableStringify(r))]);
  const todo = wanted.filter(([k, , sig]) => prev.byKey?.[k]?.hash !== sig);
  if (!todo.length) return prev;
  // While the same routines keep failing they're tried every half hour, not every run.
  const asked = hash(todo.map(([, , sig]) => sig).join());
  if (prev.lastError && prev.asked === asked && now().getTime() - Date.parse(prev.tried) < RETRY_MS) return prev;
  const state = { folderId: prev.folderId ?? null, byKey: structuredClone(prev.byKey ?? {}), made: { ...prev.made }, asked, tried: now().toISOString(), lastError: null };
  const problems = [];
  try {
    let templates = await listTemplates(fetch, key);
    let titles = byTitle(templates);
    let added = false;
    for (const ex of todo.flatMap(([, r]) => r.exercises)) {
      // `made` is every exercise this has asked Hevy for, so one Hevy is slow to list isn't made twice.
      if (!ex.make || titles.has(norm(ex.name)) || Object.hasOwn(state.made, norm(ex.name))) continue;
      try {
        const r = await call(fetch, key, 'POST', '/exercise_templates', exerciseBody(ex));
        state.made[norm(ex.name)] = typeof r?.id === 'string' ? r.id : '';
        added = true;
      } catch (e) {
        if (!e.status) throw e;
        problems.push(`Hevy wouldn't add the exercise ${ex.name} (${e.message})`);
      }
    }
    if (added) {
      templates = await listTemplates(fetch, key);
      titles = byTitle(templates);
      store.putGym('templates', { list: templates });
    }
    const idOf = (name) => titles.get(norm(name))?.[0] || state.made[norm(name)] || null;
    for (const [k, routine, sig] of todo) {
      const missing = routine.exercises.filter((ex) => !idOf(ex.name));
      if (missing.length) {
        problems.push(`${JSON.stringify(routine.title)} is waiting for ${missing.map((ex) => ex.name).join(', ')}, not in Hevy's exercise list`);
        continue;
      }
      let id = state.byKey[k]?.id ?? null;
      try {
        if (!id) {
          if (state.folderId == null) state.folderId = await findFolder(fetch, key, LIBRARY_FOLDER);
          id = await findRoutine(fetch, key, state.folderId, routine.title, new Set(Object.values(state.byKey).map((v) => v.id)));
        }
        if (id) {
          await call(fetch, key, 'PUT', `/routines/${encodeURIComponent(id)}`, libraryBody(routine, idOf));
        } else {
          const made = first((await call(fetch, key, 'POST', '/routines', libraryBody(routine, idOf, state.folderId)))?.routine);
          if (typeof made?.id !== 'string' && typeof made?.id !== 'number') throw new HevyError("Hevy's reply to a new routine didn't make sense");
          id = String(made.id);
        }
        state.byKey[k] = { id, hash: sig, at: now().toISOString() };
      } catch (e) {
        if (!e.status) throw e;
        if (gone(e)) delete state.byKey[k]; // deleted in the app: made afresh next time
        else if (!id) state.folderId = null; // the folder may be gone: looked up again next time
        problems.push(`Hevy wouldn't take the routine ${JSON.stringify(routine.title)} (${e.message})`);
      }
    }
  } catch (err) {
    problems.push(err instanceof HevyError ? err.message : `Putting routines into Hevy stopped: ${err?.message ?? err}`);
  }
  state.lastError = problems.length ? scrub(problems.join('; ')) : null;
  store.putGym('library-state', state, 'planner');
  return state;
}

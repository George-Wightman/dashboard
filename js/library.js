// Standing Hevy routines: ones George keeps and starts whenever he likes, such as every band exercise
// for the upper body, with no day and no task. Claude writes one when he asks for it (the `routine`
// op) into the `gym` record `library`; planner/library.js puts it into Hevy, making any exercise of
// its own Hevy doesn't have yet, and keeps what it did in `library-state`. Pure.

import { closestExercises } from './coach.js';

const norm = (s) => String(s ?? '').trim().toLowerCase();
const isInt = (n, lo, hi) => Number.isInteger(n) && n >= lo && n <= hi;
const live = (r) => (r && r.status === 'active' ? r : null);

export const LIBRARY_MAX = 30; // exercises in one routine
// Hevy's own words for an exercise made through its API, by what its set records.
export const MAKE_TYPES = Object.freeze(['weight_reps', 'reps_only', 'duration']);
export const MUSCLES = Object.freeze(['abdominals', 'shoulders', 'biceps', 'triceps', 'forearms', 'quadriceps', 'hamstrings', 'calves', 'glutes',
  'abductors', 'adductors', 'lats', 'upper_back', 'traps', 'lower_back', 'chest', 'cardio', 'neck', 'full_body', 'other']);
export const EQUIPMENT = Object.freeze(['none', 'barbell', 'dumbbell', 'kettlebell', 'machine', 'plate', 'resistance_band', 'suspension', 'other']);

export const libraryOf = (doc) => live(doc?.gym?.library)?.routines ?? {};
export const libraryState = (doc) => live(doc?.gym?.['library-state']) ?? { folderId: null, byKey: {}, made: {}, tried: null, lastError: null };

// { title (lower case): [id, title, type] } from { id: [title, type, muscle] }.
export const byTitle = (templates) => new Map(Object.entries(templates ?? {}).map(([id, t]) => [norm(t?.[0]), [id, t[0], t[1]]]));

function checkMake(make, name) {
  if (!make || typeof make !== 'object' || Array.isArray(make)) throw new Error(`${name}: make is { type, muscle, other, equipment }`);
  if (!MAKE_TYPES.includes(make.type)) throw new Error(`${name}: make.type is one of ${MAKE_TYPES.join(', ')}`);
  if (!MUSCLES.includes(make.muscle)) throw new Error(`${name}: make.muscle is one of ${MUSCLES.join(', ')}`);
  const other = make.other ?? [];
  if (!Array.isArray(other) || other.some((m) => !MUSCLES.includes(m))) throw new Error(`${name}: make.other is a list from ${MUSCLES.join(', ')}`);
  const equipment = make.equipment ?? 'none';
  if (!EQUIPMENT.includes(equipment)) throw new Error(`${name}: make.equipment is one of ${EQUIPMENT.join(', ')}`);
  return { type: make.type, muscle: make.muscle, other: [...other], equipment };
}

function checkExercise(ex, i, titles, templates) {
  if (!ex || typeof ex !== 'object' || typeof ex.name !== 'string' || !ex.name.trim()) throw new Error(`Exercise ${i + 1} needs a name`);
  const hit = titles.get(norm(ex.name));
  const name = hit ? hit[1] : ex.name.trim();
  if (!hit && ex.make == null) {
    const near = closestExercises(name, templates);
    throw new Error(`"${name}" isn't one of Hevy's exercises — give it a make to add it.${near.length ? ` Closest: ${near.join(', ')}` : ''}`);
  }
  const make = ex.make != null ? checkMake(ex.make, name) : null;
  const type = hit ? hit[2] : make.type;
  const timed = type === 'duration';
  if (!isInt(ex.sets, 1, 10)) throw new Error(`${name}: sets is a whole number from 1 to 10`);
  const out = { name, sets: ex.sets };
  if (timed) {
    if (!isInt(ex.seconds, 1, 3600)) throw new Error(`${name}: it's timed, so give seconds`);
    out.seconds = ex.seconds;
  } else {
    const r = ex.repRange;
    if (!Array.isArray(r) || r.length !== 2 || !isInt(r[0], 1, 50) || !isInt(r[1], 1, 50) || r[0] >= r[1]) throw new Error(`${name}: repRange is [low, high], 1 to 50`);
    out.repRange = [...r];
  }
  if (ex.kg != null) {
    if (type === 'reps_only' || timed) throw new Error(`${name}: Hevy records no weight for it — leave out kg`);
    if (typeof ex.kg !== 'number' || !(ex.kg >= 0 && ex.kg <= 500)) throw new Error(`${name}: kg is a weight from 0 to 500`);
    out.kg = ex.kg;
  }
  if (ex.restSec != null) {
    if (!isInt(ex.restSec, 0, 600)) throw new Error(`${name}: restSec is 0 to 600 seconds`);
    out.restSec = ex.restSec;
  }
  if (ex.note != null) {
    if (typeof ex.note !== 'string' || ex.note.length > 300) throw new Error(`${name}: note is a sentence or two`);
    if (ex.note.trim()) out.note = ex.note.trim();
  }
  if (make) out.make = make;
  return out;
}

// A routine as Claude wrote it, checked and tidied. Throws a sentence.
export function checkRoutine(routine, templates) {
  if (!routine || typeof routine !== 'object' || Array.isArray(routine)) throw new Error('A routine is { title, note, exercises: [...] }');
  if (typeof routine.title !== 'string' || !routine.title.trim() || routine.title.length > 60) throw new Error('A routine needs a short title');
  if (routine.note != null && (typeof routine.note !== 'string' || routine.note.length > 600)) throw new Error("The routine's note is a few sentences");
  const list = routine.exercises;
  if (!Array.isArray(list) || !list.length || list.length > LIBRARY_MAX) throw new Error(`A routine has 1 to ${LIBRARY_MAX} exercises`);
  const titles = byTitle(templates);
  const exercises = list.map((ex, i) => checkExercise(ex, i, titles, templates));
  const seen = new Set();
  for (const ex of exercises) {
    if (seen.has(norm(ex.name))) throw new Error(`${ex.name} is in the routine twice`);
    seen.add(norm(ex.name));
  }
  return { title: routine.title.trim(), note: routine.note?.trim() ?? '', exercises };
}

// A new exercise as Hevy is sent it (POST /v1/exercise_templates).
export const exerciseBody = (ex) => ({
  exercise: { title: ex.name, exercise_type: ex.make.type, equipment_category: ex.make.equipment, muscle_group: ex.make.muscle, other_muscles: ex.make.other },
});

// The routine as Hevy is sent it (POST; PUT leaves out the folder). `idOf` gives an exercise's template id.
export const libraryBody = (routine, idOf, folderId) => ({
  routine: {
    title: routine.title,
    ...(folderId != null ? { folder_id: folderId } : {}),
    notes: routine.note,
    exercises: routine.exercises.map((ex) => ({
      exercise_template_id: idOf(ex.name),
      superset_id: null,
      rest_seconds: ex.restSec ?? null,
      notes: ex.note ?? '',
      sets: Array.from({ length: ex.sets }, () => ({
        type: 'normal',
        weight_kg: ex.kg ?? null,
        reps: null,
        distance_meters: null,
        duration_seconds: ex.seconds ?? null,
        custom_metric: null,
        rep_range: ex.repRange ? { start: ex.repRange[0], end: ex.repRange[1] } : null,
      })),
    })),
  },
});

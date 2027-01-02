process.env.TZ = 'Europe/London';

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { syncLibrary } from '../planner/library.js';
import { syncRoutines } from '../planner/routines.js';
import { libraryState } from '../js/library.js';
import { jobLines } from '../js/jobs.js';
import { runOp } from '../claude/ops.js';
import { READS } from '../claude/read.js';
import { at } from '../planner/time.js';
import { makeStore, clock } from './helpers.js';
import { FakeHevy, HEVY_KEY, TEMPLATES } from './gym-fakes.js';

const make = { type: 'weight_reps', muscle: 'upper_back', other: ['biceps'], equipment: 'resistance_band' };
const upper = () => ({ title: 'Upper band', note: 'Red is 11.', exercises: [
  { name: 'bench press (barbell)', sets: 2, repRange: [8, 12], kg: 27, restSec: 90, note: 'Purple.' },
  { name: 'Seated Row (Band)', sets: 1, repRange: [10, 15], kg: 27, make },
  { name: 'L-Sit Hold', sets: 1, seconds: 30 }] });

function setup() {
  const now = clock(at('2026-10-20', '08:00'));
  const store = makeStore({ now });
  store.putGym('templates', { list: TEMPLATES });
  const hevy = new FakeHevy();
  const sync = () => syncLibrary({ fetch: hevy.fetch, key: HEVY_KEY, store, now });
  const op = (routine = upper(), key = 'upper-band') => runOp(store, { op: 'routine', key, routine });
  const writes = () => hevy.writes.map(([m, p]) => `${m} ${p.replace('/v1', '')}`);
  return { now, store, hevy, sync, op, writes };
}

test('a routine is made in its own folder, with the exercise Hevy lacked added first', async () => {
  const { store, hevy, sync, op, writes } = setup();
  assert.match(op(), /Added the Hevy routine "Upper band" \[upper-band\] \(3 exercises\)/);
  await sync();
  assert.deepEqual(writes(), ['POST /exercise_templates', 'POST /routine_folders', 'POST /routines']);
  assert.deepEqual(hevy.writes[0][2], { exercise: { title: 'Seated Row (Band)', exercise_type: 'weight_reps',
    equipment_category: 'resistance_band', muscle_group: 'upper_back', other_muscles: ['biceps'] } });
  assert.equal(hevy.writes[1][2].routine_folder.title, 'My routines');
  const r = hevy.writes[2][2].routine;
  assert.equal(r.title, 'Upper band');
  assert.deepEqual(r.exercises.map((e) => e.exercise_template_id), ['BP', 'made-1', 'LS']);
  assert.equal(r.exercises[0].rest_seconds, 90);
  assert.deepEqual(r.exercises[0].sets[1], { type: 'normal', weight_kg: 27, reps: null, distance_meters: null, duration_seconds: null, custom_metric: null, rep_range: { start: 8, end: 12 } });
  assert.deepEqual([r.exercises[2].sets[0].duration_seconds, r.exercises[2].sets[0].rep_range], [30, null]);
  assert.equal(libraryState(store.doc()).lastError, null);
  assert.match(READS.gym(store.doc(), store.today()), /"Upper band" \[upper-band\]: 3 exercises · in Hevy since/);
  assert.equal(jobLines(store.doc(), new Date()).find((c) => c.name === 'Routines into Hevy').line, '1 of 1 in the My routines folder');
});

test('unchanged, Hevy is not asked anything; changed, it is one PUT without the folder', async () => {
  const { hevy, sync, op, writes } = setup();
  op();
  await sync();
  const calls = hevy.calls.length;
  await sync();
  assert.equal(hevy.calls.length, calls);
  const next = upper();
  next.exercises[0].kg = 40;
  assert.match(op(next), /^Changed/);
  await sync();
  assert.equal(writes().length, 4);
  assert.match(writes()[3], /^PUT \/routines\/rt-/);
  assert.equal('folder_id' in hevy.writes[3][2].routine, false);
});

test('a routine or an exercise whose reply was lost is found, not made twice', async () => {
  const { store, hevy, sync, op, writes } = setup();
  op();
  await sync();
  store.putGym('library-state', { folderId: null, byKey: {}, made: {}, asked: null, tried: null, lastError: null }, 'planner');
  await sync();
  assert.deepEqual(writes().slice(3).map((w) => w.split('/')[0].trim()), ['PUT']);
  assert.equal(hevy.routines.size, 1);
});

test('an exercise Hevy has made but not listed yet is used by the id it gave', async () => {
  const { store, hevy, sync, op } = setup();
  hevy.hideMade = true;
  op();
  await sync();
  assert.equal(hevy.writes[2][2].routine.exercises[1].exercise_template_id, 'made-1');
  assert.equal(libraryState(store.doc()).lastError, null);
});

test('a refusal is a sentence, tried again after half an hour and no sooner', async () => {
  const { now, store, hevy, sync, op, writes } = setup();
  hevy.refuseExercise = { status: 403, body: { error: 'exceeds-custom-exercise-limit' } };
  op();
  await sync();
  assert.match(libraryState(store.doc()).lastError, /wouldn't add the exercise Seated Row \(Band\).*exceeds-custom-exercise-limit/);
  assert.equal(hevy.routines.size, 0);
  const tries = writes().length;
  now.advance(10 * 60000);
  await sync();
  assert.equal(writes().length, tries);
  hevy.refuseExercise = null;
  now.advance(25 * 60000);
  await sync();
  assert.equal(hevy.routines.size, 1);
  assert.equal(libraryState(store.doc()).lastError, null);
});

test('a routine he deleted in Hevy is made again only once Claude changes it', async () => {
  const { now, hevy, sync, op } = setup();
  op();
  await sync();
  hevy.routines.clear();
  await sync();
  assert.equal(hevy.routines.size, 0);
  op({ ...upper(), note: 'New.' });
  await sync();
  now.advance(31 * 60000);
  await sync();
  assert.equal(hevy.routines.size, 1);
});

test("the coach's sessions never reuse a kept routine", async () => {
  const { now, store, hevy, sync, op } = setup();
  op();
  await sync();
  const t = store.addItem({ type: 'task', title: 'Gym', date: '2026-10-20' });
  store.setSession(t.id, { name: 'Legs', exercises: [{ name: 'Squat (Barbell)', tpl: 'SQ', sets: 1, reps: 5 }] });
  await syncRoutines({ fetch: hevy.fetch, key: HEVY_KEY, store, now });
  assert.deepEqual([...hevy.routines.values()].map((r) => r.title).sort(), ['Legs · Tue 20 Oct', 'Upper band']);
});

test('the op checks what it is given', () => {
  const { op } = setup();
  const bad = (change) => () => { const r = upper(); change(r); op(r); };
  assert.throws(bad((r) => { delete r.exercises[1].make; }), /"Seated Row \(Band\)" isn't one of Hevy's exercises/);
  assert.throws(bad((r) => { r.exercises[1].make = { ...make, muscle: 'back' }; }), /make\.muscle is one of/);
  assert.throws(bad((r) => { r.exercises[2].kg = 5; }), /records no weight/);
  assert.throws(bad((r) => { delete r.exercises[2].seconds; }), /give seconds/);
  assert.throws(bad((r) => { r.exercises.push(r.exercises[0]); }), /twice/);
  assert.throws(() => op(upper(), 'Upper Band'), /needs a key/);
  op();
  assert.throws(() => op(upper(), 'other'), /already a routine called/);
});

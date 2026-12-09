import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validMoney, emptyMoney, mergeMoney } from '../js/money.js';

// Invented ledger: Claude's days up to 30 Nov, no sources.
function base() {
  const m = emptyMoney();
  m.days['2026-11-30'] = { groceries: 1200 };
  m.places = { '2026-11-30': { groceries: { 'Acme Foods': 1200 } } };
  m.covered = [{ from: '2026-11-01', to: '2026-11-30' }];
  m.income = [{ day: '2026-11-27', amount: 50000, kind: 'pay' }];
  return m;
}

test('sources: two statements on one day add up, and replacing one keeps the other', () => {
  let m = mergeMoney(base(), { sources: { '2026-12-02': { t212: { cats: { groceries: 500 }, places: { groceries: { 'Acme Foods': 500 } } } } }, covered: [{ from: '2026-12-01', to: '2026-12-05' }] });
  m = mergeMoney(m, { sources: { '2026-12-02': { natwest: { cats: { 'phone-subs': 800 }, places: { 'phone-subs': { 'Phone Co': 800 } } } } } });
  assert.deepEqual(m.days['2026-12-02'], { groceries: 500, 'phone-subs': 800 });
  assert.deepEqual(m.places['2026-12-02'], { groceries: { 'Acme Foods': 500 }, 'phone-subs': { 'Phone Co': 800 } });
  m = mergeMoney(m, { sources: { '2026-12-02': { t212: { cats: { groceries: 700 }, places: { groceries: { 'Acme Foods': 700 } } } } } });
  assert.deepEqual(m.days['2026-12-02'], { groceries: 700, 'phone-subs': 800 });
  assert.equal(validMoney(m), true);
  assert.deepEqual(m.days['2026-11-30'], { groceries: 1200 }, "Claude's day untouched");
});

test('sources: a source with nothing left on a day empties that day', () => {
  let m = mergeMoney(base(), { sources: { '2026-12-02': { t212: { cats: { groceries: 500 }, places: {} } } } });
  m = mergeMoney(m, { sources: { '2026-12-02': { t212: { cats: {}, places: {} } } } });
  assert.deepEqual(m.days['2026-12-02'], {});
  assert.equal(validMoney(m), true);
});

test('dropIncome: an import replaces its own source\'s income in its stretch, nothing else', () => {
  let m = mergeMoney(base(), { income: [{ day: '2026-12-31', amount: 1300, kind: 'other', note: 'Interest', source: 't212' }] });
  m = mergeMoney(m, { dropIncome: [{ source: 't212', from: '2026-12-01', to: '2026-12-31' }], income: [{ day: '2026-12-31', amount: 1400, kind: 'other', note: 'Interest', source: 't212' }] });
  assert.deepEqual(m.income.map((i) => i.amount), [50000, 1400]);
  assert.equal(validMoney(m), true);
});

test('a Claude import of a day drops that day\'s sources', () => {
  let m = mergeMoney(base(), { sources: { '2026-12-02': { t212: { cats: { groceries: 500 }, places: {} } } } });
  m = mergeMoney(m, { days: { '2026-12-02': { groceries: 900 } } });
  assert.equal(m.sources?.['2026-12-02'], undefined);
  assert.deepEqual(m.days['2026-12-02'], { groceries: 900 });
});

test('validMoney: a bad source name or amount fails', () => {
  const m = base();
  m.sources = { '2026-12-02': { bank: { cats: { groceries: 5 }, places: {} } } };
  assert.equal(validMoney(m), false);
  m.sources = { '2026-12-02': { t212: { cats: { groceries: 5.5 }, places: {} } } };
  assert.equal(validMoney(m), false);
  const n = base(); n.income[0].source = 'bank';
  assert.equal(validMoney(n), false);
});

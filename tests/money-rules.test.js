import { test } from 'node:test';
import assert from 'node:assert/strict';
import { emptyMoney, validMoney } from '../js/money.js';
import { emptyRules, validRules, keyOf, payeeKey, seedRules, shopFor, payeeFor, withShop, withoutShop, withPayee, moveShop, renameShop } from '../js/money-rules.js';

// Invented ledger with two places.
function ledger() {
  const m = emptyMoney();
  m.days = { '2026-11-02': { groceries: 900, shopping: 2500 }, '2026-11-03': { groceries: 300 } };
  m.places = { '2026-11-02': { groceries: { "Sam's Deli": 900 }, shopping: { 'Acme Store': 2500 } }, '2026-11-03': { groceries: { "Sam's Deli": 300 } } };
  m.covered = [{ from: '2026-11-01', to: '2026-11-30' }];
  return m;
}

test('keyOf: lower case, no apostrophes or punctuation, words with digits dropped', () => {
  assert.equal(keyOf("Sam's Deli"), 'sams deli');
  assert.equal(keyOf('ACME STORE 3245 LONDON'), 'acme store london');
  assert.equal(keyOf('  Acme--Store  '), 'acme store');
});

test('payeeKey: a bank line\'s payee is its first two words after the kind of payment', () => {
  assert.equal(payeeKey('Automated Credit ACME WIDGETS LIMI ACMEOCT26 FP 29/10/26 0158 12345678'), 'acme widgets');
  assert.equal(payeeKey('OnLine Transaction SAM JONES Drinks VIA MOBILE - PYMT'), 'sam jones');
  assert.equal(payeeKey('Direct Debit PHONECO LIMITED'), 'phoneco limited');
});

test('seedRules: every place Claude sorted becomes a shop rule', () => {
  const r = seedRules(ledger());
  assert.deepEqual(r.shops['sams deli'], { place: "Sam's Deli", cat: 'groceries' });
  assert.deepEqual(r.shops['acme store'], { place: 'Acme Store', cat: 'shopping' });
  assert.equal(validRules(r), true);
});

test('shopFor: exact, then the longest whole-word start', () => {
  let r = seedRules(ledger());
  r = withShop(r, 'Acme Store Petrol', { place: 'Acme petrol', cat: 'local-travel' });
  assert.equal(shopFor(r, 'ACME STORE').place, 'Acme Store');
  assert.equal(shopFor(r, 'Acme Store 0042 Leeds').place, 'Acme Store');
  assert.equal(shopFor(r, 'Acme Store Petrol 12').cat, 'local-travel');
  assert.equal(shopFor(r, 'Acmes'), null);
  assert.equal(shopFor(withoutShop(r, 'acme store'), 'Acme Store'), null);
});

test('payeeFor: remembered by payee, any reference after it', () => {
  const r = withPayee(emptyRules(), 'Automated Credit SAM JONES DATE FP 25/08/26', { kind: 'transfer' });
  assert.deepEqual(payeeFor(r, 'Automated Credit SAM JONES TESCO FP 15/09/26'), { kind: 'transfer' });
  assert.equal(payeeFor(r, 'Automated Credit ALEX SMITH'), null);
});

test('validRules: wrong category or kind fails', () => {
  assert.equal(validRules({ v: 1, shops: { x: { place: 'X', cat: 'casino' } }, payees: {} }), false);
  assert.equal(validRules({ v: 1, shops: {}, payees: { x: { kind: 'gift' } } }), false);
  assert.equal(validRules(emptyRules()), true);
});

test('moveShop: a place\'s money moves category on every day, sums kept', () => {
  const m = ledger();
  m.sources = { '2026-11-03': { t212: { cats: { groceries: 300 }, places: { groceries: { "Sam's Deli": 300 } } } } };
  const r = moveShop(m, "Sam's Deli", 'eating-out');
  assert.equal(r.moved, 1200);
  assert.deepEqual(r.from, { groceries: 1200 });
  assert.deepEqual(r.money.days['2026-11-02'], { shopping: 2500, 'eating-out': 900 });
  assert.deepEqual(r.money.places['2026-11-03'], { 'eating-out': { "Sam's Deli": 300 } });
  assert.deepEqual(r.money.sources['2026-11-03'].t212.cats, { 'eating-out': 300 });
  assert.equal(validMoney(r.money), true);
  assert.equal(m.days['2026-11-02'].groceries, 900, 'the original is not changed');
});

test('renameShop: a place\'s name changes everywhere, merging into one already there', () => {
  const m = ledger();
  m.places['2026-11-02'].groceries['Sams'] = 100; m.days['2026-11-02'].groceries += 100;
  const r = renameShop(m, 'Sams', "Sam's Deli");
  assert.deepEqual(r.places['2026-11-02'].groceries, { "Sam's Deli": 1000 });
  assert.equal(validMoney(r), true);
});

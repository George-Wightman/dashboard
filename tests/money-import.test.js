import { test } from 'node:test';
import assert from 'node:assert/strict';
import { emptyMoney, mergeMoney, validMoney } from '../js/money.js';
import { emptyRules, withShop, withPayee } from '../js/money-rules.js';
import { planImport, rulesAfter, claudeEnd, payeeWords } from '../js/money-import.js';

// Invented: Claude's ledger to 30 Nov; rules for two shops; statements for December.
function ledger() {
  const m = emptyMoney();
  m.days['2026-11-30'] = { groceries: 1000 };
  m.places = { '2026-11-30': { groceries: { 'Acme Foods': 1000 } } };
  m.covered = [{ from: '2026-11-01', to: '2026-11-30' }];
  m.income = [{ day: '2026-11-27', amount: 50000, kind: 'pay' }];
  m.balances = [{ day: '2026-11-30', total: 200000 }];
  return m;
}
let rules = withShop(emptyRules(), 'Acme Foods', { place: 'Acme Foods', cat: 'groceries' });
rules = withShop(rules, 'Big Shop', { place: 'Big Shop', cat: 'shopping' });
rules = withPayee(rules, 'Automated Credit ACME WIDGETS LIMI', { kind: 'pay' });

const card = (lines, from = '2026-11-25', to = '2026-12-31') => ({ kind: 't212-card', from, to, ok: true, lines });
const invest = { kind: 't212-invest', from: '2026-12-01', to: '2026-12-31', ok: true, cash: 150000,
  income: [{ day: '2026-12-01', what: 'interest', amount: 12 }, { day: '2026-12-20', what: 'interest', amount: 13 }, { day: '2026-12-15', what: 'cashback', amount: 40 }] };
const natwest = { kind: 'natwest', from: '2026-12-01', to: '2026-12-31', ok: true, opening: 30000, closing: 40000, lines: [
  { day: '2026-12-02', text: 'OnLine Transaction TRADING 212 212TABC TPP TRUELAYER', amount: -20000 },
  { day: '2026-12-30', text: 'Automated Credit ACME WIDGETS LIMI ACMEDEC26 FP 30/12/26', amount: 31000 },
  { day: '2026-12-31', text: 'Automated Credit SAM JONES DRINKS FP', amount: -1000 },
] };

test('claudeEnd: the last covered day the app hasn\'t written', () => {
  assert.equal(claudeEnd(ledger()), '2026-11-30');
  assert.equal(claudeEnd(emptyMoney()), null);
});

test('a card statement: known shops sorted, unknown and big ones asked, Claude\'s days skipped', () => {
  const plan = planImport({ money: ledger(), rules, statements: [card([
    { day: '2026-11-28', merchant: 'Acme Foods', type: 'Purchase', amount: 500 },
    { day: '2026-12-02', merchant: 'Acme Foods 0042', type: 'Purchase', amount: 900 },
    { day: '2026-12-03', merchant: 'Big Shop', type: 'Refund', amount: -300 },
    { day: '2026-12-04', merchant: 'New Cafe', type: 'Purchase', amount: 450 },
    { day: '2026-12-05', merchant: 'Fancy Flights', type: 'Purchase', amount: 20000 },
    { day: '2026-12-06', merchant: 'EverUp', type: 'Purchase', amount: 2000 },
  ])] });
  assert.equal(plan.skipped, '2026-11-30');
  assert.deepEqual(plan.files[0].skipped, { from: '2026-11-25', to: '2026-11-30' });
  assert.deepEqual(plan.toSort.map((r) => [r.text, r.ask]), [['New Cafe', 'new'], ['Fancy Flights', 'big'], ['EverUp', 'everup']]);
  assert.deepEqual(plan.add.sources['2026-12-02'], { t212: { cats: { groceries: 900 }, places: { groceries: { 'Acme Foods': 900 } } } });
  assert.deepEqual(plan.add.sources['2026-12-03'].t212.cats, { shopping: -300 });
  assert.equal(plan.add.sources['2026-11-28'], undefined);
  assert.deepEqual(plan.add.covered, [{ from: '2026-12-01', to: '2026-12-31' }]);
  assert.equal(validMoney(plan.after), true);
  assert.deepEqual(plan.after.days['2026-11-30'], { groceries: 1000 });
});

test('answers sort a line; "always" ones become rules, EverUp never does', () => {
  const st = [card([{ day: '2026-12-04', merchant: 'New Cafe', type: 'Purchase', amount: 450 }, { day: '2026-12-06', merchant: 'EverUp', type: 'Purchase', amount: 2000 }])];
  const first = planImport({ money: ledger(), rules, statements: st });
  const answers = { [first.toSort[0].id]: { cat: 'eating-out', place: 'New Cafe', always: true }, [first.toSort[1].id]: { cat: 'shopping', place: 'Acme Store gift card', always: true } };
  const plan = planImport({ money: ledger(), rules, statements: st, answers });
  assert.equal(plan.toSort.length, 0);
  assert.deepEqual(plan.add.sources['2026-12-06'].t212.places, { shopping: { 'Acme Store gift card': 2000 } });
  const next = rulesAfter(rules, plan, answers);
  assert.deepEqual(next.shops['new cafe'], { place: 'New Cafe', cat: 'eating-out' });
  assert.equal(next.shops.everup, undefined);
});

test('invest: interest and cashback a line a month; the pot is its cash plus NatWest on its last day', () => {
  const plan = planImport({ money: ledger(), rules, statements: [invest, natwest] });
  const t = plan.add.income.filter((i) => i.source === 't212');
  assert.deepEqual(t.map((i) => [i.day, i.amount, i.note]).sort(), [['2026-12-31', 25, 'Interest'], ['2026-12-31', 40, 'Cashback']].sort());
  assert.deepEqual(plan.balance, { day: '2026-12-31', t212: 150000, natwest: 40000, total: 190000, needsNatwest: false });
  assert.deepEqual(plan.add.balances, [{ day: '2026-12-31', total: 190000 }]);
});

test('without NatWest the pot waits for its balance, or uses the one he typed', () => {
  assert.equal(planImport({ money: ledger(), rules, statements: [invest] }).balance.needsNatwest, true);
  assert.deepEqual(planImport({ money: ledger(), rules, statements: [invest] }).add.balances, []);
  assert.equal(planImport({ money: ledger(), rules, statements: [invest], natwestBalance: 5000 }).balance.total, 155000);
});

test('natwest: transfers to Trading 212 left out, pay by its rule, an unknown payee asked', () => {
  const plan = planImport({ money: ledger(), rules, statements: [natwest] });
  assert.deepEqual(plan.add.income.map((i) => [i.day, i.amount, i.kind, i.source]), [['2026-12-30', 31000, 'pay', 'natwest']]);
  assert.deepEqual(plan.toSort.map((r) => r.text), ['Sam Jones Drinks']);
  const transfer = plan.sorted.find((r) => r.skip);
  assert.equal(transfer.amount, -20000);
  const answers = { [plan.toSort[0].id]: { transfer: true, always: true } };
  const next = rulesAfter(rules, planImport({ money: ledger(), rules, statements: [natwest], answers }), answers);
  assert.deepEqual(next.payees['sam jones'], { kind: 'transfer' });
  assert.equal(planImport({ money: ledger(), rules: next, statements: [natwest] }).toSort.length, 0);
});

test('importing the same statements twice changes nothing', () => {
  const st = [card([{ day: '2026-12-02', merchant: 'Acme Foods', type: 'Purchase', amount: 900 }]), invest, natwest];
  const once = planImport({ money: ledger(), rules, statements: st }).after;
  const twice = planImport({ money: once, rules, statements: st }).after;
  assert.deepEqual(twice, once);
});

test('a line taken off a re-read statement comes off the ledger', () => {
  const once = planImport({ money: ledger(), rules, statements: [card([{ day: '2026-12-02', merchant: 'Acme Foods', type: 'Purchase', amount: 900 }])] }).after;
  const again = planImport({ money: once, rules, statements: [card([])] }).after;
  assert.deepEqual(again.days['2026-12-02'], {});
});

test('a statement that was not read, or did not add up, is listed and not used', () => {
  const plan = planImport({ money: ledger(), rules, statements: [{ kind: null, why: 'Not a statement' }, { ...card([{ day: '2026-12-02', merchant: 'Acme Foods', type: 'Purchase', amount: 900 }]), ok: false, why: 'totals' }] });
  assert.deepEqual(plan.files.map((f) => f.ok), [false, false]);
  assert.deepEqual(plan.add.sources, {});
  assert.deepEqual(plan.changes, []);
});

test('changes: each month\'s out and in before and after', () => {
  const plan = planImport({ money: ledger(), rules, statements: [card([{ day: '2026-12-02', merchant: 'Acme Foods', type: 'Purchase', amount: 900 }])] });
  assert.deepEqual(plan.changes, [{ month: '2026-12', before: { out: 0, in: 0 }, after: { out: 900, in: 0 } }]);
});

test('payeeWords: a bank line as plain words', () => {
  assert.equal(payeeWords('Automated Credit ACME WIDGETS LIMI ACMEDEC26 FP 30/12/26'), 'acme widgets');
  assert.equal(payeeWords('OnLine Transaction SAM X VIA MOBILE - PYMT'), 'sam x');
});

test('merging the plan\'s addition is what the plan shows', () => {
  const plan = planImport({ money: ledger(), rules, statements: [natwest, invest] });
  assert.deepEqual(mergeMoney(ledger(), plan.add), plan.after);
});

test('learning from Claude: a statement overlapping his days teaches shop names, EverUp shops and payees', () => {
  const m = ledger();
  m.days['2026-11-20'] = { 'local-travel': 400, groceries: 2000 };
  m.places['2026-11-20'] = { 'local-travel': { 'City buses': 400 }, groceries: { 'Acme Foods': 2000 } };
  m.income.push({ day: '2026-11-21', amount: 1500, kind: 'other', oneOff: true, note: 'From Sam' });
  const st = [
    card([
      { day: '2026-11-20', merchant: 'City-Verkehr', type: 'Purchase', amount: 150 },
      { day: '2026-11-20', merchant: 'City-Verkehr', type: 'Purchase', amount: 250 },
      { day: '2026-11-20', merchant: 'www.everup.uk*EUP', type: 'Purchase', amount: 2000 },
      { day: '2026-12-03', merchant: 'City-Verkehr', type: 'Purchase', amount: 250 },
      { day: '2026-12-04', merchant: 'www.everup.uk*EUP', type: 'Purchase', amount: 1000 },
    ], '2026-11-15'),
    { kind: 'natwest', from: '2026-11-15', to: '2026-12-31', ok: true, opening: 0, closing: 1500, lines: [{ day: '2026-11-21', text: 'Automated Credit SAM JONES PRESENT FP', amount: 1500 }] },
  ];
  const plan = planImport({ money: m, rules, statements: st });
  assert.deepEqual(plan.learned.shops, [{ merchant: 'City-Verkehr', place: 'City buses', cat: 'local-travel' }]);
  assert.deepEqual(plan.learned.everup, [{ place: 'Acme Foods', cat: 'groceries' }]);
  assert.deepEqual(plan.learned.payees, [{ text: 'Automated Credit SAM JONES PRESENT FP', rule: { kind: 'other', oneOff: true, note: 'From Sam' } }]);
  assert.deepEqual(plan.add.sources['2026-12-03'].t212.places, { 'local-travel': { 'City buses': 250 } });
  assert.deepEqual(plan.toSort.map((r) => r.ask), ['everup']);
  assert.deepEqual(plan.rules.everup, [{ place: 'Acme Foods', cat: 'groceries' }]);
  const answers = { [plan.toSort[0].id]: { cat: 'shopping', place: 'Big Shop' } };
  assert.deepEqual(rulesAfter(rules, plan, answers).everup.map((e) => e.place), ['Big Shop', 'Acme Foods']);
});

test('a card statement without NatWest says which days have no bank; NatWest added later slots in', () => {
  const cardOnly = [card([{ day: '2026-12-02', merchant: 'Acme Foods', type: 'Purchase', amount: 900 }])];
  const first = planImport({ money: ledger(), rules, statements: cardOnly });
  assert.deepEqual(first.noBank, { from: '2026-12-01', to: '2026-12-31' });
  const later = planImport({ money: first.after, rules, statements: [natwest] });
  assert.equal(later.noBank, null);
  assert.deepEqual(later.after.days['2026-12-02'], first.after.days['2026-12-02']);
  assert.deepEqual(later.after.income.filter((i) => i.kind === 'pay' && i.day === '2026-12-30').map((i) => i.amount), [31000]);
  const both = planImport({ money: ledger(), rules, statements: [...cardOnly, natwest] });
  assert.equal(both.noBank, null);
  assert.deepEqual(planImport({ money: ledger(), rules, statements: [...cardOnly, { ...natwest, to: '2026-12-20' }] }).noBank, { from: '2026-12-21', to: '2026-12-31' });
});

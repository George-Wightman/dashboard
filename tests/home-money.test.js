import { test } from 'node:test';
import assert from 'node:assert/strict';
import { payTile, forecastLine, freshness, spendingTile } from '../js/home-money.js';
import { PAY_ID, payslipId } from '../js/hours.js';
import { emptyMoney } from '../js/money.js';
import { emptyDoc } from '../js/doc.js';
import { addDays } from '../js/dates.js';

// Invented figures only: this repo is public.
const shift = (id, day, hours) => ({ id: `work:${id}`, status: 'active', day, start: `${day}T09:00:00.000Z`, end: `${day}T${String(9 + hours).padStart(2, '0')}:00:00.000Z`, minutes: hours * 60, title: '' });
function doc(recs, rate = 10) {
  const d = emptyDoc();
  d.calendar[PAY_ID] = { id: PAY_ID, status: 'active', rate, holidayPct: 0, cutoff: 23 };
  for (const r of recs) d.calendar[r.id] = r;
  return d;
}
// The December pay period runs 24 Nov – 23 Dec, paid Thu 31 Dec.
const december = [shift('a', '2026-11-30', 5), shift('b', '2026-12-05', 5), shift('c', '2026-12-15', 4)];

test('Pay: done and booked; the days after the last booked shift projected at his usual hours, kept apart', () => {
  const p = payTile(doc(december), '2026-12-09', 7);
  assert.equal(p.period, '2026-12');
  assert.equal(p.payday, '2026-12-31');
  assert.equal(p.done, 10);
  assert.equal(p.booked, 4);
  assert.equal(p.net, 140); // 14 h at £10: projected hours never in it
  assert.deepEqual(p.projected, { hours: 8, net: 80 }); // 16 Dec – 23 Dec, a day a day
  assert.equal(p.slipMissing, null);
});

test('Pay: a period booked to its last day has nothing projected; no rate gives hours only', () => {
  assert.equal(payTile(doc([...december, shift('d', '2026-12-23', 3)]), '2026-12-09', 7).projected, null);
  const noRate = payTile(doc(december, null), '2026-12-09', 7);
  assert.equal(noRate.net, null);
  assert.equal(noRate.hours, 14);
  assert.equal(noRate.projected.net, null);
});

test('Pay: once a payday passes with no payslip, it moves on and says which payslip is missing', () => {
  const slip = { id: payslipId('2026-11'), status: 'active', period: '2026-11', hours: 1, gross: 10, tax: 0, ni: 0, net: 10 };
  const recs = [slip, ...december, shift('e', '2026-12-28', 2)];
  // Before payday, the December pay (period over) shows, all done.
  const before = payTile(doc(recs), '2026-12-27', 7);
  assert.equal(before.period, '2026-12');
  assert.equal(before.done, 14);
  assert.equal(before.booked, 0);
  // After it, January's pay, and December's payslip is missing.
  const after = payTile(doc(recs), '2027-01-05', 7);
  assert.equal(after.period, '2027-01');
  assert.equal(after.slipMissing, '2026-12');
  assert.equal(after.done, 2);
});

function ledger() {
  const m = emptyMoney();
  for (let d = '2026-08-01'; d <= '2026-11-03'; d = addDays(d, 1)) m.days[d] = { groceries: 1000, ...(d === '2026-09-10' ? { car: 90000 } : {}), ...(d.endsWith('-15') ? { shopping: 3000 } : {}) };
  m.covered = [{ from: '2026-08-01', to: '2026-11-03' }];
  m.balances = [{ day: '2026-06-30', total: 100000 }, { day: '2026-08-31', total: 150000 }, { day: '2026-10-31', total: 200000 }];
  return m;
}

test('Forecast line: recorded pot for three months, booked through the booked pay month, trend after', () => {
  const fc = {
    from: { day: '2026-10-31', total: 200000 }, end: 260000, lowest: { month: '2026-11', pot: 190000 }, start: '2027-03-01',
    rows: [{ month: '2026-10', pot: 200000 }, { month: '2026-11', pot: 190000 }, { month: '2026-12', pot: 230000 }, { month: '2027-01', pot: 245000 }, { month: '2027-02', pot: 260000 }],
  };
  const line = forecastLine(ledger(), fc, '2026-11');
  assert.deepEqual(line.points.map((p) => [p.day, p.kind]), [
    ['2026-08-31', 'real'], ['2026-10-31', 'real'], ['2026-11-30', 'booked'], ['2026-12-31', 'trend'], ['2027-01-31', 'trend'], ['2027-02-28', 'trend'],
  ]);
  assert.equal(line.end, 260000);
  assert.equal(forecastLine(null, fc, '2026-11'), null);
  assert.equal(forecastLine(ledger(), null, '2026-11'), null);
});

test('Freshness: checked against the balance the forecast starts from', () => {
  const fc = { from: { day: '2026-10-31', total: 1 } };
  assert.deepEqual(freshness(ledger(), fc, '2026-11-20'), { potDay: '2026-10-31', statementsTo: '2026-11-03', needsNatwest: true, stale: false });
  assert.equal(freshness(ledger(), fc, '2026-12-05').stale, true);
  assert.deepEqual(freshness(null, null, '2026-12-05'), { potDay: null, statementsTo: null, needsNatwest: false, stale: false });
});

test('Spending: the latest month with a week covered, top four without one-offs, against the usual month', () => {
  const m = ledger();
  // November has only 3 days: October shows, against Aug–Sep (two full months before it).
  const s = spendingTile(m);
  assert.equal(s.month, '2026-10');
  assert.equal(s.partial, false);
  assert.equal(s.total, 31 * 1000 + 3000);
  assert.deepEqual(s.cats.map((c) => c.cat), ['groceries', 'shopping']);
  assert.equal(s.usual, (31 * 1000 + 3000 + 30 * 1000 + 3000) / 2); // the car left out
  // A month with a week or more covered shows "so far", with no comparison.
  for (let d = '2026-11-04'; d <= '2026-11-10'; d = addDays(d, 1)) m.days[d] = { groceries: 1000 };
  m.covered = [{ from: '2026-08-01', to: '2026-11-10' }];
  const sofar = spendingTile(m);
  assert.deepEqual([sofar.month, sofar.partial, sofar.usual, sofar.to, sofar.total], ['2026-11', true, null, '2026-11-10', 10000]);
  assert.equal(spendingTile(null), null);
  assert.equal(spendingTile(emptyMoney()), null);
});

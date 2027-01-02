import { test } from 'node:test';
import assert from 'node:assert/strict';
import { payTile, paidPeriod, drawsMonthEnd, forecastLine, freshness, spendingTile, forecastRange, weeklyHours, trimWeeks, spendingMonths, smoothSegments } from '../js/home-money.js';
import { PAY_ID, payslipId, averageHours, quietHours } from '../js/hours.js';
import { START_ID } from '../js/money.js';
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

test('Pay: done and booked only: hours not in the calendar are never guessed at', () => {
  const p = payTile(doc(december), '2026-12-09');
  assert.equal(p.period, '2026-12');
  assert.equal(p.payday, '2026-12-31');
  assert.equal(p.done, 10);
  assert.equal(p.booked, 4);
  assert.equal(p.net, 140); // 14 h at £10, though the period runs eight days past the last shift
  assert.equal(p.hours, p.done + p.booked);
  assert.ok(!('projected' in p));
  assert.equal(p.slipMissing, null);
});

test('Pay: no rate gives hours only', () => {
  const noRate = payTile(doc(december, null), '2026-12-09');
  assert.equal(noRate.net, null);
  assert.equal(noRate.hours, 14);
});

test('Pay: once a payday passes with no payslip, it moves on and says which payslip is missing', () => {
  const slip = { id: payslipId('2026-11'), status: 'active', period: '2026-11', hours: 1, gross: 10, tax: 0, ni: 0, net: 10 };
  const recs = [slip, ...december, shift('e', '2026-12-28', 2)];
  // Before payday, the December pay (period over) shows, all done.
  const before = payTile(doc(recs), '2026-12-27');
  assert.equal(before.period, '2026-12');
  assert.equal(before.done, 14);
  assert.equal(before.booked, 0);
  // After it, January's pay, and December's payslip is missing.
  const after = payTile(doc(recs), '2027-01-05');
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

test('averageHours: full weeks only, and only since his first shift', () => {
  // Wed 9 Dec 2026: this week (from Mon 7 Dec) is left out.
  const recs = [shift('a', '2026-11-30', 6), shift('b', '2026-12-03', 6), shift('c', '2026-11-24', 4), shift('d', '2026-12-08', 9)];
  // His first shift was the week of 23 Nov: 16 h over 2 weeks, however far back he asks.
  assert.equal(averageHours(doc(recs), '2026-12-09', 4), 8);
  assert.equal(averageHours(doc(recs), '2026-12-09', 26), 8);
  // With a shift the week of 5 Oct: 16 h over the 4 weeks from 9 Nov; 18 h over the 9 weeks from 5 Oct.
  const more = [...recs, shift('e', '2026-10-06', 2)];
  assert.equal(averageHours(doc(more), '2026-12-09', 4), 4);
  assert.equal(averageHours(doc(more), '2026-12-09', 26), 2);
  assert.equal(averageHours(doc([]), '2026-12-09', 4), 0);
});

test('quietHours: the quietest four weeks in a row he worked every week; a week off breaks a run', () => {
  // Weeks from Mon 2 Nov 2026 (today Wed 9 Dec: weeks to Sun 6 Dec count). Hours: 10, 0, 3, 5, 2.
  const recs = [shift('a', '2026-11-03', 10), shift('b', '2026-11-17', 3), shift('c', '2026-11-24', 5), shift('d', '2026-12-01', 2)];
  // With the week off (9 Nov) nothing qualifies: 4 weeks all worked is needed.
  assert.equal(quietHours(doc(recs), '2026-12-09'), null);
  // Another worked week (10 Nov) gives runs 10,1,3,5 = 4.75 and 1,3,5,2 = 2.75.
  const q = quietHours(doc([...recs, shift('e', '2026-11-10', 1)]), '2026-12-09');
  assert.deepEqual(q, { hours: 2.75, from: '2026-11-09', to: '2026-12-06' });
});

test('forecastRange: the forecast at his recent hours, his six-month hours and none, after the booked pay', () => {
  const d = doc([shift('a', '2026-11-30', 7), shift('b', '2026-12-03', 7), shift('c', '2026-09-01', 4)]);
  d.calendar[START_ID] = { id: START_ID, status: 'active', day: '2027-03-01' };
  const m = ledger();
  m.balances = [{ day: '2026-11-30', total: 200000 }];
  const settings = { hours: 5, spend: { groceries: 30000 }, away: {}, flights: { count: 0, price: 0 }, oneOffs: [] };
  const r = forecastRange({ money: m, doc: d, today: '2026-12-09', settings });
  assert.equal(r.recent.hours, 3.5); // 14 h over 4 weeks
  // No four worked weeks in a row yet: the quiet case falls back to six months' average.
  assert.equal(r.quiet.label, '6 months');
  assert.ok(r.quiet.hours < r.recent.hours);
  assert.equal(r.none.hours, 0);
  // December is the booked pay's month: the cases part from January.
  assert.deepEqual(r.none.points.map((p) => p.day), ['2027-01-31', '2027-02-28']);
  assert.ok(r.recent.end > r.quiet.end && r.quiet.end > r.none.end);
  assert.equal(forecastRange({ money: null, doc: d, today: '2026-12-09', settings }), null);
});

test('weeklyHours: weeks back, this week split into done and booked, and booked weeks ahead', () => {
  const recs = [shift('a', '2026-11-24', 4), shift('b', '2026-12-07', 3), shift('c', '2026-12-10', 5), shift('d', '2026-12-15', 6)];
  const w = weeklyHours(doc(recs), '2026-12-09', 2, 1);
  assert.deepEqual(w, [
    { start: '2026-11-23', done: 4, booked: 0, now: false, periodFrom: null },
    { start: '2026-11-30', done: 0, booked: 0, now: false, periodFrom: null },
    { start: '2026-12-07', done: 3, booked: 5, now: true, periodFrom: null },
    { start: '2026-12-14', done: 0, booked: 6, now: false, periodFrom: null },
  ]);
});

test('trimWeeks: unbooked weeks at the end go, all but the one after this', () => {
  const ends = (recs) => trimWeeks(weeklyHours(doc(recs), '2026-12-09', 2, 3)).at(-1).start;
  assert.equal(ends([]), '2026-12-14');
  assert.equal(ends([shift('a', '2026-12-22', 4)]), '2026-12-21'); // and the empty week before it stays
});

test('weeklyHours: a pay period\'s start marks the break between weeks nearest it', () => {
  // Cut-off the 23rd: periods start Tue 24 Nov (before its own week) and Thu 24 Dec (before its own
  // week too). A set end of Thu 31 Dec moves January's start to Fri 1 Jan: after its week.
  const marks = (d) => weeklyHours(d, '2026-12-09', 6, 4).filter((w) => w.periodFrom).map((w) => [w.start, w.periodFrom]);
  assert.deepEqual(marks(doc([])), [['2026-11-23', '2026-11-24'], ['2026-12-21', '2026-12-24']]);
  const setEnd = { id: 'pay-period:2026-12', status: 'active', period: '2026-12', to: '2026-12-31' };
  assert.deepEqual(marks(doc([setEnd])), [['2026-11-23', '2026-11-24'], ['2027-01-04', '2027-01-01']]);
  // The chart's own left edge is never marked: 24 Oct falls nearest the first week's start.
  assert.equal(weeklyHours(doc([]), '2026-12-09', 6, 4)[0].start, '2026-10-26');
});

test('spendingMonths: regular spending a month, back to where the statements start', () => {
  const m = ledger();
  const months = spendingMonths(m, '2026-10', 6);
  assert.deepEqual(months.map((x) => x.month), ['2026-08', '2026-09', '2026-10']);
  assert.equal(months[1].total, 30 * 1000 + 3000); // the car left out
  assert.ok(months.every((x) => x.full));
  assert.equal(spendingMonths(m, '2026-10', 2).length, 2);
  assert.equal(spendingMonths(m, '2026-11', 6).at(-1).full, false);
});

test('Forecast line: a month-end days after the balance is left out, unless it is all there is', () => {
  const m = { ...emptyMoney(), balances: [{ day: '2026-11-30', total: 100000 }, { day: '2026-12-28', total: 150000 }] };
  const rows = [{ month: '2026-12', pot: 145000 }, { month: '2027-01', pot: 140000 }, { month: '2027-02', pot: 160000 }];
  const fc = { from: { day: '2026-12-28', total: 150000 }, rows, end: 160000, lowest: rows[1], start: '2027-03-01' };
  assert.deepEqual(forecastLine(m, fc, '2026-12').points.map((p) => [p.day, p.kind]),
    [['2026-11-30', 'real'], ['2026-12-28', 'real'], ['2027-01-31', 'trend'], ['2027-02-28', 'trend']]);
  assert.equal(forecastLine(m, { ...fc, rows: rows.slice(0, 1) }, '2026-12').points.at(-1).day, '2026-12-31');
});

test('smoothSegments: joins every point and never swings past a high or a low', () => {
  const pts = [{ x: 0, y: 10 }, { x: 10, y: 40 }, { x: 30, y: 40 }, { x: 40, y: 5 }];
  const segs = smoothSegments(pts);
  assert.equal(segs.length, 3);
  segs.forEach((s, i) => {
    const n = s.curve.match(/-?[\d.]+/g).map(Number);
    assert.deepEqual(n.slice(4), [pts[i + 1].x, pts[i + 1].y]);
    const [a, b] = [pts[i].y, pts[i + 1].y].sort((x, y) => x - y);
    for (const y of [n[1], n[3]]) assert.ok(y >= a && y <= b, `${y} is outside ${a}–${b}`);
  });
  assert.deepEqual(smoothSegments([{ x: 0, y: 1 }]), []);
});

test('Pay: what the hours done come to is kept apart from what is booked', () => {
  const p = payTile(doc(december), '2026-12-09');
  assert.equal(p.earned, 100); // 10 h done at £10
  assert.equal(p.net, 140); // and 4 h booked
  assert.equal(p.paid, null);
});

test("Pay: this period's payslip in shows what it paid, the hours it missed and what's booked next", () => {
  const slip = { id: payslipId('2026-12'), status: 'active', period: '2026-12', paid: '2026-12-18', hours: 11, gross: 110, tax: 0, ni: 0, net: 110 };
  const recs = [slip, ...december, shift('n', '2026-12-28', 2)];
  const p = payTile(doc(recs), '2026-12-20');
  assert.deepEqual([p.period, p.earned, p.done, p.booked, p.payday], ['2026-12', 110, 11, 0, '2026-12-18']);
  assert.deepEqual([p.paid.shiftHours, p.paid.missing, p.paid.missingGross], [14, 3, 30]);
  assert.deepEqual(p.paid.next, { period: '2027-01', hours: 2, net: 20, payday: '2027-01-29' });
  // Paid in full (or over): nothing missing.
  assert.equal(paidPeriod(doc([{ ...slip, hours: 15 }, ...december]), '2026-12-20').missing, 0);
  // The next period starts and it goes back to hours done and booked.
  assert.equal(payTile(doc(recs), '2026-12-24').paid, null);
});

test('drawsMonthEnd: not within days of the balance, unless it is the last', () => {
  assert.deepEqual([drawsMonthEnd('2026-12-28', '2026-12-31', false), drawsMonthEnd('2026-12-28', '2026-12-31', true), drawsMonthEnd('2026-12-28', '2027-01-31', false), drawsMonthEnd('2026-12-31', '2026-12-31', true)], [false, true, true, false]);
});

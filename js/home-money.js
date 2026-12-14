// The numbers behind the home screen's three Money tiles (js/ui/home-money.js): Pay, Forecast to
// London and Spending (docs/superpowers/specs/2026-12-09-money-first-home-design.md). Pure.

import { hoursSummary, grossFor, averageHours, quietHours, shifts, payPeriods } from './hours.js';
import { runForecast } from './forecast.js';
import { lastCovered, monthActuals, averageSpend, ONE_OFF_CATS } from './money.js';
import { addDays, daysInMonth, weekStart } from './dates.js';

const round2 = (n) => Math.round(n * 100) / 100;
const monthOf = (day) => day.slice(0, 7);
const monthEnd = (m) => `${m}-${String(daysInMonth(`${m}-01`)).padStart(2, '0')}`;
const daysBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000);

// Pay: the next pay and its hours, split into done, booked and (only when the booked shifts stop
// before the period's end) projected at his usual hours a week. Projected is never in `net`.
// Once a payday has passed with no payslip typed in, the tile moves on to the period after it and
// says which payslip is missing. Money in pounds, as hoursSummary has it.
export function payTile(doc, today, hoursPerWeek) {
  const h = hoursSummary(doc, today);
  const c = h.current, e = h.expected;
  const take = (hours) => { const g = grossFor(hours, h.pay); return g == null ? null : round2(g * (h.ratio ?? 1)); };
  const slipMissing = e.payday < today ? e.period : null;
  if (!slipMissing && e.period !== c.period) {
    // A period already over, still to be paid: all done, nothing to come.
    return { period: e.period, to: e.to, payday: e.payday, net: e.net, hours: e.hours, done: e.hours, booked: 0, projected: null, slipMissing: null };
  }
  const lastBooked = c.shiftsToCome.reduce((m, s) => (s.day > m ? s.day : m), today);
  const gap = Math.max(0, daysBetween(lastBooked, c.to));
  const pHours = hoursPerWeek > 0 && gap > 0 ? round2((hoursPerWeek / 7) * gap) : 0;
  return {
    period: c.period, to: c.to, payday: c.payday, net: c.net, hours: c.hours, done: c.done, booked: c.toCome,
    projected: pHours > 0 ? { hours: pHours, net: take(pHours) } : null,
    slipMissing,
  };
}

// Forecast to London as a line: the pot as recorded over up to three months before the balance the
// forecast starts from ('real'), then each month's end: 'booked' through the month of the booked
// next pay (runForecast uses booked hours there), 'trend' after (usual hours, plan spending).
export function forecastLine(money, fc, expectedPeriod) {
  if (!money || !fc) return null;
  const from = fc.from;
  const since = addDays(from.day, -92);
  const real = [...money.balances].filter((b) => b.day >= since && b.day <= from.day)
    .sort((a, b) => a.day.localeCompare(b.day)).map((b) => ({ day: b.day, pot: b.total, kind: 'real' }));
  const ahead = fc.rows.map((r) => ({ day: monthEnd(r.month), pot: r.pot, kind: r.month <= expectedPeriod ? 'booked' : 'trend' }))
    .filter((p) => p.day > from.day);
  return { points: [...real, ...ahead], from, end: fc.end, lowest: fc.lowest, start: fc.start };
}

// The range around the forecast: the same forecast at the hours he's worked over the last four
// weeks, at a down spell's hours (his quietest four working weeks in a row of the last six months,
// js/hours.js quietHours; six months' average until there's such a run), and with no more shifts.
// Each is the month-ends after the booked pay's month, where the cases part from the line.
export function forecastRange({ money, doc, today, settings }) {
  if (!money || !settings) return null;
  const after = hoursSummary(doc, today).expected.period;
  const quiet = quietHours(doc, today);
  const cases = {
    recent: { hours: averageHours(doc, today, 4), label: 'last 4 weeks' },
    quiet: quiet ? { hours: quiet.hours, label: 'a quiet spell', from: quiet.from, to: quiet.to } : { hours: averageHours(doc, today, 26), label: '6 months' },
    none: { hours: 0, label: 'no more shifts' },
  };
  for (const c of Object.values(cases)) {
    const f = runForecast({ money, doc, today, settings, hours: c.hours });
    if (!f) return null;
    c.end = f.end;
    c.points = f.rows.filter((x) => x.month > after).map((x) => ({ day: monthEnd(x.month), pot: x.pot }));
  }
  return cases;
}

// How fresh the forecast is: it starts from the latest balance, so that's the date that matters.
// Statements can run later than it when the NatWest balance was left out of an import.
export function freshness(money, fc, today) {
  const potDay = fc?.from?.day ?? null;
  const statementsTo = money ? lastCovered(money) : null;
  return {
    potDay, statementsTo,
    needsNatwest: !!(potDay && statementsTo && statementsTo > potDay),
    stale: !!(potDay && daysBetween(potDay, today) > 30),
  };
}

// Spending: the latest month the statements cover (a month with under a week covered gives way to
// the one before it), its top four categories, and the usual month (the three full months before
// it), both without the one-off categories. No comparison for a month not yet fully covered.
const regular = (spend) => Object.fromEntries(Object.entries(spend).filter(([c, v]) => !ONE_OFF_CATS.includes(c) && v > 0));
const total = (o) => Object.values(o).reduce((t, v) => t + v, 0);
export function spendingTile(money) {
  const to = money ? lastCovered(money) : null;
  if (!to) return null;
  let month = monthOf(to);
  let a = monthActuals(money, month);
  if (!a.full && a.days < 7) {
    const before = monthActuals(money, monthOf(addDays(`${month}-01`, -1)));
    if (before.days) { month = before.month; a = before; }
  }
  const spend = regular(a.spend);
  const cats = Object.entries(spend).sort((x, y) => y[1] - x[1]).slice(0, 4).map(([cat, amount]) => ({ cat, amount }));
  const avg = a.full ? averageSpend(money, `${month}-01`) : null;
  const usual = avg?.months ? total(regular(avg.spend)) : null;
  const coveredTo = a.full ? monthEnd(month) : [to, monthEnd(month)].sort()[0];
  return { month, total: total(spend), cats, usual, partial: !a.full, to: coveredTo };
}

// Pay's chart: his hours week by week (Monday to Sunday), `back` weeks before this one, this one, and
// `ahead` weeks after it. `done` is worked (today's shifts count as done), `booked` is still to come.
export function weeklyHours(doc, today, back = 9, ahead = 3) {
  const counted = shifts(doc).filter((s) => s.counted);
  const thisWeek = weekStart(today);
  const out = [];
  for (let i = -back; i <= ahead; i++) {
    const start = addDays(thisWeek, 7 * i);
    const end = addDays(start, 6);
    let done = 0, booked = 0;
    for (const s of counted) {
      if (s.day < start || s.day > end) continue;
      if (s.day <= today) done += s.minutes / 60; else booked += s.minutes / 60;
    }
    out.push({ start, done: round2(done), booked: round2(booked), now: i === 0, periodFrom: null });
  }
  // Where a pay period starts: periods rarely start on a Monday, so each start is marked at the
  // break between weeks nearest it (Mon–Thu before its week, Fri–Sun after). `periodFrom` is the
  // first day of the period that starts at a week's left edge; the chart's own first edge is skipped.
  const { periodOf } = payPeriods(doc);
  const first = out[0].start, last = addDays(out[out.length - 1].start, 6);
  for (let d = addDays(first, -3); d <= last; d = addDays(d, 1)) {
    if (periodOf(d) === periodOf(addDays(d, -1))) continue;
    const wk = weekStart(d);
    const edge = daysBetween(wk, d) <= 3 ? wk : addDays(wk, 7);
    const i = out.findIndex((w) => w.start === edge);
    if (i > 0) out[i].periodFrom = d;
  }
  return out;
}

// Spending's chart: the regular spending (one-offs left out) of each month up to the tile's month,
// `n` of them at most, each with how much of it the statements cover.
export function spendingMonths(money, upTo, n = 6) {
  const out = [];
  for (let m = upTo; out.length < n; m = monthOf(addDays(`${m}-01`, -1))) {
    const a = monthActuals(money, m);
    if (!a.days) break;
    out.unshift({ month: m, total: total(regular(a.spend)), full: a.full });
  }
  return out;
}

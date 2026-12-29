// The forecast to the London start (js/ui/forecast.js): his pot month by month from the latest
// statement balance, given the hours he works a week and what he spends. Three layers make the
// settings: amounts worked out from his statements (each category's average since the day he counts
// from, a little over and rounded up to £10), what Claude has agreed with him (`money.forecast` in
// the private ledger), and what he has moved the sliders to (one synced record, FORECAST_ID). Pure.
// Spending has two rates: at home (`spend`) and in Salzburg (`away`), used on the days he has
// marked as EU days (js/eu.js). Presets are sets of spending he can switch between, leaving his hours,
// flights and one-offs alone: the agreed figures, his exact averages, and any Claude has agreed with
// him (`money.forecast.presets`).

import { addDays, daysInMonth, dayOfMonth } from './dates.js';
import { ONE_OFF_CATS, inOut, wherePlaces, isCovered, startDay } from './money.js';
import { hoursSummary, grossFor, nextMonth, payPeriods, shifts } from './hours.js';
import { euDays } from './eu.js';

export const FORECAST_ID = 'money:forecast';
export const SAFE_PENCE = 75000; // a month's living money in hand when the job starts
export const WEEKS_A_MONTH = 365.25 / 12 / 7;
export const BAND = [6, 12]; // hours a week either side of his choice, drawn as a band
const DEFAULT_HOURS = 7;
const monthOf = (day) => day.slice(0, 7);
const roundUp10 = (pence) => Math.ceil(pence / 1000) * 1000;

// Flights, which the forecast's Flights setting counts: left out of Trips in every average here, or
// they'd be counted twice. Known by the airline's name on the statement.
export const AIRLINE = /ryanair|easyjet|easy jet|wizz|jet2|british airways|lufthansa|austrian airlines|eurowings|vueling|klm|air france|swiss air|tui airways|aer lingus|loganair|skyscanner/i;
const flightsOn = (money, day) => Object.entries(money.places?.[day]?.trips ?? {}).filter(([p]) => AIRLINE.test(p)).reduce((t, [, v]) => t + v, 0);
// Spending by category between two days, totals only, without flights.
function spendBetween(money, from, to) {
  const out = [];
  for (const e of wherePlaces(money, from, to)) {
    let total = e.total;
    if (e.cat === 'trips') for (let d = from; d <= to; d = addDays(d, 1)) total -= flightsOn(money, d);
    out.push({ cat: e.cat, total });
  }
  return out;
}

// Monthly spending by category from the statements: the average since he counts from, 5% over,
// rounded up to £10. One-off categories (the car) are left out.
export function statementSpend(money) {
  const io = money ? inOut(money) : null;
  if (!io) return {};
  let days = 0;
  for (let d = io.from; d <= io.to; d = addDays(d, 1)) if (isCovered(money, d)) days++;
  const months = days / (365.25 / 12);
  if (months < 1) return {};
  const out = {};
  for (const e of spendBetween(money, io.from, io.to)) {
    if (ONE_OFF_CATS.includes(e.cat) || e.total <= 0) continue;
    out[e.cat] = roundUp10((e.total / months) * 1.05);
  }
  return out;
}

// What he spent a month on each category, as it was (no rounding): shown faintly beside a slider.
export function statementAverage(money) {
  const io = money ? inOut(money) : null;
  if (!io) return {};
  let days = 0;
  for (let d = io.from; d <= io.to; d = addDays(d, 1)) if (isCovered(money, d)) days++;
  const months = days / (365.25 / 12);
  const out = {};
  if (months < 1) return out;
  for (const e of spendBetween(money, io.from, io.to)) if (!ONE_OFF_CATS.includes(e.cat)) out[e.cat] = Math.round(e.total / months);
  return out;
}

// What he spent a month on each category at home and in Salzburg (his EU days), exactly, from the
// covered days since he counts from. Trips (flights, trains home) are averaged over all the days
// rather than split, since he books them from either place. { home, away, homeDays, awayDays }.
export function statementSplit(money, doc) {
  const io = money ? inOut(money) : null;
  const out = { home: {}, away: {}, homeDays: 0, awayDays: 0 };
  if (!io) return out;
  const eu = euDays(doc);
  const sums = { home: {}, away: {} };
  let trips = 0;
  for (let d = io.from; d <= io.to; d = addDays(d, 1)) {
    if (!isCovered(money, d)) continue;
    const where = eu.has(d) ? 'away' : 'home';
    out[`${where}Days`]++;
    for (const [c, v] of Object.entries(money.days[d] ?? {})) {
      if (ONE_OFF_CATS.includes(c)) continue;
      if (c === 'trips') { trips += v - flightsOn(money, d); continue; }
      sums[where][c] = (sums[where][c] ?? 0) + v;
    }
  }
  const month = 365.25 / 12;
  const all = out.homeDays + out.awayDays;
  for (const where of ['home', 'away']) {
    const n = out[`${where}Days`];
    if (!n) continue;
    for (const [c, v] of Object.entries(sums[where])) if (v > 0) out[where][c] = Math.round((v / n) * month);
    if (trips > 0) out[where].trips = Math.round((trips / all) * month);
  }
  return out;
}

const clean = (o) => JSON.parse(JSON.stringify(o ?? {}));

// The agreed settings (statements, then Claude's), before his own changes. Without agreed Salzburg
// figures, spending there is the same as at home.
export function agreedSettings(money) {
  const f = money?.forecast ?? {};
  const spend = { ...statementSpend(money), ...clean(f.spend) };
  return {
    hours: typeof f.hours === 'number' ? f.hours : DEFAULT_HOURS,
    spend,
    away: f.away ? clean(f.away) : { ...spend },
    flights: { count: 0, price: 8000, ...clean(f.flights) },
    oneOffs: clean(f.oneOffs ?? []),
  };
}

// A partial set of settings laid over a whole one: one-offs by id (only the agreed ones exist).
function overlay(base, r) {
  const mine = Object.fromEntries((r.oneOffs ?? []).map((o) => [o.id, o]));
  const pick = (o) => Object.fromEntries(['on', 'amount', 'month'].filter((k) => o[k] !== undefined).map((k) => [k, o[k]]));
  return {
    hours: typeof r.hours === 'number' ? r.hours : base.hours,
    spend: { ...base.spend, ...clean(r.spend) },
    away: { ...base.away, ...clean(r.away) },
    flights: { ...base.flights, ...clean(r.flights) },
    oneOffs: [
      ...base.oneOffs.map((o) => ({ ...o, ...(mine[o.id] ? pick(mine[o.id]) : {}) })),
      // One-offs he added himself (js/ui/forecast.js), kept in his record so a new agreed forecast
      // from Claude can't wipe them.
      ...(Array.isArray(r.added) ? r.added : []).filter(validAdded).map((o) => ({ ...o, mine: true })),
    ],
  };
}
const validAdded = (o) => o && typeof o.id === 'string' && typeof o.label === 'string' && o.label.trim() && Number.isInteger(o.amount) && /^\d{4}-\d{2}$/.test(o.month ?? '') && typeof o.on === 'boolean';

// What the sliders show: the agreed settings with his changes on top.
export function forecastSettings(money, doc) {
  const base = agreedSettings(money);
  const r = doc?.calendar?.[FORECAST_ID];
  return r?.status === 'active' ? overlay(base, r) : base;
}

// The presets he can switch between: spending only (at home and in Salzburg). His hours, flights and
// one-offs stay as he has set them. The agreed figures, his exact averages (home and Salzburg apart),
// then any Claude has agreed with him. [{ id, label, note, spend, away }].
export function forecastPresets(money, doc) {
  const agreed = agreedSettings(money);
  const out = [{ id: 'agreed', label: 'Cautious', note: 'The agreed figures, rounded up', spend: agreed.spend, away: agreed.away }];
  const split = statementSplit(money, doc);
  if (split.homeDays >= 28) {
    // To the nearest £5, the sliders' step, so the sliders can sit on it.
    const r5 = (o) => Object.fromEntries(Object.entries(o).map(([c, v]) => [c, Math.round(v / 500) * 500]).filter(([, v]) => v > 0));
    out.push({ id: 'averages', label: 'Your averages', note: 'What you really spent a month since you started counting (to the nearest £5; flights are the Flights setting)',
      spend: r5(split.home), away: r5(split.awayDays >= 14 ? split.away : split.home) });
  }
  // A preset's spending replaces the agreed one whole, so a category it leaves out is £0.
  for (const p of money?.forecast?.presets ?? []) {
    const spend = p.spend ? clean(p.spend) : { ...agreed.spend };
    out.push({ id: p.id, label: p.label, note: p.note ?? null, spend, away: p.away ? clean(p.away) : { ...spend } });
  }
  return out;
}

// His settings with a preset's spending in place of his own.
export const withPreset = (settings, p) => ({ ...settings, spend: { ...p.spend }, away: { ...p.away } });

// The preset whose spending the settings match exactly, or null once he has moved a spending slider.
const sorted = (o) => Object.entries(o ?? {}).filter(([, v]) => v).sort(([a], [b]) => a.localeCompare(b));
export function matchingPreset(settings, presets) {
  const key = (s) => JSON.stringify([sorted(s.spend), sorted(s.away)]);
  const k = key(settings);
  return presets.find((p) => key(p) === k) ?? null;
}

export const monthlySpend = (s) => Object.values(s.spend).reduce((t, v) => t + v, 0);
export const monthlyAway = (s) => Object.values(s.away ?? s.spend).reduce((t, v) => t + v, 0);
const payFor = (hours, pay, ratio) => Math.round((grossFor(hours, pay) ?? 0) * ratio * 100);
const daysIn = (w) => (Date.parse(w.to) - Date.parse(w.from)) / 86400000 + 1;

// The shifts he has booked ahead (counted ones, from today): their last day, and their hours by the pay
// period they fall in. Up to that day the forecast knows his work; after it, the slider fills in.
export function bookedAhead(doc, today) {
  const periods = payPeriods(doc);
  const byPeriod = {};
  let through = null;
  for (const s of shifts(doc)) {
    if (!s.counted || s.day < today) continue;
    if (through == null || s.day > through) through = s.day;
    const p = periods.periodOf(s.day);
    byPeriod[p] = (byPeriod[p] ?? 0) + s.minutes / 60;
  }
  return { through, byPeriod };
}

// Month by month from the latest balance to the month before the start date. The month of the
// balance counts only its days after it. The next pay is what Hours has booked or done; every later
// pay is the shifts already booked in its period, plus `hours` a week over its days after the last
// booked shift. Returns { rows: [{ month, pay, spend, oneOff, pot }], end, lowest, start }.
export function runForecast({ money, doc, today, settings, hours = settings.hours }) {
  const start = startDay(doc);
  const bal = [...(money?.balances ?? [])].sort((a, b) => a.day.localeCompare(b.day)).at(-1);
  if (!bal) return null;
  const lastMonth = monthOf(addDays(`${monthOf(start)}-01`, -1));
  const h = hoursSummary(doc, today);
  const ratio = h.ratio ?? 1;
  const periods = payPeriods(doc, h.pay.cutoff);
  const months = [];
  for (let m = monthOf(bal.day); m <= lastMonth; m = nextMonth(m)) months.push(m);
  if (!months.length) return null;
  // The flights are spread over the days left, so the few days after a balance taken late in a month
  // don't carry a whole month's share (a dip at the start of the line, 29 Dec 2026).
  const flightsADay = (settings.flights.count * settings.flights.price) / Math.max(1, daysIn({ from: addDays(bal.day, 1), to: `${lastMonth}-${String(daysInMonth(`${lastMonth}-01`)).padStart(2, '0')}` }));
  const home = monthlySpend(settings), away = monthlyAway(settings);
  const eu = euDays(doc);
  const ahead = bookedAhead(doc, today);
  // Days of a pay period the slider covers: those after the last booked shift.
  const freeDays = (w) => {
    const from = ahead.through && ahead.through >= w.from ? addDays(ahead.through, 1) : w.from;
    return from > w.to ? 0 : daysIn({ from, to: w.to });
  };
  let pot = bal.total;
  const rows = [];
  for (const m of months) {
    const dim = daysInMonth(`${m}-01`);
    // Each day left in the month costs a day at the home or the Salzburg rate.
    let awayDays = 0, homeDays = 0;
    for (let d = m === monthOf(bal.day) ? dayOfMonth(bal.day) + 1 : 1; d <= dim; d++) {
      if (eu.has(`${m}-${String(d).padStart(2, '0')}`)) awayDays++; else homeDays++;
    }
    let pay = 0;
    if (m === h.expected.period) pay = Math.round((h.expected.net ?? 0) * 100);
    else if (m > h.expected.period) pay = payFor((ahead.byPeriod[m] ?? 0) + (hours / 7) * freeDays(periods.windowOf(m)), h.pay, ratio);
    const spend = Math.round((home * homeDays + away * awayDays) / dim + flightsADay * (homeDays + awayDays));
    const oneOff = settings.oneOffs.filter((o) => o.on && o.month === m).reduce((t, o) => t + o.amount, 0);
    pot += pay - spend + oneOff;
    rows.push({ month: m, pay, spend, oneOff, pot, awayDays });
  }
  const lowest = rows.reduce((lo, r) => (lo == null || r.pot < lo.pot ? r : lo), null);
  return { rows, end: pot, lowest, start, from: bal };
}

// Hours a week to end with `target` pence: the forecast is a straight line in hours.
export function hoursFor({ money, doc, today, settings, target }) {
  const a = runForecast({ money, doc, today, settings, hours: 0 });
  const b = runForecast({ money, doc, today, settings, hours: 10 });
  if (!a || !b || b.end === a.end) return null;
  return Math.max(0, ((target - a.end) / (b.end - a.end)) * 10);
}

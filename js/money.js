// Money (docs/superpowers/specs/2026-11-05-hours-money-london-design.md): what George earns and spends,
// back from his bank statements and forward to the London start date. The ledger is `money.json` in
// the private sync repo, written by Claude after reading statements on the laptop: only totals per day
// per category (with where it went: `places`, day → category → place → pence), income items, balance
// totals and plan lines, never account numbers.
// Amounts are whole pence. Future income comes from Hours (js/hours.js). Pure.

import { addDays, daysInMonth, dayOfMonth } from './dates.js';
import { payForecast, hoursSummary, nextMonth } from './hours.js';
import { euDays } from './eu.js';

export const MONEY_PATH = 'money.json';
export const MONEY_KEY = 'dash_money';
export const START_ID = 'move:start';
export const DEFAULT_START = '2027-05-01';

export const CATEGORIES = [
  { id: 'groceries', label: 'Groceries' },
  { id: 'eating-out', label: 'Eating out' },
  { id: 'going-out', label: 'Going out' },
  { id: 'local-travel', label: 'Local travel' },
  { id: 'car', label: 'Car', oneOff: true },
  { id: 'trips', label: 'Trips' },
  { id: 'gym-health', label: 'Gym & health' },
  { id: 'phone-subs', label: 'Phone & subscriptions' },
  { id: 'shopping', label: 'Shopping' },
  { id: 'gifts', label: 'Gifts' },
  { id: 'rent-bills', label: 'Rent & bills' },
  { id: 'other', label: 'Other' },
];
export const CATEGORY_IDS = CATEGORIES.map((c) => c.id);
// The statements the app reads itself (js/statements.js): a day's spending is kept per statement in
// `sources`, so importing one never wipes what another put on the same day. `days` and `places` stay
// the sums, so everything that reads the ledger reads it as before.
export const SOURCES = ['t212', 'natwest'];
// Big things bought once (the car): shown apart, never averaged into a month.
export const ONE_OFF_CATS = CATEGORIES.filter((c) => c.oneOff).map((c) => c.id);
export const categoryLabel = (id) => CATEGORIES.find((c) => c.id === id)?.label ?? id;

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const MONTH = /^\d{4}-\d{2}$/;
const pence = (v) => Number.isInteger(v) && Math.abs(v) < 1e9;
const monthOf = (day) => day.slice(0, 7);
const sum = (o) => Object.values(o ?? {}).reduce((t, v) => t + v, 0);

export function validMoney(m) {
  if (!m || typeof m !== 'object' || m.v !== 1) return false;
  if (!m.days || typeof m.days !== 'object') return false;
  for (const [day, cats] of Object.entries(m.days)) {
    if (!DAY.test(day) || !cats || typeof cats !== 'object') return false;
    if (!Object.entries(cats).every(([c, v]) => CATEGORY_IDS.includes(c) && pence(v))) return false;
  }
  if (!Array.isArray(m.income) || !m.income.every((i) => i && DAY.test(i.day ?? '') && pence(i.amount) && ['pay', 'refund', 'other'].includes(i.kind) && (i.source == null || SOURCES.includes(i.source)))) return false;
  if (!Array.isArray(m.balances) || !m.balances.every((b) => b && DAY.test(b.day ?? '') && pence(b.total))) return false;
  if (!Array.isArray(m.plan) || !m.plan.every((p) => p && MONTH.test(p.month ?? '') && pence(p.amount) && ['spend', 'income'].includes(p.kind) && typeof p.label === 'string' && (p.cat == null || CATEGORY_IDS.includes(p.cat)))) return false;
  if (!Array.isArray(m.covered) || !m.covered.every((c) => c && DAY.test(c.from ?? '') && DAY.test(c.to ?? '') && c.from <= c.to)) return false;
  if (m.since != null && !DAY.test(m.since)) return false;
  if (m.appFrom != null && !DAY.test(m.appFrom)) return false;
  if (!validForecast(m.forecast)) return false;
  if (m.sources != null) {
    if (typeof m.sources !== 'object') return false;
    for (const [day, bySource] of Object.entries(m.sources)) {
      if (!DAY.test(day) || !bySource || typeof bySource !== 'object') return false;
      for (const [src, part] of Object.entries(bySource)) {
        if (!SOURCES.includes(src) || !part || typeof part.cats !== 'object' || !part.cats) return false;
        if (!Object.entries(part.cats).every(([c, v]) => CATEGORY_IDS.includes(c) && pence(v))) return false;
        if (!validPlaces(part.places ?? {})) return false;
      }
    }
  }
  if (m.places != null) {
    if (typeof m.places !== 'object') return false;
    for (const [day, cats] of Object.entries(m.places)) {
      if (!DAY.test(day) || !validPlaces(cats)) return false;
    }
  }
  return true;
}

// One day's places: category → place → pence.
function validPlaces(cats) {
  if (!cats || typeof cats !== 'object') return false;
  for (const [c, ps] of Object.entries(cats)) {
    if (!CATEGORY_IDS.includes(c) || !ps || typeof ps !== 'object') return false;
    if (!Object.entries(ps).every(([name, v]) => name.trim() && pence(v))) return false;
  }
  return true;
}

// The forecast settings Claude has agreed with him (js/forecast.js): hours a week, spending a month
// by category, flights, and one-off amounts (+ in, - out) in a month, each switched on or off.
// `away` is spending a month while in Salzburg (his EU days). `presets` are named sets he can switch
// to, each partial over the agreed figures: one-offs only by an agreed id, changing on/amount/month.
export function validForecast(f) {
  if (f == null) return true;
  if (typeof f !== 'object') return false;
  if (!validSettings(f)) return false;
  if (f.oneOffs != null && !(Array.isArray(f.oneOffs) && f.oneOffs.every((o) => o && typeof o.id === 'string' && typeof o.label === 'string' && pence(o.amount) && MONTH.test(o.month ?? '') && typeof o.on === 'boolean'))) return false;
  if (f.presets != null) {
    if (!Array.isArray(f.presets)) return false;
    const ids = new Set((f.oneOffs ?? []).map((o) => o.id));
    for (const p of f.presets) {
      if (!p || typeof p.id !== 'string' || !p.id || ['agreed', 'averages'].includes(p.id) || typeof p.label !== 'string' || !p.label.trim()) return false;
      if (p.note != null && typeof p.note !== 'string') return false;
      if (!validSettings(p)) return false;
      if (p.oneOffs != null && !(Array.isArray(p.oneOffs) && p.oneOffs.every((o) => o && ids.has(o.id)
        && (o.on === undefined || typeof o.on === 'boolean') && (o.amount === undefined || pence(o.amount)) && (o.month === undefined || MONTH.test(o.month))))) return false;
    }
    if (new Set(f.presets.map((p) => p.id)).size !== f.presets.length) return false;
  }
  return true;
}
const spendOk = (s) => typeof s === 'object' && Object.entries(s).every(([c, v]) => CATEGORY_IDS.includes(c) && pence(v) && v >= 0);
function validSettings(f) {
  if (f.hours != null && !(typeof f.hours === 'number' && f.hours >= 0 && f.hours <= 60)) return false;
  if (f.spend != null && !spendOk(f.spend)) return false;
  if (f.away != null && !spendOk(f.away)) return false;
  if (f.flights != null && !(Number.isInteger(f.flights.count ?? 0) && (f.flights.count ?? 0) >= 0 && (f.flights.price === undefined || pence(f.flights.price)))) return false;
  return true;
}

export const emptyMoney = () => ({ v: 1, updated: null, days: {}, income: [], balances: [], plan: [], covered: [] });

// The start date of the London job: one synced setting, 1 May 2027 unless changed.
export function startDay(doc) {
  const r = doc?.calendar?.[START_ID];
  return r?.status === 'active' && DAY.test(r.day ?? '') ? r.day : DEFAULT_START;
}

// Is `day` inside a stretch a statement covered? Days with no spending there are real £0 days.
export const isCovered = (money, day) => money.covered.some((c) => day >= c.from && day <= c.to);
export const lastCovered = (money) => money.covered.reduce((m, c) => (m == null || c.to > m ? c.to : m), null);

// One month's spending by category, its income (one-offs apart) and how many of its days are covered.
export function monthActuals(money, month) {
  const spend = {};
  for (const [day, cats] of Object.entries(money.days)) {
    if (monthOf(day) !== month) continue;
    for (const [c, v] of Object.entries(cats)) spend[c] = (spend[c] ?? 0) + v;
  }
  let income = 0, oneOff = 0;
  for (const i of money.income) {
    if (monthOf(i.day) !== month) continue;
    if (i.oneOff) oneOff += i.amount; else income += i.amount;
  }
  let days = 0;
  for (let d = `${month}-01`; monthOf(d) === month; d = addDays(d, 1)) if (isCovered(money, d)) days++;
  return { month, spend, total: sum(spend), income, oneOff, days, full: days === daysInMonth(`${month}-01`) };
}

// Average spending a month by category over the last `n` fully covered months before `today`'s.
export function averageSpend(money, today, n = 3) {
  const months = [];
  for (let m = monthOf(addDays(`${monthOf(today)}-01`, -1)); months.length < n && m >= '2000-01'; m = monthOf(addDays(`${m}-01`, -1))) {
    const a = monthActuals(money, m);
    if (a.full) months.push(a);
    if (!money.covered.some((c) => c.from <= `${m}-01`)) break;
  }
  const out = {};
  if (!months.length) return { spend: out, total: 0, months: 0 };
  for (const a of months) for (const [c, v] of Object.entries(a.spend)) out[c] = (out[c] ?? 0) + v;
  for (const c of Object.keys(out)) out[c] = Math.round(out[c] / months.length);
  return { spend: out, total: sum(out), months: months.length };
}

const planFor = (money, month, kind) => money.plan.filter((p) => p.month === month && p.kind === kind);

// Month by month from the first statement to the month before the start date:
// [{ month, actual, income, spend, pot }]. Actual months come from the ledger; the rest are planned:
// income from Hours (booked shifts, then his average) plus plan lines, spending at his recent average
// plus plan lines. The pot starts from the latest balance total and is null before it.
export function potForecast({ money, doc, today }) {
  const start = startDay(doc);
  const lastMonth = monthOf(addDays(`${monthOf(start)}-01`, -1));
  const covered = lastCovered(money);
  const firstDay = money.covered.reduce((m, c) => (m == null || c.from < m ? c.from : m), null);
  if (!firstDay) return { rows: [], atStart: null, start };
  const avg = averageSpend(money, today);
  const pay = payForecast(doc, today, monthOf(today), lastMonth);
  const bal = [...money.balances].sort((a, b) => a.day.localeCompare(b.day)).at(-1) ?? null;
  const rows = [];
  let pot = null;
  for (let m = monthOf(firstDay); m <= lastMonth; m = nextMonth(m)) {
    const a = monthActuals(money, m);
    const dim = daysInMonth(`${m}-01`);
    // The part of the month no statement covers yet (past days too: spent, just not seen yet).
    const planFrom = [`${m}-01`, covered ? addDays(covered, 1) : `${m}-01`].sort().at(-1);
    const planDays = monthOf(planFrom) === m ? dim - dayOfMonth(planFrom) + 1 : 0;
    const share = planDays / dim;
    const plannedSpend = Math.round(avg.total * share) + planFor(money, m, 'spend').reduce((t, p) => t + p.amount, 0);
    const payNet = pay[m]?.net != null && m >= monthOf(today) ? Math.round(pay[m].net * 100) : 0;
    const plannedIncome = (share > 0 ? payNet : 0) + planFor(money, m, 'income').reduce((t, p) => t + p.amount, 0);
    const income = a.income + a.oneOff + plannedIncome;
    const spend = a.total + plannedSpend;
    if (bal && monthOf(bal.day) === m) {
      // From the balance on: only what happens after its day.
      let after = 0;
      for (const [day, cats] of Object.entries(money.days)) if (monthOf(day) === m && day > bal.day) after -= sum(cats);
      for (const i of money.income) if (monthOf(i.day) === m && i.day > bal.day) after += i.amount;
      pot = bal.total + after + plannedIncome - plannedSpend;
    } else if (pot != null) {
      pot += income - spend;
    }
    rows.push({ month: m, actual: share === 0, income, spend, plannedSpend, plannedIncome, spendByCat: a.spend, pot });
  }
  return { rows, atStart: pot, start };
}

// Pay and anything that repeats (interest) is regular; a one-off or a refund isn't.
const isOneOff = (i) => !!i.oneOff || i.kind === 'refund';

// What came in and went out each month from `money.since` (the day he counts from; the first
// statement day if unset) to the last statement day, with one-off money apart so his regular months
// show. `base` is the pot the day before `since` and `now` the latest pot, when statements give them;
// `outside` is the part of the pot's change that isn't income or spending (money moved into shares or
// savings, say).
export function inOut(money) {
  const firstDay = money.covered.reduce((m, c) => (m == null || c.from < m ? c.from : m), null);
  const to = lastCovered(money);
  if (!firstDay || !to) return null;
  const from = money.since && money.since > firstDay ? money.since : firstDay;
  if (from > to) return null;
  const rows = [];
  for (let m = monthOf(from); m <= monthOf(to); m = nextMonth(m)) rows.push({ month: m, regular: 0, oneOff: 0, spend: 0 });
  const row = (day) => rows.find((r) => r.month === monthOf(day));
  const inside = (day) => day >= from && day <= to;
  for (const [day, cats] of Object.entries(money.days)) if (inside(day)) row(day).spend += sum(cats);
  for (const i of money.income) if (inside(i.day)) row(i.day)[isOneOff(i) ? 'oneOff' : 'regular'] += i.amount;
  for (const r of rows) { r.in = r.regular + r.oneOff; r.net = r.in - r.spend; r.netRegular = r.regular - r.spend; }
  const total = (k) => rows.reduce((t, r) => t + r[k], 0);
  const totals = { regular: total('regular'), oneOff: total('oneOff'), in: total('in'), spend: total('spend'), net: total('net'), netRegular: total('netRegular') };
  const sorted = [...money.balances].sort((a, b) => a.day.localeCompare(b.day));
  const base = sorted.find((b) => b.day === addDays(from, -1)) ?? null;
  const now = sorted.filter((b) => b.day >= from && b.day <= to).at(-1) ?? null;
  let outside = null;
  if (base && now) {
    let netToNow = 0;
    for (const [day, cats] of Object.entries(money.days)) if (day >= from && day <= now.day) netToNow -= sum(cats);
    for (const i of money.income) if (i.day >= from && i.day <= now.day) netToNow += i.amount;
    outside = now.total - base.total - netToNow;
  }
  return { from, to, rows, totals, base, now, outside };
}

// Where the money went between two days: each category's total and its places, biggest first.
// Spending a statement didn't name (older imports) shows as one "Not broken down" line.
export const UNNAMED = 'Not broken down';
export function wherePlaces(money, from, to) {
  const cats = {};
  for (const [day, spend] of Object.entries(money.days)) {
    if (day < from || day > to) continue;
    for (const [c, v] of Object.entries(spend)) {
      const e = (cats[c] ??= { cat: c, total: 0, places: {} });
      e.total += v;
      let named = 0;
      for (const [name, pv] of Object.entries(money.places?.[day]?.[c] ?? {})) { e.places[name] = (e.places[name] ?? 0) + pv; named += pv; }
      if (v - named) e.places[UNNAMED] = (e.places[UNNAMED] ?? 0) + v - named;
    }
  }
  return Object.values(cats).filter((e) => e.total)
    .map((e) => ({ ...e, places: Object.entries(e.places).filter(([, v]) => v).sort((a, b) => b[1] - a[1]).map(([name, amount]) => ({ name, amount })) }))
    .sort((a, b) => b.total - a.total);
}

// The places he spent most at between two days, across categories.
export function topPlaces(money, from, to, n = 8) {
  const all = {};
  for (const e of wherePlaces(money, from, to)) for (const p of e.places) if (p.name !== UNNAMED) {
    const k = `${p.name}`;
    all[k] ??= { name: p.name, cat: e.cat, amount: 0 };
    all[k].amount += p.amount;
  }
  return Object.values(all).sort((a, b) => b.amount - a.amount).slice(0, n);
}

// Spending per week by category over the covered days that pass `test`.
function perWeek(money, days) {
  const spend = {};
  for (const d of days) for (const [c, v] of Object.entries(money.days[d] ?? {})) spend[c] = (spend[c] ?? 0) + v;
  const weeks = days.length / 7;
  const out = {};
  for (const [c, v] of Object.entries(spend)) out[c] = weeks ? Math.round(v / weeks) : 0;
  return { days: days.length, perWeek: out, total: weeks ? Math.round(sum(spend) / weeks) : 0 };
}

const coveredDays = (money, from, to) => {
  const out = [];
  for (let d = from; d <= to; d = addDays(d, 1)) if (isCovered(money, d)) out.push(d);
  return out;
};

// Two stretches side by side, per week so different lengths compare fairly. `a` and `b` are
// { from, to }; with `eu: true` instead, a is his days in the EU (Salzburg) and b the rest.
export function compare(money, doc, { a, b, eu = false } = {}) {
  if (eu) {
    const inEu = euDays(doc);
    const all = money.covered.flatMap((c) => coveredDays(money, c.from, c.to));
    const unique = [...new Set(all)].sort();
    return { a: { label: 'Salzburg', ...perWeek(money, unique.filter((d) => inEu.has(d))) }, b: { label: 'UK', ...perWeek(money, unique.filter((d) => !inEu.has(d))) } };
  }
  return { a: { label: `${a.from} – ${a.to}`, ...perWeek(money, coveredDays(money, a.from, a.to)) }, b: { label: `${b.from} – ${b.to}`, ...perWeek(money, coveredDays(money, b.from, b.to)) } };
}

// The tile: what he'll have at the start, this month so far against its plan, the next pay.
export function moneySummary(money, doc, today) {
  const f = money ? potForecast({ money, doc, today }) : { rows: [], atStart: null, start: startDay(doc) };
  const row = f.rows.find((r) => r.month === monthOf(today));
  const now = money ? monthActuals(money, monthOf(today)) : null;
  const spent = now && now.days ? now.total : null;
  const avg = money ? averageSpend(money, today).total : null;
  const h = hoursSummary(doc, today);
  return { start: f.start, atStart: f.atStart, spent, seenDays: now?.days ?? 0, planned: row ? row.spend : avg || null, nextPay: h.expected, rows: f.rows };
}

export const gbp = (p, { pennies = false } = {}) => {
  if (p == null || !Number.isFinite(p)) return '—';
  const v = p / 100;
  const s = Math.abs(v).toLocaleString('en-GB', { minimumFractionDigits: pennies ? 2 : 0, maximumFractionDigits: pennies ? 2 : 0 });
  return `${v < 0 ? '−' : ''}£${s}`;
};

// Merges an import into the ledger: days, income and balances replace what's there for the same day
// (income by day + kind + amount + note), plan lines by month + label, covered stretches join up.
export function mergeMoney(base, add) {
  const out = structuredClone(base ?? emptyMoney());
  Object.assign(out.days, add.days ?? {});
  // A day's places go with its spending: an imported day without them loses the old ones. A day
  // written whole (Claude's import) is no longer split by statement.
  for (const day of Object.keys(add.days ?? {})) {
    if (add.places?.[day]) (out.places ??= {})[day] = add.places[day];
    else if (out.places) delete out.places[day];
    if (out.sources && !add.sources?.[day]) delete out.sources[day];
  }
  // The app's own imports: each statement's part of a day replaces only that part, then the day is
  // the sum of its parts.
  for (const [day, parts] of Object.entries(add.sources ?? {})) {
    const mine = ((out.sources ??= {})[day] ??= {});
    for (const [src, part] of Object.entries(parts)) mine[src] = structuredClone({ cats: part.cats ?? {}, places: part.places ?? {} });
    const cats = {}, places = {};
    for (const part of Object.values(mine)) {
      for (const [c, v] of Object.entries(part.cats)) if (v) cats[c] = (cats[c] ?? 0) + v;
      for (const [c, ps] of Object.entries(part.places)) for (const [p, v] of Object.entries(ps)) if (v) ((places[c] ??= {})[p] = (places[c][p] ?? 0) + v);
    }
    out.days[day] = cats;
    if (Object.keys(places).length) (out.places ??= {})[day] = places;
    else if (out.places) delete out.places[day];
  }
  // An app import's income replaces what the same statement brought in over the same days before.
  for (const d of add.dropIncome ?? []) out.income = out.income.filter((i) => !(i.source === d.source && i.day >= d.from && i.day <= d.to));
  const key = (i) => `${i.day}|${i.kind}|${i.amount}|${i.note ?? ''}|${i.source ?? ''}`;
  const income = new Map(out.income.map((i) => [key(i), i]));
  for (const i of add.income ?? []) income.set(key(i), i);
  out.income = [...income.values()].sort((x, y) => x.day.localeCompare(y.day));
  const bal = new Map(out.balances.map((b) => [b.day, b]));
  for (const b of add.balances ?? []) bal.set(b.day, b);
  out.balances = [...bal.values()].sort((x, y) => x.day.localeCompare(y.day));
  const plan = new Map(out.plan.map((p) => [`${p.month}|${p.label}`, p]));
  for (const p of add.plan ?? []) plan.set(`${p.month}|${p.label}`, p);
  out.plan = [...plan.values()].filter((p) => p.amount !== 0).sort((x, y) => x.month.localeCompare(y.month));
  const ranges = [...out.covered, ...(add.covered ?? [])].sort((x, y) => x.from.localeCompare(y.from));
  out.covered = [];
  for (const r of ranges) {
    const last = out.covered.at(-1);
    if (last && r.from <= addDays(last.to, 1)) { if (r.to > last.to) last.to = r.to; } else out.covered.push({ ...r });
  }
  if (add.appFrom && !out.appFrom) out.appFrom = add.appFrom;
  if (add.since !== undefined) { if (add.since) out.since = add.since; else delete out.since; }
  if (add.forecast !== undefined) { if (add.forecast) out.forecast = add.forecast; else delete out.forecast; }
  out.updated = add.updated ?? out.updated;
  return out;
}

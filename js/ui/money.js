// Money's big views (js/money.js, js/hours.js), opened from the home screen's Pay, Forecast and
// Spending tiles (js/ui/home-money.js). Phone first: in and out each month (what came in
// beside what went out, by group; tap a month for its categories), every category since that day
// (total or per month; tap one for its places), Hours (weeks, what's booked; payslips folded away),
// Salzburg against the UK, and settings. Claude fills the ledger from his statements; here he looks,
// and sets the start date and which Work events count.

import { h } from './dom.js';
import { svg, tip } from './svg.js';
import { bigSection } from './big.js';
import { shortDate, shortWeekday, addDays, daysInMonth } from '../dates.js';
import { moneySummary, compare, gbp, startDay, START_ID, categoryLabel, inOut, wherePlaces, isCovered, UNNAMED, ONE_OFF_CATS, lastCovered } from '../money.js';
import { hoursSummary, ordinal, periodEndId, prevMonth, payslipId } from '../hours.js';
import { forecastParts } from './forecast.js';
import { freshnessLine, weeksChart } from './home-money.js';
import { payTile } from '../home-money.js';
import { addStatementsButton, importView, moveConfirm, moveSelect, shopsBlock, undoLine } from './statements.js';

const signed = (p) => `${p > 0 ? '+' : ''}${gbp(p)}`;
const sinceText = (day) => `${Number(day.slice(8, 10))} ${monthName(day.slice(0, 7))}`;

// Eight colour groups (the chart's categorical slots, in fixed order); the ledger keeps finer categories.
export const GROUPS = [
  { id: 'food', label: 'Food', cats: ['groceries', 'eating-out'] },
  { id: 'going-out', label: 'Going out', cats: ['going-out'] },
  { id: 'local-travel', label: 'Getting about', cats: ['local-travel', 'car'] },
  { id: 'trips', label: 'Trips', cats: ['trips'] },
  { id: 'gym-health', label: 'Gym & health', cats: ['gym-health'] },
  { id: 'phone-subs', label: 'Phone & subs', cats: ['phone-subs'] },
  { id: 'shopping', label: 'Shopping & gifts', cats: ['shopping', 'gifts'] },
  { id: 'other', label: 'Other', cats: ['rent-bills', 'other'] },
];
export const groupOf = (cat) => GROUPS.findIndex((g) => g.cats.includes(cat));
export function byGroup(spend) {
  const out = GROUPS.map(() => 0);
  for (const [c, v] of Object.entries(spend ?? {})) { const i = groupOf(c); out[i < 0 ? GROUPS.length - 1 : i] += v; }
  return out;
}
// Series colours are classes (styles/tools.css), in the groups' fixed order. Green is kept for pay, so
// Getting about and Phone & subs take their own colours rather than the palette's two greens.
const GROUP_COLOURS = ['viz-1', 'viz-2', 'mo-c-travel', 'viz-4', 'viz-5', 'mo-c-phone', 'viz-7', 'viz-8'];
const viz = (i) => GROUP_COLOURS[Math.min(Math.max(i, 0), 7)];
// A category's colour class, as the charts use it (the home screen's Spending tile too).
export const catColour = (cat) => viz(groupOf(cat));
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const monthName = (m, year = false) => `${MONTHS[Number(m.slice(5, 7)) - 1]}${year ? ` ${m.slice(0, 4)}` : ''}`;
const dayText = (d) => `${shortWeekday(d)} ${shortDate(d)}`;
const pounds2 = (n) => (n == null ? '—' : `£${n.toFixed(2)}`);
const monthEnd = (m) => addDays(`${m}-01`, daysInMonth(`${m}-01`) - 1);
// About four gridlines: a round step (1, 2 or 5 × a power of ten) for the range.
export function niceStep(range) {
  const raw = Math.max(range, 1) / 4;
  const pow = 10 ** Math.floor(Math.log10(raw));
  const n = raw / pow;
  return (n < 1.5 ? 1 : n < 3.5 ? 2 : n < 7.5 ? 5 : 10) * pow;
}
const stat = (value, label) => h('div', { class: 'mo-stat' }, h('span', { class: 'mo-n' }, value), h('span', { class: 'mo-t' }, label));
// Small print, folded away until he wants it.
const fold = (label, ...body) => h('details', { class: 'mo-fold' }, h('summary', {}, label), ...body);

// Spending by category over the days of `month` that fall in the stretch he counts.
function monthSpend(money, io, month) {
  const from = [`${month}-01`, io.from].sort().at(-1);
  const to = [monthEnd(month), io.to].sort()[0];
  return wherePlaces(money, from, to);
}

// Each month: what came in (pay, then one-off money on top) beside what went out (stacked by group),
// with the net under it. Tapping a month opens its categories below.
function inOutChart(ctx, money, io) {
  const W = 640, H = 240, L = 56, R = 8, T = 10, B = 50, GAP = 2;
  const outs = io.rows.map((r) => byGroup(Object.fromEntries(monthSpend(money, io, r.month).map((e) => [e.cat, e.total]))));
  const hi = Math.max(1, ...io.rows.map((r) => Math.max(r.in, r.spend)));
  const slot = (W - L - R) / io.rows.length;
  const bw = Math.min(26, slot / 2 - 5);
  const X = (i) => L + (i + 0.5) * slot;
  const Y = (v) => T + (1 - v / hi) * (H - T - B);
  const step = niceStep(hi);
  const grid = [];
  for (let v = 0; v <= hi; v += step) grid.push(svg('line', { x1: L, x2: W - R, y1: Y(v), y2: Y(v), class: 'mo-grid' }), svg('text', { x: L - 6, y: Y(v) + 4, 'text-anchor': 'end', class: 'mo-axis' }, gbp(v)));
  const rect = (x, from, to, cls, label) => (to > from ? svg('rect', { x, y: Y(to), width: bw, height: Math.max(0, Y(from) - Y(to) - (from ? GAP : 0)), rx: 3, class: cls }, tip(label)) : null);
  const bars = io.rows.map((r, i) => {
    const name = monthName(r.month, true);
    let base = 0;
    const out = outs[i].map((v, gi) => {
      if (v <= 0) return null;
      const seg = rect(X(i) + 2, base, base + v, viz(gi), `${name}: ${GROUPS[gi].label} ${gbp(v)}`);
      base += v;
      return seg;
    });
    const on = ctx.ui.moneyMonth === r.month;
    return svg('g', { class: `mo-bar${on ? ' on' : ''}`, role: 'button', tabindex: 0, 'aria-label': `${name}: in ${gbp(r.in)}, out ${gbp(r.spend)}`,
      onclick: () => { ctx.ui.moneyMonth = on ? null : r.month; ctx.render(); },
      onkeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); ctx.ui.moneyMonth = on ? null : r.month; ctx.render(); } } },
      svg('rect', { x: X(i) - slot / 2 + 2, y: T, width: slot - 4, height: H - T - B + 44, rx: 6, class: 'mo-hit' }),
      rect(X(i) - bw - 2, 0, r.regular, 'mo-in', `${name}: pay ${gbp(r.regular)}`),
      rect(X(i) - bw - 2, r.regular, r.in, 'mo-in-once', `${name}: one-off ${gbp(r.oneOff)}`),
      out,
      svg('text', { x: X(i), y: H - B + 18, 'text-anchor': 'middle', class: 'mo-axis' }, monthName(r.month)),
      svg('text', { x: X(i), y: H - B + 38, 'text-anchor': 'middle', class: r.net < 0 ? 'mo-net neg' : 'mo-net' }, signed(r.net)));
  });
  return svg('svg', { class: 'mo-chart', viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': `In and out each month since ${sinceText(io.from)}: net ${signed(io.totals.net)}` }, grid, bars);
}

// Categories, biggest first; tap one to see the places it went to. `per` divides every amount (months).
// With `ctx`, each named place has a "Move…" to put it (and its money) in another category.
function catBreakdown(entries, per = 1, ctx = null) {
  const amt = (p) => gbp(Math.round(p / per));
  return h('div', { class: 'mo-cats' }, entries.map((e) => h('details', { class: 'mo-cat' },
    h('summary', {}, h('span', {}, h('i', { class: `mo-swatch ${viz(groupOf(e.cat))}` }), categoryLabel(e.cat)), h('span', { class: 'n' }, amt(e.total))),
    h('ul', { class: 'mo-places' }, e.places.map((p) => h('li', { class: p.name === UNNAMED ? 'muted' : '' }, h('span', {}, p.name),
      h('span', { class: 'n' }, ctx && p.name !== UNNAMED ? moveSelect(ctx, p.name, e.cat) : null, amt(p.amount))))))));
}

// One-off money between two days, by what it was (its note), biggest first.
function oneOffItems(money, from, to) {
  const by = {};
  for (const i of money.income) {
    if (i.day < from || i.day > to || !(i.oneOff || i.kind === 'refund')) continue;
    const k = i.note || (i.kind === 'refund' ? 'Refund' : 'One-off');
    by[k] = (by[k] ?? 0) + i.amount;
  }
  return Object.entries(by).sort((a, b) => b[1] - a[1]);
}
const itemRows = (items) => items.map(([note, v]) => h('tr', { class: 'mo-sub-row' }, h('td', {}, note), h('td', { class: 'n' }, gbp(v))));

function monthDetail(ctx, money, io, month) {
  const r = io.rows.find((x) => x.month === month);
  if (!r) return null;
  return h('div', { class: 'mo-month' },
    h('h4', {}, monthName(month, true)),
    catBreakdown(monthSpend(money, io, month), 1, ctx),
    h('table', { class: 'mo-table' }, h('tbody', {},
      h('tr', { class: 'mo-total' }, h('td', {}, 'Spent'), h('td', { class: 'n' }, gbp(r.spend))),
      h('tr', {}, h('td', {}, 'Came in'), h('td', { class: 'n' }, gbp(r.in))),
      r.regular ? h('tr', { class: 'mo-sub-row' }, h('td', {}, h('i', { class: 'mo-swatch mo-in' }), 'Pay (and interest)'), h('td', { class: 'n' }, gbp(r.regular))) : null,
      itemRows(oneOffItems(money, [`${month}-01`, io.from].sort().at(-1), [monthEnd(month), io.to].sort()[0])),
      h('tr', { class: 'mo-total' }, h('td', {}, 'Net'), h('td', { class: 'n' }, signed(r.net))))));
}

function inOutBlock(ctx, money, io) {
  const items = oneOffItems(money, io.from, io.to);
  const shown = GROUPS.map((_, i) => i).filter((gi) => io.rows.some((r) => byGroup(Object.fromEntries(monthSpend(money, io, r.month).map((e) => [e.cat, e.total])))[gi] > 0));
  const month = ctx.ui.moneyMonth && io.rows.some((r) => r.month === ctx.ui.moneyMonth) ? ctx.ui.moneyMonth : null;
  return h('div', {},
    h('ul', { class: 'mo-legend' },
      h('li', {}, h('i', { class: 'mo-in' }), 'Pay'), h('li', {}, h('i', { class: 'mo-in-once' }), 'One-off money in'),
      shown.map((gi) => h('li', {}, h('i', { class: viz(gi) }), GROUPS[gi].label))),
    inOutChart(ctx, money, io),
    month ? monthDetail(ctx, money, io, month) : h('p', { class: 'muted mo-note' }, 'Left bar in, right bar out. Tap a month to see where it went.'),
    items.length ? fold(`One-off money in since ${sinceText(io.from)}: ${gbp(io.totals.oneOff)}`,
      h('table', { class: 'mo-table' }, h('tbody', {}, itemRows(items)))) : null,
    fold('How this is worked out',
      h('p', { class: 'muted mo-note' },
        `From ${shortDate(io.from)} to ${shortDate(io.to)} (the last day on your statements): in ${gbp(io.totals.in)}, out ${gbp(io.totals.spend)}. `,
        'Pay is wages (and a little interest); one-off money is anything else that came in. ',
        'Money moved between your own accounts, into shares or into your Lifetime ISA isn\'t counted either way.')));
}

function categoryBlock(ctx, money, io) {
  let days = 0;
  for (let d = io.from; d <= io.to; d = addDays(d, 1)) if (isCovered(money, d)) days++;
  const months = days / (365.25 / 12);
  const perMonth = !!ctx.ui.moneyPerMonth && months >= 1;
  const set = (on) => { ctx.ui.moneyPerMonth = on; ctx.render(); };
  const all = wherePlaces(money, io.from, io.to);
  const once = all.filter((e) => ONE_OFF_CATS.includes(e.cat));
  return h('div', {},
    months >= 1 ? h('div', { class: 'mo-seg', role: 'group', 'aria-label': 'Show totals or a month' },
      h('button', { type: 'button', class: 'dl-btn', 'aria-pressed': String(!perMonth), onclick: () => set(false) }, 'Total'),
      h('button', { type: 'button', class: 'dl-btn', 'aria-pressed': String(perMonth), onclick: () => set(true) }, 'Per month')) : null,
    catBreakdown(all.filter((e) => !ONE_OFF_CATS.includes(e.cat)), perMonth ? months : 1, ctx),
    once.length ? h('h4', { class: 'mo-sub' }, perMonth ? 'One-off purchases (not averaged)' : 'One-off purchases') : null,
    once.length ? catBreakdown(once, 1, ctx) : null,
    h('p', { class: 'muted mo-note' }, perMonth
      ? `An average month over the ${months.toFixed(1)} months from ${shortDate(io.from)} to ${shortDate(io.to)}. Tap a category to see where it went.`
      : 'Tap a category to see where it went.'));
}

function compareBlock(ctx, money, doc) {
  const pick = ctx.ui.moneyCompare ?? { eu: true };
  const c = compare(money, doc, pick);
  const ga = byGroup(c.a.perWeek), gb = byGroup(c.b.perWeek);
  const hi = Math.max(1, ...ga, ...gb);
  const row = (i) => h('div', { class: 'mo-cmp-row' }, h('span', { class: 'mo-cmp-label' }, GROUPS[i].label),
    h('span', { class: 'mo-cmp-bars' },
      h('i', { class: 'mo-cmp-a', style: `width:${(ga[i] / hi) * 100}%`, title: `${c.a.label} ${gbp(ga[i])} a week` }),
      h('i', { class: 'mo-cmp-b', style: `width:${(gb[i] / hi) * 100}%`, title: `${c.b.label} ${gbp(gb[i])} a week` })),
    h('span', { class: 'mo-cmp-n' }, `${gbp(ga[i])} · ${gbp(gb[i])}`));
  const shown = GROUPS.map((_, i) => i).filter((i) => ga[i] || gb[i]);
  const range = (k) => {
    const v = ctx.ui.moneyRange?.[k] ?? {};
    const set = (which, val) => { ctx.ui.moneyRange = { ...(ctx.ui.moneyRange ?? {}), [k]: { ...v, [which]: val } }; };
    return h('span', { class: 'mo-range' },
      h('input', { type: 'date', value: v.from ?? '', 'aria-label': `Stretch ${k.toUpperCase()} from`, onchange: (e) => set('from', e.target.value) }),
      '–',
      h('input', { type: 'date', value: v.to ?? '', 'aria-label': `Stretch ${k.toUpperCase()} to`, onchange: (e) => set('to', e.target.value) }));
  };
  const go = () => {
    const r = ctx.ui.moneyRange ?? {};
    if (r.a?.from && r.a?.to && r.b?.from && r.b?.to) { ctx.ui.moneyCompare = { a: r.a, b: r.b }; ctx.render(); }
  };
  return h('div', { class: 'mo-cmp' },
    h('div', { class: 'mo-seg', role: 'group', 'aria-label': 'What to compare' },
      h('button', { type: 'button', class: 'dl-btn', 'aria-pressed': String(!!pick.eu), onclick: () => { ctx.ui.moneyCompare = { eu: true }; ctx.render(); } }, 'Salzburg vs UK'),
      h('button', { type: 'button', class: 'dl-btn', 'aria-pressed': String(!pick.eu), onclick: () => { ctx.ui.moneyCompare = { pick: true, a: ctx.ui.moneyRange?.a ?? {}, b: ctx.ui.moneyRange?.b ?? {} }; ctx.render(); } }, 'Two stretches')),
    pick.eu ? null : h('div', { class: 'mo-ranges' }, h('label', {}, 'A ', range('a')), h('label', {}, 'B ', range('b')), h('button', { type: 'button', class: 'dl-btn', onclick: go }, 'Compare')),
    pick.pick && !(pick.a?.from && pick.b?.from) ? h('p', { class: 'muted' }, 'Pick two stretches, then Compare.')
      : pick.eu && !(c.a.days && c.b.days) ? h('p', { class: 'muted' }, c.a.days ? 'Every day on your statements so far was in Salzburg.' : 'None of the days on your statements are marked as EU days yet. Mark them in EU days and this compares the two.')
      : h('div', {},
      h('p', { class: 'mo-cmp-head' }, h('span', {}, h('i', { class: 'mo-cmp-a' }), `${c.a.label}: ${gbp(c.a.total)} a week (${c.a.days} days)`), h('span', {}, h('i', { class: 'mo-cmp-b' }), `${c.b.label}: ${gbp(c.b.total)} a week (${c.b.days} days)`)),
      shown.length ? shown.map(row) : h('p', { class: 'muted' }, 'No spending on statements in those days yet.')));
}

// A date box that saves once he has finished with it. Each digit typed into a date box is a change of
// its own, and saving (which redraws the box) on the first would throw the rest away: typed dates save
// on Enter or on leaving the box, a date picked from the calendar a moment after it's picked. A date
// outside min–max is put back when he leaves.
export function dateBox({ value, label, min = null, max = null, save }) {
  let timer = null;
  let typing = false;
  const input = h('input', { type: 'date', value, 'aria-label': label, ...(min ? { min } : {}), ...(max ? { max } : {}) });
  const ok = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v) && (!min || v >= min) && (!max || v <= max);
  const commit = (leaving) => {
    clearTimeout(timer);
    timer = null;
    const v = input.value;
    if (v !== value && ok(v)) { value = v; save(v); } else if (leaving) input.value = value;
  };
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); commit(true); } else if (e.key !== 'Tab') typing = true;
  });
  input.addEventListener('change', () => { if (!typing) { clearTimeout(timer); timer = setTimeout(() => commit(false), 600); } });
  input.addEventListener('blur', () => { typing = false; commit(true); });
  return input;
}

// This pay period opened up: its days, the hours done and still booked, the rate, and what it comes to.
// Its first and last day can be changed when the payslip's dates differ from the cut-off: the last
// day is kept for this month, and a new first day moves the end of the month before.
function periodDetail(ctx, s, today) {
  const c = s.current;
  const setEnd = (period, to) => ctx.store.putCalendar(periodEndId(period), { status: 'active', period, to }, 'me');
  const reset = () => {
    if (c.endSet) ctx.store.putCalendar(periodEndId(c.period), { status: 'archived' }, 'me');
    if (c.startSet) ctx.store.putCalendar(periodEndId(prevMonth(c.period)), { status: 'archived' }, 'me');
  };
  const when = h('div', { class: 'mo-period-when' },
    h('label', {}, h('span', { class: 'muted' }, 'From'), dateBox({ value: c.from, max: c.to, label: 'First day of this pay period', save: (v) => setEnd(prevMonth(c.period), addDays(v, -1)) })),
    h('label', {}, h('span', { class: 'muted' }, 'to'), dateBox({ value: c.to, min: c.from, label: 'Last day of this pay period', save: (v) => setEnd(c.period, v) })),
    h('span', { class: 'muted' }, c.daysLeft === 0 ? 'ends today' : `${c.daysLeft} day${c.daysLeft === 1 ? '' : 's'} left`),
    c.endSet || c.startSet ? h('button', { type: 'button', class: 'mo-link', onclick: reset }, `back to the ${ordinal(s.pay.cutoff)}`) : null);
  const row = (label, value, cls = '') => h('tr', { class: cls }, h('td', {}, label), h('td', { class: 'n' }, value));
  const taxed = s.ratio < 1 ? `, less ${Math.round((1 - s.ratio) * 100)}% tax and NI (your last payslip)` : '';
  // When this period ends before today, the one before it is still to be paid: say so.
  const ex = s.expected;
  const earlier = ex.period < c.period
    ? h('p', { class: 'mo-note' }, h('b', {}, `${monthName(ex.period)} pay still to come: `),
      `${ex.hours} h from ${dayText(ex.from)} to ${dayText(ex.to)}${ex.net != null ? `, ~${pounds2(ex.net)}` : ''} on ${dayText(ex.payday)}.`)
    : null;
  // Its payslip is in: the hours are up in the month's pay, so only the dates are left to set here.
  if (s.slips.some((p) => p.period === c.period)) return h('div', { class: 'mo-period', id: 'mo-period' }, when,
    h('p', { class: 'muted mo-note' }, 'This period is on your payslip. Change the dates if the payslip covers different days.'));
  return h('div', { class: 'mo-period', id: 'mo-period' },
    when,
    earlier,
    h('table', { class: 'mo-table' }, h('tbody', {},
      row(h('span', {}, 'Done so far', h('small', { class: 'mo-period-sub' }, 'today included')), `${c.done} h`),
      row('Booked still to come', `${c.toCome} h`),
      c.shiftsToCome.length ? h('tr', { class: 'mo-sub-row' }, h('td', { colspan: 2 }, c.shiftsToCome.map((x) => `${x.day === today ? 'today' : dayText(x.day)} ${Math.round(x.minutes / 6) / 10} h`).join(' · '))) : null,
      row('This period', `${c.hours} h`, 'mo-total'),
      row(c.hourly == null ? 'Rate' : h('span', {}, 'Rate', h('small', { class: 'mo-period-sub' }, `${pounds2(s.pay.rate)} + ${s.pay.holidayPct}% holiday`)), c.hourly == null ? 'not set' : `${pounds2(c.hourly)}/h`),
      row(`Pay, ${dayText(c.payday)}`, c.net == null ? '—' : `~${pounds2(c.net)}`, 'mo-total'))),
    h('p', { class: 'muted mo-note' }, c.hourly == null
      ? 'Tell Claude your hourly rate to see the pay.'
      : `${c.hours} h × ${pounds2(c.hourly)}${taxed}. Shifts after ${dayText(c.to)} go into next month's pay. Change the dates when your payslip's differ.`));
}

function hoursBlock(ctx, doc, today) {
  const s = hoursSummary(doc, today);
  const open = !!ctx.ui.periodOpen;
  const paidSlip = s.slips.find((p) => p.period === s.current.period);
  const toggle = () => { ctx.ui.periodOpen = !open; ctx.render(); };
  return h('div', { class: 'mo-hours' },
    h('div', { class: 'mo-stats' },
      h('button', { type: 'button', class: `mo-stat mo-stat-btn${open ? ' on' : ''}`, 'aria-expanded': String(open), 'aria-controls': 'mo-period', onclick: toggle },
        h('span', { class: 'mo-n' }, `${paidSlip ? paidSlip.calendarHours : s.periodHours} h`), h('span', { class: 'mo-t' }, `${paidSlip ? 'your shifts ' : ''}this pay period (to ${shortDate(s.current.to)})`, h('i', { class: 'mo-more', 'aria-hidden': 'true' }, open ? '▴' : '▾'))),
      stat(`${s.weeklyAverage} h`, 'a week, last 8 weeks')),
    open ? periodDetail(ctx, s, today) : null,
    // The same chart as the Pay tile's, wider: weeks worked, this one, and the weeks booked ahead.
    weeksChart(doc, today, ctx.money?.() ?? null, { wide: true }),
    s.slips.length ? fold('Payslips against your calendar and RotaCloud',
      h('table', { class: 'mo-table mo-slips' }, h('thead', {}, h('tr', {}, h('th', {}, 'Paid'), h('th', { class: 'n' }, 'Hours'), h('th', { class: 'n' }, 'Calendar'), h('th', { class: 'n' }, 'RotaCloud'), h('th', { class: 'n' }, 'Net'))),
        h('tbody', {}, [...s.slips].reverse().map((p) => h('tr', {},
          h('td', {}, monthName(p.period, true), h('small', {}, `${shortDate(p.from)} – ${shortDate(p.to)}`)),
          h('td', { class: 'n' }, String(p.hours)),
          h('td', { class: `n${Math.abs(p.diff) >= 1 ? ' mo-diff' : ''}` }, String(p.calendarHours), p.diff ? h('small', {}, `${p.diff > 0 ? '+' : ''}${p.diff} h paid`) : h('small', {}, 'matches')),
          p.rotaHours == null ? h('td', { class: 'n muted' }, '—')
            : h('td', { class: `n${Math.abs(p.rotaDiff) >= 1 ? ' mo-diff' : ''}` }, String(p.rotaHours), p.rotaDiff ? h('small', {}, `${p.rotaDiff > 0 ? '+' : ''}${p.rotaDiff} h paid`) : h('small', {}, 'matches')),
          h('td', { class: 'n' }, pounds2(p.net), h('button', { type: 'button', class: 'mo-link mo-slip-x', title: `Remove the ${monthName(p.period)} payslip`, 'aria-label': `Remove the ${monthName(p.period)} payslip`,
            onclick: () => ctx.store.putCalendar(payslipId(p.period), { status: 'archived' }, 'me') }, '✕'))))))) : null,
    payslipForm(ctx, s),
    fold('How shifts are counted', h('p', { class: 'muted mo-note' }, 'Your shifts come from RotaCloud, within ten minutes of a change there. Each one counts unless its title says otherwise.')));
}

// A payslip he types in: the month it pays, hours paid, and pay before and after tax (two numbers off
// the payslip, so the take-home share stays right). The same record Claude's `hours` op writes; a
// month already there is replaced.
function payslipForm(ctx, s) {
  const f = (ctx.ui.slip ??= { period: s.expected.period < s.current.period ? s.expected.period : prevMonth(s.current.period), hours: '', gross: '', net: '' });
  const periods = [prevMonth(prevMonth(s.current.period)), prevMonth(s.current.period), s.current.period];
  const num = (v) => (/^\s*\d+(\.\d{1,2})?\s*$/.test(v) ? Number(v) : null);
  const ready = () => num(f.hours) != null && num(f.gross) != null && num(f.net) != null && num(f.net) <= num(f.gross);
  // Typing only switches the button on or off, so Tab to the next box never loses the cursor to a redraw.
  const refresh = () => { button.disabled = !ready(); };
  const field = (k, label, step) => h('label', {}, h('span', { class: 'muted' }, label),
    h('input', { type: 'number', min: 0, step, inputmode: 'decimal', value: f[k], 'aria-label': label, oninput: (e) => { f[k] = e.target.value; refresh(); } }));
  const button = h('button', { type: 'button', class: 'dl-btn', disabled: !ready(), onclick: () => save() }, 'Save payslip');
  const save = () => {
    const gross = num(f.gross), net = num(f.net);
    ctx.store.putCalendar(payslipId(f.period), { status: 'active', period: f.period, paid: null, from: null, to: null, hours: num(f.hours), holiday: 0,
      gross, tax: Math.round((gross - net) * 100) / 100, ni: 0, net }, 'me');
    ctx.ui.slip = null;
    ctx.ui.slipSaid = `Saved the ${monthName(f.period)} payslip.`;
  };
  return h('details', { class: 'mo-fold mo-slip-form', open: !!ctx.ui.slipOpen, ontoggle: (e) => { ctx.ui.slipOpen = e.target.open; } },
    h('summary', {}, 'Add a payslip'),
    ctx.ui.slipSaid ? h('p', { class: 'mo-note' }, ctx.ui.slipSaid) : null,
    h('div', { class: 'mo-slip-fields' },
      h('label', {}, h('span', { class: 'muted' }, 'Pay for'),
        h('select', { 'aria-label': "Which month's pay", onchange: (e) => { f.period = e.target.value; } },
          periods.map((m) => h('option', { value: m, selected: m === f.period }, monthName(m, true))))),
      field('hours', 'Hours paid', 0.25), field('gross', 'Pay before tax £', 0.01), field('net', 'Pay after tax £', 0.01)),
    h('p', { class: 'muted mo-note' }, 'The same numbers twice means no tax was taken, as usual. A month already there is replaced.'),
    button);
}

// The three big views behind the home screen's Money tiles (js/ui/home-money.js,
// docs/superpowers/specs/2026-12-09-money-first-home-design.md): what used to be one Money view,
// split up. Nothing in them changed.

// This month once its payslip is in: what he got, the hours in it and any it missed.
const paidStats = (p, today) => h('div', { class: 'mo-stats' },
  stat(pounds2(p.net), `${p.day <= today ? 'got paid' : 'to be paid'}, ${dayText(p.day)}`),
  stat(`${p.hours} h`, 'on the payslip'),
  p.missing ? stat(`${p.missing} h`, 'missing', 'warn') : null);

function paidBlock(p, today) {
  const row = (label, sub, value, cls = '') => h('tr', { class: cls }, h('td', {}, label, sub ? h('small', {}, sub) : null), h('td', { class: 'n' }, value));
  return h('div', { class: 'mo-paid' },
    h('table', { class: 'mo-table' }, h('tbody', {},
      row('Your shifts', `${dayText(p.from)} to ${dayText(p.to)}${p.to > today ? ', booked ones included' : ''}`, `${p.shiftHours} h`),
      row('On the payslip', null, `${p.hours} h`),
      p.missing ? row('Missing', p.missingGross != null ? `about ${pounds2(p.missingGross)} before tax and NI` : null, `${p.missing} h`, 'mo-total') : null,
      p.next.hours ? row(`Booked for ${monthName(p.next.period)} so far`, p.next.net != null ? `~${pounds2(p.next.net)} on ${dayText(p.next.payday)}` : null, `${p.next.hours} h`) : null)),
    p.missing ? h('p', { class: 'muted mo-note' }, 'When a corrected payslip comes, add it below: it replaces this one.') : null);
}

// Pay ⤢: Hours (shifts, what's booked, payslips, Add a payslip).
export function renderPayBig(ctx) {
  const doc = ctx.store.doc();
  const today = ctx.store.today();
  const p = payTile(doc, today);
  const s = moneySummary(ctx.money?.() ?? null, doc, today);
  return h('div', { class: 'big money' },
    p.paid ? paidStats(p.paid, today) : h('div', { class: 'mo-stats' },
      p.earned != null ? stat(`~${pounds2(p.earned)}`, `earned so far for ${monthName(p.period)}`) : null,
      stat(s.nextPay.net != null ? `~${pounds2(s.nextPay.net)}` : `${s.nextPay.hours} h`, `next pay, ${dayText(s.nextPay.payday)}`),
      stat(`${s.nextPay.hours} h`, 'in it')),
    p.paid ? bigSection(`${monthName(p.paid.period)} pay`, paidBlock(p.paid, today)) : null,
    bigSection('Hours', hoursBlock(ctx, doc, today)));
}

// Forecast ⤢: the answer and the chart, the London start date and plan lines on the left (held in
// view on a laptop); the assumptions, always open, on the right. Stacked on a phone.
export function renderForecastBig(ctx) {
  const doc = ctx.store.doc();
  const today = ctx.store.today();
  const money = ctx.money?.() ?? null;
  const io = money ? inOut(money) : null;
  const start = startDay(doc);
  const setStart = (v) => ctx.store.putCalendar(START_ID, { status: 'active', day: v }, 'me');
  const parts = io ? forecastParts(ctx, money, doc, today) : null;
  const settings = bigSection('Settings',
    h('label', { class: 'mo-start' }, 'London start date ', dateBox({ value: start, label: 'London start date', save: setStart })),
    money?.plan?.length ? h('ul', { class: 'mo-list' }, money.plan.map((p) => h('li', {}, `${monthName(p.month, true)} · ${p.label} · ${p.kind === 'income' ? '+' : '−'}${gbp(p.amount)}${p.cat ? ` (${categoryLabel(p.cat)})` : ''}`))) : null);
  if (!parts) return h('div', { class: 'big money' }, h('p', { class: 'mo-empty' }, 'The forecast starts from your statements: add them under Spending.'), settings);
  return h('div', { class: 'big money fc-page' },
    h('div', { class: 'fc-side' }, freshnessLine(money, doc, today), bigSection('Month by month to the start date', parts.answer), settings),
    parts.assumptions ? h('div', { class: 'fc-main' }, bigSection('Assumptions', parts.assumptions)) : null);
}

// Spending ⤢: adding statements and Undo, in and out, by category, Compare, Shops.
export function renderSpendingBig(ctx) {
  if (ctx.ui.mi) return h('div', { class: 'big money' }, importView(ctx));
  const doc = ctx.store.doc();
  const money = ctx.money?.() ?? null;
  const to = money ? lastCovered(money) : null;
  const io = money ? inOut(money) : null;
  // The "move this shop?" question sits outside the columns, stuck to the bottom of the sheet, so it
  // shows wherever the change was made (Shops is far down; a category's places are further up).
  return h('div', { class: 'mo-wrap' }, h('div', { class: 'big money' },
    io ? h('div', { class: 'mo-stats' }, stat(signed(io.totals.net), `net since ${sinceText(io.from)}`), stat(gbp(io.totals.spend), `spent since ${sinceText(io.from)}`)) : null,
    h('div', { class: 'mi-bar' },
      h('span', { class: to ? 'mi-to' : 'muted' }, to ? `Statements run to ${dayText(to)}` : 'No statements yet'),
      addStatementsButton(ctx),
      undoLine(ctx, money)),
    io ? bigSection(`In and out since ${sinceText(io.from)}`, inOutBlock(ctx, money, io)) : null,
    io ? bigSection(`By category since ${sinceText(io.from)}`, categoryBlock(ctx, money, io)) : null,
    money ? bigSection('Compare', h('details', { class: 'mo-fold', open: !!ctx.ui.compareOpen, ontoggle: (e) => { ctx.ui.compareOpen = e.target.open; } },
      h('summary', {}, 'Salzburg vs UK, or any two stretches'), compareBlock(ctx, money, doc))) : null,
    money ? bigSection('Shops', h('details', { class: 'mo-fold', open: !!ctx.ui.shopsOpen, ontoggle: (e) => { ctx.ui.shopsOpen = e.target.open; } },
      h('summary', {}, 'How the app sorts your shops: rename, change a category, forget one'), shopsBlock(ctx, money))) : null),
    moveConfirm(ctx));
}

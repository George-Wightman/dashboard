// The home screen's three Money tiles (docs/superpowers/specs/2026-12-09-money-first-home-design.md):
// Pay (the next pay, its hours done, booked and projected), Forecast to London (where he'll be on
// the start date, as a line that shows how sure each stretch is) and Spending (the latest statement
// month against a usual one). Each opens its slice of the old Money view (js/ui/money.js) with ⤢.

import { h } from './dom.js';
import { svg } from './svg.js';
import { shortWeekday } from '../dates.js';
import { gbp, categoryLabel, startDay } from '../money.js';
import { hoursSummary, ordinal } from '../hours.js';
import { forecastSettings, runForecast } from '../forecast.js';
import { payTile, forecastLine, forecastRange, freshness, spendingTile, weeklyHours, spendingMonths } from '../home-money.js';
import { catColour } from './money.js';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const monthName = (m) => MONTHS[Number(m.slice(5, 7)) - 1];
const dayMonth = (d) => `${Number(d.slice(8, 10))} ${monthName(d.slice(0, 7))}`;
const pounds = (n) => gbp(Math.round(n * 100));
const hrs = (n) => `${Number.isInteger(n) ? n : n.toFixed(1)} h`;
const hero = (number, caption) => h('p', { class: 'tile-hero' }, h('span', { class: 'tile-num' }, number), h('span', { class: 'tile-cap' }, caption));
const usualHours = (money, doc, today) => {
  try { return forecastSettings(money, doc).hours; } catch { return hoursSummary(doc, today).weeklyAverage; }
};

// A small bar chart for a tile's foot: one bar a column, each stacked from `parts` ({ n, cls }), an
// optional figure over it, a label under some, and a dashed line across at `line` ({ n, label }).
function barChart({ bars, line = null, aria, W = 300, H = 104 }) {
  const T = 14, B = 16, gap = W > 400 ? 8 : 4;
  const max = Math.max(...bars.map((b) => b.parts.reduce((t, p) => t + p.n, 0)), line?.n ?? 0, 1) * 1.08;
  const w = (W - gap * (bars.length - 1)) / bars.length;
  const Y = (v) => T + (1 - v / max) * (H - T - B);
  const cols = bars.map((b, i) => {
    const x = i * (w + gap);
    let top = H - B;
    const rects = b.parts.filter((p) => p.n > 0).map((p) => {
      const hgt = (H - B) - Y(p.n);
      top -= hgt;
      return svg('rect', { x, y: top, width: w, height: Math.max(hgt, 0), rx: 2.5, class: p.cls });
    });
    return svg('g', { class: b.now ? 'hm-now' : null },
      svg('title', {}, b.title),
      rects,
      b.figure ? svg('text', { x: x + w / 2, y: Math.max(top - 3, 9), 'text-anchor': 'middle', class: 'hm-fig' }, b.figure) : null,
      b.label ? svg('text', { x: x + w / 2, y: H - 3, 'text-anchor': 'middle', class: 'hm-axis' }, b.label) : null);
  });
  // A faint line in the gap before a bar that starts a new pay period, its date on hover.
  const breaks = bars.map((b, i) => (b.divide ? svg('g', { class: 'hm-period' },
    svg('title', {}, b.divide),
    svg('line', { x1: i * (w + gap) - gap / 2, x2: i * (w + gap) - gap / 2, y1: 0, y2: H - B }),
    svg('line', { x1: i * (w + gap) - gap / 2, x2: i * (w + gap) - gap / 2, y1: 0, y2: H - B, class: 'hm-period-hit' })) : null));
  return svg('svg', { class: 'hm-chart hm-bars', viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': aria },
    breaks,
    cols,
    line ? svg('line', { x1: 0, x2: W, y1: Y(line.n), y2: Y(line.n), class: 'hm-ref' }) : null);
}

// A chart's heading, with the dashed line's key beside it (kept off the bars, where it would collide).
const footHead = (text, line) => h('p', { class: 'hm-foot-head' }, h('span', {}, text),
  line ? h('span', { class: 'hm-ref-key' }, svg('svg', { viewBox: '0 0 18 6', class: 'hm-sample' }, svg('line', { x1: 0, y1: 3, x2: 18, y2: 3, class: 'hm-ref' })), line.label) : null);

// Hours week by week, the weeks ahead as booked so far, against the hours he's set: at the foot of
// the Pay tile, and wider (more weeks, each week's hours over its bar) on the Pay page.
export function weeksChart(doc, today, usual, { wide = false } = {}) {
  const weeks = wide ? weeklyHours(doc, today, 11, 4) : weeklyHours(doc, today);
  const every = wide ? 2 : 3;
  const bars = weeks.map((w, i) => ({
    now: w.now,
    parts: [{ n: w.done, cls: 'hm-b-done' }, { n: w.booked, cls: 'hm-b-booked' }],
    figure: wide && w.done + w.booked > 0 ? String(Math.round(w.done + w.booked)) : null,
    label: w.now ? 'now' : (i - weeks.findIndex((x) => x.now)) % every === 0 ? dayMonth(w.start) : null,
    title: `Week of ${dayMonth(w.start)}: ${hrs(w.done)} done${w.booked ? `, ${hrs(w.booked)} booked` : ''}`,
    divide: w.periodFrom ? `Pay period from ${dayMonth(w.periodFrom)}` : null,
  }));
  const line = usual > 0 ? { n: usual, label: `your set ${hrs(usual)}` } : null;
  return h('div', { class: 'hm-foot' },
    footHead('Hours a week', line),
    barChart({ bars, line, aria: `Hours each week: ${weeks.map((w) => hrs(w.done + w.booked)).join(', ')}`, ...(wide ? { W: 640, H: 150 } : {}) }));
}

// The Pay page's chart: his set hours come from the forecast's settings, as on the tile.
export function payPageChart(ctx, doc, today) {
  return weeksChart(doc, today, usualHours(ctx.money?.() ?? null, doc, today), { wide: true });
}

export function renderPayTile(ctx, { openPay } = {}) {
  const doc = ctx.store.doc();
  const today = ctx.store.today();
  const money = ctx.money?.() ?? null;
  const usual = usualHours(money, doc, today);
  const p = payTile(doc, today, usual);
  const all = p.done + p.booked + (p.projected?.hours ?? 0);
  const part = (cls, n) => (n > 0 ? h('i', { class: cls, style: `flex: ${n} 1 0` }) : null);
  return h('div', { class: 'tile-stack hm-pay' },
    hero(p.net != null ? pounds(p.net) : hrs(p.hours), `on ${shortWeekday(p.payday)} ${dayMonth(p.payday)} · ${hrs(p.hours)}`),
    all > 0 ? h('div', { class: 'hm-bar', role: 'img', 'aria-label': `${hrs(p.done)} done, ${hrs(p.booked)} booked${p.projected ? `, about ${hrs(p.projected.hours)} more at your usual hours` : ''}` },
      part('hm-done', p.done), part('hm-booked', p.booked), part('hm-proj', p.projected?.hours ?? 0)) : null,
    h('div', { class: 'hm-key' },
      h('span', {}, h('b', { class: 'hm-done' }), `${hrs(p.done)} done`),
      p.booked > 0 ? h('span', {}, h('b', { class: 'hm-booked' }), `${hrs(p.booked)} booked`) : null),
    p.projected
      ? h('p', { class: 'hm-note' }, h('b', { class: 'hm-proj' }),
        `+ about ${p.projected.net != null ? pounds(p.projected.net) : hrs(p.projected.hours)} if you work your usual ${hrs(usual)} a week to the ${ordinal(Number(p.to.slice(8, 10)))}`)
      : p.booked > 0 ? h('p', { class: 'hm-note' }, 'Booked to the end of the pay period.') : null,
    p.slipMissing ? h('button', { type: 'button', class: 'mo-link hm-slip', onclick: () => { ctx.ui.slipOpen = true; openPay?.(); } }, `Add ${monthName(p.slipMissing)}'s payslip`) : null,
    weeksChart(doc, today, usual));
}

// The forecast's line: time across, pot up; each stretch drawn as sure as it is. Behind it, from
// where the booked pay ends, a band between the pot at his last four weeks' hours and at a quiet
// spell's (js/home-money.js forecastRange), and a faint line for no more shifts at all.
function forecastChart(line, range) {
  const W = 300, H = 108, L = 4, R = 4, T = 8, B = 18;
  const pts = line.points;
  const cases = range ? [range.recent, range.quiet, range.none] : [];
  const t = (d) => Date.parse(d);
  const x0 = t(pts[0].day), x1 = t(pts.at(-1).day);
  const pots = [...pts.map((p) => p.pot), ...cases.flatMap((c) => c.points.map((p) => p.pot))];
  const lo = Math.min(...pots), hi = Math.max(...pots);
  const X = (d) => L + ((t(d) - x0) / Math.max(x1 - x0, 1)) * (W - L - R);
  const Y = (v) => T + (1 - (v - lo) / Math.max(hi - lo, 1)) * (H - T - B);
  const segs = [];
  for (let i = 1; i < pts.length; i++) {
    segs.push(svg('line', { x1: X(pts[i - 1].day), y1: Y(pts[i - 1].pot), x2: X(pts[i].day), y2: Y(pts[i].pot), class: `hm-line ${pts[i].kind}` }));
  }
  // The cases part from the last point that isn't a guess (the booked pay's month-end).
  const fork = [...pts].reverse().find((p) => p.kind !== 'trend');
  const path = (c) => [fork, ...c.points].map((p) => `${X(p.day).toFixed(1)},${Y(p.pot).toFixed(1)}`);
  const behind = range && fork && range.none.points.length ? [
    svg('polygon', { class: 'hm-band', points: [...path(range.recent), ...path(range.quiet).reverse()].join(' ') }),
    svg('polyline', { class: 'hm-none', points: path(range.none).join(' ') }),
  ] : [];
  const labels = pts.filter((p, i) => p.kind !== 'real' || i === 0).map((p) => svg('text', { x: X(p.day), y: H - 4, 'text-anchor': 'middle', class: 'hm-axis' }, monthName(p.day.slice(0, 7))));
  return svg('svg', { class: 'hm-chart', viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': `Your money each month to ${dayMonth(line.start)}: ${gbp(line.end)} at the end` },
    lo < 0 && hi > 0 ? svg('line', { x1: L, x2: W - R, y1: Y(0), y2: Y(0), class: 'hm-zero' }) : null,
    behind,
    segs,
    pts.length === 1 ? svg('circle', { cx: X(pts[0].day), cy: Y(pts[0].pot), r: 3, class: 'hm-dot' }) : null,
    labels);
}

// What each case ends at, highest first: "On 1 May: £3,820 at 14 h a week (last 4 weeks) · …".
function rangeLine(range, start) {
  const cases = [range.recent, range.quiet].sort((a, b) => b.end - a.end);
  // A quiet spell says which weeks it was, on hover.
  const item = (c, mark) => h('span', { title: c.from ? `Your quietest four working weeks in a row: ${dayMonth(c.from)} – ${dayMonth(c.to)}` : null },
    h('b', { class: mark }), h('strong', {}, gbp(c.end)), ` at ${hrs(c.hours)} (${c.label})`);
  return h('p', { class: 'hm-range' }, `On ${dayMonth(start)}: `,
    item(cases[0], 'hm-band-key'), ' · ', item(cases[1], 'hm-band-key'), ' · ',
    h('span', {}, h('b', { class: 'hm-none-key' }), h('strong', {}, gbp(range.none.end)), ' with no more shifts'));
}

export function renderForecastTile(ctx) {
  const doc = ctx.store.doc();
  const today = ctx.store.today();
  const money = ctx.money?.() ?? null;
  const settings = money ? forecastSettings(money, doc) : null;
  const fc = money ? runForecast({ money, doc, today, settings }) : null;
  if (!fc) return h('div', { class: 'tile-stack' }, h('p', { class: 'muted' }, `Add your statements under Spending to see where you'll be on ${dayMonth(startDay(doc))}.`));
  const line = forecastLine(money, fc, hoursSummary(doc, today).expected.period);
  const range = forecastRange({ money, doc, today, settings });
  const f = freshness(money, fc, today);
  const sample = (kind, label) => h('span', {}, svg('svg', { viewBox: '0 0 18 6', class: 'hm-sample' }, svg('line', { x1: 0, y1: 3, x2: 18, y2: 3, class: `hm-line ${kind}` })), label);
  return h('div', { class: 'tile-stack hm-forecast' },
    h('div', { class: 'hm-heroes' },
      hero(gbp(fc.end), `on ${dayMonth(fc.start)}`),
      // The low point only when it's below where he ends up: otherwise it's the same number twice.
      fc.lowest.pot < fc.end ? h('p', { class: 'hm-lowest' }, h('span', { class: 'hm-mid' }, gbp(fc.lowest.pot)), h('span', { class: 'tile-cap' }, `lowest, ${monthName(fc.lowest.month)}`)) : null),
    forecastChart(line, range),
    h('div', { class: 'hm-key' }, sample('real', 'statements'), sample('booked', 'booked shifts'), sample('trend', `your set ${hrs(settings.hours)} a week`)),
    range ? rangeLine(range, fc.start) : null,
    // Which balance it starts from lives on the Forecast page; here only when it's out of date.
    f.stale ? h('p', { class: 'hm-fresh stale' }, `From your pot on ${dayMonth(f.potDay)}. Add statements to bring it up to date.`) : null);
}

// The Forecast page's first line: the balance it starts from, and what's missing.
export function freshnessLine(money, doc, today) {
  const settings = forecastSettings(money, doc);
  const f = freshness(money, runForecast({ money, doc, today, settings }), today);
  if (!f.potDay) return null;
  return h('p', { class: `hm-fresh${f.stale ? ' stale' : ''}` },
    `From your pot on ${dayMonth(f.potDay)}`,
    f.needsNatwest ? ` · statements to ${dayMonth(f.statementsTo)}, add your NatWest balance` : '',
    f.stale ? '. Add statements to bring it up to date.' : '');
}

export function renderSpendingTile(ctx) {
  const money = ctx.money?.() ?? null;
  const s = spendingTile(money);
  if (!s) return h('div', { class: 'tile-stack' }, h('p', { class: 'muted' }, 'Open Spending and add your statements to see where your money goes.'));
  const max = Math.max(...s.cats.map((c) => c.amount), 1);
  return h('div', { class: 'tile-stack hm-spend' },
    hero(gbp(s.total), s.partial ? `in ${monthName(s.month)} so far (to ${dayMonth(s.to)})` : `in ${monthName(s.month)}${s.usual != null ? ` · usual ${gbp(s.usual)}` : ''}`),
    s.cats.length ? h('ul', { class: 'hm-cats' }, s.cats.map((c) => h('li', {},
      h('span', {}, categoryLabel(c.cat)),
      h('i', { class: `hm-catbar ${catColour(c.cat)}`, style: `width: ${Math.max(4, Math.round((c.amount / max) * 100))}%` }),
      h('span', { class: 'n' }, gbp(c.amount))))) : null,
    monthsChart(money, s));
}

// Spending's foot: each month's regular spending, against the usual month.
function monthsChart(money, s) {
  const months = spendingMonths(money, s.month);
  if (months.length < 2) return null;
  const k = (n) => (n >= 100000 ? `£${(n / 100000).toFixed(1)}k` : gbp(n));
  const bars = months.map((m) => ({
    // No "now" box here: the latest month is just where the statements end (it read as an extra bar).
    parts: [{ n: m.total, cls: m.full ? 'hm-b-spend' : 'hm-b-part' }],
    figure: k(m.total),
    label: monthName(m.month),
    title: `${monthName(m.month)}: ${gbp(m.total)}${m.full ? '' : ' so far'}`,
  }));
  const line = s.usual != null ? { n: s.usual, label: `usual ${gbp(s.usual)}` } : null;
  return h('div', { class: 'hm-foot' },
    footHead('A month, one-offs left out', line),
    barChart({ bars, line, aria: `Spending each month: ${months.map((m) => `${monthName(m.month)} ${gbp(m.total)}`).join(', ')}` }));
}


// The home screen's three Money tiles (docs/superpowers/specs/2026-12-09-money-first-home-design.md):
// Pay (the next pay, its hours done and booked), Forecast to London (where he'll be on
// the start date, as a line that shows how sure each stretch is) and Spending (the latest statement
// month against a usual one). Each opens its slice of the old Money view (js/ui/money.js) with ⤢.

import { h } from './dom.js';
import { svg } from './svg.js';
import { shortWeekday } from '../dates.js';
import { gbp, categoryLabel, startDay } from '../money.js';
import { hoursSummary } from '../hours.js';
import { forecastSettings, runForecast } from '../forecast.js';
import { payTile, forecastLine, forecastRange, freshness, spendingTile, weeklyHours, trimWeeks, spendingMonths, smoothSegments } from '../home-money.js';
import { catColour } from './money.js';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const monthName = (m) => MONTHS[Number(m.slice(5, 7)) - 1];
const dayMonth = (d) => `${Number(d.slice(8, 10))} ${monthName(d.slice(0, 7))}`;
const pounds = (n) => gbp(Math.round(n * 100));
const hrs = (n) => `${Number.isInteger(n) ? n : n.toFixed(1)} h`;
const hero = (number, caption) => h('p', { class: 'tile-hero' }, h('span', { class: 'tile-num' }, number), h('span', { class: 'tile-cap' }, caption));

// A small bar chart for a tile's foot: one bar a column, each stacked from `parts` ({ n, cls }), an
// optional figure over it (or at its foot, where the line can't cross it), a label under some, and a line across at each of `lines`
// ({ n, label, cls }; dashed unless `cls` says otherwise).
function barChart({ bars, lines = [], aria, figureAtBase = false, W = 300, H = 104 }) {
  const T = 14, B = 16, gap = W > 400 ? 8 : 4;
  const max = Math.max(...bars.map((b) => b.parts.reduce((t, p) => t + p.n, 0)), ...lines.map((l) => l.n), 1) * 1.08;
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
      b.figure ? svg('text', { x: x + w / 2, y: figureAtBase && H - B - top >= 20 ? H - B - 6 : Math.max(top - 3, 9), 'text-anchor': 'middle', class: 'hm-fig' }, b.figure) : null,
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
    lines.map((l) => svg('line', { x1: 0, x2: W, y1: Y(l.n), y2: Y(l.n), class: `hm-ref ${l.cls ?? ''}` })));
}

// A chart's heading, with its lines' keys beside it (kept off the bars, where it would collide).
const footHead = (text, lines = []) => h('p', { class: 'hm-foot-head' }, h('span', {}, text),
  lines.length ? h('span', { class: 'hm-ref-keys' }, lines.map((l) => h('span', { class: 'hm-ref-key' }, svg('svg', { viewBox: '0 0 18 6', class: 'hm-sample' }, svg('line', { x1: 0, y1: 3, x2: 18, y2: 3, class: `hm-ref ${l.cls ?? ''}` })), l.label))) : null);

// A bar chart drawn at the size of the space it's in, and again when that changes, so a tile has no
// gap above it. The box takes the space left (.hm-fill); the chart sits on top, so it can't push it.
function fillChart(opts) {
  const box = h('div', { class: 'hm-fill' }, barChart(opts));
  if (typeof ResizeObserver === 'function') {
    new ResizeObserver(([e]) => {
      const W = Math.round(e.contentRect.width), H = Math.round(e.contentRect.height);
      if (W > 0 && H > 0) box.replaceChildren(barChart({ ...opts, W, H }));
    }).observe(box);
  }
  return box;
}

// Hours week by week with each week's hours on its bar, the weeks ahead as booked so far, and two
// lines: what he has really averaged over the last eight full weeks, and the hours a week he has set
// for the forecast, named as that and never added to his pay. It fills the foot of the Pay tile, and is wider, with more weeks, on the Pay page.
export function weeksChart(doc, today, money, { wide = false } = {}) {
  const figureAtBase = true;
  const all = wide ? weeklyHours(doc, today, 11, 4) : weeklyHours(doc, today);
  const weeks = wide ? all : trimWeeks(all);
  const average = hoursSummary(doc, today).weeklyAverage;
  const forecast = money ? forecastSettings(money, doc).hours : 0;
  const lines = [
    average > 0 ? { n: average, label: `average ${hrs(average)}` } : null,
    forecast > 0 ? { n: forecast, label: `forecast ${hrs(forecast)}`, cls: 'hm-ref-set' } : null,
  ].filter(Boolean);
  const every = wide ? 2 : 3;
  const aria = `Hours each week: ${weeks.map((w) => hrs(w.done + w.booked)).join(', ')}${lines.map((l) => `; ${l.label}`).join('')}`;
  const bars = weeks.map((w, i) => ({
    now: w.now,
    parts: [{ n: w.done, cls: 'hm-b-done' }, { n: w.booked, cls: 'hm-b-booked' }],
    figure: w.done + w.booked > 0 ? String(Math.round(w.done + w.booked)) : null,
    label: w.now ? 'now' : (i - weeks.findIndex((x) => x.now)) % every === 0 ? dayMonth(w.start) : null,
    title: `Week of ${dayMonth(w.start)}: ${hrs(w.done)} done${w.booked ? `, ${hrs(w.booked)} booked` : ''}`,
    divide: w.periodFrom ? `Pay period from ${dayMonth(w.periodFrom)}` : null,
  }));
  return h('div', { class: 'hm-foot' },
    footHead('Hours a week', lines),
    wide ? barChart({ bars, lines, aria, figureAtBase, W: 640, H: 150 }) : fillChart({ bars, lines, aria, figureAtBase }));
}

export function renderPayTile(ctx, { openPay } = {}) {
  const doc = ctx.store.doc();
  const today = ctx.store.today();
  const p = payTile(doc, today);
  const part = (cls, n) => (n > 0 ? h('i', { class: cls, style: `flex: ${n} 1 0` }) : null);
  // What he's earned leads. With nothing worked yet this period, what's booked does; with nothing
  // booked either, the last payslip: never a bare £0.
  const last = hoursSummary(doc, today).slips.at(-1);
  const forMonth = p.period === today.slice(0, 7) ? 'this month' : `for ${monthName(p.period)}`;
  const payday = `${shortWeekday(p.payday)} ${dayMonth(p.payday)}`;
  const lead = p.net == null ? hero(hrs(p.hours), `${forMonth}`)
    : p.done > 0 ? hero(pounds(p.earned), `earned ${forMonth}`)
      : p.booked > 0 ? hero(pounds(p.net), `booked ${forMonth}`)
        : last ? hero(pounds(last.net), `earned for ${monthName(last.period)}`)
          : hero(pounds(0), `earned ${forMonth}`);
  return h('div', { class: 'tile-stack hm-pay' },
    // What he'll be paid with the booked shifts sits beside what he's earned, which leaves the chart the room.
    !p.paid && p.net != null && p.done > 0 && p.booked > 0
      ? h('div', { class: 'hm-heroes' }, lead,
        h('p', { class: 'hm-lowest' }, h('span', { class: 'hm-mid' }, pounds(p.net)), h('span', { class: 'tile-cap' }, `with booked, ${payday}`)))
      : lead,
    p.done + p.booked > 0 ? h('div', { class: 'hm-bar', role: 'img', 'aria-label': `${hrs(p.done)} ${p.paid ? 'paid' : 'done'}${p.booked ? `, ${hrs(p.booked)} booked` : ''}` },
      part('hm-done', p.done), part('hm-booked', p.booked)) : null,
    p.paid ? h('div', { class: 'hm-key' }, h('span', {}, h('b', { class: 'hm-done' }), `${hrs(p.hours)} ${p.paid.day <= today ? 'paid' : 'to be paid'} on ${payday}`))
      : h('div', { class: 'hm-key' },
        h('span', {}, h('b', { class: 'hm-done' }), `${hrs(p.done)} done`),
        p.booked > 0 ? h('span', {}, h('b', { class: 'hm-booked' }), `${hrs(p.booked)} booked`) : null),
    !p.paid && p.net != null && p.hours > 0 && !(p.done > 0 && p.booked > 0) ? h('p', { class: 'hm-note' }, `Paid on ${payday}`) : null,
    p.slipMissing ? h('button', { type: 'button', class: 'mo-link hm-slip', onclick: () => { ctx.ui.slipOpen = true; openPay?.(); } }, `Add ${monthName(p.slipMissing)}'s payslip`) : null,
    weeksChart(doc, today, ctx.money?.() ?? null));
}

// The forecast's line: time across, pot up; each stretch drawn as sure as it is. Behind it, from
// where the booked pay ends, a band between the pot at his last four weeks' hours and at a quiet
// spell's (js/home-money.js forecastRange), and a faint line for no more shifts at all.
function forecastChart(line, range) {
  const W = 300, H = 116, L = 5, R = 5, T = 18, B = 18;
  const pts = line.points;
  const cases = range ? [range.recent, range.quiet, range.none] : [];
  const t = (d) => Date.parse(d);
  const x0 = t(pts[0].day), x1 = t(pts.at(-1).day);
  const pots = [...pts.map((p) => p.pot), ...cases.flatMap((c) => c.points.map((p) => p.pot))];
  const lo = Math.min(...pots), hi = Math.max(...pots);
  const X = (d) => L + ((t(d) - x0) / Math.max(x1 - x0, 1)) * (W - L - R);
  const Y = (v) => T + (1 - (v - lo) / Math.max(hi - lo, 1)) * (H - T - B);
  const at = (p) => ({ x: X(p.day), y: Y(p.pot) });
  // One path per run of the same kind, so the dashes carry on across the months.
  const runs = [];
  smoothSegments(pts.map(at)).forEach((s, i) => {
    const kind = pts[i + 1].kind;
    if (runs.at(-1)?.kind === kind) runs.at(-1).d += s.curve;
    else runs.push({ kind, d: `M${s.from}${s.curve}` });
  });
  const segs = runs.map((r) => svg('path', { d: r.d, class: `hm-line ${r.kind}` }));
  // The cases part from the last point that isn't a guess (the booked pay's month-end, or the pot).
  const fork = [...pts].reverse().find((p) => p.kind !== 'trend');
  const path = (points) => { const s = smoothSegments(points); return s.length ? `${s[0].from}${s.map((x) => x.curve).join('')}` : ''; };
  const run = (c) => [fork, ...c.points.filter((p) => p.day >= pts.find((q) => q.kind === 'trend')?.day)].map(at);
  const back = (c) => { // the lower edge, right to left: the same curve mirrored, then put back
    const s = path(run(c).reverse().map((p) => ({ x: -p.x, y: p.y })));
    return s.replace(/(-?[\d.]+),(-?[\d.]+)/g, (_, x, y) => `${-x},${y}`);
  };
  const behind = range && fork && run(range.none).length > 1 ? [
    svg('path', { class: 'hm-band', d: `M${path(run(range.recent))}L${back(range.quiet)}Z` }),
    svg('path', { class: 'hm-none', d: `M${path(run(range.none))}` }),
  ] : [];
  // The first month, the pot's, and each month ahead; the end ones kept inside the chart.
  const pot = pts.filter((p) => p.kind === 'real').at(-1);
  const month = (p) => p.day.slice(0, 7);
  const named = pts.filter((p, i) => p.kind !== 'real' || i === 0 || p === pot)
    .filter((p, i, all) => month(p) !== month(all[i + 1] ?? { day: '' }));
  const labels = named.map((p) => svg('text', { x: X(p.day), y: H - 4, 'text-anchor': p === pts[0] ? 'start' : p === pts.at(-1) ? 'end' : 'middle', class: 'hm-axis' }, monthName(month(p))));
  // Where he is now: a dot on the pot, with the amount over it.
  const now = pot ? at(pot) : null;
  return svg('svg', { class: 'hm-chart', viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': `Your money each month to ${dayMonth(line.start)}: ${gbp(line.end)} at the end` },
    lo < 0 && hi > 0 ? svg('line', { x1: L, x2: W - R, y1: Y(0), y2: Y(0), class: 'hm-zero' }) : null,
    behind,
    segs,
    now ? [svg('circle', { cx: now.x, cy: now.y, r: 4, class: 'hm-dot' }, svg('title', {}, `Your pot on ${dayMonth(pot.day)}`)),
      svg('text', { x: Math.min(Math.max(now.x, 18), W - 18), y: now.y - 9, 'text-anchor': 'middle', class: 'hm-fig' }, gbp(pot.pot))] : null,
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
  const has = (kind) => line.points.some((p) => p.kind === kind);
  const sample = (kind, label) => h('span', {}, svg('svg', { viewBox: '0 0 18 6', class: 'hm-sample' }, svg('line', { x1: 0, y1: 3, x2: 18, y2: 3, class: `hm-line ${kind}` })), label);
  return h('div', { class: 'tile-stack hm-forecast' },
    h('div', { class: 'hm-heroes' },
      hero(gbp(fc.end), `on ${dayMonth(fc.start)}`),
      // The low point only when it's below where he ends up: otherwise it's the same number twice.
      fc.lowest.pot < fc.end ? h('p', { class: 'hm-lowest' }, h('span', { class: 'hm-mid' }, gbp(fc.lowest.pot)), h('span', { class: 'tile-cap' }, `lowest, ${monthName(fc.lowest.month)}`)) : null),
    forecastChart(line, range),
    h('div', { class: 'hm-key' }, has('real') ? sample('real', 'statements') : null, has('booked') ? sample('booked', 'booked shifts') : null, has('trend') ? sample('trend', `your set ${hrs(settings.hours)} a week`) : null),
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
  const lines = s.usual != null ? [{ n: s.usual, label: `usual ${gbp(s.usual)}` }] : [];
  return h('div', { class: 'hm-foot' },
    footHead('A month, one-offs left out', lines),
    barChart({ bars, lines, aria: `Spending each month: ${months.map((m) => `${monthName(m.month)} ${gbp(m.total)}`).join(', ')}` }));
}


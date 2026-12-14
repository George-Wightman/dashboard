// Money for Claude (js/money.js): the read, and importing a ledger Claude has built from his bank
// statements. The ledger is the private sync repo's money.json, beside data.json; an import merges
// into it (days, income and balances by day, plan lines by month and label, covered stretches join).

import { MONEY_PATH, validMoney, mergeMoney, potForecast, averageSpend, monthActuals, compare, categoryLabel, gbp, startDay, emptyMoney, lastCovered, inOut } from '../js/money.js';
import { hoursSummary } from '../js/hours.js';
import { bookedAhead, forecastSettings, forecastPresets, matchingPreset, withPreset, runForecast, hoursFor, monthlySpend, monthlyAway, SAFE_PENCE, FORECAST_ID } from '../js/forecast.js';

export async function readMoney(files) {
  const f = await files.read(MONEY_PATH);
  if (!f) return null;
  const doc = JSON.parse(f.text);
  if (!validMoney(doc)) throw new Error('money.json in the sync repo is malformed');
  return doc;
}

const cats = (o) => Object.entries(o).filter(([, v]) => v).sort((a, b) => b[1] - a[1]).map(([c, v]) => `${categoryLabel(c)} ${gbp(v)}`).join(', ');

export function moneyLines(money, doc, today) {
  const start = startDay(doc);
  const h = hoursSummary(doc, today);
  const out = [`Start date in London: ${start}`];
  out.push(`Next pay (${h.expected.period}): ${h.expected.hours} h${h.expected.net != null ? `, about £${h.expected.net.toFixed(2)}` : ''}`);
  if (!money) {
    out.push('No ledger yet. He adds his statements in the app (Money → Add statements); `money-import <file.json>` still works (see reference money).');
    return out;
  }
  const io = inOut(money);
  if (io) {
    const sign = (p) => `${p > 0 ? '+' : ''}${gbp(p)}`;
    out.push(`In and out since ${io.from}${money.since ? '' : ' (no `since` set: from the first statement day)'}: in ${gbp(io.totals.in)} (one-off ${gbp(io.totals.oneOff)}) · out ${gbp(io.totals.spend)} · net ${sign(io.totals.net)} · without one-offs ${sign(io.totals.netRegular)}`);
    for (const r of io.rows) out.push(`  ${r.month}: in ${gbp(r.in)}${r.oneOff ? ` (one-off ${gbp(r.oneOff)})` : ''} · out ${gbp(r.spend)} · net ${sign(r.net)}`);
    if (io.base && io.now) out.push(`Pot ${gbp(io.base.total)} on ${io.base.day} → ${gbp(io.now.total)} on ${io.now.day}${io.outside ? `; ${sign(io.outside)} of that change isn't income or spending (shares, savings)` : ''}`);
  }
  const fs = forecastSettings(money, doc);
  const fc = runForecast({ money, doc, today, settings: fs });
  if (fc) {
    const mine = doc?.calendar?.[FORECAST_ID]?.status === 'active';
    const h1 = (n) => (n == null ? '—' : `${n.toFixed(1)} h`);
    out.push(`Forecast to the start (${mine ? 'his slider settings' : 'the agreed figures'}): booked shifts${bookedAhead(doc, today).through ? ` (to ${bookedAhead(doc, today).through})` : ''} then ${fs.hours} h a week, ${gbp(monthlySpend(fs))} a month (${Object.entries(fs.spend).sort((a, b) => b[1] - a[1]).map(([c, v]) => `${categoryLabel(c)} ${gbp(v)}`).join(', ')}), ${fs.flights.count} flights at ${gbp(fs.flights.price)}`);
    if (fs.oneOffs.length) out.push(`  One-offs: ${fs.oneOffs.map((o) => `${o.label} ${o.amount > 0 ? '+' : ''}${gbp(o.amount)} in ${o.month}${o.on ? '' : ' (off)'}`).join(' · ')}`);
    out.push(`  From ${gbp(fc.from.total)} on ${fc.from.day}: ${fc.rows.map((r) => `${r.month} ${gbp(r.pot)}`).join(' · ')}`);
    if (monthlyAway(fs) !== monthlySpend(fs)) out.push(`  In Salzburg (his EU days): ${gbp(monthlyAway(fs))} a month (${cats(fs.away)})`);
    const presets = forecastPresets(money, doc);
    const on = matchingPreset(fs, presets);
    out.push(`  Spending presets (his hours, flights and one-offs stay): ${presets.map((p) => {
      const r = runForecast({ money, doc, today, settings: withPreset(fs, p) });
      return `${p.label}${p === on ? ' (showing)' : ''} ${gbp(monthlySpend(p))} a month → ${r ? gbp(r.end) : '—'}`;
    }).join(' · ')}`);
    out.push(`  Ends ${gbp(fc.end)}; lowest ${gbp(fc.lowest.pot)} (${fc.lowest.month}); keep ${gbp(SAFE_PENCE)} at ${h1(hoursFor({ money, doc, today, settings: fs, target: SAFE_PENCE }))} a week, break even at ${h1(hoursFor({ money, doc, today, settings: fs, target: fc.from.total }))}`);
  }
  const f = potForecast({ money, doc, today });
  // The forecast above is his plan (the app's Money and London both show where it ends). This one is the
  // plain average with no one-offs or Salzburg rate: a cross-check, never "what he'll have".
  out.push(`Statements cover up to ${lastCovered(money) ?? '—'}${fc ? '' : ` · what he'll have at the start: ${gbp(f.atStart)}`}`);
  // Since Dec 2026 the app reads his PDFs and sorts them itself (js/money-import.js): Claude's days end
  // the day before appFrom. Spending days the app wrote carry `sources` (t212, natwest).
  if (money.appFrom) out.push(`  Claude sorted the days before ${money.appFrom}; the app imports from then on${money.lastImport ? ` (last import ${money.lastImport.at.slice(0, 10)}, statements to ${money.lastImport.to})` : ''}. Importing a day yourself replaces what the app had for it.`);
  const avg = averageSpend(money, today);
  if (avg.months) out.push(`Average month (last ${avg.months} full): ${gbp(avg.total)} — ${cats(avg.spend)}`);
  out.push(fc
    ? `Month by month at the plain average, as a cross-check (no one-offs, no Salzburg rate; ends ${gbp(f.atStart)}; spend · income · pot after; ~ = planned):`
    : 'Month by month (spend · income · pot after; ~ = planned):');
  for (const r of f.rows) out.push(`  ${r.actual ? ' ' : '~'}${r.month}: ${gbp(r.spend)} · ${gbp(r.income)} · ${gbp(r.pot)}`);
  const m = monthActuals(money, today.slice(0, 7));
  if (m.days) out.push(`This month so far (${m.days} days on statements): ${gbp(m.total)} — ${cats(m.spend)}`);
  const c = compare(money, doc, { eu: true });
  if (c.a.days && c.b.days) out.push(`Per week in Salzburg ${gbp(c.a.total)} (${c.a.days} days) vs the UK ${gbp(c.b.total)} (${c.b.days} days)`);
  if (money.plan.length) out.push(`Plan lines: ${money.plan.map((p) => `${p.month} ${p.label} ${p.kind === 'income' ? '+' : ''}${gbp(p.amount)}`).join(' · ')}`);
  return out;
}

// Merges a local JSON file into money.json and saves it. Returns what changed in words.
export async function importMoney(files, text) {
  let add;
  try { add = JSON.parse(text); } catch { throw new Error('money-import needs a JSON file'); }
  const base = (await readMoney(files)) ?? emptyMoney();
  const merged = mergeMoney(base, { ...add, updated: new Date().toISOString() });
  if (!validMoney(merged)) throw new Error('That import doesn\'t fit money.json: amounts are whole pence, days YYYY-MM-DD, categories from the list, income kind pay|refund|other, and "covered" says which days the statements cover');
  await files.write(MONEY_PATH, `${JSON.stringify(merged)}\n`, 'money: import');
  const days = Object.keys(add.days ?? {}).length;
  return `Saved money.json: ${days} day${days === 1 ? '' : 's'} of spending, ${add.income?.length ?? 0} income, ${add.balances?.length ?? 0} balance${add.balances?.length === 1 ? '' : 's'}, ${add.plan?.length ?? 0} plan line${add.plan?.length === 1 ? '' : 's'} · covered up to ${lastCovered(merged)}`;
}

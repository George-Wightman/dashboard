// From statements read on the device (js/statements.js) to what goes into the ledger
// (docs/superpowers/specs/2026-12-09-money-without-claude-design.md). Each line is sorted by his rules
// (js/money-rules.js) or by an answer he gave this time; what neither covers is put to him in "Sort
// these". The result is an addition for mergeMoney (js/money.js): each statement's part of each day
// in `sources`, its interest and pay as income tagged with where it came from, the pot's balance, and
// the days covered. Days Claude already wrote are left alone. Importing the same files again changes
// nothing. Pure.

import { addDays, daysInMonth } from './dates.js';
import { mergeMoney, emptyMoney, monthActuals } from './money.js';
import { keyOf, payeeKey, shopFor, payeeFor, withShop, withPayee, withEverUp } from './money-rules.js';

export const BIG = 15000; // an unknown line over £150 is always asked about
const SOURCE = { 't212-card': 't212', 't212-invest': 't212', natwest: 'natwest' };
const monthOf = (d) => d.slice(0, 7);
const titled = (s) => s.replace(/\b([a-z])([a-z]*)/g, (_, a, b) => a.toUpperCase() + b);

// The words of a bank line without the kind of payment, references, dates and numbers.
export function payeeWords(text) {
  return keyOf(text).replace(/^(online transaction|automated credit|direct debit|standing order|card transaction|debit card transaction|cash withdrawal|faster payment|bill payment|transfer)\s+/, '')
    .split(' ').filter((w) => w && !['fp', 'via', 'mobile', 'pymt', 'tpp', 'limi', 'ltd'].includes(w)).join(' ');
}
export const isEverUp = (merchant) => /\bever ?up\b/.test(keyOf(merchant));
const isOwnTransfer = (text) => /^trading\b/.test(payeeKey(text)) || /\btruelayer\b/.test(keyOf(text));
// A shop's name as a place: as printed, without store numbers or references.
export const placeName = (merchant) => String(merchant).split(/\s+/).filter((w) => !/\d/.test(w)).join(' ').trim() || 'Unnamed';

// The last day Claude's imports cover: the app starts the day after. Once the app has imported,
// `appFrom` (its first day) marks where Claude's days end, quiet days of its own included.
export function claudeEnd(money) {
  if (money?.appFrom) return addDays(money.appFrom, -1);
  let end = null;
  for (const r of money?.covered ?? []) if (!end || r.to > end) end = r.to;
  return end;
}

// Every line of every statement, each with an id that stays the same when the same file is read again.
function linesOf(statements) {
  const out = [];
  for (const s of statements) {
    const seen = {};
    const id = (day, amount) => { const k = `${s.kind}|${day}|${amount}`; seen[k] = (seen[k] ?? 0) + 1; return `${k}|${seen[k]}`; };
    if (s.kind === 't212-card') for (const l of s.lines) out.push({ id: id(l.day, l.amount), file: s, source: 't212', kind: 'card', day: l.day, text: l.merchant, type: l.type, amount: l.amount });
    if (s.kind === 'natwest') for (const l of s.lines) out.push({ id: id(l.day, l.amount), file: s, source: 'natwest', kind: 'bank', day: l.day, text: l.text, amount: l.amount });
  }
  return out;
}

// What one line is: { spend: { cat, place } } | { income: { kind, oneOff, note } } | { skip: why } |
// { ask: reason, suggest }. `answer` (his, this time) wins over the rules.
function sortLine(line, rules, answer) {
  if (answer) {
    if (answer.transfer) return { skip: 'transfer', by: 'you' };
    if (answer.income) return { income: { kind: answer.income, oneOff: !!answer.oneOff, note: answer.note || null }, by: 'you' };
    if (answer.cat) return { spend: { cat: answer.cat, place: String(answer.place || placeName(line.text)).trim() }, by: 'you' };
  }
  if (line.kind === 'card') {
    if (line.type !== 'Purchase' && line.type !== 'Refund') return { ask: 'new', suggest: null };
    if (isEverUp(line.text)) return { ask: 'everup', suggest: null };
    const rule = shopFor(rules, line.text);
    if (rule) return { spend: { ...rule }, by: 'rule' };
    return { ask: Math.abs(line.amount) > BIG ? 'big' : 'new', suggest: null };
  }
  if (isOwnTransfer(line.text)) return { skip: 'transfer', by: 'rule' };
  const p = payeeFor(rules, line.text);
  if (p?.kind === 'transfer') return { skip: 'transfer', by: 'rule' };
  if (line.amount > 0 && (p?.kind === 'pay' || p?.kind === 'other')) return { income: { kind: p.kind, oneOff: !!p.oneOff, note: p.note ?? null }, by: 'rule' };
  if (line.amount < 0) {
    if (p?.kind === 'spend') return { spend: { cat: p.cat, place: p.place }, by: 'rule' };
    const shop = shopFor(rules, payeeWords(line.text));
    if (shop) return { spend: { ...shop }, by: 'rule' };
  }
  return { ask: 'payee', suggest: null };
}

// The whole import, before anything is saved. `statements` are readStatement results; ones that
// weren't read or don't add up are listed in `files` with why, and nothing of theirs is used.
// `natwestBalance` (pence) is his NatWest balance on the pot's day when no NatWest statement covers it.
export function planImport({ statements, money, rules, answers = {}, natwestBalance = null }) {
  const base = money ?? emptyMoney();
  const cut = claudeEnd(base);
  const start = cut ? addDays(cut, 1) : null;
  const files = [];
  const good = [];
  for (const s of statements) {
    if (!s.kind || !s.ok) { files.push({ kind: s.kind, from: s.from ?? null, to: s.to ?? null, ok: false, why: s.why ?? "Couldn't read it" }); continue; }
    const from = start && start > s.from ? start : s.from;
    const kinds = good.map((g) => g.s.kind);
    if (kinds.includes(s.kind)) { files.push({ kind: s.kind, from: s.from, to: s.to, ok: false, why: 'Two statements of the same kind: import one at a time.' }); continue; }
    good.push({ s, from, to: s.to });
    files.push({ kind: s.kind, from, to: s.to, printedFrom: s.from, ok: true, why: null, skipped: from > s.from ? { from: s.from, to: addDays(from, -1) < s.to ? addDays(from, -1) : s.to } : null, empty: from > s.to });
  }
  const stretch = (kind) => good.find((g) => g.s.kind === kind);
  const inside = (line) => { const g = good.find((x) => x.s === line.file); return g && line.day >= g.from && line.day <= g.to; };

  const every = linesOf(good.map((g) => g.s));
  const all = every.filter(inside);
  const learned = cut ? learnFromClaude(every.filter((l) => l.day <= cut), base, rules) : { shops: [], payees: [], everup: [] };
  rules = applyLearned(rules, learned);
  const sorted = [], toSort = [];
  for (const line of all) {
    const r = sortLine(line, rules, answers[line.id]);
    const row = { id: line.id, source: line.source, kind: line.kind, day: line.day, text: line.kind === 'card' ? line.text : titled(payeeWords(line.text)) || line.text, raw: line.text, amount: line.amount, ...r };
    if (r.ask) toSort.push(row); else sorted.push(row);
  }

  // Each statement's part of each day: its days with lines, and its days already in the ledger (so a
  // line that moved or went is taken away).
  const sources = {};
  const touch = (day, src) => (((sources[day] ??= {})[src]) ??= { cats: {}, places: {} });
  for (const g of good) {
    const src = SOURCE[g.s.kind];
    if (g.s.kind === 't212-invest') continue;
    for (const [day, parts] of Object.entries(base.sources ?? {})) if (parts[src] && day >= g.from && day <= g.to) touch(day, src);
  }
  for (const r of sorted) {
    if (!r.spend) continue;
    // Spending out of the bank is money out (negative); on the card a purchase is positive.
    const v = r.kind === 'bank' ? -r.amount : r.amount;
    const part = touch(r.day, r.source);
    part.cats[r.spend.cat] = (part.cats[r.spend.cat] ?? 0) + v;
    const ps = (part.places[r.spend.cat] ??= {});
    ps[r.spend.place] = (ps[r.spend.place] ?? 0) + v;
  }
  for (const parts of Object.values(sources)) for (const part of Object.values(parts)) {
    part.cats = Object.fromEntries(Object.entries(part.cats).filter(([, v]) => v));
    for (const [c, ps] of Object.entries(part.places)) {
      part.places[c] = Object.fromEntries(Object.entries(ps).filter(([, v]) => v));
      if (!Object.keys(part.places[c]).length) delete part.places[c];
    }
  }

  // Income: pay and other money from the bank, line by line; interest and cashback a line a month.
  const income = [];
  const dropIncome = [];
  for (const r of sorted) if (r.income) income.push({ day: r.day, amount: r.amount, kind: r.income.kind, ...(r.income.oneOff ? { oneOff: true } : {}), ...(r.income.note ? { note: r.income.note } : {}), source: r.source });
  const nat = stretch('natwest');
  if (nat && nat.from <= nat.to) dropIncome.push({ source: 'natwest', from: nat.from, to: nat.to });
  const inv = stretch('t212-invest');
  if (inv && inv.from <= inv.to) {
    dropIncome.push({ source: 't212', from: inv.from, to: inv.to });
    const byMonth = {};
    for (const i of inv.s.income) {
      if (i.day < inv.from || i.day > inv.to) continue;
      const k = `${monthOf(i.day)}|${i.what}`;
      const e = (byMonth[k] ??= { month: monthOf(i.day), what: i.what, amount: 0, last: i.day });
      e.amount += i.amount;
      if (i.day > e.last) e.last = i.day;
    }
    for (const e of Object.values(byMonth)) {
      const monthEnd = `${e.month}-${String(daysInMonth(`${e.month}-01`)).padStart(2, '0')}`;
      const day = [monthEnd, inv.to].sort()[0];
      if (e.amount) income.push({ day, amount: e.amount, kind: 'other', note: e.what === 'interest' ? 'Interest' : 'Cashback', source: 't212' });
    }
  }

  // The pot: Trading 212's cash plus NatWest, on the Trading 212 statement's last day.
  let balance = null;
  if (inv && inv.from <= inv.to) {
    const day = inv.to;
    let natwest = null;
    if (nat && nat.s.from <= day && nat.s.to >= day) natwest = nat.s.opening + nat.s.lines.filter((l) => l.day <= day).reduce((t, l) => t + l.amount, 0);
    else if (Number.isInteger(natwestBalance)) natwest = natwestBalance;
    balance = { day, t212: inv.s.cash, natwest, total: natwest == null ? null : inv.s.cash + natwest, needsNatwest: natwest == null };
  }

  // Covered: the days every spending statement in this import covers.
  const spendFiles = good.filter((g) => g.s.kind !== 't212-invest' && g.from <= g.to);
  const covered = spendFiles.length
    ? [{ from: spendFiles.map((g) => g.from).sort().at(-1), to: spendFiles.map((g) => g.to).sort()[0] }].filter((c) => c.from <= c.to)
    : [];

  // New card days no NatWest statement reaches: his pay and bills go through NatWest, so those days
  // would show no pay. Said, not refused: NatWest added later slots in by its own source.
  const cardNew = good.find((g) => g.s.kind === 't212-card' && g.from <= g.to);
  const natNew = good.find((g) => g.s.kind === 'natwest' && g.from <= g.to);
  let noBank = null;
  if (cardNew) {
    const from = natNew && natNew.to >= cardNew.from ? addDays(natNew.to, 1) : cardNew.from;
    if (from <= cardNew.to) noBank = { from, to: cardNew.to };
  }

  const firstDay = good.filter((g) => g.from <= g.to).map((g) => g.from).sort()[0] ?? null;
  const add = {
    sources, income, dropIncome, covered,
    ...(!base.appFrom && firstDay ? { appFrom: firstDay } : {}),
    balances: balance?.total != null ? [{ day: balance.day, total: balance.total }] : [],
  };
  const after = mergeMoney(base, add);
  const months = [...new Set([...Object.keys(sources), ...income.map((i) => i.day)].map(monthOf))].sort();
  const changes = months.map((m) => {
    const a = monthActuals(base, m), b = monthActuals(after, m);
    return { month: m, before: { out: a.total, in: a.income + a.oneOff }, after: { out: b.total, in: b.income + b.oneOff } };
  }).filter((c) => c.before.out !== c.after.out || c.before.in !== c.after.in);
  return { add, after, files, sorted, toSort, skipped: cut, balance, changes, learned, rules, noBank };
}

// What Claude's sorting of the same days teaches: a line on a day Claude already wrote, whose
// amount matches exactly one place that day (and isn't already a rule), says what that shop or payee
// is. Card lines group by merchant and day first (two coffees, one place). EverUp lines name the shops
// his gift cards go to; bank money in matching his income names the payee as pay or other money.
export function learnFromClaude(lines, money, rules) {
  const shops = [], payees = [], everup = [];
  const seen = new Set();
  const groups = {};
  for (const l of lines) {
    if (l.kind === 'card' && l.type !== 'Purchase') continue;
    const k = `${l.kind}|${l.day}|${l.kind === 'card' ? keyOf(l.text) : payeeKey(l.text)}|${l.kind === 'card' && isEverUp(l.text) ? l.amount : ''}`;
    const g = (groups[k] ??= { ...l, amount: 0 });
    g.amount += l.amount;
  }
  for (const g of Object.values(groups)) {
    const day = money.places?.[g.day] ?? {};
    const spent = g.kind === 'bank' ? -g.amount : g.amount;
    const hits = [];
    for (const [cat, ps] of Object.entries(day)) for (const [place, v] of Object.entries(ps)) if (v === spent) hits.push({ place, cat });
    if (g.kind === 'card') {
      if (hits.length !== 1) continue;
      if (isEverUp(g.text)) { everup.push(hits[0]); continue; }
      const k = keyOf(g.text);
      if (!k || rules.shops[k] || seen.has(k)) continue;
      seen.add(k);
      shops.push({ merchant: g.text, ...hits[0] });
    } else {
      const k = payeeKey(g.text);
      if (!k || rules.payees[k] || seen.has(`p:${k}`) || isOwnTransfer(g.text)) continue;
      if (g.amount > 0) {
        const inc = (money.income ?? []).filter((i) => i.day === g.day && i.amount === g.amount);
        if (inc.length !== 1) continue;
        seen.add(`p:${k}`);
        payees.push({ text: g.text, rule: { kind: inc[0].kind === 'pay' ? 'pay' : 'other', ...(inc[0].oneOff ? { oneOff: true } : {}), ...(inc[0].note ? { note: inc[0].note } : {}) } });
      } else if (hits.length === 1) {
        seen.add(`p:${k}`);
        payees.push({ text: g.text, rule: { kind: 'spend', ...hits[0] } });
      }
    }
  }
  return { shops, payees, everup };
}

function applyLearned(rules, learned) {
  let out = rules;
  for (const s of learned.shops) out = withShop(out, s.merchant, s);
  for (const p of learned.payees) out = withPayee(out, p.text, p.rule);
  // The shops EverUp cards went to, the most frequent last so it ends up first.
  const n = {};
  for (const e of learned.everup) n[e.place] = { ...e, count: (n[e.place]?.count ?? 0) + 1 };
  for (const e of Object.values(n).sort((a, b) => a.count - b.count)) out = withEverUp(out, e);
  return out;
}

// His rules with the answers he asked to keep ("always").
export function rulesAfter(rules, plan, answers) {
  let out = plan.rules ?? rules;
  for (const row of [...plan.sorted, ...plan.toSort]) {
    const a = answers[row.id];
    if (a?.cat && row.kind === 'card' && isEverUp(row.text)) { out = withEverUp(out, { place: a.place || 'EverUp gift card', cat: a.cat }); continue; }
    if (!a?.always) continue;
    if (row.kind === 'card') {
      if (a.cat) out = withShop(out, row.text, { place: a.place || placeName(row.text), cat: a.cat });
    } else if (a.transfer) out = withPayee(out, row.raw ?? row.text, { kind: 'transfer' });
    else if (a.income) out = withPayee(out, row.raw ?? row.text, { kind: a.income, ...(a.oneOff ? { oneOff: true } : {}), ...(a.note ? { note: a.note } : {}) });
    else if (a.cat) out = withPayee(out, row.raw ?? row.text, { kind: 'spend', cat: a.cat, place: a.place || row.text });
  }
  return out;
}

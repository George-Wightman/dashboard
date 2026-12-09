// How the app sorts statement lines by itself (docs/superpowers/specs/2026-12-09-money-without-claude-design.md):
// `money-rules.json` in the private sync repo, beside money.json. `shops` turns a card merchant into
// a place and a category; `payees` says what a bank line to or from someone is (pay, other money in,
// a transfer between his own accounts, or spending). Started from the places Claude already sorted,
// and every answer he gives in "Sort these" adds one. Also moving or renaming a place across the
// ledger, for when he changes his mind about one. Pure.

import { CATEGORY_IDS } from './money.js';

export const RULES_PATH = 'money-rules.json';
export const RULES_KEY = 'dash_money_rules';
export const PAYEE_KINDS = ['pay', 'other', 'transfer', 'spend'];

export const emptyRules = () => ({ v: 1, shops: {}, payees: {} });

const isCat = (c) => CATEGORY_IDS.includes(c);
const name = (p) => typeof p === 'string' && p.trim().length > 0 && p.length <= 80;

export function validRules(r) {
  if (!r || typeof r !== 'object' || r.v !== 1) return false;
  if (!r.shops || typeof r.shops !== 'object' || !r.payees || typeof r.payees !== 'object') return false;
  if (!Object.values(r.shops).every((s) => s && name(s.place) && isCat(s.cat))) return false;
  if (r.everup != null && !(Array.isArray(r.everup) && r.everup.every((s) => s && name(s.place) && isCat(s.cat)))) return false;
  return Object.values(r.payees).every((p) => p && PAYEE_KINDS.includes(p.kind)
    && (p.kind !== 'spend' || (name(p.place) && isCat(p.cat)))
    && (p.oneOff == null || typeof p.oneOff === 'boolean') && (p.note == null || typeof p.note === 'string'));
}

// A merchant or payee as a key: lower case, apostrophes gone, anything else not a letter or digit a
// space, and any word with a digit in it dropped (store numbers, references, dates).
export function keyOf(text) {
  return String(text ?? '').toLowerCase().replace(/['’`]/g, '').replace(/[^a-z0-9]+/g, ' ').split(' ')
    .filter((w) => w && !/\d/.test(w)).join(' ');
}

// What kind of bank line it is comes first on a NatWest line ("Automated Credit SAM JONES …"); the
// payee is the two words after it, so a different reference each time still finds the same rule.
const KINDS = /^(online transaction|automated credit|direct debit|standing order|card transaction|debit card transaction|cash withdrawal|faster payment|bill payment|transfer)\s+/;
export function payeeKey(text) {
  return keyOf(text).replace(KINDS, '').split(' ').filter(Boolean).slice(0, 2).join(' ');
}

// Every place in the ledger as a shop rule, in the category where most of its money is.
export function seedRules(money, rules = emptyRules()) {
  const totals = {};
  for (const cats of Object.values(money?.places ?? {})) {
    for (const [c, ps] of Object.entries(cats)) for (const [p, v] of Object.entries(ps)) ((totals[p] ??= {})[c] = (totals[p][c] ?? 0) + v);
  }
  const out = structuredClone(rules);
  for (const [place, byCat] of Object.entries(totals)) {
    const k = keyOf(place);
    if (!k || out.shops[k]) continue;
    const cat = Object.entries(byCat).sort((a, b) => b[1] - a[1])[0][0];
    out.shops[k] = { place, cat };
  }
  return out;
}

// The rule for a merchant: its own, else the longest rule whose words start the merchant's.
export function shopFor(rules, merchant) {
  const k = keyOf(merchant);
  if (!k) return null;
  if (rules.shops[k]) return rules.shops[k];
  let best = null;
  for (const [rk, s] of Object.entries(rules.shops)) {
    if (k.startsWith(`${rk} `) && (!best || rk.length > best[0].length)) best = [rk, s];
  }
  return best ? best[1] : null;
}

export function payeeFor(rules, text) {
  const k = payeeKey(text);
  return k ? rules.payees[k] ?? null : null;
}

export function withShop(rules, merchant, { place, cat }) {
  const out = structuredClone(rules);
  out.shops[keyOf(merchant)] = { place: String(place).trim(), cat };
  return out;
}
// The shops his EverUp gift cards were for, most recent first: offered as one-tap answers.
export function withEverUp(rules, { place, cat }) {
  const out = structuredClone(rules);
  out.everup = [{ place: String(place).trim(), cat }, ...(out.everup ?? []).filter((s) => s.place !== String(place).trim())].slice(0, 8);
  return out;
}
export function withoutShop(rules, key) {
  const out = structuredClone(rules);
  delete out.shops[key];
  return out;
}
export function withPayee(rules, text, rule) {
  const out = structuredClone(rules);
  out.payees[payeeKey(text)] = structuredClone(rule);
  return out;
}
export function withoutPayee(rules, key) {
  const out = structuredClone(rules);
  delete out.payees[key];
  return out;
}

// Every rule that names `place` now says `to` (and `cat`, when given).
export function retargetRules(rules, place, { to = place, cat = null } = {}) {
  const out = structuredClone(rules);
  for (const s of [...Object.values(out.shops), ...Object.values(out.payees)]) {
    if (s.place !== place) continue;
    s.place = to;
    if (cat) s.cat = cat;
  }
  return out;
}

// Applies `fn(cats, places, isSource)` → [cats, places] to each day's totals and each of its sources.
function eachDay(money, fn) {
  const out = structuredClone(money);
  for (const day of Object.keys(out.places ?? {})) {
    const [cats, places] = fn(out.days[day] ?? {}, out.places[day], false);
    out.days[day] = cats;
    if (Object.keys(places).length) out.places[day] = places; else delete out.places[day];
  }
  for (const parts of Object.values(out.sources ?? {})) {
    for (const part of Object.values(parts)) { const [cats, places] = fn(part.cats, part.places ?? {}, true); part.cats = cats; part.places = places; }
  }
  return out;
}

const add = (o, k, v) => { o[k] = (o[k] ?? 0) + v; };
const tidy = (cats) => Object.fromEntries(Object.entries(cats).filter(([, v]) => v));

// Moves every penny spent at `place` into category `toCat`, on every day (Claude's days too).
// `from` is how much left each category; `moved` the total. The days and places still add up.
export function moveShop(money, place, toCat) {
  const from = {};
  const out = eachDay(money, (cats, places, isSource) => {
    const c2 = { ...cats }, p2 = structuredClone(places);
    for (const [c, ps] of Object.entries(places)) {
      if (c === toCat || !ps[place]) continue;
      const v = ps[place];
      // The sources are the same money split by statement: counted once, from the days.
      if (!isSource) add(from, c, v);
      add(c2, c, -v); add(c2, toCat, v);
      delete p2[c][place];
      if (!Object.keys(p2[c]).length) delete p2[c];
      (p2[toCat] ??= {})[place] = (p2[toCat][place] ?? 0) + v;
    }
    return [tidy(c2), p2];
  });
  return { money: out, from, moved: Object.values(from).reduce((t, v) => t + v, 0) };
}

// Calls `place` by a new name everywhere; one with that name already there takes its money.
export function renameShop(money, place, to) {
  if (place === to) return structuredClone(money);
  return eachDay(money, (cats, places) => {
    const p2 = structuredClone(places);
    for (const ps of Object.values(p2)) {
      if (ps[place] == null) continue;
      ps[to] = (ps[to] ?? 0) + ps[place];
      delete ps[place];
    }
    return [cats, p2];
  });
}

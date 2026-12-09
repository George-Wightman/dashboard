// Money without Claude (docs/superpowers/specs/2026-12-09-money-without-claude-design.md), on screen:
// "Add statements" in Money's big view. He picks the PDFs; they're read here on the device
// (js/pdftext.js, js/statements.js), sorted by his rules (js/money-import.js), and he sees each file
// checked against its own totals, sorts what's new with a tap, can change any line, and saves. Also
// "Shops": every rule, to rename a place, move it to another category (its money moves too) or forget
// it; and the confirm line any move shows first. The state lives in ctx.ui so a redraw keeps it.

import { h } from './dom.js';
import { CATEGORIES, categoryLabel, gbp, emptyMoney, lastCovered } from '../money.js';
import { seedRules, moveShop, renameShop, retargetRules, withoutShop } from '../money-rules.js';
import { planImport, rulesAfter, placeName, isEverUp } from '../money-import.js';
import { KINDS, readStatement } from '../statements.js';
import { shortDate, shortWeekday } from '../dates.js';

const dayText = (d) => `${shortWeekday(d)} ${shortDate(d)}`;
const pounds = (p) => `${p < 0 ? '−' : ''}£${(Math.abs(p) / 100).toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const monthName = (m) => `${MONTHS[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}`;

const rulesNow = (ctx, money) => ctx.rules?.() ?? seedRules(money);

// ---- starting ----

export function addStatementsButton(ctx) {
  return h('button', { type: 'button', class: 'dl-btn primary mi-add', onclick: () => { ctx.ui.mi = { stage: 'pick', statements: [], names: [], answers: {}, natwest: '' }; ctx.render(); } }, 'Add statements');
}

async function readFiles(ctx, files) {
  const mi = ctx.ui.mi;
  mi.stage = 'reading';
  mi.error = null;
  ctx.render();
  try {
    const { pdfPages } = await import('../pdftext.js');
    for (const f of files) {
      let s;
      try { s = readStatement(await pdfPages(await f.arrayBuffer())); } catch (e) { s = { kind: null, why: `Couldn't open it as a PDF (${e.message}).` }; }
      mi.statements.push(s);
      mi.names.push(f.name);
    }
    mi.stage = 'review';
  } catch (e) {
    mi.stage = 'pick';
    mi.error = `The PDF reader didn't load (${e.message}). It needs the internet the first time.`;
  }
  ctx.render();
}

// ---- the import view ----

export function importView(ctx) {
  const mi = ctx.ui.mi;
  const money = ctx.money?.() ?? emptyMoney();
  const close = () => { ctx.ui.mi = null; ctx.render(); };
  const head = h('div', { class: 'mi-head' }, h('h3', {}, 'Add statements'), h('button', { type: 'button', class: 'mo-link', onclick: close }, mi.stage === 'saved' ? 'Back to Money' : 'Cancel'));
  if (mi.stage === 'saved') {
    return h('div', { class: 'mi' }, head,
      h('p', {}, h('b', {}, 'Saved. '), `Your statements now run to ${dayText(mi.to)}.`),
      mi.learned ? h('p', { class: 'muted mo-note' }, mi.learned) : null,
      h('button', { type: 'button', class: 'dl-btn', onclick: close }, 'Done'));
  }
  const input = h('input', { type: 'file', accept: 'application/pdf,.pdf', multiple: true, class: 'mi-file', 'aria-label': 'Statement PDFs',
    onchange: (e) => { const files = [...e.target.files]; if (files.length) readFiles(ctx, files); } });
  const pick = h('div', { class: 'mi-pick' },
    h('p', { class: 'mo-note' }, 'Download your Trading 212 ', h('b', {}, 'card statement'), ' and ', h('b', {}, 'account (activity) statement'),
      ' for the same dates (in the app: Account → Statements), and your NatWest statement if you have one. Pick them all here. They\'re read on this device and never uploaded.'),
    h('label', { class: 'dl-btn mi-pick-btn' }, mi.statements.length ? 'Add another file' : 'Choose PDFs', input),
    mi.error ? h('p', { class: 'mi-bad' }, mi.error) : null);
  if (mi.stage === 'pick' && !mi.statements.length) return h('div', { class: 'mi' }, head, pick);
  if (mi.stage === 'reading') return h('div', { class: 'mi' }, head, h('p', { class: 'muted' }, 'Reading…'));

  const rules = rulesNow(ctx, money);
  const natwestBalance = /^\s*-?\d+(\.\d{1,2})?\s*$/.test(mi.natwest) ? Math.round(Number(mi.natwest) * 100) : null;
  const plan = planImport({ statements: mi.statements, money, rules, answers: mi.answers, natwestBalance });
  const set = (id, answer) => { if (answer) mi.answers[id] = answer; else delete mi.answers[id]; ctx.render(); };

  const fileRows = plan.files.map((f, i) => h('li', { class: f.ok ? 'mi-ok' : 'mi-bad' },
    h('b', {}, f.kind ? KINDS[f.kind] : mi.names[i] ?? 'A file'),
    f.ok ? ` · ${shortDate(f.printedFrom)} – ${shortDate(f.to)} · matches the statement's own totals ✓` : ` · not used: ${f.why}`,
    f.ok && f.skipped ? h('small', {}, f.empty ? "All of it is already in Money from Claude's sorting, so it's left as it is."
      : `${shortDate(f.skipped.from)} – ${shortDate(f.skipped.to)} are already in Money from Claude's sorting, so they're left as they are.`) : null,
    f.ok && f.empty && !f.skipped ? h('small', {}, 'Nothing new in it.') : null));

  const answered = plan.sorted.filter((r) => r.by === 'you');
  const canSave = plan.files.some((f) => f.ok && !f.empty) && !plan.toSort.length && !mi.saving;
  const save = async () => {
    mi.saving = true; mi.error = null; ctx.render();
    const at = new Date().toISOString();
    try {
      let learned = 0;
      await ctx.saveMoney({ backup: true, change: (fresh, freshRules) => {
        const base = fresh ?? emptyMoney();
        const r0 = freshRules ?? seedRules(base);
        const p = planImport({ statements: mi.statements, money: base, rules: r0, answers: mi.answers, natwestBalance });
        learned = p.learned.shops.length + p.learned.payees.length;
        return { money: { ...p.after, lastImport: { at, to: lastCovered(p.after) } }, rules: rulesAfter(r0, p, mi.answers) };
      } });
      const now = ctx.money?.();
      ctx.ui.mi = { stage: 'saved', to: now ? lastCovered(now) : plan.add.covered[0]?.to, learned: learned ? `Learned ${learned} shop${learned === 1 ? '' : 's'} and payees from how Claude sorted the same days.` : null };
    } catch (e) {
      mi.saving = false;
      mi.error = e.message;
    }
    ctx.render();
  };

  return h('div', { class: 'mi' }, head,
    h('ul', { class: 'mi-files' }, fileRows),
    plan.noBank ? h('p', { class: 'mi-warn' }, `No NatWest statement reaches ${shortDate(plan.noBank.from)} – ${shortDate(plan.noBank.to)}. Your pay goes into NatWest, so those days would show no pay coming in, and nothing you paid from it. Add it here, or later: it slots in.`) : null,
    pick,
    plan.toSort.length ? h('section', { class: 'mi-sort' },
      h('h4', { class: 'mo-sub' }, `Sort these (${plan.toSort.length})`),
      h('p', { class: 'muted mo-note' }, 'New to the app, so it asks once. Tick "always" and it remembers.'),
      plan.toSort.map((r) => sortRow(r, plan, mi.answers[r.id], (a) => set(r.id, a)))) : null,
    answered.length ? h('section', { class: 'mi-sort' }, h('h4', { class: 'mo-sub' }, `Sorted by you (${answered.length})`),
      answered.map((r) => h('div', { class: 'mi-row done' }, lineHead(r), h('span', { class: 'mi-said' }, saidText(r)), h('button', { type: 'button', class: 'mo-link', onclick: () => set(r.id, null) }, 'change')))) : null,
    plan.sorted.some((r) => r.by === 'rule') ? h('details', { class: 'mo-fold' },
      h('summary', {}, `Sorted by your rules (${plan.sorted.filter((r) => r.by === 'rule').length}): tap one to change it`),
      plan.sorted.filter((r) => r.by === 'rule').map((r) => ruleRow(r, (a) => set(r.id, a)))) : null,
    plan.balance?.needsNatwest ? h('label', { class: 'mi-bal' },
      h('span', {}, `Your NatWest balance on ${dayText(plan.balance.day)}, to work out your pot (Trading 212 cash then was ${pounds(plan.balance.t212)}). Leave it empty to skip.`),
      h('span', { class: 'mi-amt' }, '£', h('input', { type: 'number', step: '0.01', inputmode: 'decimal', value: mi.natwest, 'aria-label': 'NatWest balance',
        onchange: (e) => { mi.natwest = e.target.value; ctx.render(); } }))) : null,
    plan.balance && plan.balance.total != null ? h('p', { class: 'mo-note' }, `Pot on ${dayText(plan.balance.day)}: ${pounds(plan.balance.total)} (Trading 212 ${pounds(plan.balance.t212)} + NatWest ${pounds(plan.balance.natwest)}).`) : null,
    plan.changes.length ? h('table', { class: 'mo-table mi-changes' }, h('tbody', {}, plan.changes.map((c) => h('tr', {},
      h('td', {}, monthName(c.month)),
      h('td', { class: 'n' }, `out ${gbp(c.before.out)} → ${gbp(c.after.out)}`),
      h('td', { class: 'n' }, `in ${gbp(c.before.in)} → ${gbp(c.after.in)}`))))) : null,
    mi.error ? h('p', { class: 'mi-bad' }, mi.error) : null,
    h('div', { class: 'mi-save' },
      h('button', { type: 'button', class: 'dl-btn primary', disabled: !canSave, onclick: save }, mi.saving ? 'Saving…' : 'Save to Money'),
      plan.toSort.length ? h('span', { class: 'muted' }, `${plan.toSort.length} still to sort`) : null));
}

function lineHead(r) {
  return h('span', { class: 'mi-line' }, h('span', { class: 'mi-when' }, dayText(r.day)), h('span', { class: 'mi-what' }, r.text), h('span', { class: 'mi-amt' }, pounds(r.kind === 'bank' ? r.amount : -r.amount)));
}
function saidText(r) {
  if (r.skip) return r.skip === 'transfer' ? 'between your accounts: left out' : 'left out';
  if (r.income) return r.income.kind === 'pay' ? 'pay' : `money in${r.income.oneOff ? ' (one-off)' : ''}${r.income.note ? `: ${r.income.note}` : ''}`;
  if (r.spend) return `${categoryLabel(r.spend.cat)} · ${r.spend.place}`;
  return '';
}

const catSelect = (value, label, onPick) => h('select', { 'aria-label': label, onchange: (e) => e.target.value && onPick(e.target.value) },
  h('option', { value: '', selected: !value }, 'Category…'),
  CATEGORIES.map((c) => h('option', { value: c.id, selected: c.id === value }, c.label)));

// One line to sort. A card line: a category and a place (EverUp: which shop the gift card was for).
// A bank line: pay, other money in, between his own accounts, or spending.
function sortRow(r, plan, answer, set) {
  let place = answer?.place ?? (r.kind === 'card' && !isEverUp(r.text) ? placeName(r.text) : '');
  let always = answer?.always ?? true;
  const spendBits = (label) => h('span', { class: 'mi-pick-row' },
    catSelect(answer?.cat, `${label} category`, (cat) => set({ cat, place: place || (r.kind === 'card' ? placeName(r.text) : r.text), always })),
    h('input', { type: 'text', value: place, placeholder: 'Shop or place', 'aria-label': `${label} place`, onchange: (e) => { place = e.target.value.trim(); if (answer?.cat) set({ ...answer, place }); } }));
  const alwaysBox = h('label', { class: 'mi-always' }, h('input', { type: 'checkbox', checked: always, onchange: (e) => { always = e.target.checked; if (answer) set({ ...answer, always }); } }), 'always');
  const leaveOut = h('button', { type: 'button', class: 'mo-link', onclick: () => set({ transfer: true, always: false }) }, 'leave out');
  let body;
  if (r.ask === 'everup') {
    body = h('div', { class: 'mi-opts' },
      h('span', { class: 'muted' }, 'An EverUp gift card. Which shop was it for?'),
      h('span', { class: 'mo-seg' }, (plan.rules.everup ?? []).map((e) => h('button', { type: 'button', class: 'dl-btn', onclick: () => set({ cat: e.cat, place: e.place }) }, e.place))),
      spendBits('Other shop'));
  } else if (r.kind === 'card') {
    body = h('div', { class: 'mi-opts' }, r.ask === 'big' ? h('span', { class: 'muted' }, 'A big one, so it asks.') : null, spendBits(r.text), alwaysBox, leaveOut);
  } else if (r.amount > 0) {
    body = h('div', { class: 'mi-opts' }, h('span', { class: 'mo-seg' },
      h('button', { type: 'button', class: 'dl-btn', onclick: () => set({ income: 'pay', always }) }, 'Pay'),
      h('button', { type: 'button', class: 'dl-btn', onclick: () => set({ income: 'other', oneOff: true, note: r.text, always }) }, 'Money in (one-off)'),
      h('button', { type: 'button', class: 'dl-btn', onclick: () => set({ transfer: true, always }) }, 'From my own account')), alwaysBox);
  } else {
    body = h('div', { class: 'mi-opts' }, h('span', { class: 'mo-seg' },
      h('button', { type: 'button', class: 'dl-btn', onclick: () => set({ transfer: true, always }) }, 'To my own account')),
    spendBits(r.text), alwaysBox);
  }
  return h('div', { class: 'mi-row' }, lineHead(r), body);
}

// A line his rules sorted: its category can be changed for this import (rules stay as they are).
function ruleRow(r, set) {
  return h('div', { class: 'mi-row small' }, lineHead(r),
    r.spend ? catSelect(r.spend.cat, `${r.text} category`, (cat) => set({ cat, place: r.spend.place, always: false })) : h('span', { class: 'mi-said' }, saidText(r)));
}

// ---- Shops, moves, undo ----

// Asks before moving a place's money to another category. `ctx.ui.shopMove` = { place, cat }.
export function moveConfirm(ctx) {
  const m = ctx.ui.shopMove;
  const money = ctx.money?.();
  if (!m || !money) return null;
  const r = moveShop(money, m.place, m.cat);
  const from = Object.entries(r.from).map(([c, v]) => `${gbp(v)} from ${categoryLabel(c)}`).join(' and ');
  const cancel = () => { ctx.ui.shopMove = null; ctx.render(); };
  const go = async () => {
    m.saving = true; ctx.render();
    try {
      await ctx.saveMoney({ backup: false, change: (fresh, freshRules) => {
        const base = fresh ?? emptyMoney();
        return { money: moveShop(base, m.place, m.cat).money, rules: retargetRules(freshRules ?? seedRules(base), m.place, { cat: m.cat }) };
      } });
      ctx.ui.shopMove = null;
      ctx.ui.shopSaid = `${m.place} is ${categoryLabel(m.cat)} now.`;
    } catch (e) { m.error = e.message; m.saving = false; }
    ctx.render();
  };
  return h('div', { class: 'mi-confirm', role: 'alertdialog', 'aria-label': 'Move a place' },
    h('p', {}, r.moved ? `${m.place}: ${from} moves to ${categoryLabel(m.cat)}, and it's ${categoryLabel(m.cat)} from now on.` : `${m.place} goes under ${categoryLabel(m.cat)} from now on.`),
    m.error ? h('p', { class: 'mi-bad' }, m.error) : null,
    h('span', { class: 'mo-seg' },
      h('button', { type: 'button', class: 'dl-btn primary', disabled: !!m.saving, onclick: go }, m.saving ? 'Moving…' : 'Move it'),
      h('button', { type: 'button', class: 'dl-btn', onclick: cancel }, 'Cancel')));
}

// "Move to…" beside a place in the category lists.
export function moveSelect(ctx, place, cat) {
  return h('select', { class: 'mi-move', 'aria-label': `Move ${place} to another category`, title: 'Move to another category',
    onclick: (e) => e.stopPropagation(),
    onchange: (e) => { if (e.target.value) { ctx.ui.shopMove = { place, cat: e.target.value }; ctx.render(); } } },
  h('option', { value: '' }, 'Move…'), CATEGORIES.filter((c) => c.id !== cat).map((c) => h('option', { value: c.id }, c.label)));
}

// Every shop rule, by place: rename, change category, or forget it (asked about next time).
export function shopsBlock(ctx, money) {
  const rules = rulesNow(ctx, money);
  const byPlace = {};
  for (const [key, s] of Object.entries(rules.shops)) (byPlace[s.place] ??= { place: s.place, cat: s.cat, keys: [] }).keys.push(key);
  const filter = (ctx.ui.shopFilter ?? '').trim().toLowerCase();
  const list = Object.values(byPlace).filter((p) => !filter || p.place.toLowerCase().includes(filter) || categoryLabel(p.cat).toLowerCase().includes(filter))
    .sort((a, b) => a.place.localeCompare(b.place));
  const save = (change) => ctx.saveMoney({ backup: false, change }).then(() => ctx.render(), (e) => { ctx.ui.shopSaid = e.message; ctx.render(); });
  const rename = (p, to) => {
    if (!to || to === p.place) return;
    save((fresh, freshRules) => { const base = fresh ?? emptyMoney(); return { money: renameShop(base, p.place, to), rules: retargetRules(freshRules ?? seedRules(base), p.place, { to }) }; });
  };
  const forget = (p) => save((fresh, freshRules) => {
    let r = freshRules ?? seedRules(fresh ?? emptyMoney());
    for (const k of p.keys) r = withoutShop(r, k);
    return { rules: r };
  });
  return h('div', { class: 'mi-shops' },
    h('p', { class: 'muted mo-note' }, `${Object.keys(byPlace).length} shops the app sorts by itself. Change one's category and the money already spent there moves too.`),
    ctx.ui.shopSaid ? h('p', { class: 'mo-note' }, ctx.ui.shopSaid) : null,
    h('input', { type: 'search', 'data-focus': 'shop-filter', placeholder: 'Find a shop', value: ctx.ui.shopFilter ?? '', 'aria-label': 'Find a shop', oninput: (e) => { ctx.ui.shopFilter = e.target.value; ctx.render(); } }),
    h('ul', { class: 'mi-shop-list' }, list.slice(0, filter ? 200 : 60).map((p) => h('li', {},
      h('input', { type: 'text', value: p.place, 'aria-label': `Rename ${p.place}`, onchange: (e) => rename(p, e.target.value.trim()) }),
      catSelect(p.cat, `${p.place} category`, (cat) => { if (cat !== p.cat) { ctx.ui.shopMove = { place: p.place, cat }; ctx.render(); } }),
      h('button', { type: 'button', class: 'mo-link', title: 'Forget this rule: the app asks next time', onclick: () => forget(p) }, 'forget')))),
    !filter && list.length > 60 ? h('p', { class: 'muted mo-note' }, `Showing 60 of ${list.length}: type to find the rest.`) : null);
}

// "Undo the import of …": puts back the ledger as it was before the last import, after asking.
export function undoLine(ctx, money) {
  const last = money?.lastImport;
  if (!last) return null;
  const d = new Date(last.at);
  const label = shortDate(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`);
  const ask = ctx.ui.undoAsk;
  if (!ask) return h('button', { type: 'button', class: 'mo-link', onclick: () => { ctx.ui.undoAsk = {}; ctx.render(); } }, `Undo the import of ${label}`);
  const go = async () => {
    ask.busy = true; ctx.render();
    try { await ctx.undoMoneyImport(last.at); ctx.ui.undoAsk = null; } catch (e) { ask.busy = false; ask.error = e.message; }
    ctx.render();
  };
  return h('div', { class: 'mi-confirm' },
    h('p', {}, `Put Money back as it was before the import of ${label}? What that import added and sorted goes; your rules stay.`),
    ask.error ? h('p', { class: 'mi-bad' }, ask.error) : null,
    h('span', { class: 'mo-seg' },
      h('button', { type: 'button', class: 'dl-btn primary', disabled: !!ask.busy, onclick: go }, ask.busy ? 'Undoing…' : 'Undo it'),
      h('button', { type: 'button', class: 'dl-btn', onclick: () => { ctx.ui.undoAsk = null; ctx.render(); } }, 'Keep it')));
}

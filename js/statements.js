// Reading his statements (docs/superpowers/specs/2026-12-09-money-without-claude-design.md): the text
// of a statement PDF, as pdf.js lays it out (js/pdftext.js: each page's pieces of text with where they
// sit), turned into lines and checked against the statement's own printed totals. Three layouts:
//  - the Trading 212 card statement (Paynetics): every spend and refund, with the merchant. Its times
//    are Sofia's (the card is issued from Bulgaria), so each line's day is worked out in UK time.
//  - the Trading 212 Invest activity statement: the cash balance, interest and cashback.
//  - a NatWest current account statement: pay and other money in, transfers and spends out, balances.
// Never keeps a name, address, account, card or transaction number. Pure.

export const KINDS = { 't212-card': 'Trading 212 card', 't212-invest': 'Trading 212 account', natwest: 'NatWest' };

const text = (pages) => pages.map((p) => p.items.map((i) => i.str).join(' ')).join(' ');

// "-£2,337.77" → -233777 (pence); null when it isn't an amount.
export function parseMoney(s) {
  const m = /^\s*(-|−)?\s*[£€$]?\s*(-)?\s*([\d,]+(?:\.\d{1,2})?)\s*$/.exec(String(s ?? ''));
  if (!m) return null;
  const [whole, frac = ''] = m[3].replace(/,/g, '').split('.');
  const p = Number(whole) * 100 + Number(frac.padEnd(2, '0'));
  return m[1] || m[2] ? -p : p;
}

// ---- dates and zones ----

const pad = (n) => String(n).padStart(2, '0');
function zoneParts(ms, zone) {
  const f = new Intl.DateTimeFormat('en-GB', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const o = Object.fromEntries(f.formatToParts(new Date(ms)).map((p) => [p.type, p.value]));
  return o;
}
// A wall-clock time in `zone` as a moment.
export function zonedToMs(day, time, zone) {
  const [y, mo, d] = day.split('-').map(Number);
  const [h, mi, s = 0] = time.split(':').map(Number);
  const wall = Date.UTC(y, mo - 1, d, h, mi, s);
  let ms = wall;
  for (let i = 0; i < 2; i++) {
    const o = zoneParts(ms, zone);
    const seen = Date.UTC(Number(o.year), Number(o.month) - 1, Number(o.day), Number(o.hour), Number(o.minute), Number(o.second));
    ms += wall - seen;
  }
  return ms;
}
export function dayIn(ms, zone) {
  const o = zoneParts(ms, zone);
  return `${o.year}-${o.month}-${o.day}`;
}
const UK = 'Europe/London';
const SOFIA = 'Europe/Sofia';

// ---- layout helpers ----

// Pieces of text on one line (same height within `tol`), top of the page first, left to right.
function lines(items, tol = 2.5) {
  const sorted = [...items].filter((i) => i.str.trim()).sort((a, b) => b.y - a.y || a.x - b.x);
  const out = [];
  for (const it of sorted) {
    const last = out.at(-1);
    if (last && Math.abs(last.y - it.y) <= tol) last.items.push(it);
    else out.push({ y: it.y, items: [it] });
  }
  for (const l of out) l.items.sort((a, b) => a.x - b.x);
  return out;
}
// The value printed beside a label: the nearest piece to its right on the same line.
function valueBeside(pages, label, test = () => true) {
  for (const p of pages) {
    const at = p.items.find((i) => i.str.trim() === label);
    if (!at) continue;
    const v = p.items.filter((i) => i !== at && i.str.trim() && Math.abs(i.y - at.y) <= 2.5 && i.x > at.x && test(i.str)).sort((a, b) => a.x - b.x)[0];
    if (v) return v.str.trim();
  }
  return null;
}

const MONTHS = { JAN: 1, FEB: 2, MAR: 3, APR: 4, MAY: 5, JUN: 6, JUL: 7, AUG: 8, SEP: 9, OCT: 10, NOV: 11, DEC: 12 };

// ---- which statement ----

export function readStatement(pages) {
  const all = text(pages);
  try {
    if (/Card transactions/.test(all) && /Paynetics/.test(all)) return readCard(pages);
    if (/Activity statement/.test(all) && /Trading 212/.test(all)) return readInvest(pages);
    if (/NatWest|NATWEST/.test(all) && /BROUGHT FORWARD/.test(all)) return readNatWest(pages);
  } catch (e) {
    return { kind: null, why: `Couldn't read it: ${e.message}` };
  }
  return { kind: null, why: "This isn't a Trading 212 or NatWest statement the app knows how to read." };
}

// ---- Trading 212 card ----

function readCard(pages) {
  const period = /(\d{2})\/(\d{2})\/(\d{4})\s*-\s*(\d{2})\/(\d{2})\/(\d{4})/.exec(valueBeside(pages, 'Statement period') ?? '');
  if (!period) throw new Error('no statement period');
  const from = `${period[3]}-${period[2]}-${period[1]}`, to = `${period[6]}-${period[5]}-${period[4]}`;
  const printed = { purchases: -(parseMoney(valueBeside(pages, 'Purchases', (s) => parseMoney(s) != null)) ?? NaN), refunds: parseMoney(valueBeside(pages, 'Refunds', (s) => parseMoney(s) != null)) ?? NaN };
  const out = [];
  const read = { purchases: 0, refunds: 0, other: 0 };
  for (const p of pages) {
    const head = p.items.find((i) => i.str.trim() === 'MERCHANT');
    if (!head) continue;
    const cols = p.items.filter((i) => Math.abs(i.y - head.y) <= 2.5 && i.str.trim());
    const col = (name) => cols.find((c) => c.str.trim() === name);
    const [time, type, merchant] = [col('TIME'), col('TYPE'), col('MERCHANT')];
    if (!time || !type) continue;
    const nextX = (c) => Math.min(...cols.filter((o) => o.x > c.x + 1).map((o) => o.x));
    const inCol = (i, c) => i.x >= c.x - 4 && i.x < nextX(c) - 4;
    const anchors = p.items.filter((i) => i.y < head.y - 3 && inCol(i, type) && /^[A-Za-z]/.test(i.str.trim()));
    for (const a of anchors) {
      const row = p.items.filter((i) => Math.abs(i.y - a.y) <= 15 && i.y < head.y - 3);
      const when = row.filter((i) => inCol(i, time)).sort((x, y) => y.y - x.y).map((i) => i.str.replace(/\s+/g, '')).join('');
      const m = /(\d{4}-\d{2}-\d{2})(\d{2}:\d{2}:\d{2})/.exec(when);
      if (!m) continue;
      const name = row.filter((i) => inCol(i, merchant)).sort((x, y) => y.y - x.y || x.x - y.x).map((i) => i.str.trim()).join(' ').trim();
      const amounts = row.filter((i) => parseMoney(i.str) != null && i.x > merchant.x + 40).sort((x, y) => x.x - y.x);
      const total = parseMoney(amounts.at(-1)?.str);
      if (total == null) continue;
      const kind = a.str.trim();
      const day = dayIn(zonedToMs(m[1], m[2], SOFIA), UK);
      if (kind === 'Purchase') read.purchases += -total;
      else if (kind === 'Refund') read.refunds += total;
      else read.other += total;
      out.push({ day, merchant: name || kind, type: kind, amount: -total });
    }
  }
  const ok = read.purchases === printed.purchases && read.refunds === printed.refunds;
  return { kind: 't212-card', from, to, lines: out, printed, read, ok, why: ok ? null : `The lines read add up to ${money(read.purchases)} spent and ${money(read.refunds)} refunded, but the statement says ${money(printed.purchases)} and ${money(printed.refunds)}.` };
}

const money = (p) => (Number.isFinite(p) ? `£${(p / 100).toFixed(2)}` : '?');

// ---- Trading 212 Invest ----

function readInvest(pages) {
  const all = text(pages);
  const span = /covering from (\d{2})\.(\d{2})\.(\d{4}) (\d{2}:\d{2}) \(UTC\) to (\d{2})\.(\d{2})\.(\d{4}) (\d{2}:\d{2}) \(UTC\)/.exec(all);
  if (!span) throw new Error('no period');
  // The period is chosen in days on Sofia's clock, like the card's.
  const from = dayIn(Date.parse(`${span[3]}-${span[2]}-${span[1]}T${span[4]}:00Z`), SOFIA);
  const to = dayIn(Date.parse(`${span[7]}-${span[6]}-${span[5]}T${span[8]}:00Z`), SOFIA);
  // Cash: the first "GBP cash" under "Total cash".
  let cash = null;
  for (const p of pages) {
    const total = p.items.find((i) => i.str.trim() === 'Total cash');
    if (!total) continue;
    const label = p.items.filter((i) => i.str.trim() === 'GBP cash' && i.y < total.y).sort((a, b) => b.y - a.y)[0];
    const v = label && p.items.filter((i) => Math.abs(i.y - label.y) <= 2.5 && i.x > label.x && parseMoney(i.str) != null)[0];
    if (v) { cash = parseMoney(v.str); break; }
  }
  if (cash == null) throw new Error('no cash balance');
  const income = [];
  const read = { interest: 0, cashback: 0 };
  for (const p of pages) {
    for (const l of lines(p.items)) {
      const first = l.items[0]?.str.trim() ?? '';
      const m = /^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2})$/.exec(first);
      if (!m || l.items.length < 3) continue;
      const type = l.items[1].str.trim();
      const amount = parseMoney(l.items.at(-1).str);
      if (amount == null) continue;
      const what = /^Interest on cash$/i.test(type) ? 'interest' : /cashback/i.test(type) ? 'cashback' : null;
      if (!what) continue;
      read[what] += amount;
      income.push({ day: dayIn(Date.parse(`${m[1]}T${m[2]}Z`), UK), what, amount });
    }
  }
  const printed = { interest: parseMoney(valueBeside(pages, 'Interest on cash', (s) => parseMoney(s) != null)), cashback: parseMoney(valueBeside(pages, 'Cashback', (s) => parseMoney(s) != null)) };
  const ok = (printed.interest == null || printed.interest === read.interest) && (printed.cashback == null || printed.cashback === read.cashback);
  return { kind: 't212-invest', from, to, cash, income, printed, read, ok, why: ok ? null : `Interest and cashback read as ${money(read.interest)} and ${money(read.cashback)}, but the statement says ${money(printed.interest)} and ${money(printed.cashback)}.` };
}

// ---- NatWest ----

function readNatWest(pages) {
  const span = /(\d{2}) ([A-Z]{3}) (\d{4}) to (\d{2}) ([A-Z]{3}) (\d{4})/.exec(valueBeside(pages, 'Period Covered') ?? '');
  if (!span) throw new Error('no period covered');
  const iso = (d, mon, y) => `${y}-${pad(MONTHS[mon])}-${d}`;
  const from = iso(span[1], span[2], span[3]), to = iso(span[4], span[5], span[6]);
  const opening = parseMoney(valueBeside(pages, 'Previous Balance', (s) => parseMoney(s) != null));
  const closing = parseMoney(valueBeside(pages, 'New Balance', (s) => parseMoney(s) != null));
  if (opening == null || closing == null) throw new Error('no balances in the summary');
  const out = [];
  let day = null, desc = [], balance = null;
  const yearFor = (mon) => (MONTHS[mon] < Number(from.slice(5, 7)) ? Number(from.slice(0, 4)) + 1 : Number(from.slice(0, 4)));
  for (const p of pages) {
    const head = p.items.find((i) => i.str.trim() === 'Description');
    if (!head) continue;
    const cols = p.items.filter((i) => Math.abs(i.y - head.y) <= 2.5);
    const end = (name) => { const c = cols.find((i) => i.str.trim().startsWith(name)); return c ? c.x + (c.w ?? 0) : null; };
    const ends = { in: end('Paid In'), out: end('Withdrawn'), bal: end('Balance') };
    if (Object.values(ends).some((v) => v == null)) continue;
    const dateX = cols.find((i) => i.str.trim() === 'Date')?.x ?? head.x - 50;
    for (const l of lines(p.items.filter((i) => i.y < head.y - 2))) {
      const left = l.items.filter((i) => i.x < head.x - 3);
      // Anything at the left that isn't a date is the end of the table on this page.
      if (left.length && !left.every((i) => /^\d{2} [A-Z]{3}( \d{4})?$/.test(i.str.trim()) && Math.abs(i.x - dateX) < 12)) break;
      if (left.length) {
        const m = /^(\d{2}) ([A-Z]{3})(?: (\d{4}))?$/.exec(left[0].str.trim());
        day = `${m[3] ?? yearFor(m[2])}-${pad(MONTHS[m[2]])}-${m[1]}`;
      }
      const nums = l.items.filter((i) => i.x >= head.x + 150 && parseMoney(i.str) != null);
      const words = l.items.filter((i) => i.x >= head.x - 3 && !nums.includes(i)).map((i) => i.str.trim()).join(' ');
      if (words && !/^BROUGHT FORWARD$|^CARRIED FORWARD$/.test(words)) desc.push(words);
      if (/BROUGHT FORWARD|CARRIED FORWARD/.test(words)) { desc = []; continue; }
      let amount = null;
      for (const n of nums) {
        const e = n.x + (n.w ?? 0);
        const near = Object.entries(ends).sort((a, b) => Math.abs(a[1] - e) - Math.abs(b[1] - e))[0][0];
        if (near === 'in') amount = parseMoney(n.str);
        else if (near === 'out') amount = -parseMoney(n.str);
        else balance = parseMoney(n.str);
      }
      if (amount != null) {
        if (!day) throw new Error('a line before any date');
        out.push({ day, text: desc.join(' ').replace(/\s+/g, ' ').trim(), amount });
        desc = [];
      }
    }
  }
  const sum = out.reduce((t, l) => t + l.amount, 0);
  const ok = opening + sum === closing && (balance == null || balance === closing);
  return { kind: 'natwest', from, to, opening, closing, lines: out, ok, why: ok ? null : `The lines read take ${money(opening)} to ${money(opening + sum)}, but the statement ends on ${money(closing)}.` };
}

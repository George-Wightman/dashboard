#!/usr/bin/env node
// Checks the app's statement readers (js/statements.js) against real statement PDFs on this laptop,
// printing only a summary: which layout, the dates, how many lines, the totals and whether they match
// the statement's own. Never prints a merchant, a payee or a line. For a fuller look at one layout
// while fixing a reader: --lines prints each line's day and amount (still no names).
//   node dev/read-statement.mjs <file.pdf> [more.pdf …] [--lines]

import { readFileSync } from 'node:fs';
import { pdfPages } from '../js/pdftext.js';
import { readStatement } from '../js/statements.js';

const args = process.argv.slice(2);
const showLines = args.includes('--lines');
const pdfjs = await import(new URL('../js/vendor/pdfjs/pdf.min.mjs', import.meta.url).href);
pdfjs.GlobalWorkerOptions.workerSrc = new URL('../js/vendor/pdfjs/pdf.worker.min.mjs', import.meta.url).href;
const gbp = (p) => (p == null ? '—' : `£${(p / 100).toFixed(2)}`);
for (const file of args.filter((a) => !a.startsWith('--'))) {
  const s = readStatement(await pdfPages(new Uint8Array(readFileSync(file)), { pdfjs }));
  console.log(`${file.split(/[\/]/).pop()}: ${s.kind ?? 'not read'} ${s.from ?? ''}–${s.to ?? ''} ${s.ok ? 'matches ✓' : `✗ ${s.why}`}`);
  if (s.kind === 't212-card') console.log(`  ${s.lines.length} lines · spent ${gbp(s.read.purchases)} · refunds ${gbp(s.read.refunds)} · other ${gbp(s.read.other)} · types ${[...new Set(s.lines.map((l) => l.type))].join(', ')}`);
  if (s.kind === 't212-invest') console.log(`  cash ${gbp(s.cash)} · ${s.income.length} income lines · interest ${gbp(s.read.interest)} · cashback ${gbp(s.read.cashback)}`);
  if (s.kind === 'natwest') console.log(`  ${s.lines.length} lines · ${gbp(s.opening)} → ${gbp(s.closing)} · in ${gbp(s.lines.filter((l) => l.amount > 0).reduce((t, l) => t + l.amount, 0))} · out ${gbp(-s.lines.filter((l) => l.amount < 0).reduce((t, l) => t + l.amount, 0))}`);
  if (showLines) for (const l of s.lines ?? s.income ?? []) console.log(`    ${l.day} ${gbp(l.amount)}${l.type ? ` ${l.type}` : ''}${l.what ? ` ${l.what}` : ''}`);
}

// The home screen's Today tile (docs/superpowers/specs/2026-12-09-money-first-home-design.md): what's
// left of today, in time order (the planner's booked blocks, the calendar's commitments and today's
// shifts, each shift once), then the next shift after today, and a link to Google Calendar. It
// replaces the timeline on the home screen; ticking things off lives with the parked tiles and Claude.

import { h } from './dom.js';
import { todayRows } from '../schedule.js';
import { todaySlots, clockLabel } from '../calendar.js';
import { scheduleView } from '../plan-state.js';
import { timelineModel } from '../timeline.js';
import { shifts } from '../hours.js';
import { shortWeekday } from '../dates.js';
import { listRows } from './today.js';

const MAX = 5;
const CALENDAR = 'https://calendar.google.com/calendar/r/day';
const len = (s) => { const m = Math.round((Date.parse(s.end) - Date.parse(s.start)) / 60000); return m >= 60 ? `${+(m / 60).toFixed(1)} h` : `${m} min`; };

export function renderTodayTile(ctx) {
  const doc = ctx.store.doc();
  const today = ctx.store.today();
  const now = Date.now();
  const all = shifts(doc).filter((s) => s.counted && s.start && s.end);
  const shiftAt = new Set(all.filter((s) => s.day === today).map((s) => Date.parse(s.start)));
  const model = timelineModel({ rows: listRows(todayRows(doc, today)), slots: new Map(todaySlots(doc, today)), commitments: scheduleView(doc, today).commitments, today, now: new Date(now) });
  const left = [];
  for (const e of model.timed) {
    if (Date.parse(e.end ?? e.start) <= now) continue;
    if (e.kind === 'row') { if (!e.row.done) left.push({ start: e.start, title: e.row.item.title, shift: false }); }
    else if (e.kind === 'commitment') left.push({ start: e.start, end: e.end, title: e.title, shift: shiftAt.has(Date.parse(e.start)) });
  }
  // Today's shifts the calendar's commitments don't already show.
  const shown = new Set(left.filter((r) => r.shift).map((r) => Date.parse(r.start)));
  for (const s of all) {
    if (s.day === today && Date.parse(s.end) > now && !shown.has(Date.parse(s.start))) left.push({ start: s.start, end: s.end, title: 'Shift', shift: true });
  }
  left.sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
  const next = all.filter((s) => s.day > today).sort((a, b) => a.start.localeCompare(b.start))[0] ?? null;

  const row = (time, text, shift) => h('li', { class: shift ? 'hm-shift' : '' }, h('span', { class: 'hm-time' }, time), h('span', {}, text));
  const label = (r) => (r.shift ? `Shift${r.end ? ` · ${len(r)}` : ''}` : r.title);
  const rows = left.slice(0, MAX).map((r) => row(clockLabel(r.start), label(r), r.shift));
  return h('div', { class: 'tile-stack hm-today' },
    left.length || next ? h('ul', { class: 'hm-day' },
      rows,
      left.length > MAX ? h('li', { class: 'muted' }, `+ ${left.length - MAX} more`) : null,
      next ? row(shortWeekday(next.day), `Next shift ${clockLabel(next.start)} · ${len(next)}`, true) : null)
      : h('p', { class: 'muted' }, 'Nothing booked'),
    h('a', { class: 'hm-cal', href: CALENDAR, target: '_blank', rel: 'noopener' }, 'Google Calendar ↗'));
}

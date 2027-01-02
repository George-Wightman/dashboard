// The tool's read commands: the dashboard as short plain text for Claude, with an id on every
// line to act on. Each is (doc, today, arg) => string and starts with header().

import {
  todayRows, streak, weekTotal, doneBetween, doneIndex, milestonesOf, goalProgress, history, dayDetail,
  dayCompletion, dayScore,
} from '../js/schedule.js';
import { morningModel } from '../js/morning.js';
import { longDate, weekStart, addDays, shortWeekday, shortDate, carryLabel, forLabel, logicalDay, daysBetween } from '../js/dates.js';
import { formatProgress } from '../js/parse.js';
import { openFlags, FLAG_KINDS, flagKind, flagSourceName } from '../js/flags.js';
import { changeList } from '../js/changes.js';
import {
  readPlannerConfig, dayRecord, plannerStatus, plannerLastRun, plannerNotes, clockLabel, offLine, briefFor, isPriority, timeOff, offText, countdowns, daysLeft,
} from '../js/calendar.js';
import { attention } from '../js/attention.js';
import { plannerBudget } from '../js/jobs.js';
import { zoneNote, deviceZone } from '../js/travel.js';
import { euDays, euSummary, EU_LIMIT } from '../js/eu.js';
import { hoursSummary, ordinal } from '../js/hours.js';
import {
  gymConfig, gymStatus, gymStatusLines, liftSummary, workouts, cardioOf, cardioQuotaId, gymHabitId, sessionLine, kgText, trainingWeek,
  keyLiftsNow, measureText, paceText,
} from '../js/gym.js';
import { checkinsSince } from '../js/checkins.js';
import { duolingoStatusLine } from '../js/duolingo.js';
import { connections } from '../js/connections.js';
import { hebrewPingsLine } from '../js/hebrew-voice.js';
import { mealsOn, dayProtein, weekKcal, fuelSettings, maintenanceVerdict, MAX_TRIES, batches, batchEaten, batchServings, BATCH_DAYS, mealValue, macroGap, dayBalance, weekBalance } from '../js/food.js';
import { libraryOf, libraryState } from '../js/library.js';
import { BACK, backScores, sessionTasks, sessionLines, routinesOf, routineFor, sessionWorkout, readyMarks } from '../js/coach.js';

// A row's notes, on their own indented line under it.
const withNote = (line, item) => (item.notes ? `${line}\n      note: ${String(item.notes).replace(/\s+/g, ' ').slice(0, 300)}` : line);
import { shortId } from './ids.js';
import { usageRead } from './usage.js';
import { resolveId } from './ids.js';
import { blockers } from '../js/workflow.js';
import { q, dayName, when, toDay, TYPE_NAMES, repeatText, amountText } from './text.js';

const SOURCES = { claude: 'Claude', gemini: 'Gemini', hebrew: 'Hebrew app', notion: 'Notion', coach: 'the Coach', hevy: 'Hevy', workflow: 'a rule' };
const by = (rec) => (SOURCES[rec.source] ? ` · by ${SOURCES[rec.source]}` : '');
const tag = (id) => `#${shortId(id)}`;
const values = (map) => Object.values(map ?? {});
const byOrder = (a, b) => (a.order ?? 0) - (b.order ?? 0);
const live = (doc) => values(doc.items).filter((i) => i.status === 'active').sort(byOrder);

export function header(doc, today) {
  const { done, total, pushed } = dayScore(doc, today);
  const zone = zoneNote({ plannerZone: plannerStatus(doc)?.timeZone, deviceZone: deviceZone(doc), at: new Date(`${today}T12:00:00Z`) });
  return `Today is ${longDate(today)} (${today}) · ${done} of ${total} done${pushed.length ? ` · ${pushed.length} pushed` : ''}${zone ? `
${zone}` : ''}`;
}

function rowLine(doc, row, today, idx) {
  const { item } = row;
  const mark = row.suggested ? '?' : row.done ? '[x]' : '[ ]';
  const star = !row.suggested && item.type !== 'quota' && isPriority(doc, item) ? '★ ' : '';
  const parts = [`${mark} ${star}${TYPE_NAMES[item.type]} ${q(item.title)} ${tag(item.id)}`];
  if (row.suggested && item.type === 'task' && item.date && item.date !== today) parts.push(forLabel(item.date, today));
  if (row.carriedFrom) parts.push(carryLabel(row.carriedFrom, today));
  if (row.duolingo) parts.push(`Duolingo only (${row.duolingo} XP)`);
  if (item.type === 'habit' && !row.suggested) {
    const s = streak(doc, item, today);
    if (s.current > 1) parts.push(`streak ${s.current}`);
    if (item.repeat?.kind === 'perWeek') {
      const start = weekStart(today);
      parts.push(`${doneBetween(doc, item.id, start, addDays(start, 7), idx)} of ${item.repeat.n} this week`);
    }
  }
  if (item.type === 'quota') {
    const total = row.total ?? weekTotal(doc, item.id, today);
    parts.push(`${formatProgress(total, item.target, item.unit)}${item.unitLabel ? ` ${item.unitLabel}` : ''} this week`);
  }
  if (item.area) parts.push(item.area);
  if (row.blocked) parts.push(row.blocked.join('; '));
  return withNote(`  ${parts.join(' · ')}${by(item)}`, item);
}

function today(doc, day) {
  const rows = todayRows(doc, day);
  const idx = doneIndex(doc);
  const out = [header(doc, day)];
  const brief = briefFor(doc, day);
  if (brief) out.push(`Claude's brief: ${brief}`);
  const off = offLine(doc, day);
  if (off) out.push(off);
  const groups = [
    ['Suggested (waiting for ✓/✕ in the app)', rows.filter((r) => r.suggested)],
    ['To do', rows.filter((r) => !r.suggested && !r.done)],
    ['Done', rows.filter((r) => !r.suggested && r.done)],
  ];
  for (const [name, list] of groups) {
    if (list.length) out.push(`${name}:`, ...list.map((r) => rowLine(doc, r, day, idx)));
  }
  if (!rows.length) out.push('Nothing on today.');
  return out.join('\n');
}

function week(doc, day) {
  const idx = doneIndex(doc);
  const start = weekStart(day);
  const out = [header(doc, day), `This week (from ${dayName(start, day)}):`];
  for (const i of live(doc).filter((x) => x.type === 'quota')) {
    const total = weekTotal(doc, i.id, day);
    out.push(`  target ${q(i.title)} ${tag(i.id)} · ${formatProgress(total, i.target, i.unit)}${i.unitLabel ? ` ${i.unitLabel}` : ''}${total >= i.target ? ' · met' : ''}`);
  }
  for (const i of live(doc).filter((x) => x.type === 'habit' && x.repeat?.kind === 'perWeek')) {
    const n = doneBetween(doc, i.id, start, addDays(start, 7), idx);
    out.push(`  habit ${q(i.title)} ${tag(i.id)} · ${n} of ${i.repeat.n}${n >= i.repeat.n ? ' · met' : ''}`);
  }
  if (out.length === 2) out.push('  No weekly targets or times-a-week habits.');
  const counting = countdowns(doc, day);
  if (counting.length) out.push('Counting down to:', ...counting.map((c) => `  ${q(c.title)} · ${dayName(c.day, day)} (${daysLeft(c.days)}) ${tag(c.id)}`));
  const offs = timeOff(doc).filter((o) => o.end.slice(0, 10) >= day);
  if (offs.length) out.push('Time off coming:', ...offs.map((o) => `  ${offText(o)} ${tag(o.id)}`));
  out.push(...euLines(doc, day));
  out.push(...calendarLines(doc, day));
  return out.join('\n');
}

// Days in the EU (js/eu.js), when he's marked any: where he stands under the 90-in-180 rule.
function euLines(doc, day) {
  if (!euDays(doc).size) return [];
  const s = euSummary(doc, day);
  const span = (v) => (v.start === v.end ? dayName(v.start, day) : `${dayName(v.start, day)} to ${dayName(v.end, day)}`);
  return [`EU days (90 in any 180): ${s.used} of ${EU_LIMIT} used today, ${s.left} left`
    + (s.here ? ` · in the EU now until ${dayName(s.here.end, day)}` : '')
    + (s.next ? ` · next visit ${span(s.next)} (${s.next.days} days)` : '')
    + (s.over ? ` · PLANS GO OVER 90 on ${dayName(s.over, day)}` : s.planned ? ` · ${s.planned} planned days fit` : '')
    + (s.back ? ` · days start coming back ${dayName(s.back, day)}` : '')];
}

// What the planner booked for the next seven days, from its day records (js/calendar.js).
function calendarLines(doc, day) {
  const line = (b) => `${b.state === 'rough' ? '~' : ''}${clockLabel(b.start)}–${clockLabel(b.end)} ${String(b.title).replace(/^~ /, '')}`;
  const out = [];
  for (let i = 0; i < 7; i++) {
    const d = addDays(day, i);
    const blocks = dayRecord(doc, d)?.blocks ?? [];
    if (blocks.length) out.push(`  ${dayName(d, day)}: ${blocks.map(line).join(' · ')}`);
  }
  return out.length ? ['Calendar, as the planner booked it (~ = rough):', ...out] : ["Calendar: the planner hasn't booked anything yet."];
}

// The calendar planner: when it last ran, its settings, anything it couldn't use, its notes today.
function plannerRead(doc, day) {
  const { config, problems } = readPlannerConfig(doc);
  const s = plannerStatus(doc);
  const out = [header(doc, day)];
  out.push(s
    ? `Calendar planner: last ran ${when(plannerLastRun(doc))}${s.paused ? ' · paused' : ''}${s.version ? ` · build ${s.version}` : ''}`
    : "Calendar planner: hasn't run yet.");
  if (s?.lastError) out.push(`  Last problem: ${s.lastError}`);
  const budget = plannerBudget(doc, day);
  if (budget) out.push(`  ${budget.line} (written hourly)`);
  out.push(`Settings: hours ${config.hours[0]}–${config.hours[1]} · gapMinutes ${config.gapMinutes} · defaultMinutes ${config.defaultMinutes} · maxBlockMinutes ${config.maxBlockMinutes} · days ${config.days} · exactDays ${config.exactDays} · firmUpHour ${config.firmUpHour}`);
  out.push(`  areaCalendars: ${Object.entries(config.areaCalendars).map(([a, c]) => `${a} → ${c}`).join(', ') || 'none'} · defaultCalendar: ${config.defaultCalendar}`);
  out.push(`  habitEvents: ${config.habitEvents.map((l) => `${l.habit} → "${l.title}" on ${l.calendar}`).join(', ') || 'none'}`);
  out.push(`  ignore: ${config.ignore.join(', ') || 'nothing'}`);
  out.push(`  priorityAreas: ${config.priorityAreas.join(', ') || 'none'} · uncountedAreas: ${config.uncountedAreas.join(', ') || 'none'} · areaColors: ${Object.entries(config.areaColors).map(([a, c]) => `${a} → ${c}`).join(', ') || 'none'}`);
  out.push(`  dayHours: ${Object.entries(config.dayHours).map(([d, [f, t]]) => `${d} ${f}–${t}`).join(', ') || 'none'}`);
  out.push(`  areaHours: ${Object.entries(config.areaHours).map(([a, [f, t]]) => `${a} ${f}–${t}`).join(', ') || 'none'}`);
  out.push(`  duolingo: ${config.duolingo || 'not set (Duolingo unchecked)'}`);
  const duo = config.duolingo ? duolingoStatusLine(doc, when) : null;
  if (duo) out.push(`  ${duo}`);
  const pings = hebrewPingsLine(doc, when);
  if (pings) out.push(`  ${pings}`);
  // Where everything comes from (js/connections.js; ⚙ → Connections shows the same, with this device's sync).
  const conns = connections(doc, { now: new Date() });
  if (conns.length) out.push(`  Connections: ${conns.map((c) => `${c.name} ${c.state}${c.last ? ` (${when(c.last)})` : ''}${c.problem ? `: ${c.problem}` : ''}`).join(' · ')}`);
  out.push(`  Colours George's calendars take (not for areas): ${s?.takenColors?.length ? s.takenColors.join(', ') : 'not known until the planner runs'}`);
  // George's calendars by name, because without them anyone looking at his calendar from outside the
  // dashboard has to guess what they're called — and guessing one out of seven once had a whole
  // session concluding the planner was broken when it was working perfectly well.
  if (s?.calendars?.length) {
    const named = s.calendars.map((c) => `${c.name.trim()}${c.primary ? ' (main)' : ''}${c.watched ? '' : ' — ignored'}`);
    out.push(`  George's calendars: ${named.join(' · ')}`);
    out.push("  Those are the names Google knows them by. Read them all before deciding what's on his calendar; one of them is not the picture.");
  }
  for (const p of problems) out.push(`  ! ${p}`);
  const notes = plannerNotes(doc, day);
  out.push(notes.length ? 'Its notes today:' : 'No notes from it today.', ...notes.map((n) => `  ${n}`));
  return out.join('\n');
}

function goals(doc, day) {
  const list = values(doc.goals)
    .filter((g) => g.status === 'active' || g.status === 'suggested')
    .sort((a, b) => (a.status === b.status ? byOrder(a, b) : a.status === 'suggested' ? -1 : 1));
  const out = [header(doc, day)];
  if (!list.length) out.push('No goals.');
  for (const g of list) {
    const p = goalProgress(doc, g);
    const progress = p.numeric
      ? `${amountText(p.done, 'count', g.unitLabel)} of ${amountText(p.total, 'count', g.unitLabel)} (${p.pct}%)`
      : `${p.done} of ${p.total} milestones (${p.pct}%)`;
    const due = g.targetDate ? ` · by ${dayName(g.targetDate, day)}` : '';
    out.push(`${g.status === 'suggested' ? '? suggested ' : ''}goal ${q(g.title)} ${tag(g.id)} · ${progress}${due}${by(g)}`);
    if (g.why) out.push(`  why: ${g.why}`);
    for (const m of milestonesOf(doc, g.id)) {
      out.push(`  ${m.status === 'suggested' ? '?' : m.done ? '[x]' : '[ ]'} milestone ${q(m.title)} ${tag(m.id)}`);
    }
    const linked = values(doc.items)
      .filter((x) => x.goalId === g.id && (x.status === 'active' || x.status === 'suggested'))
      .sort(byOrder);
    for (const i of linked) out.push(`  · ${i.status === 'suggested' ? 'suggested ' : ''}${TYPE_NAMES[i.type]} ${q(i.title)} ${tag(i.id)}`);
  }
  return out.join('\n');
}

function list(doc, day) {
  const items = live(doc);
  const out = [header(doc, day)];
  const section = (name, rows) => { if (rows.length) out.push(`${name}:`, ...rows); };
  const area = (i) => (i.area ? ` · ${i.area}` : '');
  const star = (i) => (isPriority(doc, i) ? ' · ★' : '');
  section('Upcoming tasks', items
    .filter((i) => i.type === 'task' && i.date > day)
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : byOrder(a, b)))
    .map((i) => withNote(`  task ${q(i.title)} ${tag(i.id)} · ${dayName(i.date, day)}${area(i)}${star(i)}${by(i)}`, i)));
  section('Habits', items.filter((i) => i.type === 'habit')
    .map((i) => withNote(`  habit ${q(i.title)} ${tag(i.id)} · ${repeatText(i.repeat)}${area(i)}${star(i)}${by(i)}`, i)));
  section('Weekly targets', items.filter((i) => i.type === 'quota')
    .map((i) => `  target ${q(i.title)} ${tag(i.id)} · ${amountText(i.target, i.unit, i.unitLabel)} a week${area(i)}${by(i)}`));
  if (out.length === 1) out.push('Nothing beyond today.');
  return out.join('\n');
}

function find(doc, day, words) {
  const needle = String(words ?? '').trim().toLowerCase();
  if (!needle) throw new Error('find needs some words to look for');
  const kinds = { items: (r) => TYPE_NAMES[r.type], goals: () => 'goal', milestones: () => 'milestone', flags: () => 'flag' };
  const hits = [];
  for (const [map, kind] of Object.entries(kinds)) {
    for (const r of values(doc[map])) {
      if (r.status === 'dismissed') continue;
      const text = r.title ?? r.text ?? '';
      if (!text.toLowerCase().includes(needle)) continue;
      const extra = [r.status !== 'active' ? r.status : null, r.type === 'task' && r.date ? dayName(r.date, day) : null].filter(Boolean);
      hits.push(`  ${kind(r)} ${q(text)} ${tag(r.id)}${extra.length ? ` · ${extra.join(' · ')}` : ''}`);
    }
  }
  return [header(doc, day), hits.length ? `Matches for ${q(needle)}:` : `Nothing matches ${q(needle)}.`, ...hits].join('\n');
}

function day(doc, today, arg) {
  const d = toDay(arg || 'today', today);
  const { rows, amounts } = dayDetail(doc, d);
  const score = dayScore(doc, d);
  const out = [header(doc, today), `${longDate(d)} (${d}) · ${score.done} of ${score.total} done`];
  const off = offLine(doc, d);
  if (off) out.push(off);
  for (const r of rows) out.push(`  ${r.done ? '[x]' : '[ ]'} ${TYPE_NAMES[r.item.type]} ${q(r.item.title)} ${tag(r.item.id)}${r.duolingo ? ` · Duolingo only (${r.duolingo} XP)` : ''}`);
  // What he committed to that left the day, and what didn't need doing (js/schedule.js's dayScore).
  const named = (list, extra = () => '') => list.map((e) => `${q(e.item.title)} ${tag(e.item.id)}${extra(e)}`).join(', ');
  const commitment = doc.calendar?.[`commit:${d}`];
  if (commitment) out.push(`  Locked at ${clockLabel(commitment.at)} with ${commitment.tasks.length} task${commitment.tasks.length === 1 ? '' : 's'}.`);
  if (score.pushed.length) out.push(`  Pushed after the lock (not counted): ${named(score.pushed, (e) => ` → ${dayName(e.to, today)}`)}`);
  if (score.missed.length) out.push(`  Pushed a second time (counted as missed): ${named(score.missed)}`);
  if (score.dropped.length) out.push(`  Deleted after the lock (counted as missed): ${named(score.dropped)}`);
  if (score.released.length) out.push(`  Released as no longer needed: ${named(score.released, (e) => ` — ${e.item.released}`)}`);
  if (score.optional.length) out.push(`  Optional (on pace for the week, or an area that never counts): ${named(score.optional)}`);
  for (const { log, item, goal } of amounts) {
    const on = item ?? goal;
    const label = item ? item.unitLabel : goal?.unitLabel;
    out.push(`  logged ${amountText(log.amount, item?.unit ?? 'count', label ?? '')} on ${q(on?.title ?? '?')} ${tag(log.id)}${log.note ? ` · ${log.note}` : ''}`);
  }
  if (!rows.length && !amounts.length) out.push('  Nothing on this day.');
  return out.join('\n');
}

function hist(doc, today) {
  const cells = history(doc, today);
  const out = [header(doc, today), 'Last three weeks (done of total):'];
  for (let w = 0; w < 3; w++) {
    const days = cells.slice(w * 7, w * 7 + 7);
    out.push(`  w/c ${dayName(days[0].day, today)}: ${days.map((c) => `${shortWeekday(c.day)} ${c.future ? '–' : `${c.done}/${c.total}`}`).join(' · ')}`);
  }
  return out.join('\n');
}

// ---- Check-ins and the catch-up -------------------------------------------------------------------

// What George said about a task, as one or two lines: Gemini's tidy version, and his own words when
// they say more.
function checkinLines(r, today, indent = '  ') {
  const head = `${indent}${dayName(r.day, today)} · ${q(r.title)} ${tag(r.itemId)} · ${r.why === 'missed' ? 'block passed unticked' : 'ticked'}`;
  if (r.status === 'dismissed') return [`${head} · skipped`];
  if (!r.answeredAt) return [`${head} · not answered`];
  const said = String(r.said ?? '').replace(/\s+/g, ' ').trim();
  const out = [`${head} · answered ${when(r.answeredAt).split(', ')[1]}`];
  if (r.summary) out.push(`${indent}  summary: ${r.summary}`);
  if (said && said !== r.summary) out.push(`${indent}  his words: ${said.slice(0, 1500)}`);
  return out;
}

// The last `days` days of check-ins (14 by default), newest first.
function checkins(doc, today, arg) {
  const days = Number(arg) > 0 ? Math.min(90, Math.floor(Number(arg))) : 14;
  const list = checkinsSince(doc, addDays(today, 1 - days));
  return [header(doc, today), list.length ? `Check-ins, last ${days} days (newest first):` : `No check-ins in the last ${days} days.`,
    ...list.flatMap((r) => checkinLines(r, today))].join('\n');
}

// Where the last catch-up got to (cli.js writes it once a catch-up has been read).
export const CAUGHT_UP = 'claude:caughtup';
export const caughtUpSince = (doc) => (doc.calendar?.[CAUGHT_UP]?.status === 'active' ? doc.calendar[CAUGHT_UP].at ?? null : null);
const CATCHUP_MAX_DAYS = 7;

// Everything since the last catch-up (or the last `arg` days): each day's ticks and what wasn't done,
// the check-ins, new flags, workouts, what George changed in Google Calendar, then today's planner
// notes and what needs attention.
function catchup(doc, today, arg, now = new Date()) {
  const n = Number(arg);
  const since = n > 0 ? null : caughtUpSince(doc);
  const from = n > 0 ? addDays(today, 1 - Math.min(30, Math.floor(n)))
    : since ? logicalDay(new Date(since), 4) : addDays(today, -1);
  const first = daysBetween(from, today) >= CATCHUP_MAX_DAYS ? addDays(today, 1 - CATCHUP_MAX_DAYS) : from;
  const cutoff = since ?? `${first}T00:00`;
  const out = [header(doc, today)];
  out.push(n > 0 ? `Catching up on the last ${Math.floor(n)} day${n === 1 ? '' : 's'}.`
    : since ? `Catching up since the last catch-up, ${when(since)}${first > from ? ` (only the last ${CATCHUP_MAX_DAYS} days shown)` : ''}.`
    : 'First catch-up: yesterday and today.');

  // Start the day not done yet (js/morning.js): ask him for what's missing, write it, then `morning`.
  const morning = morningModel(doc, today);
  if (!morning.done) {
    const y = shortWeekday(morning.yesterday);
    const main = new Set(morning.meals.map((m) => m.slot).filter((s) => ['breakfast', 'lunch', 'dinner'].includes(s))).size;
    out.push(`Start the day isn't done: back ${morning.back ? morning.back.word : 'not answered'}; ${y} ${morning.close.closed ? 'closed' : `not closed (${morning.close.tickable.length} open)`}; `
      + `${morning.meals.length} meal${morning.meals.length === 1 ? '' : 's'} logged for ${y} (${main} of 3 main). Ask him what's missing, log it (back, done, meal), close ${y}, then {"op": "morning"}.`);
  }

  // His notes for Claude first (the Note for Claude widget, or ⚑ → For Claude): every open one, old or
  // new, oldest first, with when and what he was doing. Act on them, then `archive` each.
  const left = openFlags(doc, 'claude').filter((f) => (f.source ?? 'me') === 'me').reverse();
  if (left.length) {
    out.push('Notes George left you (act on each, then archive it):',
      ...left.map((f) => `  ${when(f.at ?? f.updated)}${f.doing ? `, during ${f.doing}` : ''}: ${q(String(f.text).replace(/\s+/g, ' '), 2000)} ${tag(f.id)}`));
  }

  out.push('Day by day:');
  const idx = doneIndex(doc);
  for (let d = first; d <= today; d = addDays(d, 1)) {
    const s = dayScore(doc, d, idx);
    const ticks = Object.values(doc.logs ?? {}).filter((l) => l.status === 'active' && l.kind === 'done' && l.day === d)
      .sort((a, b) => String(a.at ?? '').localeCompare(String(b.at ?? '')))
      .map((l) => `${q(doc.items[l.itemId]?.title ?? '?')}${l.at ? ` ${when(l.at).split(', ')[1]}` : ''}${l.source && l.source !== 'me' ? ` (${SOURCES[l.source] ?? l.source})` : ''}`);
    out.push(`  ${dayName(d, today)}: ${s.done} of ${s.total} done${d === today ? ' so far' : ''}`);
    if (ticks.length) out.push(`    ticked: ${ticks.join(', ')}`);
    if (s.open.length) out.push(`    ${d === today ? 'still open' : 'not done'}: ${s.open.map((r) => `${q(r.item.title)} ${tag(r.item.id)}`).join(', ')}`);
    if (s.pushed.length) out.push(`    pushed after the lock: ${s.pushed.map((e) => `${q(e.item.title)} → ${dayName(e.to, today)}`).join(', ')}`);
    if (s.missed.length || s.dropped.length) out.push(`    counted as missed: ${[...s.missed, ...s.dropped].map((e) => q(e.item.title)).join(', ')}`);
  }

  const said = checkinsSince(doc, first).filter((r) => r.day >= first);
  out.push(said.length ? 'Check-ins (what he said; newest first):' : 'No check-ins in that time.', ...said.flatMap((r) => checkinLines(r, today)));

  const flagsNew = Object.values(doc.flags ?? {}).filter((f) => f.status === 'active' && String(f.at ?? f.updated ?? '') > cutoff && !left.includes(f));
  if (flagsNew.length) {
    out.push('New flags:', ...flagsNew.map((f) => `  ${FLAG_KINDS[flagKind(f)]}: ${q(String(f.text).replace(/\s+/g, ' '), 600)} ${tag(f.id)} · from ${flagSourceName(f)}`));
  }

  const trained = workouts(doc).filter((w) => w.day >= first && w.day <= today);
  if (trained.length) out.push('Workouts (Hevy):', ...trained.map((w) => `  ${dayName(w.day, today)}: ${sessionLine(doc, w)}`));
  if (workouts(doc).length) out.push(`Training this week: ${trainingWeek(doc, today)}`);
  const food = foodLine(doc, first, today);
  if (food) out.push(food);
  const coach = coachLine(doc, first, today);
  if (coach) out.push(coach);

  // Each task once: where it started, where it ended up, and how many times it moved in between.
  const byItem = new Map();
  for (const c of [...changeList(doc)].reverse()) {
    if (c.source !== 'calendar' || !(String(c.at) > cutoff)) continue;
    for (const e of c.edits ?? []) {
      if (e.map !== 'items' || !e.before || !e.after) continue;
      const slot = (r) => `${r.date ? dayName(r.date, today) : '?'}${r.time ? ` ${r.time}` : ''}`;
      const gone = e.after.status === 'archived' && e.before.status === 'active';
      if (!gone && slot(e.before) === slot(e.after)) continue;
      const m = byItem.get(e.id) ?? { title: e.after.title ?? e.before.title, from: slot(e.before), moves: 0, first: c.at };
      Object.assign(m, { to: slot(e.after), gone, last: c.at, moves: m.moves + (gone ? 0 : 1) });
      byItem.set(e.id, m);
    }
  }
  if (byItem.size) {
    out.push('What he changed in Google Calendar (each task once, oldest first):', ...[...byItem].map(([id, m]) => `  ${q(m.title)} ${tag(id)}: ${m.gone
      ? `deleted ${when(m.last)}`
      : `${m.from} → ${m.to}${m.moves > 1 ? ` (moved ${m.moves} times, last ${when(m.last)})` : ` (${when(m.last)})`}`}`));
  }

  const notes = plannerNotes(doc, today);
  if (notes.length) out.push("The planner's notes today:", ...notes.map((x) => `  ${x}`));
  const needs = attention(doc, today);
  if (needs.length) out.push('Needs attention:', ...needs.map((x) => `  ${x}`));
  // EU days only when his plans go over the 90 (the week read always has them).
  if (euDays(doc).size && euSummary(doc, today).over) out.push(...euLines(doc, today));
  const open = openFlags(doc).length;
  if (open) out.push(`${open} open flag${open === 1 ? '' : 's'} in all (flags).`);
  return out.join('\n');
}

// Open flags in full, grouped by what they're for: George's feature requests and bugs, notes left
// for you (his own, and handoffs the retired Coach made), and notes for him. `flags
// <kind>` shows one group.
const KIND_WORDS = { feature: 'feature', features: 'feature', bug: 'bug', bugs: 'bug', claude: 'claude', 'for claude': 'claude', note: 'note', notes: 'note' };
function flags(doc, today, arg = '') {
  const want = String(arg ?? '').trim().toLowerCase();
  const only = want ? KIND_WORDS[want] : null;
  const open = openFlags(doc, only);
  const out = [header(doc, today)];
  if (want && !only) out.push(`(No kind called ${q(want)}, so here are all of them. Kinds: ${Object.keys(FLAG_KINDS).join(', ')}.)`);
  if (!open.length) return [...out, only ? `No open ${FLAG_KINDS[only]} flags.` : 'No open flags.'].join('\n');
  for (const [kind, label] of Object.entries(FLAG_KINDS)) {
    const group = open.filter((f) => flagKind(f) === kind);
    if (!group.length) continue;
    out.push(`${label} (${group.length}, newest first):`,
      ...group.map((f) => `  ${q(String(f.text).replace(/\s+/g, ' '), 1000)} ${tag(f.id)} · ${when(f.at ?? f.updated)}${f.doing ? ` · during ${f.doing}` : ''} · from ${flagSourceName(f)}`));
  }
  return out.join('\n');
}

function changes(doc, today, arg) {
  const n = Number(arg) > 0 ? Math.floor(Number(arg)) : 10;
  const list = changeList(doc).slice(0, n);
  const state = (c) => (c.undoneAt ? ' · undone' : c.pruned ? ' · too old to undo' : '');
  return [header(doc, today), list.length ? `Claude's last ${list.length} changes (newest first):` : "Claude hasn't changed anything yet.",
    ...list.map((c) => `  ${tag(c.id)} · ${when(c.at)} · ${c.summary}${c.source === 'coach' ? ' · by the Coach' : ''}${state(c)}`)].join('\n');
}

// What needs Claude's attention (js/attention.js).
function attentionRead(doc, day) {
  const lines = attention(doc, day);
  return [header(doc, day), lines.length ? 'Needs attention:' : 'Nothing needs attention.', ...lines.map((l) => `  ${l}`)].join('\n');
}

// Training from Hevy (js/gym.js): the connection, each key lift, cardio by week, the last 14 days'
// sessions, and the settings.
function gymRead(doc, day) {
  const config = gymConfig(doc);
  const out = [header(doc, day), ...gymStatusLines(doc, (iso) => when(iso))];
  const keys = keyLiftsNow(doc, day, config);
  out.push(`Key lifts now (the set ones while he's doing them, else his most trained in 4 weeks; a lift by estimated 1RM, Epley, bodyweight by best set in reps, a hold in seconds): ${keys.join(', ')}`);
  for (const lift of keys) {
    const s = liftSummary(doc, lift, day, config);
    if (!s) { out.push(`  ${lift}: no sessions yet`); continue; }
    const parts = [s.unit === 'kg' ? `est. 1RM ${kgText(s.value)} kg` : `best ${measureText(s.value, s.unit)}`, `last ${s.last.text} ${dayName(s.last.day, day)}`];
    parts.push(s.prDay ? `last PR ${dayName(s.prDay, day)}${s.pr ? ' (that session)' : ''}` : 'no PR yet');
    if (s.repNote) parts.push(`${s.repNote} at that weight`);
    parts.push(s.pace != null ? `pace ${paceText(s.pace, s.unit)} over 8 weeks` : 'pace: needs 4 sessions in 8 weeks');
    if (s.target) parts.push(s.projection?.reached ? `target ${measureText(s.target, s.unit)} reached` : s.projection ? `target ${measureText(s.target, s.unit)} → ~${s.projection.label}` : `target ${measureText(s.target, s.unit)}, no projection yet`);
    parts.push(`${s.sessions} session${s.sessions === 1 ? '' : 's'}`);
    out.push(`  ${lift}: ${parts.join(' · ')}`);
  }
  const quota = cardioQuotaId(doc, config);
  const all = workouts(doc);
  const weeks = [0, 1, 2, 3].map((n) => {
    const start = addDays(weekStart(day), -7 * n);
    const minutes = Math.round(all.filter((w) => w.day >= start && w.day <= addDays(start, 6)).reduce((m, w) => m + cardioOf(w).minutes, 0));
    return `${n === 0 ? 'this week' : `w/c ${dayName(start, day)}`} ${minutes} min`;
  });
  out.push(quota
    ? `Cardio target ${q(doc.items[quota].title)} ${tag(quota)} · ${formatProgress(weekTotal(doc, quota, day), doc.items[quota].target, 'minutes')} this week`
    : 'Cardio: no target linked — set one with {"op": "gym", "cardioQuota": "<a weekly target in minutes>"}');
  out.push(`  From Hevy: ${weeks.join(' · ')}`);
  const recent = all.filter((w) => w.day > addDays(day, -14) && w.day <= day);
  out.push(recent.length ? 'Last 14 days:' : 'No sessions in the last 14 days.');
  for (const w of [...recent].reverse()) out.push(`  ${dayName(w.day, day)}: ${sessionLine(doc, w, config)}`);
  out.push(...sessionBlock(doc, day));
  const habit = gymHabitId(doc, config);
  const targets = Object.entries(config.liftTargets).map(([l, kg]) => `${l} ${kgText(kg)}`).join(', ') || 'none';
  out.push(`Settings: keyLifts ${config.keyLifts.join(', ')} · liftTargets ${targets} · habit ${habit ? `${q(doc.items[habit].title)} ${tag(habit)}` : `"${config.habit}" (no single live habit matches)`}`);
  return out.join('\n');
}

// ---- The coach (js/coach.js) ---------------------------------------------------------------------

const backCounts = (scores) => BACK.map((word, i) => [word, scores.filter((s) => s.score === i).length])
  .filter(([, n]) => n).map(([word, n]) => `${word} ${n}`).join(', ');

// The sessions Claude planned for the next 7 days (with whether each is in Hevy yet, and done), and
// lifts from the last 14 days' sessions done in full at the weight — ready for more.
function sessionBlock(doc, day) {
  const out = [];
  const idx = doneIndex(doc);
  const ahead = sessionTasks(doc, day, addDays(day, 6));
  // planner/gas.js puts sessions into Hevy only after reading Hevy works, so while that fails they wait.
  const readFailing = gymStatus(doc)?.lastError;
  const waiting = readFailing
    ? `not in Hevy: the planner puts sessions in only after reading Hevy, and that is failing (${readFailing})`
    : 'waiting for the planner to put it into Hevy';
  if (ahead.length) {
    out.push("Sessions you've planned (next 7 days):");
    for (const t of ahead) {
      const w = sessionWorkout(doc, t);
      const bits = [`${dayName(t.date, day)}${t.time ? ` ${t.time}` : ''}: ${q(t.session.name)} ${tag(t.id)}`, sessionLines(t.session).join('; ')];
      bits.push(routineFor(doc, t) ? 'in Hevy' : waiting);
      if (w) bits.push('trained (Hevy workout)');
      else if (idx.get(t.id)?.has(t.date)) bits.push('ticked done');
      out.push(`  ${bits.join(' · ')}`);
    }
  }
  const { lastError } = routinesOf(doc);
  if (lastError) out.push(`Putting sessions into Hevy failed: ${lastError}`);
  const kept = Object.entries(libraryOf(doc));
  if (kept.length) {
    const state = libraryState(doc);
    out.push('Routines he keeps in Hevy (the `routine` op):');
    for (const [key, r] of kept) out.push(`  ${q(r.title)} [${key}]: ${r.exercises.length} exercises · ${state.byKey?.[key] ? `in Hevy since ${dayName(state.byKey[key].at.slice(0, 10), day)}` : 'waiting for the planner to put it into Hevy'}`);
    if (state.lastError) out.push(`  Putting them into Hevy failed: ${state.lastError}`);
  }
  const ready = [];
  for (const t of sessionTasks(doc, addDays(day, -13), day)) {
    const w = sessionWorkout(doc, t);
    if (!w) continue;
    for (const name of readyMarks(t.session, w)) {
      const ex = t.session.exercises.find((e) => e.name === name);
      ready.push(`${name} (${dayName(t.date, day)}, ${kgText(ex.kg)} kg)`);
    }
  }
  if (ready.length) out.push(`Ready for more weight: ${ready.join(', ')}`);
  return out;
}

// Each morning's back answer over the last `days` days (14 by default).
function backRead(doc, today, arg) {
  const days = Math.max(1, Math.min(90, Number.parseInt(arg, 10) || 14));
  const scores = backScores(doc, today, days);
  const out = [header(doc, today)];
  if (!scores.length) return [...out, `No back answers in the last ${days} days.`].join('\n');
  out.push('Back, each morning (0 fine … 3 bad), oldest first:', ...scores.map((s) => `  ${dayName(s.day, today)}: ${BACK[s.score]}`));
  out.push(`${scores.length} of ${days} mornings answered: ${backCounts(scores)}`);
  return out.join('\n');
}

// One line for the catch-up: the back mornings and the sessions done in that time.
function coachLine(doc, first, today) {
  const scores = backScores(doc, today, daysBetween(first, today) + 1);
  const planned = sessionTasks(doc, first, today);
  if (!scores.length && !planned.length) return null;
  const idx = doneIndex(doc);
  const sore = scores.filter((s) => s.score >= 2).map((s) => (s.day === today ? 'today' : shortWeekday(s.day)));
  const done = planned.filter((t) => sessionWorkout(doc, t) || idx.get(t.id)?.has(t.date)).length;
  return [scores.length ? `Back: ${backCounts(scores)}${sore.length ? ` (sore ${sore.join(', ')})` : ''}` : 'Back: no answers',
    planned.length ? `sessions done ${done} of ${planned.length}` : null].filter(Boolean).join(' · ');
}

// ---- Food (js/food.js) ------------------------------------------------------------------------------

const kcalText = (n) => Math.round(n).toLocaleString('en-GB');
const PORTION_WORDS = { lighter: 'lighter', right: 'about right', bigger: 'bigger' };
const waitingMeals = (doc) => Object.values(doc.meals ?? {})
  .filter((m) => m?.kind === 'meal' && m.status === 'active' && (m.state === 'pending' || (m.state === 'failed' && (m.tries ?? 0) < MAX_TRIES))).length;

function mealText(m) {
  const name = m.estimate?.name ?? m.text ?? m.slot;
  const parts = [`${clockLabel(m.at)} ${m.slot}`, name];
  if (m.correction) parts.push(`${m.correction.protein} g, ${kcalText(m.correction.kcal)} kcal — corrected by you from ${m.final ? kcalText(m.final.kcal) : '?'} (${m.correction.why})`);
  else if (m.final && m.batchId) parts.push(`${m.final.protein} g, ${kcalText(m.final.kcal)} kcal (his share ${m.share} of batch ${tag(m.batchId)})`);
  else if (m.final && m.items) parts.push(`${m.final.protein} g, ${kcalText(m.final.kcal)} kcal (counts he set: ${m.items.map((i) => `${i.qty}${i.unit ? ` ${i.unit}` : ''} ${i.name}`).join(', ')})`);
  else if (m.final) parts.push(`${m.final.protein} g, ${kcalText(m.final.kcal)} kcal (${PORTION_WORDS[m.portion] ?? 'about right'})`);
  else if (m.state === 'failed') parts.push(`couldn't estimate it${m.error ? ` (${m.error})` : ''}, try ${m.tries ?? 0} of ${MAX_TRIES}`);
  else parts.push('waiting to be estimated');
  const v = mealValue(m);
  if (v?.fibre != null) {
    parts.push(`carbs ${v.carbs ?? '?'} g, fat ${v.fat ?? '?'} g, fibre ${v.fibre} g, sugar ${v.sugar ?? '?'} g; veg ${v.veg ?? 0}, fruit ${v.fruit ?? 0}, oily fish ${v.oilyFish ?? 0}${v.plants?.length ? `; plants ${v.plants.join(', ')}` : ''}`);
    const gap = macroGap(v);
    if (gap) parts.push(`⚠ the grams come to about ${kcalText(gap)} kcal`);
  }
  if (m.estimate?.by === 'claude') parts.push('estimated by you');
  if (m.text && m.estimate?.name && m.text !== m.estimate.name) parts.push(`he said "${m.text}"`);
  if (m.photo) parts.push(`photo ${m.photo}`);
  else if (m.photoState === 'local') parts.push('(photo on the phone, not uploaded yet)');
  parts.push(tag(m.id));
  return `  ${parts.join(' · ')}`;
}

// Every meal of the last `days` days, newest day first, with protein against the target, then the
// week's calories against maintenance and what's still waiting.
function foodRead(doc, today, arg) {
  const days = Math.max(1, Math.min(31, Number.parseInt(arg, 10) || 7));
  const fuel = fuelSettings(doc);
  const { protein: target, maintenanceKcal } = fuel;
  const out = [header(doc, today)];
  for (let i = 0; i < days; i++) {
    const day = addDays(today, -i);
    const meals = mealsOn(doc, day);
    if (!meals.length) continue;
    const bal = dayBalance(doc, day);
    const balText = bal.known ? ` · fibre ${bal.fibre} of ${fuel.fibre} g, fruit & veg ${bal.fruitVeg} of ${fuel.fruitVeg}${bal.known < bal.meals ? ` (from ${bal.known} of ${bal.meals} meals)` : ''}` : '';
    out.push(`${shortWeekday(day)} ${shortDate(day)}: protein ${dayProtein(doc, day)} of ${target} g${balText}`, ...meals.map(mealText));
  }
  if (out.length === 1) out.push(`No meals logged in the last ${days} day${days === 1 ? '' : 's'}.`);
  const week = weekKcal(doc, today);
  if (week.average != null) {
    const verdict = maintenanceVerdict(week.average, maintenanceKcal);
    out.push(`Week: about ${kcalText(week.average)} kcal a day over ${week.days} day${week.days === 1 ? '' : 's'}${verdict
      ? ` — ${verdict} (${kcalText(maintenanceKcal)})`
      : ' — no maintenance figure yet; set one with {"op": "meal", "fuel": {"maintenanceKcal": …}} once there are two weeks of meals'}`);
  }
  const bal = weekBalanceText(doc, today, fuel);
  if (bal) out.push(bal);
  const pots = batches(doc).filter((b) => b.cookedOn > addDays(today, -Math.max(days, BATCH_DAYS)));
  if (pots.length) {
    out.push('Batches (the whole pot; his servings are shares of it, and nobody else’s are logged):');
    for (const b of pots) {
      const eaten = batchEaten(doc, b.id);
      const n = batchServings(doc, b.id).length;
      out.push(`  ${b.name}, cooked ${shortWeekday(b.cookedOn)} ${shortDate(b.cookedOn)} · ${b.protein} g, ${kcalText(b.kcal)} kcal · "${b.ingredients}" · ${n} serving${n === 1 ? '' : 's'}, ${Math.round(eaten * 100)}% of the pot logged ${tag(b.id)}`);
    }
  }
  const waiting = waitingMeals(doc);
  if (waiting) out.push(`${waiting} meal${waiting === 1 ? '' : 's'} waiting to be estimated`);
  out.push('Log his share of a batch with {"op": "meal", "share": "1/4", "of": "chilli", "day": "yesterday", "time": "12:30"}; save a new one with {"op": "meal", "batch": {"name": …, "ingredients": …, "protein": …, "kcal": …, "day": …}}.');
  out.push('Look at a photo with `photo <meal id>`; correct a big miss with {"op": "meal", "id": "…", "protein": …, "kcal": …, "carbs": …, "fat": …, "fibre": …, "sugar": …, "veg": …, "fruit": …, "oilyFish": …, "why": "…"}.');
  out.push('Log a meal he tells you about with your own estimate, item by item: {"op": "meal", "log": "his words", "day": …, "time": …, "items": [{"name", "qty", "unit", "protein", "kcal", "carbs", "fat", "fibre", "sugar", "veg", "fruit", "oilyFish"}], "plants": […]}.');
  return out.join('\n');
}

// The last seven days' balance against his targets, or null before any meal has a full estimate.
function weekBalanceText(doc, today, fuel) {
  const w = weekBalance(doc, today);
  if (!w.known) return null;
  const parts = [];
  if (w.days) {
    parts.push(`fibre ${w.fibre} g a day (target ${fuel.fibre})`, `fruit & veg ${w.fruitVeg} a day (${fuel.fruitVeg})`, `sugar ${w.sugar} g a day`);
    if (w.split) parts.push(`calories ${w.split.protein}% protein, ${w.split.carbs}% carbs, ${w.split.fat}% fat`);
  }
  parts.push(`${w.plants.length} different plants (${fuel.plants})`, `oily fish ${w.oilyFish} (${fuel.oilyFish})`);
  return `Balance, last 7 days${w.days ? ` (averages from ${w.days} full day${w.days === 1 ? '' : 's'})` : ' (no full day yet, so no averages)'}: ${parts.join(' · ')}`;
}

// One line for the catch-up: protein days on target, the week's calories, what's waiting.
function foodLine(doc, first, today) {
  const fuel = fuelSettings(doc);
  const { protein: target, maintenanceKcal } = fuel;
  const days = [];
  for (let d = first; d <= today; d = addDays(d, 1)) if (mealsOn(doc, d).length) days.push(d);
  if (!days.length && !waitingMeals(doc)) return null;
  const onTarget = days.filter((d) => dayProtein(doc, d) >= target).length;
  const full = days.map((d) => dayBalance(doc, d)).filter((b) => b.known && b.known === b.meals);
  const week = weekKcal(doc, today);
  const verdict = maintenanceVerdict(week.average, maintenanceKcal);
  const waiting = waitingMeals(doc);
  return [`Food: protein on target ${onTarget} of ${days.length} day${days.length === 1 ? '' : 's'}`,
    full.length ? `fibre on target ${full.filter((b) => b.fibre >= fuel.fibre).length} of ${full.length} full day${full.length === 1 ? '' : 's'}, fruit & veg ${full.filter((b) => b.fruitVeg >= fuel.fruitVeg).length} of ${full.length}` : null,
    week.average != null ? `about ${kcalText(week.average)} kcal a day${verdict ? ` (${verdict})` : ''}` : null,
    waiting ? `${waiting} waiting` : null].filter(Boolean).join(' · ');
}

// ---- Hours (js/hours.js) ----------------------------------------------------------------------------

const gbp = (n) => (n == null ? '?' : `£${n.toFixed(2)}`);
function hoursRead(doc, today) {
  const s = hoursSummary(doc, today);
  const out = [header(doc, today)];
  out.push(s.pay.rate == null
    ? 'Pay: no rate set yet — set it with {"op": "hours", "pay": {"rate": …, "holidayPct": …, "cutoff": …}}'
    : `Pay: ${gbp(s.pay.rate)} an hour + ${s.pay.holidayPct}% holiday, hours paid up to the ${ordinal(s.pay.cutoff)}, paid the month's last weekday${s.ratio < 1 ? ` · recent payslips keep ${Math.round(s.ratio * 100)}% after tax` : ''}`);
  out.push(`This pay period (${s.period}, ${s.current.from} to ${s.current.to}${s.current.endSet || s.current.startSet ? ', dates set by hand' : ''}): ${s.periodHours} h so far, ${s.current.toCome} h still booked`);
  out.push(`Next pay (${s.expected.period}, ~${dayName(s.expected.payday, today)}): ${s.expected.hours} h booked or done${s.expected.net != null ? `, about ${gbp(s.expected.net)}` : ''}`);
  out.push(`Average over the last 8 full weeks: ${s.weeklyAverage} h a week`);
  if (s.slips.length) {
    out.push('Payslips (paid hours vs calendar hours for the days each paid):');
    for (const p of s.slips) out.push(`  ${p.period} (${p.from} to ${p.to}): paid ${p.hours} h, calendar ${p.calendarHours} h${p.diff ? ` (${p.diff > 0 ? '+' : ''}${p.diff})` : ''}${p.rotaHours == null ? '' : `, RotaCloud ${p.rotaHours} h${p.rotaDiff ? ` (${p.rotaDiff > 0 ? '+' : ''}${p.rotaDiff})` : ''}`} · ${gbp(p.net)} net`);
  }
  if (s.upcoming.length) out.push(`Booked ahead: ${s.upcoming.map((x) => `${dayName(x.day, today)} ${Math.round(x.minutes / 6) / 10} h`).join(' · ')}`);
  if (s.notCounted.length) out.push(`Not counted (title isn't a shift): ${s.notCounted.map((x) => `${x.day} "${x.title}" [${x.eventId}]`).join(' · ')}`);
  return out.join('\n');
}

export const READS = {
  inspect: (doc, today, ref) => {
    if (!ref) return header(doc, today) + '\ninspect needs the ID from find or list';
    const { map, id, rec } = resolveId(doc, ref);
    const { _sync, ...record } = rec;
    // A key kept in the data (the widgets' one, on calendar.widgets) never needs to be read out in a chat.
    if (typeof record.key === 'string') record.key = '(hidden)';
    return header(doc, today) + '\n' + JSON.stringify({ map, record, ...(map === 'items' ? { blockers: blockers(doc, rec, today) } : {}),
      rules: Object.values(doc.rules ?? {}).filter((r) => r.definition.sourceId === id).map((r) => ({ id: r.id, title: r.title, enabled: r.enabled })) }, null, 2);
  },
  workflows: (doc, today) => [header(doc, today), 'Rules:',
    ...Object.values(doc.rules ?? {}).filter((r) => r.status === 'active').map((r) => `${tag(r.id)} ${r.enabled ? 'enabled' : 'paused'}: ${r.title}`),
    'Recent outcomes:', ...Object.values(doc.outcomes ?? {}).sort((a, b) => b.at.localeCompare(a.at)).slice(0, 10).map((r) => `${tag(r.id)} ${r.day} ${JSON.stringify(r.answers)}`),
    'Recent rule runs:', ...Object.values(doc.workflowRuns ?? {}).sort((a, b) => b.updated.localeCompare(a.updated)).slice(0, 10).map((r) => `${tag(r.id)} ${r.result}${r.error ? ': ' + r.error : ''}`),
    'Goal reviews:', ...Object.values(doc.reviews ?? {}).sort((a, b) => b.day.localeCompare(a.day)).slice(0, 10).map((r) => `${tag(r.id)} ${r.result.state}: ${r.result.summary ?? r.result.message ?? r.reason}`),
    'Pending reviews require the planner and its GEMINI_KEY. Review suggestions wait for acceptance.'
  ].join('\n'),
  today, week, goals, list, find, day, history: hist, checkins, catchup, flags, changes, planner: plannerRead, attention: attentionRead, gym: gymRead, food: foodRead, back: backRead, hours: hoursRead,
  // How the app is really being used (claude/usage.js), in his own time zone.
  usage: (doc, today, arg) => `${header(doc, today)}
${usageRead(doc, today, arg, { zone: deviceZone(doc) ?? undefined })}`,
  // What older copies of the skill still ask for.
  journal: checkins,
};

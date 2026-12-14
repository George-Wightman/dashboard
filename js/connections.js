// Connections (14 Dec 2026): where everything on the dashboard comes from, in one list — what each
// source brings, when it last worked, and what's wrong if it isn't. ⚙ → Connections shows it; Claude's
// `planner` read prints it. Each source already keeps its own status record; this only reads them.
// A source that isn't set up is left out. Pure.

import { plannerStatus, plannerLastRun } from './calendar.js';
import { gymStatus } from './gym.js';
import { duolingoStatus } from './duolingo.js';

export const ROTA_STATUS = 'rota-status';
const HOUR = 3600000;

const rec = (doc, map, id) => {
  const r = doc?.[map]?.[id];
  return r && r.status === 'active' ? r : null;
};

// [{ id, name, brings, last (ISO or null), problem (text or null), state: 'ok' | 'quiet' | 'problem' | 'off' }]
// `quietAfter` is how long a working source can go without a fresh time before it's worth a look:
// most write their time at most hourly, so a few hours. `sync` and `hebrew` are this device's own
// (they aren't in the synced file); `money` is money.json, when this device has it.
export function connections(doc, { now = new Date(), sync = null, hebrew = null, money = null } = {}) {
  const out = [];
  const add = (c, quietAfter) => {
    let state = 'ok';
    if (c.off) state = 'off';
    else if (c.problem) state = 'problem';
    else if (!c.last || now.getTime() - Date.parse(c.last) > quietAfter) state = 'quiet';
    out.push({ id: c.id, name: c.name, brings: c.brings, last: c.last ?? null, problem: c.problem ?? null, state });
  };

  const planner = plannerStatus(doc);
  if (planner) {
    add({ id: 'planner', name: 'Planner (Google Apps Script)', brings: 'Runs everything below every 10 minutes, and books your Google Calendar',
      last: plannerLastRun(doc), problem: planner.lastError, off: planner.paused }, 70 * 60000);
  }
  const rota = rec(doc, 'calendar', ROTA_STATUS);
  if (rota) add({ id: 'rota', name: 'RotaCloud', brings: 'Your shifts: the calendar, Hours and pay', last: rota.checked, problem: rota.lastError }, 3 * HOUR);
  const gym = gymStatus(doc);
  if (gym) add({ id: 'hevy', name: 'Hevy', brings: 'Workouts: ticks Gym, cardio minutes and your lifts', last: gym.lastSync, problem: gym.lastError }, 3 * HOUR);
  const health = rec(doc, 'gym', 'health-status');
  if (health) add({ id: 'health', name: 'Google Health', brings: 'Runs and rides from your watch and Strava, for cardio', last: health.lastSync, problem: health.lastError }, 3 * HOUR);
  const duo = duolingoStatus(doc);
  if (duo) add({ id: 'duolingo', name: 'Duolingo', brings: 'Hebrew XP, which keeps the Hebrew streak', last: duo.lastSync, problem: duo.lastError }, 3 * HOUR);
  // The Hebrew app: this device reads its progress; the planner reads it too, for the pings.
  const pings = rec(doc, 'calendar', 'hebrew:status');
  if (hebrew?.set || pings) {
    add({ id: 'hebrew', name: 'Hebrew app', brings: 'Practice minutes, words and milestones, and its reminders',
      last: hebrew?.at ?? pings?.lastRun ?? null, problem: hebrew?.problem || pings?.lastError || null }, 26 * HOUR);
  }
  if (sync?.set) {
    add({ id: 'sync', name: 'GitHub sync (this device)', brings: 'Keeps this device, your others and the planner in step',
      last: sync.lastSynced ?? null, problem: sync.problem || null }, 26 * HOUR);
  }
  if (money?.lastImport) {
    // Statements come when he adds them: worth a look once they're over five weeks behind.
    const to = money.lastImport.to;
    add({ id: 'statements', name: 'Bank statements', brings: `Spending and balances, from the PDFs you add (to ${to})`,
      last: money.lastImport.at, problem: null }, 35 * 24 * HOUR);
  }
  return out;
}

// "all working", or how many need a look.
export function connectionsSummary(list) {
  const bad = list.filter((c) => c.state === 'problem' || c.state === 'quiet').length;
  if (!list.length) return 'none yet';
  return bad ? `${bad} need${bad === 1 ? 's' : ''} a look` : 'all working';
}

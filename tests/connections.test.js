// ⚙ → Connections (js/connections.js): where everything comes from, and when each last worked.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { connections, connectionsSummary } from '../js/connections.js';
import { emptyDoc } from '../js/doc.js';

const NOW = new Date('2026-12-14T12:00:00Z');
const ago = (min) => new Date(NOW.getTime() - min * 60000).toISOString();

test('each source set up is listed with its state; one not set up is left out', () => {
  const doc = emptyDoc();
  doc.calendar.status = { id: 'status', status: 'active', lastRun: ago(5), lastError: null };
  doc.calendar['rota-status'] = { id: 'rota-status', status: 'active', checked: ago(30), lastError: null };
  doc.gym.status = { id: 'status', status: 'active', lastSync: ago(400), lastError: null };
  doc.calendar['duolingo-status'] = { id: 'duolingo-status', status: 'active', user: 'x', xp: 1, lastSync: ago(20), lastError: 'Duolingo answered 503' };
  const list = connections(doc, { now: NOW, sync: { set: true, lastSynced: ago(2), problem: '' }, money: { lastImport: { at: ago(60 * 24 * 5), to: '2026-12-01' } } });
  const by = Object.fromEntries(list.map((c) => [c.id, c.state]));
  assert.deepEqual(by, { planner: 'ok', rota: 'ok', hevy: 'quiet', sync: 'ok', statements: 'ok', duolingo: 'problem' });
  assert.ok(!('health' in by) && !('hebrew' in by));
  assert.match(list.find((c) => c.id === 'statements').brings, /to 2026-12-01/);
  assert.match(connectionsSummary(list), /need/);
});

test('a planner that has stopped, or is paused, says so', () => {
  const doc = emptyDoc();
  doc.calendar.status = { id: 'status', status: 'active', lastRun: ago(120), lastError: null };
  assert.equal(connections(doc, { now: NOW })[0].state, 'quiet');
  doc.calendar.status.paused = true;
  assert.equal(connections(doc, { now: NOW })[0].state, 'off');
  assert.equal(connectionsSummary([]), 'none yet');
  assert.equal(connectionsSummary([{ state: 'ok' }]), 'all working');
});

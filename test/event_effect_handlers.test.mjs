// Добавка към „Договорът в екрана“ (10.12.2026), част 1 т.1: a bookkeeping handler must never decide who is told.
// The branch put a schedule-dating handler on proforma.paid. The fan-out read "the type has a handler" as "the handler
// notifies", and Accounting stopped hearing that a proforma is paid. Only a handler registered with onNotify() sends the
// notice itself; any other handler is bookkeeping and leaves the fan-out alone.
import test from 'node:test';
import assert from 'node:assert/strict';
import { start, seedOffer, calendarDays } from './helpers.mjs';
import { on } from '../server/core.js';

async function signed(t, unit) {
  const a = t.admin, s = await seedOffer(t); await a.post(`/api/offers/${s.offer.id}/confirm`); t.sync();
  if (unit === 'calendar') calendarDays(t);
  const pid = t.db.prepare('SELECT MAX(id) i FROM projects').get().i;
  const c0 = (await a.get(`/api/projects/${pid}/contract`)).data;
  const terms = unit === 'calendar' ? { delivery_deadline: '2026-12-15' } : { prod_delivery_days: 20, internal_prod_days: 17, install_days: 19, final_payment_days: 14 };
  assert.equal((await a.patch(`/api/projects/${pid}/contract`, { advance_pct: 50, ...terms, row_version: c0.row_version })).status, 200);
  for (const x of ['submit', 'approve']) assert.equal((await a.post(`/api/projects/${pid}/contract/${x}`, {})).status, 200, x);
  const sign = unit === 'calendar' ? { signed_on: '2026-11-20', install_start: '2026-12-01', install_deadline: '2026-12-20' } : { signed_on: '2026-11-20' };
  const r = await a.post(`/api/projects/${pid}/contract/sign`, sign); assert.equal(r.status, 200, JSON.stringify(r.data)); t.sync();
  return pid;
}

for (const unit of ['calendar', 'working']) test(`a paid advance proforma reaches Accounting (${unit} days)`, async () => {
  const t = await start();
  try {
    const pid = await signed(t, unit), acc = await t.mkUser('acc1', 'accounting');
    const pf = t.db.prepare("SELECT id FROM proformas WHERE project_id = ? AND kind = 'advance'").get(pid);
    assert.equal((await acc.post(`/api/proformas/${pf.id}/paid`, { paid_at: '2026-11-24' })).status, 200); t.sync();
    const ev = t.db.prepare("SELECT id FROM events WHERE type = 'proforma.paid'").get();
    assert.ok(ev, 'proforma.paid emitted');
    const to = t.db.prepare('SELECT department FROM notifications WHERE event_id = ?').all(ev.id).map(n => n.department);
    assert.deepEqual(to, ['accounting'], 'the paid proforma notice is back, as on live');
  } finally { await t.stop(); }
});

test('the class: a bookkeeping handler on a type without a routing entry keeps that type\'s notice', async () => {
  // proforma.cancelled has no routing entry and no handler: its emit names Accounting. A bookkeeping handler added
  // later (as the branch did on proforma.paid) must leave that notice alone. Registered last: it stays for this file only.
  on('proforma.cancelled', 'test_bookkeeping', () => ({ noop: true }));
  const t = await start();
  try {
    const pid = await signed(t, 'calendar'), acc = await t.mkUser('acc1', 'accounting');
    const pf = t.db.prepare("SELECT id FROM proformas WHERE project_id = ? AND kind = 'advance'").get(pid);
    assert.equal((await acc.post(`/api/proformas/${pf.id}/cancel`, {})).status, 200); t.sync();
    const ev = t.db.prepare("SELECT id FROM events WHERE type = 'proforma.cancelled'").get();
    assert.equal(t.db.prepare("SELECT status FROM event_effects WHERE event_id = ? AND handler = 'test_bookkeeping'").get(ev.id)?.status, 'ok', 'the handler ran');
    assert.deepEqual(t.db.prepare('SELECT department FROM notifications WHERE event_id = ?').all(ev.id).map(n => n.department), ['accounting']);
  } finally { await t.stop(); }
});

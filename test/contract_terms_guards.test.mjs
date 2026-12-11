// Guards found by the pre-ship review of the contract-terms engine (commit 1dbcd41): the PAUSE judges the proforma send
// date at d0, stage pins live only on working-day contracts, the delivery period never goes negative, day counts and
// pinned dates have limits (and the engine stays fast on any stored value), and a date must exist in the calendar.
import test from 'node:test';
import assert from 'node:assert/strict';
import { contractTerms } from '../server/calc.js';
import { start, seedOffer, calendarDays } from './helpers.mjs';

// CTR-2026-005 as in contract_terms.test.mjs, proformas shaped like real rows (no stage link: one interim stage)
const CTR = { signed_on: '2026-11-28', advance_pct: 50, subject_kind: 'supply_install', prod_delivery_days: 20, internal_prod_days: 17,
  internal_delivery_days: null, install_days: 19, final_payment_days: 14, readiness_letter_required: 0 };
const stages = (interimPaid = '2027-01-07') => [
  { id: 1, kind: 'advance', seq: 1, gross: 15846.01, paid: 15846.01, paid_at: '2026-12-01' },
  { id: 2, kind: 'interim', seq: 1, gross: 9507.61, paid: interimPaid ? 9507.61 : 0, paid_at: interimPaid },
  { id: 3, kind: 'final', seq: 1, gross: 6338.40, paid: 0, paid_at: null }];
const pfs = interimSent => [{ id: 11, kind: 'advance', issued_on: '2026-11-28', sent_at: '2026-11-28', status: 'issued' },
  { id: 12, kind: 'interim', issued_on: '2026-12-18', sent_at: interimSent, status: 'issued' }];
const ctx = (over = {}) => ({ milestones: stages(), proformas: pfs('2026-12-18'), facts: {}, overrides: new Map(), today: '2027-01-10', ...over });
const pause = p => ({ active: p.active, from: p.from, lift: p.lift, open: p.open, reasons: p.reasons });

test('PAUSE judges the proforma send date at d0: sent after d0 does not lift a pause that held; a grace that lapses unpaid holds (C1-61)', () => {
  // production ends 29.12, d0 = 30.12; interim booked 07.01
  const late = contractTerms(CTR, ctx({ proformas: pfs('2027-01-04') }));
  assert.deepEqual(pause(late.pause), { active: true, from: '2026-12-30', lift: '2027-01-07', open: false, reasons: ['payment'] });
  assert.equal(late.delivery_start.value, '2027-01-08');
  // sent 28.12 (before d0): 3 working days of grace run to 31.12. C1-61 (decision 18, 11.12.2026): a grace still running at
  // d0 does not hold — but unpaid when it ends, the stage holds from the next working day (04.01) until it is paid (07.01)
  const graceLapsed = contractTerms(CTR, ctx({ proformas: pfs('2026-12-28') }));
  assert.deepEqual(pause(graceLapsed.pause), { active: true, from: '2027-01-04', lift: '2027-01-07', open: false, reasons: ['payment'] });
  assert.equal(graceLapsed.delivery_start.value, '2027-01-08');
  // paid inside the grace (30.12): no hold at all
  const onTime = contractTerms(CTR, ctx({ proformas: pfs('2026-12-28'), milestones: stages('2026-12-30') }));
  assert.equal(onTime.pause.active, false);
  assert.equal(onTime.delivery_start.value, '2026-12-30');
});

test('a derived negative delivery period gives no delivery date, never one before production ends', () => {
  const t = contractTerms({ ...CTR, internal_prod_days: 25 }, ctx({ milestones: stages('2026-12-20') }));
  assert.equal(t.internal_delivery_days, null);
  assert.deepEqual([t.planned_delivery_end.value, t.delivery_deadline.value], [null, null]);
  assert.ok(t.prod_end.value, 'production end still shown');
});

test('the engine stays fast on absurd stored values (no event-loop freeze)', () => {
  const t0 = performance.now();
  const huge = contractTerms({ ...CTR, internal_prod_days: 1e7, install_days: 1e7 }, ctx());
  const pinned = contractTerms(CTR, ctx({ milestones: stages('2026-12-20'), overrides: new Map([['install_end', { value: '9999-12-31' }]]) }));
  const ms = performance.now() - t0;
  assert.ok(ms < 500, `took ${ms.toFixed(0)} ms`);
  assert.equal(huge.prod_end.value, null, 'over the limit = unknown');
  assert.equal(pinned.install_end.value, '9999-12-31');
  // C1-21 (third check): a pinned date is never a PAUSE shift — no pause, no shift, whatever the pin
  assert.equal(pinned.card4.shift_wd, 0, 'a pin is no pause shift');
});

async function draftContract(t, body = {}) {
  const a = t.admin, s = await seedOffer(t); await a.post(`/api/offers/${s.offer.id}/confirm`); t.sync();
  const pid = t.db.prepare('SELECT MAX(id) i FROM projects').get().i;
  if (Object.keys(body).length) assert.equal((await a.patch(`/api/projects/${pid}/contract`, body)).status, 200);
  return pid;
}
const contractRow = (t, pid) => ({ ...t.db.prepare('SELECT days_unit, prod_delivery_days, internal_prod_days, install_days FROM contracts WHERE project_id = ?').get(pid) });

test('a stage pin applies only while the contract counts working days, and can always be cleared', async () => {
  const t = await start();
  try {
    const a = t.admin, pid = await draftContract(t, { days_unit: 'working' });
    let c = (await a.put(`/api/projects/${pid}/contract/payments`, { kind: 'advance', pct: 20, due_on: '2027-01-20' })).data;
    const adv = c.payments.find(m => m.kind === 'advance');
    assert.equal((await a.put(`/api/contract-payments/${adv.id}/terms/due_on`, { value: '2027-02-01' })).status, 200);
    calendarDays(t);   // an older calendar-day contract (decision 1: no new one is switched to calendar days)
    c = (await a.get(`/api/projects/${pid}/contract`)).data;
    const m = c.payments.find(x => x.id === adv.id);
    assert.deepEqual([m.due.value, m.due.formula, m.due.override], ['2027-01-20', '2027-01-20', null], 'calendar contract: the typed due date');
    assert.equal((await a.del(`/api/contract-payments/${adv.id}/terms/due_on`)).status, 200, 'a leftover pin can be cleared');
    assert.equal(t.db.prepare("SELECT COUNT(*) n FROM term_overrides WHERE superseded_at IS NULL").get().n, 0);
    assert.equal((await a.put(`/api/contract-payments/${adv.id}/terms/due_on`, { value: '2027-02-01' })).status, 400, 'no new pin on a calendar contract');
  } finally { await t.stop(); }
});

test('internal production cannot be longer than the contract production term', async () => {
  const t = await start();
  try {
    const a = t.admin, pid = await draftContract(t, { days_unit: 'working', prod_delivery_days: 20, internal_prod_days: 17 });
    for (const body of [{ internal_prod_days: 25 }, { prod_delivery_days: 10 }, { prod_delivery_days: 30, internal_prod_days: 31 }]) {
      const r = await a.patch(`/api/projects/${pid}/contract`, body);
      assert.equal(r.status, 400, JSON.stringify(body));
      assert.match(r.data.error, /Вътрешният срок за производство/);
    }
    assert.deepEqual(contractRow(t, pid), { days_unit: 'working', prod_delivery_days: 20, internal_prod_days: 17, install_days: null }, 'row unchanged');
    assert.equal((await a.patch(`/api/projects/${pid}/contract`, { internal_prod_days: 20 })).status, 200, 'equal is allowed');
  } finally { await t.stop(); }
});

test('limits: day counts up to 2000, pinned dates within 10 years of today, dates that exist in the calendar', async () => {
  const t = await start();
  try {
    const a = t.admin, pid = await draftContract(t, { days_unit: 'working', prod_delivery_days: 20 });
    for (const k of ['prod_delivery_days', 'install_days', 'internal_delivery_days', 'final_payment_days']) {
      const r = await a.patch(`/api/projects/${pid}/contract`, { [k]: 10000000 });
      assert.equal(r.status, 400, k);
    }
    assert.equal((await a.patch(`/api/projects/${pid}/contract`, { install_days: 2000 })).status, 200, '2000 is allowed');
    assert.equal(contractRow(t, pid).install_days, 2000);
    const pin = value => a.put(`/api/projects/${pid}/contract/terms/install_end`, { value });
    const y = Number(new Date().toISOString().slice(0, 4));
    for (const value of ['9999-12-31', `${y + 11}-01-01`, `${y - 11}-01-01`, '2026-02-31']) assert.equal((await pin(value)).status, 400, value);
    assert.equal((await pin(`${y + 1}-03-01`)).status, 200);
    const fact = await a.put(`/api/projects/${pid}/contract/facts/readiness_date`, { value: '2026-02-31' });
    assert.equal(fact.status, 400);
    assert.match(fact.data.error, /календара/);

    // proforma sent date
    const pid2 = await draftContract(t);
    for (const x of ['submit', 'approve']) await a.post(`/api/projects/${pid2}/contract/${x}`, { advance_pct: 50 });
    assert.equal((await a.post(`/api/projects/${pid2}/contract/sign`, { signed_on: '2026-01-10', install_start: '2026-03-02', install_deadline: '2026-03-20' })).status, 200);
    t.sync();
    const pf = t.db.prepare("SELECT id FROM proformas WHERE project_id = ? AND kind = 'advance'").get(pid2).id;
    const sent = await a.post(`/api/proformas/${pf}/sent`, { sent_at: '2026-02-31' });
    assert.equal(sent.status, 400);
    assert.match(sent.data.error, /календара/);
    assert.equal(t.db.prepare('SELECT sent_at FROM proformas WHERE id = ?').get(pf).sent_at, null);
  } finally { await t.stop(); }
});

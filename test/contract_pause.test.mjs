// DESIGN §5.2 row 13, §5.3 / §9 T5: the date a proforma was sent is entered once (Accounting) and drives the advance due
// date; the readiness letter date typed on the contract lifts the PAUSE. Both are read by the engine on every view.
// Dates are in the past on purpose: the API refuses future payment, sending and letter dates.
import test from 'node:test';
import assert from 'node:assert/strict';
import { start, seedOffer } from './helpers.mjs';

async function workingContract(t, { signed_on = '2026-11-28', ...extra } = {}) {
  const a = t.admin, s = await seedOffer(t); await a.post(`/api/offers/${s.offer.id}/confirm`); t.sync();
  const pid = t.db.prepare('SELECT MAX(id) i FROM projects').get().i;
  assert.equal((await a.patch(`/api/projects/${pid}/contract`, { days_unit: 'working', subject_kind: 'supply_install', prod_delivery_days: 20, internal_prod_days: 17,
    install_days: 19, final_payment_days: 14, ...extra })).status, 200);
  for (const x of ['submit', 'approve']) await a.post(`/api/projects/${pid}/contract/${x}`, { advance_pct: 50 });
  assert.equal((await a.post(`/api/projects/${pid}/contract/sign`, { signed_on, install_start: '2027-01-06', install_deadline: '2027-02-01' })).status, 200);
  t.sync();
  return pid;
}
const contract = (t, pid) => t.admin.get(`/api/projects/${pid}/contract`).then(r => r.data);

test('sent date is recorded once and drives the advance due', async () => {
  const t = await start();
  try {
    const pid = await workingContract(t), a = t.admin;
    const pf = t.db.prepare("SELECT * FROM proformas WHERE project_id = ? AND kind = 'advance'").get(pid);
    assert.equal(pf.issued_on, '2026-11-28', 'issued with the signing');
    assert.equal((await contract(t, pid)).terms.advance_due.value, null, 'not sent yet → no due date');
    const tech = await t.mkUser('tech1', 'technical');
    assert.equal((await tech.post(`/api/proformas/${pf.id}/sent`, { sent_at: '2026-11-30' })).status, 403);
    const r = await a.post(`/api/proformas/${pf.id}/sent`, { sent_at: '2026-11-30' });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.sent_at, '2026-11-30');
    assert.equal((await contract(t, pid)).terms.advance_due.value, '2026-12-07', 'latest of signed 28.11 / issued 28.11 / sent 30.11 + 5 working days');
    const again = await a.post(`/api/proformas/${pf.id}/sent`, { sent_at: '2026-12-01' });
    assert.equal(again.status, 400);
    assert.match(again.data.error, /вече/);
    assert.equal(t.db.prepare('SELECT sent_at FROM proformas WHERE id = ?').get(pf.id).sent_at, '2026-11-30', 'entered once');
    // not before it was issued, not in the future, a real date
    const pf2 = await a.post('/api/proformas', { project_id: pid, kind: 'interim', amount: 100, issued_on: '2026-12-03' });
    assert.equal(pf2.status, 200, JSON.stringify(pf2.data));
    assert.equal((await a.post(`/api/proformas/${pf2.data.id}/sent`, { sent_at: '2026-12-02' })).status, 400);
    assert.equal((await a.post(`/api/proformas/${pf2.data.id}/sent`, { sent_at: '2099-01-01' })).status, 400);
    assert.equal((await a.post(`/api/proformas/${pf2.data.id}/sent`, { sent_at: 'вчера' })).status, 400);
    assert.equal((await a.post(`/api/proformas/${pf2.data.id}/sent`, { sent_at: '2026-12-03' })).status, 200);
    const audit = t.db.prepare("SELECT * FROM audit_log WHERE entity_type = 'proforma' AND entity_id = ? AND action = 'sent'").all(pf.id);
    assert.equal(audit.length, 1);
    // 2.3 (10.12.2026): the advance proforma of a working-day contract now falls due on the engine's date — the move is in the record
    assert.deepEqual(JSON.parse(audit[0].after), { sent_at: '2026-11-30', due_on: '2026-12-07' });
    assert.equal(t.db.prepare('SELECT due_on FROM proformas WHERE id = ?').get(pf.id).due_on, '2026-12-07');
    assert.ok(t.db.prepare("SELECT COUNT(*) n FROM events WHERE entity_type = 'proforma' AND entity_id = ?").get(pf.id).n >= 2, 'issued + sent');
  } finally { await t.stop(); }
});

test('typed readiness date lifts the pause', async () => {
  const t = await start();
  try {
    // advance booked 01.10.2026 → production 17 wd ends 26.10, first delivery day 27.10 (no rest day in October)
    const pid = await workingContract(t, { signed_on: '2026-09-28', readiness_letter_required: 1 }), a = t.admin;
    let c = await contract(t, pid);
    assert.equal(c.readiness_letter_required, 1);
    const adv = c.payments.find(m => m.kind === 'advance'), int = c.payments.find(m => m.kind === 'interim');
    const p1 = await a.post(`/api/projects/${pid}/payments`, { contract_payment_id: adv.id, amount: adv.gross, tx_date: '2026-10-01' });
    assert.equal(p1.status, 200, JSON.stringify(p1.data));
    const p2 = await a.post(`/api/projects/${pid}/payments`, { contract_payment_id: int.id, amount: int.gross, tx_date: '2026-10-20' });
    assert.equal(p2.status, 200, JSON.stringify(p2.data));
    c = await contract(t, pid);
    assert.equal(c.terms.prod_end.value, '2026-10-26');
    assert.deepEqual([c.terms.pause.active, c.terms.pause.open, c.terms.pause.reasons], [true, true, ['readiness']], 'interim paid before 27.10, no letter yet → open pause');
    const tech = await t.mkUser('tech2', 'technical');
    assert.equal((await tech.put(`/api/projects/${pid}/contract/facts/readiness_date`, { value: '2026-11-02' })).status, 403);
    assert.equal((await a.put(`/api/projects/${pid}/contract/facts/readiness_date`, { value: '02.11.2026' })).status, 400);
    assert.equal((await a.put(`/api/projects/${pid}/contract/facts/readiness_date`, { value: '2099-01-01' })).status, 400);
    assert.equal((await a.put(`/api/projects/${pid}/contract/facts/ppp_date`, { value: '2026-11-02' })).status, 400, 'only the readiness date is typed here');
    const r = await a.put(`/api/projects/${pid}/contract/facts/readiness_date`, { value: '2026-11-02' });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    c = r.data;
    assert.deepEqual([c.terms.pause.active, c.terms.pause.open, c.terms.pause.from, c.terms.pause.lift], [true, false, '2026-10-27', '2026-11-02']);
    assert.equal(c.terms.delivery_start.value, '2026-11-03');
    assert.equal(c.terms.delivery_deadline.value, '2026-11-05');
    assert.equal(c.readiness_date, '2026-11-02');
    // a later correction is a new confirmed row; the latest one counts, the earlier one stays as history
    c = (await a.put(`/api/projects/${pid}/contract/facts/readiness_date`, { value: '2026-10-23' })).data;
    assert.equal(c.terms.pause.active, false, 'letter before the first delivery day → no pause');
    assert.equal(c.terms.delivery_deadline.value, '2026-10-29');
    const rows = t.db.prepare("SELECT * FROM document_facts WHERE entity_type = 'contract' AND fact = 'readiness_date' ORDER BY id").all();
    assert.deepEqual(rows.map(f => [f.value, f.status, f.document_id]), [['2026-11-02', 'confirmed', null], ['2026-10-23', 'confirmed', null]]);
    assert.ok(rows.every(f => f.decided_by && f.decided_at));
    assert.equal(t.db.prepare("SELECT COUNT(*) n FROM audit_log WHERE entity_type = 'contract' AND action = 'fact'").get().n, 2);
  } finally { await t.stop(); }
});

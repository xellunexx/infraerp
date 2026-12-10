// DESIGN §5.5 / §9 T6: a person may pin a contract date over its formula. The pin keeps its trace (formula value, who, when,
// why), the dates after it follow the pinned value, a date pinned on its own stays put, and clearing returns to the formula.
import test from 'node:test';
import assert from 'node:assert/strict';
import { start, seedOffer, calendarDays } from './helpers.mjs';

/** CTR-2026-005: signed 28.11, advance sent 28.11 and booked 01.12, interim sent 18.12 and booked 21.12 (part) + 29.12 (rest),
 *  readiness letter 30.12. The API refuses dates after today (06.12.2026 when this was written), so the later facts are
 *  written as the API writes them: proforma sent_at, ledger rows on the stage, a confirmed readiness fact. */
const book = (t, pid, stageId, amount, date) => t.db.prepare(`INSERT INTO transactions (code, uid, project_id, direction, category, amount, status, tx_date, contract_payment_id)
  VALUES (?, ?, ?, 'in', 'Плащане по договор', ?, 'paid', ?, ?)`).run(`TX-T6-${stageId}-${date}`, `t6-${stageId}-${date}`, pid, amount, date, stageId);
async function ctr(t) {
  const a = t.admin, s = await seedOffer(t); await a.post(`/api/offers/${s.offer.id}/confirm`); t.sync();
  const pid = t.db.prepare('SELECT MAX(id) i FROM projects').get().i;
  assert.equal((await a.patch(`/api/projects/${pid}/contract`, { days_unit: 'working', subject_kind: 'supply_install', prod_delivery_days: 20, internal_prod_days: 17,
    install_days: 19, final_payment_days: 14, readiness_letter_required: 1 })).status, 200);
  for (const x of ['submit', 'approve']) await a.post(`/api/projects/${pid}/contract/${x}`, { advance_pct: 50 });
  assert.equal((await a.post(`/api/projects/${pid}/contract/sign`, { signed_on: '2026-11-28', install_start: '2027-01-06', install_deadline: '2027-02-01' })).status, 200);
  t.sync();
  const advPf = t.db.prepare("SELECT id FROM proformas WHERE project_id = ? AND kind = 'advance'").get(pid).id;
  assert.equal((await a.post(`/api/proformas/${advPf}/sent`, { sent_at: '2026-11-28' })).status, 200);
  let c = (await a.get(`/api/projects/${pid}/contract`)).data;
  const adv = c.payments.find(m => m.kind === 'advance'), int = c.payments.find(m => m.kind === 'interim');
  assert.equal((await a.post(`/api/projects/${pid}/payments`, { contract_payment_id: adv.id, amount: adv.gross, tx_date: '2026-12-01' })).status, 200);
  const intPf = await a.post('/api/proformas', { project_id: pid, kind: 'interim', amount: int.net, issued_on: '2026-12-18' });
  assert.equal(intPf.status, 200, JSON.stringify(intPf.data));
  t.db.prepare("UPDATE proformas SET sent_at = '2026-12-18' WHERE id = ?").run(intPf.data.id);
  const part = Math.round(int.gross * 40) / 100;
  book(t, pid, int.id, part, '2026-12-21');
  book(t, pid, int.id, Math.round((int.gross - part) * 100) / 100, '2026-12-29');
  const cid = t.db.prepare('SELECT id FROM contracts WHERE project_id = ?').get(pid).id;
  t.db.prepare(`INSERT INTO document_facts (entity_type, entity_id, fact, value, status, decided_at) VALUES ('contract', ?, 'readiness_date', '2026-12-30', 'confirmed', datetime('now'))`).run(cid);
  c = (await a.get(`/api/projects/${pid}/contract`)).data;
  return { pid, c };
}
const v = (terms, ...f) => Object.fromEntries(f.map(k => [k, terms[k].value]));
const CTR_DATES = { delivery_start: '2026-12-31', delivery_deadline: '2027-01-05', install_start: '2027-01-06', install_end: '2027-02-01', final_due: '2027-02-19' };

test('override keeps trace and recalculates dependents', async () => {
  const t = await start();
  try {
    const { pid, c: c0 } = await ctr(t), a = t.admin;
    const admin = t.db.prepare("SELECT id FROM users WHERE username = 'admin'").get();
    const F = Object.keys(CTR_DATES);
    assert.deepEqual(v(c0.terms, ...F), CTR_DATES, 'CTR-2026-005 under convention A');
    assert.deepEqual([c0.terms.pause.from, c0.terms.pause.lift], ['2026-12-30', '2026-12-30']);
    const put = (field, value, reason = 'потвърдено от доставчика') => a.put(`/api/projects/${pid}/contract/terms/${field}`, { value, reason });

    let r = await put('delivery_deadline', '2027-01-08');
    assert.equal(r.status, 200, JSON.stringify(r.data));
    let c = r.data;
    assert.deepEqual(v(c.terms, 'delivery_deadline', 'install_start', 'install_end', 'final_due'),
      { delivery_deadline: '2027-01-08', install_start: '2027-01-11', install_end: '2027-02-04', final_due: '2027-02-24' });
    const tr = c.terms.delivery_deadline.override;
    assert.equal(c.terms.delivery_deadline.formula, '2027-01-05');
    assert.equal(tr.formula_value, '2027-01-05');
    assert.equal(tr.by, admin.id);
    assert.ok(tr.at);
    assert.equal(tr.reason, 'потвърдено от доставчика');
    assert.equal(c.delivery_due, '2027-01-08', 'the deadline everyone reads follows the pin');

    // a date pinned on its own stays put when the date before it moves
    assert.equal((await put('install_end', '2027-02-10')).status, 200);
    c = (await put('delivery_deadline', '2027-01-12')).data;
    assert.deepEqual(v(c.terms, 'delivery_deadline', 'install_start', 'install_end', 'final_due'),
      { delivery_deadline: '2027-01-12', install_start: '2027-01-13', install_end: '2027-02-10', final_due: '2027-03-02' });
    assert.equal(c.terms.install_end.formula, '2027-02-08', 'the formula keeps following the pinned delivery deadline');
    assert.equal(t.db.prepare("SELECT COUNT(*) n FROM term_overrides WHERE entity_type = 'contract' AND field = 'delivery_deadline'").get().n, 2, 'history kept');

    // clearing both returns to the formula
    assert.equal((await a.del(`/api/projects/${pid}/contract/terms/delivery_deadline`)).status, 200);
    c = (await a.del(`/api/projects/${pid}/contract/terms/install_end`)).data;
    assert.deepEqual(v(c.terms, ...F), CTR_DATES);
    assert.equal(c.terms.delivery_deadline.override, null);
    assert.equal(t.db.prepare("SELECT COUNT(*) n FROM term_overrides WHERE superseded_at IS NULL").get().n, 0);

    // who and what
    const tech = await t.mkUser('tech1', 'technical');
    assert.equal((await tech.put(`/api/projects/${pid}/contract/terms/delivery_deadline`, { value: '2027-01-08' })).status, 403);
    assert.equal((await put('planned_delivery_end', '2027-01-08')).status, 400, 'only the dates of the contract card');
    assert.equal((await put('delivery_deadline', '08.01.2027')).status, 400);
    assert.equal((await a.put(`/api/projects/${pid}/contract/terms/delivery_deadline`, {})).status, 400);
    const events = t.db.prepare("SELECT COUNT(*) n FROM events WHERE type = 'contract.updated' AND entity_type = 'contract'").get().n;
    assert.ok(events >= 5);
  } finally { await t.stop(); }
});

test('a payment stage due date can be pinned and cleared; calendar-day contracts have no pins', async () => {
  const t = await start();
  try {
    const { pid, c } = await ctr(t), a = t.admin;
    const fin = c.payments.find(m => m.kind === 'final');
    const r = await a.put(`/api/contract-payments/${fin.id}/terms/due_on`, { value: '2027-02-26', reason: 'договорено с клиента' });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    const row = t.db.prepare("SELECT * FROM term_overrides WHERE entity_type = 'contract_payment' AND entity_id = ? AND superseded_at IS NULL").get(fin.id);
    assert.deepEqual([row.field, row.value, row.formula_value], ['due_on', '2027-02-26', '2027-02-19']);
    assert.equal((await a.put(`/api/contract-payments/${fin.id}/terms/amount`, { value: '1' })).status, 400, 'amounts are corrected in the payment plan');
    const tech = await t.mkUser('tech3', 'technical');
    assert.equal((await tech.put(`/api/contract-payments/${fin.id}/terms/due_on`, { value: '2027-02-26' })).status, 403);
    assert.equal((await a.del(`/api/contract-payments/${fin.id}/terms/due_on`)).status, 200);
    assert.equal(t.db.prepare("SELECT COUNT(*) n FROM term_overrides WHERE entity_type = 'contract_payment' AND superseded_at IS NULL").get().n, 0);

    const s = await seedOffer(t); await a.post(`/api/offers/${s.offer.id}/confirm`); t.sync(); calendarDays(t);
    const pid2 = t.db.prepare('SELECT MAX(id) i FROM projects').get().i;
    const cal = await a.put(`/api/projects/${pid2}/contract/terms/delivery_deadline`, { value: '2027-01-08' });
    assert.equal(cal.status, 400);
    assert.match(cal.data.error, /работни дни/);
  } finally { await t.stop(); }
});

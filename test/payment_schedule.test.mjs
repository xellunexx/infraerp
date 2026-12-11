// DESIGN §7.7 zone 3 / §9 T7: the payment schedule reads every column from the records — the stage document (an invoice
// that replaced the proforma wins), the day it went to the client, the due date from the contract terms (or a hand-set
// one), what came in, the date of the last payment, and the state with the remainder. Nothing is typed twice.
import test from 'node:test';
import assert from 'node:assert/strict';
import { start, seedOffer, calendarDays } from './helpers.mjs';

/** CTR-2026-005 (DESIGN §5.6): signed 28.11, advance sent 28.11 and booked 01.12, interim proforma issued and sent 18.12,
 *  readiness letter 30.12. The API refuses dates after today (07.12.2026 when this was written), so the later facts are
 *  written as the API writes them: proforma sent_at, ledger rows on the stage, a confirmed readiness fact. */
const book = (t, pid, stageId, amount, date) => t.db.prepare(`INSERT INTO transactions (code, uid, project_id, direction, category, amount, status, tx_date, contract_payment_id)
  VALUES (?, ?, ?, 'in', 'Плащане по договор', ?, 'paid', ?, ?)`).run(`TX-T7-${stageId}-${date}`, `t7-${stageId}-${date}`, pid, amount, date, stageId);
async function ctr(t) {
  const a = t.admin, s = await seedOffer(t); await a.post(`/api/offers/${s.offer.id}/confirm`); t.sync();
  const pid = t.db.prepare('SELECT MAX(id) i FROM projects').get().i;
  assert.equal((await a.patch(`/api/projects/${pid}/contract`, { days_unit: 'working', subject_kind: 'supply_install', prod_delivery_days: 20, internal_prod_days: 17,
    install_days: 19, final_payment_days: 14, readiness_letter_required: 1 })).status, 200);
  for (const x of ['submit', 'approve']) await a.post(`/api/projects/${pid}/contract/${x}`, { advance_pct: 50 });
  assert.equal((await a.post(`/api/projects/${pid}/contract/sign`, { signed_on: '2026-11-28', install_start: '2027-01-06', install_deadline: '2027-02-01' })).status, 200);
  t.sync();
  const advPf = t.db.prepare("SELECT id, code FROM proformas WHERE project_id = ? AND kind = 'advance'").get(pid);
  assert.equal((await a.post(`/api/proformas/${advPf.id}/sent`, { sent_at: '2026-11-28' })).status, 200);
  const c = (await a.get(`/api/projects/${pid}/contract`)).data;
  const adv = c.payments.find(m => m.kind === 'advance'), int = c.payments.find(m => m.kind === 'interim');
  assert.equal((await a.post(`/api/projects/${pid}/payments`, { contract_payment_id: adv.id, amount: adv.gross, tx_date: '2026-12-01' })).status, 200);
  const intPf = await a.post('/api/proformas', { project_id: pid, kind: 'interim', amount: int.net, issued_on: '2026-12-18' });
  assert.equal(intPf.status, 200, JSON.stringify(intPf.data));
  t.db.prepare("UPDATE proformas SET sent_at = '2026-12-18' WHERE id = ?").run(intPf.data.id);
  const cid = t.db.prepare('SELECT id FROM contracts WHERE project_id = ?').get(pid).id;
  t.db.prepare(`INSERT INTO document_facts (entity_type, entity_id, fact, value, status, decided_at) VALUES ('contract', ?, 'readiness_date', '2026-12-30', 'confirmed', datetime('now'))`).run(cid);
  return { pid, advPf, intPf: intPf.data, int };
}
const stage = (c, kind) => c.payments.find(m => m.kind === kind);
const r2 = n => Math.round(n * 100) / 100;

test('11 columns from the records', async () => {
  const t = await start();
  try {
    const { pid, advPf, intPf, int } = await ctr(t), a = t.admin;
    const part = r2(int.gross * 0.4);
    book(t, pid, int.id, part, '2026-12-21');
    let c = (await a.get(`/api/projects/${pid}/contract`)).data;

    // advance: paid in one payment; due = 5 working days after the later of signing / issue / sending (as the contract terms)
    let m = stage(c, 'advance');
    assert.deepEqual([m.status, m.remainder, m.last_paid_at, m.sent_at], ['paid', 0, '2026-12-01', '2026-11-28']);
    // C34-15: the document carries its own value with VAT, as Accounting issued it
    assert.deepEqual(m.document, { type: 'proforma', code: advPf.code, date: '2026-11-28', proforma: advPf.code, gross: m.gross });
    assert.equal(m.due.value, '2026-12-04');
    assert.equal(m.due.value, c.terms.advance_due.value);

    // interim after one tranche: partially paid, remainder = gross − received, last payment = that tranche
    m = stage(c, 'interim');
    assert.deepEqual([m.status, m.paid, m.remainder, m.last_paid_at, m.paid_at, m.sent_at], ['partial', part, r2(int.gross - part), '2026-12-21', null, '2026-12-18']);
    assert.deepEqual(m.document, { type: 'proforma', code: intPf.code, date: '2026-12-18', proforma: intPf.code, gross: m.gross });
    assert.deepEqual([m.due.value, m.due.formula, m.due.override], ['2026-12-22', '2026-12-22', null], '5 working days before the unpaused delivery');

    // final: nothing billed, nothing paid; due = the contract's final due — still a forecast while the interim keeps the PAUSE open
    m = stage(c, 'final');
    assert.deepEqual([m.status, m.remainder, m.last_paid_at, m.sent_at, m.document], ['upcoming', m.gross, null, null, null]);
    assert.equal(c.terms.forecast, true);
    assert.equal(m.due.value, c.terms.final_due.value);

    // the second tranche completes the interim: the last payment date is the second tranche
    book(t, pid, int.id, r2(int.gross - part), '2026-12-29');
    // the invoice that replaces the proforma (ledger document with proforma_id; not a payment)
    t.db.prepare(`INSERT INTO transactions (code, uid, project_id, direction, category, amount, status, tx_date, tx_kind, proforma_id, document_ref)
      VALUES ('TX-T7-INV', 't7-inv', ?, 'in', 'Фактура към клиент', ?, 'committed', '2026-12-29', 'client', ?, 'Ф-ра 100089')`).run(pid, int.gross, intPf.id);
    c = (await a.get(`/api/projects/${pid}/contract`)).data;
    m = stage(c, 'interim');
    assert.deepEqual([m.status, m.paid, m.remainder, m.last_paid_at, m.paid_at], ['paid', int.gross, 0, '2026-12-29', '2026-12-29']);
    assert.deepEqual(m.document, { type: 'invoice', code: 'Ф-ра 100089', date: '2026-12-29', proforma: intPf.code, gross: int.gross });
    // PAUSE closed 30.12 (letter 30.12) → final due 14 working days after montage, as DESIGN §5.6
    assert.deepEqual([c.terms.forecast, stage(c, 'final').due.value, c.terms.final_due.value], [false, '2027-02-19', '2027-02-19']);

    // a hand-set stage due date wins over the formula and keeps it
    const fin = stage(c, 'final');
    assert.equal((await a.put(`/api/contract-payments/${fin.id}/terms/due_on`, { value: '2027-02-26', reason: 'договорено с клиента' })).status, 200);
    m = stage((await a.get(`/api/projects/${pid}/contract`)).data, 'final');
    assert.deepEqual([m.due.value, m.due.formula, m.due.override?.formula_value, m.due.override?.reason], ['2027-02-26', '2027-02-19', '2027-02-19', 'договорено с клиента']);
  } finally { await t.stop(); }
});

test('a stage past its due date with nothing received is overdue (calendar-day contract: the typed due date)', async () => {
  const t = await start();
  try {
    const a = t.admin, s = await seedOffer(t); await a.post(`/api/offers/${s.offer.id}/confirm`); t.sync(); calendarDays(t);
    const pid = t.db.prepare('SELECT MAX(id) i FROM projects').get().i;
    for (const x of ['submit', 'approve']) await a.post(`/api/projects/${pid}/contract/${x}`, { advance_pct: 50 });
    assert.equal((await a.post(`/api/projects/${pid}/contract/sign`, { signed_on: '2026-10-01', install_start: '2026-10-20', install_deadline: '2026-11-10' })).status, 200);
    const cid = t.db.prepare('SELECT id FROM contracts WHERE project_id = ?').get(pid).id;
    t.db.prepare("UPDATE contract_payments SET due_on = '2026-11-02' WHERE contract_id = ? AND kind = 'final'").run(cid);
    const c = (await a.get(`/api/projects/${pid}/contract`)).data;
    assert.equal(c.terms, null);
    const m = stage(c, 'final');
    assert.deepEqual([m.status, m.remainder, m.due.value, m.due.formula, m.due.override], ['overdue', m.gross, '2026-11-02', '2026-11-02', null]);
  } finally { await t.stop(); }
});

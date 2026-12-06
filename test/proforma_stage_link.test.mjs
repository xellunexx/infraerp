// QUESTIONS Q4 / DESIGN §3: a proforma records the payment stage it bills (proformas.contract_payment_id). One rule picks
// it — the explicit stage, or the first stage of the kind no active proforma bills yet — and every reader uses the link:
// the stage document and sent date, the PAUSE, payments made against the proforma, a payment named by stage.
import test from 'node:test';
import assert from 'node:assert/strict';
import { start, seedOffer } from './helpers.mjs';
import * as dbm from '../server/db.js'; // namespace: the red run on the old code fails per test, not at load

/** Working-day contract, 50 % advance, two typed interim stages of 1000 net, signed 28.11, advance booked 01.12. */
async function twoInterims(t) {
  const a = t.admin, s = await seedOffer(t); await a.post(`/api/offers/${s.offer.id}/confirm`); t.sync();
  const pid = t.db.prepare('SELECT MAX(id) i FROM projects').get().i;
  assert.equal((await a.patch(`/api/projects/${pid}/contract`, { days_unit: 'working', subject_kind: 'supply_install', prod_delivery_days: 20, internal_prod_days: 17,
    install_days: 19, final_payment_days: 14 })).status, 200);
  for (let i = 0; i < 2; i++) assert.equal((await a.put(`/api/projects/${pid}/contract/payments`, { kind: 'interim', amount: 1000 })).status, 200);
  for (const x of ['submit', 'approve']) await a.post(`/api/projects/${pid}/contract/${x}`, { advance_pct: 50 });
  assert.equal((await a.post(`/api/projects/${pid}/contract/sign`, { signed_on: '2026-11-28', install_start: '2027-01-06', install_deadline: '2027-02-01' })).status, 200);
  t.sync();
  const c = (await a.get(`/api/projects/${pid}/contract`)).data;
  const st = { adv: c.payments.find(m => m.kind === 'advance'), int1: c.payments.find(m => m.kind === 'interim' && m.seq === 1),
    int2: c.payments.find(m => m.kind === 'interim' && m.seq === 2), fin: c.payments.find(m => m.kind === 'final') };
  assert.ok(st.int1 && st.int2, 'two interim stages');
  assert.equal((await a.post(`/api/projects/${pid}/payments`, { contract_payment_id: st.adv.id, amount: st.adv.gross, tx_date: '2026-12-01' })).status, 200);
  return { pid, st };
}
const issue = (t, pid, body = {}) => t.admin.post('/api/proformas', { project_id: pid, kind: 'interim', amount: 1000, issued_on: '2026-11-30', ...body });
const linkOf = (t, id) => t.db.prepare('SELECT contract_payment_id l FROM proformas WHERE id = ?').get(id).l;
const stageOf = (c, id) => c.payments.find(m => m.id === id);

test('interim proformas bill the interim stages in order; each stage shows its own document and sent date; no false PAUSE', async () => {
  const t = await start();
  try {
    const { pid, st } = await twoInterims(t), a = t.admin;
    const advPf = t.db.prepare("SELECT id FROM proformas WHERE project_id = ? AND kind = 'advance'").get(pid).id;
    assert.equal(linkOf(t, advPf), st.adv.id, 'the advance proforma issued at signing bills the advance stage');
    const p1 = (await issue(t, pid)).data, p2 = (await issue(t, pid)).data, p3 = (await issue(t, pid)).data;
    assert.deepEqual([p1.contract_payment_id, p2.contract_payment_id, p3.contract_payment_id], [st.int1.id, st.int2.id, null], 'third = additional, no stage');
    assert.equal((await a.post(`/api/proformas/${p1.id}/sent`, { sent_at: '2026-12-01' })).status, 200);
    assert.equal((await a.post(`/api/proformas/${p2.id}/sent`, { sent_at: '2026-12-02' })).status, 200);
    let c = (await a.get(`/api/projects/${pid}/contract`)).data;
    assert.deepEqual([stageOf(c, st.int1.id).document?.code, stageOf(c, st.int1.id).sent_at], [p1.code, '2026-12-01']);
    assert.deepEqual([stageOf(c, st.int2.id).document?.code, stageOf(c, st.int2.id).sent_at], [p2.code, '2026-12-02']);
    // both sent 28.12, within the 3 working days of grace before d0 = 30.12 (written as the API writes it; the API refuses future dates)
    t.db.prepare("UPDATE proformas SET sent_at = '2026-12-28' WHERE id IN (?, ?)").run(p1.id, p2.id);
    c = (await a.get(`/api/projects/${pid}/contract`)).data;
    assert.equal(c.terms.prod_end.value, '2026-12-29');
    assert.equal(c.terms.pause.active, false, 'sent in time: no PAUSE');
  } finally { await t.stop(); }
});

test('an explicit stage must be free, of the same kind and of this contract; a cancelled proforma frees its stage', async () => {
  const t = await start();
  try {
    const { pid, st } = await twoInterims(t), a = t.admin;
    const p1 = (await issue(t, pid)).data;
    for (const [body, why] of [[{ contract_payment_id: st.fin.id }, 'other kind'], [{ contract_payment_id: st.int1.id }, 'already billed'], [{ contract_payment_id: 999999 }, 'not this contract']]) {
      const r = await issue(t, pid, body);
      assert.equal(r.status, 400, why);
    }
    const p2 = (await issue(t, pid, { contract_payment_id: st.int2.id })).data;
    assert.equal(p2.contract_payment_id, st.int2.id);
    assert.equal((await a.post(`/api/proformas/${p1.id}/cancel`)).status, 200);
    const p3 = (await issue(t, pid)).data;
    assert.equal(p3.contract_payment_id, st.int1.id, 'the stage of the cancelled proforma is billed again');
  } finally { await t.stop(); }
});

test('payments follow the link: by proforma to its stage, by stage to its proforma, a contradicting pair is refused', async () => {
  const t = await start();
  try {
    const { pid, st } = await twoInterims(t), a = t.admin;
    const p1 = (await issue(t, pid)).data, p2 = (await issue(t, pid)).data;
    assert.equal((await a.post(`/api/projects/${pid}/payments`, { proforma_id: p2.id, amount: 300, tx_date: '2026-12-03' })).status, 200);
    let c = (await a.get(`/api/projects/${pid}/contract`)).data;
    assert.deepEqual([stageOf(c, st.int1.id).paid, stageOf(c, st.int2.id).paid], [0, 300], 'paid on the 2nd proforma counts for the 2nd stage');
    const r = await a.post(`/api/projects/${pid}/payments`, { contract_payment_id: st.int2.id, amount: 200, tx_date: '2026-12-04' });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(t.db.prepare('SELECT proforma_id FROM transactions WHERE id = ?').get(r.data.payment.id).proforma_id, p2.id, 'named by stage: settles that stage\'s proforma');
    c = (await a.get(`/api/projects/${pid}/contract`)).data;
    assert.equal(stageOf(c, st.int2.id).paid, 500);
    const bad = await a.post(`/api/projects/${pid}/payments`, { proforma_id: p1.id, contract_payment_id: st.int2.id, amount: 10, tx_date: '2026-12-04' });
    assert.equal(bad.status, 400);
    assert.match(bad.data.error, /друг етап/);
  } finally { await t.stop(); }
});

test('backfill: proformas issued before the link are matched to the stages of their kind in order', async () => {
  const t = await start();
  try {
    const { pid, st } = await twoInterims(t), a = t.admin;
    const advPf = t.db.prepare("SELECT id FROM proformas WHERE project_id = ? AND kind = 'advance'").get(pid).id;
    const p1 = (await issue(t, pid)).data, p2 = (await issue(t, pid)).data, p3 = (await issue(t, pid)).data;
    const gone = (await issue(t, pid, { kind: 'final', amount: 5 })).data;
    assert.equal((await a.post(`/api/proformas/${gone.id}/cancel`)).status, 200);
    t.db.exec('UPDATE proformas SET contract_payment_id = NULL');
    assert.equal(dbm.backfillProformaStages?.(t.db), 3);
    assert.deepEqual([advPf, p1.id, p2.id, p3.id, gone.id].map(id => linkOf(t, id)), [st.adv.id, st.int1.id, st.int2.id, null, null]);
  } finally { await t.stop(); }
});

// (a cancelled proforma is never restored by a change request: its status is frozen there — FROZEN.proforma)
test('a change request that changes the kind of a proforma moves its link by the same rule', async () => {
  const t = await start();
  try {
    const { pid, st } = await twoInterims(t), a = t.admin;
    const p1 = (await issue(t, pid)).data, p2 = (await issue(t, pid)).data, extra = (await issue(t, pid)).data;
    const change = async (id, payload) => {
      const cr = await a.post('/api/change-requests', { entity_type: 'proforma', entity_id: id, kind: 'edit', payload, reason: 'корекция' });
      assert.equal(cr.status, 200, JSON.stringify(cr.data));
      const r = await a.post(`/api/change-requests/${cr.data.id}/decide`, { decision: 'approve' });
      assert.equal(r.status, 200, JSON.stringify(r.data));
    };
    await change(extra.id, { kind: 'final' });
    assert.equal(linkOf(t, extra.id), st.fin.id, 'kind changed: the free stage of the new kind');
    await change(p2.id, { kind: 'final' });
    assert.equal(linkOf(t, p2.id), null, 'the final stage is billed already: additional');
    assert.equal((await issue(t, pid)).data.contract_payment_id, st.int2.id, 'the interim stage it left is free again');
    await change(extra.id, { kind: 'other' });
    assert.equal(linkOf(t, extra.id), null);
    assert.equal(linkOf(t, p1.id), st.int1.id, 'untouched');
  } finally { await t.stop(); }
});

test('a stage billed by a live proforma is not removed from the plan; a cancelled one lets it go', async () => {
  const t = await start();
  try {
    const a = t.admin, s = await seedOffer(t); await a.post(`/api/offers/${s.offer.id}/confirm`); t.sync();
    const pid = t.db.prepare('SELECT MAX(id) i FROM projects').get().i;
    const c = (await a.put(`/api/projects/${pid}/contract/payments`, { kind: 'interim', amount: 1000 })).data;
    const m = c.payments.find(x => x.kind === 'interim');
    const pf = (await issue(t, pid)).data;
    assert.equal(pf.contract_payment_id, m.id, 'a draft contract stage is billed too');
    const r = await a.del(`/api/contract-payments/${m.id}`);
    assert.equal(r.status, 400);
    assert.match(r.data.error, /проформа/);
    assert.equal((await a.post(`/api/proformas/${pf.id}/cancel`)).status, 200);
    assert.equal((await a.del(`/api/contract-payments/${m.id}`)).status, 200);
    assert.equal(linkOf(t, pf.id), null);
  } finally { await t.stop(); }
});

// pre-deploy review: the backfill follows the stage the proforma's own payments already name (one stage → that stage;
// several → no stage), so no payment written before the link contradicts it and every old payment stays editable
test('backfill: a proforma takes the stage its payments name; payments naming different stages leave it unlinked', async () => {
  const t = await start();
  try {
    const { pid, st } = await twoInterims(t), a = t.admin;
    const advPf = t.db.prepare("SELECT id FROM proformas WHERE project_id = ? AND kind = 'advance'").get(pid).id;
    // p3 (its payments name two stages) is issued before p2: forced by order it would take the 1st stage and contradict a payment
    const p1 = (await issue(t, pid)).data, p3 = (await issue(t, pid)).data, p2 = (await issue(t, pid)).data;
    t.db.exec('UPDATE proformas SET contract_payment_id = NULL'); // as before the link existed
    // before the link a payment named by stage settled the oldest open proforma of the kind: p1 for the 2nd stage
    const old = (await a.post(`/api/projects/${pid}/payments`, { contract_payment_id: st.int2.id, amount: 100, tx_date: '2026-12-03' })).data.payment;
    assert.deepEqual([old.proforma_id, old.contract_payment_id], [p1.id, st.int2.id]);
    for (const [m, amount] of [[st.int1, 50], [st.int2, 60]])
      assert.equal((await a.post(`/api/projects/${pid}/payments`, { proforma_id: p3.id, contract_payment_id: m.id, amount, tx_date: '2026-12-04' })).status, 200);
    assert.equal(dbm.backfillProformaStages?.(t.db), 3);
    assert.deepEqual([advPf, p1.id, p2.id, p3.id].map(id => linkOf(t, id)), [st.adv.id, st.int2.id, st.int1.id, null]);
    assert.equal(t.db.prepare(`SELECT COUNT(*) n FROM transactions t JOIN proformas f ON f.id = t.proforma_id
      WHERE t.contract_payment_id IS NOT NULL AND f.contract_payment_id IS NOT NULL AND f.contract_payment_id != t.contract_payment_id`).get().n, 0, 'no payment contradicts a link');
    const r = await a.patch(`/api/transactions/${old.id}`, { note: 'корекция' });
    assert.equal(r.status, 200, JSON.stringify(r.data));
  } finally { await t.stop(); }
});

test('a stage the client already paid in full without a proforma is not billed again', async () => {
  const t = await start();
  try {
    const { pid, st } = await twoInterims(t), a = t.admin;
    assert.equal((await a.post(`/api/projects/${pid}/payments`, { contract_payment_id: st.int1.id, amount: st.int1.gross, tx_date: '2026-12-03' })).status, 200);
    const pf = (await issue(t, pid)).data;
    assert.equal(pf.contract_payment_id, st.int2.id, 'the paid 1st stage is skipped');
    let c = (await a.get(`/api/projects/${pid}/contract`)).data;
    assert.deepEqual([stageOf(c, st.int1.id).paid, stageOf(c, st.int2.id).document?.code], [st.int1.gross, pf.code]);
    assert.equal((await a.post(`/api/projects/${pid}/payments`, { proforma_id: pf.id, amount: 500, tx_date: '2026-12-04' })).status, 200);
    c = (await a.get(`/api/projects/${pid}/contract`)).data;
    assert.deepEqual([stageOf(c, st.int1.id).paid, stageOf(c, st.int2.id).paid], [st.int1.gross, 500], 'not counted twice');
    t.db.exec('UPDATE proformas SET contract_payment_id = NULL');
    dbm.backfillProformaStages?.(t.db);
    assert.equal(linkOf(t, pf.id), st.int2.id, 'the backfill skips it too');
    // a stage paid only in part is still open for its proforma
    const t2 = await twoInterims(t);
    assert.equal((await a.post(`/api/projects/${t2.pid}/payments`, { contract_payment_id: t2.st.int1.id, amount: 100, tx_date: '2026-12-03' })).status, 200);
    assert.equal((await issue(t, t2.pid)).data.contract_payment_id, t2.st.int1.id);
  } finally { await t.stop(); }
});

// clone check of the production backup: a proforma that paid its own (single) stage in full must keep that stage —
// the stage is "already paid" only by money other than this proforma's
test('backfill: a proforma whose own payments paid its stage keeps that stage', async () => {
  const t = await start();
  try {
    const { pid, st } = await twoInterims(t), a = t.admin;
    const fin = (await issue(t, pid, { kind: 'final', amount: st.fin.net })).data;
    assert.equal(fin.contract_payment_id, st.fin.id);
    assert.equal((await a.post(`/api/proformas/${fin.id}/paid`, { paid_at: '2026-12-05' })).status, 200); // by proforma only, as PF-0002 in production
    t.db.exec('UPDATE proformas SET contract_payment_id = NULL');
    dbm.backfillProformaStages?.(t.db);
    assert.equal(linkOf(t, fin.id), st.fin.id);
  } finally { await t.stop(); }
});

test('the backfill is marked done in the same transaction; until then every start runs it again', async () => {
  const t = await start();
  try {
    const { pid, st } = await twoInterims(t);
    const p1 = (await issue(t, pid)).data;
    const marker = () => t.db.prepare("SELECT value FROM settings WHERE key = 'proforma_stage_backfill'").get()?.value ?? null;
    assert.ok(marker(), 'a new database is marked at its first start');
    t.db.exec("UPDATE proformas SET contract_payment_id = NULL; DELETE FROM settings WHERE key = 'proforma_stage_backfill'"); // a backfill that never finished
    dbm.ensureProformaStageBackfill?.(t.db);
    assert.equal(linkOf(t, p1.id), st.int1.id);
    assert.ok(marker());
    t.db.exec('UPDATE proformas SET contract_payment_id = NULL');
    dbm.ensureProformaStageBackfill?.(t.db);
    assert.equal(linkOf(t, p1.id), null, 'marked done: an additional proforma issued later is never linked by a restart');
  } finally { await t.stop(); }
});

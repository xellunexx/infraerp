// The adversarial review of „График до подписа“ (workflow wf_2e7be613-de1, 10.12.2026) confirmed four defects of the plan:
//  - a signed contract with no advance row (signed before plans existed) lost the advance the screen shows on the first
//    save of that row — a note alone wrote an empty advance (regression of the redesign);
//  - Accounting could change a signed stage's due date, due condition and name, against the operator's Q2 decision: after
//    signing Управител/Договори correct the dates, Счетоводство only the amounts (pre-existing);
//  - with a plan value of 0 the over-the-value check never fired, so signing wrote interims owed on a contract worth 0;
//  - an empty interim beside a typed one went into the signed plan as a stage with no money that can never be removed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { start, seedOffer } from './helpers.mjs';
import { planOf, stageNet, grossOf } from '../server/payments.js';

async function draft(t) {
  const a = t.admin, s = await seedOffer(t); await a.post(`/api/offers/${s.offer.id}/confirm`); t.sync();
  const pid = t.db.prepare('SELECT MAX(id) i FROM projects').get().i, cid = t.db.prepare('SELECT id FROM contracts WHERE project_id = ?').get(pid).id;
  const c0 = (await a.get(`/api/projects/${pid}/contract`)).data;
  assert.equal((await a.patch(`/api/projects/${pid}/contract`, { prod_delivery_days: 20, internal_prod_days: 17, install_days: 19, final_payment_days: 14, row_version: c0.row_version })).status, 200);
  return { a, pid, cid };
}
const signIt = async x => {
  for (const step of ['submit', 'approve']) { const r = await x.a.post(`/api/projects/${x.pid}/contract/${step}`, {}); assert.equal(r.status, 200, `${step} ${JSON.stringify(r.data)}`); }
  return x.a.post(`/api/projects/${x.pid}/contract/sign`, { signed_on: '2026-12-01' });
};
const row = (t, cid, kind, seq = 1) => ({ ...t.db.prepare('SELECT * FROM contract_payments WHERE contract_id = ? AND kind = ? AND seq = ?').get(cid, kind, seq) });

test('a signed contract with no advance row: saving that row keeps the advance the screen shows', async () => {
  const t = await start();
  try {
    const x = await draft(t);
    assert.equal((await x.a.put(`/api/projects/${x.pid}/contract/payments/plan`, { stages: [{ kind: 'advance', pct: 30 }] })).status, 200);
    const r = await signIt(x); assert.equal(r.status, 200, JSON.stringify(r.data)); t.sync();
    // a contract signed before plans existed: no advance row
    t.db.prepare("DELETE FROM contract_payments WHERE contract_id = ? AND kind = 'advance'").run(x.cid);
    const total = (await x.a.get(`/api/projects/${x.pid}/contract`)).data.plan_total;
    const acc = await t.mkUser('acc1', 'accounting');
    const s = await acc.put(`/api/projects/${x.pid}/contract/payments`, { kind: 'advance', note: 'по банка' });
    assert.equal(s.status, 200, JSON.stringify(s.data));
    const adv = row(t, x.cid, 'advance');
    assert.deepEqual([adv.pct, adv.amount, adv.gross, adv.note], [30, stageNet(total, 30), grossOf(stageNet(total, 30), 20), 'по банка'], 'the note keeps the contract\'s advance');
  } finally { await t.stop(); }
});

test('after signing Accounting corrects only the amounts; the dates and the stage names are Договори/Управител (Q2)', async () => {
  const t = await start();
  try {
    const x = await draft(t);
    assert.equal((await x.a.put(`/api/projects/${x.pid}/contract/payments/plan`, { stages: [{ kind: 'advance', pct: 50 }, { kind: 'interim', pct: 30 }, { kind: 'final', note: '—' }] })).status, 200);
    const r = await signIt(x); assert.equal(r.status, 200, JSON.stringify(r.data)); t.sync();
    const fin = row(t, x.cid, 'final'), int = row(t, x.cid, 'interim');
    const acc = await t.mkUser('acc1', 'accounting'), dog = await t.mkUser('dog1', 'contracts');
    for (const body of [{ id: fin.id, due_on: '2027-05-05' }, { id: fin.id, due_note: 'след основата' }, { id: int.id, label: 'Преди доставка' }]) {
      const s = await acc.put(`/api/projects/${x.pid}/contract/payments`, body);
      assert.equal(s.status, 403, `Accounting may not change ${Object.keys(body)[1]}: ${JSON.stringify(s.data)}`);
    }
    assert.deepEqual([row(t, x.cid, 'final').due_on, row(t, x.cid, 'final').due_note, row(t, x.cid, 'interim').label], [fin.due_on, fin.due_note, int.label], 'nothing written');
    // the same values sent back unchanged are no change (a whole-plan save carries them)
    assert.equal((await acc.put(`/api/projects/${x.pid}/contract/payments`, { id: fin.id, due_on: fin.due_on, note: 'по банка' })).status, 200, 'a note is anyone\'s');
    assert.equal((await acc.put(`/api/projects/${x.pid}/contract/payments`, { id: fin.id, amount: fin.amount - 10 })).status, 200, 'Accounting corrects the amount');
    // Договори correct the dates, never the amounts
    assert.equal((await dog.put(`/api/projects/${x.pid}/contract/payments`, { id: fin.id, due_on: '2027-05-05' })).status, 200);
    assert.equal(row(t, x.cid, 'final').due_on, '2027-05-05');
    assert.equal((await dog.put(`/api/projects/${x.pid}/contract/payments`, { id: fin.id, amount: 1 })).status, 403);
  } finally { await t.stop(); }
});

test('a plan value of 0: interims typed by amount are over the value', () => {
  const p = planOf([{ id: 1, kind: 'interim', seq: 1, pct: null, amount: 500 }], { total: 0, advancePct: 30 });
  assert.equal(p.over, 500, 'the advance and the interims exceed the value by 500');
  assert.equal(planOf([{ id: 1, kind: 'interim', seq: 1, pct: 20, amount: null }], { total: 0, advancePct: 30 }).over, 0, 'percents of nothing owe nothing');
  assert.equal(planOf([], { total: 0, advancePct: null }).over, 0);
});

test('an empty interim beside a typed one is not signed: signing names it, removing it lets signing through', async () => {
  const t = await start();
  try {
    const x = await draft(t);
    assert.equal((await x.a.put(`/api/projects/${x.pid}/contract/payments/plan`, { stages: [{ kind: 'advance', pct: 50 }, { kind: 'interim' }, { kind: 'interim', pct: 20 }] })).status, 200);
    let r = await signIt(x);
    assert.equal(r.status, 400, JSON.stringify(r.data));
    assert.match(r.data.error, /Междинно плащане №1/);
    assert.equal(t.db.prepare("SELECT status FROM contracts WHERE id = ?").get(x.cid).status, 'approved', 'nothing signed');
    // before signing an interim is still the plan's: the empty stage is removed and signing passes
    const del = await x.a.del(`/api/contract-payments/${row(t, x.cid, 'interim', 1).id}`);
    assert.equal(del.status, 200, JSON.stringify(del.data));
    r = await x.a.post(`/api/projects/${x.pid}/contract/sign`, { signed_on: '2026-12-01' });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    const ints = t.db.prepare("SELECT pct, amount FROM contract_payments WHERE contract_id = ? AND kind = 'interim'").all(x.cid).map(m => ({ ...m }));
    assert.equal(ints.length, 1); assert.equal(ints[0].pct, 20); assert.ok(ints[0].amount > 0);
  } finally { await t.stop(); }
});

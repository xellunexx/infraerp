// Добавка към „Договорът в екрана“ (10.12.2026), част 1 т.2: the payment plan checks who owns each KIND of field, not only
// who may call the route. The table route accepts Accounting or Contracts for the whole request, so Accounting could set the
// draft advance % (a contract clause; PATCH /contract refuses them) and pin a stage's computed due date (Q2: dates are for
// Управител and Договори; Счетоводство corrects only amounts). Every change of a stage is audited field by field.
import test from 'node:test';
import assert from 'node:assert/strict';
import { start, seedOffer } from './helpers.mjs';

async function draft(t) {
  const s = await seedOffer(t); await t.admin.post(`/api/offers/${s.offer.id}/confirm`); t.sync();
  const pid = t.db.prepare('SELECT MAX(id) i FROM projects').get().i;
  return { pid, c: () => t.db.prepare('SELECT * FROM contracts WHERE project_id = ?').get(pid) };
}
async function signedWorking(t) {
  const a = t.admin, { pid, c } = await draft(t);
  const r = await a.patch(`/api/projects/${pid}/contract`, { advance_pct: 50, prod_delivery_days: 20, internal_prod_days: 17, install_days: 5, final_payment_days: 14, row_version: c().row_version });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  for (const x of ['submit', 'approve']) assert.equal((await a.post(`/api/projects/${pid}/contract/${x}`, {})).status, 200, x);
  assert.equal((await a.post(`/api/projects/${pid}/contract/sign`, { signed_on: '2026-11-20' })).status, 200); t.sync();
  return { pid, c };
}
const events = (t, type) => t.db.prepare('SELECT COUNT(*) n FROM events WHERE type = ?').get(type).n;

for (const pct of [30, null]) test(`Accounting cannot set the draft advance % from the table (${pct ?? 'cleared'})`, async () => {
  const t = await start();
  try {
    const { pid, c } = await draft(t), acc = await t.mkUser('acc1', 'accounting');
    assert.equal((await t.admin.patch(`/api/projects/${pid}/contract`, { advance_pct: 40, row_version: c().row_version })).status, 200);   // a clause to change or clear
    const before = c(), n = events(t, 'contract.updated');
    const r = await acc.put(`/api/projects/${pid}/contract/payments`, { kind: 'advance', pct });
    assert.equal(r.status, 403, JSON.stringify(r.data));
    const after = c();
    assert.deepEqual([after.advance_pct, after.advance_set], [before.advance_pct, before.advance_set], 'the clause is untouched');
    assert.equal(events(t, 'contract.updated'), n);
    assert.equal((await acc.patch(`/api/projects/${pid}/contract`, { advance_pct: 30, row_version: after.row_version })).status, 403, 'same answer as the contract form');
  } finally { await t.stop(); }
});

test('Contracts sets the draft advance % from the table, as before', async () => {
  const t = await start();
  try {
    const { pid, c } = await draft(t), ctr = await t.mkUser('ctr1', 'contracts');
    assert.equal((await ctr.put(`/api/projects/${pid}/contract/payments`, { kind: 'advance', pct: 50 })).status, 200);
    assert.deepEqual([c().advance_pct, c().advance_set], [50, 1]);
  } finally { await t.stop(); }
});

test('a stage\'s computed due date is corrected by Управител and Договори only (Q2)', async () => {
  const t = await start();
  try {
    const { pid } = await signedWorking(t), acc = await t.mkUser('acc1', 'accounting'), ctr = await t.mkUser('ctr1', 'contracts'), mgr = await t.mkUser('mgr1', 'manager');
    const adv = t.db.prepare("SELECT m.id FROM contract_payments m JOIN contracts c ON c.id = m.contract_id WHERE c.project_id = ? AND m.kind = 'advance'").get(pid).id;
    const url = `/api/contract-payments/${adv}/terms/due_on`;
    assert.equal((await acc.put(url, { value: '2026-12-01', reason: 'проба' })).status, 403, 'Accounting may not pin a date');
    assert.equal(t.db.prepare("SELECT COUNT(*) n FROM term_overrides WHERE entity_type = 'contract_payment'").get().n, 0);
    assert.equal((await ctr.put(url, { value: '2026-12-01', reason: 'проба' })).status, 200);
    assert.equal((await acc.del(url)).status, 403, 'nor clear one');
    assert.equal((await mgr.del(url)).status, 200);
  } finally { await t.stop(); }
});

test('every field a stage change touches is in its audit row, before and after', async () => {
  const t = await start();
  try {
    const { pid } = await draft(t), ctr = await t.mkUser('ctr1', 'contracts');
    const r = await ctr.put(`/api/projects/${pid}/contract/payments`, { kind: 'final', label: 'Окончателно', note: 'след акт 19', due_on: '2027-02-01', due_note: 'след приемане' });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    const a = t.db.prepare("SELECT before, after FROM audit_log WHERE action = 'payment_plan' ORDER BY id DESC LIMIT 1").get();
    const after = JSON.parse(a.after);
    for (const [k, v] of Object.entries({ label: 'Окончателно', note: 'след акт 19', due_on: '2027-02-01', due_note: 'след приемане' })) assert.equal(after[k], v, k);
    const r2 = await ctr.put(`/api/projects/${pid}/contract/payments`, { kind: 'final', due_on: '2027-03-01' });
    assert.equal(r2.status, 200);
    const b = t.db.prepare("SELECT before, after FROM audit_log WHERE action = 'payment_plan' ORDER BY id DESC LIMIT 1").get();
    assert.equal(JSON.parse(b.before).due_on, '2027-02-01');
    assert.equal(JSON.parse(b.after).due_on, '2027-03-01');
  } finally { await t.stop(); }
});

// Review 10.12.2026 (#16, #19): the advance stage is one clause in % and in money (1.3). The amount bypassed the clause
// rights (Accounting in draft, anyone after sending), and submit with advance_pct moved the contract but not the stage — in
// both cases signing was refused later for a mismatch nobody could see.
test('the advance amount is the advance clause; submit moves the advance stage with the contract', async () => {
  const t = await start();
  try {
    const { pid, c } = await draft(t), acc = await t.mkUser('acc1', 'accounting'), dog = await t.mkUser('dog1', 'contracts');
    assert.equal((await t.admin.patch(`/api/projects/${pid}/contract`, { advance_pct: 50, row_version: c().row_version })).status, 200);
    assert.equal((await dog.put(`/api/projects/${pid}/contract/payments`, { kind: 'advance', pct: 50 })).status, 200);
    // the advance row as the plan reads it (before signing its money is worked out from the clause)
    const adv = async () => { const m = (await t.admin.get(`/api/projects/${pid}/contract`)).data.payments.find(x => x.kind === 'advance'); return { pct: m.pct, net: m.net }; };
    const was = await adv();
    assert.equal((await acc.put(`/api/projects/${pid}/contract/payments`, { kind: 'advance', pct: 30 })).status, 403, 'Accounting: not in draft');
    assert.equal((await acc.put(`/api/projects/${pid}/contract/payments`, { kind: 'advance', amount: 1000 })).status, 400, 'an advance amount is no decision at all');
    assert.deepEqual(await adv(), was);
    // submit with a new advance: the stage is the contract's advance
    assert.equal((await t.admin.post(`/api/projects/${pid}/contract/submit`, { advance_pct: 40 })).status, 200);
    assert.equal((await adv()).pct, 40, 'the stage reads the submitted advance');
    const sent = await dog.put(`/api/projects/${pid}/contract/payments`, { kind: 'advance', pct: 30 });
    assert.equal(sent.status, 400, 'a sent clause'); assert.match(sent.data.error, /изпратен/);
    assert.equal((await adv()).pct, 40);
    assert.equal((await t.admin.post(`/api/projects/${pid}/contract/approve`, {})).status, 200);
    assert.equal((await t.admin.post(`/api/projects/${pid}/contract/sign`, { signed_on: '2026-11-20' })).status, 200, 'signing finds one advance');
  } finally { await t.stop(); }
});

// дизайн „График до подписа“ (10.12.2026): a draft no longer holds an advance amount apart from its % — there is nothing for
// sending to correct and nothing left for signing to refuse
test('a draft holds the advance as its % only; the plan reads its amount from the value', async () => {
  const t = await start();
  try {
    const { pid } = await draft(t);
    assert.equal((await t.admin.put(`/api/projects/${pid}/contract/payments`, { kind: 'advance', pct: 50, amount: 1000 })).status, 400, 'no typed amount beside the %');
    assert.equal((await t.admin.put(`/api/projects/${pid}/contract/payments`, { kind: 'advance', pct: 50 })).status, 200);
    assert.equal((await t.admin.post(`/api/projects/${pid}/contract/submit`, {})).status, 200);
    const adv = (await t.admin.get(`/api/projects/${pid}/contract`)).data.payments.find(m => m.kind === 'advance');
    assert.deepEqual([adv.pct, adv.net], [50, 3100]);
    assert.equal((await t.admin.post(`/api/projects/${pid}/contract/approve`, {})).status, 200);
    assert.equal((await t.admin.post(`/api/projects/${pid}/contract/sign`, { signed_on: '2026-11-20' })).status, 200, 'nothing left to refuse at signing');
  } finally { await t.stop(); }
});

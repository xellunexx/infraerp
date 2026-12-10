// Second review 10.12.2026 (C1, C2, C4, C17): before signing the payment plan follows the contract's value by the rule
// signing applies — the advance is its % of the plan value, the interims keep their amounts, the final is the rest — and
// the plan value is the value of the active version without the work billed on its own proforma that this version holds.
// Extra work approved before signing (no version is written for it) came off a version that never held it; the advance was
// realigned only at sending, alone, without a word, so a value moved after sending left an advance no route could correct
// and a final settled against the old advance.
import test from 'node:test';
import assert from 'node:assert/strict';
import { start, seedOffer } from './helpers.mjs';
import { stageNet } from '../server/payments.js';

const r2 = x => Math.round(x * 100) / 100;
async function draft(t) {
  const a = t.admin, s = await seedOffer(t); await a.post(`/api/offers/${s.offer.id}/confirm`); t.sync();
  const pid = t.db.prepare('SELECT MAX(id) i FROM projects').get().i, cid = t.db.prepare('SELECT id FROM contracts WHERE project_id = ?').get(pid).id;
  const c0 = (await a.get(`/api/projects/${pid}/contract`)).data;
  assert.equal((await a.patch(`/api/projects/${pid}/contract`, { prod_delivery_days: 20, internal_prod_days: 17, install_days: 19, final_payment_days: 14, row_version: c0.row_version })).status, 200);
  const lines = () => r2(t.db.prepare('SELECT COALESCE(SUM(qty * unit_price), 0) v FROM project_lines WHERE project_id = ? AND removed = 0').get(pid).v);
  return { a, pid, cid, lines };
}
const stage = (t, cid, kind) => t.db.prepare('SELECT * FROM contract_payments WHERE contract_id = ? AND kind = ? ORDER BY seq LIMIT 1').get(cid, kind);
const plan = (t, cid) => t.db.prepare('SELECT kind, amount FROM contract_payments WHERE contract_id = ? ORDER BY kind, seq').all(cid);
const sum = rows => r2(rows.reduce((s, m) => s + (m.amount || 0), 0));
async function extraWork(t, pid) {   // 40 м × 10 = 400, two people from Contracts
  const tech = await t.mkUser('tech', 'technical'), c1 = await t.mkUser('dog1', 'contracts'), c2 = await t.mkUser('dog2', 'contracts');
  const r = await tech.post(`/api/projects/${pid}/schedule`, { name: 'Демонтаж на стара ограда', start_date: '2026-12-02', end_date: '2026-12-03', outside_contract: true, unit: 'м', qty: 40, unit_price: 10 });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const am = t.db.prepare("SELECT id FROM amendments WHERE project_id = ? AND kind = 'extra_work'").get(pid).id;
  for (const c of [c1, c2]) assert.equal((await c.post(`/api/amendments/${am}/approve`)).status, 200);
  t.sync();
}

test('extra work approved after the approval and before signing is billed on its own and leaves the plan at the agreed value', async () => {
  const t = await start();
  try {
    const x = await draft(t);
    assert.equal((await x.a.put(`/api/projects/${x.pid}/contract/payments/plan`, { stages: [{ kind: 'advance', pct: 50 }] })).status, 200);
    for (const s of ['submit', 'approve']) assert.equal((await x.a.post(`/api/projects/${x.pid}/contract/${s}`, {})).status, 200, s);
    const agreed = t.db.prepare('SELECT total_value FROM contract_versions WHERE contract_id = ?').get(x.cid).total_value;
    await extraWork(t, x.pid);
    assert.equal(t.db.prepare("SELECT COUNT(*) n FROM proformas WHERE project_id = ? AND amendment_id IS NOT NULL AND status != 'cancelled'").get(x.pid).n, 1, 'the extra work has its own proforma');
    assert.equal((await x.a.get(`/api/projects/${x.pid}/contract`)).data.plan_total, agreed, 'the version never held the extra work');
    const r = await x.a.post(`/api/projects/${x.pid}/contract/sign`, { signed_on: '2026-12-01' });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(sum(plan(t, x.cid)), agreed, 'the plan adds up to the agreed value; the extra work is billed apart');
    assert.equal(stage(t, x.cid, 'advance').amount, stageNet(agreed, 50));
  } finally { await t.stop(); }
});

test('a value moved while the contract waits for approval: the plan follows it — the advance by its %, the final takes the move — and says so', async () => {
  const t = await start();
  try {
    const x = await draft(t);
    const L = x.lines();
    assert.equal((await x.a.put(`/api/projects/${x.pid}/contract/payments/plan`, { stages: [{ kind: 'advance', pct: 30 }, { kind: 'interim', pct: 30 }, { kind: 'final', pct: 40 }] })).status, 200);
    assert.equal((await x.a.post(`/api/projects/${x.pid}/contract/submit`, {})).status, 200);
    const interim = stage(t, x.cid, 'interim').amount;
    assert.equal(interim, stageNet(L, 30));
    // a КС line changes in review (an approved change request; only a signed contract freezes the lines)
    const line = t.db.prepare('SELECT * FROM project_lines WHERE project_id = ? ORDER BY sort, id LIMIT 1').get(x.pid);
    const cr = (await x.a.post('/api/change-requests', { entity_type: 'project_line', entity_id: line.id, kind: 'edit', payload: { qty: line.qty + 10 }, reason: 'Замерване на място' })).data;
    const before = t.db.prepare("SELECT COALESCE(MAX(id), 0) i FROM events").get().i;
    assert.equal((await x.a.post(`/api/change-requests/${cr.id}/decide`, { decision: 'approve' })).status, 200);
    const L2 = x.lines();
    assert.ok(L2 > L);
    assert.equal((await x.a.post(`/api/projects/${x.pid}/contract/approve`, {})).status, 200);
    assert.equal(stage(t, x.cid, 'advance').amount, stageNet(L2, 30), 'the advance is its % of the approved value');
    assert.equal(stage(t, x.cid, 'interim').amount, interim, 'an interim keeps its amount, as at signing');
    assert.equal(stage(t, x.cid, 'final').amount, r2(L2 - stageNet(L2, 30) - interim), 'the final is the rest');
    const moved = t.db.prepare("SELECT new_value FROM events WHERE id > ? AND type = 'contract_payment.changed'").all(before).map(e => JSON.parse(e.new_value));
    assert.deepEqual(moved.map(e => e.amount).sort((p, q) => p - q), [stageNet(L2, 30), r2(L2 - stageNet(L2, 30) - interim)].sort((p, q) => p - q), 'each moved stage is announced');
    const r = await x.a.post(`/api/projects/${x.pid}/contract/sign`, { signed_on: '2026-12-01' });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(sum(plan(t, x.cid)), L2);
  } finally { await t.stop(); }
});

test('sending sets the advance to its % and the final to the rest, and records both moves', async () => {
  const t = await start();
  try {
    const x = await draft(t);
    const L = x.lines(), interim = stageNet(L, 30);
    // the table in draft: the advance amount typed apart from its %, the final settled against that amount
    const stages = [{ kind: 'advance', pct: 50, amount: 1000 }, { kind: 'interim', pct: 30 }, { kind: 'final', pct: 20, amount: r2(L - 1000 - interim) }];
    assert.equal((await x.a.put(`/api/projects/${x.pid}/contract/payments/plan`, { stages })).status, 200);
    const before = t.db.prepare("SELECT COALESCE(MAX(id), 0) i FROM events").get().i;
    assert.equal((await x.a.post(`/api/projects/${x.pid}/contract/submit`, {})).status, 200);
    assert.equal(stage(t, x.cid, 'advance').amount, stageNet(L, 50));
    assert.equal(stage(t, x.cid, 'final').amount, r2(L - stageNet(L, 50) - interim), 'the final moves with the advance');
    assert.equal(sum(plan(t, x.cid)), L, 'the plan adds up');
    const moved = t.db.prepare("SELECT prev_value, new_value FROM events WHERE id > ? AND type = 'contract_payment.changed'").all(before)
      .map(e => [JSON.parse(e.prev_value).amount, JSON.parse(e.new_value).amount]);
    assert.deepEqual(moved.sort((p, q) => p[0] - q[0]), [[1000, stageNet(L, 50)], [r2(L - 1000 - interim), r2(L - stageNet(L, 50) - interim)]].sort((p, q) => p[0] - q[0]));
    assert.equal((await x.a.post(`/api/projects/${x.pid}/contract/approve`, {})).status, 200);
    const r = await x.a.post(`/api/projects/${x.pid}/contract/sign`, { signed_on: '2026-12-01' });
    assert.equal(r.status, 200, JSON.stringify(r.data));
  } finally { await t.stop(); }
});

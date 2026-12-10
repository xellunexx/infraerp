// 1.3 / 1.4 (дизайн „Договорът в екрана“, 10.12.2026): графикът на плащанията се планира преди подписа, а „Аванс %“ се
// въвежда само в таблицата — редът „Аванс“ и договорът носят едно и също число, без второ скрито поле.
import test from 'node:test';
import assert from 'node:assert/strict';
import { start, seedOffer } from './helpers.mjs';
import { stageRows, withPct, withAmount, planError, settleFinal } from '../web/src/pages/contract/schedulePlan.ts';

async function draft(t) {
  const a = t.admin, s = await seedOffer(t); await a.post(`/api/offers/${s.offer.id}/confirm`); t.sync();
  const pid = t.db.prepare('SELECT MAX(id) i FROM projects').get().i;
  return { a, pid, c: (await a.get(`/api/projects/${pid}/contract`)).data };
}
const contractRow = (t, pid) => t.db.prepare('SELECT id, status, advance_pct, advance_set FROM contracts WHERE project_id = ?').get(pid);
const stage = (t, cid, kind) => t.db.prepare('SELECT pct, amount, gross FROM contract_payments WHERE contract_id = ? AND kind = ? ORDER BY seq').all(cid, kind);

test('the advance typed in the schedule is the contract advance; the contract field keeps the row in step', async () => {
  const t = await start();
  try {
    const { a, pid, c } = await draft(t);
    assert.equal(c.total, 6200);
    assert.equal((await a.post(`/api/projects/${pid}/contract/submit`, {})).status, 400, 'no advance yet: nothing to send');
    let r = await a.put(`/api/projects/${pid}/contract/payments`, { kind: 'advance', pct: 40, amount: 2480 });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.deepEqual({ ...contractRow(t, pid) }, { id: c.id, status: 'draft', advance_pct: 40, advance_set: 1 });
    // the other writer (contract field, API) moves the row with it — one number in two places is never two numbers
    r = await a.patch(`/api/projects/${pid}/contract`, { advance_pct: 25, row_version: r.data.row_version });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.deepEqual(stage(t, c.id, 'advance').map(x => [x.pct, x.amount]), [[25, 1550]]);
    // a typed plan before signing: interim 35%, final = the rest
    assert.equal((await a.put(`/api/projects/${pid}/contract/payments`, { kind: 'interim', pct: 35, amount: 2170 })).status, 200);
    assert.equal((await a.post(`/api/projects/${pid}/contract/submit`, {})).status, 200);
    // after sending, the advance is part of the sent contract; a note on another stage is still fine
    const adv = t.db.prepare("SELECT id FROM contract_payments WHERE contract_id = ? AND kind = 'advance'").get(c.id).id;
    const refused = await a.put(`/api/projects/${pid}/contract/payments`, { id: adv, pct: 30, amount: 1860 });
    assert.equal(refused.status, 400);
    assert.match(refused.data.error, /изпратен/);
    assert.equal(contractRow(t, pid).advance_pct, 25);
    assert.equal((await a.put(`/api/projects/${pid}/contract/payments`, { id: adv, note: 'по фактура' })).status, 200);
    assert.equal((await a.post(`/api/projects/${pid}/contract/approve`, {})).status, 200);
    assert.equal((await a.post(`/api/projects/${pid}/contract/sign`, { signed_on: '2026-11-20', install_start: '2026-12-01', install_deadline: '2026-12-20' })).status, 200);
    assert.deepEqual(['advance', 'interim', 'final'].map(k => stage(t, c.id, k).map(x => [x.pct, x.amount])), [[[25, 1550]], [[35, 2170]], [[40, 2480]]]);
  } finally { await t.stop(); }
});

test('clearing the advance in the table clears the decision on the contract', async () => {
  const t = await start();
  try {
    const { a, pid } = await draft(t);
    await a.put(`/api/projects/${pid}/contract/payments`, { kind: 'advance', pct: 0, amount: 0 });
    assert.deepEqual([contractRow(t, pid).advance_pct, contractRow(t, pid).advance_set], [0, 1], '0% is a decision');
    await a.put(`/api/projects/${pid}/contract/payments`, { kind: 'advance', pct: null, amount: null });
    assert.equal(contractRow(t, pid).advance_set, 0, 'empty is not');
  } finally { await t.stop(); }
});

test('1.4: the amount follows the percent until the amount is typed in the same row', () => {
  let e = { pct: '', amount: '', touched: false };
  for (const pct of ['3', '30']) e = withPct(e, pct, 6200);
  assert.deepEqual([e.pct, e.amount], ['30', '1860'], 'typing „30“ gives 30%, not 3%');
  e = withAmount(e, '1900');
  e = withPct(e, '31', 6200);
  assert.deepEqual([e.pct, e.amount, e.touched], ['31', '1900', true], 'a typed amount is not overwritten');
  assert.equal(withPct({ pct: '', amount: '', touched: false }, '', 6200).amount, '', 'no percent, no amount');
});

test('1.3: the three stages show before signing; the plan rules', () => {
  const rows = stageRows([], { advance_set: 1, advance_pct: 40, total: 6200 });
  assert.deepEqual(rows.map(r => [r.kind, r.id ?? null, r.pct, r.net]), [['advance', null, 40, 2480], ['interim', null, null, null], ['final', null, null, null]]);
  assert.deepEqual(stageRows([{ id: 7, kind: 'interim', seq: 2, pct: 10 }, { id: 9, kind: 'final', seq: 1 }, { id: 6, kind: 'interim', seq: 1 }], { advance_set: 0 }).map(r => [r.kind, r.id ?? null]),
    [['advance', null], ['interim', 6], ['interim', 7], ['final', 9]]);
  assert.equal(planError([{ pct: '50' }, { pct: '30' }, { pct: '' }], false), null, 'before signing the final may stay empty: it is the rest');
  assert.match(planError([{ pct: '50' }, { pct: '30' }, { pct: '10' }], false), /100/);
  assert.match(planError([{ pct: '80' }, { pct: '30' }, { pct: '' }], false), /над 100/);
  assert.match(planError([{ pct: '50' }, { pct: '30' }, { pct: '' }], true), /100/, 'a signed plan is complete');
  // the final takes the cents the rounding of the others left over
  const plan = [{ kind: 'advance', pct: '33.33', amount: '333.34', touched: false }, { kind: 'interim', pct: '33.33', amount: '333.34', touched: false }, { kind: 'final', pct: '33.34', amount: '333.41', touched: false }];
  assert.equal(settleFinal(plan, 1000.07)[2].amount, '333.39');
});

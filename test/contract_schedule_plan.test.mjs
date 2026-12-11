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
    let r = await a.put(`/api/projects/${pid}/contract/payments`, { kind: 'advance', pct: 40 });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.deepEqual({ ...contractRow(t, pid) }, { id: c.id, status: 'draft', advance_pct: 40, advance_set: 1 });
    // the other writer (contract field, API) is the same number: the row reads it — one number in two places is never two numbers
    r = await a.patch(`/api/projects/${pid}/contract`, { advance_pct: 25, row_version: r.data.row_version });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.deepEqual(r.data.payments.filter(x => x.kind === 'advance').map(x => [x.pct, x.net]), [[25, 1550]]);
    // a typed plan before signing: interim 35%, final = the rest
    assert.equal((await a.put(`/api/projects/${pid}/contract/payments`, { kind: 'interim', pct: 35 })).status, 200);
    assert.equal((await a.post(`/api/projects/${pid}/contract/submit`, {})).status, 200);
    // after sending, the advance is part of the sent contract; a note on another stage is still fine
    const adv = t.db.prepare("SELECT id FROM contract_payments WHERE contract_id = ? AND kind = 'advance'").get(c.id).id;
    const refused = await a.put(`/api/projects/${pid}/contract/payments`, { id: adv, pct: 30 });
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
    await a.put(`/api/projects/${pid}/contract/payments`, { kind: 'advance', pct: 0 });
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
  const rows = stageRows([], { advance_set: 1, advance_pct: 40, plan_total: 6200 });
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

// Found in the browser check (10.12.2026): signing took a stage as „typed“ only by its amount, so a stage given by its
// percent alone (a row saved while the contract value was not known yet, or an older row) was replaced by the default
// 30% interim and the final silently took the difference. 1.4 makes the percent the input; signing must keep it.
test('signing keeps the stages typed by percent only; the final stays the rest', async () => {
  const t = await start();
  try {
    const { a, pid } = await draft(t);
    for (const body of [{ kind: 'advance', pct: 30 }, { kind: 'interim', pct: 40, label: 'След доставка' }]) {
      const r = await a.put(`/api/projects/${pid}/contract/payments`, body);
      assert.equal(r.status, 200, JSON.stringify(r.data));
    }
    for (const x of ['submit', 'approve']) assert.equal((await a.post(`/api/projects/${pid}/contract/${x}`, {})).status, 200);
    const s = await a.post(`/api/projects/${pid}/contract/sign`, { signed_on: '2026-12-10' });
    assert.equal(s.status, 200, JSON.stringify(s.data)); t.sync();
    const total = (await a.get(`/api/projects/${pid}/contract`)).data.total;
    const rows = t.db.prepare('SELECT kind, seq, label, pct, amount FROM contract_payments WHERE contract_id = (SELECT id FROM contracts WHERE project_id = ?) ORDER BY id').all(pid)
      .map(r => ({ ...r }));
    assert.deepEqual(rows.map(r => [r.kind, r.pct]), [['advance', 30], ['interim', 40], ['final', 30]], 'the typed 40% stays');
    const r2 = n => Math.round(n * 100) / 100;
    assert.deepEqual(rows.map(r => r.amount), [r2(total * 0.3), r2(total * 0.4), r2(total - r2(total * 0.3) - r2(total * 0.4))]);
    assert.equal(rows[1].label, 'След доставка');
  } finally { await t.stop(); }
});

// дизайн „График до подписа“ (10.12.2026): the final is the rest of the plan — a percent typed for it is refused when it is
// saved (it used to be kept and refused only at signing), and signing writes the rest
test('a final is the rest: a percent typed for it is refused at saving, and signing writes the rest', async () => {
  const t = await start();
  try {
    const { a, pid } = await draft(t);
    for (const body of [{ kind: 'advance', pct: 30 }, { kind: 'interim', pct: 40 }])
      assert.equal((await a.put(`/api/projects/${pid}/contract/payments`, body)).status, 200);
    const f = await a.put(`/api/projects/${pid}/contract/payments`, { kind: 'final', pct: 20 });
    assert.equal(f.status, 400, JSON.stringify(f.data));
    assert.match(f.data.error, /остатъкът до договорната стойност/);
    for (const x of ['submit', 'approve']) await a.post(`/api/projects/${pid}/contract/${x}`, {});
    const s = await a.post(`/api/projects/${pid}/contract/sign`, { signed_on: '2026-12-10' });
    assert.equal(s.status, 200, JSON.stringify(s.data));
    const cid = t.db.prepare('SELECT id FROM contracts WHERE project_id = ?').get(pid).id;
    assert.deepEqual(stage(t, cid, 'final').map(x => [x.pct, x.amount]), [[30, 1860]]);
  } finally { await t.stop(); }
});

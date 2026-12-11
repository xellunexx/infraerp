// Добавка към „Договорът в екрана“ (10.12.2026), част 1 т.4: one rule for a stage's amount. The contract form moved the
// advance stage with Math.round(total * pct) / 100, signing computed round2(total * pct / 100), and compared the two with a
// float tolerance: value 1000.70 at 15% gave 150.11 against 150.10 and the signature was refused over one cent.
import test from 'node:test';
import assert from 'node:assert/strict';
import { start } from './helpers.mjs';
import { stageNet } from '../server/payments.js';

async function seed(t, price) {
  const a = t.admin;
  const cust = (await a.post('/api/customers', { name: 'Клиент', contact_person: 'И', phone: '0888', email: 'i@x.bg', address: 'София' })).data;
  const smr = (await a.post('/api/smr-types', { code: 'S-008', name: 'Работа', unit: 'бр' })).data;
  const offer = (await a.post('/api/offers', { customer_id: cust.id, title: 'Закръгляне', site_address: 'Пловдив' })).data;
  assert.equal((await a.put(`/api/offers/${offer.id}`, { discount_pct: 0, lines: [{ smr_type_id: smr.id, code: 'S-008', description: 'Работа', unit: 'бр', qty: 1, unit_price: price, unit_cost: 1, planned_days: 3 }] })).status, 200);
  assert.equal((await a.post(`/api/offers/${offer.id}/confirm`)).status, 200); t.sync();
  t.db.exec("UPDATE contracts SET days_unit = 'calendar' WHERE status = 'draft'");
  return t.db.prepare('SELECT MAX(id) i FROM projects').get().i;
}

for (const [price, pct] of [[1000.70, 15], [999.99, 7.5], [1234.57, 33.33]]) test(`value ${price}, advance ${pct}% set on the contract form: the stage amount is the one signing expects`, async () => {
  const t = await start();
  try {
    const a = t.admin, pid = await seed(t, price);
    assert.equal((await a.put(`/api/projects/${pid}/contract/payments`, { kind: 'advance', pct: 30 })).status, 200);   // the stage exists
    const c0 = (await a.get(`/api/projects/${pid}/contract`)).data;
    assert.equal((await a.patch(`/api/projects/${pid}/contract`, { advance_pct: pct, row_version: c0.row_version })).status, 200);
    // the advance as the plan reads it: worked out from the value before signing, written by signing
    const stage = async () => (await a.get(`/api/projects/${pid}/contract`)).data.payments.find(m => m.kind === 'advance').net;
    assert.equal(await stage(), stageNet(price, pct), 'the form moves the stage by the one rule');
    for (const x of ['submit', 'approve']) assert.equal((await a.post(`/api/projects/${pid}/contract/${x}`, {})).status, 200, x);
    const s = await a.post(`/api/projects/${pid}/contract/sign`, { signed_on: '2026-12-01', install_start: '2026-12-15', install_deadline: '2026-12-30' });
    assert.equal(s.status, 200, JSON.stringify(s.data));
    assert.equal(await stage(), stageNet(price, pct));
  } finally { await t.stop(); }
});

test('stageNet is the split every writer uses', async () => {
  const { splitSchedule } = await import('../server/payments.js');
  for (const total of [1000.70, 999.99, 1234.57, 6200, 0.03]) for (const pct of [5, 7.5, 15, 33.33, 50]) {
    assert.equal(splitSchedule(total, 20, pct)[0].net, stageNet(total, pct), `${total} × ${pct}%`);
  }
});

// част 1 т.6: a stage that is not written yet is what the screen shows. The advance row shows the contract's advance
// before its stage exists; saving only a note on it wrote a stage with no percent and no amount while the contract said 40%.
for (const field of [{ note: 'по фактура' }, { due_on: '2027-01-15' }]) test(`saving only ${Object.keys(field)[0]} on the unwritten advance row keeps the contract's advance`, async () => {
  const t = await start();
  try {
    const a = t.admin, pid = await seed(t, 6200);
    const c0 = (await a.get(`/api/projects/${pid}/contract`)).data;
    assert.equal((await a.patch(`/api/projects/${pid}/contract`, { advance_pct: 40, row_version: c0.row_version })).status, 200);
    assert.equal(t.db.prepare("SELECT COUNT(*) n FROM contract_payments m JOIN contracts c ON c.id = m.contract_id WHERE c.project_id = ? AND m.kind = 'advance'").get(pid).n, 0, 'no stage yet');
    assert.equal((await a.put(`/api/projects/${pid}/contract/payments`, { kind: 'advance', ...field })).status, 200);
    const m = t.db.prepare("SELECT m.* FROM contract_payments m JOIN contracts c ON c.id = m.contract_id WHERE c.project_id = ? AND m.kind = 'advance'").get(pid);
    const v = (await a.get(`/api/projects/${pid}/contract`)).data.payments.find(x => x.kind === 'advance');
    assert.deepEqual([v.pct, v.net], [40, stageNet(6200, 40)], 'the row reads the contract advance');
    assert.equal(m[Object.keys(field)[0]], Object.values(field)[0]);
  } finally { await t.stop(); }
});

// 1.4 on the server: a percent sent without an amount carries its amount by the one rule (the stale old amount stayed).
test('a percent sent without an amount gets its amount from the contract value; the contract signs', async () => {
  const t = await start();
  try {
    const a = t.admin, pid = await seed(t, 1000.70);
    assert.equal((await a.put(`/api/projects/${pid}/contract/payments`, { kind: 'advance', pct: 30 })).status, 200);
    assert.equal((await a.put(`/api/projects/${pid}/contract/payments`, { kind: 'advance', pct: 15 })).status, 200);
    const m = (await a.get(`/api/projects/${pid}/contract`)).data.payments.find(x => x.kind === 'advance');
    assert.deepEqual([m.pct, m.net], [15, stageNet(1000.70, 15)]);
    for (const x of ['submit', 'approve']) assert.equal((await a.post(`/api/projects/${pid}/contract/${x}`, {})).status, 200, x);
    const s = await a.post(`/api/projects/${pid}/contract/sign`, { signed_on: '2026-12-01', install_start: '2026-12-15', install_deadline: '2026-12-30' });
    assert.equal(s.status, 200, JSON.stringify(s.data));
  } finally { await t.stop(); }
});

// the screen computes the amount as the person types the percent (withPct); it must be the server's rule to the cent, or the
// typed stage and the signed plan differ (8.15 × 30%: the screen gave 2.44, the server 2.45)
test('the screen and the server split a percent to the same cent', async () => {
  const { withPct } = await import('../web/src/pages/contract/schedulePlan.ts');
  const off = [];
  for (let t = 0.01; t < 3000; t = Math.round((t + 0.37) * 100) / 100) for (const p of [5, 7.5, 10, 15, 20, 25, 30, 33.33, 40, 50, 60, 70]) {
    const shown = Number(withPct({ pct: '', amount: '', touched: false }, String(p), t).amount);
    if (shown !== stageNet(t, p)) off.push([t, p, shown, stageNet(t, p)]);
  }
  assert.deepEqual(off, []);
});

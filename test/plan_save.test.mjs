// Добавка към „Договорът в екрана“ (10.12.2026), част 1 т.5: the payment plan is saved whole or not at all. The screen sent one
// request per row: a row the server refused left the rows before it written, and the retry wrote the unwritten interim again
// as a second interim stage.
import test from 'node:test';
import assert from 'node:assert/strict';
import { start, seedOffer } from './helpers.mjs';

async function draft(t) {
  const a = t.admin, s = await seedOffer(t); await a.post(`/api/offers/${s.offer.id}/confirm`); t.sync();
  const pid = t.db.prepare('SELECT MAX(id) i FROM projects').get().i;
  return { a, pid, c: (await a.get(`/api/projects/${pid}/contract`)).data };
}
const stages = (t, cid) => t.db.prepare('SELECT kind, seq, pct, amount, note FROM contract_payments WHERE contract_id = ? ORDER BY kind, seq').all(cid).map(r => ({ ...r }));

test('a plan with one refused row writes nothing; the retry writes one interim', async () => {
  const t = await start();
  try {
    const { a, pid, c } = await draft(t);
    const plan = due => ({ stages: [{ kind: 'advance', pct: 50 }, { kind: 'interim', pct: 30 }, { kind: 'final', due_on: due }] });
    const bad = await a.put(`/api/projects/${pid}/contract/payments/plan`, plan('2027-13-45'));
    assert.equal(bad.status, 400, JSON.stringify(bad.data));
    assert.deepEqual(stages(t, c.id), [], 'nothing written');
    assert.equal(t.db.prepare('SELECT advance_set FROM contracts WHERE id = ?').get(c.id).advance_set, 0, 'the contract advance did not move either');
    const ok = await a.put(`/api/projects/${pid}/contract/payments/plan`, plan('2027-01-15'));
    assert.equal(ok.status, 200, JSON.stringify(ok.data));
    // the decisions are written (the advance is the contract's %, the final the rest); the plan reads the money from the value
    assert.deepEqual(stages(t, c.id).map(s => [s.kind, s.seq, s.pct, s.amount]), [['advance', 1, null, null], ['final', 1, null, null], ['interim', 1, 30, null]]);
    assert.deepEqual(ok.data.payments.map(p => [p.kind, p.pct, p.net]), [['advance', 50, 3100], ['interim', 30, 1860], ['final', 20, 1240]]);
    assert.equal(ok.data.payments.filter(p => p.kind === 'interim').length, 1);
  } finally { await t.stop(); }
});

test('the plan route keeps the per-field rights of the stage route', async () => {
  const t = await start();
  try {
    const { a, pid, c } = await draft(t);
    assert.equal((await a.put(`/api/projects/${pid}/contract/payments/plan`, { stages: [{ kind: 'advance', pct: 50 }, { kind: 'interim', pct: 30 }] })).status, 200);
    assert.equal((await a.post(`/api/projects/${pid}/contract/submit`, {})).status, 200);
    const adv = t.db.prepare("SELECT id FROM contract_payments WHERE contract_id = ? AND kind = 'advance'").get(c.id).id;
    const int = t.db.prepare("SELECT id FROM contract_payments WHERE contract_id = ? AND kind = 'interim'").get(c.id).id;
    // after sending the advance is a clause: the whole plan is refused, the note beside it is not written either
    const r = await a.put(`/api/projects/${pid}/contract/payments/plan`, { stages: [{ id: int, note: 'след доставка' }, { id: adv, pct: 40 }] });
    assert.equal(r.status, 400);
    assert.match(r.data.error, /изпратен/);
    assert.equal(stages(t, c.id).find(s => s.kind === 'interim').note, null);
    assert.equal((await a.put(`/api/projects/${pid}/contract/payments/plan`, { stages: [] })).status, 400, 'an empty plan is not a save');
    assert.equal((await a.put(`/api/projects/${pid}/contract/payments/plan`, { stages: [{ id: int, note: 'x' }, { id: int, note: 'y' }] })).status, 400, 'a stage once per save');
  } finally { await t.stop(); }
});

// Client decision 2026-12-09: the supplier sub-rows of the contract calendar speak the one Logistics
// status machine (the unified 7 statuses plus „Готово — чака плащане“), never a label set of their own.
import test from 'node:test';
import assert from 'node:assert/strict';
import { start, seedOffer } from './helpers.mjs';
import { ORDER_PHASE_LABELS } from '../server/calc.js';

test('contract calendar supplier sub-rows carry the unified Logistics statuses', async () => {
  const t = await start();
  try {
    const a = t.admin, s = await seedOffer(t);
    await a.post(`/api/offers/${s.offer.id}/confirm`); t.sync();
    const pid = t.db.prepare('SELECT MAX(id) i FROM projects').get().i;
    assert.equal((await a.patch(`/api/projects/${pid}/contract`, { days_unit: 'working', subject_kind: 'supply_install', prod_delivery_days: 20, internal_prod_days: 17,
      install_days: 19, final_payment_days: 14, readiness_letter_required: 1 })).status, 200);
    for (const x of ['submit', 'approve']) assert.equal((await a.post(`/api/projects/${pid}/contract/${x}`, { advance_pct: 50 })).status, 200);
    assert.equal((await a.post(`/api/projects/${pid}/contract/sign`, { signed_on: '2026-11-28', install_start: '2027-01-06', install_deadline: '2027-02-01' })).status, 200);
    t.sync();
    const c = (await a.get(`/api/projects/${pid}/contract`)).data;
    const adv = c.payments.find(m => m.kind === 'advance');
    assert.equal((await a.post(`/api/projects/${pid}/payments`, { contract_payment_id: adv.id, amount: adv.gross, tx_date: '2026-12-01' })).status, 200);
    t.sync();

    const so = t.db.prepare(`INSERT INTO supplier_orders(code, project_id, supplier, total_eur, advance_eur, status, ready_confirmed_at) VALUES (?,?,?,?,?,?,?)`);
    so.run('SO-1', pid, 'Метал Комерс', 1000, 0, 'delivered', null);      // delivered
    so.run('SO-2', pid, 'Дърво Строй', 800, 300, 'ordered', null);        // an advance is agreed, none is booked
    so.run('SO-3', pid, 'Пласт ЕООД', 500, 0, 'ordered', null);           // no advance agreed: straight into production
    so.run('SO-4', pid, 'Стъкло АД', 600, 0, 'ordered', '2026-12-05');    // goods ready, the final payment is not made

    const cal = (await a.get(`/api/projects/${pid}/calendar`)).data;
    const rows = Object.fromEntries(cal.lanes.find(l => l.key === 'deliveries').items.filter(i => String(i.id).startsWith('so-')).map(i => [i.label, i]));
    const got = name => [rows[name].sub, rows[name].state];
    assert.deepEqual(got('Метал Комерс'), [ORDER_PHASE_LABELS.delivered, 'done']);
    assert.deepEqual(got('Дърво Строй'), [ORDER_PHASE_LABELS.awaiting_advance, 'pending']);
    assert.deepEqual(got('Пласт ЕООД'), [ORDER_PHASE_LABELS.in_production, 'active']);
    assert.deepEqual(got('Стъкло АД'), [ORDER_PHASE_LABELS.ready_hold, 'ready'], 'ready: yellow (spec ч.5 т.1, state 3)');
    // decision 12 (11.12.2026): the text reads as production with the note; the calendar keeps the yellow of ч.5 т.1
    assert.equal(ORDER_PHASE_LABELS.ready_hold, 'В производство (готово — чака плащане)', 'ready and waiting for the payment stays „В производство“');
    const allowed = new Set(Object.values(ORDER_PHASE_LABELS));
    for (const r of Object.values(rows)) assert.ok(allowed.has(r.sub), `„${r.sub}“ is one of the unified statuses`);
  } finally { await t.stop(); }
});

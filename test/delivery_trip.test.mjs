// DESIGN §9 T13: the trip starts only with carrier, freight and a real departure; partial trips obey the remainder.
import test from 'node:test';
import assert from 'node:assert/strict';
import { start, seedOffer } from './helpers.mjs';

test('delivery trip gates and partial quantities', async () => {
  const t = await start();
  try {
    const s = await seedOffer(t);
    assert.equal((await t.admin.post(`/api/offers/${s.offer.id}/confirm`)).status, 200); t.sync();
    const project = (await t.admin.get('/api/projects')).data[0];
    const lg = await t.mkUser('logi1', 'logistics');
    const sup = (await lg.post('/api/suppliers', { name: 'Fulco' })).data;
    const line = t.db.prepare('SELECT * FROM project_lines WHERE project_id = ? ORDER BY sort, id LIMIT 1').get(project.id);
    t.db.prepare('UPDATE project_lines SET product_id = ?, supplier_id = ? WHERE id = ?').run(s.tile.id, sup.id, line.id);
    const or = await lg.post('/api/supplier-orders', { project_id: project.id, supplier_id: sup.id, total_eur: 100, advance_eur: 0, prod_days: 1, days_unit: 'working', release_condition: 'deferred', items: [{ project_line_id: line.id, qty: 2 }] });
    const oid = or.data.id;
    assert.equal((await lg.post(`/api/supplier-orders/${oid}/ready`, {})).status, 200);
    const d = t.db.prepare('SELECT * FROM deliveries WHERE supplier_order_id = ?').get(oid);
    const soi = t.db.prepare('SELECT * FROM supplier_order_items WHERE order_id = ?').get(oid);

    const tomorrow = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
    const future = await lg.patch(`/api/deliveries/${d.id}`, { status: 'in_transit', carrier: 'Спедитор ООД', freight_eur: 450, departure_date: tomorrow, row_version: d.row_version });
    assert.equal(future.status, 400);
    assert.equal(t.db.prepare('SELECT status FROM deliveries WHERE id = ?').get(d.id).status, 'planned', 'future departure remains planned');

    const today = new Date().toISOString().slice(0, 10);
    const go = await lg.patch(`/api/deliveries/${d.id}`, { status: 'in_transit', carrier: 'Спедитор ООД', freight_eur: 450, freight_with_project: 1, departure_date: today, row_version: d.row_version });
    assert.equal(go.status, 200, JSON.stringify(go.data));
    assert.equal(go.data.status, 'in_transit');

    const cur = t.db.prepare('SELECT row_version FROM deliveries WHERE id = ?').get(d.id);
    const arrived = await lg.patch(`/api/deliveries/${d.id}`, { delivered_on: today, row_version: cur.row_version });
    assert.equal(arrived.status, 200, JSON.stringify(arrived.data));
    assert.equal(arrived.data.status, 'delivered');
    assert.equal(arrived.data.delivered_on, today);

    // partial accounting: the transformed first trip is edited to carry 1 of 2, a second trip may use only the remainder
    const p2line = t.db.prepare('SELECT * FROM project_lines WHERE project_id = ? AND id != ? ORDER BY sort, id LIMIT 1').get(project.id, line.id);
    t.db.prepare('UPDATE project_lines SET product_id = ?, supplier_id = ? WHERE id = ?').run(s.tile.id, sup.id, p2line.id);
    const o2r = await lg.post('/api/supplier-orders', { project_id: project.id, supplier_id: sup.id, total_eur: 100, advance_eur: 0, prod_days: 1, days_unit: 'working', release_condition: 'deferred', items: [{ project_line_id: p2line.id, qty: 2 }] });
    const o2 = o2r.data; await lg.post(`/api/supplier-orders/${o2.id}/ready`, {});
    const d2 = t.db.prepare('SELECT * FROM deliveries WHERE supplier_order_id = ?').get(o2.id);
    const soi2 = t.db.prepare('SELECT * FROM supplier_order_items WHERE order_id = ?').get(o2.id);
    assert.equal((await lg.patch(`/api/deliveries/${d2.id}`, { items: [{ supplier_order_item_id: soi2.id, qty: 1 }], row_version: d2.row_version })).status, 200);
    const too = await lg.post('/api/deliveries', { project_id: project.id, planned_date: today, items: [{ supplier_order_item_id: soi2.id, qty: 2 }] });
    assert.equal(too.status, 400);
    assert.match(too.data.error, /остава 1/);
    assert.equal((await lg.post('/api/deliveries', { project_id: project.id, planned_date: today, items: [{ supplier_order_item_id: soi2.id, qty: 1 }] })).status, 200);
  } finally { await t.stop(); }
});

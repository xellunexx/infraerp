// DESIGN §9 T12: confirmed readiness plus the finance condition transforms an order into exactly one delivery.
import test from 'node:test';
import assert from 'node:assert/strict';
import { start, seedOffer } from './helpers.mjs';

async function world(t) {
  const s = await seedOffer(t);
  assert.equal((await t.admin.post(`/api/offers/${s.offer.id}/confirm`)).status, 200);
  t.sync();
  const project = (await t.admin.get('/api/projects')).data[0];
  const lg = await t.mkUser('logi1', 'logistics');
  const sup = (await lg.post('/api/suppliers', { name: '3D Program' })).data;
  const line = t.db.prepare('SELECT * FROM project_lines WHERE project_id = ? ORDER BY sort, id LIMIT 1').get(project.id);
  t.db.prepare('UPDATE project_lines SET product_id = ? WHERE id = ?').run(s.tile.id, line.id);
  await lg.patch(`/api/project-lines/${line.id}`, { supplier_id: sup.id, row_version: line.row_version });
  return { project, lg, sup, line, tile: s.tile };
}
async function makeOrder(t, x, extra = {}) {
  const r = await x.lg.post('/api/supplier-orders', { project_id: x.project.id, supplier_id: x.sup.id, total_eur: 14200, advance_eur: 7100,
    prod_days: 15, transport_days: 4, days_unit: 'working', items: [{ project_line_id: x.line.id, qty: 1 }], ...extra });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  return r.data;
}

test('transformation waits for ready and finance, happens once, and deferred releases immediately', async () => {
  const t = await start();
  try {
    const x = await world(t);
    const o = await makeOrder(t, x);
    const orderDoc = Number(t.db.prepare("INSERT INTO documents(project_id, entity_type, entity_id, category, title) VALUES (?, 'supplier_order', ?, 'document', 'Потвърдена поръчка')").run(x.project.id, o.id).lastInsertRowid);
    t.db.prepare("INSERT INTO document_versions(document_id, version, filename, stored_name, mime, size, sha256) VALUES (?, 1, 'order.pdf', 'stored-order.pdf', 'application/pdf', 10, 'sha-order')").run(orderDoc);
    await t.admin.post(`/api/supplier-orders/${o.id}/payments`, { stage: 'advance', vat_pct: 0, amount: 7100, tx_date: '2026-12-02' });

    const beforeReady = await x.lg.post(`/api/supplier-orders/${o.id}/ready`, {});
    assert.equal(beforeReady.status, 200, JSON.stringify(beforeReady.data));
    assert.equal(t.db.prepare('SELECT COUNT(*) n FROM deliveries WHERE supplier_order_id = ?').get(o.id).n, 0, 'final unpaid: no delivery');

    const payFinal = await t.admin.post(`/api/supplier-orders/${o.id}/payments`, { stage: 'final', vat_pct: 0, amount: 7100, tx_date: '2026-12-03', separate: true });
    assert.equal(payFinal.status, 200, JSON.stringify(payFinal.data));
    t.sync(); t.sync();
    const ds = t.db.prepare('SELECT * FROM deliveries WHERE supplier_order_id = ?').all(o.id);
    assert.equal(ds.length, 1, 'exactly one delivery');
    assert.equal(ds[0].origin, 'transform');
    assert.equal(ds[0].status, 'planned');
    const items = t.db.prepare('SELECT * FROM delivery_items WHERE delivery_id = ?').all(ds[0].id);
    assert.equal(items.length, 1);
    assert.equal(items[0].qty, 1);
    assert.ok(items[0].supplier_order_item_id, 'item traces back to the supplier-order item');
    // L1-81 (Указания „Логистика“ 11.12.2026): the order folder is read by reference in block Д („От поръчката“), never copied
    assert.equal(t.db.prepare("SELECT COUNT(*) n FROM documents WHERE entity_type = 'delivery' AND entity_id = ?").get(ds[0].id).n, 0, 'no copy of the order documents');
    const card = (await t.admin.get(`/api/deliveries?project_id=${ds[0].project_id}`)).data.find(x => x.id === ds[0].id);
    assert.deepEqual(card.documents.map(d => [d.title, d.source, d.version_id != null]), [['Потвърдена поръчка', 'order', true]], 'the delivery card lists the order file once, with its current version');

    const again = await t.admin.post(`/api/supplier-orders/${o.id}/payments`, { stage: 'final', vat_pct: 0, amount: 7100, tx_date: '2026-12-03', uid: 'second-try' });
    assert.ok([200, 409].includes(again.status));
    t.sync();
    assert.equal(t.db.prepare('SELECT COUNT(*) n FROM deliveries WHERE supplier_order_id = ? AND status != ?').get(o.id, 'cancelled').n, 1, 'never twice');

    // paid but not ready: no transformation
    const l2 = t.db.prepare('SELECT * FROM project_lines WHERE project_id = ? AND id != ? ORDER BY sort, id LIMIT 1').get(x.project.id, x.line.id);
    t.db.prepare('UPDATE project_lines SET product_id = ?, supplier_id = ? WHERE id = ?').run(x.tile.id, x.sup.id, l2.id);
    const o2r = await x.lg.post('/api/supplier-orders', { project_id: x.project.id, supplier_id: x.sup.id, total_eur: 100, advance_eur: 0, prod_days: 2, days_unit: 'working', items: [{ project_line_id: l2.id, qty: 1 }] });
    const o2 = o2r.data;
    await t.admin.post(`/api/supplier-orders/${o2.id}/payments`, { stage: 'final', vat_pct: 0, amount: 100, tx_date: '2026-12-03' });
    t.sync();
    assert.equal(t.db.prepare('SELECT COUNT(*) n FROM deliveries WHERE supplier_order_id = ?').get(o2.id).n, 0, 'paid but not ready: zero');

    // deferred condition: readiness alone releases it
    const o3 = await makeOrder(t, x, { release_condition: 'deferred', release_note: 'разрешено от Управител', advance_eur: 0, total_eur: 100 });
    await x.lg.post(`/api/supplier-orders/${o3.id}/ready`, {});
    t.sync();
    assert.equal(t.db.prepare('SELECT COUNT(*) n FROM deliveries WHERE supplier_order_id = ?').get(o3.id).n, 1, 'deferred + ready transforms immediately');
  } finally { await t.stop(); }
});

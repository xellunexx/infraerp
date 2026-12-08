// DESIGN §9 T17b / R-L2: module values persist — every editable logistics field is written through the API and read back unchanged.
import test from 'node:test';
import assert from 'node:assert/strict';
import { start, seedOffer } from './helpers.mjs';

test('logistics module edits persist through the database-backed API', async () => {
  const t = await start();
  try {
    const s = await seedOffer(t);
    assert.equal((await t.admin.post(`/api/offers/${s.offer.id}/confirm`)).status, 200); t.sync();
    const project = (await t.admin.get('/api/projects')).data[0];
    const lg = await t.mkUser('logi1', 'logistics');
    const sup = (await lg.post('/api/suppliers', { name: 'Fulco', country: 'Италия', city: 'Бергамо', address: 'Виа Рома 1', contact: 'Марко', email: 'm@example.test', phone: '+39 1', lang: 'en' })).data;
    const line = t.db.prepare('SELECT * FROM project_lines WHERE project_id = ? ORDER BY sort, id LIMIT 1').get(project.id);
    const lp = await lg.patch(`/api/project-lines/${line.id}`, { supplier_id: sup.id, order_owner: 'logistics', transport_by_logistics: true, row_version: line.row_version });
    assert.equal(lp.status, 200, JSON.stringify(lp.data));
    assert.equal(lp.data.supplier_id, sup.id); assert.equal(lp.data.order_owner, 'logistics'); assert.equal(lp.data.transport_by_logistics, 1);

    const body = { project_id: project.id, supplier_id: sup.id, owner_dept: 'logistics', total_eur: 1200, advance_eur: 300, prod_days: 5, transport_days: 4, days_unit: 'working', release_condition: 'deferred', release_note: 'разрешено от управител', specifics: 'пале EUR, маркировка X', order_doc_no: 'PO-77', note: 'бележка', items: [{ project_line_id: line.id, qty: 1 }] };
    const or = await lg.post('/api/supplier-orders', body);
    assert.equal(or.status, 200, JSON.stringify(or.data));
    const oid = or.data.id;
    const back = (await lg.get(`/api/supplier-orders?project_id=${project.id}`)).data.find(o => o.id === oid);
    for (const k of ['owner_dept', 'days_unit', 'release_condition', 'release_note', 'specifics', 'order_doc_no', 'note']) assert.equal(back[k], body[k]);
    assert.equal(back.items[0].project_line_id, line.id); assert.equal(back.items[0].qty, 1);

    assert.equal((await lg.post(`/api/supplier-orders/${oid}/ready`, {})).status, 200);
    const d = t.db.prepare('SELECT * FROM deliveries WHERE supplier_order_id = ?').get(oid);
    const today = new Date().toISOString().slice(0, 10);
    const trip = { carrier: 'Дискордиа АД', freight_eur: 450, freight_with_project: true, departure_date: today, expected_arrival: today, unloading_contact: '0888 222 333', driver_name: 'Шофьор Тест', driver_contact: '0888 111 222', vehicle_plate_text: 'СВ 4582 КХ', packaging: '4 палета', delivery_note: 'CMR-91', pallets: 4, unloading: 'кран', access_notes: 'портал Б', courier_office: 'офис 1', note: 'внимателно' };
    const patch = await lg.patch(`/api/deliveries/${d.id}`, { ...trip, row_version: d.row_version });
    assert.equal(patch.status, 200, JSON.stringify(patch.data));
    for (const [k, v] of Object.entries(trip)) assert.equal(patch.data[k], k === 'freight_with_project' ? 1 : v);
    const reread = (await lg.get(`/api/deliveries?project_id=${project.id}`)).data.find(x => x.id === d.id);
    for (const [k, v] of Object.entries(trip)) assert.equal(reread[k], k === 'freight_with_project' ? 1 : v);
    assert.equal((await lg.get(`/api/deliveries/${d.id}/letters/1`)).status, 200);
  } finally { await t.stop(); }
});

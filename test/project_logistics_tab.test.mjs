// DESIGN §9 T15: the object logistics tab is a price-free progress view, project-scoped.
import test from 'node:test';
import assert from 'node:assert/strict';
import { start, seedOffer } from './helpers.mjs';

test('object logistics tab is price-free, record-derived and project-scoped', async () => {
  const t = await start();
  try {
    const s = await seedOffer(t);
    assert.equal((await t.admin.post(`/api/offers/${s.offer.id}/confirm`)).status, 200); t.sync();
    const project = (await t.admin.get('/api/projects')).data[0];
    const lg = await t.mkUser('logi1', 'logistics');
    const sup = (await lg.post('/api/suppliers', { name: '3D Program' })).data;
    const line = t.db.prepare('SELECT * FROM project_lines WHERE project_id = ? ORDER BY sort, id LIMIT 1').get(project.id);
    t.db.prepare('UPDATE project_lines SET product_id = ?, supplier_id = ?, order_owner = ? WHERE id = ?').run(s.tile.id, sup.id, 'technical', line.id);
    const or = await lg.post('/api/supplier-orders', { project_id: project.id, supplier_id: sup.id, total_eur: 100, advance_eur: 0, prod_days: 1, days_unit: 'working', release_condition: 'deferred', items: [{ project_line_id: line.id, qty: 1 }] });
    await lg.post(`/api/supplier-orders/${or.data.id}/ready`, {});

    const br = await t.mkUser('brig1', 'brigadier');
    const brId = t.db.prepare('SELECT id FROM users WHERE username = ?').get('brig1').id;
    t.db.prepare('UPDATE projects SET brigadier_id = ? WHERE id = ?').run(brId, project.id);
    const res = await br.get(`/api/projects/${project.id}/logistics-progress`);
    assert.equal(res.status, 200, JSON.stringify(res.data));
    const row = res.data.rows.find(r => r.project_line_id === line.id);
    assert.ok(row);
    assert.equal(row.supplier, '3D Program');
    assert.equal(row.owner, 'technical');
    assert.equal(row.status, 'Търси се превоз / Бланки');
    assert.ok(row.expected_date || row.real_date, 'a date is carried');
    for (const r of res.data.rows) for (const k of Object.keys(r)) assert.doesNotMatch(k, /eur|price|cost|amount|freight|driver_contact|carrier_contact/);
    assert.equal(JSON.stringify(res.data).includes('0888'), false, 'no carrier contact leaks');

    // 1.7 (10.12.2026): the trip is on its way — the row names the carrier next to „На път“; contact and price stay out
    const trip = t.db.prepare('SELECT id, row_version FROM deliveries WHERE supplier_order_id = ?').get(or.data.id);
    const today = new Date().toISOString().slice(0, 10);
    const go = await lg.patch(`/api/deliveries/${trip.id}`, { carrier: 'Еконт', carrier_contact: '0888 111 222', freight_eur: 80, departure_date: today, status: 'in_transit', row_version: trip.row_version });
    assert.equal(go.status, 200, JSON.stringify(go.data));
    const moving = (await br.get(`/api/projects/${project.id}/logistics-progress`)).data.rows.find(r => r.project_line_id === line.id);
    assert.deepEqual([moving.phase, moving.carrier], ['in_transit', 'Еконт']);
    assert.equal(JSON.stringify(moving).includes('0888'), false, 'the carrier name only, never the contact');
    for (const k of Object.keys(moving)) assert.doesNotMatch(k, /eur|price|cost|amount|freight|driver_contact|carrier_contact/);
    const tab = (await import('node:fs')).readFileSync(new URL('../web/src/pages/ProjectCard.tsx', import.meta.url), 'utf8');
    assert.ok(tab.includes('r.carrier'), 'the object tab renders it');

    const outside = await t.mkUser('brig2', 'brigadier');
    const denied = await outside.get(`/api/projects/${project.id}/logistics-progress`);
    assert.equal(denied.status, 403);
  } finally { await t.stop(); }
});

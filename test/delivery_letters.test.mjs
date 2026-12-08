// DESIGN §9 T14: the three letters are filled from records and their wording comes from settings.
import test from 'node:test';
import assert from 'node:assert/strict';
import { start, seedOffer } from './helpers.mjs';

test('delivery letters are record-filled and editable from settings', async () => {
  const t = await start();
  try {
    const s = await seedOffer(t);
    assert.equal((await t.admin.post(`/api/offers/${s.offer.id}/confirm`)).status, 200); t.sync();
    const project = (await t.admin.get('/api/projects')).data[0];
    const lg = await t.mkUser('logi1', 'logistics');
    const sup = (await lg.post('/api/suppliers', { name: 'Fulco', country: 'Италия', city: 'Бергамо', address: 'Виа Рома 1' })).data;
    const line = t.db.prepare('SELECT * FROM project_lines WHERE project_id = ? ORDER BY sort, id LIMIT 1').get(project.id);
    t.db.prepare('UPDATE project_lines SET product_id = ?, supplier_id = ? WHERE id = ?').run(s.tile.id, sup.id, line.id);
    const or = await lg.post('/api/supplier-orders', { project_id: project.id, supplier_id: sup.id, total_eur: 100, advance_eur: 0, prod_days: 1, days_unit: 'working', release_condition: 'deferred', items: [{ project_line_id: line.id, qty: 2 }] });
    await lg.post(`/api/supplier-orders/${or.data.id}/ready`, {});
    const d = t.db.prepare('SELECT * FROM deliveries WHERE supplier_order_id = ?').get(or.data.id);

    const l1 = (await lg.get(`/api/deliveries/${d.id}/letters/1`)).data;
    assert.match(l1.subject, /Packing details & Loading readiness/);
    assert.match(l1.body, /Packing List/);
    assert.match(l1.body, new RegExp(or.data.code.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
    assert.match(l1.body, /×2/);
    const en = (await lg.get(`/api/deliveries/${d.id}/letters/1?lang=en`)).data;
    assert.match(en.subject, /^Packing details/);
    assert.match(en.body, /please send us the current Packing List/);
    const l2 = (await lg.get(`/api/deliveries/${d.id}/letters/2`)).data;
    assert.match(l2.subject, /Запитване за транспортна оферта/);
    assert.match(l2.body, /Виа Рома 1, Бергамо, Италия/);
    assert.match(l2.body, /Готовност за товарене:/);

    // тръгнал камион се нотифицира към техническия ръководител
    const today = new Date().toISOString().slice(0, 10);
    await lg.patch(`/api/deliveries/${d.id}`, { status: 'in_transit', carrier: 'Дискордиа АД', freight_eur: 450, departure_date: today, driver_contact: '0888 000 111', vehicle_plate_text: 'СВ 4582 КХ', expected_arrival: today, unloading: 'кран', row_version: d.row_version });
    const l3 = (await lg.get(`/api/deliveries/${d.id}/letters/3`)).data;
    assert.match(l3.body, /Планирана доставка на обект/);
    assert.match(l3.body, /Дискордиа АД/);
    assert.match(l3.body, /СВ 4582 КХ/);
    assert.match(l3.body, /0888 000 111/);
    assert.match(l3.body, /кран/);

    // editing the wording in settings is reflected immediately
    t.db.prepare("UPDATE settings SET value = REPLACE(value, 'пратка', 'пратка по обект') WHERE key = 'letter_tpl_2_bg'").run();
    const l2b = (await lg.get(`/api/deliveries/${d.id}/letters/2`)).data;
    assert.match(l2b.body, /пратка по обект:/);
  } finally { await t.stop(); }
});

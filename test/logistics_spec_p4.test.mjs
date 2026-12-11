// Указания „Логистика — поръчки и доставки“ (11.12.2026), пакет 4: доставката (трансформация, картон А–Д, курс, ППП),
// единните 7 статуса и връзката с договора. Решения 9–13 от ДИЗАЙН-ТРИТЕ-ДОКУМЕНТА-2026-12-11.md; останалото по gaps.json.
import test from 'node:test';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import { start, seedOffer } from './helpers.mjs';
import { seedExample } from './contract_example_seed.mjs';
import { addWorkdays, isWorkday, ORDER_PHASE_LABELS } from '../server/calc.js';
import { sweepReminders } from '../server/reminders.js';

const localToday = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const lastWorkdayUpTo = iso => { let d = iso; while (!isWorkday(d)) d = new Date(Date.parse(d) - 86400000).toISOString().slice(0, 10); return d; };

async function world(t) {
  const s = await seedOffer(t);
  assert.equal((await t.admin.post(`/api/offers/${s.offer.id}/confirm`)).status, 200);
  t.sync();
  const project = (await t.admin.get('/api/projects')).data[0];
  const lg = await t.mkUser('logi1', 'logistics');
  const sup = (await lg.post('/api/suppliers', { name: 'Fulco', city: 'Варшава', country: 'Полша' })).data;
  for (const l of t.db.prepare('SELECT * FROM project_lines WHERE project_id = ? ORDER BY sort, id').all(project.id))
    await lg.patch(`/api/project-lines/${l.id}`, { supplier_id: sup.id, row_version: l.row_version });
  return { s, project, lg, sup, lines: t.db.prepare('SELECT * FROM project_lines WHERE project_id = ? ORDER BY sort, id').all(project.id) };
}
const order = async (u, pid, sup, items, extra = {}) => {
  const r = await u.post('/api/supplier-orders', { project_id: pid, supplier_id: sup, total_eur: 100, advance_eur: 0, prod_days: 1, transport_days: 3, days_unit: 'working', release_condition: 'final_payment', items, ...extra });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  return r.data;
};
const tripOf = (t, oid) => t.db.prepare("SELECT * FROM deliveries WHERE supplier_order_id = ? AND status != 'cancelled' ORDER BY id").all(oid);
const fileUpload = async (t, pid, fields, { name = 'ppp.pdf', type = 'application/pdf', body = '%PDF-1.4 ППП' } = {}) => {
  const fd = new FormData();
  fd.append('file', new Blob([typeof body === 'string' ? Buffer.from(body) : body], { type }), name);
  for (const [k, v] of Object.entries(fields)) fd.append(k, String(v));
  const cookie = (await fetch(t.base + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: 'password123' }) })).headers.get('set-cookie').split(';')[0];
  const r = await fetch(t.base + `/api/projects/${pid}/documents`, { method: 'POST', headers: { cookie }, body: fd });
  return { status: r.status, data: await r.json() };
};
const docx = async text => {
  const zip = new JSZip();
  zip.file('word/document.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>${text}</w:t></w:r></w:p></w:body></w:document>`);
  return zip.generateAsync({ type: 'nodebuffer' });
};

test('L2-03/04, L1-81: a 100% prepaid order and an order switched to deferred after „Готово“ each become one delivery; the order files are read by reference, not copied', async () => {
  const t = await start();
  try {
    const { project, lg, sup, lines } = await world(t);
    // prepaid in full: the advance is the whole total — the final payment is booked with it
    const pre = await order(lg, project.id, sup.id, [{ project_line_id: lines[0].id, qty: 1 }], { advance_eur: 100 });
    assert.equal((await t.admin.post(`/api/supplier-orders/${pre.id}/payments`, { stage: 'advance', vat_pct: 0, amount: 100, tx_date: localToday() })).status, 200);
    t.db.prepare(`INSERT INTO documents(project_id, entity_type, entity_id, category, title, current_version) VALUES (?, 'supplier_order', ?, 'document', 'Проформа PF-1', 1)`).run(project.id, pre.id);
    assert.equal((await lg.post(`/api/supplier-orders/${pre.id}/ready`, {})).status, 200);
    assert.equal(tripOf(t, pre.id).length, 1, 'a prepaid ready order is released');
    assert.equal(t.db.prepare("SELECT COUNT(*) n FROM documents WHERE entity_type = 'delivery'").get().n, 0, 'the order folder is not copied into the delivery');
    const card = (await lg.get(`/api/deliveries?project_id=${project.id}`)).data.find(d => d.supplier_order_id === pre.id);
    assert.deepEqual(card.documents.map(d => [d.title, d.source]), [['Проформа PF-1', 'order']], 'block Д lists the order file once, as „От поръчката“');

    // ready first, then „Отложено плащане / разрешение“: the switch itself releases the goods
    const def = await order(lg, project.id, sup.id, [{ project_line_id: lines[1].id, qty: 1 }]);
    await lg.post(`/api/supplier-orders/${def.id}/ready`, {});
    assert.equal(tripOf(t, def.id).length, 0, 'waits for the final payment');
    const row = t.db.prepare('SELECT row_version FROM supplier_orders WHERE id = ?').get(def.id);
    assert.equal((await lg.patch(`/api/supplier-orders/${def.id}`, { release_condition: 'deferred', row_version: row.row_version })).status, 200);
    assert.equal(tripOf(t, def.id).length, 1, 'deferred after „Готово“ creates the delivery');
  } finally { await t.stop(); }
});

test('L2-06…31, L2-15/16/44/50, decision 12: the delivery carries the site, transport and positions; the list speaks the 7 statuses with the date kind', async () => {
  const t = await start();
  try {
    const { project, lg, sup, lines } = await world(t);
    await t.admin.patch(`/api/projects/${project.id}`, { storage_notes: 'Склад под навес', parking_notes: 'Паркинг до входа' });
    const o = await order(lg, project.id, sup.id, [{ project_line_id: lines[0].id, qty: 2 }], { specifics: 'RAL 6005' });
    // decision 12: ready and waiting for the final payment stays „В производство“ with the note
    await lg.post(`/api/supplier-orders/${o.id}/ready`, {});
    const so = (await lg.get(`/api/supplier-orders?project_id=${project.id}`)).data.find(x => x.id === o.id);
    assert.equal(so.phase_label, 'В производство (готово — чака плащане)');
    assert.equal(ORDER_PHASE_LABELS.ready_hold, 'В производство (готово — чака плащане)');
    assert.equal((await t.admin.post(`/api/supplier-orders/${o.id}/payments`, { stage: 'final', vat_pct: 0, amount: 100, tx_date: localToday() })).status, 200);
    t.sync();
    const [d] = tripOf(t, o.id);
    assert.ok(d, 'the final payment released the goods');
    const v = (await lg.get(`/api/deliveries?project_id=${project.id}`)).data.find(x => x.id === d.id);
    assert.equal(v.status_label, 'Търси се превоз / Бланки');
    assert.equal(v.storage_notes, 'Склад под навес');
    assert.equal(v.parking_notes, 'Паркинг до входа');
    assert.equal(v.transport_by, 'logistics');
    assert.equal(v.transport_days, 3);
    assert.equal(v.supplier_order_specifics, 'RAL 6005');
    assert.equal(v.items_qty, 2);
    assert.equal(v.items[0].pos, 1);
    assert.equal(v.items[0].ordered_qty, 2);
    assert.equal(v.items[0].description, lines[0].description);
    assert.equal(v.date_kind, 'Прогноза', 'before departure the arrival is a forecast from the order terms');
    assert.ok(v.date);
    // the project-card view lists the same shape
    const pv = (await lg.get(`/api/projects/${project.id}/logistics`)).data.deliveries.find(x => x.id === d.id);
    assert.equal(pv.status_label, 'Търси се превоз / Бланки');
    // L2-09: a КС line without a catalogue product still shows in the summary
    t.db.prepare('UPDATE delivery_items SET product_id = NULL WHERE delivery_id = ?').run(d.id);
    const v2 = (await lg.get(`/api/deliveries?project_id=${project.id}`)).data.find(x => x.id === d.id);
    assert.match(v2.items_summary || '', new RegExp(lines[0].description.slice(0, 6)));
  } finally { await t.stop(); }
});

test('L2-52/82/84/86: departure + transport working days is the arrival; carrier, freight and a departure put the trip on the road; a supplier trip is delivered by its ППП', async () => {
  const t = await start();
  try {
    const { project, lg, sup, lines } = await world(t);
    const o = await order(lg, project.id, sup.id, [{ project_line_id: lines[0].id, qty: 1 }], { release_condition: 'deferred' });
    await lg.post(`/api/supplier-orders/${o.id}/ready`, {});
    let [d] = tripOf(t, o.id);
    const dep = lastWorkdayUpTo(localToday());
    let r = await lg.patch(`/api/deliveries/${d.id}`, { departure_date: dep, row_version: d.row_version });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.expected_arrival, addWorkdays(dep, 3), 'arrival = departure + 3 р.д.');
    assert.equal(r.data.status, 'planned', 'no carrier yet');
    r = await lg.patch(`/api/deliveries/${d.id}`, { carrier: 'Спедитор ООД', freight_eur: 450, row_version: r.data.row_version });
    assert.equal(r.data.status, 'in_transit', 'carrier + freight + departure ⇒ „На път / В транзит“');
    assert.equal(r.data.status_label, 'На път / В транзит');
    // a supplier trip is closed by its ППП, not by a bare status
    assert.equal((await lg.patch(`/api/deliveries/${d.id}`, { status: 'delivered', row_version: r.data.row_version })).status, 400);
    const ppp = await fileUpload(t, project.id, { entity_type: 'delivery', entity_id: d.id, category: 'act', title: 'ППП', ppp_date: dep });
    assert.equal(ppp.status, 200, JSON.stringify(ppp.data));
    d = t.db.prepare('SELECT * FROM deliveries WHERE id = ?').get(d.id);
    assert.equal(d.status, 'delivered');
    assert.equal(d.delivered_on, dep);
    const v = (await lg.get(`/api/deliveries?project_id=${project.id}`)).data.find(x => x.id === d.id);
    assert.equal(v.status_label, 'Доставено на обект');
    assert.equal(v.date_kind, 'Реална (ППП)');
    // L2-88: the order is on site in full — Technical and the brigade are told the montage can start
    t.sync();
    assert.ok(t.db.prepare("SELECT 1 FROM notifications WHERE department = 'technical' AND title LIKE '%монтажът може да започне%'").get());
    // a ППП upload without its date is refused
    const o2 = await order(lg, project.id, sup.id, [{ project_line_id: lines[1].id, qty: 1 }], { release_condition: 'deferred' });
    await lg.post(`/api/supplier-orders/${o2.id}/ready`, {});
    const [d2] = tripOf(t, o2.id);
    assert.equal((await fileUpload(t, project.id, { entity_type: 'delivery', entity_id: d2.id, category: 'act', title: 'ППП 2' }, { body: '%PDF-1.4 другият ППП' })).status, 400);
    // L2-44: transport by the supplier needs no freight
    const s2 = await lg.patch(`/api/deliveries/${d2.id}`, { transport_by: 'supplier', carrier: 'Fulco', departure_date: dep, row_version: d2.row_version });
    assert.equal(s2.data.status, 'in_transit', JSON.stringify(s2.data));
  } finally { await t.stop(); }
});

test('L2-19/20/21/54/91/94/95, L2-83: the delivery holds the contract deadline, interim payment and readiness letter; a road delay moves the arrival, turns it late, tells Technical and asks Contracts for an annex', async () => {
  const t = await start();
  try {
    const { pid, contractId } = await seedExample(t);
    const a = t.admin;
    const so3 = t.db.prepare("SELECT * FROM supplier_orders WHERE code = 'SO-EX-3'").get();
    const d = t.db.prepare('SELECT * FROM deliveries WHERE supplier_order_id = ?').get(so3.id);
    let v = (await a.get(`/api/deliveries?project_id=${pid}`)).data.find(x => x.id === d.id);
    assert.equal(v.contract.delivery_deadline, '2027-01-05');
    assert.equal(v.contract.interim_paid_at, '2026-12-29');
    assert.equal(v.contract.readiness_date, '2026-12-30');
    assert.equal(v.at_risk, true, 'arrival 06.01 after the 05.01 deadline');
    assert.equal(v.status_label, 'Забавено / Просрочено');
    const r = await a.post(`/api/deliveries/${d.id}/road-delay`, { new_date: '2027-01-12', reason: 'Затворен проход' });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.expected_arrival, '2027-01-12');
    assert.equal((await a.post(`/api/deliveries/${d.id}/road-delay`, { new_date: '2027-01-12' })).status, 400, 'a reason is required');
    const ov = t.db.prepare("SELECT * FROM term_overrides WHERE entity_type = 'supplier_order' AND entity_id = ? AND field = 'expected_arrival' AND kind = 'road_delay'").get(so3.id);
    assert.equal(ov?.value, '2027-01-12');
    t.sync();
    assert.ok(t.db.prepare("SELECT 1 FROM notifications WHERE department = 'technical' AND title LIKE '%забава на пътя%'").get(), 'Technical hears of the road delay');
    // the calendar's supplier row runs to the trip's arrival
    const cal = (await a.get(`/api/projects/${pid}/calendar`)).data;
    const row = cal.lanes.find(l => l.key === 'deliveries').items.find(i => i.id === `so-${so3.id}`);
    assert.equal(row.eta, '2027-01-12');
    assert.equal(row.state, 'late');
    // L2-95: a late order asks Contracts once to tell the client and prepare an annex
    sweepReminders(t.db); sweepReminders(t.db); t.sync();
    const tasks = t.db.prepare("SELECT * FROM tasks WHERE assignee_dept = 'contracts' AND dedupe_key = ?").all(`annex:${so3.id}`);
    assert.equal(tasks.length, 1);
    assert.match(tasks[0].title, /Уведоми клиента и подготви анекс/);
    assert.ok(t.db.prepare("SELECT 1 FROM notifications WHERE department = 'technical' AND ref_type = 'supplier_order' AND ref_id = ? AND title LIKE '%след срока%'").get(so3.id), 'Technical hears the montage shifts');
    assert.ok(contractId);
  } finally { await t.stop(); }
});

test('decision 10 (L1-69): a producer delay moves only the internal montage plan of its positions, and Technical is warned', async () => {
  const t = await start();
  try {
    const { project, lg, sup, lines } = await world(t);
    const today = localToday();
    const o = await order(lg, project.id, sup.id, [{ project_line_id: lines[0].id, qty: 1 }], { prod_days: 5, transport_days: 2 });
    const si = t.db.prepare('SELECT * FROM schedule_items WHERE project_line_id = ?').get(lines[0].id);
    assert.ok(si, 'the КС line has its montage row');
    const s0 = addWorkdays(today, 3), e0 = addWorkdays(s0, 2);
    assert.equal((await t.admin.patch(`/api/schedule-items/${si.id}`, { start_date: s0, end_date: e0, row_version: si.row_version })).status, 200);
    const other = t.db.prepare('SELECT * FROM schedule_items WHERE project_line_id = ?').get(lines[1].id);
    if (other) await t.admin.patch(`/api/schedule-items/${other.id}`, { start_date: s0, end_date: e0, row_version: other.row_version });
    const newReady = addWorkdays(today, 20);
    const r = await lg.post(`/api/supplier-orders/${o.id}/delay`, { new_date: newReady, reason: 'Липса на профили' });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    const arrival = addWorkdays(newReady, 2);
    const moved = t.db.prepare('SELECT * FROM schedule_items WHERE id = ?').get(si.id);
    assert.equal(moved.start_date, addWorkdays(arrival, 1), 'montage starts the working day after the goods arrive');
    assert.equal(moved.end_date, addWorkdays(addWorkdays(arrival, 1), 2), 'and keeps its 3 working days');
    if (other) assert.equal(t.db.prepare('SELECT start_date FROM schedule_items WHERE id = ?').get(other.id).start_date, s0, 'another position is not moved');
    t.sync();
    assert.ok(t.db.prepare("SELECT 1 FROM notifications WHERE department = 'technical' AND title LIKE '%линейния график%'").get(), 'Technical is warned');
  } finally { await t.stop(); }
});

test('decision 13 (L1-05): a manual delivery carries warehouse stock or a return; an order\'s goods travel only as a trip of its released order', async () => {
  const t = await start();
  try {
    const { s, project, lg, sup, lines } = await world(t);
    const o = await order(lg, project.id, sup.id, [{ project_line_id: lines[0].id, qty: 2 }]);
    const soi = t.db.prepare('SELECT * FROM supplier_order_items WHERE order_id = ?').get(o.id);
    const early = await lg.post('/api/deliveries', { project_id: project.id, items: [{ supplier_order_item_id: soi.id, qty: 1 }] });
    assert.equal(early.status, 400, 'goods of an order that is not released do not travel');
    // warehouse stock to the site and a return are manual deliveries
    assert.equal((await lg.post('/api/deliveries', { project_id: project.id, kind: 'to_site', items: [{ product_id: s.tile.id, qty: 3 }] })).status, 200);
    assert.equal((await lg.post('/api/deliveries', { project_id: project.id, kind: 'return', items: [{ product_id: s.tile.id, qty: 1 }] })).status, 200);
    // released: the first trip carries 1, the second trip (L2-57) the rest — it is a trip of the order
    const row = t.db.prepare('SELECT row_version FROM supplier_orders WHERE id = ?').get(o.id);
    await lg.patch(`/api/supplier-orders/${o.id}`, { release_condition: 'deferred', row_version: row.row_version });
    await lg.post(`/api/supplier-orders/${o.id}/ready`, {});
    const [d1] = tripOf(t, o.id);
    await lg.patch(`/api/deliveries/${d1.id}`, { items: [{ supplier_order_item_id: soi.id, qty: 1 }], row_version: d1.row_version });
    const second = await lg.post('/api/deliveries', { project_id: project.id, items: [{ supplier_order_item_id: soi.id, qty: 1 }] });
    assert.equal(second.status, 200, JSON.stringify(second.data));
    assert.equal(second.data.supplier_order_id, o.id);
    assert.equal(second.data.origin, 'split');
    assert.equal(second.data.status_label, 'Търси се превоз / Бланки');
    const v1 = (await lg.get(`/api/deliveries?project_id=${project.id}`)).data.find(x => x.id === d1.id);
    assert.equal(v1.items[0].other_trips_qty, 1, 'the card shows what other trips carry');
  } finally { await t.stop(); }
});

test('decisions 9 and 11 (L2-85/89, L1-37): the contract ППП names the deliveries it closes; a supply-only contract\'s final payment runs from the delivery ППП', async () => {
  const t = await start();
  try {
    const { pid, contractId } = await seedExample(t);
    const a = t.admin;
    const so3 = t.db.prepare("SELECT * FROM supplier_orders WHERE code = 'SO-EX-3'").get();
    const d = t.db.prepare('SELECT * FROM deliveries WHERE supplier_order_id = ?').get(so3.id);
    const open = (await a.get(`/api/projects/${pid}/open-deliveries`)).data;
    assert.deepEqual(open.map(x => x.id), [d.id], 'only the trip on the road waits for a ППП');
    t.db.prepare("UPDATE contracts SET subject_kind = 'supply_only' WHERE id = ?").run(contractId);
    const before = (await a.get(`/api/projects/${pid}/contract`)).data.terms.final_due.value;
    const up = await fileUpload(t, pid, { section: 'A', category: 'act', entity_type: 'contract', entity_id: contractId, title: 'ППП доставка' },
      { name: 'ppp-dostavka.docx', type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', body: await docx('Протокол') });
    assert.equal(up.status, 200, JSON.stringify(up.data));
    const f = await a.post(`/api/documents/${up.data.id}/facts`, { fact: 'ppp_date', value: '2027-01-07', delivery_ids: [d.id] });
    assert.equal(f.status, 200, JSON.stringify(f.data));
    const closed = t.db.prepare('SELECT * FROM deliveries WHERE id = ?').get(d.id);
    assert.equal(closed.status, 'delivered');
    assert.equal(closed.delivered_on, '2027-01-07');
    const after = (await a.get(`/api/projects/${pid}/contract`)).data.terms.final_due.value;
    assert.equal(after, addWorkdays('2027-01-07', 14), 'final due = ППП + 14 р.д.');
    assert.notEqual(after, before);
  } finally { await t.stop(); }
});

test('L2-93, L2-43: a calendar-day contract shows the supplier rows too; unloading machinery is booked from the delivery', async () => {
  const t = await start();
  try {
    const { project, lg, sup, lines } = await world(t);
    t.db.prepare("UPDATE contracts SET days_unit = 'calendar', delivery_deadline = '2027-03-01' WHERE project_id = ?").run(project.id);
    const o = await order(lg, project.id, sup.id, [{ project_line_id: lines[0].id, qty: 1 }], { release_condition: 'deferred' });
    const cal = (await t.admin.get(`/api/projects/${project.id}/calendar`)).data;
    const lane = cal.lanes.find(l => l.key === 'deliveries');
    assert.ok(lane.items.some(i => i.id === `so-${o.id}`), 'the supplier row is there for calendar days too');
    assert.equal(lane.deadline, '2027-03-01');
    await lg.post(`/api/supplier-orders/${o.id}/ready`, {});
    const [d] = tripOf(t, o.id);
    const crane = (await lg.post('/api/assets', { name: 'Кран 25т', kind: 'crane' })).data;
    const al = await lg.post('/api/asset-allocations', { asset_id: crane.id, project_id: project.id, date_from: '2027-02-01', date_to: '2027-02-01', delivery_id: d.id });
    assert.equal(al.status, 200, JSON.stringify(al.data));
    const v = (await lg.get(`/api/deliveries?project_id=${project.id}`)).data.find(x => x.id === d.id);
    assert.equal(v.machinery.length, 1);
    assert.equal(v.machinery[0].asset_name, 'Кран 25т');
  } finally { await t.stop(); }
});

test('the positions summary writes a whole quantity as a whole number (×2, not ×2.0) and keeps a fraction', async () => {
  const t = await start();
  try {
    const { project, lg, sup, lines } = await world(t);
    const o = await order(lg, project.id, sup.id, [{ project_line_id: lines[0].id, qty: 2 }], { release_condition: 'deferred' });
    await lg.post(`/api/supplier-orders/${o.id}/ready`, {});
    const [d] = tripOf(t, o.id);
    let v = (await lg.get(`/api/deliveries/${d.id}`)).data;
    assert.match(v.items_summary, / ×2$/);
    t.db.prepare('UPDATE delivery_items SET qty = 1.5 WHERE delivery_id = ?').run(d.id);
    v = (await lg.get(`/api/deliveries/${d.id}`)).data;
    assert.match(v.items_summary, / ×1\.5$/);
  } finally { await t.stop(); }
});

// Указания „Логистика — поръчки и доставки“ (11.12.2026), пакет 3: регистърът на доставчиците, поръчката към доставчик
// и сроковете ѝ. Решения 7, 8, 10, 14, 15 от ДИЗАЙН-ТРИТЕ-ДОКУМЕНТА-2026-12-11.md; останалото по препоръките на gaps.json.
import test from 'node:test';
import assert from 'node:assert/strict';
import { start, seedOffer } from './helpers.mjs';
import { seedExample } from './contract_example_seed.mjs';
import { orderTerms, addWorkdays, isWorkday } from '../server/calc.js';
import { sweepReminders } from '../server/reminders.js';

async function world(t) {
  const s = await seedOffer(t);
  assert.equal((await t.admin.post(`/api/offers/${s.offer.id}/confirm`)).status, 200);
  t.sync();
  const project = (await t.admin.get('/api/projects')).data[0];
  const lg = await t.mkUser('logi1', 'logistics');
  const sup = (await lg.post('/api/suppliers', { name: '3D Program' })).data;
  const lines = t.db.prepare('SELECT * FROM project_lines WHERE project_id = ? ORDER BY sort, id').all(project.id);
  for (const l of lines) await lg.patch(`/api/project-lines/${l.id}`, { supplier_id: sup.id, row_version: l.row_version });
  return { s, project, lg, sup, lines: t.db.prepare('SELECT * FROM project_lines WHERE project_id = ? ORDER BY sort, id').all(project.id) };
}
const ordersOf = async (u, pid) => (await u.get(`/api/supplier-orders?project_id=${pid}`)).data;
/** The real way an order ends: the final payment, readiness, its trip on the road and the trip's ППП. */
async function deliverByTrip(t, lg, o, finalAmount) {
  const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Sofia' });
  assert.equal((await t.admin.post(`/api/supplier-orders/${o.id}/payments`, { stage: 'final', vat_pct: 0, amount: finalAmount, tx_date: today })).status, 200);
  assert.equal((await lg.post(`/api/supplier-orders/${o.id}/ready`, {})).status, 200);
  t.sync();
  const trip = t.db.prepare("SELECT * FROM deliveries WHERE supplier_order_id = ? AND status != 'cancelled'").get(o.id);
  assert.ok(trip, 'the ready, paid order became its trip');
  const go = await lg.patch(`/api/deliveries/${trip.id}`, { carrier: 'Дискордиа АД', freight_eur: 100, departure_date: today, row_version: trip.row_version });
  assert.equal(go.status, 200, JSON.stringify(go.data));
  assert.equal(go.data.status, 'in_transit');
  const ppp = await lg.patch(`/api/deliveries/${trip.id}`, { delivered_on: today, row_version: go.data.row_version });
  assert.equal(ppp.status, 200, JSON.stringify(ppp.data));
  t.sync();
  return ppp.data;
}

test('decision 7 (L1-65): the advance day is production day 1 — 02.12.2026 + 15 р.д. = 22.12.2026, signal 11.12.2026', async () => {
  // the spec's own example, on the pure rule
  const terms = orderTerms({ days_unit: 'working', advance_eur: 100, advance_paid_at: '2026-12-02', prod_days: 15, transport_days: 3 }, { today: '2026-12-02' });
  assert.equal(terms.ready_date, '2026-12-22');
  assert.equal(terms.ready_signal_on, '2026-12-11');
  assert.equal(terms.expected_arrival, addWorkdays('2026-12-22', 3), 'transport runs after the last production day');
  // a rolling forecast counts today the same way (Днес + производство)
  const waiting = orderTerms({ days_unit: 'working', advance_eur: 100, prod_days: 15 }, { today: '2026-12-02' });
  assert.equal(waiting.ready_forecast, '2026-12-22');
  // an anchor on a weekend is not a working day: day 1 is the next working day
  assert.equal(isWorkday('2026-12-05'), false);
  assert.equal(orderTerms({ days_unit: 'working', advance_paid_at: '2026-12-05', prod_days: 1 }, { today: '2026-12-05' }).ready_date, '2026-12-07');
  // the setting keeps the other reading available
  assert.equal(orderTerms({ days_unit: 'working', advance_paid_at: '2026-12-02', prod_days: 15 }, { today: '2026-12-02', convention: 'A' }).ready_date, '2026-12-23');
  // a calendar-day order (written before the rule) keeps its arithmetic
  assert.equal(orderTerms({ days_unit: 'calendar', advance_paid_at: '2026-12-02', prod_days: 15 }, { today: '2026-12-02' }).ready_date, '2026-12-17');
});

test('L1-08/10, decision 14: the supplier register is edited in Logistics, the catalogue product names a registry supplier, and confirm copies it to the КС', async () => {
  const t = await start();
  try {
    const a = t.admin;
    const sup = (await a.post('/api/suppliers', { name: 'VINCI PLAY', country: 'Полша' })).data;
    const upd = await a.patch(`/api/suppliers/${sup.id}`, { phone: '+48 1', city: 'Варшава', row_version: sup.row_version });
    assert.equal(upd.status, 200, JSON.stringify(upd.data));
    assert.equal(upd.data.city, 'Варшава');
    assert.equal((await a.patch(`/api/suppliers/${sup.id}`, { name: '', row_version: upd.data.row_version })).status, 400, 'a supplier keeps its name');
    const other = (await a.post('/api/suppliers', { name: 'KOMPAN' })).data;
    assert.equal((await a.patch(`/api/suppliers/${other.id}`, { name: 'vinci play', row_version: other.row_version })).status, 400, 'names stay unique');
    // a catalogue reader sees the register (the product form picks from it)
    const cat = await t.mkUser('cat1', 'commercial');
    assert.equal((await cat.get('/api/suppliers')).status, 200);

    const s = await seedOffer(t);
    // free text that is not in the register is refused; the registry id writes the name too
    assert.equal((await a.patch(`/api/products/${s.tile.id}`, { supplier: 'Няма такъв', row_version: s.tile.row_version })).status, 400);
    const p = await a.patch(`/api/products/${s.tile.id}`, { supplier_id: sup.id, row_version: s.tile.row_version });
    assert.equal(p.status, 200, JSON.stringify(p.data));
    assert.equal(p.data.supplier, 'VINCI PLAY');
    // an offer line carrying the product → its КС line names the supplier from confirm
    const offer = (await a.post('/api/offers', { customer_id: s.cust.id, title: 'Продукти', site_address: 'Пловдив' })).data;
    await a.put(`/api/offers/${offer.id}`, { discount_pct: 0, lines: [{ product_id: s.tile.id, code: 'M-001', description: 'Плочи 60x60', unit: 'м2', qty: 10, unit_price: 30, unit_cost: 20 }] });
    assert.equal((await a.post(`/api/offers/${offer.id}/confirm`)).status, 200);
    t.sync();
    const line = t.db.prepare('SELECT l.* FROM project_lines l JOIN projects p ON p.id = l.project_id WHERE p.offer_id = ?').get(offer.id);
    assert.equal(line.supplier_id, sup.id, 'the КС line carries the product supplier');
  } finally { await t.stop(); }
});

test('decision 15 (L1-41/42/43/44): an order names a registry supplier, never free text; a change of supplier tells Technical', async () => {
  const t = await start();
  try {
    const { project, lg, sup } = await world(t);
    const free = await lg.post('/api/supplier-orders', { project_id: project.id, supplier: 'Някой', total_eur: 100, advance_eur: 0, prod_days: 5 });
    assert.equal(free.status, 400, 'no registry supplier → refused');
    assert.match(free.data.error, /регистъра/);
    const o = (await lg.post('/api/supplier-orders', { project_id: project.id, supplier_id: sup.id, total_eur: 100, advance_eur: 0, prod_days: 5 })).data;
    assert.equal(o.supplier, '3D Program');
    assert.equal((await lg.patch(`/api/supplier-orders/${o.id}`, { supplier: 'Друг текст', row_version: o.row_version })).status, 400, 'text cannot replace the registry name');
    const kompan = (await lg.post('/api/suppliers', { name: 'KOMPAN' })).data;
    const ch = await lg.patch(`/api/supplier-orders/${o.id}`, { supplier_id: kompan.id, row_version: o.row_version });
    assert.equal(ch.status, 200, JSON.stringify(ch.data));
    assert.equal(ch.data.supplier, 'KOMPAN');
    t.sync();
    const ev = t.db.prepare("SELECT * FROM events WHERE type = 'supplier_order.supplier_changed' AND entity_id = ?").get(o.id);
    assert.ok(ev, 'the change is its own event');
    const tech = t.db.prepare("SELECT COUNT(*) n FROM notifications n JOIN events e ON e.id = n.event_id WHERE n.department = 'technical' AND e.id = ?").get(ev.id).n;
    assert.ok(tech >= 1, 'Technical is told');
  } finally { await t.stop(); }
});

test('L1-12/14/29: positions owned by Technical make a technical order; a fully ordered КС line keeps its supplier', async () => {
  const t = await start();
  try {
    const { project, lg, sup, lines } = await world(t);
    const l0 = lines[0];
    const own = await lg.patch(`/api/project-lines/${l0.id}`, { order_owner: 'technical', row_version: t.db.prepare('SELECT row_version FROM project_lines WHERE id = ?').get(l0.id).row_version });
    assert.equal(own.status, 200);
    const o = await lg.post('/api/supplier-orders', { project_id: project.id, total_eur: 100, advance_eur: 50, prod_days: 5, items: [{ project_line_id: l0.id, qty: l0.qty }] });
    assert.equal(o.status, 200, JSON.stringify(o.data));
    assert.equal(o.data.owner_dept, 'technical', 'the owner follows the КС lines');
    assert.equal(o.data.supplier_id, sup.id, 'the supplier follows the КС lines');
    assert.equal(o.data.phase_label, 'Поръчано от Технически');
    const other = (await lg.post('/api/suppliers', { name: 'KOMPAN' })).data;
    const rv = t.db.prepare('SELECT row_version FROM project_lines WHERE id = ?').get(l0.id).row_version;
    const block = await lg.patch(`/api/project-lines/${l0.id}`, { supplier_id: other.id, row_version: rv });
    assert.equal(block.status, 400, 'ordered in full: the supplier is changed on the order');
    assert.match(block.data.error, /поръчк/);
  } finally { await t.stop(); }
});

test('L1-28/34/36/70, decision 10: a delivered order is never late; a producer delay is red until it ships; Orders and the object tab read one phase', async () => {
  const t = await start();
  try {
    const { project, lg, sup, lines } = await world(t);
    const o = (await lg.post('/api/supplier-orders', { project_id: project.id, supplier_id: sup.id, total_eur: 100, advance_eur: 50, prod_days: 2,
      items: [{ project_line_id: lines[0].id, qty: 1 }] })).data;
    assert.equal((await t.admin.post(`/api/supplier-orders/${o.id}/payments`, { stage: 'advance', vat_pct: 0, amount: 50, tx_date: '2026-01-05' })).status, 200);
    let row = (await ordersOf(lg, project.id)).find(x => x.id === o.id);
    assert.equal(row.terms.ready_date, '2026-01-06');
    assert.equal(row.ready_date, row.terms.ready_date, 'the list reads the order terms, not a second formula');
    assert.equal(row.late, true, 'past its ready date');
    const prog = (await lg.get(`/api/projects/${project.id}/logistics-progress`)).data.rows.find(r => r.order_id === o.id);
    assert.equal(prog.phase, row.phase, 'one phase on both screens');

    const future = addWorkdays(new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Sofia' }), 10);
    assert.equal((await lg.post(`/api/supplier-orders/${o.id}/delay`, { new_date: future, reason: 'няма материал' })).status, 200);
    row = (await ordersOf(lg, project.id)).find(x => x.id === o.id);
    assert.equal(row.late, true, 'a producer delay stays red while the goods are not on the road');

    // decision 22: not by hand — the order is delivered by the ППП of its trip (decision 9)
    assert.equal((await lg.patch(`/api/supplier-orders/${o.id}`, { status: 'delivered', row_version: row.row_version })).status, 400);
    await deliverByTrip(t, lg, o, 50);
    row = (await ordersOf(lg, project.id)).find(x => x.id === o.id);
    assert.equal(row.phase, 'delivered');
    assert.equal(row.late, false, 'delivered is green');
  } finally { await t.stop(); }
});

test('L1-56/57: the booked-advance date shows on the order and Finance may correct it with a reason', async () => {
  const t = await start();
  try {
    const { project, lg, sup } = await world(t);
    const o = (await lg.post('/api/supplier-orders', { project_id: project.id, supplier_id: sup.id, total_eur: 100, advance_eur: 50, prod_days: 15 })).data;
    await t.admin.post(`/api/supplier-orders/${o.id}/payments`, { stage: 'advance', vat_pct: 0, amount: 50, tx_date: '2026-12-01' });
    assert.equal((await lg.post(`/api/supplier-orders/${o.id}/advance-date`, { value: '2026-12-02', reason: 'банката' })).status, 403, 'Finance only');
    assert.equal((await t.admin.post(`/api/supplier-orders/${o.id}/advance-date`, { value: '2026-12-02' })).status, 400, 'a reason is required');
    const ok = await t.admin.post(`/api/supplier-orders/${o.id}/advance-date`, { value: '2026-12-02', reason: 'банката го осчетоводи на 02.12' });
    assert.equal(ok.status, 200, JSON.stringify(ok.data));
    assert.equal(ok.data.terms.advance_booked_at, '2026-12-02');
    assert.equal(ok.data.terms.ready_date, '2026-12-22');
    assert.equal(ok.data.terms.advance_correction?.reason, 'банката го осчетоводи на 02.12');
  } finally { await t.stop(); }
});

test('L1-61/73, decision 8: waiting for the advance past the delivery deadline is red to Finance; the 7-day letter opens the payment schedule', async () => {
  const t = await start();
  try {
    const { pid, contractId } = await seedExample(t);
    const c = (await t.admin.get(`/api/projects/${pid}/contract`)).data;
    const deadline = c.terms.delivery_deadline.value;
    assert.ok(deadline);
    const lg = await t.mkUser('logi1', 'logistics');
    const sup = (await lg.post('/api/suppliers', { name: 'Бавен Завод' })).data;
    // waiting for an advance with a production longer than the time left: the forecast passes the deadline
    const o = (await lg.post('/api/supplier-orders', { project_id: pid, supplier_id: sup.id, total_eur: 1000, advance_eur: 500, prod_days: 400, transport_days: 5 })).data;
    assert.equal(o.terms.at_risk, true, 'the forecast arrival is held against the delivery deadline');
    assert.ok(o.terms.forecast_arrival > deadline);
    sweepReminders(t.db);
    const n = t.db.prepare("SELECT * FROM notifications WHERE department = 'accounting' AND ref_type = 'supplier_order' AND ref_id = ? AND severity = 'bad'").get(o.id);
    assert.ok(n, 'Finance gets a red signal');
    assert.match(n.title, /аванс/i);

    // the 7-wd letter: a paid order whose signal day has come
    const o2 = (await lg.post('/api/supplier-orders', { project_id: pid, supplier_id: sup.id, total_eur: 1000, advance_eur: 500, prod_days: 3, transport_days: 1 })).data;
    await t.admin.post(`/api/supplier-orders/${o2.id}/payments`, { stage: 'advance', vat_pct: 0, amount: 500, tx_date: '2026-01-05' });
    sweepReminders(t.db);
    const letter = t.db.prepare("SELECT * FROM notifications WHERE ref_type = 'supplier_order' AND ref_id = ? AND title LIKE '%междинно%'").get(o2.id);
    assert.ok(letter);
    assert.equal(letter.link, `/contracts/${contractId}`, 'opens the contract with its payment schedule');
    assert.match(letter.body, /Междинно|междинно/);
  } finally { await t.stop(); }
});

test('L1-16: „Транспорт от Логистика“ raises „Организирай транспорт“ with the readiness date', async () => {
  const t = await start();
  try {
    const { project, lg, sup, lines } = await world(t);
    const l0 = lines[0];
    const o = (await lg.post('/api/supplier-orders', { project_id: project.id, supplier_id: sup.id, total_eur: 100, advance_eur: 50, prod_days: 15,
      items: [{ project_line_id: l0.id, qty: l0.qty }] })).data;
    await t.admin.post(`/api/supplier-orders/${o.id}/payments`, { stage: 'advance', vat_pct: 0, amount: 50, tx_date: '2026-12-02' });
    const rv = t.db.prepare('SELECT row_version FROM project_lines WHERE id = ?').get(l0.id).row_version;
    assert.equal((await lg.patch(`/api/project-lines/${l0.id}`, { transport_by_logistics: true, row_version: rv })).status, 200);
    const task = t.db.prepare('SELECT * FROM tasks WHERE dedupe_key = ?').get(`transport:${l0.id}`);
    assert.ok(task, 'a task for Logistics');
    assert.equal(task.assignee_dept, 'logistics');
    assert.match(task.title, /^Организирай транспорт: /);
    assert.equal(task.due_date, '2026-12-22', 'the order readiness date');
    // without an order the task waits undated and says so
    const l1 = lines[1];
    const rv1 = t.db.prepare('SELECT row_version FROM project_lines WHERE id = ?').get(l1.id).row_version;
    await lg.patch(`/api/project-lines/${l1.id}`, { transport_by_logistics: true, row_version: rv1 });
    const t1 = t.db.prepare('SELECT * FROM tasks WHERE dedupe_key = ?').get(`transport:${l1.id}`);
    assert.equal(t1.due_date, null);
    assert.match(t1.description, /няма поръчка/);
  } finally { await t.stop(); }
});

test('L1-24/30/31: the object tab shows one row per order with its КС positions, the production end, and what kind of date it is', async () => {
  const t = await start();
  try {
    const { project, lg, sup, lines } = await world(t);
    const o = (await lg.post('/api/supplier-orders', { project_id: project.id, supplier_id: sup.id, total_eur: 100, advance_eur: 50, prod_days: 15, transport_days: 2,
      items: lines.map(l => ({ project_line_id: l.id, qty: l.qty })) })).data;
    let rows = (await lg.get(`/api/projects/${project.id}/logistics-progress`)).data.rows;
    const mine = rows.filter(r => r.order_id === o.id);
    assert.equal(mine.length, 1, 'one row per order');
    assert.match(mine[0].positions, /^Поз\. /);
    assert.equal(mine[0].date_kind, 'Прогноза', 'waiting for the advance: a forecast');
    await t.admin.post(`/api/supplier-orders/${o.id}/payments`, { stage: 'advance', vat_pct: 0, amount: 50, tx_date: '2026-12-02' });
    rows = (await lg.get(`/api/projects/${project.id}/logistics-progress`)).data.rows;
    const r = rows.find(x => x.order_id === o.id);
    assert.equal(r.phase, 'in_production');
    assert.match(r.status, /\(край 22\.12\)/);
    // L1-31 (spec example „В производство (край 12.01) | Прогноза: 16.01.2027“): in production the arrival is a forecast
    assert.equal(r.date_kind, 'Прогноза');
  } finally { await t.stop(); }
});

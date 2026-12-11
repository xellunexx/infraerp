// Пакет 5а (11.12.2026): остатъкът от „Указания — Логистика, Поръчки и Доставки“ след финалната проверка — едното правило
// „Забавено / Просрочено“, статусът на позицията от живата ѝ поръчка, смяна на доставчик, курсът (пауза, остатък, товар,
// превозвач), броячите и календарът. Решения 19–27 в ДИЗАЙН-ТРИТЕ-ДОКУМЕНТА-2026-12-11.md.
import test from 'node:test';
import assert from 'node:assert/strict';
import { start, seedOffer } from './helpers.mjs';
import { addWorkdays, isWorkday, orderPhase, orderTerms, scheduleStatus } from '../server/calc.js';
import { sweepReminders } from '../server/reminders.js';
import { addSignedContractEvidence } from './helpers_signed_doc.mjs';

const localToday = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const lastWorkdayUpTo = iso => { let d = iso; while (!isWorkday(d)) d = new Date(Date.parse(d) - 86400000).toISOString().slice(0, 10); return d; };
const plus = (iso, n) => new Date(Date.parse(iso) + n * 86400000).toISOString().slice(0, 10);

async function world(t) {
  const s = await seedOffer(t);
  assert.equal((await t.admin.post(`/api/offers/${s.offer.id}/confirm`)).status, 200);
  t.sync();
  const project = (await t.admin.get('/api/projects')).data[0];
  const lg = await t.mkUser('logi1', 'logistics');
  const sup = (await lg.post('/api/suppliers', { name: '3D Program' })).data;
  const sup2 = (await lg.post('/api/suppliers', { name: 'Fulco' })).data;
  for (const l of t.db.prepare('SELECT * FROM project_lines WHERE project_id = ? ORDER BY sort, id').all(project.id))
    await lg.patch(`/api/project-lines/${l.id}`, { supplier_id: sup.id, row_version: l.row_version });
  return { s, project, lg, sup, sup2, lines: t.db.prepare('SELECT * FROM project_lines WHERE project_id = ? ORDER BY sort, id').all(project.id) };
}
const order = async (u, pid, sup, items, extra = {}) => {
  const r = await u.post('/api/supplier-orders', { project_id: pid, supplier_id: sup, total_eur: 100, advance_eur: 0, prod_days: 1, transport_days: 3, days_unit: 'working',
    release_condition: 'final_payment', items, ...extra });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  return r.data;
};
const tripOf = (t, oid) => t.db.prepare("SELECT * FROM deliveries WHERE supplier_order_id = ? AND status != 'cancelled' ORDER BY id").all(oid);
const ordersOf = async (u, pid) => (await u.get(`/api/supplier-orders?project_id=${pid}`)).data;

test('L2-71/91/92: one rule of „Забавено / Просрочено“ — ready and waiting for the payment is not late by its ready date; a road delay, a passed deadline and a trip past its arrival are', () => {
  const today = '2026-12-11';
  const terms = (o, ctx = {}) => orderTerms({ days_unit: 'working', prod_days: 2, transport_days: 3, ...o }, { today, ...ctx });
  // ready (confirmed) and held for the final payment, ready date long gone: not late (L2-71)
  const held = { advance_eur: 0, ordered_on: '2026-11-02', ready_confirmed_at: '2026-11-04', release_condition: 'final_payment' };
  const p1 = orderPhase(held, [{ qty: 1 }], [], terms(held), today);
  assert.equal(p1.phase, 'ready_hold');
  assert.equal(p1.late, false, 'goods confirmed ready are not late by their ready date');
  // still in production past its ready date: late
  const prod = { advance_eur: 0, ordered_on: '2026-11-02' };
  assert.equal(orderPhase(prod, [{ qty: 1 }], [], terms(prod), today).late, true);
  // L2-91: a road delay on the way is late until delivered
  const onRoad = { advance_eur: 0, ordered_on: '2026-12-01', ready_confirmed_at: '2026-12-03', release_condition: 'deferred' };
  const road = terms(onRoad, { overrides: [{ id: 1, field: 'expected_arrival', kind: 'road_delay', value: '2026-12-20', reason: 'граница' }], trip_arrival: '2026-12-15', departure_date: '2026-12-10' });
  assert.ok(road.road_delay, 'the terms carry the road delay');
  assert.equal(orderPhase(onRoad, [{ qty: 1 }], [{ status: 'in_transit' }], road, today).late, true, 'a road delay is late');
  // L2-92: the contract's delivery deadline passed while not delivered
  const dl = terms(onRoad, { contract_deadline: '2026-12-10', trip_arrival: '2026-12-09', departure_date: '2026-12-08' });
  assert.equal(orderPhase(onRoad, [{ qty: 1 }], [{ status: 'in_transit' }], dl, today).late, true, 'the deadline passed');
  // a trip on the road past its arrival
  const past = terms(onRoad, { trip_arrival: '2026-12-09', departure_date: '2026-12-04' });
  assert.equal(orderPhase(onRoad, [{ qty: 1 }], [{ status: 'in_transit' }], past, today).late, true, 'on the road past its arrival');
  // delivered is green whatever the dates were
  assert.equal(orderPhase(onRoad, [{ qty: 1, delivered_qty: 1 }], [{ status: 'delivered' }], dl, today).late, false);
});

test('L1-57/58/59/60/64: production runs from the booked advance — the order date is not day 0 while an advance is due; a corrected advance date counts for the phase', async () => {
  const t = await start();
  try {
    const { project, lg, sup, lines } = await world(t);
    const o = await order(lg, project.id, sup.id, [{ project_line_id: lines[0].id, qty: 1 }], { advance_eur: 50, prod_days: 15, ordered_on: '2026-12-01' });
    let row = (await ordersOf(lg, project.id)).find(x => x.id === o.id);
    assert.equal(row.terms.ready_date, null, 'no readiness from the order date while the advance waits');
    assert.ok(row.terms.ready_forecast, 'a rolling forecast instead (Днес + производство)');
    assert.equal(row.phase, 'awaiting_advance');
    assert.equal(row.phase_label, 'Очаква аванс');
    assert.equal(row.late, false, 'no false overdue from the order date');
    // Finance pins the booked-advance date (L1-57): the phase leaves „Очаква аванс“ and the terms run from it
    assert.equal((await t.admin.post(`/api/supplier-orders/${o.id}/advance-date`, { value: '2026-12-02', reason: 'по банково извлечение' })).status, 200);
    row = (await ordersOf(lg, project.id)).find(x => x.id === o.id);
    assert.equal(row.terms.advance_booked_at, '2026-12-02');
    assert.equal(row.terms.ready_date, '2026-12-22', '02.12 + 15 р.д. (decision 7)');
    assert.equal(row.phase, 'in_production');
    // an order that needs no advance runs from its order date
    const free = await order(lg, project.id, sup.id, [{ project_line_id: lines[1].id, qty: 1 }], { advance_eur: 0, prod_days: 15, ordered_on: '2026-12-02' });
    assert.equal((await ordersOf(lg, project.id)).find(x => x.id === free.id).terms.ready_date, '2026-12-22');
  } finally { await t.stop(); }
});

test('L1-14/24, L1-43/45, decision 22: a КС position shows its live order status; a cancelled order holds nothing; the rest is „Не е поръчано“; the supplier change carries the positions', async () => {
  const t = await start();
  try {
    const { project, lg, sup, sup2, lines } = await world(t);
    const proc = async () => (await lg.get(`/api/projects/${project.id}/procurement`)).data.lines;
    const prog = async () => (await lg.get(`/api/projects/${project.id}/logistics-progress`)).data.rows;
    // partly ordered (1 of 2 if qty allows), with an advance due
    const l0 = lines[0], part = Math.max(0.5, Number(l0.qty) / 2);
    const o = await order(lg, project.id, sup.id, [{ project_line_id: l0.id, qty: part }], { advance_eur: 50 });
    let p = (await proc()).find(x => x.id === l0.id);
    assert.equal(p.status, 'awaiting_advance', 'L1-14: the order status, not „Поръчано“');
    assert.match(p.status_label, /^Очаква аванс · не е поръчано: /, 'the unordered rest is said next to it');
    // L1-24: one row per live order + the rest of the partly ordered line as „Не е поръчано“
    let rows = await prog();
    assert.equal(rows.filter(r => r.order_id === o.id).length, 1);
    const rest = rows.find(r => !r.order_id && r.project_line_ids.includes(l0.id));
    assert.ok(rest, 'the unordered remainder has its own row');
    assert.equal(rest.status, 'Не е поръчано');
    assert.equal(rest.lines.find(x => x.project_line_id === l0.id).qty, Number(l0.qty) - part);
    // a cancelled order holds nothing: the position is not ordered again, one row
    const cur = t.db.prepare('SELECT row_version FROM supplier_orders WHERE id = ?').get(o.id);
    assert.equal((await lg.patch(`/api/supplier-orders/${o.id}`, { status: 'cancelled', row_version: cur.row_version })).status, 200);
    rows = await prog();
    assert.equal(rows.filter(r => r.project_line_ids.includes(l0.id)).length, 1, 'no ghost row of the cancelled order');
    assert.equal(rows.find(r => r.project_line_ids.includes(l0.id)).order_id, null);
    assert.equal((await proc()).find(x => x.id === l0.id).status, 'not_ordered');
    // Technical's own order: „Поръчано от Технически“ (L1-14)
    const l1 = lines[1];
    const tech = await order(lg, project.id, sup.id, [{ project_line_id: l1.id, qty: l1.qty }], { owner_dept: 'technical' });
    assert.equal((await proc()).find(x => x.id === l1.id).status_label, 'Поръчано от Технически');
    // decision 22: no manual „Доставена“
    const tv = t.db.prepare('SELECT row_version FROM supplier_orders WHERE id = ?').get(tech.id);
    assert.equal((await lg.patch(`/api/supplier-orders/${tech.id}`, { status: 'delivered', row_version: tv.row_version })).status, 400);
    // L1-43/45: [Смени доставчик ⇄] moves the order's КС positions to the new supplier, with the event Technical follows
    assert.equal((await lg.patch(`/api/supplier-orders/${tech.id}`, { supplier_id: sup2.id, row_version: tv.row_version })).status, 200);
    assert.equal(t.db.prepare('SELECT supplier_id FROM project_lines WHERE id = ?').get(l1.id).supplier_id, sup2.id, 'the position follows its order');
    assert.ok(t.db.prepare("SELECT 1 FROM events WHERE type = 'project_line.supplier_changed' AND entity_id = ?").get(l1.id), 'Technical is told');
    const cal = (await t.admin.get(`/api/projects/${project.id}/calendar`)).data;
    const lane = cal.lanes.find(l => l.key === 'deliveries');
    assert.ok(lane.items.some(i => i.label === 'Fulco' && i.id === `so-${tech.id}`), 'the calendar row carries the new supplier');
    assert.ok(!lane.items.some(i => i.label === '3D Program' && String(i.what || '').includes(l1.description)), 'the old supplier no longer holds that position');
  } finally { await t.stop(); }
});

test('L2-57/68/18/26: the 2nd partial trip carries what of the order has no trip (a position taken out too); the cargo names pallets, size, weight and volume; the carrier column speaks the company', async () => {
  const t = await start();
  try {
    const { project, lg, sup, lines } = await world(t);
    t.db.prepare("UPDATE settings SET value = 'Инфра Концепт' WHERE key = 'company_name'").run();
    await t.admin.patch(`/api/projects/${project.id}`, { courier_office: 'Еконт Младост' });
    const o = await order(lg, project.id, sup.id, lines.slice(0, 2).map(l => ({ project_line_id: l.id, qty: l.qty })), { release_condition: 'deferred' });
    await lg.post(`/api/supplier-orders/${o.id}/ready`, {});
    let [d] = tripOf(t, o.id);
    let v = (await lg.get(`/api/deliveries/${d.id}`)).data;
    assert.equal(v.carrier_text, 'Търси се превоз (Инфра Концепт)');
    assert.deepEqual(v.order_rest, [], 'the whole order is in this trip');
    assert.equal(v.site_defaults.courier_office, 'Еконт Младост');
    // take the 2nd position out of this trip: it has no trip now and the split can carry it
    const keep = v.items[0];
    const r = await lg.patch(`/api/deliveries/${d.id}`, { items: [{ supplier_order_item_id: keep.supplier_order_item_id, qty: keep.qty }], courier_office: 'Спиди център',
      pallets: 2, dimensions: '120×80×150 см', gross_kg: 340, volume_m3: 2.5, freight_eur: 300, freight_with_project: 1, row_version: v.row_version });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    v = r.data;
    assert.equal(v.order_rest.length, 1, 'the position taken out is the rest of the order');
    assert.equal(v.order_rest[0].project_line_id, lines[1].id);
    assert.equal(v.courier_office, 'Спиди център', 'L2-18: typed for this trip');
    assert.equal(t.db.prepare('SELECT courier_office FROM projects WHERE id = ?').get(project.id).courier_office, 'Еконт Младост', 'the object profile is not changed');
    assert.equal(v.freight_text, '(вкл. в доставката)', 'L2-49');
    const second = await lg.post('/api/deliveries', { project_id: project.id, items: v.order_rest.map(i => ({ supplier_order_item_id: i.supplier_order_item_id, qty: i.rest })) });
    assert.equal(second.status, 200, JSON.stringify(second.data));
    assert.equal((await lg.get(`/api/deliveries/${d.id}`)).data.order_rest.length, 0);
    // L2-68: template 2's cargo
    const letter = (await lg.get(`/api/deliveries/${d.id}/letters/2?lang=bg`)).data;
    assert.match(letter.text, /2 палети, размери 120×80×150 см, 340 кг бруто, 2\.5 м³/);
  } finally { await t.stop(); }
});

test('contract PAUSE reaches Logistics: the card shows it; a trip leaves only with an explicit confirmation, kept in the audit', async () => {
  const t = await start();
  try {
    const { project, lg, sup, lines } = await world(t);
    const today = localToday();
    // a working-day contract, signed weeks ago, production long over, the readiness letter required and not in
    assert.equal((await t.admin.patch(`/api/projects/${project.id}/contract`, { days_unit: 'working', subject_kind: 'supply_install', prod_delivery_days: 5,
      internal_prod_days: 2, install_days: 3, final_payment_days: 14, readiness_letter_required: 1 })).status, 200);
    for (const x of ['submit', 'approve']) assert.equal((await t.admin.post(`/api/projects/${project.id}/contract/${x}`, { advance_pct: 0 })).status, 200);
    // signing itself needs the two-sided contract in Section А (not under test here) — the contract is put in its signed state
    t.db.prepare("UPDATE contracts SET status = 'signed', signed_on = ? WHERE project_id = ?").run(addWorkdays(lastWorkdayUpTo(today), -20), project.id);
    t.sync();
    const o = await order(lg, project.id, sup.id, [{ project_line_id: lines[0].id, qty: lines[0].qty }], { release_condition: 'deferred' });
    await lg.post(`/api/supplier-orders/${o.id}/ready`, {});
    const [d] = tripOf(t, o.id);
    const v = (await lg.get(`/api/deliveries/${d.id}`)).data;
    assert.ok(v.contract.pause, 'the card carries the PAUSE');
    assert.deepEqual(v.contract.pause.reasons, ['readiness']);
    const body = { carrier: 'Спедитор ООД', freight_eur: 100, departure_date: lastWorkdayUpTo(today), row_version: v.row_version };
    const stop = await lg.patch(`/api/deliveries/${d.id}`, body);
    assert.equal(stop.status, 409, 'no silent departure during the PAUSE');
    assert.equal(stop.data.needs_confirm, 'pause');
    assert.equal(t.db.prepare('SELECT status FROM deliveries WHERE id = ?').get(d.id).status, 'planned');
    const go = await lg.patch(`/api/deliveries/${d.id}`, { ...body, confirm_pause: true });
    assert.equal(go.status, 200, JSON.stringify(go.data));
    assert.equal(go.data.status, 'in_transit');
    const a = t.db.prepare("SELECT after FROM audit_log WHERE entity_type = 'delivery' AND entity_id = ? ORDER BY id DESC LIMIT 1").get(d.id);
    assert.match(a.after, /pause_confirmed/, 'the confirmation is in the audit');
  } finally { await t.stop(); }
});

test('L2-71/93, L1-36, L2-73, C34-63: counters, list and calendar read one state; a supplier is not green while part of its goods is unordered; a hand-typed trip past its date is red', async () => {
  const t = await start();
  try {
    const { project, lg, sup, lines } = await world(t);
    const today = localToday();
    // a manual warehouse trip planned for last week and never sent
    const prod = t.db.prepare('SELECT id FROM products LIMIT 1').get();
    const man = await lg.post('/api/deliveries', { project_id: project.id, kind: 'to_site', planned_date: plus(today, -7), items: [{ product_id: prod.id, qty: 1 }] });
    assert.equal(man.status, 200, JSON.stringify(man.data));
    assert.equal(man.data.status_key, 'late', 'past its planned date');
    const port = (await lg.get('/api/logistics')).data;
    assert.equal(port.projects.find(p => p.id === project.id).deliveries.late, 1, 'the portfolio counts it as late');
    assert.equal(port.totals.late, 1);
    // one supplier: one position ordered in full and delivered, another still unordered
    const o = await order(lg, project.id, sup.id, [{ project_line_id: lines[0].id, qty: lines[0].qty }], { release_condition: 'deferred' });
    await lg.post(`/api/supplier-orders/${o.id}/ready`, {});
    let [d] = tripOf(t, o.id);
    const dep = lastWorkdayUpTo(today);
    let r = await lg.patch(`/api/deliveries/${d.id}`, { carrier: 'X', freight_eur: 10, departure_date: dep, row_version: d.row_version });
    r = await lg.patch(`/api/deliveries/${d.id}`, { delivered_on: dep, row_version: r.data.row_version });
    assert.equal(r.data.status, 'delivered');
    t.sync();
    const lane = (await t.admin.get(`/api/projects/${project.id}/calendar`)).data.lanes.find(l => l.key === 'deliveries');
    const so = lane.items.find(i => i.id === `so-${o.id}`);
    assert.equal(so.state, 'done', 'the order itself is delivered');
    assert.ok(lane.items.some(i => i.id.endsWith('-rest') && i.phase === 'not_ordered'), 'L2-73: the unordered rest of the supplier is its own grey row');
    assert.equal(lane.counter, '0/1', 'L1-36: the supplier is not counted delivered while part of its goods is unordered');
    assert.ok(!lane.items.some(i => i.id === `dl-${d.id}`), 'L2-93: the order trip lives in its supplier row');
    const mp = lane.items.find(i => i.id === `dl-${man.data.id}`);
    assert.equal(mp.state, 'late', 'the hand-typed trip in the calendar is red like in the list');
    // L2-88: the montage of the delivered position can start
    const s = scheduleStatus(t.db, project.id, today).find(x => x.project_line_id === lines[0].id);
    assert.ok(s, 'the position has its activity in the linear schedule');
    assert.equal(s.goods_on_site, true, 'its goods are on site');
  } finally { await t.stop(); }
});

test('review wf_406a3f68 (L0/L1/L7): a not-departed order trip is not red from a passed formula date; the counter counts the suppliers the lane shows; a part order delivered in full puts its goods on site', async () => {
  const t = await start();
  try {
    const { project, lg, sup, sup2, lines } = await world(t);
    const today = localToday();
    // L0: ordered a month ago, ready (released later), its formula arrival long passed — the order is „Търси се превоз“, its trip too
    const o = await order(lg, project.id, sup.id, [{ project_line_id: lines[0].id, qty: lines[0].qty }], { release_condition: 'deferred', ordered_on: plus(today, -30) });
    await lg.post(`/api/supplier-orders/${o.id}/ready`, {});
    const [d] = tripOf(t, o.id);
    const st = (await lg.get(`/api/deliveries/${d.id}`)).data;
    assert.equal(st.status_key, 'seeking_transport', 'L2-93: no false „Забавено“ before the trip leaves');
    assert.equal((await ordersOf(lg, project.id)).find(x => x.id === o.id).late, false, 'the order agrees');
    // L1: a line with no line supplier („Без доставчик“) ordered from „3D Program“ — its group shows nothing and is no
    // supplier of the lane
    t.db.prepare('UPDATE project_lines SET supplier_id = NULL WHERE id = ?').run(lines[1].id);
    // L7 (decision 26): a part order of the position, delivered in full
    const half = Math.max(1, Math.floor(Number(lines[1].qty) / 2));
    const o2 = await order(lg, project.id, sup.id, [{ project_line_id: lines[1].id, qty: half }], { release_condition: 'deferred' });
    await lg.post(`/api/supplier-orders/${o2.id}/ready`, {});
    let [d2] = tripOf(t, o2.id);
    const dep = lastWorkdayUpTo(today);
    let r = await lg.patch(`/api/deliveries/${d2.id}`, { carrier: 'X', freight_eur: 10, departure_date: dep, row_version: d2.row_version });
    r = await lg.patch(`/api/deliveries/${d2.id}`, { delivered_on: dep, row_version: r.data.row_version });
    assert.equal(r.data.status, 'delivered', JSON.stringify(r.data));
    t.sync();
    const lane = (await t.admin.get(`/api/projects/${project.id}/calendar`)).data.lanes.find(l => l.key === 'deliveries');
    assert.match(lane.counter, /^\d+\/1$/, 'one supplier shows in the lane — the counter can reach it');
    const s = scheduleStatus(t.db, project.id, today).find(x => x.project_line_id === lines[1].id);
    assert.equal(s.goods_on_site, true, 'the order is on site in full');
  } finally { await t.stop(); }
});

test('review wf_406a3f68 (L2): a PAUSE that has not begun yet holds no trip', async () => {
  const t = await start();
  try {
    const { project, lg, sup, lines } = await world(t);
    const today = localToday();
    assert.equal((await t.admin.patch(`/api/projects/${project.id}/contract`, { days_unit: 'working', subject_kind: 'supply_install', prod_delivery_days: 30,
      internal_prod_days: 20, install_days: 3, final_payment_days: 14, readiness_letter_required: 1 })).status, 200);
    for (const x of ['submit', 'approve']) assert.equal((await t.admin.post(`/api/projects/${project.id}/contract/${x}`, { advance_pct: 0 })).status, 200);
    // signed today: the internal production runs 20 working days, the PAUSE for the readiness letter starts after it
    t.db.prepare("UPDATE contracts SET status = 'signed', signed_on = ? WHERE project_id = ?").run(lastWorkdayUpTo(today), project.id);
    t.sync();
    const o = await order(lg, project.id, sup.id, [{ project_line_id: lines[0].id, qty: lines[0].qty }], { release_condition: 'deferred' });
    await lg.post(`/api/supplier-orders/${o.id}/ready`, {});
    const [d] = tripOf(t, o.id);
    const v = (await lg.get(`/api/deliveries/${d.id}`)).data;
    assert.equal(v.contract.pause, null, 'not begun — not on the card');
    const go = await lg.patch(`/api/deliveries/${d.id}`, { carrier: 'Спедитор ООД', freight_eur: 100, departure_date: lastWorkdayUpTo(today), row_version: v.row_version });
    assert.equal(go.status, 200, JSON.stringify(go.data));
    assert.equal(go.data.status, 'in_transit', 'no confirmation asked before the PAUSE begins');
  } finally { await t.stop(); }
});

test('L1-73 / decision 23: the interim letter names the stage; Finance opens the contract, Logistics its order', async () => {
  const t = await start();
  try {
    const { project, lg, sup, lines } = await world(t);
    // a contract with an interim stage
    assert.equal((await t.admin.patch(`/api/projects/${project.id}/contract`, { days_unit: 'working', subject_kind: 'supply_install', prod_delivery_days: 20,
      internal_prod_days: 17, install_days: 5, final_payment_days: 14 })).status, 200);
    const st = await t.admin.put(`/api/projects/${project.id}/contract/payments`, { kind: 'interim', pct: 30 });
    assert.equal(st.status, 200, JSON.stringify(st.data));
    const inter = st.data.payments.find(p => p.kind === 'interim');
    assert.ok(inter, 'the contract has an interim stage');
    // L3: signed (no advance: the term runs from the signing date in Section А), so the engine works the interim due date
    // out — the letter names it
    for (const x of ['submit', 'approve']) assert.equal((await t.admin.post(`/api/projects/${project.id}/contract/${x}`, { advance_pct: 0 })).status, 200, x);
    const cid = t.db.prepare('SELECT id FROM contracts WHERE project_id = ?').get(project.id).id;
    await addSignedContractEvidence(t, project.id, cid, lastWorkdayUpTo(plus(localToday(), -40)));
    const sg = await t.admin.post(`/api/projects/${project.id}/contract/sign`, {});
    assert.equal(sg.status, 200, JSON.stringify(sg.data));
    t.sync();
    const due = (await t.admin.get(`/api/projects/${project.id}/contract`)).data.payments.find(p => p.kind === 'interim').due?.value;
    assert.match(String(due), /^\d{4}-\d{2}-\d{2}$/, 'the engine has the interim due date');
    const o = await order(lg, project.id, sup.id, [{ project_line_id: lines[0].id, qty: lines[0].qty }], { advance_eur: 0, prod_days: 3, ordered_on: plus(localToday(), -30) });
    sweepReminders(t.db, localToday());
    const ns = t.db.prepare("SELECT department, link, body FROM notifications WHERE ref_type = 'supplier_order' AND ref_id = ? AND title LIKE 'Изпрати писмо за междинно плащане%'").all(o.id);
    const fin = ns.find(n => n.department === 'accounting'), log = ns.find(n => n.department === 'logistics');
    assert.ok(fin && log, 'both departments are told');
    assert.match(fin.link, /^\/contracts\/\d+$/);
    assert.equal(log.link, `/logistics?tab=orders&focus=${o.id}`, 'Logistics opens what it can open');
    assert.match(fin.body, /„Междинно плащане[^“]*“ — [\d\s.,]+ € с ДДС/, 'the stage, its amount');
    assert.ok(fin.body.includes(`падеж ${due}`), 'review wf_406a3f68 (L3): the due date zone 3 shows');
    // L8: an order whose letter went out before the Logistics copy had its own kind (to both departments) gets no second copy
    const o2 = await order(lg, project.id, sup.id, [{ project_line_id: lines[1].id, qty: lines[1].qty }], { advance_eur: 0, prod_days: 3, ordered_on: plus(localToday(), -30) });
    t.db.prepare("INSERT INTO reminders_log(entity_type, entity_id, kind, bucket, notified) VALUES ('supplier_order', ?, 'interim_payment_letter', 0, '{}')").run(o2.id);
    sweepReminders(t.db, localToday());
    assert.equal(t.db.prepare("SELECT COUNT(*) n FROM notifications WHERE ref_type = 'supplier_order' AND ref_id = ? AND title LIKE 'Изпрати писмо за междинно плащане%'").get(o2.id).n, 0,
      'no duplicate letter after the deploy');
  } finally { await t.stop(); }
});

const r2 = n => Math.round((n + Number.EPSILON) * 100) / 100;
const vatInside = amount => r2(amount * 20 / 120);

const must = (r, what) => {
  if (!r || r.status >= 400) throw new Error(`${what}: HTTP ${r?.status} ${JSON.stringify(r?.data)}`);
  return r.data;
};

export async function seedExample(t) {
  const a = t.admin;
  const exec = 'Спешно изпълнение до началото на февруари. Ограничен достъп за камион в часовете 08:00–10:00 ч. Предварително съгласуване с общината.';
  const special = 'Обещан от управителя безплатен монтаж на 1 бр. информационна табела и 1 кофа за отпадъци извън основната КС.';
  const subject = 'Доставка и монтаж на детски съоръжения и настилка на обект: Детска площадка Театрална';

  const cust = must(await a.post('/api/customers', { name: 'Театрална Пример ООД', contact_person: 'Иван Иванов', phone: '0888', email: 'i@example.bg', address: 'София' }), 'customer');
  const offer = must(await a.post('/api/offers', { customer_id: cust.id, title: 'Детска площадка Театрална', site_address: 'Детска площадка Театрална' }), 'offer');
  must(await a.put(`/api/offers/${offer.id}`, { discount_pct: 0, lines: [
    { code: 'Поз. 1', description: 'Мини пчела M01', unit: 'бр.', qty: 1, unit_price: 5282.00, unit_cost: 0, planned_days: 3 },
    { code: 'Поз. 2', description: 'Cosmo Ракета', unit: 'бр.', qty: 1, unit_price: 13205.02, unit_cost: 0, planned_days: 10 },
    { code: 'Поз. 3', description: 'Настилка', unit: 'бр.', qty: 1, unit_price: 7923.00, unit_cost: 0, planned_days: 14 }] }), 'offer lines');
  must(await a.post(`/api/offers/${offer.id}/confirm`), 'confirm offer');
  t.sync();

  const pid = t.db.prepare('SELECT MAX(id) i FROM projects').get().i;
  must(await a.patch(`/api/projects/${pid}`, { execution_notes: exec }), 'execution notes');
  must(await a.patch(`/api/projects/${pid}/contract`, {
    days_unit: 'working', subject_kind: 'supply_install', prod_delivery_days: 20, internal_prod_days: 17, internal_delivery_days: 3,
    install_days: 19, final_payment_days: 14, readiness_letter_required: 1, subject_text: subject, special_terms: special }), 'contract terms');
  for (const x of ['submit', 'approve']) must(await a.post(`/api/projects/${pid}/contract/${x}`, { advance_pct: 50 }), `contract ${x}`);
  must(await a.post(`/api/projects/${pid}/contract/sign`, { signed_on: '2026-11-28', install_start: '2027-01-06', install_deadline: '2027-02-01' }), 'sign contract');
  t.sync();

  let c = must(await a.get(`/api/projects/${pid}/contract`), 'contract after signing');
  for (const [kind, note] of [['advance', 'По банка'], ['interim', '2 транша (21.12 и 29.12)'], ['final', 'След ППП монтаж']]) {
    const m = c.payments.find(x => x.kind === kind);
    must(await a.put(`/api/projects/${pid}/contract/payments`, { id: m.id, note }), `stage note ${kind}`);
  }

  c = must(await a.get(`/api/projects/${pid}/contract`), 'contract with notes');
  const adv = c.payments.find(x => x.kind === 'advance'), inter = c.payments.find(x => x.kind === 'interim');
  const advPf = t.db.prepare("SELECT * FROM proformas WHERE project_id = ? AND kind = 'advance' ORDER BY id DESC LIMIT 1").get(pid);
  must(await a.post(`/api/proformas/${advPf.id}/sent`, { sent_at: '2026-11-28' }), 'advance proforma sent');
  must(await a.post(`/api/projects/${pid}/payments`, { contract_payment_id: adv.id, amount: adv.gross, tx_date: '2026-12-01', separate: true }), 'advance payment');

  const intPf = must(await a.post('/api/proformas', { project_id: pid, kind: 'interim', amount: inter.net, issued_on: '2026-12-18' }), 'interim proforma');
  t.db.prepare("UPDATE proformas SET sent_at = '2026-12-18' WHERE id = ?").run(intPf.id);

  const customer = t.db.prepare('SELECT cu.name FROM projects p JOIN customers cu ON cu.id = p.customer_id WHERE p.id = ?').get(pid).name;
  const insTx = t.db.prepare(`INSERT INTO transactions(code, uid, project_id, direction, category, amount, status, tx_date, counterparty, document_ref, proforma_id, note, tx_kind, method, has_vat, vat_amount, contract_payment_id)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  const payment = (uid, amount, date, stage, pf, note = null) => insTx.run(`TX-EX-${uid}`, `ex-${uid}`, pid, 'in', stage.kind, r2(amount), 'paid', date, customer, pf?.code || null, pf?.id ?? null, note, 'bank_in', 'bank', 1, vatInside(amount), stage.id);
  payment('int-1', 5000.00, '2026-12-21', inter, intPf);
  payment('int-2', r2(inter.gross - 5000.00), '2026-12-29', inter, intPf);

  const invoice = (code, date, amount, pf) => insTx.run(`TX-EX-${code}`, `ex-${code}`, pid, 'in', 'Фактура към клиент', r2(amount), 'committed', date, customer, code, pf.id, null, 'client', null, 0, null, null);
  invoice('Ф-ра 100045', '2026-12-01', adv.gross, advPf);
  invoice('Ф-ра 100089', '2026-12-29', inter.gross, intPf);

  const cid = t.db.prepare('SELECT id FROM contracts WHERE project_id = ?').get(pid).id;
  t.db.prepare('UPDATE contracts SET code = ? WHERE id = ?').run('CTR-2026-005', cid);
  t.db.prepare(`INSERT INTO document_facts(entity_type, entity_id, fact, value, status, decided_at) VALUES ('contract', ?, 'readiness_date', '2026-12-30', 'confirmed', datetime('now'))`).run(cid);
  // the bilaterally signed contract is back in Section А: zone 4's „Подписан 28.11“ comes from it (spec ч.5 т.1, C34-46)
  t.db.prepare(`INSERT INTO document_facts(entity_type, entity_id, fact, value, status, decided_at) VALUES ('contract', ?, 'signed_date', '2026-11-28', 'confirmed', datetime('now'))`).run(cid);

  const lines = t.db.prepare('SELECT * FROM project_lines WHERE project_id = ? AND removed = 0 ORDER BY sort, id').all(pid);
  must(await a.post(`/api/projects/${pid}/progress`, { project_line_id: lines[0].id, qty: 1, work_date: '2027-01-08', uid: 'ex-progress-1' }), 'progress line 1');
  must(await a.post(`/api/projects/${pid}/progress`, { project_line_id: lines[1].id, qty: 0.5, work_date: '2027-01-15', uid: 'ex-progress-2' }), 'progress line 2');

  const sched = t.db.prepare('SELECT * FROM schedule_items WHERE project_id = ? ORDER BY sort, id').all(pid);
  const dates = [['2027-01-06', '2027-01-08'], ['2027-01-11', '2027-01-20'], ['2027-01-21', '2027-02-03']];
  for (let i = 0; i < 3; i++) {
    const fresh = t.db.prepare('SELECT row_version FROM schedule_items WHERE id = ?').get(sched[i].id).row_version;
    must(await a.patch(`/api/schedule-items/${sched[i].id}`, { start_date: dates[i][0], end_date: dates[i][1], row_version: fresh }), `schedule ${i + 1}`);
  }

  const soIns = t.db.prepare(`INSERT INTO supplier_orders(code, project_id, project_line_id, supplier, total_eur, prod_days, transport_days, status, ordered_on)
    VALUES (?,?,?,?,?,?,?,?,?)`);
  const soiIns = t.db.prepare('INSERT INTO supplier_order_items(order_id, project_line_id, qty) VALUES (?,?,?)');
  const dlIns = t.db.prepare(`INSERT INTO deliveries(code, project_id, supplier_order_id, planned_date, status, delivered_on, expected_arrival, origin)
    VALUES (?,?,?,?,?,?,?, 'supplier_order')`);
  const diIns = t.db.prepare('INSERT INTO delivery_items(delivery_id, supplier_order_item_id, project_line_id, qty) VALUES (?,?,?,?)');
  const supplierOrder = (code, supplier, lineIndex, status, orderedOn, prodDays, transportDays, deliveryStatus, deliveredOn) => {
    const oid = Number(soIns.run(code, pid, lines[lineIndex].id, supplier, 1000, prodDays, transportDays, status, orderedOn).lastInsertRowid);
    const itemId = Number(soiIns.run(oid, lines[lineIndex].id, 1).lastInsertRowid);
    const did = Number(dlIns.run(`DL-${code}`, pid, oid, deliveredOn || '2027-01-06', deliveryStatus, deliveredOn, deliveredOn || '2027-01-06').lastInsertRowid);
    diIns.run(did, itemId, lines[lineIndex].id, 1);
    return oid;
  };
  supplierOrder('SO-EX-1', '„Хъс“ ООД', 0, 'delivered', '2026-12-02', 20, 0, 'delivered', '2027-01-04');
  supplierOrder('SO-EX-2', '„Евронастилки“ ЕООД', 2, 'delivered', '2026-12-05', 18, 0, 'delivered', '2027-01-04');
  supplierOrder('SO-EX-3', '„Парк Дизайн“ АД', 1, 'ordered', '2026-12-10', 20, 7, 'in_transit', null);

  t.sync();
  return { pid, contractId: cid };
}

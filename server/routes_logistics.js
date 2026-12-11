// Логистика: доставки до обект с артикели, техника (активи) и разпределението й по обекти, портфолио и обеден изглед.
import { tx, nextCode } from './db.js';
import { HttpError, bad, need, can, canSeeProject, hideForeignProject, audit, record, updateRow, emit, notify, onNotify, setting, setOverride } from './core.js';
import { withLinks } from './links.js';
import { fulfilRequest } from './routes_warehouse.js';
import { h, pick, num, reqStr, reqDate } from './app.js';
import { registerEditor } from './editors.js';
import { supplierOrderPhase, ORDER_PHASE_LABELS, lineTransportDue, workCalendar } from './calc.js';
import { localToday, milestones } from './payments.js';
import { orderDeadlineOf, confirmedFact, termsFor } from './terms.js';
import { deliveryState } from './delivery_state.js';
import { shiftMontagePlan } from './montage_shift.js';

const DELIVERY_KINDS = ['to_site', 'return', 'other'];
const DELIVERY_STATUSES = ['planned', 'in_transit', 'delivered', 'cancelled'];
const DELIVERY_FLOW = { planned: ['in_transit', 'cancelled'], in_transit: ['delivered', 'cancelled'], delivered: [], cancelled: [] };
const TRANSPORT_BY = ['logistics', 'supplier'];
const plusDays = (iso, n) => new Date(Date.parse(iso + 'T00:00:00Z') + Math.round(Number(n)) * 86400000).toISOString().slice(0, 10);
const ASSET_STATUSES = ['available', 'in_use', 'maintenance', 'retired'];
const ALLOC_STATUSES = ['planned', 'active', 'completed', 'cancelled'];
const LIVE_ALLOC = "('planned','active')";

export default function mountLogistics(app, db) {
  const project = id => db.prepare('SELECT * FROM projects WHERE id = ?').get(id);
  const needLog = (req, pid = null, action = 'read') => {
    need(req.user, 'logistics', action);
    if (pid != null) {
      if (!project(pid)) throw new HttpError(404, 'Обектът не е намерен');
      if (!canSeeProject(db, req.user, pid)) throw new HttpError(403, 'Нямате достъп до този обект');
    }
  };
  const optPid = (req, v) => { const pid = v == null || v === '' ? null : Number(v); if (pid != null) needLog(req, pid); return pid; };

  // ---- доставчици и количествена сметка (DESIGN §7.1): производител, отговорник и броячът са един запис, броячът се извежда всеки път
  const ownerLabel = owner => owner === 'technical' ? 'Технически р-л' : 'Логистика';
  const procurementSql = `SELECT l.*, pr.supplier AS product_supplier, COALESCE(ls.name, ps.name) AS supplier_name, COALESCE(l.supplier_id, ps.id) AS supplier_ref_id,
      COALESCE((SELECT SUM(i.qty) FROM supplier_order_items i JOIN supplier_orders o ON o.id = i.order_id WHERE i.project_line_id = l.id AND o.status != 'cancelled'), 0) AS ordered_now
    FROM project_lines l LEFT JOIN products pr ON pr.id = l.product_id
    LEFT JOIN suppliers ls ON ls.id = l.supplier_id LEFT JOIN suppliers ps ON ps.id IS NULL OR LOWER(ps.name) = LOWER(pr.supplier)
    WHERE l.project_id = ? AND l.removed = 0 ORDER BY l.sort, l.id`;
  // L1-14: a position with a live order shows that order's status from the one machine of 7 (the least advanced of its
  // orders, red when any of them is late, „Поръчано от Технически“ for Technical's own order); „Не е поръчано“ only while
  // no live order holds it, and the unordered rest of a partly ordered position is said next to it
  const PHASE_RANK = ['awaiting_advance', 'in_production', 'ready_hold', 'seeking_transport', 'in_transit', 'delivered'];
  const lineStatus = (r, remaining, today = localToday()) => {
    const phases = db.prepare(`SELECT DISTINCT o.* FROM supplier_orders o JOIN supplier_order_items i ON i.order_id = o.id
      WHERE i.project_line_id = ? AND o.status != 'cancelled' ORDER BY o.id`).all(r.id).map(o => supplierOrderPhase(db, o, today).ph);
    if (!phases.length) return { status: 'not_ordered', status_label: ORDER_PHASE_LABELS.not_ordered, late: false };
    const least = phases.reduce((a, b) => PHASE_RANK.indexOf(b.phase) < PHASE_RANK.indexOf(a.phase) ? b : a);
    const late = phases.find(p => p.late) || null, shown = late || least;
    const rest = remaining > 1e-9 ? ` · не е поръчано: ${Number(remaining.toFixed(3))}` : '';
    return { status: late ? 'late' : least.phase, status_label: shown.label + rest, late: !!late };
  };
  const lineOut = r => {
    const remaining = Math.max(0, (r.qty || 0) - (r.ordered_now || 0));
    return { ...r, supplier_id: r.supplier_ref_id ?? null, order_owner_label: ownerLabel(r.order_owner),
      counter: { contracted: r.qty, ordered: r.ordered_now || 0, remaining }, ...lineStatus(r, remaining),
      ordered_now: undefined, supplier_ref_id: undefined, product_supplier: undefined };
  };

  // the register is read by Logistics and by the catalogue (a product names its producer from it, decision 14)
  app.get('/api/suppliers', h(req => {
    if (!can(req.user, 'catalog')) need(req.user, 'logistics');
    return db.prepare(`SELECT * FROM suppliers${req.query.all ? '' : ' WHERE active = 1'} ORDER BY active DESC, name`).all();
  }));
  // L1-08/10: the register is kept in Logistics → Доставчици; a rename reaches the open orders and the products that name it
  app.patch('/api/suppliers/:id', h(req => tx(db, () => {
    need(req.user, 'logistics', 'write');
    const cur = db.prepare('SELECT * FROM suppliers WHERE id = ?').get(Number(req.params.id));
    if (!cur) throw new HttpError(404, 'Няма такъв доставчик');
    const b = req.body || {}, f = {};
    if (b.name !== undefined) {
      f.name = reqStr(b.name, 'Доставчик');
      if (db.prepare('SELECT 1 FROM suppliers WHERE LOWER(name) = LOWER(?) AND id != ?').get(f.name, cur.id)) throw bad('Доставчик с това име вече има');
    }
    for (const k of ['country', 'city', 'address', 'contact', 'email', 'phone']) if (b[k] !== undefined) f[k] = b[k] ? String(b[k]).trim() : null;
    if (b.lang !== undefined) f.lang = b.lang === 'en' ? 'en' : 'bg';
    if (b.active !== undefined) f.active = b.active ? 1 : 0;
    updateRow(db, 'suppliers', cur.id, f, b.row_version);
    if (f.name && f.name !== cur.name) {
      db.prepare("UPDATE supplier_orders SET supplier = ? WHERE supplier_id = ? AND status NOT IN ('delivered', 'cancelled')").run(f.name, cur.id);
      db.prepare('UPDATE products SET supplier = ? WHERE supplier_id = ?').run(f.name, cur.id);
    }
    record(db, req.user, { type: 'supplier.updated', entity_type: 'supplier', entity_id: cur.id, action: 'update', before: pick(cur, Object.keys(f)), after: f, module: 'logistics' });
    return db.prepare('SELECT * FROM suppliers WHERE id = ?').get(cur.id);
  })));
  /** L1-16: „Транспорт от Логистика“ ticked → a Logistics task „Организирай транспорт“ due on the order's readiness date
   *  (undated while the position has no order or the advance waits; the reminder sweep keeps the date current). */
  const transportTask = (line, on) => {
    const key = `transport:${line.id}`, open = db.prepare("SELECT * FROM tasks WHERE dedupe_key = ?").get(key);
    if (!on) {
      if (open?.status === 'open') db.prepare("UPDATE tasks SET status = 'done', done_at = datetime('now'), description = COALESCE(description, '') || ' — отметката е махната: транспортът не е от Логистика.' WHERE id = ?").run(open.id);
      return;
    }
    const { order, ready } = lineTransportDue(db, line.id, localToday());
    const title = `Организирай транспорт: ${line.code ? line.code + ' — ' : ''}${line.description}`;
    const desc = order ? `Поръчка ${order.code} към ${order.supplier}; готовност ${ready || 'още няма (чака аванс)'}.` : 'Транспортът е от Логистика, но позицията още няма поръчка към доставчик.';
    if (open) db.prepare("UPDATE tasks SET status = 'open', done_at = NULL, title = ?, description = ?, due_date = ? WHERE id = ?").run(title, desc, ready, open.id);
    else db.prepare('INSERT INTO tasks(code, project_id, title, description, assignee_dept, due_date, priority, dedupe_key) VALUES (?,?,?,?,?,?,?,?)')
      .run(nextCode(db, 'TSK'), line.project_id, title, desc, 'logistics', ready, 'normal', key);
  };
  app.post('/api/suppliers', h(req => tx(db, () => {
    need(req.user, 'logistics', 'write');
    const b = req.body || {}, name = reqStr(b.name, 'Доставчик');
    if (db.prepare('SELECT 1 FROM suppliers WHERE LOWER(name) = LOWER(?)').get(name)) throw bad('Доставчик с това име вече има');
    const id = Number(db.prepare('INSERT INTO suppliers(name, country, city, address, contact, email, phone, lang) VALUES (?,?,?,?,?,?,?,?)')
      .run(name, b.country || null, b.city || null, b.address || null, b.contact || null, b.email || null, b.phone || null, b.lang === 'en' ? 'en' : 'bg').lastInsertRowid);
    record(db, req.user, { type: 'supplier.created', entity_type: 'supplier', entity_id: id, action: 'create', after: { name }, module: 'logistics' });
    return db.prepare('SELECT * FROM suppliers WHERE id = ?').get(id);
  })));

  app.get('/api/projects/:pid/procurement', h(req => {
    needLog(req, Number(req.params.pid));
    const rows = db.prepare(procurementSql).all(Number(req.params.pid)).map(lineOut);
    return { project: pick(project(req.params.pid), ['id', 'code', 'name']), lines: rows,
      suppliers: db.prepare('SELECT id, name, country, city, address, contact, email, phone, lang FROM suppliers WHERE active = 1 ORDER BY name').all() };
  }));
  app.patch('/api/project-lines/:id', h(req => tx(db, () => {
    need(req.user, 'logistics', 'write');
    const cur = db.prepare('SELECT * FROM project_lines WHERE id = ?').get(Number(req.params.id));
    if (!cur) throw new HttpError(404, 'Няма такъв ред от количествената сметка');
    needLog(req, cur.project_id, 'write');
    const b = req.body || {}, f = {};
    if (b.supplier_id !== undefined) {
      f.supplier_id = b.supplier_id == null || b.supplier_id === '' ? null : Number(b.supplier_id);
      if (f.supplier_id != null && !db.prepare('SELECT 1 FROM suppliers WHERE id = ? AND active = 1').get(f.supplier_id)) throw bad('Няма такъв доставчик');
    }
    if (b.order_owner !== undefined) {
      if (!['logistics', 'technical'].includes(b.order_owner)) throw bad('Отговорникът е Логистика или Технически р-л');
      f.order_owner = b.order_owner;
    }
    if (b.transport_by_logistics !== undefined) f.transport_by_logistics = b.transport_by_logistics ? 1 : 0;
    // L1-12: a position ordered in full keeps its supplier here — the order carries it and is changed there („Смени доставчик“)
    if (f.supplier_id !== undefined && f.supplier_id !== cur.supplier_id) {
      const ordered = db.prepare(`SELECT COALESCE(SUM(i.qty), 0) q FROM supplier_order_items i JOIN supplier_orders o ON o.id = i.order_id
        WHERE i.project_line_id = ? AND o.status != 'cancelled'`).get(cur.id).q || 0;
      if (ordered > 0 && ordered >= (cur.qty || 0) - 1e-9) throw bad('Позицията е поръчана изцяло — доставчикът се сменя в поръчката (Логистика → Поръчки → „Смени доставчик“)');
    }
    updateRow(db, 'project_lines', cur.id, f, b.row_version);
    if (f.transport_by_logistics !== undefined && f.transport_by_logistics !== cur.transport_by_logistics) transportTask(cur, f.transport_by_logistics === 1);
    const auditId = audit(db, req.user, { project_id: cur.project_id, entity_type: 'project_line', entity_id: cur.id, action: 'update', before: pick(cur, Object.keys(f)), after: f, module: 'logistics' });
    if (f.supplier_id !== undefined && f.supplier_id !== cur.supplier_id)
      emit(db, req.user, { type: 'project_line.supplier_changed', origin: 'logistics', project_id: cur.project_id, entity_type: 'project_line', entity_id: cur.id,
        dedupe_key: `project_line.supplier_changed:${cur.id}:${auditId}`, prev: { supplier_id: cur.supplier_id }, next: { supplier_id: f.supplier_id }, affected: ['technical'] });
    const row = db.prepare(procurementSql.replace('l.project_id = ?', 'l.id = ?')).get(cur.id);
    return lineOut(row);
  })));

  const delivView = `SELECT d.*, p.code AS project_code, p.name AS project_name, c.name AS customer_name,
      v.code AS vehicle_code, v.name AS vehicle_name, v.plate AS vehicle_plate, u.full_name AS created_by_name,
      so.code AS supplier_order_code, so.supplier AS supplier_order_supplier, so.specifics AS supplier_order_specifics,
      (SELECT COUNT(*) FROM delivery_items i WHERE i.delivery_id = d.id) AS items_count,
      (SELECT COALESCE(SUM(i.qty), 0) FROM delivery_items i WHERE i.delivery_id = d.id) AS items_qty,
      (SELECT GROUP_CONCAT(COALESCE(pr.name, l.description, 'позиция') || ' ×' || (CASE WHEN i.qty = CAST(i.qty AS INTEGER) THEN CAST(CAST(i.qty AS INTEGER) AS TEXT) ELSE CAST(i.qty AS TEXT) END), char(10))
        FROM delivery_items i LEFT JOIN products pr ON pr.id = i.product_id
        LEFT JOIN project_lines l ON l.id = i.project_line_id WHERE i.delivery_id = d.id) AS items_summary
    FROM deliveries d JOIN projects p ON p.id = d.project_id JOIN customers c ON c.id = p.customer_id
    LEFT JOIN supplier_orders so ON so.id = d.supplier_order_id
    LEFT JOIN assets v ON v.id = d.vehicle_asset_id LEFT JOIN users u ON u.id = d.created_by`;
  const allocView = `SELECT a.*, s.code AS asset_code, s.name AS asset_name, s.kind AS asset_kind, s.plate AS asset_plate,
      p.code AS project_code, p.name AS project_name, u.full_name AS created_by_name
    FROM asset_allocations a JOIN assets s ON s.id = a.asset_id JOIN projects p ON p.id = a.project_id LEFT JOIN users u ON u.id = a.created_by`;
  const assetView = `SELECT s.*,
      (SELECT p.code || ' — ' || p.name FROM asset_allocations a JOIN projects p ON p.id = a.project_id
        WHERE a.asset_id = s.id AND a.status IN ${LIVE_ALLOC} ORDER BY a.id DESC LIMIT 1) AS allocated_project,
      (SELECT a.project_id FROM asset_allocations a JOIN projects p ON p.id = a.project_id
        WHERE a.asset_id = s.id AND a.status IN ${LIVE_ALLOC} ORDER BY a.id DESC LIMIT 1) AS allocated_project_id
    FROM assets s`;
  // L2-55/56: each position of the trip with what the order holds and what its other live trips carry
  const deliveryItems = (deliveryId) => db.prepare(`SELECT i.id, i.product_id, i.qty, i.supplier_order_item_id, i.project_line_id, pr.code AS product_code, pr.name AS product_name,
      COALESCE(pr.unit, l.unit) AS unit, l.description, l.code AS line_code, soi.qty AS ordered_qty,
      (SELECT COALESCE(SUM(x.qty), 0) FROM delivery_items x JOIN deliveries dd ON dd.id = x.delivery_id
        WHERE x.supplier_order_item_id = i.supplier_order_item_id AND dd.id != i.delivery_id AND dd.status != 'cancelled') AS other_trips_qty
    FROM delivery_items i LEFT JOIN products pr ON pr.id = i.product_id LEFT JOIN project_lines l ON l.id = i.project_line_id
    LEFT JOIN supplier_order_items soi ON soi.id = i.supplier_order_item_id WHERE i.delivery_id = ? ORDER BY i.id`).all(deliveryId);
  const posMap = pid => new Map(db.prepare('SELECT id FROM project_lines WHERE project_id = ? AND removed = 0 ORDER BY sort, id').all(pid).map((l, i) => [l.id, i + 1]));
  // the order a trip carries goods of: its own link, else the order of its positions (decision 13)
  const tripOrder = d => d.supplier_order_id ? db.prepare('SELECT * FROM supplier_orders WHERE id = ?').get(d.supplier_order_id) : null;
  /** One delivery as every screen reads it (Logistics, the project card, the card А–Д): the record, its positions, the order's
   *  terms, the contract's deadline and payment/readiness facts, the one status of the 7, and the date with what it is. */
  const deliveryOut = (row, today = localToday()) => {
    const d = row;
    const pos = posMap(d.project_id);
    const items = deliveryItems(d.id).map(i => ({ ...i, pos: pos.get(i.project_line_id) || null, remaining_qty: i.ordered_qty != null ? Math.max(0, i.ordered_qty - i.qty - i.other_trips_qty) : null }));
    // L2-21/28/29/71/91/92: the one status of the 7, the date and what it is (server/delivery_state.js)
    const st = deliveryState(db, d, today);
    const o = st.order, m = st.m, terms = st.terms, road = st.road;
    const { date, date_kind, at_risk, late, status_key, status_label } = st;
    const c = db.prepare('SELECT * FROM contracts WHERE project_id = ?').get(d.project_id);
    const deadline = c ? orderDeadlineOf(db, d.project_id) : null;
    const pays = c ? milestones(db, c.id) : [];
    const interim = pays.find(x => x.kind === 'interim' && (x.gross ?? 0) > 0) || null;
    // the contract's PAUSE reaches the people who dispatch the goods: the truck does not leave for an unprepared site or
    // while the interim payment is unpaid (DESIGN §5.3)
    const pause = c ? pauseNow(c, pays, today) : null;
    const contract = c ? { id: c.id, code: c.code, delivery_deadline: deadline, interim: !!interim, interim_paid_at: interim?.paid_at ?? null,
      readiness_letter_required: !!Number(c.readiness_letter_required), readiness_date: confirmedFact(db, c.id, 'readiness_date'),
      pause: pause ? { from: pause.from, lift: pause.lift, open: pause.open, reasons: pause.reasons } : null } : null;
    // L2-57: what of the whole order has no live trip yet — the 2nd partial trip carries it, also a position taken out of this one
    const order_rest = o ? db.prepare(`SELECT i.id AS supplier_order_item_id, i.project_line_id, i.qty AS ordered_qty, l.description, l.unit,
        i.qty - (SELECT COALESCE(SUM(x.qty), 0) FROM delivery_items x JOIN deliveries dd ON dd.id = x.delivery_id
          WHERE x.supplier_order_item_id = i.id AND dd.status != 'cancelled') AS rest
      FROM supplier_order_items i LEFT JOIN project_lines l ON l.id = i.project_line_id WHERE i.order_id = ? ORDER BY i.id`).all(o.id)
      .filter(x => x.rest > 1e-9).map(x => ({ ...x, pos: pos.get(x.project_line_id) || null })) : [];
    const documents = db.prepare(`SELECT doc.id, doc.title, doc.category, doc.entity_type, doc.current_version, v.id AS version_id, v.filename, v.created_at AS uploaded_at
      FROM documents doc LEFT JOIN document_versions v ON v.document_id = doc.id AND v.version = doc.current_version
      WHERE (doc.entity_type = 'supplier_order' AND doc.entity_id = ?) OR (doc.entity_type = 'delivery' AND doc.entity_id = ?) ORDER BY doc.entity_type DESC, doc.id`)
      .all(o?.id ?? -1, d.id).map(x => ({ ...x, source: x.entity_type === 'supplier_order' ? 'order' : 'delivery' }));
    const machinery = db.prepare(`SELECT a.id, a.date_from, a.date_to, a.status, s.name AS asset_name, s.plate AS asset_plate FROM asset_allocations a JOIN assets s ON s.id = a.asset_id
      WHERE a.delivery_id = ? ORDER BY a.id`).all(d.id);
    return { ...d, items, items_qty: items.reduce((s, i) => s + Number(i.qty || 0), 0), supplier_order_code: o?.code ?? d.supplier_order_code ?? null,
      supplier_order_supplier: o?.supplier ?? d.supplier_order_supplier ?? null, supplier_order_specifics: o?.specifics ?? d.supplier_order_specifics ?? null,
      transport_days: d.transport_days ?? o?.transport_days ?? null, order_phase: m?.ph.phase ?? null, order_terms: terms ? { ready_date: terms.ready_date, expected_arrival: terms.expected_arrival,
        forecast: terms.forecast, producer_delay: terms.producer_delay } : null,
      road_delay: road ? { value: road.value, reason: road.reason, at: road.at } : null, contract, at_risk, late, status_key, status_label, date, date_kind, documents, machinery,
      order_rest, carrier_text: carrierText(d), freight_text: d.freight_eur != null && d.transport_by !== 'supplier' ? (d.freight_with_project ? '(вкл. в доставката)' : '(отд. ф-ра)') : null,
      // L2-18: the object's values the trip started with — the card says which fields are the object's and which were typed
      // for this trip only (the object profile is never written from here)
      site_defaults: siteDefaults(d.project_id) };
  };
  const deliveryById = id => deliveryOut(db.prepare(`${delivView} WHERE d.id = ?`).get(id));
  // L2-26: „ПРЕВОЗВАЧ / НАВЛО“ — the carrier, else who still looks for one (the company's Logistics), or the supplier's transport
  const carrierText = d => d.carrier || (d.transport_by === 'supplier' ? 'Транспорт от доставчик (вкл.)'
    : ['planned', 'in_transit'].includes(d.status) ? `Търси се превоз (${setting(db, 'company_name', '') || 'Логистика'})` : '—');
  const siteDefaults = pid => { const p = project(pid) || {};
    return { address: p.site_address ?? null, access_notes: p.access_notes ?? null, unloading: p.unloading_notes ?? null, storage_notes: p.storage_notes ?? null,
      parking_notes: p.parking_notes ?? null, courier_office: p.courier_office ?? null }; };
  /** The contract's PAUSE as it holds today (DESIGN §5.3): it began and has not lifted yet. */
  function pauseNow(c, pays = undefined, today = localToday()) {
    const p = termsFor(db, c, pays ?? milestones(db, c.id), today)?.pause;
    return p?.active && p.from && p.from <= today && (p.open || (p.lift && p.lift > today)) ? p : null;   // review wf_406a3f68, L2: begun
  }
  const PAUSE_REASON = { payment: 'неплатено междинно плащане', readiness: 'няма писмо за готовност на обекта' };

  const checkItems = (items, excludeDeliveryId = null) => {
    if (!Array.isArray(items) || !items.length) throw bad('Доставката трябва да има поне един артикул');
    for (const it of items) {
      const qty = num(it.qty, 'Количество', { min: 0.000001 });
      if (it.supplier_order_item_id != null) {
        const soi = db.prepare('SELECT * FROM supplier_order_items WHERE id = ?').get(Number(it.supplier_order_item_id));
        if (!soi) throw bad('Няма такава позиция от поръчка към доставчик');
        const used = db.prepare(`SELECT COALESCE(SUM(i.qty),0) q FROM delivery_items i JOIN deliveries d ON d.id = i.delivery_id
          WHERE i.supplier_order_item_id = ? AND d.status != 'cancelled' AND (? IS NULL OR d.id != ?)`).get(soi.id, excludeDeliveryId, excludeDeliveryId).q || 0;
        const rest = soi.qty - used;
        if (qty > rest + 1e-9) throw bad(`Позицията не може да надвишава остатъка за превоз — остава ${rest}`);
      } else if (!db.prepare('SELECT 1 FROM products WHERE id = ?').get(Number(it.product_id))) throw bad('Невалиден продукт в доставката');
    }
  };
  const insertItems = (deliveryId, items) => {
    const ins = db.prepare('INSERT INTO delivery_items(delivery_id, product_id, qty, supplier_order_item_id, project_line_id) VALUES (?,?,?,?,?)');
    for (const it of items) {
      const soi = it.supplier_order_item_id != null ? db.prepare('SELECT * FROM supplier_order_items WHERE id = ?').get(Number(it.supplier_order_item_id)) : null;
      ins.run(deliveryId, it.product_id == null || it.product_id === '' ? null : Number(it.product_id), Number(it.qty), soi?.id ?? null, it.project_line_id ?? soi?.project_line_id ?? null);
    }
  };
  const checkVehicle = v => {
    if (v == null || v === '') return null;
    const a = db.prepare('SELECT id FROM assets WHERE id = ?').get(Number(v));
    if (!a) throw bad('Няма такава техника');
    return a.id;
  };
  const checkRequest = (v, pid) => {
    if (v == null || v === '') return null;
    const mr = db.prepare('SELECT project_id FROM material_requests WHERE id = ?').get(Number(v));
    if (!mr) throw bad('Няма такава заявка за материали');
    if (pid != null && mr.project_id !== pid) throw bad('Заявката е за друг обект');
    return Number(v);
  };

  // ---- портфолио: логистични показатели по всички видими обекти + автопаркът
  app.get('/api/logistics', h(req => {
    need(req.user, 'logistics');
    const projects = db.prepare(`SELECT p.id, p.code, p.name, p.status, c.name AS customer_name FROM projects p JOIN customers c ON c.id = p.customer_id
      WHERE p.archived = 0 ORDER BY p.id DESC`).all()
      .filter(p => canSeeProject(db, req.user, p.id))
      .map(p => {
        // L2-71: the counters read the same 7 statuses as the list and the card (server/delivery_state.js)
        const today = localToday(), d = { total: 0, planned: 0, in_transit: 0, late: 0, delivered: 0, cancelled: 0 };
        for (const row of db.prepare('SELECT * FROM deliveries WHERE project_id = ?').all(p.id)) {
          const k = deliveryState(db, row, today).status_key;
          d.total++;
          d[k === 'seeking_transport' ? 'planned' : k]++;
        }
        const a = db.prepare(`SELECT COUNT(*) n FROM asset_allocations WHERE project_id = ? AND status IN ${LIVE_ALLOC}`).get(p.id);
        return { ...p, deliveries: d, active_allocations: a.n };
      });
    const fleet = db.prepare('SELECT status, COUNT(*) n FROM assets GROUP BY status').all();
    return { projects, fleet: Object.fromEntries(fleet.map(f => [f.status, f.n])),
      totals: { projects: projects.length, deliveries: projects.reduce((s, p) => s + p.deliveries.total, 0),
        in_transit: projects.reduce((s, p) => s + p.deliveries.in_transit, 0),
        late: projects.reduce((s, p) => s + p.deliveries.late, 0),
        active_allocations: projects.reduce((s, p) => s + p.active_allocations, 0) } };
  }));

  // ---- обеден изглед: всички логистични записи на един обект + неговите логистични бележки
  app.get('/api/projects/:pid/logistics', h(req => {
    needLog(req, Number(req.params.pid));
    const pid = Number(req.params.pid);
    const deliveries = withLinks(db.prepare(`${delivView} WHERE d.project_id = ? ORDER BY d.id DESC`).all(pid)
      .map(d => deliveryOut(d)), 'delivery', req.user.department);
    return { deliveries,
      allocations: withLinks(db.prepare(`${allocView} WHERE a.project_id = ? ORDER BY a.id DESC`).all(pid), 'asset_allocation', req.user.department),
      logistics_fields: pick(project(pid), ['access_notes', 'unloading_notes', 'storage_notes', 'parking_notes', 'courier_office', 'courier_pallets']) };
  }));

  // ---- Единната 7-статусна машина и ценово-свободният таб на обекта (DESIGN §7.6)
  app.get('/api/logistics/order-statuses', h(req => {
    need(req.user, 'logistics');
    return { labels: ORDER_PHASE_LABELS };
  }));

  app.get('/api/projects/:pid/logistics-progress', h(req => {
    needLog(req, Number(req.params.pid));
    const pid = Number(req.params.pid);
    const lines = db.prepare(`SELECT l.id AS project_line_id, l.code, l.description, l.unit, l.qty, l.order_owner, l.transport_by_logistics,
        COALESCE(s.name, pr.supplier) AS supplier_name, s.id AS supplier_id,
        i.id AS supplier_order_item_id, i.qty AS ordered_qty, i.order_id
      FROM project_lines l LEFT JOIN suppliers s ON s.id = l.supplier_id LEFT JOIN products pr ON pr.id = l.product_id
      LEFT JOIN (SELECT x.id, x.qty, x.project_line_id, x.order_id FROM supplier_order_items x JOIN supplier_orders so ON so.id = x.order_id
        WHERE so.status != 'cancelled') i ON i.project_line_id = l.id
      WHERE l.project_id = ? AND l.removed = 0 ORDER BY COALESCE(s.name, pr.supplier), l.sort, l.id`).all(pid);
    // L1-24: only live orders hold a position (a cancelled order's items are not joined); what a partly ordered position still
    // misses is its own „Не е поръчано“ row
    const orderedOf = new Map();
    for (const l of lines) if (l.order_id) orderedOf.set(l.project_line_id, (orderedOf.get(l.project_line_id) || 0) + Number(l.ordered_qty || 0));
    for (const [lineId, ordered] of orderedOf) {
      const l = lines.find(x => x.project_line_id === lineId), rest = Number(l.qty || 0) - ordered;
      if (rest > 1e-9) lines.push({ ...l, supplier_order_item_id: null, ordered_qty: 0, order_id: null, rest_qty: rest });
    }
    const orders = [...new Set(lines.map(l => l.order_id).filter(Boolean))].map(id => db.prepare('SELECT * FROM supplier_orders WHERE id = ?').get(id));
    const meta = new Map(orders.map(o => [o.id, supplierOrderPhase(db, o, localToday())]));
    // the position numbers the contract and the calendar use (Поз. N = the КС row's place)
    const posOf = new Map(db.prepare('SELECT id FROM project_lines WHERE project_id = ? AND removed = 0 ORDER BY sort, id').all(pid).map((l, i) => [l.id, i + 1]));
    const dm = iso => iso ? `${iso.slice(8, 10)}.${iso.slice(5, 7)}` : '';
    // L1-24: one row per order with all its КС positions; what is not ordered yet, one row per supplier and owner
    const groups = new Map();
    for (const l of lines) {
      const key = l.order_id ? `o${l.order_id}` : `s${l.supplier_id ?? l.supplier_name ?? '-'}:${l.order_owner}`;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(l);
    }
    const rows = [...groups.values()].map(ls => {
      const l = ls[0], m = l.order_id ? meta.get(l.order_id) : null;
      const ds = m ? db.prepare('SELECT * FROM deliveries WHERE supplier_order_id = ? ORDER BY id DESC').all(l.order_id) : [];
      const trip = ds.find(d => d.status === 'in_transit') || ds.find(d => d.status === 'delivered') || ds[0] || null;
      const done = ds.filter(d => d.status === 'delivered' && d.delivered_on).map(d => d.delivered_on).sort().at(-1) || null;
      const phase = m?.ph.phase || 'not_ordered', late = !!m?.ph.late;
      let status = m?.ph.label || ORDER_PHASE_LABELS.not_ordered;
      // L1-30: production shows its end; L1-28: delivered carries its ППП
      if (phase === 'in_production' && !late && m.terms.ready_date) status += ` (край ${dm(m.terms.ready_date)})`;
      if (phase === 'delivered' && done) status += ' (ППП)';
      // L1-31: one date column that says what the date is (the same rule as the trip, server/delivery_state.js) — the real ППП;
      // „Очаквана“ once a trip has left or has its departure, or the road reported a delay; before that a forecast from
      // production and readiness
      const moving = ds.find(d => d.status === 'in_transit') || ds.find(d => d.status === 'planned' && d.departure_date) || null;
      const expected = !!(moving || m?.terms.road_delay || m?.order.owner_dept === 'technical');
      const date = phase === 'delivered' ? done : !m ? null : expected ? m.terms.road_delay?.value || moving?.expected_arrival || m.terms.expected_arrival || m.terms.ready_date || null
        : m.terms.forecast ? m.terms.forecast_arrival || m.terms.ready_forecast : m.terms.expected_arrival || m.terms.ready_date || null;
      const date_kind = !m ? null : phase === 'delivered' ? (done ? 'Реална' : null) : !date ? null : expected ? 'Очаквана' : 'Прогноза';
      const nums = ls.map(x => posOf.get(x.project_line_id)).filter(Boolean);
      return { project_line_id: l.project_line_id, project_line_ids: ls.map(x => x.project_line_id), positions: nums.length ? `Поз. ${nums.join(', ')}` : '',
        line_code: l.code, description: ls.map(x => x.description).join(' · '), unit: l.unit, qty: l.rest_qty ?? l.qty,
        lines: ls.map(x => ({ project_line_id: x.project_line_id, pos: posOf.get(x.project_line_id) || null, code: x.code, description: x.description, qty: x.rest_qty ?? x.qty, unit: x.unit, ordered_qty: x.ordered_qty || 0,
          ...(x.rest_qty != null ? { rest_of_ordered: true } : {}) })),
        supplier_id: l.supplier_id, supplier: (m?.order.supplier) || l.supplier_name || '—', owner: l.order_owner, transport_by_logistics: ls.some(x => !!x.transport_by_logistics),
        order_id: l.order_id || null, order_code: m?.order.code || null, supplier_order_item_id: l.supplier_order_item_id || null, ordered_qty: l.ordered_qty || 0,
        phase, status, late, date, date_kind,
        expected_date: phase === 'delivered' ? null : date,
        real_date: done,
        // 1.7: who carries it, by name — next to „На път“ in the object tab (the contact and the freight stay in Логистика)
        carrier: trip && trip.status !== 'cancelled' ? trip.carrier || null : null };
    });
    const clean = rows.map(r => Object.fromEntries(Object.entries(r).filter(([k]) => !/eur|price|cost|amount|freight|driver_contact|carrier_contact/.test(k))));
    return { rows: clean };
  }));

  // ---- Доставки
  app.get('/api/deliveries', h(req => {
    need(req.user, 'logistics');
    const pid = optPid(req, req.query.project_id);
    const w = pid != null ? ' WHERE d.project_id = ?' : '';
    return db.prepare(`${delivView}${w} ORDER BY d.id DESC`).all(...(pid != null ? [pid] : []))
      .filter(r => canSeeProject(db, req.user, r.project_id)).map(r => deliveryOut(r));
  }));
  // the delivery card А–Д reads one delivery in the same shape as the list
  app.get('/api/deliveries/:id', h(req => {
    const d = db.prepare('SELECT project_id FROM deliveries WHERE id = ?').get(Number(req.params.id));
    if (!d) throw new HttpError(404, 'Няма такава доставка');
    needLog(req, d.project_id);
    return deliveryById(Number(req.params.id));
  }));
  // decision 9 (L2-85): the trips a contract ППП may close — those on the road (Contracts picks which; nothing closes by guess)
  app.get('/api/projects/:pid/open-deliveries', h(req => {
    const pid = Number(req.params.pid);
    if (!can(req.user, 'contracts') && !can(req.user, 'logistics')) throw new HttpError(403, 'Нямате достъп');
    if (!canSeeProject(db, req.user, pid)) throw new HttpError(403, 'Нямате достъп до този обект');
    return db.prepare(`${delivView} WHERE d.project_id = ? AND d.status = 'in_transit' ORDER BY d.id`).all(pid)
      .map(d => ({ id: d.id, code: d.code, supplier: d.supplier_order_supplier, supplier_order_code: d.supplier_order_code, items_summary: d.items_summary, expected_arrival: d.expected_arrival }));
  }));
  app.post('/api/deliveries', h(req => tx(db, () => {
    need(req.user, 'logistics', 'write');
    const b = req.body || {};
    const pid = Number(b.project_id);
    if (!pid) throw bad('Обектът е задължителен');
    needLog(req, pid, 'write');
    const kind = b.kind || 'to_site';
    if (!DELIVERY_KINDS.includes(kind)) throw bad('Невалиден вид доставка');
    checkItems(b.items);
    // decision 13 (L1-05): a delivery typed by hand carries warehouse stock (до обект), a return or other goods. A supplier's
    // goods travel only as a trip of their order, and only once the order is released (the transformation made its first
    // trip): a second trip (L2-57) is a trip of that order
    const soIds = [...new Set(b.items.filter(i => i.supplier_order_item_id != null).map(i => db.prepare('SELECT order_id FROM supplier_order_items WHERE id = ?').get(Number(i.supplier_order_item_id))?.order_id))];
    if (soIds.length > 1) throw bad('Един курс е за стоката на една поръчка');
    const so = soIds.length ? db.prepare('SELECT * FROM supplier_orders WHERE id = ?').get(soIds[0]) : null;
    if (so && so.project_id !== pid) throw bad('Поръчката е за друг обект');
    if (so && !db.prepare("SELECT 1 FROM deliveries WHERE supplier_order_id = ? AND origin = 'transform' AND status != 'cancelled'").get(so.id))
      throw bad(`Стоката по ${so.code} тръгва, когато поръчката е готова и освободена (платена или с разрешение) — доставката се създава сама`);
    const pj = project(pid);
    const f = { code: nextCode(db, 'DLV'), project_id: pid, request_id: checkRequest(b.request_id, pid), kind,
      planned_date: reqDate(b.planned_date, 'Планирана дата', { required: false }), status: 'planned',
      carrier: b.carrier || null, courier_office: b.courier_office || null,
      pallets: b.pallets != null && b.pallets !== '' ? num(b.pallets, 'Палети', { min: 0 }) : null,
      palletized: b.palletized == null ? 1 : (b.palletized ? 1 : 0),
      vehicle_asset_id: checkVehicle(b.vehicle_asset_id),
      unloading: b.unloading || null, address: b.address || null, access_notes: b.access_notes || null,
      note: b.note || null, created_by: req.user.id };
    const id = Number(db.prepare(`INSERT INTO deliveries(code, project_id, request_id, kind, planned_date, status, carrier, courier_office, pallets, palletized, vehicle_asset_id, unloading, address, access_notes, note, created_by,
        supplier_order_id, origin, origin_note, storage_notes, parking_notes, transport_by, transport_days)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run(f.code, f.project_id, f.request_id, f.kind, f.planned_date, f.status, f.carrier, f.courier_office, f.pallets, f.palletized, f.vehicle_asset_id, f.unloading,
        f.address ?? (so ? pj?.site_address ?? null : null), f.access_notes ?? (so ? pj?.access_notes ?? null : null), f.note, f.created_by,
        so?.id ?? null, so ? 'split' : 'manual', so ? `Поръчка ${so.code} — частичен курс` : null,
        so ? pj?.storage_notes ?? null : null, so ? pj?.parking_notes ?? null : null,
        so ? db.prepare("SELECT transport_by FROM deliveries WHERE supplier_order_id = ? AND origin = 'transform' ORDER BY id LIMIT 1").get(so.id)?.transport_by ?? 'logistics' : null,
        so?.transport_days ?? null).lastInsertRowid);
    insertItems(id, b.items);
    audit(db, req.user, { project_id: pid, entity_type: 'delivery', entity_id: id, action: 'create', after: { code: f.code, kind, planned_date: f.planned_date }, module: 'logistics' });
    emit(db, req.user, { type: 'delivery.created', origin: 'logistics', project_id: pid, entity_type: 'delivery', entity_id: id,
      dedupe_key: `delivery.created:${id}`, next: { code: f.code }, affected: ['warehouse', 'technical', 'brigadier', 'logistics'] });
    return deliveryById(id);
  })));
  // one write path (server/editors.js): this route and an approved change request both edit a delivery through editDelivery
  const DELIVERY_EDIT = ['carrier', 'courier_office', 'pallets', 'palletized', 'unloading', 'address', 'access_notes', 'note', 'planned_date', 'kind', 'request_id', 'vehicle_asset_id', 'status', 'items', 'freight_eur', 'freight_with_project', 'departure_date', 'expected_arrival', 'delivered_on', 'unloading_contact', 'driver_name', 'driver_contact', 'vehicle_plate_text', 'packaging', 'delivery_note',
    'storage_notes', 'parking_notes', 'gross_kg', 'volume_m3', 'transport_by', 'transport_days', 'dimensions'];
  const editDelivery = (user, id, body, { guard } = {}) => {
    const d = db.prepare('SELECT * FROM deliveries WHERE id = ?').get(Number(id));
    if (!d) throw new HttpError(404, 'Няма такава доставка');
    guard?.(d);
    const b = body || {};
    const f = pick(b, ['carrier', 'courier_office', 'pallets', 'palletized', 'unloading', 'address', 'access_notes', 'note', 'planned_date', 'kind', 'request_id', 'vehicle_asset_id', 'freight_eur', 'departure_date', 'expected_arrival', 'delivered_on', 'unloading_contact', 'driver_name', 'driver_contact', 'vehicle_plate_text', 'packaging', 'delivery_note',
      'storage_notes', 'parking_notes', 'gross_kg', 'volume_m3', 'transport_by', 'transport_days', 'dimensions']);
    for (const [k, label] of [['departure_date', 'Дата на тръгване'], ['expected_arrival', 'Очаквано пристигане'], ['delivered_on', 'Дата на ППП']])
      if (f[k] !== undefined) f[k] = f[k] === '' || f[k] === null ? null : reqDate(f[k], label);
    for (const [k, label] of [['gross_kg', 'Бруто тегло'], ['volume_m3', 'Обем'], ['transport_days', 'Срок транспорт']])
      if (f[k] !== undefined) f[k] = f[k] === '' || f[k] === null ? null : num(f[k], label, { min: 0 });
    if (f.transport_days != null) f.transport_days = Math.round(f.transport_days);
    if (f.transport_by !== undefined && f.transport_by !== null && !TRANSPORT_BY.includes(f.transport_by)) throw bad('Транспортът е от Логистика или от доставчика');
    const o = tripOrder(d), today = localToday();
    // L2-52: the arrival is the departure + the trip's transport days (working days for a working-day order), unless typed
    // in the same save or held by a road delay reported on the way
    const dep = f.departure_date !== undefined ? f.departure_date : d.departure_date;
    const tDays = f.transport_days !== undefined ? f.transport_days : d.transport_days ?? o?.transport_days ?? null;
    const roadHeld = o && db.prepare("SELECT 1 FROM term_overrides WHERE entity_type = 'supplier_order' AND entity_id = ? AND field = 'expected_arrival' AND kind = 'road_delay' AND superseded_at IS NULL").get(o.id);
    if (b.expected_arrival === undefined && !roadHeld && dep && tDays != null && (f.departure_date !== undefined || f.transport_days !== undefined))
      f.expected_arrival = o?.days_unit === 'calendar' ? plusDays(dep, tDays) : workCalendar(db).addWorkdays(dep, tDays);
    if (b.freight_with_project !== undefined) f.freight_with_project = b.freight_with_project ? 1 : 0;
    if (f.kind !== undefined && !DELIVERY_KINDS.includes(f.kind)) throw bad('Невалиден вид доставка');
    if (f.planned_date !== undefined) f.planned_date = reqDate(f.planned_date, 'Планирана дата', { required: false });
    if (f.pallets !== undefined) f.pallets = f.pallets === '' || f.pallets === null ? null : num(f.pallets, 'Палети', { min: 0 });
    if (f.palletized !== undefined) f.palletized = f.palletized ? 1 : 0;
    if (f.vehicle_asset_id !== undefined) f.vehicle_asset_id = checkVehicle(f.vehicle_asset_id);
    if (f.request_id !== undefined) f.request_id = checkRequest(f.request_id, d.project_id);
    if (b.status !== undefined && b.status !== d.status) {
      if (!DELIVERY_STATUSES.includes(b.status)) throw bad('Невалиден статус');
      if (!DELIVERY_FLOW[d.status]?.includes(b.status)) throw bad(`Статусът не може да мине от „${d.status}“ към „${b.status}“`);
      f.status = b.status;
    }
    // L2-86: a supplier's trip is closed by its ППП (the date with it); goods typed by hand are delivered today unless dated
    if (f.status === 'delivered' && !f.delivered_on && !d.delivered_on) {
      if (d.supplier_order_id) throw bad('Доставката по поръчка се приключва с ППП — качете ППП с датата му в „Документи“ или въведете датата на ППП');
      f.delivered_on = today;
    }
    if (f.delivered_on) {
      if (!['in_transit', 'delivered'].includes(f.status || d.status)) throw bad('Доставката трябва първо да е на път');
      f.status = 'delivered';
    }
    // L2-82: a trip of an order goes „На път“ by itself once the carrier, the freight (unless the supplier carries it) and a
    // departure that has come are in the card
    const mergedNow = { ...d, ...f };
    if (d.supplier_order_id && d.status === 'planned' && !f.status && mergedNow.carrier && (mergedNow.freight_eur != null || mergedNow.transport_by === 'supplier')
      && mergedNow.departure_date && mergedNow.departure_date <= today) f.status = 'in_transit';
    if (d.supplier_order_id && (f.status || d.status) === 'in_transit' && d.status !== 'in_transit') {
      const merged = { ...d, ...f };
      if (!merged.carrier) throw bad('За тръгване въведете превозвач');
      if (merged.freight_eur == null && merged.transport_by !== 'supplier') throw bad('За тръгване въведете цена на превоза');
      if (!merged.departure_date) throw bad('За тръгване въведете дата на тръгване');
      if (merged.departure_date > today) throw bad('Доставката не е тръгнала — датата на тръгване е в бъдещето');
    }
    // the contract's PAUSE: goods leave for the site while the contract waits for the interim payment or the readiness letter
    // only when Logistics confirms it — a warning, not a stop; the confirmation is kept in the audit
    let pauseConfirmed = null;
    if ((f.status || d.status) === 'in_transit' && d.status !== 'in_transit' && (d.supplier_order_id || d.kind === 'to_site')) {
      const c = db.prepare('SELECT * FROM contracts WHERE project_id = ?').get(d.project_id);
      const p = c ? pauseNow(c, undefined, today) : null;
      if (p) {
        const why = p.reasons.map(x => PAUSE_REASON[x] || x).join(', ');
        if (!b.confirm_pause) throw new HttpError(409, `Договор ${c.code} е в ПАУЗА (${why}). Потвърдете, че стоката тръгва въпреки паузата.`, { needs_confirm: 'pause' });
        pauseConfirmed = { contract: c.code, reasons: p.reasons, from: p.from };
      }
    }
    if (b.items !== undefined) {
      checkItems(b.items, d.id);
      db.prepare('DELETE FROM delivery_items WHERE delivery_id = ?').run(d.id);
      insertItems(d.id, b.items);
    }
    updateRow(db, 'deliveries', d.id, f, b.row_version);
    audit(db, user, { project_id: d.project_id, entity_type: 'delivery', entity_id: d.id, action: f.status ? 'status' : 'update',
      before: pick(d, Object.keys(f).filter(k => k !== 'status')), after: pauseConfirmed ? { ...f, pause_confirmed: pauseConfirmed } : f, module: 'logistics' });
    // the delivery is the physical move: an approved request linked to it is issued to the site now (one fact, not two)
    if (f.status === 'delivered' && d.request_id) {
      const m = db.prepare('SELECT status FROM material_requests WHERE id = ?').get(d.request_id);
      if (m?.status === 'approved') fulfilRequest(db, user, d.request_id);
    }
    const moved = Object.keys(f).filter(k => k !== 'status').length || b.items !== undefined || f.status === 'in_transit';
    if (moved && !['delivered', 'cancelled'].includes(f.status))
      emit(db, user, { type: 'delivery.updated', origin: 'logistics', project_id: d.project_id, entity_type: 'delivery', entity_id: d.id,
        prev: pick(d, Object.keys(f)), next: { ...f, ...(b.items !== undefined ? { items: b.items } : {}) } });
    if (f.status === 'delivered') {
      // L2-91: a road delay holds until the goods it delayed arrive — the trip that carries it (review wf_406a3f68, L5): the
      // order's other trips go by their own dates from here, with the delay kept in the history
      if (o) {
        const roadRow = db.prepare("SELECT * FROM term_overrides WHERE entity_type = 'supplier_order' AND entity_id = ? AND field = 'expected_arrival' AND kind = 'road_delay' AND superseded_at IS NULL ORDER BY id DESC").get(o.id);
        const others = db.prepare("SELECT COUNT(*) n FROM deliveries WHERE supplier_order_id = ? AND id != ? AND status NOT IN ('delivered', 'cancelled')").get(o.id, d.id).n;
        if (roadRow && others && d.expected_arrival === roadRow.value)
          db.prepare("UPDATE term_overrides SET superseded_at = datetime('now'), superseded_by = ? WHERE id = ?").run(user?.id ?? null, roadRow.id);
      }
      emit(db, user, { type: 'delivery.delivered', origin: 'logistics', project_id: d.project_id, entity_type: 'delivery', entity_id: d.id,
        dedupe_key: `delivery.delivered:${d.id}`, prev: { status: d.status }, next: { status: 'delivered' }, affected: ['brigadier', 'technical', 'logistics'] });
      // L2-88: the order's goods are all on site — the montage of its positions can start (decision: notice, contract dates stay)
      if (o && supplierOrderPhase(db, o, today).ph.phase === 'delivered')
        emit(db, user, { type: 'supplier_order.delivered', origin: 'logistics', project_id: d.project_id, entity_type: 'supplier_order', entity_id: o.id,
          dedupe_key: `supplier_order.delivered:${o.id}`, next: { delivery_id: d.id, delivered_on: f.delivered_on }, affected: ['technical', 'brigadier'] });
    }
    if (f.status === 'cancelled')
      emit(db, user, { type: 'delivery.cancelled', origin: 'logistics', project_id: d.project_id, entity_type: 'delivery', entity_id: d.id,
        dedupe_key: `delivery.cancelled:${d.id}`, prev: { status: d.status }, next: { status: 'cancelled' }, affected: ['warehouse', 'logistics'] });
    return deliveryById(d.id);
  };
  registerEditor(db, 'delivery', DELIVERY_EDIT, editDelivery);
  app.patch('/api/deliveries/:id', h(req => tx(db, () => {
    need(req.user, 'logistics', 'write');
    return editDelivery(req.user, req.params.id, req.body, { guard: d => needLog(req, d.project_id, 'write') });
  })));
  // L2-54/91/94: [Отчети забава на пътя] — a new arrival and its reason. The order's arrival is pinned with history (the same
  // term_overrides row the order terms read), the trip carries the date, Technical is told, and the montage of its positions
  // moves in the internal plan when the goods now come after it starts (decision 10)
  app.post('/api/deliveries/:id/road-delay', h(req => tx(db, () => {
    need(req.user, 'logistics', 'write');
    const d = db.prepare('SELECT * FROM deliveries WHERE id = ?').get(Number(req.params.id));
    if (!d) throw new HttpError(404, 'Няма такава доставка');
    needLog(req, d.project_id, 'write');
    if (!['planned', 'in_transit'].includes(d.status)) throw bad('Забава на пътя се отчита за доставка, която още не е пристигнала');
    const value = reqDate(req.body?.new_date, 'Нова очаквана дата'), reason = reqStr(req.body?.reason, 'Причина');
    const o = tripOrder(d);
    if (o) setOverride(db, req.user, { project_id: d.project_id, entity_type: 'supplier_order', entity_id: o.id, field: 'expected_arrival', value,
      formula_value: d.expected_arrival, kind: 'road_delay', reason, type: 'supplier_order.road_delayed', module: 'logistics' });
    updateRow(db, 'deliveries', d.id, { expected_arrival: value });
    audit(db, req.user, { project_id: d.project_id, entity_type: 'delivery', entity_id: d.id, action: 'road_delay', before: { expected_arrival: d.expected_arrival }, after: { expected_arrival: value, reason }, module: 'logistics' });
    emit(db, req.user, { type: 'delivery.road_delayed', origin: 'logistics', project_id: d.project_id, entity_type: 'delivery', entity_id: d.id,
      dedupe_key: `delivery.road_delayed:${d.id}:${value}:${Date.now()}`, prev: { expected_arrival: d.expected_arrival }, next: { expected_arrival: value, reason }, affected: ['technical', 'logistics'] });
    if (o) shiftMontagePlan(db, req.user, o, value, 'road_delay');
    return deliveryById(d.id);
  })));

  // ---- Бланки (DESIGN §7.5): текстът е настройка, датите и списъците идват от записите; нищо не се пише в браузъра
  app.get('/api/deliveries/:id/letters/:n', h(req => {
    const d = db.prepare('SELECT * FROM deliveries WHERE id = ?').get(Number(req.params.id));
    if (!d) throw new HttpError(404, 'Няма такава доставка');
    needLog(req, d.project_id);
    const n = Number(req.params.n), lang = req.query.lang === 'en' ? 'en' : 'bg';
    if (![1, 2, 3].includes(n)) throw bad('Бланката е 1, 2 или 3');
    if (n !== 1 && lang !== 'bg') throw bad('Тази бланка е само на български');
    const key = `letter_tpl_${n}_${lang}`;
    let text = setting(db, key, null);
    if (!text) throw bad('Липсва шаблон в настройките');
    const p = project(d.project_id), o = d.supplier_order_id ? db.prepare('SELECT * FROM supplier_orders WHERE id = ?').get(d.supplier_order_id) : null;
    const sup = o?.supplier_id ? db.prepare('SELECT * FROM suppliers WHERE id = ?').get(o.supplier_id) : null;
    const items = deliveryItems(d.id).map(i => `${i.product_name || db.prepare('SELECT description FROM project_lines WHERE id = ?').get(i.project_line_id)?.description || 'позиция'} ×${i.qty}`).join('; ');
    const vals = {
      order_code: o?.code || '—', project_name: p?.name || '', project_address: d.address || p?.site_address || '',
      supplier_address: sup ? [sup.address, sup.city, sup.country].filter(Boolean).join(', ') : (o?.supplier || ''),
      loading_place: sup ? [sup.country, sup.city].filter(Boolean).join('/') : (o?.supplier || ''),
      ready_date: o?.ready_confirmed_at || d.planned_date || '', expected_date: d.expected_arrival || d.planned_date || '',
      // L2-68: „Брой палети, размери, тегло“ — what the card holds of the cargo, else the positions
      cargo: [d.pallets ? `${d.pallets} палети` : '', d.dimensions ? `размери ${d.dimensions}` : '', d.gross_kg ? `${d.gross_kg} кг бруто` : '',
        d.volume_m3 ? `${d.volume_m3} м³` : '', d.packaging || ''].filter(Boolean).join(', ') || items,
      unloading: d.unloading || p?.unloading_notes || '', carrier: d.carrier || '', vehicle_plate: d.vehicle_plate_text || d.vehicle_plate || '',
      driver_contact: d.driver_contact || '', items };
    for (const [k, v] of Object.entries(vals)) text = text.replaceAll(`{${k}}`, v ?? '');
    if (/\{[a-z_]+\}/.test(text)) throw bad('В шаблона има непопълнен прочетен маркер');
    const firstBreak = text.indexOf('\n'), head = firstBreak >= 0 ? text.slice(0, firstBreak) : text;
    const hasSubject = /^(Тема|Subject):\s*/.test(head);
    return { n, lang, subject: hasSubject ? head.replace(/^(Тема|Subject):\s*/, '') : '', body: hasSubject ? (firstBreak >= 0 ? text.slice(firstBreak + 1) : '') : text, text };
  }));

  // ---- Техника (активи)
  app.get('/api/assets', h(req => { need(req.user, 'logistics'); return hideForeignProject(db, req.user, db.prepare(`${assetView} ORDER BY s.id DESC`).all()); }));
  app.post('/api/assets', h(req => tx(db, () => {
    need(req.user, 'logistics', 'write');
    const b = req.body || {};
    const status = b.status || 'available';
    if (!ASSET_STATUSES.includes(status)) throw bad('Невалиден статус');
    const f = { code: nextCode(db, 'AST'), name: reqStr(b.name, 'Име'), kind: reqStr(b.kind, 'Вид'), plate: b.plate || null,
      status, location: b.location || null, notes: b.notes || null };
    const id = Number(db.prepare('INSERT INTO assets(code, name, kind, plate, status, location, notes) VALUES (?,?,?,?,?,?,?)')
      .run(f.code, f.name, f.kind, f.plate, f.status, f.location, f.notes).lastInsertRowid);
    record(db, req.user, { type: 'asset.created', entity_type: 'asset', entity_id: id, action: 'create', after: { code: f.code, name: f.name, kind: f.kind }, module: 'logistics' });
    return db.prepare(`${assetView} WHERE s.id = ?`).get(id);
  })));
  const ASSET_EDIT = ['name', 'kind', 'plate', 'status', 'location', 'notes'];
  const editAsset = (user, id, body) => {
    const a = db.prepare('SELECT * FROM assets WHERE id = ?').get(Number(id));
    if (!a) throw new HttpError(404, 'Няма такава техника');
    const b = body || {};
    const f = pick(b, ['name', 'kind', 'plate', 'status', 'location', 'notes']);
    if (f.name !== undefined) f.name = reqStr(f.name, 'Име');
    if (f.kind !== undefined) f.kind = reqStr(f.kind, 'Вид');
    if (f.status !== undefined && !ASSET_STATUSES.includes(f.status)) throw bad('Невалиден статус');
    updateRow(db, 'assets', a.id, f, b.row_version);
    record(db, user, { type: 'asset.updated', entity_type: 'asset', entity_id: a.id, action: 'update', before: pick(a, Object.keys(f)), after: f, module: 'logistics' });
    return db.prepare(`${assetView} WHERE s.id = ?`).get(a.id);
  };
  registerEditor(db, 'asset', ASSET_EDIT, editAsset);
  app.patch('/api/assets/:id', h(req => tx(db, () => {
    need(req.user, 'logistics', 'write');
    return editAsset(req.user, req.params.id, req.body);
  })));

  // ---- Разпределение на техниката по обекти
  const overlap = (assetId, from, to, excludeId = null) =>
    db.prepare(`SELECT id FROM asset_allocations WHERE asset_id = ? AND status IN ${LIVE_ALLOC} AND date_from <= ? AND date_to >= ? ${excludeId != null ? 'AND id != ?' : ''}`)
      .get(assetId, to, from, ...(excludeId != null ? [excludeId] : []));
  app.get('/api/asset-allocations', h(req => {
    need(req.user, 'logistics');
    const w = [], args = [];
    if (req.query.project_id !== undefined && req.query.project_id !== '') { const pid = optPid(req, req.query.project_id); w.push('a.project_id = ?'); args.push(pid); }
    if (req.query.asset_id !== undefined && req.query.asset_id !== '') { w.push('a.asset_id = ?'); args.push(Number(req.query.asset_id)); }
    return db.prepare(`${allocView}${w.length ? ' WHERE ' + w.join(' AND ') : ''} ORDER BY a.id DESC`).all(...args)
      .filter(r => canSeeProject(db, req.user, r.project_id));
  }));
  app.post('/api/asset-allocations', h(req => tx(db, () => {
    need(req.user, 'logistics', 'write');
    const b = req.body || {};
    const aid = Number(b.asset_id), pid = Number(b.project_id);
    if (!db.prepare('SELECT 1 FROM assets WHERE id = ?').get(aid)) throw bad('Няма такава техника');
    needLog(req, pid, 'write');
    const df = reqDate(b.date_from, 'От дата'), dt = reqDate(b.date_to, 'До дата');
    if (dt < df) throw bad('Крайната дата е преди началната');
    const status = b.status || 'planned';
    if (!ALLOC_STATUSES.includes(status)) throw bad('Невалиден статус');
    if (['planned', 'active'].includes(status) && overlap(aid, df, dt)) throw bad('Техниката вече е разпределена за този период');
    // L2-43: unloading machinery booked from a delivery card names that delivery
    const deliveryId = b.delivery_id == null || b.delivery_id === '' ? null : Number(b.delivery_id);
    if (deliveryId != null && db.prepare('SELECT project_id FROM deliveries WHERE id = ?').get(deliveryId)?.project_id !== pid) throw bad('Доставката е за друг обект');
    const id = Number(db.prepare('INSERT INTO asset_allocations(asset_id, project_id, date_from, date_to, status, note, created_by, delivery_id) VALUES (?,?,?,?,?,?,?,?)')
      .run(aid, pid, df, dt, status, b.note || null, req.user.id, deliveryId).lastInsertRowid);
    audit(db, req.user, { project_id: pid, entity_type: 'asset_allocation', entity_id: id, action: 'create', after: { asset_id: aid, date_from: df, date_to: dt, status }, module: 'logistics' });
    emit(db, req.user, { type: 'asset.allocated', origin: 'logistics', project_id: pid, entity_type: 'asset_allocation', entity_id: id,
      dedupe_key: `asset.allocated:${id}`, next: { asset_id: aid, date_from: df, date_to: dt }, affected: ['technical', 'logistics'] });
    return db.prepare(`${allocView} WHERE a.id = ?`).get(id);
  })));
  const ALLOC_EDIT = ['date_from', 'date_to', 'status', 'note'];
  const editAllocation = (user, id, body, { guard } = {}) => {
    const a = db.prepare('SELECT * FROM asset_allocations WHERE id = ?').get(Number(id));
    if (!a) throw new HttpError(404, 'Няма такова разпределение');
    guard?.(a);
    const b = body || {};
    const f = pick(b, ['date_from', 'date_to', 'status', 'note']);
    if (f.date_from !== undefined) f.date_from = reqDate(f.date_from, 'От дата');
    if (f.date_to !== undefined) f.date_to = reqDate(f.date_to, 'До дата');
    const ndt = f.date_to ?? a.date_to, ndf = f.date_from ?? a.date_from;
    if (ndt < ndf) throw bad('Крайната дата е преди началната');
    if (f.status !== undefined && !ALLOC_STATUSES.includes(f.status)) throw bad('Невалиден статус');
    const ns = f.status ?? a.status;
    if (['planned', 'active'].includes(ns) && (f.date_from !== undefined || f.date_to !== undefined || f.status !== undefined) && overlap(a.asset_id, ndf, ndt, a.id))
      throw bad('Техниката вече е разпределена за този период');
    updateRow(db, 'asset_allocations', a.id, f, b.row_version);
    record(db, user, { type: 'asset_allocation.updated', project_id: a.project_id, entity_type: 'asset_allocation', entity_id: a.id, action: 'update', before: pick(a, Object.keys(f)), after: f, module: 'logistics' });
    return db.prepare(`${allocView} WHERE a.id = ?`).get(a.id);
  };
  registerEditor(db, 'asset_allocation', ALLOC_EDIT, editAllocation);
  app.patch('/api/asset-allocations/:id', h(req => tx(db, () => {
    need(req.user, 'logistics', 'write');
    return editAllocation(req.user, req.params.id, req.body, { guard: a => needLog(req, a.project_id, 'write') });
  })));
}

// Събития, които само уведомяват хора.
onNotify('delivery.created', 'notify_ops', (db, ev) => {
  const d = db.prepare('SELECT d.code, p.code AS pcode FROM deliveries d JOIN projects p ON p.id = d.project_id WHERE d.id = ?').get(ev.entity_id);
  if (!d) return { skipped: true };
  return notify(db, ev, { departments: ['warehouse', 'technical', 'brigadier'],
    title: `Нова доставка ${d.code}${d.pcode ? ' — ' + d.pcode : ''}`,
    body: 'Планирана доставка до обект.', link: `/logistics?pid=${ev.project_id}` });
});
onNotify('delivery.delivered', 'notify_site', (db, ev) => {
  const d = db.prepare('SELECT d.code, p.code AS pcode FROM deliveries d JOIN projects p ON p.id = d.project_id WHERE d.id = ?').get(ev.entity_id);
  if (!d) return { skipped: true };
  return notify(db, ev, { departments: ['brigadier', 'technical'],
    title: `Доставката ${d.code} е пристигнала${d.pcode ? ' — ' + d.pcode : ''}`,
    link: `/logistics?pid=${ev.project_id}` });
});
onNotify('delivery.road_delayed', 'notify_site', (db, ev) => {
  const d = db.prepare('SELECT d.code, d.expected_arrival, p.code AS pcode, so.code AS socode FROM deliveries d JOIN projects p ON p.id = d.project_id LEFT JOIN supplier_orders so ON so.id = d.supplier_order_id WHERE d.id = ?').get(ev.entity_id);
  if (!d) return { skipped: true };
  const n = ev.next || {};
  return notify(db, ev, { departments: ['technical', 'logistics'], severity: 'warn',
    title: `Отчетена забава на пътя: ${d.code}${d.socode ? ' (' + d.socode + ')' : ''} — пристига ${d.expected_arrival}`,
    body: n.reason ? `Причина: ${n.reason}. Монтажът на позициите се мести в линейния график, ако стоката идва след началото му.` : null, link: `/logistics?tab=deliveries&focus=${ev.entity_id}` });
});
onNotify('supplier_order.delivered', 'notify_site', (db, ev) => {
  const o = db.prepare('SELECT o.code, o.supplier, p.code AS pcode FROM supplier_orders o JOIN projects p ON p.id = o.project_id WHERE o.id = ?').get(ev.entity_id);
  if (!o) return { skipped: true };
  return notify(db, ev, { departments: ['technical', 'brigadier'],
    title: `Стоката по ${o.code} (${o.supplier}) е на обекта — монтажът може да започне${o.pcode ? ' — ' + o.pcode : ''}`,
    link: `/projects/${ev.project_id}?tab=logistics` });
});
onNotify('schedule.shifted_by_delay', 'notify_technical', (db, ev) => {
  const o = db.prepare('SELECT code, supplier FROM supplier_orders WHERE id = ?').get(ev.entity_id);
  const n = ev.next || {};
  const moved = (n.moved || []).map(m => `„${m.name}“ от ${m.from} на ${m.to}`).join('; ');
  return notify(db, ev, { departments: ['technical'], severity: 'warn',
    title: `Монтажът е преместен в линейния график след забава по ${o?.code || 'поръчка'}`,
    body: `Стоката пристига ${n.arrival}. Преместено: ${moved}. Сроковете в договора не са пипани — ако монтажът излиза след тях, подгответе анекс.`,
    link: `/technical/${ev.project_id}?tab=schedule` });
});
onNotify('delivery.cancelled', 'notify_warehouse', (db, ev) => {
  const d = db.prepare('SELECT d.code, p.code AS pcode FROM deliveries d JOIN projects p ON p.id = d.project_id WHERE d.id = ?').get(ev.entity_id);
  if (!d) return { skipped: true };
  return notify(db, ev, { departments: ['warehouse'], severity: 'warn',
    title: `Доставката ${d.code} е отменена${d.pcode ? ' — ' + d.pcode : ''}`,
    link: `/logistics?pid=${ev.project_id}` });
});
onNotify('asset.allocated', 'notify_technical', (db, ev) => {
  const a = db.prepare(`SELECT a.id, s.name AS asset_name, p.code AS pcode FROM asset_allocations a JOIN assets s ON s.id = a.asset_id JOIN projects p ON p.id = a.project_id WHERE a.id = ?`).get(ev.entity_id);
  if (!a) return { skipped: true };
  return notify(db, ev, { departments: ['technical', 'logistics'],
    title: `Техника „${a.asset_name}“ е разпределена${a.pcode ? ' — ' + a.pcode : ''}`,
    link: `/logistics?pid=${ev.project_id}` });
});

// Derived project figures. Nothing here is stored: every number is computed from the shared records.
import { projectMoney, grossOf, clientDocuments, projectResult, stageProforma, orderDates } from './payments.js';
import { roleOf } from './roles.js';
import { orderDeadlineOf } from './terms.js';   // terms.js imports calc.js too: used only at call time, so the cycle is safe
const r2 = n => Math.round((n + Number.EPSILON) * 100) / 100;
const r3 = n => Math.round((n + Number.EPSILON) * 1000) / 1000;

export function projectLines(db, projectId) {
  // т.21: every КС line carries where it comes from in the offer (offer, version, line №, section) and its picture —
  // the line's own, else its section's — so the КС shows the offer line, not a bare text
  return db.prepare(`SELECT l.*, COALESCE((SELECT SUM(qty) FROM progress_entries p WHERE p.project_line_id = l.id AND p.voided = 0), 0) AS done_qty,
      COALESCE(ol.image_document_id, os.image_document_id) AS image_document_id,
      (SELECT v.id FROM document_versions v WHERE v.document_id = COALESCE(ol.image_document_id, os.image_document_id) ORDER BY v.version DESC LIMIT 1) AS image_version_id,
      ov.offer_id AS offer_id, o.code AS offer_code, ov.version AS offer_version, os.title AS offer_section,
      (SELECT COUNT(*) FROM offer_lines x WHERE x.version_id = ol.version_id AND (x.sort < ol.sort OR (x.sort = ol.sort AND x.id <= ol.id))) AS offer_line_no
    FROM project_lines l LEFT JOIN offer_lines ol ON ol.id = l.source_offer_line_id LEFT JOIN offer_sections os ON os.id = ol.section_id
      LEFT JOIN offer_versions ov ON ov.id = ol.version_id LEFT JOIN offers o ON o.id = ov.offer_id
    WHERE l.project_id = ? AND l.removed = 0 ORDER BY l.sort, l.id`).all(projectId);
}

export function progressSummary(db, projectId) {
  const lines = projectLines(db, projectId);
  let contract = 0, earned = 0, cost = 0, earnedCost = 0;
  for (const l of lines) {
    contract += l.qty * l.unit_price; cost += l.qty * l.unit_cost;
    const done = Math.min(l.done_qty, l.qty);
    earned += done * l.unit_price; earnedCost += l.done_qty * l.unit_cost;
  }
  return { contract_value: r2(contract), cost_price: r2(cost), earned_value: r2(earned), earned_cost: r2(earnedCost),
    progress_pct: contract > 0 ? r2(earned / contract * 100) : 0, lines };
}

/** Theoretical consumption (done qty x norm x waste) next to actual warehouse consumption, per product. */
export function consumption(db, projectId, tolerancePct = 5) {
  const theo = db.prepare(`SELECT r.product_id, SUM(d.done * r.norm_per_unit * (1 + r.waste_pct / 100.0)) AS expected,
      SUM(l.qty * r.norm_per_unit * (1 + r.waste_pct / 100.0)) AS required
    FROM project_lines l JOIN project_line_recipe r ON r.project_line_id = l.id
    JOIN (SELECT pl.id, COALESCE((SELECT SUM(qty) FROM progress_entries p WHERE p.project_line_id = pl.id AND p.voided = 0), 0) AS done FROM project_lines pl) d ON d.id = l.id
    WHERE l.project_id = ? AND l.removed = 0 GROUP BY r.product_id`).all(projectId);
  const actual = db.prepare(`SELECT product_id,
      SUM(CASE WHEN kind = 'consume' THEN qty ELSE 0 END) AS consumed,
      SUM(CASE WHEN kind = 'issue' THEN qty WHEN kind = 'return' THEN -qty WHEN kind = 'transfer_out' THEN -qty WHEN kind = 'transfer_in' THEN qty ELSE 0 END) AS on_site_in
    FROM stock_movements WHERE project_id = ? GROUP BY product_id`).all(projectId);
  const map = new Map();
  for (const t of theo) map.set(t.product_id, { product_id: t.product_id, expected: r3(t.expected), required: r3(t.required), consumed: 0, issued: 0 });
  for (const a of actual) {
    const m = map.get(a.product_id) || { product_id: a.product_id, expected: 0, required: 0, consumed: 0, issued: 0 };
    m.consumed = r3(a.consumed); m.issued = r3(a.on_site_in); map.set(a.product_id, m);
  }
  const prod = db.prepare('SELECT code, name, unit FROM products WHERE id = ?');
  return [...map.values()].map(m => {
    const p = prod.get(m.product_id);
    const limit = m.expected * (1 + tolerancePct / 100);
    // built in: what the daily reports used by the norm, unless an actual consumption was recorded for the product
    const basis = m.consumed > 0 ? 'actual' : 'norm', built = basis === 'actual' ? m.consumed : m.expected;
    return { ...m, ...p, consumed: r3(built), basis, variance: r3(built - m.expected), on_site: r3(m.issued - built),
      over: basis === 'actual' && m.consumed > limit + 1e-9, unplanned: m.required === 0 && built > 0 };
  });
}

/** Money: real transactions and proformas only. Progress-based values are reported separately and never posted. */
export function finance(db, projectId) {
  const p = progressSummary(db, projectId);
  const offer = db.prepare(`SELECT COALESCE(SUM(ol.qty * ol.unit_price), 0) * (1 - ov.discount_pct / 100.0) AS v FROM projects pr JOIN offers o ON o.id = pr.offer_id
    JOIN offer_versions ov ON ov.offer_id = o.id AND ov.version = o.confirmed_version LEFT JOIN offer_lines ol ON ol.version_id = ov.id AND (ol.section_id IS NULL OR ol.section_id IN (SELECT id FROM offer_sections WHERE alternative = 0 OR selected = 1)) WHERE pr.id = ?`).get(projectId);
  // received/paid/receivables/payables are gross (bank money); expenses, results and budget are net, like the contract value
  const t = projectMoney(db, projectId);
  const docs = clientDocuments(db, projectId), invoicedNet = docs.net, invoiced = docs.gross;
  const actualExpenses = t.expense_net;
  const plannedExpenses = p.cost_price;
  return {
    contract_value: p.contract_value, offer_value: r2(offer?.v || 0), cost_price: p.cost_price, planned_expenses: r2(plannedExpenses),
    actual_expenses: r2(actualExpenses), payments_made: t.paid_out, payments_received: t.received, invoiced: r2(invoiced),
    receivables: r2(Math.max(0, invoiced - t.received)), not_invoiced: r2(Math.max(0, p.contract_value - invoicedNet)), payables: t.payables,
    planned_out: t.planned_out, remaining_budget: r2(plannedExpenses - actualExpenses), planned_result: r2(p.contract_value - plannedExpenses),
    result_to_date: r2(t.received_net - t.paid_net), forecast_result: r2(p.contract_value - Math.max(plannedExpenses, actualExpenses)),
    earned_value: p.earned_value, earned_cost: p.earned_cost, progress_pct: p.progress_pct,
    // reconciliation: completed work against what was invoiced / received and against what was actually spent
    work_not_invoiced: r2(Math.max(0, p.earned_value - invoicedNet)), cost_variance: r2(actualExpenses - p.earned_cost),
    result: projectResult(db, projectId),
  };
}

export function scheduleStatus(db, projectId, today = new Date().toISOString().slice(0, 10)) {
  const items = db.prepare(`SELECT s.*, l.qty AS line_qty, l.unit AS line_unit, l.code AS line_code, ol.labour_days AS labour_per_unit,
      (SELECT status FROM amendments a WHERE a.id = s.amendment_id) AS amendment_status, (SELECT code FROM amendments a WHERE a.id = s.amendment_id) AS amendment_code,
      COALESCE((SELECT SUM(qty) FROM progress_entries p WHERE p.project_line_id = s.project_line_id AND p.voided = 0), 0) AS done_qty,
      (SELECT COUNT(*) FROM supplier_order_items i JOIN supplier_orders o ON o.id = i.order_id WHERE i.project_line_id = s.project_line_id AND o.status != 'cancelled') AS goods_orders,
      (SELECT COALESCE(SUM(i.qty), 0) FROM supplier_order_items i JOIN supplier_orders o ON o.id = i.order_id WHERE i.project_line_id = s.project_line_id AND o.status != 'cancelled') AS goods_ordered,
      (SELECT COALESCE(SUM(x.qty), 0) FROM delivery_items x JOIN deliveries d ON d.id = x.delivery_id JOIN supplier_order_items i ON i.id = x.supplier_order_item_id
        JOIN supplier_orders o ON o.id = i.order_id WHERE i.project_line_id = s.project_line_id AND d.status = 'delivered' AND o.status != 'cancelled') AS goods_delivered,
      (SELECT MAX(d.delivered_on) FROM delivery_items x JOIN deliveries d ON d.id = x.delivery_id JOIN supplier_order_items i ON i.id = x.supplier_order_item_id
        WHERE i.project_line_id = s.project_line_id AND d.status = 'delivered') AS goods_on_site_on
    FROM schedule_items s LEFT JOIN project_lines l ON l.id = s.project_line_id LEFT JOIN offer_lines ol ON ol.id = l.source_offer_line_id
    WHERE s.project_id = ? ORDER BY s.sort, s.id`).all(projectId);
  const days = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000);
  const cal = workCalendar(db);   // C1-01: laid out in working days, measured in them (review wf_406a3f68)
  return items.map(s => {
    const pct = s.line_qty > 0 ? Math.min(100, r2(s.done_qty / s.line_qty * 100)) : null;
    let planned = null, late_days = 0;
    if (s.start_date && s.end_date) {
      const total = workdaysIn(cal, s.start_date, s.end_date);
      planned = today < s.start_date ? 0 : today > s.end_date ? 100 : r2(Math.min(total, workdaysIn(cal, s.start_date, today)) / total * 100);
      if (pct != null && pct < 100 && today > s.end_date) late_days = days(s.end_date, today);
    }
    const slip = s.baseline_end && s.end_date ? days(s.baseline_end, s.end_date) : 0;
    // the linear schedule as in the company's file: quantity, man-days (qty × labour per unit from the offer), days, people per day
    const qty = s.line_qty ?? s.qty ?? null, unit = s.line_unit ?? s.unit ?? null;
    const man_days = qty != null && s.labour_per_unit ? r2(qty * s.labour_per_unit) : null;
    const duration_days = s.start_date && s.end_date ? workdaysIn(cal, s.start_date, s.end_date) : null;
    // the days off inside the activity (weekends, holidays): no one works them, the chart leaves them without people
    const rest_days = [];
    if (s.start_date && s.end_date && days(s.start_date, s.end_date) <= 400)
      for (let d = s.start_date; d <= s.end_date; d = new Date(Date.parse(d) + 86400000).toISOString().slice(0, 10)) if (!cal.isWorkday(d)) rest_days.push(d);
    const workers = man_days != null && duration_days ? r2(man_days / duration_days) : (duration_days && s.crew && !isNaN(Number(s.crew)) ? Number(s.crew) : null);
    const qty_per_day = qty != null && duration_days ? r2(qty / duration_days) : null;
    // L2-88 / decision 26: status 6 activates the montage — the position's goods are all on site (every live order of it
    // delivered by ППП); null for a position no supplier order carries (works, own stock)
    // decision 26: the order delivered in full — every live order holding the position is on site (review wf_406a3f68, L7:
    // the ordered quantity, not the whole КС quantity, which a part order never reaches)
    const goods_on_site = s.goods_orders > 0 ? Number(s.goods_delivered || 0) >= Number(s.goods_ordered || 0) - 1e-9 : null;
    return { ...s, qty, unit, man_days, duration_days, rest_days, workers, qty_per_day, materials: s.materials ? JSON.parse(s.materials) : [],
      pct, planned_pct: planned, late_days, slip_days: slip, behind: pct != null && planned != null && pct + 10 < planned,
      goods_on_site, goods_on_site_on: goods_on_site ? s.goods_on_site_on : null, goods_orders: undefined, goods_delivered: undefined };
  });
}

/** §14.4 supplier order view: real production countdown tied to bank dates.
 *  ready_date = advance paid + production days; expected_delivery is real after the final
 *  payment (final_paid_at + transport days) and a forecast before it (ready_date + transport). */
const addDays = (iso, days) => days == null || !iso ? null : new Date(Date.parse(iso) + Math.round(Number(days)) * 86400000).toISOString().slice(0, 10);
export function supplierOrderView(row, dates, today = new Date().toISOString().slice(0, 10), cal = null, terms = null) {
  const o = { ...row, ...dates }; // payment dates come from the ledger, never from the order row
  // 2.3: an order counted in working days moves its readiness and delivery in working days (the order card's orderTerms rule)
  const add = o.days_unit === 'working' ? (iso, n) => n == null || !iso ? null : (cal || plainCalendar).addWorkdays(iso, Math.round(Number(n))) : addDays;
  // with the order terms (orderTermsOf) the list shows their dates — day 0, a pinned advance date and a producer delay included
  const ready_date = terms ? terms.ready_date : add(o.advance_paid_at, o.prod_days);
  const days_left = ready_date ? Math.round((Date.parse(ready_date) - Date.parse(today)) / 86400000) : null;
  const final_eur = o.total_eur != null && o.advance_eur != null ? r2(o.total_eur - o.advance_eur) : null;
  // paid in full with the advance: nothing more to pay, production end alone sets the delivery
  const full = !!o.advance_paid_at && o.total_eur > 0 && final_eur != null && final_eur <= 0;
  const expected_delivery = terms ? terms.expected_arrival ?? terms.forecast_arrival ?? null
    : o.final_paid_at && o.transport_days != null ? add(o.final_paid_at, o.transport_days)
    : ready_date && o.transport_days != null ? add(ready_date, o.transport_days) : null;
  const forecast = expected_delivery != null && (terms ? !!terms.forecast || (!full && !o.final_paid_at) : !full && !(o.final_paid_at && o.transport_days != null));
  let computed_status = 'ordered';
  if (o.status === 'delivered' || o.status === 'cancelled') computed_status = o.status;
  else if (o.final_paid_at || (full && ready_date && today >= ready_date)) computed_status = 'in_transit';
  else if (o.advance_paid_at) computed_status = 'in_production';
  return { ...o, ready_date, days_left, final_eur, expected_delivery, delivery_forecast: forecast, computed_status };
}

/** §14.2 employee card: balance = advances given − documented spending − money returned.
 *  given   = out rows that move company money to the person (tx_kind 'card'/'cash' advance or direction in
 *            is not possible here: money out of the company, method card/cash, kind 'card')
 *  spent   = out rows the person paid from the advance (any out kind that is not an advance)
 *  returned= in rows where the person hands money back to the company */
export function personCard(db, personId) {
  // only money that moved; a document with payments is represented by them
  const rows = db.prepare(`SELECT t.*, EXISTS (SELECT 1 FROM transactions k WHERE k.document_id = t.id AND k.status = 'paid') AS has_payments
    FROM transactions t WHERE t.person_id = ? AND t.status = 'paid' ORDER BY t.tx_date, t.id`).all(personId);
  // the company workbook: (money given + money the person received) − (labour + documents the person paid); ЕВРОВАГ fuel is not the person's money
  const role = t => roleOf(t), sum = f => rows.filter(f).reduce((s, t) => s + t.amount, 0);
  const given = sum(t => role(t) === 'advance' || (t.direction === 'in' && ['income_payment', 'legacy'].includes(role(t))));
  const spent = sum(t => t.direction === 'out' && t.method !== 'eurowag' && ((['cost', 'stock', 'legacy'].includes(role(t)) && !t.has_payments) || role(t) === 'payment'));
  const returned = sum(t => role(t) === 'return');
  return { movements: rows, given: r2(given), spent: r2(spent), returned: r2(returned), balance: r2(given - spent - returned) };
}

export function stock(db) {
  return db.prepare(`SELECT p.id, p.code, p.name, p.kind, p.unit, p.min_stock, p.unit_cost,
      COALESCE((SELECT SUM(CASE kind WHEN 'receipt' THEN qty WHEN 'return' THEN qty WHEN 'adjust' THEN qty WHEN 'issue' THEN -qty ELSE 0 END) FROM stock_movements m WHERE m.product_id = p.id), 0) AS on_hand,
      COALESCE((SELECT SUM(qty) FROM reservations r WHERE r.product_id = p.id AND r.status = 'active'), 0) AS reserved
    FROM products p WHERE p.active = 1 ORDER BY p.code`).all().map(s => ({ ...s, on_hand: r3(s.on_hand), reserved: r3(s.reserved), free: r3(s.on_hand - s.reserved), low: s.on_hand - s.reserved < s.min_stock }));
}
export const round2 = r2, round3 = r3;

/** Working-day calendar (DESIGN §5.1). Official rest days: fixed holidays, the four Orthodox Easter days, and for a fixed
 *  holiday that falls on Saturday/Sunday the next day that is neither weekend nor holiday (the Easter days do not move).
 *  Decree changes come from holiday_adjustments: 'rest' adds a day off, 'work' makes a weekend day a working day. */
const isoOf = d => d.toISOString().slice(0, 10);
const dayAt = iso => new Date(iso + 'T00:00:00Z');
const plusDays = (d, n) => new Date(d.getTime() + n * 86400000);
const isWeekend = d => d.getUTCDay() === 0 || d.getUTCDay() === 6;
const FIXED_HOLIDAYS = [['01-01', 'Нова година'], ['03-03', 'Ден на Освобождението'], ['05-01', 'Ден на труда'], ['05-06', 'Гергьовден'],
  ['05-24', 'Ден на светите братя Кирил и Методий'], ['09-06', 'Ден на Съединението'], ['09-22', 'Ден на Независимостта'],
  ['12-24', 'Бъдни вечер'], ['12-25', 'Рождество Христово'], ['12-26', 'Рождество Христово']];
/** Orthodox Easter Sunday: Julian computus (Meeus) + 13 days to the Gregorian calendar; valid 1900–2099. */
export function orthodoxEaster(y) {
  const a = y % 4, b = y % 7, c = y % 19, d = (19 * c + 15) % 30, e = (2 * a + 4 * b - d + 34) % 7;
  const month = Math.floor((d + e + 114) / 31), day = ((d + e + 114) % 31) + 1;
  return isoOf(plusDays(new Date(Date.UTC(y, month - 1, day)), 13));
}
const holidayCache = new Map();
/** Map ISO date → name of every official rest day of year y. */
export function bgHolidays(y) {
  if (holidayCache.has(y)) return holidayCache.get(y);
  const set = new Map(), e = dayAt(orthodoxEaster(y));
  for (const [n, name] of [[-2, 'Велики петък'], [-1, 'Велика събота'], [0, 'Великден'], [1, 'Великден']]) set.set(isoOf(plusDays(e, n)), name);
  for (const [md, name] of FIXED_HOLIDAYS) { const k = `${y}-${md}`; set.set(k, set.has(k) ? `${set.get(k)}, ${name}` : name); }
  for (const [md, name] of FIXED_HOLIDAYS) {
    const d = dayAt(`${y}-${md}`);
    if (!isWeekend(d)) continue;
    let t = plusDays(d, 1);
    while (isWeekend(t) || set.has(isoOf(t))) t = plusDays(t, 1);
    set.set(isoOf(t), `Почивен ден (вместо ${name})`);
  }
  holidayCache.set(y, set);
  return set;
}
/** A calendar over the official holidays plus decree adjustments [{day, kind}]. */
export function makeWorkCalendar(adjustments = []) {
  const adj = new Map(adjustments.map(a => [a.day, a.kind]));
  const isWorkday = iso => {
    if (!iso) return false;
    const k = adj.get(iso);
    if (k === 'work') return true;
    if (k === 'rest') return false;
    const d = dayAt(iso);
    return !isWeekend(d) && !bgHolidays(d.getUTCFullYear()).has(iso);
  };
  /** n working days after iso (the start day is not counted); n < 0 walks back; n = 0 returns iso.
   *  More than MAX_TERM_DAYS is no term at all → null (unknown), so no stored value can stall the server. */
  const addWorkdays = (iso, n) => {
    if (!iso || n == null || isNaN(Number(n))) return null;
    let d = dayAt(iso), k = 0;
    const want = Math.abs(Math.round(Number(n))), step = n < 0 ? -1 : 1;
    if (want > MAX_TERM_DAYS) return null;
    while (k < want) { d = plusDays(d, step); if (isWorkday(isoOf(d))) k++; }
    return isoOf(d);
  };
  return { isWorkday, addWorkdays, nextWorkday: iso => addWorkdays(iso, 1) };
}
/** The longest term a contract may state, in days (working or calendar); the PATCH limit and the engine cap are this one number. */
export const MAX_TERM_DAYS = 2000;
/** A YYYY-MM-DD string that exists in the calendar (2026-02-31 does not, although Date.parse accepts it). */
export const calendarDay = s => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(Date.parse(s)) && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s;
/** iso lies within n years before or after today (both YYYY-MM-DD). */
export const withinYears = (iso, today, n) => { const y = Number(today.slice(0, 4)), md = today.slice(4); return iso >= `${y - n}${md}` && iso <= `${y + n}${md}`; };
const plainCalendar = makeWorkCalendar();
export const isWorkday = plainCalendar.isWorkday, addWorkdays = plainCalendar.addWorkdays, nextWorkday = plainCalendar.nextWorkday;
/** Contract terms in working days (DESIGN §5.2–5.3), for contracts with days_unit = 'working'. Pure: the caller passes
 *  ctx = { milestones (payments.js), proformas, facts: {readiness_date}, overrides: Map field → term_overrides row,
 *  today, cal (makeWorkCalendar), convention }. Each date is { value, formula, override }: an override pins its field and
 *  every field after it is computed from the pinned value. convention 'A': Ден 0 is not counted; 'B': Ден 0 counts as
 *  production day 1 when it is a working day (setting terms_day0_convention). */
const maxIso = (...a) => a.filter(Boolean).sort().at(-1) ?? null;
const minIso = (...a) => a.filter(Boolean).sort()[0] ?? null;
/** The trace a hand-set value carries (term_overrides row → what the reader shows). */
const overrideTrace = o => o ? { value: o.value, formula_value: o.formula_value ?? null, by: o.created_by ?? null, at: o.created_at ?? null,
  reason: o.reason ?? null, kind: o.kind ?? 'override', amendment: o.amendment_id ?? null } : null;
const STAGE_TERM = { advance: 'advance_due', interim: 'interim_due', final: 'final_due' };
/** A payment stage's due date (DESIGN §7.7 zone 3): from the contract terms when the contract counts working days, else the
 *  typed due date; a hand-set stage due date (term_overrides contract_payment / due_on) wins and keeps the formula. */
export function dueOf(m, terms, o = null) {
  const formula = terms ? terms[STAGE_TERM[m.kind]]?.value ?? null : m.due_on ?? null;
  return { value: o ? o.value : formula, formula, override: overrideTrace(o) };
}
/** The advance falls due this many working days after the later of signing, issuing and sending its proforma (DESIGN §5.2). */
export const ADVANCE_DUE_WD = 5;
const CARD4_CAP = 5000;   // working days of pause shift counted at most; past it the shift is shown as unknown
const TERM_FIELDS = ['advance_due', 'base_date', 'prod_start', 'prod_end', 'planned_delivery_end', 'interim_due', 'delivery_start', 'delivery_deadline',
  'install_start', 'install_end', 'final_due'];
export function contractTerms(c, ctx = {}) {
  const cal = ctx.cal || plainCalendar, add = cal.addWorkdays, next = cal.nextWorkday;
  const convention = ctx.convention === 'B' ? 'B' : 'A';
  const today = ctx.today || new Date().toISOString().slice(0, 10);
  const ov = ctx.overrides instanceof Map ? ctx.overrides : new Map(Object.entries(ctx.overrides || {}));
  const ms = ctx.milestones || [], pfs = (ctx.proformas || []).filter(p => p.status !== 'cancelled'), facts = ctx.facts || {};
  const num = x => x == null || x === '' || isNaN(Number(x)) ? null : Number(x);
  const kind = c.subject_kind || 'supply_install', service = kind === 'service_only', supplyOnly = kind === 'supply_only';
  const out = { convention, subject_kind: kind, status: 'scheduled', forecast: false };
  const pin = (field, formula = null) => {
    const o = ov.get(field);
    out[field] = { value: o ? o.value : formula, formula, override: overrideTrace(o) };
    return out[field].value;
  };
  const proformaOf = m => stageProforma(pfs, m, ms);
  const advPct = num(c.advance_pct) || 0, adv = ms.find(m => m.kind === 'advance'), advPf = adv ? proformaOf(adv) : null;
  pin('advance_due', advPct > 0 && c.signed_on && advPf?.issued_on && advPf?.sent_at ? add(maxIso(c.signed_on, advPf.issued_on, advPf.sent_at), ADVANCE_DUE_WD) : null);
  const base = pin('base_date', advPct > 0 ? adv?.paid_at ?? null : c.signed_on ?? null);
  const none = { active: false, from: null, lift: null, open: false, reasons: [] };
  const P = num(c.internal_prod_days), I = num(c.install_days), F = num(c.final_payment_days);
  const D0 = service ? null : num(c.internal_delivery_days) ?? (num(c.prod_delivery_days) != null && P != null ? num(c.prod_delivery_days) - P : null);
  const D = D0 != null && D0 < 0 ? null : D0;   // internal production longer than the contract term: no delivery date rather than one before production ends
  if (!base) {
    // what the contract waits for, in its order: the signature first, then the advance (a contract row always has its
    // status; an engine call without one keeps the advance rule)
    out.status = c.status != null && c.status !== 'signed' ? 'awaiting_signature' : advPct > 0 ? 'awaiting_advance' : 'awaiting_signature';
    for (const f of TERM_FIELDS) if (!out[f]) pin(f, null);
    // the end of the contract by its kind (a hand-set date counts): the delivery for supply only, else the montage end
    const contract_end = (supplyOnly ? out.delivery_deadline : out.install_end)?.value ?? null;
    return { ...out, contract_end, pause: none, delivery_anchor: null, internal_delivery_days: D, card4: { from: null, to: null, shift_wd: 0 } };
  }
  const day0Span = (anchor, n) => !anchor || n == null ? null : convention === 'B' && n > 0 && cal.isWorkday(anchor) ? add(anchor, n - 1) : add(anchor, n);
  let planned = null, deliveryDeadline = null, anchor = null, pause = none;
  if (!service) {
    // C1-71: a hand-set production start carries its end with it (P working days from that start); else production runs from Ден 0
    const prodStart = pin('prod_start', next(base));
    const prodEnd = pin('prod_end', ov.has('prod_start') ? (prodStart && P != null ? (P > 0 ? add(prodStart, P - 1) : prodStart) : null) : day0Span(base, P));
    planned = pin('planned_delivery_end', prodEnd && D != null ? add(prodEnd, D) : null);   // unpaused: only for the interim due date
    if (prodEnd) {
      pause = pauseOf(c, ms, facts, next(prodEnd), { add, next, today }, proformaOf);
      anchor = pause.active ? pause.lift ?? maxIso(prodEnd, today) : prodEnd;
      out.forecast = pause.active && pause.open;
    }
    // C1-71: the same for the delivery — a hand-set start, then D working days from it
    const deliveryStart = pin('delivery_start', anchor ? next(anchor) : null);
    deliveryDeadline = pin('delivery_deadline', ov.has('delivery_start') ? (deliveryStart && D != null ? (D > 0 ? add(deliveryStart, D - 1) : deliveryStart) : null)
      : anchor && D != null ? add(anchor, D) : null);
  } else for (const f of ['prod_start', 'prod_end', 'planned_delivery_end', 'delivery_start', 'delivery_deadline']) pin(f, null);
  const hasInterim = ms.some(m => m.kind === 'interim' && (m.gross ?? m.amount ?? 0) > 0);
  const pinnedDelivery = ov.has('delivery_deadline') || ov.has('delivery_start') ? out.delivery_deadline?.value ?? null : null;
  pin('interim_due', hasInterim && (pinnedDelivery || planned) ? add(pinnedDelivery || planned, -5) : null);
  let installEnd = null;
  if (!supplyOnly) {
    const installStart = pin('install_start', service ? next(base) : deliveryDeadline ? next(deliveryDeadline) : null);
    installEnd = pin('install_end', installStart && I > 0 ? add(installStart, I - 1) : null);
  } else { pin('install_start', null); pin('install_end', null); }
  const end = supplyOnly ? deliveryDeadline : installEnd;
  // decision 11 (L1-37/L2-89): a supply-only contract's final payment runs from the ППП that closes the delivery (Section А, or
  // every order of the КС delivered in Logistics); until then from the delivery deadline. Supply + montage: from the montage end.
  const finalFrom = supplyOnly && facts.delivery_ppp ? facts.delivery_ppp : end;
  pin('final_due', finalFrom && F != null ? add(finalFrom, F) : null);
  // card 4: Ден 0 → end of the contract, and how many working days the pause moved the end
  const pinned = f => ov.has(f) ? ov.get(f).value : undefined;
  const endFrom = a => {
    const ds = pinned('delivery_start') ?? (a ? next(a) : null);
    const dd = pinned('delivery_deadline') ?? (ov.has('delivery_start') ? (ds && D != null ? (D > 0 ? add(ds, D - 1) : ds) : null) : a && D != null ? add(a, D) : null);
    if (supplyOnly) return dd;
    const is = pinned('install_start') ?? (dd ? next(dd) : null);
    return pinned('install_end') ?? (is && I > 0 ? add(is, I - 1) : null);
  };
  const unpausedEnd = service || !pause.active ? end : endFrom(out.prod_end?.value ?? null);
  let shift = 0;
  if (unpausedEnd && end && end > unpausedEnd) for (let d = unpausedEnd; d < end; d = next(d)) if (++shift > CARD4_CAP) { shift = null; break; }
  return { ...out, contract_end: end, pause, delivery_anchor: anchor, internal_delivery_days: D, card4: { from: base, to: end, shift_wd: shift } };
}
/** PAUSE (DESIGN §5.3), judged at d0 = first working day after production. A condition met before d0 does not hold.
 *  Financial: an interim stage not fully booked, whose proforma was not sent by d0 or whose 3 working days of grace are
 *  over. C1-61: a grace still running at d0 is judged when it ends — paid by then, no hold; unpaid, the hold starts the
 *  working day after the grace (while today is still inside the grace nothing holds yet).
 *  Readiness: the readiness letter is required and its date is not before d0. The pause lifts on the later of the
 *  conditions that hold; while one of them has no date yet the pause is open. */
function pauseOf(c, ms, facts, d0, { add, next, today }, proformaOf) {
  const holds = [], money = [];
  for (const m of ms) {
    if (m.kind !== 'interim' || !((m.gross ?? m.amount ?? 0) > 0) || (m.paid_at && m.paid_at < d0)) continue;
    const pf = proformaOf(m), sent = pf?.sent_at && pf.sent_at < d0 ? pf.sent_at : null;
    const graceEnd = sent ? add(sent, 3) : null;
    if (!sent || d0 > graceEnd) { money.push({ from: d0, lift: m.paid_at || null }); continue; }
    if (m.paid_at ? m.paid_at <= graceEnd : today <= graceEnd) continue;
    money.push({ from: next(graceEnd), lift: m.paid_at || null });
  }
  if (money.length) holds.push({ reason: 'payment', from: minIso(...money.map(h => h.from)), lift: money.every(h => h.lift) ? maxIso(...money.map(h => h.lift)) : null });
  const rd = facts.readiness_date || null;
  if (Number(c.readiness_letter_required) && !(rd && rd < d0)) holds.push({ reason: 'readiness', from: d0, lift: rd });
  if (!holds.length) return { active: false, from: null, lift: null, open: false, reasons: [] };
  const open = holds.some(h => !h.lift);
  return { active: true, from: minIso(...holds.map(h => h.from)), lift: open ? null : maxIso(...holds.map(h => h.lift)), open, reasons: holds.map(h => h.reason) };
}
/** The calendar every working-day term uses: official holidays + the decree days stored in holiday_adjustments. */
export function workCalendar(db) {
  return makeWorkCalendar(db.prepare('SELECT day, kind FROM holiday_adjustments').all());
}
/** The working days of an activity, start and end included (C1-01: the schedule is laid out in working days, so it is
 *  measured in them too — „Дни“, people and quantity per day, the planned %). At least 1 for a dated activity; a span
 *  longer than ten years is counted in calendar days (no stored value can stall the server). */
export function workdaysIn(cal, s, e) {
  if (!s) return null;
  const end = e || s, span = Math.round((Date.parse(end) - Date.parse(s)) / 86400000);
  if (!(span >= 0)) return 1;
  if (span > 3660) return span + 1;
  let n = 0;
  for (let d = s; d <= end; d = new Date(Date.parse(d) + 86400000).toISOString().slice(0, 10)) if (cal.isWorkday(d)) n++;
  return Math.max(1, n);
}

/** Logistics canonical status names (DESIGN §4): one machine for the module, the object tab and the contract calendar. */
export const ORDER_PHASE_LABELS = {
  not_ordered: 'Не е поръчано', awaiting_advance: 'Очаква аванс', in_production: 'В производство',
  // decision 12 (11.12.2026): ready but waiting for the final payment is still „В производство“, with the note
  ready_hold: 'В производство (готово — чака плащане)', seeking_transport: 'Търси се превоз / Бланки', in_transit: 'На път / В транзит',
  delivered: 'Доставено на обект', late: 'Забавено / Просрочено', cancelled: 'Отменено', ordered: 'Не е поръчано',
  technical: 'Поръчано от Технически' };

/** Supplier-order terms (DESIGN §5.4). `o` is the order row plus the ledger dates (`advance_paid_at`, `final_paid_at`).
 *  Nothing is stored: every read recomputes from the ledger and the active term_overrides rows. */
export function orderTerms(o, ctx = {}) {
  const cal = ctx.cal || plainCalendar, today = ctx.today || new Date().toISOString().slice(0, 10);
  const work = o.days_unit === 'working';
  const add = (iso, n) => iso == null || n == null ? null : work ? cal.addWorkdays(iso, n) : addDays(iso, n);
  const rows = Array.isArray(ctx.overrides) ? ctx.overrides : [...(ctx.overrides instanceof Map ? ctx.overrides.values() : Object.values(ctx.overrides || {}))];
  const active = rows.filter(r => !r.superseded_at).sort((a, b) => a.id - b.id);
  const paidPin = active.filter(r => r.field === 'advance_paid_at').at(-1);
  const advance_booked_at = paidPin?.value || o.advance_paid_at || null;
  // L1-58/59/64: production runs from the booked advance; the order date is day 0 only for an order that needs no advance
  const anchor = advance_booked_at || ((o.advance_eur || 0) > 0 ? null : o.ordered_on) || null;
  // decision 7 (L1-65, the spec's example 02.12 + 15 р.д. = 22.12): the advance day is production day 1 when it is a working
  // day (setting order_day0_convention, 'B'); 'A' counts from the next day. A calendar-day order keeps its arithmetic.
  const conv = ctx.convention || 'B';
  const span = (iso, n) => iso == null || n == null ? null
    : work && conv === 'B' && Number(n) > 0 ? (cal.isWorkday(iso) ? cal.addWorkdays(iso, Number(n) - 1) : cal.addWorkdays(iso, Number(n))) : add(iso, n);
  const formulaReady = anchor ? span(anchor, o.prod_days) : null;
  const allDelays = rows.filter(r => r.field === 'ready_date' && r.kind === 'producer_delay').sort((a, b) => b.id - a.id);
  const delay = active.filter(r => r.field === 'ready_date' && r.kind === 'producer_delay').at(-1) || null;
  const delays = allDelays;
  const ready_date = delay?.value || formulaReady;
  const waiting = (o.advance_eur || 0) > 0 && !advance_booked_at;
  const ready_forecast = waiting && o.prod_days != null ? span(today, o.prod_days) : null;
  const road = active.filter(r => r.field === 'expected_arrival' && r.kind === 'road_delay').sort((a, b) => b.id - a.id)[0] || null;
  // the goods leave when they are ready and released: with „Изисква окончателно плащане“ not before the final payment is
  // booked (the Orders list's rule „доставка = доплащане + транспорт“ — one formula now that it reads these terms)
  const released = o.final_paid_at && o.release_condition !== 'deferred' ? maxIso(o.final_paid_at, ready_date) : null;
  const departure = ctx.departure_date || released || null;
  // L2-83: a trip that left carries its own arrival (departure + its transport days, or what Logistics typed); a road delay
  // reported on the way moves it again
  const expected_arrival = road?.value || ctx.trip_arrival || (departure ? add(departure, o.transport_days) : ready_date ? add(ready_date, o.transport_days) : null);
  // L1-61: while the advance waits, the arrival is a forecast too — held against the same deadline
  const forecast_arrival = ready_forecast ? add(ready_forecast, o.transport_days ?? 0) : null;
  const deadline = ctx.contract_deadline || null;
  return {
    advance_booked_at, advance_correction: paidPin ? { value: paidPin.value, reason: paidPin.reason, at: paidPin.created_at, by: paidPin.created_by } : null,
    ready_date, ready_signal_on: ready_date ? cal.addWorkdays(ready_date, -7) : null, forecast_arrival, deadline,
    ready_forecast, expected_arrival, producer_delay: delay ? { value: delay.value, reason: delay.reason, at: delay.created_at } : null,
    delay_history: delays.map(d => ({ id: d.id, value: d.value, reason: d.reason, at: d.created_at, by: d.created_by })),
    at_risk: !!(deadline && ((expected_arrival && expected_arrival > deadline) || (forecast_arrival && forecast_arrival > deadline))),
    // L2-91: a delay the road reported holds until the goods are delivered
    road_delay: road ? { value: road.value, reason: road.reason, at: road.created_at } : null,
    forecast: waiting };
}

/** One derived phase machine (DESIGN §4.2). Stored facts only decide it; the phase itself is never stored. */
export function orderPhase(order, items = [], deliveries = [], terms = {}, today = new Date().toISOString().slice(0, 10)) {
  if (order.status === 'cancelled') return { phase: 'cancelled', label: ORDER_PHASE_LABELS.cancelled, late: false };
  const live = deliveries.filter(d => d.status !== 'cancelled');
  const orderedQty = items.reduce((s, i) => s + Number(i.qty || 0), 0);
  const deliveredQty = items.reduce((s, i) => s + Number(i.delivered_qty || 0), 0);
  let phase;
  if (orderedQty > 0 && deliveredQty >= orderedQty - 1e-9) phase = 'delivered';
  else if (live.some(d => d.status === 'in_transit')) phase = 'in_transit';
  else if (live.some(d => d.status === 'planned')) phase = 'seeking_transport';
  else if (order.status === 'delivered') phase = 'delivered';
  else if (order.ready_confirmed_at) phase = (order.release_condition === 'deferred' || order.final_paid_at) ? 'seeking_transport' : 'ready_hold';
  else if ((order.advance_eur || 0) > 0 && !order.advance_paid_at) phase = 'awaiting_advance';
  else phase = 'in_production';
  // L1-28/36: delivered is green whatever the dates were; decision 10 / L1-70: a producer delay is red until the goods leave.
  // The one rule of „Забавено / Просрочено“ (L2-71/91/92) — the order, its trips, the calendar and the reminders read it:
  // the arrival passes the deadline, the ready date passed while the goods are not ready (L2-71: goods confirmed ready and
  // waiting for the payment are not late by their ready date), a road delay, the contract's delivery deadline passed, or a
  // trip on the road past its arrival.
  const preReady = ['awaiting_advance', 'in_production'].includes(phase);
  const beforeShipping = preReady || phase === 'ready_hold';
  // the reasons that belong to the order's goods as a whole; the arrival ones (at risk, road, on the road past the date) a
  // trip judges by its own date (delivery_state.js — review wf_406a3f68, L0/L5)
  const goods_late = phase !== 'delivered' && !!((terms.ready_date && today > terms.ready_date && preReady) || (terms.producer_delay && beforeShipping)
    || (terms.deadline && today > terms.deadline));
  const late = goods_late || (phase !== 'delivered' && !!(terms.at_risk || terms.road_delay
    || (phase === 'in_transit' && terms.expected_arrival && terms.expected_arrival < today)));
  let label = late ? ORDER_PHASE_LABELS.late : ORDER_PHASE_LABELS[phase];
  if (order.owner_dept === 'technical' && ['awaiting_advance', 'in_production', 'ready_hold'].includes(phase) && !late) label = ORDER_PHASE_LABELS.technical;
  return { phase, label, late, goods_late };
}

/** The one place an order's terms are read from the database (the Orders list, Logistics, the contract calendar and the
 *  reminder sweep all call it): the ledger dates, the order's term_overrides, the working calendar, the day-0 setting and
 *  the deadline. Decision 8: the arrival is held against the contract's delivery deadline (its end when there is none). */
export function orderTermsOf(db, order, today = new Date().toISOString().slice(0, 10)) {
  const merged = { ...order, ...orderDates(db, order) };
  const overrides = db.prepare("SELECT * FROM term_overrides WHERE entity_type = 'supplier_order' AND entity_id = ? ORDER BY id").all(order.id);
  // the trip on the road (else the one waiting to leave) — its departure and its arrival are the order's
  const trip = db.prepare(`SELECT departure_date, expected_arrival, status FROM deliveries WHERE supplier_order_id = ? AND status IN ('in_transit', 'planned')
    ORDER BY CASE status WHEN 'in_transit' THEN 0 ELSE 1 END, id DESC LIMIT 1`).get(order.id);
  const terms = orderTerms(merged, { cal: workCalendar(db), overrides, today, contract_deadline: orderDeadlineOf(db, order.project_id),
    departure_date: trip?.departure_date || null, trip_arrival: trip?.status === 'in_transit' ? trip.expected_arrival || null : null,
    convention: db.prepare("SELECT value FROM settings WHERE key = 'order_day0_convention'").get()?.value || 'B' });
  return { merged, overrides, terms };
}
/** L1-16: what a КС line's transport waits for — its live order and that order's readiness date (empty before the advance). */
export function lineTransportDue(db, lineId, today = new Date().toISOString().slice(0, 10)) {
  const o = db.prepare(`SELECT o.* FROM supplier_orders o JOIN supplier_order_items i ON i.order_id = o.id
    WHERE i.project_line_id = ? AND o.status != 'cancelled' ORDER BY o.id DESC LIMIT 1`).get(lineId);
  return { order: o || null, ready: o ? orderTermsOf(db, o, today).terms.ready_date : null };
}
export function supplierOrderPhase(db, order, today = new Date().toISOString().slice(0, 10)) {
  const { merged, terms, overrides } = orderTermsOf(db, order, today);
  const items = db.prepare('SELECT * FROM supplier_order_items WHERE order_id = ?').all(order.id)
    .map(i => ({ ...i, delivered_qty: db.prepare(`SELECT COALESCE(SUM(x.qty),0) q FROM delivery_items x JOIN deliveries dd ON dd.id = x.delivery_id WHERE x.supplier_order_item_id = ? AND dd.status = 'delivered'`).get(i.id).q || 0 }));
  const deliveries = db.prepare('SELECT id, status FROM deliveries WHERE supplier_order_id = ?').all(order.id);
  // L1-57: a corrected booked-advance date counts for the phase as it counts for the terms
  const ph = orderPhase({ ...merged, advance_paid_at: terms.advance_booked_at || null }, items, deliveries, terms, today);
  return { order, merged, terms, ph, deliveries, items, overrides };
}
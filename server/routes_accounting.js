// Счетоводство: проформи, приходи/разходи, заявки за плащане с одобрение от Управител, настаняване, финансов преглед по обект и портфолио.
import crypto from 'node:crypto';
import { tx, nextCode } from './db.js';
import { HttpError, bad, need, can, canSeeProject, scopeRows, redactMoney, audit, record, updateRow, emit, notify, on, onNotify, setting, resolveApproval, setOverride } from './core.js';
import { withLinks } from './links.js';
import { roleOf } from './roles.js';
import { proformaState, orderDates, localToday, stageForProforma, NOT_PF_INVOICE } from './payments.js';
import { recordPayment, paymentAmount } from './routes_payments.js';
import { bankDate, settleRow } from './ledger_rules.js';
import { finance, personCard, supplierOrderView, round2, workCalendar, supplierOrderPhase } from './calc.js';
import { termsFor } from './terms.js';
import { h, pick, num, reqStr, reqDate, typed, bool } from './app.js';
import { registerEditor } from './editors.js';
import { shiftMontagePlan } from './montage_shift.js';

const today = () => new Date().toISOString().slice(0, 10);
const PROFORMA_KINDS = ['advance', 'interim', 'final', 'other'];
const TX_STATUSES = ['planned', 'committed', 'paid', 'voided'];
// §14.1: the workbook's hand-typed „вид" column becomes a fixed vocabulary; category stays free text below it
// what each kind may be: a cost or transfer goes out, a client document or receipt comes in; card and other go both ways
const KIND_DIR = { supplier_doc: 'out', fiscal: 'out', no_doc: 'out', labour: 'out', store: 'out', bank_out: 'out', client: 'in', proforma: 'in', bank_in: 'in' };
const TX_KINDS = ['client', 'supplier_doc', 'bank_in', 'bank_out', 'proforma', 'labour', 'fiscal', 'card', 'no_doc', 'store', 'other'];
const TX_METHODS = ['bank', 'cash', 'card', 'eurowag'];
// decision 22 (L1-34): „Доставено на обект“ comes only from the ППП of the trips (decision 9) — by hand an order is only
// cancelled, or 'ordered' to reset it to the derived status
const SO_MANUAL_STATUSES = ['ordered', 'cancelled'];

export default function mountAccounting(app, db) {
  const project = id => db.prepare('SELECT * FROM projects WHERE id = ?').get(id);
  const needPid = (req, pid, action = 'read') => { need(req.user, 'finance', action); if (pid != null) { if (!project(pid)) throw new HttpError(404, 'Обектът не е намерен'); needProjectGuard(req.user, pid); } };
  const needProjectGuard = (u, pid) => { if (!canSeeProject(db, u, pid)) throw new HttpError(403, 'Нямате достъп до този обект'); };

  const optProject = (req, v) => { const pid = v == null || v === '' ? null : Number(v); if (pid != null && !project(pid)) throw new HttpError(404, 'Обектът не е намерен'); if (pid != null) needProjectGuard(req.user, pid); return pid; };

  // ---- views
  const proformaView = `SELECT f.*, p.code AS project_code, p.name AS project_name, c.name AS customer_name, u.full_name AS created_by_name
    FROM proformas f JOIN projects p ON p.id = f.project_id JOIN customers c ON c.id = p.customer_id LEFT JOIN users u ON u.id = f.created_by`;
  const txView = `SELECT t.*, p.code AS project_code, p.name AS project_name, c.name AS customer_name, pf.code AS proforma_code, u.full_name AS created_by_name,
      ap.name AS person_name, cc.name AS cost_center_name, ast.name AS asset_name, ast.plate AS asset_plate, d.code AS document_code,
      (SELECT COALESCE(SUM(c2.amount), 0) FROM transactions c2 WHERE c2.document_id = t.id AND c2.status = 'paid') AS paid_sum
    FROM transactions t LEFT JOIN projects p ON p.id = t.project_id LEFT JOIN customers c ON c.id = p.customer_id
    LEFT JOIN proformas pf ON pf.id = t.proforma_id LEFT JOIN users u ON u.id = t.created_by
    LEFT JOIN accountable_persons ap ON ap.id = t.person_id LEFT JOIN cost_centers cc ON cc.id = t.cost_center_id
    LEFT JOIN assets ast ON ast.id = t.asset_id LEFT JOIN transactions d ON d.id = t.document_id`;
  // open balance lives on document rows: what the invoice is still owed after its settlement rows
  const viaProforma = t => roleOf(t) === 'income_doc' && t.proforma_id ? db.prepare(`SELECT COALESCE(SUM(amount), 0) s FROM transactions t WHERE proforma_id = ? AND document_id IS NULL AND id != ? AND direction = 'in' AND status = 'paid' AND ${NOT_PF_INVOICE('t')}`).get(t.proforma_id, t.id).s : 0;
  const withOpen = t => t ? withOpenRaw({ ...t, paid_sum: (t.paid_sum || 0) + viaProforma(t) }) : t;
  const withOpenRaw = t => t ? { ...t, open_amount: roleOf(t) === 'stock' || t.document_id != null || t.status === 'voided' || t.status === 'reported' ? null : t.paid_sum ? round2(Math.max(0, t.amount - t.paid_sum)) : t.status === 'paid' ? 0 : t.amount } : t;
  const pfView = f => f ? { ...f, ...proformaState(db, f) } : f;
  const orderItems = orderId => db.prepare(`SELECT i.id, i.project_line_id, i.qty, l.code AS line_code, l.description, l.unit, l.qty AS contracted_qty,
      COALESCE((SELECT SUM(x.qty) FROM delivery_items x JOIN deliveries dd ON dd.id = x.delivery_id WHERE x.supplier_order_item_id = i.id AND dd.status = 'delivered'), 0) AS delivered_qty
    FROM supplier_order_items i JOIN project_lines l ON l.id = i.project_line_id WHERE i.order_id = ? ORDER BY i.id`).all(orderId);
  // L1-34/60/64/67/68: the Orders list reads the phase machine and the terms of the object tab and the contract calendar
  // (supplierOrderPhase → orderTermsOf) — one reading, so day 0, a producer delay and the forecast reach this screen too
  const soOut = o => {
    const today = localToday(), { terms, ph } = supplierOrderPhase(db, o, today);
    return { ...supplierOrderView(o, orderDates(db, o), today, workCalendar(db), terms), items: orderItems(o.id), terms, phase: ph.phase, phase_label: ph.label, late: ph.late };
  };
  const prView = `SELECT r.*, p.code AS project_code, p.name AS project_name, c.name AS customer_name, u.full_name AS requested_by_name,
      a.decided_by AS approval_decided_by, du.full_name AS decided_by_name, a.decision_note AS approval_note
    FROM payment_requests r LEFT JOIN projects p ON p.id = r.project_id LEFT JOIN customers c ON c.id = p.customer_id
    LEFT JOIN users u ON u.id = r.requested_by LEFT JOIN approvals a ON a.id = r.approval_id LEFT JOIN users du ON du.id = a.decided_by`;
  const accoView = `SELECT a.*, p.code AS project_code, p.name AS project_name, c.name AS customer_name, u.full_name AS created_by_name
    FROM accommodations a JOIN projects p ON p.id = a.project_id JOIN customers c ON c.id = p.customer_id LEFT JOIN users u ON u.id = a.created_by`;

  const wherePid = (req, col = 'project_id') => req.query.project_id != null && req.query.project_id !== '' ? `${col} = ?` : null;

  // ---- портфолио: финансови показатели по всички видими обекти
  app.get('/api/accounting', h(req => {
    need(req.user, 'finance');
    const rows = db.prepare(`SELECT p.id, p.code, p.name, p.status, c.name AS customer_name FROM projects p JOIN customers c ON c.id = p.customer_id
      WHERE p.archived = 0 ORDER BY p.id DESC`).all()
      .filter(p => canSeeProject(db, req.user, p.id))
      .map(p => ({ ...p, ...finance(db, p.id) }));
    const KEYS = ['contract_value', 'offer_value', 'cost_price', 'planned_expenses', 'actual_expenses', 'payments_made', 'payments_received',
      'invoiced', 'receivables', 'not_invoiced', 'payables', 'planned_out', 'remaining_budget', 'planned_result', 'result_to_date', 'forecast_result', 'earned_value', 'earned_cost'];
    const totals = Object.fromEntries(KEYS.map(k => [k, Math.round(rows.reduce((s, r) => s + (r[k] || 0), 0) * 100) / 100]));
    return { projects: rows, totals };
  }));

  // ---- финансов преглед по обект: изчислените показатели + записите
  app.get('/api/projects/:pid/finance', h(req => {
    needPid(req, Number(req.params.pid));
    const pid = Number(req.params.pid);
    const w = [pid];
    return { ...finance(db, pid),
      // each row carries the link to where it is managed (Accounting tab + row)
      proformas: withLinks(db.prepare(`${proformaView} WHERE f.project_id = ? ORDER BY f.id DESC`).all(...w).map(pfView), 'proforma'),
      transactions: withLinks(db.prepare(`${txView} WHERE t.project_id = ? ORDER BY t.tx_date DESC, t.id DESC`).all(...w).map(withOpen), 'transaction'),
      payment_requests: withLinks(db.prepare(`${prView} WHERE r.project_id = ? ORDER BY r.id DESC`).all(...w), 'payment_request'),
      accommodations: withLinks(db.prepare(`${accoView} WHERE a.project_id = ? ORDER BY a.id DESC`).all(...w), 'accommodation') };
  }));

  // ---- Проформи
  app.get('/api/proformas', h(req => {
    need(req.user, 'finance');
    const w = wherePid(req, 'f.project_id');
    return scopeRows(db, req.user, db.prepare(`${proformaView}${w ? ' WHERE ' + w : ''} ORDER BY f.id DESC`).all(...(w ? [Number(req.query.project_id)] : []))).map(pfView);
  }));
  app.post('/api/proformas', h(req => tx(db, () => {
    need(req.user, 'finance', 'write');
    const b = req.body || {};
    const pid = optProject(req, b.project_id);
    if (pid == null) throw bad('Обектът е задължителен');
    if (!db.prepare('SELECT 1 FROM contracts WHERE project_id = ?').get(pid)) throw bad('Проформа се издава само за обект с договор');
    const kind = b.kind || 'advance';
    if (!PROFORMA_KINDS.includes(kind)) throw bad('Невалиден вид проформа');
    const amount = num(b.amount, 'Сума', { min: 0.000001 });
    const vat = b.vat_pct != null && b.vat_pct !== '' ? num(b.vat_pct, 'ДДС %') : Number(setting(db, 'vat_pct', '20'));
    const f = { code: nextCode(db, 'PF'), project_id: pid, kind, amount, vat_pct: vat,
      issued_on: reqDate(b.issued_on, 'Дата на издаване', { required: false }) || today(),
      due_on: reqDate(b.due_on, 'Срок на плащане', { required: false }),
      note: b.note || null, created_by: req.user.id };
    // Q4: the stage it bills — the one named, or the next stage of its kind still without a proforma
    const stage = stageForProforma(db, { project_id: pid, kind }, b.contract_payment_id);
    if (stage.error) throw bad(stage.error);
    const id = Number(db.prepare('INSERT INTO proformas(code, project_id, kind, amount, vat_pct, issued_on, due_on, status, note, created_by, contract_payment_id) VALUES (?,?,?,?,?,?,?,?,?,?,?)')
      .run(f.code, f.project_id, f.kind, f.amount, f.vat_pct, f.issued_on, f.due_on, 'issued', f.note, f.created_by, stage.id).lastInsertRowid);
    audit(db, req.user, { project_id: pid, entity_type: 'proforma', entity_id: id, action: 'issue', after: { code: f.code, amount, kind, contract_payment_id: stage.id }, module: 'accounting' });
    emit(db, req.user, { type: 'proforma.issued', origin: 'accounting', project_id: pid, entity_type: 'proforma', entity_id: id,
      dedupe_key: `proforma.issued:${id}`, next: { code: f.code, amount, kind }, affected: ['accounting', 'management'] });
    return pfView(db.prepare(`${proformaView} WHERE f.id = ?`).get(id));
  })));
  // one write path (server/editors.js): an approved change request edits a proforma through editProforma — the create rules;
  // its status follows the payments and the cancel action, so it is not edited here
  const PROFORMA_EDIT = ['kind', 'amount', 'vat_pct', 'issued_on', 'due_on', 'note'];
  const editProforma = (user, rawId, body) => {
    const pf = db.prepare('SELECT * FROM proformas WHERE id = ?').get(Number(rawId));
    if (!pf) throw new HttpError(404, 'Няма такава проформа');
    if (proformaState(db, pf).status === 'cancelled') throw bad('Отменена проформа не се променя');
    const f = pick(body || {}, PROFORMA_EDIT);
    if (f.kind !== undefined && !PROFORMA_KINDS.includes(f.kind)) throw bad('Невалиден вид проформа');
    if (f.amount !== undefined) f.amount = num(f.amount, 'Сума', { min: 0.000001 });
    if (f.vat_pct !== undefined) f.vat_pct = num(f.vat_pct, 'ДДС %');
    if (f.issued_on !== undefined) f.issued_on = reqDate(f.issued_on, 'Дата на издаване');
    if (f.due_on !== undefined) f.due_on = reqDate(f.due_on, 'Срок на плащане', { required: false });
    if (['amount', 'vat_pct', 'kind'].some(k => f[k] !== undefined) && db.prepare("SELECT 1 FROM transactions WHERE proforma_id = ? AND status IN ('paid', 'reported')").get(pf.id))
      throw bad('По проформата има плащане — сума, ДДС и вид не се променят');
    if (pf.sent_at && (f.issued_on ?? pf.issued_on) > pf.sent_at) throw bad('Проформата не може да е изпратена преди датата на издаване');
    if (!Object.keys(f).length) return pf;
    updateRow(db, 'proformas', pf.id, f);
    // Q4: a proforma of another kind no longer bills its old stage: it takes the next free stage of the new kind by the same rule
    if (f.kind !== undefined && f.kind !== pf.kind) {
      const now = db.prepare('SELECT * FROM proformas WHERE id = ?').get(pf.id);
      db.prepare('UPDATE proformas SET contract_payment_id = ? WHERE id = ?').run(stageForProforma(db, now).id, pf.id);
    }
    record(db, user, { type: 'proforma.updated', project_id: pf.project_id, entity_type: 'proforma', entity_id: pf.id, action: 'update', before: pick(pf, Object.keys(f)), after: f, module: 'accounting' });
    return db.prepare('SELECT * FROM proformas WHERE id = ?').get(pf.id);
  };
  registerEditor(db, 'proforma', PROFORMA_EDIT, editProforma);
  app.post('/api/proformas/:id/:action', h(req => tx(db, () => {
    need(req.user, 'finance', 'write');
    const pf = db.prepare('SELECT * FROM proformas WHERE id = ?').get(Number(req.params.id));
    if (!pf) throw new HttpError(404, 'Няма такава проформа');
    needProjectGuard(req.user, pf.project_id);
    const action = req.params.action, state = proformaState(db, pf);
    if (action === 'cancel') {
      if (state.status === 'cancelled') throw bad('Проформата вече е отменена');
      if (db.prepare("SELECT 1 FROM transactions WHERE proforma_id = ? AND status IN ('paid', 'reported')").get(pf.id)) throw bad('По проформата има плащане — не се отменя');
      db.prepare("UPDATE proformas SET status = 'cancelled', row_version = row_version + 1 WHERE id = ?").run(pf.id);
      audit(db, req.user, { project_id: pf.project_id, entity_type: 'proforma', entity_id: pf.id, action: 'cancel', before: { status: pf.status }, after: { status: 'cancelled' }, module: 'accounting' });
      emit(db, req.user, { type: 'proforma.cancelled', origin: 'accounting', project_id: pf.project_id, entity_type: 'proforma', entity_id: pf.id,
        dedupe_key: `proforma.cancelled:${pf.id}:${pf.row_version}`, prev: { status: 'issued' }, next: { status: 'cancelled' }, affected: ['accounting'] });
      return pfView(db.prepare(`${proformaView} WHERE f.id = ?`).get(pf.id));
    }
    // DESIGN §5.2/5.3: the day the proforma went to the client is entered once; it starts the advance term and the interim grace
    if (action === 'sent') {
      if (state.status === 'cancelled') throw bad('Отменена проформа не се изпраща');
      if (pf.sent_at) throw bad(`Датата на изпращане вече е записана: ${pf.sent_at}`);
      const sent = reqDate(req.body?.sent_at, 'Дата на изпращане', { required: false }) || localToday();
      if (sent > localToday()) throw bad('Датата на изпращане не може да е в бъдещето');
      if (sent < pf.issued_on) throw bad('Проформата не може да е изпратена преди датата на издаване');
      db.prepare('UPDATE proformas SET sent_at = ?, row_version = row_version + 1 WHERE id = ?').run(sent, pf.id);
      // 2.3: the advance of a working-day contract falls due when the engine says — 5 р.д. from the later of signing, issue and this day
      const ctr = db.prepare('SELECT * FROM contracts WHERE project_id = ?').get(pf.project_id), t = termsFor(db, ctr);
      const stageKind = pf.contract_payment_id ? db.prepare('SELECT kind FROM contract_payments WHERE id = ?').get(pf.contract_payment_id)?.kind : pf.kind;
      const due = t && stageKind === 'advance' ? t.advance_due?.value ?? null : null, moved = !!due && due !== pf.due_on;
      if (moved) db.prepare('UPDATE proformas SET due_on = ? WHERE id = ?').run(due, pf.id);
      record(db, req.user, { type: 'contract_payment.changed', project_id: pf.project_id, entity_type: 'proforma', entity_id: pf.id, action: 'sent',
        before: { sent_at: null, ...(moved ? { due_on: pf.due_on } : {}) }, after: { sent_at: sent, ...(moved ? { due_on: due } : {}) }, module: 'accounting' });
      return pfView(db.prepare(`${proformaView} WHERE f.id = ?`).get(pf.id));
    }
    if (action !== 'paid') throw bad('Непозната операция');
    if (state.status === 'cancelled') throw bad('Отменена проформа не може да бъде платена');
    const out = (row, deduped) => ({ proforma: pfView(db.prepare(`${proformaView} WHERE f.id = ?`).get(pf.id)), transaction: withOpen(db.prepare(`${txView} WHERE t.id = ?`).get(row.id)), deduped });
    if (state.status === 'paid' && !req.body?.uid) return out(db.prepare("SELECT id FROM transactions WHERE proforma_id = ? AND status = 'paid' ORDER BY id DESC").get(pf.id), true);
    const b = req.body || {}, tx_date = bankDate(b.paid_at), amount = b.amount == null || b.amount === '' ? round2(state.gross - state.paid) : paymentAmount(b.amount);
    const cust = db.prepare('SELECT c.name FROM customers c JOIN projects p ON p.customer_id = c.id WHERE p.id = ?').get(pf.project_id);
    const r = recordPayment(db, req.user, { project_id: pf.project_id, direction: 'in', status: 'paid', uid: b.uid, amount, tx_date, separate: b.separate === true, proforma: pf, vat_pct: pf.vat_pct,
      category: pf.kind, counterparty: cust?.name, document_ref: pf.code, note: b.note });
    audit(db, req.user, { project_id: pf.project_id, entity_type: 'proforma', entity_id: pf.id, action: 'paid', before: { paid: state.paid }, after: { transaction_id: r.payment.id, amount }, module: 'accounting' });
    if (proformaState(db, pf).status === 'paid') emit(db, req.user, { type: 'proforma.paid', origin: 'accounting', project_id: pf.project_id, entity_type: 'proforma', entity_id: pf.id,
      dedupe_key: `proforma.paid:${pf.id}:${r.payment.id}`, prev: { status: 'issued' }, next: { status: 'paid', amount: pf.amount }, affected: ['accounting'] });
    return out(r.payment, r.deduped);
  })));

  // ---- Транзакции (приходи и разходи)
  const txFilters = req => {
    const w = [], args = [];
    const q = req.query || {};
    if (q.project_id) { w.push('t.project_id = ?'); args.push(Number(q.project_id)); }
    if (q.person_id) { w.push('t.person_id = ?'); args.push(Number(q.person_id)); }
    if (q.cost_center_id) { w.push('t.cost_center_id = ?'); args.push(Number(q.cost_center_id)); }
    if (q.asset_id) { w.push('t.asset_id = ?'); args.push(Number(q.asset_id)); }
    if (q.company) { w.push('t.company = ?'); args.push(String(q.company)); }
    if (q.tx_kind) { w.push('t.tx_kind = ?'); args.push(String(q.tx_kind)); }
    if (q.direction) { w.push('t.direction = ?'); args.push(String(q.direction)); }
    if (q.from) { w.push('t.tx_date >= ?'); args.push(reqDate(q.from, 'От дата')); }
    if (q.to) { w.push('t.tx_date <= ?'); args.push(reqDate(q.to, 'До дата')); }
    if (q.document_id === 'null' || q.roots === '1') w.push('t.document_id IS NULL');
    else if (q.document_id) { w.push('t.document_id = ?'); args.push(Number(q.document_id)); }
    return { sql: w.length ? ' WHERE ' + w.join(' AND ') : '', args };
  };
  app.get('/api/transactions', h(req => {
    need(req.user, 'finance');
    const w = wherePid(req, 't.project_id');
    return scopeRows(db, req.user, db.prepare(`${txView}${w ? ' WHERE ' + w : ''} ORDER BY t.tx_date DESC, t.id DESC`).all(...(w ? [Number(req.query.project_id)] : []))).map(withOpen);
  }));
  /** Transfers that pay no document yet, and rows written before kinds were required: Accounting links or classifies them. */
  app.get('/api/payments/unallocated', h(req => {
    need(req.user, 'finance');
    const w = req.query.project_id ? 'AND t.project_id = ?' : '';
    return scopeRows(db, req.user, db.prepare(`${txView} WHERE t.document_id IS NULL AND t.status NOT IN ('voided', 'reported') ${w} ORDER BY t.tx_date DESC, t.id DESC`).all(...(w ? [Number(req.query.project_id)] : [])))
      .filter(t => { const r = roleOf(t); return (r === 'payment' && t.direction === 'out') || r === 'legacy'; }).map(t => ({ ...withOpen(t), role: roleOf(t) }));
  }));
  // ---- Книга: the single ledger, filtered into views (§14.1) — project / person / company / cost center / period
  app.get('/api/ledger', h(req => {
    need(req.user, 'finance');
    const { sql, args } = txFilters(req);
    const rows = scopeRows(db, req.user, db.prepare(`${txView}${sql} ORDER BY t.tx_date DESC, t.id DESC`).all(...args)).map(withOpen);
    // a document with payments is represented by them; planned and reported rows are not owed yet
    const live = rows.filter(t => !['voided', 'planned', 'reported'].includes(t.status)).map(t => t.document_id == null && t.paid_sum ? { ...t, represented: true } : t);
    // decision 25 (review wf_406a3f68, M3): an invoice on a proforma is no money — its money is the payments on the proforma
    const moved = live.filter(t => t.status === 'paid' && !t.represented && roleOf(t) !== 'stock' && !(t.person_id && t.direction === 'out' && roleOf(t) !== 'advance')
      && !(roleOf(t) === 'income_doc' && t.proforma_id != null));
    const totals = { in: round2(moved.filter(t => t.direction === 'in').reduce((s, t) => s + t.amount, 0)),
      out: round2(moved.filter(t => t.direction === 'out').reduce((s, t) => s + t.amount, 0)),
      open_in: round2(live.filter(t => t.direction === 'in' && t.open_amount > 0).reduce((s, t) => s + t.open_amount, 0)),
      open_out: round2(live.filter(t => t.direction === 'out' && t.open_amount > 0).reduce((s, t) => s + t.open_amount, 0)) };
    const by_company = {};
    for (const t of moved) {
      const k = t.company || '—';
      by_company[k] = by_company[k] || { in: 0, out: 0 };
      by_company[k][t.direction] = round2(by_company[k][t.direction] + t.amount);
    }
    return { rows, totals, by_company, companies: JSON.parse(setting(db, 'finance_companies', '[]')) };
  }));
  // shared field parsing for POST + PATCH (the workbook's money columns as real fields)
  const txFields = (req, b, pid, direction) => {
    const f = {};
    if (b.tx_kind !== undefined) { if (b.tx_kind != null && !TX_KINDS.includes(b.tx_kind)) throw bad('Невалиден вид операция'); if (b.tx_kind && KIND_DIR[b.tx_kind] && KIND_DIR[b.tx_kind] !== direction) throw bad(direction === 'in' ? 'Този вид е разход или изходящ превод, не приход' : 'Този вид е приход, не разход'); f.tx_kind = b.tx_kind || null; }
    if (b.method !== undefined) { if (b.method != null && !TX_METHODS.includes(b.method)) throw bad('Невалиден начин на плащане'); f.method = b.method || null; }
    if (b.company !== undefined) f.company = b.company || null;
    if (b.counterparty !== undefined) f.counterparty = b.counterparty || null;
    if (b.document_ref !== undefined) f.document_ref = b.document_ref || null;
    if (b.pko_no !== undefined) f.pko_no = b.pko_no || null;
    if (b.rko_no !== undefined) f.rko_no = b.rko_no || null;
    if (b.has_vat !== undefined) f.has_vat = b.has_vat ? 1 : 0;
    if (b.vat_amount !== undefined) f.vat_amount = b.vat_amount == null || b.vat_amount === '' ? null : num(b.vat_amount, 'ДДС сума', { min: 0 });
    if (b.labour_worker !== undefined) f.labour_worker = b.labour_worker || null;
    if (b.labour_days !== undefined) f.labour_days = b.labour_days == null || b.labour_days === '' ? null : num(b.labour_days, 'Дни', { min: 0 });
    if (b.labour_rate !== undefined) f.labour_rate = b.labour_rate == null || b.labour_rate === '' ? null : num(b.labour_rate, 'Надница', { min: 0 });
    if (b.person_id !== undefined) f.person_id = b.person_id == null || b.person_id === '' ? null : (db.prepare('SELECT id FROM accountable_persons WHERE id = ?').get(Number(b.person_id)) || (() => { throw bad('Няма такова подотчетно лице'); })()).id;
    if (b.cost_center_id !== undefined) f.cost_center_id = b.cost_center_id == null || b.cost_center_id === '' ? null : (db.prepare('SELECT id FROM cost_centers WHERE id = ?').get(Number(b.cost_center_id)) || (() => { throw bad('Няма такъв център на разходите'); })()).id;
    if (b.asset_id !== undefined) f.asset_id = b.asset_id == null || b.asset_id === '' ? null : (db.prepare('SELECT id FROM assets WHERE id = ?').get(Number(b.asset_id)) || (() => { throw bad('Няма такова МПС'); })()).id;
    // a settlement row must point at an existing document row of the same direction
    if (b.document_id !== undefined) {
      if (b.document_id == null || b.document_id === '') f.document_id = null;
      else {
        const doc = db.prepare('SELECT * FROM transactions WHERE id = ?').get(Number(b.document_id));
        if (!doc || doc.status === 'voided' || doc.status === 'reported') throw bad('Няма такъв документ за плащане');
        if (doc.status === 'paid' && !db.prepare("SELECT 1 FROM transactions WHERE document_id = ? AND status = 'paid'").get(doc.id)) throw bad('Документът вече е отбелязан като платен изцяло');
        if (doc.direction !== direction) throw bad('Плащането и документът трябва да са в една посока');
        if (doc.document_id != null) throw bad('Плащане не може да се връзва към друго плащане — изберете документа');
        f.document_id = doc.id;
      }
    }
    return f;
  };
  app.post('/api/transactions', h(req => tx(db, () => {
    need(req.user, 'finance', 'write');
    const b = req.body || {};
    let pid = optProject(req, b.project_id);
    const direction = b.direction;
    if (!['in', 'out'].includes(direction)) throw bad('Посоката трябва да е „in“ или „out“');
    const category = reqStr(b.category, 'Категория');
    const labourAmt = b.labour_days != null && b.labour_rate != null && b.labour_days !== '' && b.labour_rate !== '' ? Number(b.labour_days) * Number(b.labour_rate) : null;
    const amount = b.amount != null && b.amount !== '' ? num(b.amount, 'Сума', { min: 0.000001 }) : labourAmt != null && labourAmt > 0 ? round2(labourAmt) : num(b.amount, 'Сума', { min: 0.000001 });
    const status = b.status || 'paid';
    if (!['planned', 'committed', 'paid'].includes(status)) throw bad('Невалиден статус');
    let proformaId = null;
    if (b.proforma_id != null && b.proforma_id !== '') {
      const pf = db.prepare('SELECT * FROM proformas WHERE id = ?').get(Number(b.proforma_id));
      if (!pf) throw bad('Няма такава проформа');
      if (pid != null && pf.project_id !== pid) throw bad('Проформата е за друг обект');
      pid = optProject(req, pf.project_id); // the payment lives in the project it pays for
      proformaId = pf.id;
    }
    const ext = txFields(req, b, pid, direction);
    if (ext.document_id != null) { const dp = db.prepare('SELECT project_id FROM transactions WHERE id = ?').get(ext.document_id).project_id; if (dp != null) needProjectGuard(req.user, dp); if (pid == null) pid = dp; }
    const companyDefault = JSON.parse(setting(db, 'finance_companies', '[]'))[0] || null;
    const f = { code: nextCode(db, 'TXN'), uid: crypto.randomUUID(), project_id: pid, direction, category, amount, status,
      tx_date: reqDate(b.tx_date, 'Дата'), due_on: reqDate(b.due_on, 'Срок', { required: false }),
      counterparty: b.counterparty || null, document_ref: b.document_ref || null, proforma_id: proformaId,
      note: b.note || null, created_by: req.user.id };
    if (ext.company === undefined) ext.company = companyDefault;
    const cols = ['code', 'uid', 'project_id', 'direction', 'category', 'amount', 'status', 'tx_date', 'due_on', 'counterparty', 'document_ref', 'proforma_id', 'note', 'created_by',
      'tx_kind', 'method', 'company', 'document_id', 'cost_center_id', 'person_id', 'asset_id', 'has_vat', 'vat_amount', 'pko_no', 'rko_no', 'labour_worker', 'labour_days', 'labour_rate'];
    const vals = cols.map(c => c === 'has_vat' ? (ext.has_vat ?? 0) : (f[c] !== undefined ? f[c] : (ext[c] ?? null)));
    const id = Number(db.prepare(`INSERT INTO transactions(${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`).run(...vals).lastInsertRowid);
    settleRow(db, id, { separate: b.separate === true });
    audit(db, req.user, { project_id: pid, entity_type: 'transaction', entity_id: id, action: 'create', after: { code: f.code, direction, amount, category, tx_kind: ext.tx_kind || null }, module: 'accounting' });
    emit(db, req.user, { type: 'transaction.recorded', origin: 'accounting', project_id: pid, entity_type: 'transaction', entity_id: id,
      dedupe_key: `transaction.recorded:${id}`, next: { code: f.code, direction, amount, category }, affected: ['accounting'] });
    return withOpen(db.prepare(`${txView} WHERE t.id = ?`).get(id));
  })));
  // one write path (server/editors.js): this route and an approved change request both edit a transaction through editTransaction
  const TX_EDIT = ['category', 'amount', 'tx_date', 'due_on', 'counterparty', 'document_ref', 'proforma_id', 'status', 'note',
    'tx_kind', 'method', 'company', 'pko_no', 'rko_no', 'has_vat', 'vat_amount', 'labour_worker', 'labour_days', 'labour_rate',
    'person_id', 'cost_center_id', 'asset_id', 'document_id', 'separate'];
  const editTransaction = (user, id, body, { guard } = {}) => {
    const t = db.prepare('SELECT * FROM transactions WHERE id = ?').get(Number(id));
    if (!t) throw new HttpError(404, 'Няма такава транзакция');
    guard?.(t);
    const b = body || {};
    if (t.status === 'reported') throw bad('Докладвано плащане се решава само с потвърждение или отхвърляне');
    const f = pick(b, ['category', 'amount', 'tx_date', 'due_on', 'counterparty', 'document_ref', 'proforma_id', 'status', 'note']);
    if (f.category !== undefined) f.category = reqStr(f.category, 'Категория');
    if (f.amount !== undefined) f.amount = num(f.amount, 'Сума', { min: 0.000001 });
    for (const k of ['tx_date', 'due_on']) if (f[k] !== undefined) f[k] = reqDate(f[k], k === 'tx_date' ? 'Дата' : 'Срок', { required: k === 'tx_date' });
    if (f.status !== undefined && !TX_STATUSES.includes(f.status)) throw bad('Невалиден статус');
    if (f.proforma_id !== undefined && f.proforma_id !== null) {
      const pf = db.prepare('SELECT * FROM proformas WHERE id = ?').get(Number(f.proforma_id));
      if (!pf) throw bad('Няма такава проформа');
      if (t.project_id != null && pf.project_id !== t.project_id) throw bad('Проформата е за друг обект');
      f.proforma_id = pf.id;
    }
    Object.assign(f, txFields(null, b, t.project_id, t.direction));
    if (f.document_id === t.id) throw bad('Плащането не може да сочи към самия документ');
    updateRow(db, 'transactions', t.id, f, b.row_version);
    settleRow(db, t.id, { before: t, separate: b.separate === true });
    record(db, user, { type: 'transaction.corrected', project_id: t.project_id, entity_type: 'transaction', entity_id: t.id, action: 'update', before: pick(t, Object.keys(f)), after: f, next: { ...f, supplier_order_id: t.supplier_order_id ?? null }, module: 'accounting' });
    return withOpen(db.prepare(`${txView} WHERE t.id = ?`).get(t.id));
  };
  registerEditor(db, 'transaction', TX_EDIT, editTransaction);
  app.patch('/api/transactions/:id', h(req => tx(db, () => {
    need(req.user, 'finance', 'write');
    return editTransaction(req.user, req.params.id, req.body, { guard: t => needProjectGuard(req.user, t.project_id) });
  })));

  // ---- Заявки за плащане -> одобрение от Управител (парите се въвеждат ръчно като транзакция)
  app.get('/api/payment-requests', h(req => {
    need(req.user, 'finance');
    const w = wherePid(req, 'r.project_id');
    return scopeRows(db, req.user, db.prepare(`${prView}${w ? ' WHERE ' + w : ''} ORDER BY r.id DESC`).all(...(w ? [Number(req.query.project_id)] : [])));
  }));
  app.post('/api/payment-requests', h(req => tx(db, () => {
    need(req.user, 'finance', 'write');
    const b = req.body || {};
    const pid = optProject(req, b.project_id);
    const category = reqStr(b.category, 'Категория');
    const amount = num(b.amount, 'Сума', { min: 0.000001 });
    const payee = reqStr(b.payee, 'Получател');
    const limit = Number(setting(db, 'exceptional_expense_limit', '1000'));
    const exceptional = (b.exceptional ? 1 : 0) || (amount > limit ? 1 : 0);
    const code = nextCode(db, 'PAY');
    const id = Number(db.prepare('INSERT INTO payment_requests(code, project_id, category, amount, payee, reason, exceptional, status, requested_by) VALUES (?,?,?,?,?,?,?,?,?)')
      .run(code, pid, category, amount, payee, b.reason || null, exceptional, 'pending', req.user.id).lastInsertRowid);
    const aid = Number(db.prepare(`INSERT INTO approvals(code, project_id, kind, entity_type, entity_id, title, amount, status, requested_by)
      VALUES (?,?,?,?,?,?,?,?,?)`).run(nextCode(db, 'APR'), pid, 'payment_request', 'payment_request', id, `${code} — ${payee}: ${amount}`, amount, 'pending', req.user.id).lastInsertRowid);
    db.prepare('UPDATE payment_requests SET approval_id = ? WHERE id = ?').run(aid, id);
    audit(db, req.user, { project_id: pid, entity_type: 'payment_request', entity_id: id, action: 'create', after: { code, amount, payee, exceptional }, module: 'accounting' });
    emit(db, req.user, { type: 'payment_request.created', origin: 'accounting', project_id: pid, entity_type: 'payment_request', entity_id: id,
      dedupe_key: `payment_request.created:${id}`, next: { code, amount, payee, exceptional: !!exceptional }, approval_status: 'pending', affected: ['management', 'accounting'] });
    return db.prepare(`${prView} WHERE r.id = ?`).get(id);
  })));
  // one write path (server/editors.js): an approved change request edits a payment request through editPaymentRequest.
  // A change of what is being approved (amount, payee, category, the exceptional flag) goes back for approval: the request is
  // pending again, its approvals row carries the new figure, the earlier notice leaves the manager's queue and a new one
  // takes its place — the manager never decides on a figure the request no longer has. `exceptional` follows the create
  // rule: the flag, or an amount above the limit; a request cannot be made ordinary below it.
  const PAYREQ_EDIT = ['category', 'amount', 'payee', 'reason', 'exceptional'];
  const editPaymentRequest = (user, rawId, body) => {
    const r = db.prepare('SELECT * FROM payment_requests WHERE id = ?').get(Number(rawId));
    if (!r) throw new HttpError(404, 'Няма такава заявка');
    const f = pick(body || {}, PAYREQ_EDIT);
    if (f.category !== undefined) f.category = reqStr(f.category, 'Категория');
    if (f.payee !== undefined) f.payee = reqStr(f.payee, 'Получател');
    if (f.amount !== undefined) f.amount = num(f.amount, 'Сума', { min: 0.000001 });
    if (f.exceptional !== undefined || f.amount !== undefined) {
      const flag = f.exceptional !== undefined ? bool(f.exceptional, 'Извънреден разход') : r.exceptional;
      f.exceptional = (flag ? 1 : 0) || ((f.amount ?? r.amount) > Number(setting(db, 'exceptional_expense_limit', '1000')) ? 1 : 0);
    }
    for (const k of Object.keys(f)) if (f[k] === r[k]) delete f[k];
    if (!Object.keys(f).length) return r;
    const decisive = ['category', 'amount', 'payee', 'exceptional'].some(k => f[k] !== undefined);
    if (decisive) f.status = 'pending';
    updateRow(db, 'payment_requests', r.id, f);
    const now = db.prepare('SELECT * FROM payment_requests WHERE id = ?').get(r.id);
    if (decisive) {
      resolveApproval(db, 'payment_request', r.id, 'superseded');
      if (r.approval_id) db.prepare("UPDATE approvals SET status = 'pending', amount = ?, title = ?, decided_by = NULL, decided_at = NULL, decision_note = NULL WHERE id = ?")
        .run(now.amount, `${now.code} — ${now.payee}: ${now.amount}`, r.approval_id);
    }
    audit(db, user, { project_id: r.project_id, entity_type: 'payment_request', entity_id: r.id, action: 'update', before: pick(r, Object.keys(f)), after: f, module: 'accounting' });
    emit(db, user, { type: 'payment_request.updated', origin: 'accounting', project_id: r.project_id, entity_type: 'payment_request', entity_id: r.id,
      dedupe_key: decisive ? `payment_request.updated:${r.id}:${now.row_version}` : undefined, prev: pick(r, Object.keys(f)),
      next: decisive ? { code: now.code, amount: now.amount, payee: now.payee, exceptional: !!now.exceptional, approval: true, was: r.status } : f,
      approval_status: decisive ? 'pending' : undefined, affected: ['accounting'] });
    return now;
  };
  registerEditor(db, 'payment_request', PAYREQ_EDIT, editPaymentRequest);
  app.post('/api/payment-requests/:id/:action', h(req => tx(db, () => {
    need(req.user, 'approvals', 'approve');
    const r = db.prepare('SELECT * FROM payment_requests WHERE id = ?').get(Number(req.params.id));
    if (!r) throw new HttpError(404, 'Няма такава заявка');
    const action = req.params.action;
    const status = action === 'approve' ? 'approved' : action === 'reject' ? 'rejected' : null;
    if (!status) throw bad('Непозната операция');
    if (r.status !== 'pending') throw bad('Заявката вече е решена');
    db.prepare('UPDATE payment_requests SET status = ?, row_version = row_version + 1 WHERE id = ?').run(status, r.id);
    resolveApproval(db, 'payment_request', r.id, status);
    if (r.approval_id) db.prepare("UPDATE approvals SET status = ?, decided_by = ?, decision_note = ?, decided_at = datetime('now') WHERE id = ?")
      .run(status, req.user.id, req.body?.note || null, r.approval_id);
    audit(db, req.user, { project_id: r.project_id, entity_type: 'payment_request', entity_id: r.id, action, before: { status: 'pending' }, after: { status, note: req.body?.note || null }, module: 'accounting' });
    emit(db, req.user, { type: 'payment_request.decided', origin: 'accounting', project_id: r.project_id, entity_type: 'payment_request', entity_id: r.id,
      dedupe_key: `payment_request.decided:${r.id}:${r.row_version}`, prev: { status: 'pending' }, next: { status, note: req.body?.note || null }, affected: ['accounting', 'management'] });
    return db.prepare(`${prView} WHERE r.id = ?`).get(r.id);
  })));

  // ---- Настаняване
  app.get('/api/accommodations', h(req => {
    need(req.user, 'finance');
    const w = wherePid(req, 'a.project_id');
    return scopeRows(db, req.user, db.prepare(`${accoView}${w ? ' WHERE ' + w : ''} ORDER BY a.id DESC`).all(...(w ? [Number(req.query.project_id)] : [])));
  }));
  const accoFields = b => {
    const f = {};
    if (b.place !== undefined) f.place = reqStr(b.place, 'Хотел');
    // ТЪмния 7 т.4: the hotel's name (place), address, location (map link or coordinates) and phone
    for (const k of ['address', 'location', 'phone', 'payment_method', 'parking', 'workers', 'note']) if (b[k] !== undefined) f[k] = String(b[k] ?? '').trim() || null;
    for (const k of ['date_from', 'date_to']) if (b[k] !== undefined) f[k] = reqDate(b[k], k === 'date_from' ? 'Настаняване от' : 'Настаняване до', { required: false });
    if (b.beds !== undefined && b.beds !== '') f.beds = num(b.beds, 'Легла', { min: 0 });
    if (b.cost_per_night !== undefined && b.cost_per_night !== '') f.cost_per_night = num(b.cost_per_night, 'Цена за нощувка', { min: 0 });
    return f;
  };
  app.post('/api/accommodations', h(req => tx(db, () => {
    need(req.user, 'finance', 'write');
    const b = req.body || {};
    const pid = optProject(req, b.project_id);
    if (pid == null) throw bad('Обектът е задължителен');
    const f = accoFields(b);
    if (!f.place) throw bad('Полето „Хотел“ е задължително');
    const id = Number(db.prepare('INSERT INTO accommodations(project_id, place, address, location, phone, date_from, date_to, beds, cost_per_night, payment_method, parking, workers, note, created_by) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
      .run(pid, f.place, f.address ?? null, f.location ?? null, f.phone ?? null, f.date_from ?? null, f.date_to ?? null, f.beds ?? null, f.cost_per_night ?? 0, f.payment_method ?? null, f.parking ?? null, f.workers ?? null, f.note ?? null, req.user.id).lastInsertRowid);
    audit(db, req.user, { project_id: pid, entity_type: 'accommodation', entity_id: id, action: 'create', after: f, module: 'accounting' });
    emit(db, req.user, { type: 'accommodation.recorded', origin: 'accounting', project_id: pid, entity_type: 'accommodation', entity_id: id,
      dedupe_key: `accommodation.recorded:${id}`, next: { place: f.place }, affected: ['accounting'] });
    return db.prepare(`${accoView} WHERE a.id = ?`).get(id);
  })));
  // one write path (server/editors.js): this route and an approved change request both edit an accommodation through editAccommodation
  const ACCO_EDIT = ['place', 'address', 'location', 'phone', 'payment_method', 'parking', 'workers', 'note', 'date_from', 'date_to', 'beds', 'cost_per_night'];
  const editAccommodation = (user, id, body, { guard } = {}) => {
    const a = db.prepare('SELECT * FROM accommodations WHERE id = ?').get(Number(id));
    if (!a) throw new HttpError(404, 'Няма такъв запис');
    guard?.(a);
    const f = accoFields(body || {});
    updateRow(db, 'accommodations', a.id, f, body?.row_version);
    record(db, user, { type: 'accommodation.updated', project_id: a.project_id, entity_type: 'accommodation', entity_id: a.id, action: 'update', before: pick(a, Object.keys(f)), after: f, module: 'accounting' });
    return db.prepare(`${accoView} WHERE a.id = ?`).get(a.id);
  };
  registerEditor(db, 'accommodation', ACCO_EDIT, editAccommodation);
  app.patch('/api/accommodations/:id', h(req => tx(db, () => {
    need(req.user, 'finance', 'write');
    return editAccommodation(req.user, req.params.id, req.body, { guard: a => needProjectGuard(req.user, a.project_id) });
  })));

  // ---- Подотчетни лица (§14.2): the card is a view over the ledger, never a copy
  const personView = `SELECT p.*, u.full_name AS user_name, u.username FROM accountable_persons p LEFT JOIN users u ON u.id = p.user_id`;
  app.get('/api/accountable-persons', h(req => {
    need(req.user, 'finance');
    return db.prepare(`${personView} ORDER BY p.name`).all().map(p => ({ ...p, ...Object.fromEntries(Object.entries(personCard(db, p.id)).filter(([k]) => k !== 'movements')) }));
  }));
  app.post('/api/accountable-persons', h(req => tx(db, () => {
    need(req.user, 'finance', 'write');
    const b = req.body || {}, name = reqStr(b.name, 'Име');
    let user_id = null;
    if (b.user_id != null && b.user_id !== '') { if (!db.prepare('SELECT 1 FROM users WHERE id = ?').get(Number(b.user_id))) throw bad('Няма такъв потребител'); user_id = Number(b.user_id); }
    const id = Number(db.prepare('INSERT INTO accountable_persons(code, name, user_id, note) VALUES (?,?,?,?)')
      .run(nextCode(db, 'PER'), name, user_id, b.note || null).lastInsertRowid);
    record(db, req.user, { type: 'accountable_person.created', entity_type: 'accountable_person', entity_id: id, action: 'create', after: { name }, module: 'accounting' });
    return db.prepare(`${personView} WHERE p.id = ?`).get(id);
  })));
  app.patch('/api/accountable-persons/:id', h(req => tx(db, () => {
    need(req.user, 'finance', 'write');
    const p = db.prepare('SELECT * FROM accountable_persons WHERE id = ?').get(Number(req.params.id));
    if (!p) throw new HttpError(404, 'Няма такова лице');
    const f = typed(pick(req.body || {}, ['name', 'note', 'active']), [['active', 'Активен', 'bool']]);
    if (f.name !== undefined) f.name = reqStr(f.name, 'Име');
    if (req.body?.user_id !== undefined) { const uid = req.body.user_id == null || req.body.user_id === '' ? null : Number(req.body.user_id); if (uid != null && !db.prepare('SELECT 1 FROM users WHERE id = ?').get(uid)) throw bad('Няма такъв потребител'); f.user_id = uid; }
    updateRow(db, 'accountable_persons', p.id, f, req.body?.row_version);
    record(db, req.user, { type: 'accountable_person.updated', entity_type: 'accountable_person', entity_id: p.id, action: 'update', before: pick(p, Object.keys(f)), after: f, module: 'accounting' });
    return db.prepare(`${personView} WHERE p.id = ?`).get(p.id);
  })));
  app.get('/api/accountable-persons/:id/card', h(req => {
    need(req.user, 'finance');
    const p = db.prepare(`${personView} WHERE p.id = ?`).get(Number(req.params.id));
    if (!p) throw new HttpError(404, 'Няма такова лице');
    return { person: p, ...personCard(db, p.id) };
  }));

  // ---- Центрове на разходите (§14.b): офис / склад / механизация / маркетинг / лични / кредити…
  app.get('/api/cost-centers', h(req => { need(req.user, 'finance'); return db.prepare('SELECT * FROM cost_centers ORDER BY name').all(); }));
  app.post('/api/cost-centers', h(req => tx(db, () => {
    need(req.user, 'finance', 'write');
    const b = req.body || {}, name = reqStr(b.name, 'Име');
    const id = Number(db.prepare('INSERT INTO cost_centers(code, name, kind) VALUES (?,?,?)').run(nextCode(db, 'CC'), name, b.kind || 'overhead').lastInsertRowid);
    record(db, req.user, { type: 'cost_center.created', entity_type: 'cost_center', entity_id: id, action: 'create', after: { name, kind: b.kind || 'overhead' }, module: 'accounting' });
    return db.prepare('SELECT * FROM cost_centers WHERE id = ?').get(id);
  })));
  app.patch('/api/cost-centers/:id', h(req => tx(db, () => {
    need(req.user, 'finance', 'write');
    const c = db.prepare('SELECT * FROM cost_centers WHERE id = ?').get(Number(req.params.id));
    if (!c) throw new HttpError(404, 'Няма такъв център');
    const f = typed(pick(req.body || {}, ['name', 'kind', 'active']), [['active', 'Активен', 'bool']]);
    if (f.name !== undefined) f.name = reqStr(f.name, 'Име');
    updateRow(db, 'cost_centers', c.id, f, req.body?.row_version);
    record(db, req.user, { type: 'cost_center.updated', entity_type: 'cost_center', entity_id: c.id, action: 'update', before: pick(c, Object.keys(f)), after: f, module: 'accounting' });
    return db.prepare('SELECT * FROM cost_centers WHERE id = ?').get(c.id);
  })));

  // ---- Поръчки към доставчици (§14.4): countdown on real bank dates, never typed deadlines
  // споделеният запис се обслужва и от Логистика — тя следи движението на поръчките (един запис, различни изгледи)
  const needSO = (u, action = 'read') => { if (!can(u, 'finance', action)) need(u, 'logistics', action); };
  const soView = `SELECT o.*, p.code AS project_code, p.name AS project_name, l.description AS line_description, u.full_name AS created_by_name
    FROM supplier_orders o JOIN projects p ON p.id = o.project_id LEFT JOIN project_lines l ON l.id = o.project_line_id
    LEFT JOIN users u ON u.id = o.created_by`;
  const NO_SUPPLIER = 'Изберете доставчик от регистъра — нов се добавя с „+ Нов доставчик“';
  const soFields = (req, b, { forCreate = false, row = null, pid = row?.project_id } = {}) => {
    const f = {};
    // decision 15 (L1-42/43): the supplier is a registry row — its name is written from the register, never typed
    if (b.supplier_id !== undefined) {
      if (b.supplier_id == null || b.supplier_id === '') throw bad(NO_SUPPLIER);
      f.supplier_id = Number(b.supplier_id);
      const s = db.prepare('SELECT * FROM suppliers WHERE id = ? AND active = 1').get(f.supplier_id);
      if (!s) throw bad('Няма такъв доставчик в регистъра');
      f.supplier = s.name;
    } else if (b.supplier !== undefined && !(forCreate && b.supplier == null)) throw bad(NO_SUPPLIER);
    for (const k of ['order_doc_no', 'note', 'release_note', 'specifics', 'ordered_on']) if (b[k] !== undefined) f[k] = b[k] || null;
    for (const k of ['total_eur', 'advance_eur', 'prod_days', 'transport_days']) if (b[k] !== undefined)
      f[k] = b[k] == null || b[k] === '' ? (forCreate ? 0 : k.endsWith('_eur') ? (() => { throw bad('Стойността е задължителна'); })() : null) : num(b[k], k === 'total_eur' ? 'Обща стойност' : k === 'advance_eur' ? 'Аванс' : 'Дни', { min: 0 });
    if (b.owner_dept !== undefined) { if (!['logistics', 'technical'].includes(b.owner_dept)) throw bad('Отговорникът е Логистика или Технически р-л'); f.owner_dept = b.owner_dept; }
    // decision 1 (C1-02): every day term is in working days; an order counted in calendar days keeps them, a new one cannot
    if (b.days_unit !== undefined) { if (!['calendar', 'working'].includes(b.days_unit)) throw bad('Невалидна мярка на срока'); f.days_unit = b.days_unit; }
    if (f.days_unit === 'calendar' && row?.days_unit !== 'calendar') throw bad('Сроковете по поръчките се броят в работни дни');
    if (b.release_condition !== undefined) { if (!['final_payment', 'deferred'].includes(b.release_condition)) throw bad('Невалидно условие за експедиция'); f.release_condition = b.release_condition; }
    if (b.advance_paid_at || b.final_paid_at) throw bad('Датата идва от самото плащане — използвайте „Запиши плащане“ по поръчката');
    if (b.status !== undefined) { if (!SO_MANUAL_STATUSES.includes(b.status)) throw bad('Статусът се извежда сам (доставено — от ППП на курса); ръчно може само „cancelled“ или „ordered“ за връщане към автоматичен'); f.status = b.status; }
    if (b.project_line_id !== undefined) f.project_line_id = b.project_line_id == null || b.project_line_id === '' ? null : (db.prepare('SELECT id FROM project_lines WHERE id = ? AND project_id = ?').get(Number(b.project_line_id), pid) || (() => { throw bad('Няма такъв ред от КС'); })()).id;
    if ((f.advance_eur ?? row?.advance_eur ?? 0) > (f.total_eur ?? row?.total_eur ?? 0)) throw bad('Авансът не може да е над общата стойност');
    return f;
  };
  /** Validate one group of КС positions atomically inside the caller's transaction. Every line belongs to the project,
   *  one order has one supplier, and a line never takes more than its live remainder (cancelled orders do not count). */
  const checkOrderItems = (pid, supplierId, items, excludeOrderId = null) => {
    if (!Array.isArray(items) || !items.length) throw bad('Изберете поне една позиция от количествената сметка');
    const seen = new Set(), out = [];
    for (const raw of items) {
      const lineId = Number(raw.project_line_id), qty = num(raw.qty, 'Количество', { min: 0.000001 });
      if (seen.has(lineId)) throw bad('Една позиция не може да се повтаря в поръчката');
      seen.add(lineId);
      const line = db.prepare('SELECT * FROM project_lines WHERE id = ? AND project_id = ? AND removed = 0').get(lineId, pid);
      if (!line) throw bad('Няма такъв ред от КС');
      const effSupplier = line.supplier_id ?? supplierId;
      if (supplierId != null && line.supplier_id != null && line.supplier_id !== supplierId) throw bad('Груповата поръчка е само към един доставчик — избрани са различни доставчици');
      const used = db.prepare(`SELECT COALESCE(SUM(i.qty), 0) q FROM supplier_order_items i JOIN supplier_orders o ON o.id = i.order_id
        WHERE i.project_line_id = ? AND o.status != 'cancelled' AND (? IS NULL OR o.id != ?)`).get(lineId, excludeOrderId, excludeOrderId).q || 0;
      const remaining = Math.max(0, line.qty - used);
      if (qty > remaining + 1e-9) throw bad(`Позиция ${line.code || line.sort || line.id}: остава ${remaining}`);
      out.push({ project_line_id: lineId, qty, supplier_id: effSupplier ?? null });
    }
    return out;
  };
  /** T12: a ready supplier order becomes exactly one live delivery only when its finance condition is met. */
  const transformReadyOrder = (orderId, user = null) => {
    const o = db.prepare('SELECT * FROM supplier_orders WHERE id = ?').get(orderId);
    if (!o || !o.ready_confirmed_at || o.status === 'cancelled') return null;
    const dates = orderDates(db, o);
    if (!(o.release_condition === 'deferred' || dates.final_paid_at)) return null;
    const existing = db.prepare("SELECT * FROM deliveries WHERE supplier_order_id = ? AND origin = 'transform' AND status != 'cancelled'").get(o.id);
    if (existing) return { delivery: existing, deduped: true };
    const items = db.prepare(`SELECT i.*, l.product_id FROM supplier_order_items i JOIN project_lines l ON l.id = i.project_line_id WHERE i.order_id = ? ORDER BY i.id`).all(o.id);
    if (!items.length) return null;
    const p = db.prepare('SELECT * FROM projects WHERE id = ?').get(o.project_id);
    // L2-15/16/44/50: the trip starts with the site's storage and parking, who organises the transport (Logistics when any
    // of its КС positions is Logistics' or ticked „Транспорт от Логистика“, else the supplier) and the order's transport days
    const owners = db.prepare('SELECT l.order_owner, l.transport_by_logistics FROM supplier_order_items i JOIN project_lines l ON l.id = i.project_line_id WHERE i.order_id = ?').all(o.id);
    const transportBy = !owners.length || owners.some(l => (l.order_owner || 'logistics') === 'logistics' || l.transport_by_logistics) ? 'logistics' : 'supplier';
    const id = Number(db.prepare(`INSERT INTO deliveries(code, project_id, kind, planned_date, status, address, access_notes, unloading, courier_office, created_by,
        supplier_order_id, origin, origin_note, storage_notes, parking_notes, transport_by, transport_days) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run(nextCode(db, 'DLV'), o.project_id, 'to_site', dates.final_paid_at || o.ready_confirmed_at, 'planned', p?.site_address || null, p?.access_notes || null,
        p?.unloading_notes || null, p?.courier_office || null, user?.id ?? null, o.id, 'transform', `Поръчка ${o.code}`,
        p?.storage_notes || null, p?.parking_notes || null, transportBy, o.transport_days ?? null).lastInsertRowid);
    const ins = db.prepare('INSERT INTO delivery_items(delivery_id, product_id, qty, supplier_order_item_id, project_line_id) VALUES (?,?,?,?,?)');
    for (const it of items) ins.run(id, it.product_id ?? null, it.qty, it.id, it.project_line_id);
    // L1-81/L2-34: the delivery folder reads the order folder by reference (block Д „От поръчката“) — one record, never a copy
    const orderDocs = db.prepare("SELECT id FROM documents WHERE entity_type = 'supplier_order' AND entity_id = ?").all(o.id);
    audit(db, user, { project_id: o.project_id, entity_type: 'delivery', entity_id: id, action: 'create', after: { supplier_order_id: o.id, origin: 'transform', items: items.length, documents: orderDocs.length }, module: 'logistics' });
    emit(db, user, { type: 'supplier_order.transformed', origin: 'logistics', project_id: o.project_id, entity_type: 'supplier_order', entity_id: o.id,
      dedupe_key: `supplier_order.transformed:${o.id}:${id}`, next: { delivery_id: id }, affected: ['logistics', 'technical', 'accounting'] });
    return { delivery: db.prepare('SELECT * FROM deliveries WHERE id = ?').get(id), deduped: false };
  };
  app.get('/api/supplier-orders', h(req => {
    needSO(req.user);
    const w = [], args = [];
    if (req.query.project_id) { w.push('o.project_id = ?'); args.push(Number(req.query.project_id)); }
    // amounts belong to finance and to those who maintain the orders; other readers follow dates and status only
    const rows = scopeRows(db, req.user, db.prepare(`${soView}${w.length ? ' WHERE ' + w.join(' AND ') : ''} ORDER BY o.id DESC`).all(...args)).map(soOut);
    return can(req.user, 'finance') || can(req.user, 'logistics', 'write') ? rows : redactMoney(rows);
  }));
  app.post('/api/supplier-orders', h(req => tx(db, () => {
    needSO(req.user, 'write');
    const b = req.body || {};
    const pid = optProject(req, b.project_id);
    if (pid == null) throw bad('Обектът е задължителен');
    const f = soFields(req, b, { forCreate: true, pid });
    let items = null;
    if (b.items !== undefined) {
      if (f.supplier_id == null) {
        const ids = [...new Set((Array.isArray(b.items) ? b.items : []).map(x => db.prepare('SELECT supplier_id FROM project_lines WHERE id = ? AND project_id = ?').get(Number(x.project_line_id), pid)?.supplier_id).filter(Boolean))];
        if (ids.length === 1) {
          f.supplier_id = ids[0];
          f.supplier = db.prepare('SELECT name FROM suppliers WHERE id = ?').get(ids[0])?.name || f.supplier;
        }
      }
      items = checkOrderItems(pid, f.supplier_id ?? null, b.items);
      // L1-14/29: positions owned by Technical (or an order placed by Technical) read „Поръчано от Технически“
      if (b.owner_dept === undefined) {
        const owners = new Set(items.map(it => db.prepare('SELECT order_owner FROM project_lines WHERE id = ?').get(it.project_line_id)?.order_owner || 'logistics'));
        if ((owners.size === 1 && owners.has('technical')) || req.user.role === 'technical') f.owner_dept = 'technical';
      }
    }
    if (f.supplier_id == null) throw bad(NO_SUPPLIER);
    const orderedOn = f.ordered_on ?? ((f.advance_eur ?? 0) === 0 ? today() : null);
    const id = Number(db.prepare(`INSERT INTO supplier_orders(code, project_id, project_line_id, supplier, order_doc_no, total_eur, advance_eur,
      prod_days, transport_days, status, note, created_by, supplier_id, owner_dept, days_unit, release_condition, release_note, specifics, ordered_on) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run(nextCode(db, 'SO'), pid, f.project_line_id ?? null, f.supplier, f.order_doc_no ?? null, f.total_eur ?? 0, f.advance_eur ?? 0,
        f.prod_days ?? null, f.transport_days ?? null, 'ordered', f.note ?? null, req.user.id, f.supplier_id ?? null, f.owner_dept ?? 'logistics',
        f.days_unit ?? 'working', f.release_condition ?? 'final_payment', f.release_note ?? null, f.specifics ?? null, orderedOn).lastInsertRowid);
    if (items) {
      const ins = db.prepare('INSERT INTO supplier_order_items(order_id, project_line_id, qty) VALUES (?,?,?)');
      for (const it of items) ins.run(id, it.project_line_id, it.qty);
    }
    audit(db, req.user, { project_id: pid, entity_type: 'supplier_order', entity_id: id, action: 'create', after: { supplier: f.supplier, total_eur: f.total_eur, items }, module: 'accounting' });
    emit(db, req.user, { type: 'supplier_order.created', origin: 'accounting', project_id: pid, entity_type: 'supplier_order', entity_id: id,
      dedupe_key: `supplier_order.created:${id}`, next: { supplier: f.supplier, total_eur: f.total_eur }, affected: ['accounting', 'logistics'] });
    return soOut(db.prepare(`${soView} WHERE o.id = ?`).get(id));
  })));
  app.post('/api/supplier-orders/:id/ready', h(req => tx(db, () => {
    needSO(req.user, 'write');
    const o = db.prepare('SELECT * FROM supplier_orders WHERE id = ?').get(Number(req.params.id));
    if (!o) throw new HttpError(404, 'Няма такава поръчка');
    needProjectGuard(req.user, o.project_id);
    if (!o.ready_confirmed_at) {
      updateRow(db, 'supplier_orders', o.id, { ready_confirmed_at: localToday(), ready_confirmed_by: req.user.id }, req.body?.row_version);
      audit(db, req.user, { project_id: o.project_id, entity_type: 'supplier_order', entity_id: o.id, action: 'ready', before: { ready_confirmed_at: null }, after: { ready_confirmed_at: localToday() }, module: 'logistics' });
      emit(db, req.user, { type: 'supplier_order.ready_confirmed', origin: 'logistics', project_id: o.project_id, entity_type: 'supplier_order', entity_id: o.id,
        dedupe_key: `supplier_order.ready_confirmed:${o.id}`, next: { ready_confirmed_at: localToday() }, affected: ['logistics', 'technical', 'accounting'] });
    }
    transformReadyOrder(o.id, req.user);
    return soOut(db.prepare('SELECT * FROM supplier_orders WHERE id = ?').get(o.id));
  })));
  app.post('/api/supplier-orders/:id/delay', h(req => tx(db, () => {
    needSO(req.user, 'write');
    const o = db.prepare('SELECT * FROM supplier_orders WHERE id = ?').get(Number(req.params.id));
    if (!o) throw new HttpError(404, 'Няма такава поръчка');
    needProjectGuard(req.user, o.project_id);
    const newDate = reqDate(req.body?.new_date, 'Нова дата на готовност'), reason = reqStr(req.body?.reason, 'Причина');
    setOverride(db, req.user, { project_id: o.project_id, entity_type: 'supplier_order', entity_id: o.id, field: 'ready_date', value: newDate,
      formula_value: soOut(o).terms.ready_date, kind: 'producer_delay', reason, type: 'supplier_order.ready_delayed', module: 'logistics' });
    // decision 10 (L1-69): the delay moves the internal montage plan of the order's positions, never the contract's dates
    shiftMontagePlan(db, req.user, o);
    return soOut(db.prepare('SELECT * FROM supplier_orders WHERE id = ?').get(o.id));
  })));
  // L1-57: the booked-advance date is the ledger's; Finance may correct it with a reason (a pinned value with its history)
  app.post('/api/supplier-orders/:id/advance-date', h(req => tx(db, () => {
    need(req.user, 'finance', 'write');
    const o = db.prepare('SELECT * FROM supplier_orders WHERE id = ?').get(Number(req.params.id));
    if (!o) throw new HttpError(404, 'Няма такава поръчка');
    needProjectGuard(req.user, o.project_id);
    const value = reqDate(req.body?.value, 'Дата на осчетоводен аванс'), reason = reqStr(req.body?.reason, 'Причина');
    setOverride(db, req.user, { project_id: o.project_id, entity_type: 'supplier_order', entity_id: o.id, field: 'advance_paid_at', value,
      formula_value: orderDates(db, o).advance_paid_at ?? null, kind: 'override', reason, type: 'supplier_order.advance_date_corrected', module: 'accounting' });
    return soOut(db.prepare(`${soView} WHERE o.id = ?`).get(o.id));
  })));
  app.patch('/api/supplier-orders/:id', h(req => tx(db, () => {
    needSO(req.user, 'write');
    const o = db.prepare('SELECT * FROM supplier_orders WHERE id = ?').get(Number(req.params.id));
    if (!o) throw new HttpError(404, 'Няма такава поръчка');
    needProjectGuard(req.user, o.project_id);
    const f = soFields(req, req.body || {}, { row: o });
    // the target of a payment is not moved by those who may only report payments
    if (['total_eur', 'advance_eur'].some(k => f[k] !== undefined && f[k] !== o[k]) && db.prepare("SELECT 1 FROM transactions WHERE supplier_order_id = ? AND status IN ('paid', 'reported')").get(o.id)) need(req.user, 'finance', 'write');
    // L1-43/45: [Смени доставчик ⇄] — the order's КС positions follow their order to the new supplier (one supplier per
    // position, so the calendar row, the КС and the counter show the new name); a position also held by a live order of
    // another supplier cannot move
    const movedLines = [];
    if (f.supplier_id !== undefined && f.supplier_id != null && f.supplier_id !== o.supplier_id) {
      for (const it of orderItems(o.id)) {
        const line = db.prepare('SELECT * FROM project_lines WHERE id = ?').get(it.project_line_id);
        if (!line || line.supplier_id === f.supplier_id) continue;
        const other = db.prepare(`SELECT o2.code FROM supplier_order_items i JOIN supplier_orders o2 ON o2.id = i.order_id
          WHERE i.project_line_id = ? AND o2.id != ? AND o2.status != 'cancelled' AND (o2.supplier_id IS NULL OR o2.supplier_id != ?) LIMIT 1`).get(line.id, o.id, f.supplier_id);
        if (other) throw bad(`Позиция ${line.code || line.id} е и в поръчка ${other.code} към друг доставчик — сменете доставчика и там или отменете поръчката`);
        movedLines.push(line);
      }
    }
    updateRow(db, 'supplier_orders', o.id, f, req.body?.row_version);
    for (const line of movedLines) {
      updateRow(db, 'project_lines', line.id, { supplier_id: f.supplier_id });
      const auditId = audit(db, req.user, { project_id: line.project_id, entity_type: 'project_line', entity_id: line.id, action: 'update',
        before: { supplier_id: line.supplier_id }, after: { supplier_id: f.supplier_id, via_order: o.code }, module: 'logistics' });
      emit(db, req.user, { type: 'project_line.supplier_changed', origin: 'logistics', project_id: line.project_id, entity_type: 'project_line', entity_id: line.id,
        dedupe_key: `project_line.supplier_changed:${line.id}:${auditId}`, prev: { supplier_id: line.supplier_id }, next: { supplier_id: f.supplier_id }, affected: ['technical'] });
    }
    // L2-04: „Отложено плащане / разрешение“ set on an order that is already ready releases it now (idempotent otherwise)
    transformReadyOrder(o.id, req.user);
    record(db, req.user, { type: 'supplier_order.updated', project_id: o.project_id, entity_type: 'supplier_order', entity_id: o.id, action: 'update', before: pick(o, Object.keys(f)), after: f, module: 'accounting' });
    // L1-44/45: another supplier for the order is its own notice — Technical follows the supplier of every position
    if (f.supplier_id !== undefined && f.supplier_id !== o.supplier_id)
      emit(db, req.user, { type: 'supplier_order.supplier_changed', origin: 'logistics', project_id: o.project_id, entity_type: 'supplier_order', entity_id: o.id,
        dedupe_key: `supplier_order.supplier_changed:${o.id}:${o.row_version}`, prev: { supplier: o.supplier }, next: { supplier: f.supplier }, affected: ['technical', 'logistics'] });
    return soOut(db.prepare(`${soView} WHERE o.id = ?`).get(o.id));
  })));
  on('contract.payment_recorded', 'transform_ready_supplier_order', (db2, ev) => {
    const t = db2.prepare('SELECT supplier_order_id FROM transactions WHERE id = ?').get(ev.entity_id);
    if (!t?.supplier_order_id) return { skipped: true };
    return transformReadyOrder(t.supplier_order_id, { id: ev.user_id }) || { skipped: 'finance condition or readiness not met' };
  });
}

// Събития, които само уведомяват хора (парите не се пипат тук).
onNotify('payment_request.created', 'notify_management', (db, ev) => {
  const r = db.prepare('SELECT r.*, p.code AS pcode FROM payment_requests r LEFT JOIN projects p ON p.id = r.project_id WHERE r.id = ?').get(ev.entity_id);
  if (!r) return { skipped: true };
  return notify(db, ev, { departments: ['management'], severity: r.exceptional ? 'warn' : 'info',
    title: `Заявка за плащане ${r.code}${r.pcode ? ' — ' + r.pcode : ''}`,
    body: `${r.payee}: ${r.amount}. ${r.reason || ''}`.trim(), link: '/accounting' });
});
onNotify('payment_request.decided', 'notify_accounting', (db, ev) => {
  const r = db.prepare('SELECT r.*, p.code AS pcode FROM payment_requests r LEFT JOIN projects p ON p.id = r.project_id WHERE r.id = ?').get(ev.entity_id);
  if (!r) return { skipped: true };
  const st = ev.next?.status === 'approved' ? 'одобрена' : 'отхвърлена';
  return notify(db, ev, { departments: ['accounting'],
    title: `Заявка за плащане ${st}: ${r.code}${r.pcode ? ' — ' + r.pcode : ''}`,
    body: `${r.payee}: ${r.amount}.${ev.next?.note ? ' Бележка: ' + ev.next.note : ''}`, link: '/accounting' });
});

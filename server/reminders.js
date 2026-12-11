// Автоматични напомняния: случай, който чака повече от 12 часа, известява отговорния
// отдел/потребител. Всяко изпращане се записва в reminders_log (дедупликация: 1/ден/случай)
// — това е историческата основа, върху която отчетите мерят „изпратено ли е, Attention ли е обърнато“.
import { audit, activeOverrides } from './core.js';
import { proformaOpenSql, orderDates, localToday, milestones } from './payments.js';
import { lineTransportDue, supplierOrderPhase, dueOf } from './calc.js';
import { termsFor } from './terms.js';
import { nextCode } from './db.js';

const HOUR_MS = 3600e3;
const THRESHOLD_H = 12;
const BUCKET_SQL = `CAST(strftime('%s','now')/86400 AS INTEGER)`;

// kind → { label, link, severity, targets(db,row) → {departments, users} }
const WATCHDOGS = [
  { kind: 'approval_event', entity: 'event', label: 'Събитие очаква одобрение',
    sql: `SELECT e.id, e.type, e.project_id, e.ts FROM events e WHERE e.approval_status = 'pending'
      AND e.ts < strftime('%Y-%m-%dT%H:%M:%fZ','now', ?)`,
    args: [`-${THRESHOLD_H} hours`], link: r => r.project_id ? `/projects/${r.project_id}` : '/management',
    targets: () => ({ departments: ['management'], users: [] }) },
  { kind: 'approval_row', entity: 'approval', label: 'Одобрение чака решение',
    sql: `SELECT a.id, a.code, a.title, a.project_id FROM approvals a WHERE a.status = 'pending'
      AND a.created_at < datetime('now', ?)`,
    args: [`-${THRESHOLD_H} hours`], link: r => r.project_id ? `/projects/${r.project_id}` : '/management',
    targets: () => ({ departments: ['management'], users: [] }) },
  { kind: 'task_open', entity: 'task', label: 'Задача е отворена',
    sql: `SELECT t.id, t.code, t.title, t.project_id, t.assignee_id, t.assignee_dept, t.due_date, t.created_at FROM tasks t
      WHERE t.status = 'open' AND (t.due_date < date('now') OR t.created_at < datetime('now', ?))`,
    args: [`-${THRESHOLD_H} hours`], link: r => r.project_id ? `/projects/${r.project_id}` : '/',
    targets: r => r.assignee_id ? { departments: [], users: [r.assignee_id] } : { departments: [r.assignee_dept].filter(Boolean), users: [] } },
  { kind: 'stage_pending', entity: 'stage', label: 'Етап от жизнения цикъл закъснява',
    sql: `SELECT s.id, s.name, s.project_id, s.department, s.due_date FROM project_stages s
      WHERE s.status = 'pending' AND s.due_date IS NOT NULL AND s.due_date < date('now')`,
    args: [], link: r => `/projects/${r.project_id}`, targets: r => ({ departments: [r.department || 'management'].filter(Boolean), users: [] }) },
  { kind: 'delivery_planned', entity: 'delivery', label: 'Доставка не е изпратена',
    sql: `SELECT d.id, d.code, d.project_id, d.planned_date FROM deliveries d WHERE d.status = 'planned'
      AND d.planned_date IS NOT NULL AND d.planned_date < date('now')`,
    args: [], link: () => '/logistics', targets: () => ({ departments: ['logistics'], users: [] }) },
  { kind: 'material_request', entity: 'material_request', label: 'Заявка за материали чака обработка',
    sql: `SELECT m.id, m.code, m.project_id, m.needed_by FROM material_requests m WHERE m.status = 'submitted'
      AND m.created_at < datetime('now', ?)`,
    args: [`-${THRESHOLD_H} hours`], link: r => r.project_id ? `/projects/${r.project_id}` : '/warehouse',
    targets: () => ({ departments: ['warehouse'], users: [] }) },
  { kind: 'payment_request', entity: 'payment_request', label: 'Заявка за плащане чака одобрение',
    sql: `SELECT p.id, p.code, p.amount, p.payee, p.project_id FROM payment_requests p WHERE p.status = 'pending'
      AND p.created_at < datetime('now', ?)`,
    args: [`-${THRESHOLD_H} hours`], link: () => '/accounting', targets: () => ({ departments: ['management'], users: [] }) },
  { kind: 'payment_reported', entity: 'transaction', label: 'Докладвано плащане чака потвърждение',
    sql: `SELECT t.id, t.code, t.project_id FROM transactions t WHERE t.status = 'reported' AND t.created_at < datetime('now', ?)`,
    args: [`-${THRESHOLD_H} hours`], link: () => '/accounting?tab=confirm', targets: () => ({ departments: ['accounting'], users: [] }) },
  { kind: 'proforma_due', entity: 'proforma', label: 'Проформа с изтекъл падеж',
    sql: `SELECT p.id, p.code, p.amount, p.due_on, p.project_id FROM proformas p WHERE ${proformaOpenSql('p')}
      AND p.due_on IS NOT NULL AND p.due_on < date('now')`,
    args: [], link: () => '/accounting', targets: () => ({ departments: ['accounting'], users: [] }) },
  { kind: 'issue_open', entity: 'issue', label: 'Критичен проблем е отворен',
    sql: `SELECT i.id, i.code, i.title, i.project_id, i.assigned_dept, i.created_at FROM issues i
      WHERE i.status = 'open' AND i.severity IN ('high','critical') AND i.created_at < datetime('now', ?)`,
    args: [`-${THRESHOLD_H} hours`], link: r => r.project_id ? `/brigade/${r.project_id}` : '/brigade',
    targets: r => ({ departments: [r.assigned_dept || 'technical'].filter(Boolean), users: [] }) },
  { kind: 'change_request', entity: 'change_request', label: 'Заявка за промяна чака администратор',
    sql: `SELECT c.id, c.code, c.entity_label, c.kind FROM change_requests c WHERE c.status = 'pending'
      AND c.created_at < datetime('now', ?)`,
    args: [`-${THRESHOLD_H} hours`], link: () => '/change-requests?scope=queue', targets: () => ({ departments: ['management'], users: [] }) },
  { kind: 'amendment_pending', entity: 'amendment', label: 'Изменение чака одобрение',
    sql: `SELECT a.id, a.code, a.title, a.project_id FROM amendments a WHERE a.status = 'pending'
      AND a.created_at < datetime('now', ?)`,
    args: [`-${THRESHOLD_H} hours`], link: r => r.project_id ? `/projects/${r.project_id}` : '/contracts',
    targets: () => ({ departments: ['management'], users: [] }) },
  { kind: 'project_stuck', entity: 'project', label: 'Обект чака договор',
    sql: `SELECT p.id, p.code, p.name FROM projects p WHERE p.status = 'contract_pending' AND p.archived = 0
      AND p.created_at < datetime('now', ?)`,
    args: [`-${THRESHOLD_H} hours`], link: r => `/projects/${r.id}`, targets: () => ({ departments: ['contracts', 'offers'], users: [] }) },
];

/** Една проходка: за всеки чакащ случай, който все още е в чакащото състояние, изпраща
 *  известие най-много веднъж на ден и запазва записа за отчетите. */
export function sweepReminders(db) {
  const sent = [];
  const insLog = db.prepare(`INSERT INTO reminders_log(entity_type, entity_id, kind, bucket, notified)
    VALUES (?,?,?,?,?) ON CONFLICT(entity_type, entity_id, kind, bucket) DO NOTHING`);
  // ref_type/ref_id: the reminder names its record, so the reader is taken to it (links.js), not to the module's first page
  const insNotif = db.prepare(`INSERT INTO notifications(department, user_id, project_id, title, body, link, severity, ref_type, ref_id) VALUES (?,?,?,?,?,?,?,?,?)`);
  const todayBucket = db.prepare(`SELECT CAST(strftime('%s','now')/86400 AS INTEGER) b`).get().b;
  for (const w of WATCHDOGS) {
    let rows;
    try { rows = db.prepare(w.sql).all(...w.args); } catch { continue; }
    for (const r of rows) {
      const { departments, users } = w.targets(r);
      if (!departments.length && !users.filter(Boolean).length) continue;
      const lr = insLog.run(w.entity, r.id, w.kind, todayBucket, JSON.stringify({ departments, users }));
      if (!lr.changes) continue; // вече напомнено днес
      const link = w.link(r);
      const projectId = r.project_id ?? null;
      for (const d of departments) insNotif.run(d, null, projectId, `⏰ ${w.label}: ${r.code || r.name || r.title || r.entity_label || '#' + r.id}`, `Чака повече от ${THRESHOLD_H} часа.`, link, 'warn', w.entity, r.id);
      for (const u of users.filter(Boolean)) insNotif.run(null, u, projectId, `⏰ ${w.label}: ${r.code || r.name || r.title || '#' + r.id}`, `Чака повече от ${THRESHOLD_H} часа.`, link, 'warn', w.entity, r.id);
      sent.push({ kind: w.kind, entity: w.entity, id: r.id });
    }
  }
  // Сигнали на поръчковия двигател (DESIGN §6): „веднъж“ означава веднъж изобщо, не веднъж дневно — затова bucket = 0.
  const today = localToday();
  const once = (entityType, entityId, kind, notified, title, body, link, projectId, severity = 'warn') => {
    const lr = insLog.run(entityType, entityId, kind, 0, JSON.stringify(notified));
    if (!lr.changes) return false;
    for (const d of notified.departments || []) insNotif.run(d, null, projectId, title, body, link, severity, entityType, entityId);
    for (const u of (notified.users || []).filter(Boolean)) insNotif.run(null, u, projectId, title, body, link, severity, entityType, entityId);
    sent.push({ kind, entity: entityType, id: entityId });
    return true;
  };
  const orders = db.prepare("SELECT * FROM supplier_orders WHERE status NOT IN ('cancelled','delivered')").all();
  for (const o of orders) {
    // the same reading as the Orders list and the calendar (orderTermsOf): day 0, pinned dates, the delivery deadline
    const { terms, overrides, ph } = supplierOrderPhase(db, o, today);
    if (!o.ready_confirmed_at && terms.ready_signal_on && today >= terms.ready_signal_on) {
      // L1-73 / decision 23: the letter names the stage it asks for (its name, amount with VAT and due date) — Finance opens
      // the contract's payment schedule, Logistics its order (Logistics has no contract screen)
      const c = db.prepare('SELECT * FROM contracts WHERE project_id = ?').get(o.project_id);
      const ms = c ? milestones(db, c.id, today) : [];
      const st = ms.find(m => m.kind === 'interim' && (m.gross ?? 0) > 0 && !m.paid_at) || null;
      // the due date zone 3 shows (review wf_406a3f68, L3): the engine's for a working-day contract, a hand-set one wins,
      // the typed due date for a calendar-day one
      const ct = st ? termsFor(db, c, ms, today) : null;
      const due = st ? dueOf(st, ct, ct ? activeOverrides(db, 'contract_payment', st.id).get('due_on') : null).value : null;
      const money = v => `${Number(v).toLocaleString('bg-BG', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`;
      const stage = st ? `„${st.label}“ — ${money(st.gross)} с ДДС${due ? `, падеж ${due}` : ''}` : 'Междинно плащане';
      const title = `Изпрати писмо за междинно плащане към клиента: ${o.code}`;
      const body = `Готовност по поръчката е ${terms.ready_date}. ${stage} по Разплащателния график${c ? ` на договор ${c.code}` : ''}.`;
      // the letter sent before the Logistics copy had its own kind went to both departments: no second copy for those orders
      // (review wf_406a3f68, L8)
      const sentBefore = !!db.prepare("SELECT 1 FROM reminders_log WHERE entity_type = 'supplier_order' AND entity_id = ? AND kind = 'interim_payment_letter'").get(o.id);
      once('supplier_order', o.id, 'interim_payment_letter', { departments: ['accounting'], users: [] }, title, body,
        c ? `/contracts/${c.id}` : '/accounting', o.project_id, 'info');
      if (!sentBefore) once('supplier_order', o.id, 'interim_payment_letter_logistics', { departments: ['logistics'], users: [] }, title, body,
        `/logistics?tab=orders&focus=${o.id}`, o.project_id, 'info');
    }
    // L1-61: the advance still waits and the forecast arrival passes the delivery deadline — Finance sees it in red
    if (terms.forecast && terms.forecast_arrival && terms.deadline && terms.forecast_arrival > terms.deadline) {
      once('supplier_order', o.id, 'advance_wait_past_deadline', { departments: ['accounting'], users: [] },
        `Чака аванс към доставчик — доставката излиза след срока: ${o.code}`,
        `Прогноза за доставка ${terms.forecast_arrival} при срок за доставка ${terms.deadline}. Аванс към ${o.supplier}.`,
        `/accounting?tab=orders&focus=${o.id}`, o.project_id, 'bad');
    }
    if (!o.ready_confirmed_at && terms.ready_date && today > terms.ready_date) {
      once('supplier_order', o.id, 'supplier_order_overdue', { departments: ['logistics'], users: [] },
        `Просрочена поръчка към доставчик: ${o.code}`, `Готовността беше за ${terms.ready_date}; причина и нова дата се изискват.`, '/logistics', o.project_id);
    }
    // L2-94: the arrival (on the road or forecast) passes the contract's delivery deadline — Technical plans the montage on it
    if (ph.phase !== 'delivered' && terms.at_risk && terms.deadline) {
      once('supplier_order', o.id, 'order_at_risk', { departments: ['technical', 'logistics'], users: [] },
        `Доставката излиза след срока на договора: ${o.code}`,
        `Очаквано пристигане ${terms.expected_arrival || terms.forecast_arrival} при срок за доставка ${terms.deadline} (${o.supplier}). Монтажът се планира след пристигането.`,
        `/logistics?tab=orders&focus=${o.id}`, o.project_id, 'bad');
    }
    // L2-95: the first time an order is late (any cause) Contracts gets one task — tell the client, prepare the annex
    if (ph.late && !db.prepare('SELECT 1 FROM tasks WHERE dedupe_key = ?').get(`annex:${o.id}`)) {
      const c = db.prepare('SELECT id, code FROM contracts WHERE project_id = ?').get(o.project_id);
      db.prepare('INSERT INTO tasks(code, project_id, title, description, assignee_dept, due_date, priority, dedupe_key) VALUES (?,?,?,?,?,?,?,?)')
        .run(nextCode(db, 'TSK'), o.project_id, `Уведоми клиента и подготви анекс за срока: ${o.code}`,
          `Поръчката към ${o.supplier} е „Забавено / Просрочено“ (${terms.expected_arrival || terms.ready_date || '—'}; срок ${terms.deadline || '—'}). ${c ? 'Договор ' + (c.code || '') + ': ' : ''}уведомете клиента и, ако срокът се мести, подгответе анекс.`,
          'contracts', today, 'high', `annex:${o.id}`);
      sent.push({ kind: 'annex_task', entity: 'supplier_order', id: o.id });
    }
    for (const d of overrides.filter(r => r.kind === 'producer_delay' && !r.superseded_at)) {
      once('term_override', d.id, 'producer_delay_notice', { departments: ['logistics', 'technical'], users: [] },
        `Забавяне от производител: ${o.code}`, `Нова готовност ${d.value}. Причина: ${d.reason || '—'}`, '/logistics', o.project_id);
    }
  }
  // L1-16: the „Организирай транспорт“ tasks follow their order's readiness date as it moves (payment, delay, correction)
  for (const tk of db.prepare("SELECT * FROM tasks WHERE dedupe_key LIKE 'transport:%' AND status = 'open'").all()) {
    const { ready } = lineTransportDue(db, Number(tk.dedupe_key.slice('transport:'.length)), today);
    if ((ready || null) !== (tk.due_date || null)) db.prepare('UPDATE tasks SET due_date = ? WHERE id = ?').run(ready, tk.id);
  }
  if (sent.length) audit(db, null, { entity_type: 'reminders', action: 'sweep', after: { sent: sent.length, items: sent.slice(0, 50) }, module: 'governance' });
  return sent;
}

export function startReminderWorker(db, intervalMs = 60_000) {
  // първа проверка веднага след старт, после на всеки интервал
  const run = () => { try { sweepReminders(db); } catch (e) { console.error('reminders', e); } };
  const t = setInterval(run, intervalMs);
  t.unref?.();
  run();
  return () => clearInterval(t);
}

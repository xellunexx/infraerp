// Договори + Картон на обекта (core view) + engine visibility, notifications, search.
import { tx, nextCode } from './db.js';
import { HttpError, bad, need, can, needProject, canSeeProject, scopeRows, canSeeMoney, redactMoney, audit, record, updateRow, emit, notify, onNotify, reindex, resolveApproval, setting, activeOverrides, setOverride, clearOverride } from './core.js';
import { milestones, grossOf, localToday, stageStatus, stageNet, stageLabel, contractPlan, sharePcts } from './payments.js';
import { planValue, nextPlanTotal } from './plan.js';
import { signContract, advancePct, inHundredths, PCT_DECIMALS, newContractVersion, setStage, deriveProjectStatus, syncProjectStatus, linesChanged, restateWorkingDays } from './domain.js';
import { progressSummary, finance, contractTerms, workCalendar, dueOf, MAX_TERM_DAYS, calendarDay, withinYears } from './calc.js';
import { h, pick, reqStr, reqDate, typed, refId } from './app.js';
import { refreshProject, weatherView } from './weather.js';
import { recordLink } from './links.js';
import { humanAudit, humanEvent } from './human.js';
import { lineMaterials } from './materials.js';
import { amendmentsOf, decideExtraWork, closeAmendment } from './amendments.js';
import { contractCalendar } from './calendar.js';
import { termsFor, contractDates, calendarTerm, contractTermEnd, annexTypedDates, montageInversion } from './terms.js';
import { urgencyOf, URGENCY, URGENCY_LABEL } from './urgency.js';
import { registerEditor } from './editors.js';
import { annexVersion } from './routes_brigade.js';
import { cleanContacts, mirrorOf, saveContacts, contactsOf } from './contacts.js';

// ТЪмния 7 т.3: what the second address is
const ALT_KINDS = ['site', 'warehouse', 'other'];
/** ТЪмния 7 т.6: the element a КС line is — the same element on a later project carries its execution notes forward. */
export const elementKey = l => l.smr_type_id ? `smr:${l.smr_type_id}` : l.product_id ? `product:${l.product_id}` : l.code ? `code:${String(l.code).trim().toLowerCase()}`
  : `text:${String(l.description || '').trim().toLowerCase().replace(/\s+/g, ' ')}`;
const noteCategories = db => [...new Set(String(setting(db, 'note_categories', 'Общи,Изпълнение') || '').split(',').map(x => x.trim()).filter(Boolean))];
const EXEC_CATEGORY = 'Изпълнение';
// C1-60 (задание „Договор и Финанси“, ч.5 т.3): the contract dates an annex of the day terms moves — they carry its marker
const PROD_DAYS = ['prod_delivery_days', 'internal_prod_days', 'internal_delivery_days'];
// C34-98: every date an annex of days moves carries its marker — production end, delivery start, the interim due date too
// (the production start moves only with Ден 0, never with the days)
const ANNEX_MARKS = [['prod_end', ['internal_prod_days']], ['delivery_start', ['internal_prod_days']], ['interim_due', PROD_DAYS], ['delivery_deadline', PROD_DAYS],
  ['install_start', PROD_DAYS], ['install_end', ['install_days', ...PROD_DAYS]], ['final_due', ['install_days', ...PROD_DAYS]]];
// C34-91: the dates the annex window may set by hand — approved, they are pinned with the annex as their source
const ANNEX_DATES = ['delivery_deadline', 'install_start', 'install_end'];
const ANNEX_INPUTS_VIEW = ['install_days', 'prod_delivery_days', 'internal_prod_days', 'internal_delivery_days'];
/** A calendar-day contract keeps these dates typed in its own columns (decision 21: an annex writes them there). */
const TYPED_COL = { delivery_deadline: 'delivery_deadline', install_start: 'install_start', install_end: 'install_deadline' };
const calAdd = (iso, n) => new Date(Date.parse(iso) + n * 86400000).toISOString().slice(0, 10);
const calSpan = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000);

/** The internal production is part of the contract production + delivery term, never longer than it — one rule for every
 *  write of the day terms: the contract form, an annex confirmed and an annex approved (review wf_2e7be613, 10.12.2026: the
 *  annex window's field dropdown reached a state the form refuses). `termOf(k)` is the term as it will be. */
function internalWithinDelivery(termOf) {
  if (termOf('prod_delivery_days') != null && termOf('internal_prod_days') != null && termOf('internal_prod_days') > termOf('prod_delivery_days'))
    throw bad('Вътрешният срок за производство не може да е по-дълъг от договорения срок за производство и доставка');
}

export default function mountProjects(app, db) {
  // Етапи, управлявани изцяло от домейн действия върху договора — никога ръчни отметки.
  const CONTRACT_STAGES = new Set(['project_card', 'contract_generation', 'contract_approval']);
  const confirmedFact = (contractId, fact) => db.prepare(`SELECT value FROM document_facts WHERE entity_type = 'contract' AND entity_id = ? AND fact = ? AND status = 'confirmed'
    ORDER BY id DESC LIMIT 1`).get(contractId, fact)?.value ?? null;
  // the annexes a contract carries, in order: what each changed (old → new) and the dates as they were before it
  const approvedAnnexes = projectId => db.prepare("SELECT code, changes, decided_at, created_at FROM amendments WHERE project_id = ? AND kind = 'annex_terms' AND status = 'approved' ORDER BY id")
    .all(projectId).map(a => ({ code: a.code, date: String(a.decided_at || a.created_at || '').slice(0, 10), changes: JSON.parse(a.changes || '{}') }));
  const contractView = projectId => {
    const c = db.prepare(`SELECT c.*, p.code AS project_code, p.name AS project_name, cu.name AS customer_name, p.execution_notes,
      pt.full_name AS technical_name, pb.full_name AS brigadier_name, pa.full_name AS accountant_name FROM contracts c
      JOIN projects p ON p.id = c.project_id JOIN customers cu ON cu.id = p.customer_id
      LEFT JOIN users pt ON pt.id = p.technical_id LEFT JOIN users pb ON pb.id = p.brigadier_id LEFT JOIN users pa ON pa.id = p.accountant_id WHERE c.project_id = ?`).get(projectId);
    if (!c) return null;
    c.versions = db.prepare(`SELECT v.id, v.version, v.reason, v.total_value, v.amendment_id, v.created_at, u.full_name AS approved_by_name
      FROM contract_versions v LEFT JOIN users u ON u.id = v.approved_by WHERE v.contract_id = ? ORDER BY v.version`).all(c.id);
    c.appendices = db.prepare('SELECT * FROM contract_appendices WHERE contract_id = ? AND contract_version = ? ORDER BY number').all(c.id, c.active_version ?? 0);
    c.payments = milestones(db, c.id);
    // §14.3: final deadline is computed, never typed — advance paid + production/delivery + install days
    const adv = c.payments.find(p => p.kind === 'advance');
    c.advance_paid_at = adv?.paid_at || null;
    // a contract without an advance runs from its signing; with one, from the day the advance is complete in the ledger
    // decision 21: the dates an approved annex wrote into a calendar-day contract (while the columns still hold them)
    const typed = annexTypedDates(db, c);
    const term = calendarTerm(c, c.payments, typed);   // one rule with the contracts list (server/terms.js)
    c.deadline_start = term.start;
    c.unmatched_paid_at = c.payments.filter(p => p.unmatched_date).map(p => ({ kind: p.kind, label: p.label, date: p.unmatched_date }));
    const days = (a, n) => new Date(Date.parse(a) + Math.round(Number(n)) * 86400000).toISOString().slice(0, 10);
    c.final_deadline = term.end;
    // §14.3: delivery deadline anchors to the real advance payment once paid; before that the typed date is only a forecast.
    // Once the advance is real, a missing production term means "not specified yet" — the stale typed date must not pose as a forecast.
    // decision 21: a delivery deadline an annex wrote is the agreed one, over the term worked out from the advance
    c.delivery_due = typed.delivery_deadline ? typed.delivery_deadline.value : c.deadline_start
      ? (c.prod_delivery_days != null ? days(c.deadline_start, c.prod_delivery_days) : null)
      : c.delivery_deadline;
    c.delivery_due_real = !!typed.delivery_deadline || !!(c.deadline_start && c.prod_delivery_days != null);
    // DESIGN §5: a contract counted in working days gets its terms from the engine (holidays, PAUSE, hand-set terms);
    // the deadline fields every other reader uses then follow the engine, so the contract has one deadline
    c.terms = null;
    c.readiness_date = confirmedFact(c.id, 'readiness_date');
    const today = localToday();
    if (c.days_unit === 'working') {
      c.terms = termsFor(db, c, c.payments, today);   // the one place the engine context is built (server/terms.js)
      c.deadline_start = c.terms.base_date.value;
      c.delivery_due = c.terms.delivery_deadline.value;
      c.delivery_due_real = !!c.terms.delivery_deadline.value && !c.terms.forecast;
      c.final_deadline = c.terms.contract_end;   // the engine's end by kind: never a delivery date standing in for an unknown montage end
      // §8.3: a date the annex froze names its source — „Актуализирано по Анекс №<code>/<date>"
      for (const k of Object.keys(c.terms)) {
        const o = c.terms[k]?.override;
        if (o?.kind === 'annex' && o.amendment) {
          const am = db.prepare('SELECT code, created_at, decided_at FROM amendments WHERE id = ?').get(o.amendment);
          if (am) o.annex_text = `Актуализирано по Анекс №${am.code}/${(am.decided_at || am.created_at || '').slice(0, 10)}`;
          // C34-99: the date the annex replaced („било“) — as the window named it, else the formula of that moment
          const ch = am ? JSON.parse(db.prepare('SELECT changes FROM amendments WHERE id = ?').get(o.amendment).changes || '{}') : {};
          o.was = ch[k]?.old ?? o.formula_value ?? null;
        }
      }
      // C1-60: an approved annex agrees days, not dates — the dates stay the formula's (a later PAUSE or Ден 0 still moves
      // them) and carry the annex as a marker, with the date shown before it („видима следа“, ч.5 т.3)
      for (const am of approvedAnnexes(projectId)) for (const [field, keys] of ANNEX_MARKS) {
        const term = c.terms[field];
        if (!term || term.override) continue;
        // the dates the annex really moved (its record `_dates`, judged at approval); an annex recorded before that kept
        // only its days, so it is read by the days it changed (review wf_406a3f68: an unmoved date was marked)
        if (am.changes._dates ? !(field in am.changes._dates) : !keys.some(k => am.changes[k])) continue;
        term.annex = { code: am.code, date: am.date, text: `Актуализирано по Анекс №${am.code}/${am.date}`, was: am.changes._dates?.[field] ?? null };
      }
    }
    // zone 3: each stage's due date (contract terms or the typed date; a hand-set one wins) and its state against that date.
    // Hand-set stage dates exist only for working-day contracts — the same rule as creating one — so a calendar contract
    // always shows its typed due date, even if a pin is left from when it counted working days
    for (const m of c.payments) {
      m.due = dueOf(m, c.terms, c.terms ? activeOverrides(db, 'contract_payment', m.id).get('due_on') : null);
      m.status = stageStatus(m, m.due.value, today);
    }
    // the trace marker names its author: term_overrides store the user id, the screen shows the person
    const nameOf = uid => uid == null ? null : db.prepare('SELECT full_name FROM users WHERE id = ?').get(uid)?.full_name ?? null;
    if (c.terms) for (const k of Object.keys(c.terms)) { const o = c.terms[k]?.override; if (o) o.by_name = nameOf(o.by); }
    for (const m of c.payments) { const o = m.due?.override; if (o) o.by_name = nameOf(o.by); }
    // C1-77: the trace of a hand-corrected net / gross — shown while the stage still holds the corrected value
    for (const m of c.payments) {
      if (m.id == null) continue;
      const ov = activeOverrides(db, 'contract_payment', m.id);
      const tr = (f, now) => { const o = ov.get(f); return o && now != null && Math.abs(Number(o.value) - Number(now)) <= 0.004
        ? { value: Number(o.value), formula_value: o.formula_value == null ? null : Number(o.formula_value), by: o.created_by, by_name: nameOf(o.created_by), at: o.created_at, reason: o.reason } : null; };
      m.amount_trace = tr('amount', m.net ?? m.amount);
      m.gross_trace = tr('gross', m.gross);
    }
    const progress = progressSummary(db, projectId);
    c.total = progress.contract_value;
    c.progress_pct = progress.progress_pct;
    // the value the payment plan adds up to (one source: the screen settles and splits against it, the server writes by it)
    const value = planValue(db, projectId);
    c.plan_total = value.plan_total;
    c.plan_billed_apart = value.annexed || 0;   // C34-03: annex work billed on its own proforma — outside the plan
    // card 2 (C1-13, C34-03): the value the active version agreed, with its annexes — not the sum of the КС lines
    c.contract_value = value.agreed ?? c.total;
    const valueAnnex = approvedAnnexes(projectId).filter(a => a.changes.total_net).at(-1);
    // C34-98: each day term an annex agreed names it under its field, with the days before it
    // — the last annex that set the term, and only while the contract still holds what it agreed (a later hand edit is not
    // the annex's: review wf_406a3f68)
    c.day_annex = {};
    for (const am of approvedAnnexes(projectId)) for (const k of ANNEX_INPUTS_VIEW) if (am.changes[k]?.new != null)
      c.day_annex[k] = { code: am.code, date: am.date, text: `Актуализирано по Анекс №${am.code}/${am.date}`, was: am.changes[k].old ?? null, to: am.changes[k].new };
    for (const [k, a] of Object.entries(c.day_annex)) if (Number(c[k]) !== Number(a.to)) delete c.day_annex[k];
    // C34-98/99: a value annex re-split the stages — each stage names it, with its amount and % before
    const stageAnnex = new Map();
    for (const am of approvedAnnexes(projectId)) for (const [id, w] of Object.entries(am.changes._stages || {}))
      stageAnnex.set(Number(id), { code: am.code, date: am.date, text: `Актуализирано по Анекс №${am.code}/${am.date}`, was_amount: w.amount ?? null, was_pct: w.pct ?? null });
    for (const m of c.payments) if (m.id != null && stageAnnex.has(m.id)) m.annex = stageAnnex.get(m.id);
    c.value_annex = valueAnnex ? { code: valueAnnex.code, date: valueAnnex.date, text: `Актуализирано по Анекс №${valueAnnex.code}/${valueAnnex.date}`, was: valueAnnex.changes.total_net.old ?? null } : null;
    // C1-80, C34-46: where the signing date comes from — the confirmed date of the Section А contract file, or typed at signing
    // decision 21: a calendar-day contract's typed dates name the annex that set them, with the date before it
    if (!c.terms) {
      c.typed_annex = Object.fromEntries(Object.entries(TYPED_COL).filter(([, col]) => typed[col]).map(([f, col]) => [f, typed[col]]));
    }
    c.section_a_signed = confirmedFact(c.id, 'signed_date');
    c.signed_source = !c.signed_on ? null : c.section_a_signed === c.signed_on ? 'section_a' : 'manual';
    // C1-34: a signing date corrected after signing keeps its trace — the date it replaced, who and when
    const fixed = c.status === 'signed' ? db.prepare(`SELECT a.before, a.ts, u.full_name FROM audit_log a LEFT JOIN users u ON u.id = a.user_id
      WHERE a.entity_type = 'contract' AND a.entity_id = ? AND a.after LIKE '%"signed_on"%' AND a.before LIKE '%"signed_on":"%' ORDER BY a.id DESC LIMIT 1`).get(c.id) : null;
    const was = fixed ? JSON.parse(fixed.before || '{}').signed_on : null;
    c.signed_trace = was && was !== c.signed_on ? { was, by: fixed.full_name || null, at: fixed.ts } : null;
    // before signing the plan is worked out at every read (payments.js planOf): the stages not written yet come with it,
    // each with its money, and the screen is told by how much the advance and the interims exceed the value
    const plan = contractPlan(db, c.id);
    c.plan_virtual = plan ? plan.stages.filter(s => s.virtual).map(s => ({ id: null, kind: s.kind, seq: s.seq, pct: s.pct, amount: s.net, net: s.net, gross: s.gross, typed_by: s.by, virtual: true })) : [];
    c.plan_over = plan?.over ?? 0;
    c.plan_over_pct = plan?.overPct ?? 0;
    c.plan_vat = plan ? Number(setting(db, 'vat_pct', '20')) : null;   // the rate the screen works the gross out with while typing
    c.schedule_gap = c.status === 'signed' && value.agreed != null && c.payments.length && c.payments.every(p => p.net != null) ? Math.round((c.payments.reduce((s, p) => s + p.net, 0) - value.plan_total) * 100) / 100 : null;
    return c;
  };
  // The montage window runs start..end. Every change that moves it (a hand-set date, its removal, the day terms) is refused
  // when IT inverts the window or makes an inversion worse; an inversion that came another way (a pause, a holiday) does not
  // block a change that leaves the window alone (review 10.12.2026: the rule sat on the pin routes and judged the state).
  const inversion = v => montageInversion(v.terms);   // one rule with the signing-date correction (routes_brigade.js)
  const keepsWindow = (before, after) => {
    if (inversion(after) > inversion(before)) throw bad(`Крайният срок е преди началото на монтажа (${after.terms.install_end.value} < ${after.terms.install_start.value})`);
    return after;
  };
  // the list reads the dates as the contract screen does (second review 10.12.2026, C12): the montage start and the contract's
  // end from the same readers — not the typed columns a working-day contract leaves empty
  app.get('/api/contracts', h(req => { need(req.user, 'contracts'); return scopeRows(db, req.user, db.prepare(`SELECT c.*, p.code AS project_code, p.name AS project_name, cu.name AS customer_name,
    (SELECT COALESCE(SUM(qty * unit_price), 0) FROM project_lines l WHERE l.project_id = c.project_id AND l.removed = 0) AS total
    FROM contracts c JOIN projects p ON p.id = c.project_id JOIN customers cu ON cu.id = p.customer_id ORDER BY c.id DESC`).all())
    .map(r => { const payments = milestones(db, r.id), terms = termsFor(db, r, payments);   // the dates only, not the whole view
      return { ...r, install_from: contractDates(db, r, terms).install_start, final_deadline: contractTermEnd(db, r, payments, terms) }; }); }));
  app.get('/api/projects/:pid/contract', h(req => { need(req.user, 'contracts'); needProject(db, req.user, req.params.pid); return contractView(Number(req.params.pid)); }));
  // R-M1: the „Договори“ module opens one contract per screen; the alias resolves the contract's project and
  // returns the very same view — there is no second copy of the contract logic.
  app.get('/api/contracts/:id', h(req => {
    need(req.user, 'contracts');
    const c = db.prepare('SELECT project_id FROM contracts WHERE id = ?').get(Number(req.params.id));
    if (!c) throw new HttpError(404, 'Няма договор');
    needProject(db, req.user, c.project_id);
    return contractView(c.project_id);
  }));
  // Тъмния 3 т.3: whoever keeps the site card (projects write — the technician too) corrects the client's contact details from it.
  // One customer row, so the new contact shows on every project of that client; name, ЕИК and address stay with Клиенти.
  app.patch('/api/projects/:id/customer-contact', h(req => tx(db, () => {
    need(req.user, 'projects', 'write');
    const id = Number(req.params.id); needProject(db, req.user, id);
    const p = db.prepare('SELECT customer_id FROM projects WHERE id = ?').get(id);
    if (!p) throw new HttpError(404, 'Обектът не е намерен');
    const before = db.prepare('SELECT * FROM customers WHERE id = ?').get(p.customer_id);
    if (Array.isArray(req.body?.contacts)) {
      const list = cleanContacts(req.body.contacts), was = contactsOf(db, before.id);
      const text = l => l.map(c => [c.name, c.position, c.phone, c.email].filter(Boolean).join(', ')).join('; ') || null;
      const m = mirrorOf(list);
      updateRow(db, 'customers', before.id, m, req.body?.row_version);
      saveContacts(db, before.id, list);
      const after = db.prepare('SELECT * FROM customers WHERE id = ?').get(before.id);
      reindex(db, 'customer', after.id, after.code, after.name, [after.contact_person, after.address, after.email, after.phone, after.vat_no].filter(Boolean).join(' '));
      record(db, req.user, { type: 'customer.updated', project_id: id, entity_type: 'customer', entity_id: after.id, action: 'update', module: 'projects',
        before: { contacts: text(was) }, after: { contacts: text(list) } });
      return { ...after, contacts: contactsOf(db, after.id) };
    }
    const keys = ['contact_person', 'phone', 'email'].filter(k => req.body?.[k] !== undefined);
    const f = Object.fromEntries(keys.map(k => [k, String(req.body[k] ?? '').trim() || null]));
    if (f.email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(f.email)) throw bad('Невалиден имейл');
    const changed = keys.filter(k => f[k] !== (before[k] ?? null));
    if (!changed.length) return before;
    updateRow(db, 'customers', before.id, Object.fromEntries(changed.map(k => [k, f[k]])), req.body?.row_version);
    const after = db.prepare('SELECT * FROM customers WHERE id = ?').get(before.id);
    reindex(db, 'customer', after.id, after.code, after.name, [after.contact_person, after.address, after.email, after.phone, after.vat_no].filter(Boolean).join(' '));
    record(db, req.user, { type: 'customer.updated', project_id: id, entity_type: 'customer', entity_id: after.id, action: 'update', module: 'projects',
      before: Object.fromEntries(changed.map(k => [k, before[k] ?? null])), after: Object.fromEntries(changed.map(k => [k, after[k]])) });
    return after;
  })));
  // т.45: the Manager sets the project's urgency by hand (with a reason) or clears it back to the calculated one
  app.put('/api/projects/:id/urgency', h(req => tx(db, () => {
    need(req.user, 'approvals', 'approve'); needProject(db, req.user, req.params.id);
    const id = Number(req.params.id), p = db.prepare('SELECT urgency_manual, urgency_reason FROM projects WHERE id = ?').get(id);
    if (!p) throw new HttpError(404, 'Обектът не е намерен');
    const level = req.body?.level ?? null, reason = String(req.body?.reason || '').trim();
    if (level != null && !URGENCY.includes(level)) throw bad('Спешността е normal, urgent или very_urgent');
    if (level != null && !reason) throw bad('Напишете причината за ръчната спешност');
    db.prepare('UPDATE projects SET urgency_manual = ?, urgency_reason = ?, urgency_by = ?, urgency_at = ?, row_version = row_version + 1 WHERE id = ?')
      .run(level, level ? reason : null, level ? req.user.id : null, level ? new Date().toISOString().slice(0, 19).replace('T', ' ') : null, id);
    record(db, req.user, { type: 'project.urgency_set', project_id: id, entity_type: 'project', entity_id: id, action: 'urgency', module: 'projects',
      before: { urgency: p.urgency_manual ? URGENCY_LABEL[p.urgency_manual] : 'изчислена' }, after: { urgency: level ? URGENCY_LABEL[level] : 'изчислена', reason: level ? reason : null } });
    return { ok: true };
  })));
  // т.4, 5, 14: one calendar of the contract for every place that shows it; each lane only for who may read that module
  app.get('/api/projects/:pid/calendar', h(req => {
    need(req.user, 'projects'); needProject(db, req.user, req.params.pid);
    const pid = Number(req.params.pid);
    return contractCalendar(db, req.user, pid, can(req.user, 'contracts') || can(req.user, 'finance') ? contractView(pid) : null);
  }));
  app.get('/api/contract-versions/:id', h(req => { need(req.user, 'contracts');
    const v = db.prepare('SELECT * FROM contract_versions WHERE id = ?').get(req.params.id);
    if (!v) throw new HttpError(404, 'Няма такава версия');
    needProject(db, req.user, db.prepare('SELECT project_id FROM contracts WHERE id = ?').get(v.contract_id).project_id);
    return { ...v, snapshot: JSON.parse(v.snapshot), appendices: db.prepare('SELECT * FROM contract_appendices WHERE contract_id = ? AND contract_version = ? ORDER BY number').all(v.contract_id, v.version) }; }));
  // one write path (server/editors.js): this route and an approved change request both edit a contract through editContract
  const CONTRACT_EDIT = ['template', 'special_terms', 'delivery_deadline', 'install_start', 'install_deadline', 'advance_pct', 'payment_terms_days',
    'contract_kind', 'prod_delivery_days', 'install_days', 'days_unit', 'subject_kind', 'internal_prod_days', 'internal_delivery_days', 'final_payment_days',
    'readiness_letter_required', 'subject_text'];
  const editContract = (user, id, body) => {
    const c = db.prepare('SELECT * FROM contracts WHERE id = ?').get(Number(id));
    if (!c) throw new HttpError(404, 'Няма договор');
    const pid = c.project_id;
    const f = typed(pick(body || {}, CONTRACT_EDIT), [['payment_terms_days', 'Срок за плащане (дни)', 'int', { max: MAX_TERM_DAYS }]]);
    // R-C1: the unit of the terms changes only on a contract nobody has signed or paid; a signed one is converted by its own step (later)
    if (f.days_unit === c.days_unit) delete f.days_unit;
    if (f.days_unit !== undefined) {
      if (!['calendar', 'working'].includes(f.days_unit)) throw bad('Сроковете се броят в календарни или в работни дни');
      // decision 1 (11.12.2026, C1-02): a contract counts working days; calendar days stay only on the contracts that have them
      if (f.days_unit === 'calendar') throw bad('Договорите се броят в работни дни — календарни дни остават само за вече сключените по стария начин');
      if (c.status === 'signed' || milestones(db, c.id).some(m => m.paid > 0)) throw bad('Смяната към работни дни за подписан договор става с отделна стъпка за преобразуване.');
    }
    for (const [k, label] of [['delivery_deadline', 'Срок за доставка'], ['install_start', 'Начало на монтажа'], ['install_deadline', 'Краен срок за монтаж']])
      if (f[k] !== undefined) f[k] = reqDate(f[k], label, { required: false });
    if (f.subject_kind !== undefined && f.subject_kind != null && !['supply_install', 'supply_only', 'service_only', 'other'].includes(f.subject_kind)) throw bad('Невалиден предмет на договора');
    if (f.readiness_letter_required !== undefined) f.readiness_letter_required = f.readiness_letter_required ? 1 : 0;
    // Дневните срокове се уточняват и след подпис (доставчикът/оферантът ги потвърждава по-късно);
    // договорените клаузи са заключени след изпращане за одобрение и се менят само с анекс.
    // decision 4 (C1-27): the special terms are an operational note outside the contract text — written at any time
    const OPERATIONAL = ['prod_delivery_days', 'install_days', 'internal_prod_days', 'internal_delivery_days', 'subject_text', 'special_terms'];
    // decision 19 (C1-02): an unsigned calendar-day contract is moved to working days in any status before signing
    if (f.days_unit === 'working') OPERATIONAL.push('days_unit');
    if (c.status !== 'draft' && Object.keys(f).some(k => !OPERATIONAL.includes(k)))
      throw bad('Договорът вече е изпратен за одобрение. Променя се само след връщане или с анекс. Дневните срокове се уточняват и след подпис.');
    if (f.contract_kind !== undefined && f.contract_kind != null && !['standard', 'client_template'].includes(f.contract_kind)) throw bad('Невалиден вид договор');
    for (const k of ['prod_delivery_days', 'install_days', 'internal_prod_days', 'internal_delivery_days', 'final_payment_days']) if (f[k] !== undefined && f[k] != null && f[k] !== '') {
      const n = Number(f[k]); if (!Number.isFinite(n) || n < 0) throw bad('Невалиден срок в дни');
      if (n > MAX_TERM_DAYS) throw bad(`Срокът в дни е най-много ${MAX_TERM_DAYS}`);
      f[k] = n;
    } else if (f[k] === '') f[k] = null;
    // the internal production is part of the contract production + delivery term, never longer than it
    internalWithinDelivery(k => f[k] !== undefined ? f[k] : c[k]);
    if (f.advance_pct !== undefined) { if (f.advance_pct === null) f.advance_set = 0; else f.advance_set = 1; f.advance_pct = f.advance_pct === null ? 0 : advancePct(f.advance_pct); }
    const s = f.install_start ?? c.install_start, e = f.install_deadline ?? c.install_deadline;
    if (s && e && e < s) throw bad('Крайният срок е преди началото на монтажа');
    // the day terms move the engine's window wherever it has one — after signing, and before it once Ден 0 is pinned by hand
    // (second review 10.12.2026, C10: the guard ran after signing only)
    const before = contractView(pid);
    updateRow(db, 'contracts', c.id, f, body?.row_version);
    keepsWindow(before, contractView(pid));
    record(db, user, { type: 'contract.updated', project_id: pid, entity_type: 'contract', entity_id: c.id, action: 'update', before: pick(c, Object.keys(f)), after: f, module: 'contracts' });
    if (f.days_unit === 'working') restateWorkingDays(db, user, pid);   // decision 19: the text says working days at once
    return contractView(pid);
  };
  // 1.3: „Аванс %“ is one number — contracts.advance_pct (Ден 0, Приложение 3, signing) and the advance stage of the plan
  // carry it together. The schedule table writes it (PUT …/contract/payments), the contract field (API) writes the same
  // clause; the plan's amounts are worked out from it at every read (payments.js planOf), so nothing has to follow it.
  registerEditor(db, 'contract', CONTRACT_EDIT, editContract);
  app.patch('/api/projects/:pid/contract', h(req => tx(db, () => {
    need(req.user, 'contracts', 'write'); needProject(db, req.user, req.params.pid);
    const c = db.prepare('SELECT id FROM contracts WHERE project_id = ?').get(Number(req.params.pid));
    if (!c) throw new HttpError(404, 'Няма договор');
    return editContract(req.user, c.id, req.body);
  })));
  // DESIGN §5.3: the readiness letter date typed on the contract (no file read yet: document_id NULL). A correction is a new
  // confirmed row, the latest counts and the earlier ones stay as history. The engine reads it on every view.
  app.put('/api/projects/:pid/contract/facts/:fact', h(req => tx(db, () => {
    need(req.user, 'contracts', 'write'); needProject(db, req.user, req.params.pid);
    const pid = Number(req.params.pid), c = db.prepare('SELECT * FROM contracts WHERE project_id = ?').get(pid);
    if (!c) throw new HttpError(404, 'Няма договор');
    const fact = req.params.fact;
    if (fact !== 'readiness_date') throw bad('Тук се въвежда датата на писмото за готовност');
    const value = String(req.body?.value ?? '').trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw bad('Невалидна дата');
    if (!calendarDay(value)) throw bad('Такава дата няма в календара');
    if (value > localToday()) throw bad('Датата на писмото не може да е в бъдещето');
    const prev = confirmedFact(c.id, fact);
    db.prepare(`INSERT INTO document_facts (entity_type, entity_id, fact, value, status, decided_by, decided_at) VALUES ('contract', ?, ?, ?, 'confirmed', ?, datetime('now'))`)
      .run(c.id, fact, value, req.user.id);
    record(db, req.user, { type: 'contract.updated', project_id: pid, entity_type: 'contract', entity_id: c.id, action: 'fact', before: { [fact]: prev }, after: { [fact]: value }, module: 'contracts' });
    return contractView(pid);
  })));
  // DESIGN §8.3 / T19: the annex review. The confirm writes the rows the person checked (optionally corrected) as a
  // pending amendment — nothing applies at upload or at the confirm. The approval act applies them in one transaction:
  // input days onto the contract, a new contract version for the amount with the payment plan re-split, and the derived
  // end-dates pinned as term_overrides kind 'annex' — the legal freeze of what the annex agreed, with its trace.
  const ANNEX_INPUTS = ['install_days', 'prod_delivery_days', 'internal_prod_days', 'internal_delivery_days'];
  // decision 21 (C34-91/95): the typed dates an annex writes on a calendar-day contract — the delivery deadline, the montage
  // start and end; a new montage length moves the end from the start in calendar days, a moved start keeps the length. One
  // computation for apply (an inverted window is refused there, never left pending: review wf_406a3f68) and the approval.
  const typedAnnexDates = (cur, ch) => {
    const set = {};
    for (const f of ANNEX_DATES) if (ch[f]?.new && cur[TYPED_COL[f]] !== ch[f].new) set[TYPED_COL[f]] = ch[f].new;
    const start = set.install_start ?? cur.install_start;
    if (!ch.install_end?.new && start) {
      if (ch.install_days?.new != null) set.install_deadline = calAdd(start, Number(ch.install_days.new) - 1);
      else if (set.install_start && cur.install_start && cur.install_deadline) set.install_deadline = calAdd(start, calSpan(cur.install_start, cur.install_deadline));
      if (set.install_deadline === cur.install_deadline) delete set.install_deadline;
    }
    const end = set.install_deadline ?? cur.install_deadline;
    if (start && end && end < start) throw bad('По анекса краят на монтажа е преди началото му');
    return set;
  };
  /** The plan re-split onto a new plan value: a stage with booked money keeps its history, the open stages share the
   *  remainder in proportion to their percents; the last open stage absorbs the rounding of the net AND of the gross, so the
   *  gross parts add up to the contract gross (as at signing). A value below the money already booked is refused: the
   *  stages would go negative. */
  // the contract value of the active version, and whether an annex value moves it (to the cent)
  const contractTotal = c => db.prepare('SELECT total_value FROM contract_versions WHERE contract_id = ? AND version = ?').get(c.id, c.active_version)?.total_value ?? null;
  const totalMoves = (cur, n) => cur == null || Math.abs(n - cur) > 0.005;
  const resplit = (c, planTotal) => {
    const vat = Number(setting(db, 'vat_pct', '20'));
    const stages = db.prepare('SELECT * FROM contract_payments WHERE contract_id = ? ORDER BY seq, id').all(c.id);
    // „booked“ = what the plan itself counts for the stage (named, through its proforma, or reported), from the one reader:
    // a payment booked on the proforma names no stage, yet it paid this one
    const received = new Map(milestones(db, c.id).map(m => [m.id, (m.paid || 0) + (m.reported || 0)]));
    const booked = stages.filter(m => received.get(m.id) > 0);
    const open = stages.filter(m => !booked.includes(m) && m.pct != null);
    const fixed = stages.filter(m => !open.includes(m));
    const kept = Math.round(fixed.reduce((s, m) => s + (m.amount || 0), 0) * 100) / 100;
    const remainder = Math.round((planTotal - kept) * 100) / 100;
    if (remainder < 0 || (remainder > 0 && !open.length)) throw bad(remainder < 0
      ? `Новата стойност ${planTotal.toFixed(2)} е под вече платеното и записаното по графика (${kept.toFixed(2)} без ДДС) — така анексът не може да се приложи`
      : 'В графика няма неплатен етап, който да поеме новата стойност');
    const pctSum = open.reduce((s, m) => s + (m.pct || 0), 0), oneVat = stages.every(m => (m.vat_pct ?? vat) === (stages[0]?.vat_pct ?? vat));
    let acc = 0, accGross = 0;
    const out = open.map((m, i) => {
      const last = i === open.length - 1, mv = m.vat_pct ?? vat;
      const net = last || !pctSum ? Math.round((remainder - acc) * 100) / 100 : Math.round((m.pct || 0) / pctSum * remainder * 100) / 100;
      const gross = last && oneVat ? Math.round((grossOf(planTotal, mv) - fixed.reduce((s, f) => s + (f.gross ?? grossOf(f.amount || 0, mv)), 0) - accGross) * 100) / 100 : grossOf(net, mv);
      acc = Math.round((acc + net) * 100) / 100; accGross = Math.round((accGross + gross) * 100) / 100;
      return { m, net, gross };
    });
    return out;
  };
  app.post('/api/projects/:pid/annexes/:docId/apply', h(req => tx(db, () => {
    need(req.user, 'contracts', 'write'); needProject(db, req.user, req.params.pid);
    const pid = Number(req.params.pid);
    const c = db.prepare('SELECT * FROM contracts WHERE project_id = ?').get(pid);
    if (!c) throw new HttpError(404, 'Няма договор');
    if (c.status !== 'signed') throw bad('Анекс се прилага към подписан договор');
    const doc = db.prepare('SELECT * FROM documents WHERE id = ? AND project_id = ?').get(Number(req.params.docId), pid);
    if (!doc) throw new HttpError(404, 'Няма такъв документ');
    // one annex at a time, each file once: every change is computed against the contract as it stands, so a second annex
    // waiting beside the first would be judged against values the first is about to change
    const annexes = db.prepare("SELECT code, status, changes FROM amendments WHERE project_id = ? AND kind = 'annex_terms' AND status IN ('pending', 'approved')").all(pid);
    // an annex is one version of a file: a later version (a second annex saved under the first one's name) is a new annex —
    // the version whose reading is applied; a version that reads nothing (a signed scan) is the same annex (C6)
    const version = annexVersion(db, doc);
    // the window confirms the reading of the version it opened: a version saved since (or a page not reloaded) is another
    // annex, and its rows were never seen (review wf_2e7be613, 10.12.2026: version 1's rows were confirmed under version 2)
    if (req.body?.version != null && Number(req.body.version) !== version) throw bad('Файлът на анекса има по-нова версия — затворете прегледа и го отворете отново.');
    const same = annexes.find(x => { const ch = JSON.parse(x.changes || '{}'); return ch._document === doc.id && (ch._version == null || ch._version === version); });
    if (same) throw bad(`Този анекс вече е приложен (${same.code})`);
    const waiting = annexes.find(x => x.status === 'pending');
    if (waiting) throw bad(`Анекс ${waiting.code} чака одобрение — първо се решава той`);
    const rows = req.body?.rows;
    if (!rows || typeof rows !== 'object' || Array.isArray(rows) || !Object.keys(rows).length) throw bad('Потвърдете редовете за прилагане — нищо не се прилага само по себе си');
    // a term the annex restates (equal to the contract) is no change and is not kept: kept, the approval wrote it back over
    // what moved since — a restated value undid extra work approved in between (fourth check wf_f6f757a2, 10.12.2026).
    // Which wins when the contract moves between confirming and approving is the operator's decision (open)
    const changes = {};
    for (const [k, v] of Object.entries(rows)) {
      if (ANNEX_INPUTS.includes(k)) {
        const n = Number(v);
        if (!Number.isFinite(n) || n <= 0 || n > MAX_TERM_DAYS) throw bad('Невалиден срок в работни дни');
        if (n !== c[k]) changes[k] = { old: c[k] ?? null, new: n };
      } else if (ANNEX_DATES.includes(k)) {
        // C34-91: a date the person sets in the window — the annex names it; approved, it is pinned with the annex as source
        const iso = String(v ?? '').trim();
        if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) throw bad('Въведете дата във вида ГГГГ-ММ-ДД');
        if (!calendarDay(iso)) throw bad('Такава дата няма в календара');
        // decision 21 (C34-91/95): on a calendar-day contract the annex date is the typed date it replaces
        const cur = c.days_unit !== 'working' ? c[TYPED_COL[k]] ?? null : contractView(pid).terms?.[k]?.value ?? null;
        if (iso !== cur) changes[k] = { old: cur, new: iso };
      } else if (k === 'total_net') {
        const n = Math.round(Number(v) * 100) / 100;
        if (!Number.isFinite(n) || n <= 0) throw bad('Невалидна стойност на договора');
        const cur = contractTotal(c);
        if (totalMoves(cur, n)) changes.total_net = { old: cur, new: n };
      } else throw bad(`Полето ${k} не се уточнява с анекс`);
    }
    if (!Object.keys(changes).length) throw bad('Няма промяна за прилагане');
    internalWithinDelivery(k => changes[k] ? changes[k].new : c[k]);
    if (c.days_unit !== 'working') typedAnnexDates(c, changes);   // the typed window as the approval would write it
    // the montage window by the contract form's rule (keepsWindow), on the terms as they would be — probed and undone; the
    // approval judges it again on the contract as it is then (review wf_13b28655: an annex inverted a window the form refuses)
    const terms = Object.fromEntries(ANNEX_INPUTS.filter(k => changes[k]).map(k => [k, changes[k].new]));
    if (Object.keys(terms).length) {
      const before = contractView(pid);
      let after;
      db.exec('SAVEPOINT annex_window');
      try { updateRow(db, 'contracts', c.id, terms); after = contractView(pid); }
      finally { db.exec('ROLLBACK TO annex_window'); db.exec('RELEASE annex_window'); }
      keepsWindow(before, after);
    }
    if (changes.total_net) resplit(c, nextPlanTotal(db, pid, changes.total_net.new));   // refused here, on the value the approval splits on
    const code = nextCode(db, 'ANX');
    const id = Number(db.prepare(`INSERT INTO amendments(code, project_id, kind, title, description, changes, status, created_by, amount) VALUES (?,?, 'annex_terms', ?,?,?, 'pending', ?, ?)`)
      .run(code, pid, `Анекс към ${c.code}`, null, JSON.stringify({ ...changes, _document: doc.id, _version: version }), req.user.id, changes.total_net?.new ?? null).lastInsertRowid);
    audit(db, req.user, { project_id: pid, entity_type: 'amendment', entity_id: id, action: 'request', after: { code, kind: 'annex_terms', changes }, module: 'contracts' });
    // the person confirmed the rows: the file's reading is decided (what they confirmed, not what was read), the proposal closes
    db.prepare("UPDATE document_facts SET status = 'confirmed', value = ?, decided_by = ?, decided_at = datetime('now') WHERE document_id = ? AND version = ? AND fact = 'annex_terms' AND status = 'proposed'")
      .run(JSON.stringify(rows), req.user.id, doc.id, version);
    emit(db, req.user, { type: 'amendment.requested', origin: 'contracts', project_id: pid, entity_type: 'amendment', entity_id: id, dedupe_key: `amendment.requested:${id}`,
      next: { code, title: `Анекс към ${c.code}`, amount: changes.total_net?.new ?? null, approver: 'Управител' }, approval_status: 'pending', affected: ['management'] });
    return db.prepare('SELECT * FROM amendments WHERE id = ?').get(id);
  })));
  app.post('/api/annex-terms/:id/approve', h(req => tx(db, () => {
    if (!can(req.user, 'approvals', 'approve')) throw new HttpError(403, 'Анексът се одобрява от Управител');
    const am = db.prepare('SELECT * FROM amendments WHERE id = ?').get(Number(req.params.id));
    if (!am || am.kind !== 'annex_terms') throw new HttpError(404, 'Няма такъв анекс');
    if (am.status !== 'pending') throw bad('Анексът вече е решен');
    const pid = am.project_id, c = db.prepare('SELECT * FROM contracts WHERE project_id = ?').get(pid);
    const ch = JSON.parse(am.changes || '{}');
    const beforeAnnex = contractView(pid), prior = beforeAnnex.terms;   // the dates as everyone saw them before the annex: the notices say „from → to“
    const inputs = Object.fromEntries(ANNEX_INPUTS.filter(k => ch[k]).map(k => [k, ch[k].new]));
    internalWithinDelivery(k => inputs[k] !== undefined ? inputs[k] : c[k]);   // against the contract as it is now
    if (Object.keys(inputs).length) { updateRow(db, 'contracts', c.id, inputs); keepsWindow(beforeAnnex, contractView(pid)); }
    // what the annex replaced is the contract as it is now, not as it was at confirming (third check wf_1fdb3f77): the
    // notice and the annex's own record name what the approval replaced
    const replaced = { ...Object.fromEntries(Object.keys(inputs).map(k => [k, c[k] ?? null])), ...(ch.total_net ? { total_net: contractTotal(c) } : {}) };
    const agreedTo = k => k === 'total_net' ? ch.total_net.new : inputs[k];
    const moved = Object.keys(replaced).filter(k => k === 'total_net' ? totalMoves(replaced[k], agreedTo(k)) : agreedTo(k) !== replaced[k]);
    db.prepare('UPDATE amendments SET changes = ? WHERE id = ?').run(JSON.stringify({ ...ch, ...Object.fromEntries(Object.keys(replaced).map(k => [k, { old: replaced[k], new: agreedTo(k) }])) }), am.id);
    // one notice for what the annex moved: the day terms and the contract value, old → new, naming the annex
    const named = k => k === 'total_net' ? 'total_value' : k;
    if (moved.length) record(db, req.user, { type: 'contract.updated', project_id: pid, entity_type: 'contract', entity_id: c.id, action: 'update',
      before: Object.fromEntries(moved.map(k => [named(k), replaced[k]])), after: { ...Object.fromEntries(moved.map(k => [named(k), agreedTo(k)])), annex: am.code }, module: 'contracts' });
    // an annex of the value is a version of the contract whatever the value is by now: its appendices say the annex's
    // terms (fifth check wf_ff7855bd: the value reached by extra work in between made no version, Приложение №3 kept 19 р.д.)
    if (ch.total_net) {
      newContractVersion(db, pid, `Анекс ${am.code}`, { amendment_id: am.id, approved_by: req.user.id, agreed_total: ch.total_net.new });
      // the plan re-splits onto the new plan value (the annexed value without the annex work billed on its own proforma)
      const interims = db.prepare("SELECT COUNT(*) n FROM contract_payments WHERE contract_id = ? AND kind = 'interim'").get(c.id).n;
      const split = new Map(resplit(c, planValue(db, pid).plan_total).map(x => [x.m.id, x]));
      // the re-split amounts are the stages' new formula: a hand correction of the old amount no longer stands on them
      const supersede = db.prepare("UPDATE term_overrides SET superseded_at = datetime('now'), superseded_by = ? WHERE entity_type = 'contract_payment' AND entity_id = ? AND field IN ('amount', 'gross') AND superseded_at IS NULL");
      for (const { m, net, gross } of split.values()) {
        db.prepare('UPDATE contract_payments SET amount = ?, gross = ? WHERE id = ?').run(net, gross, m.id);
        if (net !== m.amount || gross !== m.gross) supersede.run(req.user?.id ?? null, m.id);
      }
      // decision 17 (C34-96): after a value annex each stage's % is its new share of the value, in hundredths adding up to
      // 100; the % before stays in the record — one notice per re-split stage (its amount and its %), a stage whose money
      // is booked keeps its amount and only its % moves (kept in the audit)
      const stages = db.prepare('SELECT * FROM contract_payments WHERE contract_id = ? ORDER BY seq, id').all(c.id);
      // C34-98/99: each stage keeps on the annex its amount and % before it (the marker's „било“)
      const wasStages = Object.fromEntries([...split.values()].map(({ m }) => [m.id, { amount: m.amount ?? null, pct: m.pct ?? null }]));
      const kS = JSON.parse(db.prepare('SELECT changes FROM amendments WHERE id = ?').get(am.id).changes || '{}');
      db.prepare('UPDATE amendments SET changes = ? WHERE id = ?').run(JSON.stringify({ ...kS, _stages: wasStages }), am.id);
      const sum = stages.reduce((s, m) => s + (m.amount || 0), 0);
      const list = stages.map(m => ({ m, net: m.amount || 0, pct: m.pct }));
      if (sum > 0) sharePcts(list, sum, 100);
      for (const r of list) {
        const was = split.get(r.m.id)?.m, pctMoved = sum > 0 && r.pct !== r.m.pct;
        if (pctMoved) db.prepare('UPDATE contract_payments SET pct = ? WHERE id = ?').run(r.pct, r.m.id);
        const pcts = pctMoved ? [{ pct: r.m.pct }, { pct: r.pct }] : [{}, {}];
        if (was && was.amount !== r.m.amount) record(db, req.user, { type: 'contract_payment.changed', project_id: pid, entity_type: 'contract', entity_id: c.id, action: 'payment_plan',
          before: { amount: was.amount, ...pcts[0] }, after: { stage: stageLabel(r.m, interims), amount: r.m.amount, ...pcts[1], annex: am.code }, module: 'contracts' });
        else if (pctMoved) audit(db, req.user, { project_id: pid, entity_type: 'contract', entity_id: c.id, action: 'payment_plan', before: pcts[0],
          after: { stage: stageLabel(r.m, interims), ...pcts[1], annex: am.code }, module: 'contracts' });
      }
    }
    // C34-91: a date the window named is pinned with the annex as its source. What it replaced is the date shown before the
    // annex (prior) — the same value the notice names, kept on the annex for the marker „било“ (review wf_406a3f68)
    const fresh = contractView(pid);
    const kept = JSON.parse(db.prepare('SELECT changes FROM amendments WHERE id = ?').get(am.id).changes || '{}');
    const pinned = [];
    for (const field of ANNEX_DATES) if (ch[field]?.new) {
      const term = fresh.terms?.[field];
      if (!term || term.value === ch[field].new) continue;
      setOverride(db, req.user, { project_id: pid, entity_type: 'contract', entity_id: c.id, field, value: ch[field].new, formula_value: term.formula ?? term.value,
        kind: 'annex', reason: `Актуализирано по Анекс ${am.code}`, amendment_id: am.id, shown: prior?.[field]?.value ?? null });
      pinned.push(field);
      kept[field] = { ...(kept[field] || {}), old: prior?.[field]?.value ?? null };
    }
    // C1-60 / C34-98: every other date the annex moved — by its days, or through a pinned date (the interim due follows a
    // pinned delivery deadline) — stays the formula's and carries the annex marker with the date before it. Judged after
    // the pins, so nothing the annex moved goes unmarked and nothing it left in place is marked
    const after = fresh.terms && pinned.length ? contractView(pid) : fresh;
    const dates = Object.fromEntries(ANNEX_MARKS.map(([f]) => f).filter(f => !pinned.includes(f) && after.terms?.[f] && (prior?.[f]?.value ?? null) !== (after.terms[f].value ?? null))
      .map(f => [f, prior?.[f]?.value ?? null]));
    db.prepare('UPDATE amendments SET changes = ? WHERE id = ?').run(JSON.stringify({ ...kept, _dates: dates }), am.id);
    // the dates the annex moved are announced old → new, naming the annex (a pinned date announced itself above)
    const movedDates = Object.keys(dates);
    if (movedDates.length) record(db, req.user, { type: 'contract.updated', project_id: pid, entity_type: 'contract', entity_id: c.id, action: 'annex_dates',
      before: Object.fromEntries(movedDates.map(f => [f, dates[f]])), after: { ...Object.fromEntries(movedDates.map(f => [f, after.terms[f].value ?? null])), annex: am.code }, module: 'contracts' });
    // decision 21 (C34-91/95): a calendar-day contract has no engine dates — the annex writes its typed dates; the dates it
    // replaced and the ones it wrote stay on the annex (the marker „било“ stands while the column holds what the annex wrote)
    if (!fresh.terms) {
      const cur = db.prepare('SELECT * FROM contracts WHERE id = ?').get(c.id), set = typedAnnexDates(cur, ch);
      if (Object.keys(set).length) {
        const old = Object.fromEntries(Object.keys(set).map(k => [k, cur[k] ?? null]));
        updateRow(db, 'contracts', c.id, set);
        const k2 = JSON.parse(db.prepare('SELECT changes FROM amendments WHERE id = ?').get(am.id).changes || '{}');
        db.prepare('UPDATE amendments SET changes = ? WHERE id = ?').run(JSON.stringify({ ...k2, _typed: old, _typed_to: set }), am.id);
        record(db, req.user, { type: 'contract.updated', project_id: pid, entity_type: 'contract', entity_id: c.id, action: 'annex_dates',
          before: old, after: { ...set, annex: am.code }, module: 'contracts' });
      }
    }
    closeAmendment(db, req.user, am, 'approved');
    return { status: 'approved', amendment_id: am.id };
  })));
  // DESIGN §5.5: a person pins a contract date over its formula (contracts write). The pin keeps the formula value of that
  // moment, who, when and why (term_overrides); later dates follow the pinned value; DELETE returns the field to the formula.
  const TERM_PINS = ['advance_due', 'base_date', 'prod_start', 'prod_end', 'interim_due', 'delivery_start', 'delivery_deadline', 'install_start', 'install_end', 'final_due'];
  const PIN_YEARS = 10;
  const pinDate = req => {
    const value = String(req.body?.value ?? '').trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw bad('Въведете дата във вида ГГГГ-ММ-ДД');
    if (!calendarDay(value)) throw bad('Такава дата няма в календара');
    if (!withinYears(value, localToday(), PIN_YEARS)) throw bad(`Ръчният срок трябва да е до ${PIN_YEARS} години преди или след днес`);
    return value;
  };
  const workingOnly = c => { if (c.days_unit !== 'working') throw bad('Ръчни срокове има само при договор, който се брои в работни дни'); };
  // a new pin needs a working-day contract; clearing is always allowed (it never creates a term) so a leftover pin can go
  const pinnedContract = (req, { clearing = false } = {}) => {
    need(req.user, 'contracts', 'write'); needProject(db, req.user, req.params.pid);
    const pid = Number(req.params.pid), c = db.prepare('SELECT * FROM contracts WHERE project_id = ?').get(pid);
    if (!c) throw new HttpError(404, 'Няма договор');
    if (!clearing) workingOnly(c);
    if (!TERM_PINS.includes(req.params.field)) throw bad('Този срок не се задава ръчно');
    return { pid, c, field: req.params.field };
  };
  app.put('/api/projects/:pid/contract/terms/:field', h(req => tx(db, () => {
    const { pid, c, field } = pinnedContract(req), value = pinDate(req), before = contractView(pid);
    setOverride(db, req.user, { project_id: pid, entity_type: 'contract', entity_id: c.id, field, value, formula_value: before.terms[field].formula,
      reason: String(req.body?.reason ?? '').trim() || null });
    return keepsWindow(before, contractView(pid));
  })));
  app.delete('/api/projects/:pid/contract/terms/:field', h(req => tx(db, () => {
    const { pid, c, field } = pinnedContract(req, { clearing: true }), before = contractView(pid);
    clearOverride(db, req.user, { project_id: pid, entity_type: 'contract', entity_id: c.id, field });
    return keepsWindow(before, contractView(pid));
  })));
  // a payment stage's due date (Accounting or Contracts, as for the payment plan); amounts are corrected in the plan itself
  const pinnedStage = (req, { clearing = false } = {}) => {
    const m = db.prepare('SELECT m.*, c.project_id, c.days_unit FROM contract_payments m JOIN contracts c ON c.id = m.contract_id WHERE m.id = ?').get(Number(req.params.id));
    if (!m) throw new HttpError(404, 'Няма такъв етап');
    need(req.user, 'contracts', 'write');   // Q2: dates are corrected by Управител and Договори; Счетоводство corrects amounts
    needProject(db, req.user, m.project_id);
    if (req.params.field !== 'due_on') throw bad('Тук се задава само падежът; сумите се коригират в разплащателния график');
    if (!clearing) workingOnly(m);
    return m;
  };
  const stageKey = m => ({ project_id: m.project_id, entity_type: 'contract_payment', entity_id: m.id, field: 'due_on', type: 'contract_payment.changed' });
  app.put('/api/contract-payments/:id/terms/:field', h(req => tx(db, () => {
    const m = pinnedStage(req), value = pinDate(req);
    setOverride(db, req.user, { ...stageKey(m), value, formula_value: contractView(m.project_id).payments.find(x => x.id === m.id)?.due.formula ?? null,
      reason: String(req.body?.reason ?? '').trim() || null });
    return contractView(m.project_id);
  })));
  app.delete('/api/contract-payments/:id/terms/:field', h(req => tx(db, () => {
    const m = pinnedStage(req, { clearing: true });
    clearOverride(db, req.user, stageKey(m));
    return contractView(m.project_id);
  })));
  /** draft -> review -> approved (immutable version 1) -> signed (event). */
  app.post('/api/projects/:pid/contract/:action', h(req => {
    const pid = Number(req.params.pid), action = req.params.action;
    needProject(db, req.user, pid);
    if (action === 'sign') { need(req.user, 'contracts', 'write'); return { event_id: signContract(db, req.user, pid, req.body || {}) }; }
    return tx(db, () => {
      const c = db.prepare('SELECT * FROM contracts WHERE project_id = ?').get(pid);
      if (!c) throw new HttpError(404, 'Няма договор');
      const special = c.template !== 'standard' || !!c.special_terms;
      if (action === 'submit') {
        need(req.user, 'contracts', 'write');
        if (c.status !== 'draft') throw bad('Договорът не е в статус „проект“');
        if (req.body?.advance_pct !== undefined) { c.advance_pct = advancePct(req.body.advance_pct); c.advance_set = 1; db.prepare('UPDATE contracts SET advance_pct = ?, advance_set = 1 WHERE id = ?').run(c.advance_pct, c.id); }
        if (!c.advance_set) throw bad('Въведете „Аванс %“ в разплащателния график (0 = без аванс), после изпратете договора.');
        // 1.3: one number. Sending freezes the advance clause; its money is worked out from it whenever the plan is read
        db.prepare("UPDATE contracts SET status = 'review', row_version = row_version + 1 WHERE id = ?").run(c.id);
        setStage(db, pid, 'contract_generation', 'done', req.user); setStage(db, pid, 'contract_approval', 'active');
        emit(db, req.user, { type: 'contract.submitted', origin: 'contracts', project_id: pid, entity_type: 'contract', entity_id: c.id, dedupe_key: `contract.submitted:${c.id}:${c.row_version}`,
          // every contract is approved by the Manager (operator decision, т.39 / Тъмния 3 т.1): it lands in the Manager's queue and notices
          prev: { status: 'draft' }, next: { status: 'review', special }, approval_status: 'pending', affected: ['management'] });
      } else if (action === 'approve') {
        if (c.status !== 'review') throw bad('Договорът не е изпратен за одобрение');
        need(req.user, 'approvals', 'approve');
        db.prepare("UPDATE contracts SET status = 'approved', row_version = row_version + 1 WHERE id = ?").run(c.id);
        resolveApproval(db, 'contract', c.id, 'approved');
        newContractVersion(db, pid, 'Първоначален договор (одобрена оферта)', { approved_by: req.user.id });
        setStage(db, pid, 'contract_approval', 'done', req.user);
        db.prepare("UPDATE approvals SET status = 'approved', decided_by = ?, decided_at = datetime('now') WHERE entity_type = 'contract' AND entity_id = ? AND status = 'pending'").run(req.user.id, c.id);
      } else if (action === 'return') {
        need(req.user, 'contracts', 'write');
        if (c.status !== 'review') throw bad('Договорът не е в преглед');
        db.prepare("UPDATE contracts SET status = 'draft', row_version = row_version + 1 WHERE id = ?").run(c.id);
        resolveApproval(db, 'contract', c.id, 'rejected');
        db.prepare("UPDATE approvals SET status = 'rejected', decided_by = ?, decided_at = datetime('now'), decision_note = ? WHERE entity_type = 'contract' AND entity_id = ? AND status = 'pending'").run(req.user.id, req.body?.note || null, c.id);
      } else throw bad('Непозната операция');
      audit(db, req.user, { project_id: pid, entity_type: 'contract', entity_id: c.id, action, before: { status: c.status }, after: { note: req.body?.note || null }, module: 'contracts' });
      return contractView(pid);
    });
  }));

  /** §14.3 payment milestones (аванс/междинно/окончателно): real bank dates arrive after signing,
   *  so they live in their own table — the contract body stays versioned. */
  app.delete('/api/contract-payments/:id', h(req => tx(db, () => {
    const m = db.prepare('SELECT m.*, c.project_id, c.status AS contract_status FROM contract_payments m JOIN contracts c ON c.id = m.contract_id WHERE m.id = ?').get(Number(req.params.id));
    if (!m) throw new HttpError(404, 'Няма такъв етап');
    need(req.user, 'contracts', 'write'); needProject(db, req.user, m.project_id);
    if (m.kind !== 'interim') throw bad('Само междинен етап може да се махне');
    if (m.contract_status === 'signed') throw bad('След подписване етап се маха само с анекс');
    if (db.prepare('SELECT 1 FROM transactions WHERE contract_payment_id = ?').get(m.id)) throw bad('По етапа има плащания');
    const pf = db.prepare("SELECT code FROM proformas WHERE contract_payment_id = ? AND status != 'cancelled'").get(m.id);
    if (pf) throw bad(`За етапа е издадена проформа ${pf.code} — първо я отменете`);
    db.prepare('DELETE FROM contract_payments WHERE id = ?').run(m.id); // a cancelled proforma of the stage loses its link (ON DELETE SET NULL)
    record(db, req.user, { type: 'contract_payment.removed', project_id: m.project_id, entity_type: 'contract', entity_id: m.contract_id, action: 'payment_plan', before: { kind: m.kind, seq: m.seq, amount: m.amount }, after: { removed: true }, module: 'contracts' });
    return { ok: true };
  })));
  /** One stage of the payment plan, written with every rule of the plan (rights per field, the advance clause, the amount
   *  rule). Runs inside the caller's transaction: the stage route writes one stage, the plan route the whole plan. */
  const saveStage = (user, pid, b) => {
    const c = db.prepare('SELECT * FROM contracts WHERE project_id = ?').get(pid);
    if (!c) throw new HttpError(404, 'Няма договор');
    // т.7: a stage is edited by id; without an id, advance/final are the single stage of their kind and an interim is a new stage №n
    let before = b.id != null ? db.prepare('SELECT * FROM contract_payments WHERE id = ? AND contract_id = ?').get(Number(b.id), c.id) : null;
    if (b.id != null && !before) throw bad('Няма такъв етап на плащане');
    const kind = before?.kind ?? b.kind;
    if (!['advance', 'interim', 'final'].includes(kind)) throw bad('Видът плащане е advance, interim или final');
    if (!before && kind !== 'interim') before = db.prepare('SELECT * FROM contract_payments WHERE contract_id = ? AND kind = ? AND seq = 1').get(c.id, kind);
    // after signing an extra stage needs an annex; a kind with no stage at all (a contract signed before schedules existed) is filled in by Accounting, as before
    if (!before && c.status === 'signed' && db.prepare('SELECT 1 FROM contract_payments WHERE contract_id = ? AND kind = ?').get(c.id, kind)) throw bad('След подписване етап на плащане се добавя само с анекс');
    if (b.paid_at != null && b.paid_at !== '') throw bad('Датата идва от самото плащане — използвайте „Запиши плащане“');
    const num = v => v == null || v === '' ? null : Number(v);
    for (const k of ['pct', 'amount']) if (num(b[k]) != null && !(Number.isFinite(num(b[k])) && num(b[k]) >= 0)) throw bad('Невалидна стойност');
    if (num(b.pct) != null && !inHundredths(num(b.pct))) throw bad(PCT_DECIMALS);
    reqDate(b.due_on, 'Падеж', { required: false });
    const keep = (k, v) => b[k] === undefined ? before?.[k] ?? null : v;
    let pct, amount, gross, vat = before?.vat_pct ?? null;
    if (c.status !== 'signed') {
      // before signing a stage keeps one decision and never an amount worked out from another (дизайн „График до подписа“,
      // 10.12.2026): the advance is the contract's advance %, an interim its % or its amount, the final the rest. The
      // amounts are worked out from the plan value whenever the plan is read (payments.js planOf) and written at signing.
      const sent = k => b[k] !== undefined && num(b[k]) != null;
      if (kind === 'final' && (sent('pct') || sent('amount'))) throw bad('Окончателното плащане е остатъкът до договорната стойност — сменя се чрез аванса или междинните плащания.');
      if (kind === 'advance' && sent('amount')) throw bad('Авансът се договаря като процент от стойността — въведете „Аванс %“.');
      if (kind === 'interim' && sent('pct') && sent('amount')) throw bad('Междинното плащане е или процент, или сума — въведете едното.');
      // 1.3: the advance typed in the table is the contract's advance (Ден 0, Приложение 3). Before sending it moves with the
      // table; once sent it is a clause of the sent contract — changed after a return or by an annex, as every other clause
      if (kind === 'advance' && b.pct !== undefined && num(b.pct) !== (c.advance_set ? Number(c.advance_pct) : null)) {
        need(user, 'contracts', 'write');   // a clause of the contract: the same right as PATCH /contract
        if (c.status !== 'draft') throw bad('Авансът е част от изпратения договор. Променя се след връщане за корекция или с анекс.');
        const p = num(b.pct) == null ? null : advancePct(num(b.pct));
        db.prepare('UPDATE contracts SET advance_pct = ?, advance_set = ?, row_version = row_version + 1 WHERE id = ?').run(p ?? 0, p == null ? 0 : 1, c.id);
        record(db, user, { type: 'contract.updated', project_id: pid, entity_type: 'contract', entity_id: c.id, action: 'update', before: { advance_pct: c.advance_set ? c.advance_pct : null },
          after: { advance_pct: p, source: 'разплащателния график' }, module: 'contracts' });
      }
      if (kind !== 'interim') [pct, amount] = [null, null];   // the advance is its clause, the final the rest
      else if (b.pct !== undefined || b.amount !== undefined) [pct, amount] = [sent('pct') ? num(b.pct) : null, sent('amount') ? num(b.amount) : null];   // the one typed; empty clears it
      else [pct, amount] = [before?.pct ?? null, before?.amount ?? null];
      gross = null;
    } else {
      // a kind with no stage at all (a contract signed before plans existed) starts as the screen shows it: the advance is
      // the contract's advance (schedulePlan.ts stageRows); a save of its note alone wrote it empty (review wf_2e7be613, 10.12.2026)
      const planTotal = planValue(db, pid).plan_total;
      const base = before ?? (kind === 'advance' && c.advance_set ? { pct: Number(c.advance_pct), amount: stageNet(planTotal, Number(c.advance_pct)) } : null);
      const was = k => base?.[k] ?? null;
      // after signing the plan is the yardstick for „платено“: Contracts may note, only Accounting may correct the money
      if ((b.pct !== undefined && num(b.pct) !== was('pct')) || (b.amount !== undefined && num(b.amount) !== was('amount'))) need(user, 'finance', 'write');
      // Q2 (operator, 10.12.2026): after signing the dates are corrected by Управител and Договори, the amounts by
      // Счетоводство — the stage pin (pinnedStage) asked this already; the plan was a second door to the same dates
      const text = (k, v) => b[k] !== undefined && (v || null) !== (before?.[k] ?? null);
      if (text('due_on', b.due_on) || text('due_note', b.due_note) || text('label', b.label)) need(user, 'contracts', 'write');
      // 1.4: a percent sent without an amount carries its amount by the one rule; a typed amount stays as typed
      const pctMoved = b.pct !== undefined && b.amount === undefined && num(b.pct) !== was('pct');
      vat = before?.vat_pct ?? Number(setting(db, 'vat_pct', '20'));
      pct = b.pct === undefined ? was('pct') : num(b.pct);
      amount = pctMoved ? (num(b.pct) == null ? null : stageNet(planTotal, num(b.pct))) : b.amount === undefined ? was('amount') : num(b.amount);
      gross = amount == null ? null : amount === before?.amount && before.gross != null ? before.gross : grossOf(amount, vat);
      // C1-72 / decision 24: Accounting corrects the gross by hand too (a cent of rounding on the client's document)
      if (b.gross !== undefined && num(b.gross) != null && num(b.gross) !== gross) {
        need(user, 'finance', 'write');
        if (amount == null || num(b.gross) < amount) throw bad('Сумата с ДДС не може да е по-малка от сумата без ДДС');
        gross = num(b.gross);
      }
    }
    const vals = [pct, amount, vat, gross, keep('note', b.note || null), keep('label', b.label || null), keep('due_on', b.due_on || null), keep('due_note', b.due_note || null)];
    if (before) db.prepare(`UPDATE contract_payments SET pct = ?, amount = ?, vat_pct = ?, gross = ?, note = ?, label = ?, due_on = ?, due_note = ?, updated_at = datetime('now') WHERE id = ?`).run(...vals, before.id);
    else {
      const seq = kind === 'interim' ? (db.prepare("SELECT MAX(seq) s FROM contract_payments WHERE contract_id = ? AND kind = 'interim'").get(c.id).s || 0) + 1 : 1;
      db.prepare('INSERT INTO contract_payments(contract_id, kind, seq, pct, amount, vat_pct, gross, note, label, due_on, due_note) VALUES (?,?,?,?,?,?,?,?,?,?,?)').run(c.id, kind, seq, ...vals);
    }
    // C1-77 / decision 24: a hand-corrected net or gross after signing keeps its trace beside the cell — the formula value,
    // who and when (term_overrides contract_payment amount / gross). The stored stage is the value; the trace says how it came.
    if (c.status === 'signed' && before) {
      const cur = activeOverrides(db, 'contract_payment', before.id);
      const drop = f => { const o = cur.get(f); if (o) db.prepare("UPDATE term_overrides SET superseded_at = datetime('now'), superseded_by = ? WHERE id = ?").run(user?.id ?? null, o.id); };
      const trace = (f, value, formula) => {
        drop(f);
        if (value != null && formula != null && Math.abs(Number(value) - Number(formula)) > 0.004) db.prepare(`INSERT INTO term_overrides (entity_type, entity_id, field, formula_value, value, kind, reason, created_by)
          VALUES ('contract_payment', ?, ?, ?, ?, 'override', ?, ?)`).run(before.id, f, String(formula), String(value), b.reason || null, user?.id ?? null);
      };
      // the formula value is what the stage held before any hand correction: an active trace still standing on the stored
      // value keeps its formula; else the stored value is the formula's own (the signed plan, a value annex's re-split) —
      // never a % worked back onto the plan value, which is not the agreed amount of a stage typed by amount or of the rest
      // (review wf_406a3f68, 11.12.2026)
      const formulaOf = (f, stored) => { const o = cur.get(f); return o && stored != null && Math.abs(Number(o.value) - Number(stored)) <= 0.004 ? Number(o.formula_value) : stored; };
      if (b.amount !== undefined && amount !== before.amount) trace('amount', amount, formulaOf('amount', before.amount));
      else if (b.pct !== undefined && pct !== before.pct) drop('amount');   // a new % gives the amount by the rule again
      // a gross is traced only when it moves: re-sending the same gross never re-attributes Accounting's correction
      if (b.gross !== undefined && num(b.gross) != null && gross !== before.gross) trace('gross', gross, grossOf(amount, vat));
      else if (amount !== before.amount) drop('gross');   // a new net carries its gross by the rule
    }
    const STAGE_FIELDS = ['kind', 'pct', 'amount', 'gross', 'label', 'note', 'due_on', 'due_note'];   // every field a person edits in the plan
    record(db, user, { type: 'contract_payment.changed', project_id: pid, entity_type: 'contract', entity_id: c.id, action: 'payment_plan', before: before ? pick(before, STAGE_FIELDS) : null,
      after: { kind, seq: before?.seq ?? null, pct: vals[0], amount, gross, note: vals[4], label: vals[5], due_on: vals[6], due_note: vals[7] }, module: 'contracts' });
  };
  const planAccess = req => {
    if (!can(req.user, 'finance', 'write')) need(req.user, 'contracts', 'write'); // Accounting corrects the signed plan
    needProject(db, req.user, req.params.pid);
    return Number(req.params.pid);
  };
  app.put('/api/projects/:pid/contract/payments', h(req => tx(db, () => {
    const pid = planAccess(req);
    saveStage(req.user, pid, req.body || {});
    return contractView(pid);
  })));
  // т.5 (Добавка 10.12.2026): „Запиши графика“ is one save — every stage is written, or none is. Row by row, a refused row
  // left the rows before it written and the retry wrote the unwritten interim a second time.
  app.put('/api/projects/:pid/contract/payments/plan', h(req => tx(db, () => {
    const pid = planAccess(req), list = req.body?.stages;
    if (!Array.isArray(list) || !list.length) throw bad('Няма етапи за записване');
    const cid = db.prepare('SELECT id FROM contracts WHERE project_id = ?').get(pid)?.id;
    const seen = new Set();
    for (const b of list) {
      // the same stage twice in one save is a screen error, not two edits: advance/final without an id are their one stage
      const one = b?.id != null ? `id:${Number(b.id)}` : b?.kind !== 'interim'
        ? (db.prepare('SELECT id FROM contract_payments WHERE contract_id = ? AND kind = ? AND seq = 1').get(cid, b?.kind)?.id ?? null) : null;
      const key = typeof one === 'string' ? one : one != null ? `id:${one}` : b?.kind !== 'interim' ? `new:${b?.kind}` : null;
      if (key && seen.has(key)) throw bad('Един етап е изпратен два пъти в един запис');
      if (key) seen.add(key);
    }
    for (const b of list) saveStage(req.user, pid, b || {});
    return contractView(pid);
  })));

  /** §14.6 dashboard buckets: negotiating = no signed contract; upcoming = signed, execution not started
   *  (flagged чака аванс until the advance milestone is paid); executing = execution started. */
  // the project's stage — one rule, read by the dashboard and the projects list
  const STAGE_SQL = `(SELECT status FROM contracts ct WHERE ct.project_id = p.id) AS contract_status,
        (SELECT id FROM contracts ct WHERE ct.project_id = p.id) AS contract_id,
        (SELECT COUNT(*) FROM progress_entries e WHERE e.project_id = p.id AND e.voided = 0) AS entries`;
  const stageOf = p => ['closed', 'completed', 'on_hold'].includes(p.status) || p.archived ? null
    : p.contract_status !== 'signed' ? 'negotiating'
    : (p.actual_start || p.status === 'execution' || p.entries > 0) ? 'executing' : 'upcoming';
  app.get('/api/dashboard', h(req => {
    need(req.user, 'projects');
    const rows = db.prepare(`SELECT p.id, p.code, p.name, p.status, p.archived, p.actual_start, c.name AS customer_name, ${STAGE_SQL}
      FROM projects p JOIN customers c ON c.id = p.customer_id WHERE p.archived = 0`).all()
      .filter(p => visible(req.user, p.id))
      .map(p => ({ ...p, stage: stageOf(p) })).filter(p => p.stage)
      .map(p => ({ ...p, progress_pct: progressSummary(db, p.id).progress_pct }));
    const negotiating = rows.filter(p => p.stage === 'negotiating');
    const upcoming = rows.filter(p => p.stage === 'upcoming')
      .map(p => { const adv = milestones(db, p.contract_id).find(m => m.kind === 'advance'); return { ...p, advance_paid_at: adv?.paid_at ?? null, awaiting_advance: !adv || (adv.gross !== 0 && !adv.paid_at) }; });
    const executing = rows.filter(p => p.stage === 'executing');
    return { negotiating, upcoming, executing };
  }));

  /** §14.7 reopen: completed project re-opens only through a Management decision. */
  app.post('/api/projects/:id/reopen-request', h(req => tx(db, () => {
    need(req.user, 'projects', 'write');
    const id = Number(req.params.id), b = req.body || {};
    const p = db.prepare('SELECT * FROM projects WHERE id = ?').get(id);
    if (!p) throw new HttpError(404, 'Обектът не е намерен');
    needProject(db, req.user, id);
    const stage_code = b.stage_code || 'execution';
    if (!db.prepare('SELECT 1 FROM project_stages WHERE project_id = ? AND code = ?').get(id, stage_code)) throw bad('Няма такъв етап');
    const reason = String(b.reason || '').trim();
    if (!reason) throw bad('Причината за връщане е задължителна');
    const existing = db.prepare("SELECT * FROM approvals WHERE entity_type = 'project' AND entity_id = ? AND kind = 'project_reopen'").get(id);
    if (existing?.status === 'pending') throw bad('Вече има чакаща заявка за връщане на този обект');
    let aid;
    if (existing) {
      db.prepare("UPDATE approvals SET status = 'pending', requested_by = ?, decided_by = NULL, decided_at = NULL, decision_note = NULL, title = ?, created_at = datetime('now') WHERE id = ?")
        .run(req.user.id, `Връщане на обект ${p.code} към етап „${stage_code}“`, existing.id);
      aid = existing.id;
    } else {
      aid = Number(db.prepare(`INSERT INTO approvals(code, project_id, kind, entity_type, entity_id, title, status, requested_by, decision_note)
        VALUES (?,?,?,?,?,?,?,?,?)`).run(nextCode(db, 'APR'), id, 'project_reopen', 'project', id,
          `Връщане на обект ${p.code} към етап „${stage_code}“`, 'pending', req.user.id, reason).lastInsertRowid);
    }
    // the approval row is reused for every cycle (one per project and kind): the key is this request's own audit row
    const step = audit(db, req.user, { project_id: id, entity_type: 'project', entity_id: id, action: 'reopen_request', after: { stage_code, reason }, module: 'projects' });
    const ev = emit(db, req.user, { type: 'project.reopen_requested', origin: 'projects', project_id: id, entity_type: 'project', entity_id: id,
      dedupe_key: `project.reopen_requested:${id}:${step}`, next: { stage_code, reason }, approval_status: 'pending', affected: ['management'] });
    return { ok: true, approval_id: aid, event_id: ev };
  })));
  app.post('/api/projects/:id/reopen-decide', h(req => tx(db, () => {
    need(req.user, 'approvals', 'approve');
    const id = Number(req.params.id), b = req.body || {};
    const p = db.prepare('SELECT * FROM projects WHERE id = ?').get(id);
    if (!p) throw new HttpError(404, 'Обектът не е намерен');
    const a = db.prepare("SELECT * FROM approvals WHERE entity_type = 'project' AND entity_id = ? AND kind = 'project_reopen'").get(id);
    if (!a || a.status !== 'pending') throw bad('Няма чакаща заявка за връщане');
    const action = b.action;
    if (!['approve', 'reject'].includes(action)) throw bad('Непозната операция');
    db.prepare("UPDATE approvals SET status = ?, decided_by = ?, decision_note = ?, decided_at = datetime('now') WHERE id = ?")
      .run(action === 'approve' ? 'approved' : 'rejected', req.user.id, b.note || null, a.id);
    resolveApproval(db, 'project', id, action === 'approve' ? 'approved' : 'rejected'); // the request leaves the manager's queue, as contracts and payment requests do
    const step = audit(db, req.user, { project_id: id, entity_type: 'project', entity_id: id, action: `reopen_${action}`, after: { note: b.note || null }, module: 'projects' });
    if (action === 'reject') {
      emit(db, req.user, { type: 'project.reopen_decided', origin: 'projects', project_id: id, entity_type: 'project', entity_id: id,
        dedupe_key: `project.reopen_decided:${id}:${step}`, next: { status: 'rejected', note: b.note || null }, affected: ['management'] });
      return { ok: true, status: 'rejected' };
    }
    const stage_code = (a.title.match(/„(\w+)“/) || [])[1] || 'execution';
    // Reopening invalidates the downstream too: stages completed after the target belonged
    // to the closed reality and go back to pending (their done audit rows stay in the log).
    const target = db.prepare('SELECT sort FROM project_stages WHERE project_id = ? AND code = ?').get(id, stage_code);
    db.prepare("UPDATE project_stages SET status = 'pending', done_at = NULL, done_by = NULL, reverted = CASE WHEN status IN ('done','skipped') THEN 1 ELSE reverted END WHERE project_id = ? AND sort > ?").run(id, target?.sort ?? 0);
    setStage(db, id, stage_code, 'active', req.user, 'Върнат след решение на Управител');
    db.prepare("UPDATE projects SET archived = 0, row_version = row_version + 1 WHERE id = ?").run(id);
    syncProjectStatus(db, id);
    emit(db, req.user, { type: 'project.reopened', origin: 'projects', project_id: id, entity_type: 'project', entity_id: id,
      dedupe_key: `project.reopened:${id}:${step}`, prev: { status: p.status }, next: { stage_code, decided_by: req.user.id },
      affected: ['technical', 'brigadier', 'accounting', 'logistics', 'warehouse', 'management'] });
    return { ok: true, status: 'reopened', stage_code };
  })));

  // ---- Картон на обекта
  const visible = (u, pid) => canSeeProject(db, u, pid);
  app.get('/api/projects', h(req => {
    need(req.user, 'projects');
    const money = can(req.user, 'finance');
    const archived = req.query.archived === '1' ? 1 : 0;
    return db.prepare(`SELECT p.*, c.name AS customer_name, t.full_name AS technical_name, b.full_name AS brigadier_name, ${STAGE_SQL},
        (SELECT COUNT(*) FROM issues i WHERE i.project_id = p.id AND i.status = 'open' AND i.severity IN ('high', 'critical')) AS critical_issues
      FROM projects p JOIN customers c ON c.id = p.customer_id LEFT JOIN users t ON t.id = p.technical_id LEFT JOIN users b ON b.id = p.brigadier_id
      WHERE p.archived = ? ORDER BY p.id DESC`).all(archived)
      .filter(p => visible(req.user, p.id))
      .map(p => { const s = progressSummary(db, p.id); return { ...p, stage: stageOf(p), progress_pct: s.progress_pct, contract_value: money ? s.contract_value : null, cost_price: money ? s.cost_price : null }; });
  }));
  app.get('/api/projects/:id', h(req => {
    need(req.user, 'projects'); const id = Number(req.params.id); needProject(db, req.user, id);
    const p = db.prepare(`SELECT p.*, t.full_name AS technical_name, b.full_name AS brigadier_name, ac.full_name AS accountant_name FROM projects p
      LEFT JOIN users t ON t.id = p.technical_id LEFT JOIN users b ON b.id = p.brigadier_id LEFT JOIN users ac ON ac.id = p.accountant_id WHERE p.id = ?`).get(id);
    const cv = contractView(id);
    if (!p) throw new HttpError(404, 'Обектът не е намерен');
    const s = progressSummary(db, id), money = can(req.user, 'finance');
    p.site_questionnaire = JSON.parse(p.site_questionnaire || '{}'); p.customer_questionnaire = JSON.parse(p.customer_questionnaire || '{}');
    return { ...p, customer: { ...db.prepare('SELECT * FROM customers WHERE id = ?').get(p.customer_id), contacts: contactsOf(db, p.customer_id) },
      offer: p.offer_id ? db.prepare('SELECT id, code, title, confirmed_version, current_version FROM offers WHERE id = ?').get(p.offer_id) : null,
      // the project card's contract dates: the engine's for a working-day contract (the same reader as everywhere else)
      contract: (c => c ? { ...pick(c, ['id', 'code', 'status', 'active_version', 'signed_on', 'days_unit']),
        ...(x => ({ delivery_deadline: x.delivery_deadline, install_start: x.install_start, install_deadline: x.install_end }))(contractDates(db, c)),
        // C1-23: the card's contract term is card 4 of the contract screen — Ден 0 to the end by kind, moved by the PAUSE
        term: !cv ? null : cv.terms ? { from: cv.terms.card4?.from ?? null, to: cv.terms.card4?.to ?? null, shift_wd: cv.terms.card4?.shift_wd ?? 0 }
          : { from: cv.deadline_start ?? null, to: cv.final_deadline ?? null, shift_wd: 0 } } : null)(db.prepare('SELECT * FROM contracts WHERE project_id = ?').get(id)),
      progress_pct: s.progress_pct, lines: (mats => s.lines.map(l => ({ ...(money ? l : { ...l, unit_price: null, unit_cost: null }), materials: mats.get(l.id) || [] })))(lineMaterials(db, s.lines.map(l => l.id))),
      finance: money ? finance(db, id) : null,
      // т.45: how urgent the project is — calculated with its reasons, or the Manager's level with his reason
      urgency: urgencyOf(db, { ...p, urgency_by_name: p.urgency_by ? db.prepare('SELECT full_name FROM users WHERE id = ?').get(p.urgency_by)?.full_name : null }, cv),
      // the contract value card is for Accounting, Logistics and Management only (others see the contract code)
      contract_value_card: ['accounting', 'logistics', 'management'].includes(req.user.department) ? { value: s.contract_value, cost_price: money ? s.cost_price : null } : null,
      stages: db.prepare('SELECT s.*, u.full_name AS done_by_name FROM project_stages s LEFT JOIN users u ON u.id = s.done_by WHERE s.project_id = ? ORDER BY s.sort').all(id),
      members: db.prepare('SELECT m.user_id, m.role, u.full_name, u.department FROM project_members m JOIN users u ON u.id = m.user_id WHERE m.project_id = ?').all(id),
      reopen_request: db.prepare("SELECT a.*, u.full_name AS requested_by_name FROM approvals a LEFT JOIN users u ON u.id = a.requested_by WHERE a.entity_type = 'project' AND a.entity_id = ? AND a.kind = 'project_reopen' AND a.status = 'pending'").get(id) || null };
  }));
  // one write path (server/editors.js): this route and an approved change request both edit a project through editProject
  const PROJECT_EDIT = ['name', 'site_address', 'technical_id', 'brigadier_id', 'access_notes', 'unloading_notes', 'storage_notes', 'parking_notes', 'courier_office',
    'courier_pallets', 'payment_urgency', 'site_questionnaire', 'customer_questionnaire', 'latitude', 'longitude', 'status', 'execution_notes',
    'alt_address', 'alt_address_kind', 'alt_latitude', 'alt_longitude', 'accountant_id'];
  const editProject = (user, rawId, body) => {
    const id = Number(rawId), before = db.prepare('SELECT * FROM projects WHERE id = ?').get(id);
    if (!before) throw new HttpError(404, 'Обектът не е намерен');
    const b = body || {};
    const f = typed(pick(b, ['name', 'site_address', 'technical_id', 'brigadier_id', 'access_notes', 'unloading_notes', 'storage_notes', 'parking_notes', 'courier_office', 'courier_pallets', 'payment_urgency', 'execution_notes', 'alt_address', 'alt_address_kind', 'accountant_id']),
      [['courier_pallets', 'Офисът приема палети', 'bool?']]);
    // ТЪмния 7 т.3: a second address — site, warehouse or other — with its own coordinates (both or none, in range)
    for (const k of ['alt_address', 'alt_address_kind']) if (f[k] !== undefined) f[k] = String(f[k] ?? '').trim() || null;
    if (f.alt_address_kind && !ALT_KINDS.includes(f.alt_address_kind)) throw bad('Видът на втория адрес е обект, склад или друго');
    if (b.alt_latitude !== undefined || b.alt_longitude !== undefined) {
      const lat = b.alt_latitude === '' || b.alt_latitude == null ? null : Number(b.alt_latitude), lon = b.alt_longitude === '' || b.alt_longitude == null ? null : Number(b.alt_longitude);
      if ((lat == null) !== (lon == null) || (lat != null && !(lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180))) throw bad('Невалидни координати на втория адрес');
      Object.assign(f, { alt_latitude: lat, alt_longitude: lon });
    }
    if (f.payment_urgency !== undefined && !URGENCY.includes(f.payment_urgency)) throw bad('Невалидна стойност за „Спешност на плащане“');
    // typed values, so the change checks below compare a number with a number: "1" against a stored 1 is no change and tells nobody
    // C1-25: card 5 names the site's people — Р-л обект (the technician), the brigadier and the accounting responsible
    for (const [k, label] of [['technical_id', 'Технически ръководител'], ['brigadier_id', 'Бригадир'], ['accountant_id', 'Отговорник от счетоводството']]) if (f[k] !== undefined) f[k] = refId(db, 'users', f[k], label);
    for (const k of ['site_questionnaire', 'customer_questionnaire']) if (b[k]) f[k] = JSON.stringify(b[k]);
    // site location: coordinates typed by hand win; a changed address without coordinates is geocoded again on the next weather refresh
    if (b.latitude !== undefined || b.longitude !== undefined) {
      const lat = b.latitude === '' || b.latitude == null ? null : Number(b.latitude), lon = b.longitude === '' || b.longitude == null ? null : Number(b.longitude);
      if ((lat == null) !== (lon == null) || (lat != null && !(lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180))) throw bad('Невалидни координати');
      Object.assign(f, { latitude: lat, longitude: lon, geo_source: lat == null ? null : 'manual', geo_label: lat == null ? null : 'въведени ръчно' });
    } else if (f.site_address !== undefined && f.site_address !== before.site_address && before.geo_source !== 'manual') Object.assign(f, { latitude: null, longitude: null, geo_source: null, geo_label: null });
    if (f.latitude !== undefined && (f.latitude !== before.latitude || f.longitude !== before.longitude)) db.prepare('DELETE FROM weather_forecasts WHERE project_id = ?').run(id);
    updateRow(db, 'projects', id, f, b.row_version);
    audit(db, user, { project_id: id, entity_type: 'project', entity_id: id, action: 'update', before: pick(before, Object.keys(f)), after: f, module: 'projects' });
    if (f.name || f.site_address) { const a = db.prepare('SELECT p.code, p.name, p.site_address, c.name AS cn FROM projects p JOIN customers c ON c.id = p.customer_id WHERE p.id = ?').get(id); reindex(db, 'project', id, a.code, a.name, `${a.cn} ${a.site_address || ''}`); }
    const SITE_FIELDS = ['site_address', 'access_notes', 'unloading_notes', 'storage_notes', 'parking_notes', 'courier_office', 'courier_pallets', 'site_questionnaire', 'alt_address', 'alt_address_kind', 'alt_latitude', 'alt_longitude'];
    const siteChanged = SITE_FIELDS.filter(k => f[k] !== undefined && f[k] !== before[k]);
    if (siteChanged.length) emit(db, user, { type: 'project.site_changed', origin: 'projects', project_id: id, entity_type: 'project', entity_id: id,
      prev: pick(before, siteChanged.filter(k => k !== 'site_questionnaire')), next: pick(f, siteChanged.filter(k => k !== 'site_questionnaire')) });
    for (const k of ['technical_id', 'brigadier_id', 'accountant_id']) if (f[k] !== undefined && f[k] !== before[k])
      emit(db, user, { type: 'project.assigned', origin: 'projects', project_id: id, entity_type: 'project', entity_id: id, prev: { [k]: before[k] }, next: { [k]: f[k] },
        affected: [{ technical_id: 'technical', brigadier_id: 'brigadier', accountant_id: 'accounting' }[k]] });
    // coarse status is stage-derived; the only manual writes are on_hold (pause) and resume (re-derive)
    if (b.status !== undefined) {
      if (b.status !== 'on_hold' && b.status !== 'resume') throw bad('Статусът следва етапите — възможни са само „on_hold“ (пауза) и „resume“ (възобновяване)');
      let next = before.status;
      if (b.status === 'on_hold' && before.status !== 'closed') next = 'on_hold';
      else if (b.status === 'resume' && before.status === 'on_hold') next = deriveProjectStatus(db, id);
      if (next !== before.status) {
        db.prepare('UPDATE projects SET status = ?, row_version = row_version + 1 WHERE id = ?').run(next, id);
        record(db, user, { type: next === 'on_hold' ? 'project.on_hold' : 'project.resumed', project_id: id, entity_type: 'project', entity_id: id, action: 'status', before: { status: before.status }, after: { status: next }, module: 'projects' });
      }
    }
    return { ok: true };
  };
  registerEditor(db, 'project', PROJECT_EDIT, editProject);
  app.patch('/api/projects/:id', h(req => tx(db, () => {
    need(req.user, 'projects', 'write'); needProject(db, req.user, req.params.id);
    return editProject(req.user, req.params.id, req.body);
  })));
  // ---- weather at the project site (several independent sources, refreshed in the background and on demand)
  app.get('/api/projects/:id/weather', h(req => { need(req.user, 'projects'); needProject(db, req.user, req.params.id);
    return weatherView(db, Number(req.params.id), Number(req.query.days) === 14 ? 14 : 7); }));
  app.post('/api/projects/:id/weather/refresh', (req, res, next) => {
    try { need(req.user, 'projects'); needProject(db, req.user, req.params.id); } catch (e) { return next(e); }
    const id = Number(req.params.id);
    refreshProject(db, id, app.locals.fetch || fetch).then(results => res.json({ results, view: weatherView(db, id, Number(req.query.days) === 14 ? 14 : 7) }))
      .catch(e => next(new HttpError(422, e.message)));
  });

  /** Lifecycle is configurable per project: complete, skip, reopen, or add an extra step. */
  // one write path (server/editors.js): an approved change request edits a lifecycle stage's term and note through editStage
  // (its status moves only through the stage route above); the timeline names it 'stage', as the stage route does
  const STAGE_EDIT = ['note', 'due_date'];
  const editStage = (user, rawId, body) => {
    const st = db.prepare('SELECT * FROM project_stages WHERE id = ?').get(Number(rawId));
    if (!st) throw new HttpError(404, 'Няма такъв етап');
    const f = pick(body || {}, STAGE_EDIT);
    if (f.due_date !== undefined) f.due_date = reqDate(f.due_date, 'Срок', { required: false });
    if (!Object.keys(f).length) return st;
    updateRow(db, 'project_stages', st.id, f);
    record(db, user, { type: 'stage.updated', project_id: st.project_id, entity_type: 'stage', entity_id: st.id, action: 'update', before: pick(st, Object.keys(f)), after: f, module: 'projects' });
    return db.prepare('SELECT * FROM project_stages WHERE id = ?').get(st.id);
  };
  registerEditor(db, 'project_stage', STAGE_EDIT, editStage);
  // one write path: an approved change request edits a КС line through editProjectLine — the offer's line rules, the
  // signed-contract rule (quantities and prices only by annex), then the draft appendix follows (linesChanged, once)
  const LINE_EDIT = ['code', 'description', 'unit', 'qty', 'unit_price', 'unit_cost', 'tech_note'];
  const editProjectLine = (user, rawId, body) => {
    const l = db.prepare('SELECT * FROM project_lines WHERE id = ?').get(Number(rawId));
    if (!l) throw new HttpError(404, 'Няма такъв ред');
    if (l.removed) throw bad('Редът е премахнат от КС');
    const f = typed(pick(body || {}, LINE_EDIT), [['qty', 'Количество', 'num'], ['unit_price', 'Ед. цена', 'num'], ['unit_cost', 'Себестойност', 'num']]);
    if (f.description !== undefined) f.description = reqStr(f.description, 'Описание');
    if (f.unit !== undefined) f.unit = reqStr(f.unit, 'Мярка');
    if ((f.qty !== undefined || f.unit_price !== undefined) && db.prepare("SELECT 1 FROM contracts WHERE project_id = ? AND status = 'signed'").get(l.project_id))
      throw bad('Договорът е подписан — количества и цени се менят само с анекс');
    if (!Object.keys(f).length) return l;
    updateRow(db, 'project_lines', l.id, f);
    record(db, user, { type: 'project_line.updated', project_id: l.project_id, entity_type: 'project_line', entity_id: l.id, action: 'update', before: pick(l, Object.keys(f)), after: f, module: 'projects' });
    linesChanged(db, user, l.project_id);
    return db.prepare('SELECT * FROM project_lines WHERE id = ?').get(l.id);
  };
  registerEditor(db, 'project_line', LINE_EDIT, editProjectLine);
  app.post('/api/projects/:id/stages', h(req => tx(db, () => {
    need(req.user, 'projects', 'write'); needProject(db, req.user, req.params.id);
    const id = Number(req.params.id), b = req.body || {};
    if (b.add) {
      const sort = (db.prepare('SELECT sort FROM project_stages WHERE project_id = ? AND code = ?').get(id, b.after)?.sort ?? 9990) + 1;
      const code = `extra_${Date.now()}`;
      db.prepare('INSERT INTO project_stages(project_id, code, name, department, sort, requires_approval) VALUES (?,?,?,?,?,?)').run(id, code, String(b.add), b.department || null, sort, b.requires_approval ? 1 : 0);
      syncProjectStatus(db, id);
      audit(db, req.user, { project_id: id, entity_type: 'stage', action: 'add', after: b, module: 'projects' });
      return { ok: true, code };
    }
    const s = db.prepare('SELECT * FROM project_stages WHERE project_id = ? AND code = ?').get(id, b.code);
    if (!s) throw new HttpError(404, 'Няма такъв етап');
    if (!['pending', 'active', 'done', 'skipped'].includes(b.status)) throw bad('Невалиден статус');
    // Договорните етапи са огледало на факти (създаден/изпратен/одобрен договор) —
    // отметка по тях би откъснала картона от действителността; променят се само с действията върху договора.
    if (s.status !== b.status && CONTRACT_STAGES.has(b.code)) throw bad('Етапът се управлява автоматично от договора и отразява свършен факт');
    if (s.requires_approval && b.status === 'done') need(req.user, 'approvals', 'approve');
    setStage(db, id, b.code, b.status, req.user, b.note || null);
    audit(db, req.user, { project_id: id, entity_type: 'stage', entity_id: s.id, action: 'status', before: { status: s.status }, after: { status: b.status, note: b.note }, module: 'projects' });
    emit(db, req.user, { type: 'stage.changed', origin: 'projects', project_id: id, entity_type: 'stage', entity_id: s.id, prev: { code: s.code, status: s.status }, next: { code: s.code, name: s.name, status: b.status }, affected: [s.department].filter(Boolean) });
    return { ok: true };
  })));
  /** Archive is the explicit close: archived=1 + status 'closed'; unarchive re-derives from stages. */
  app.post('/api/projects/:id/archive', h(req => tx(db, () => {
    need(req.user, 'projects', 'write');
    const id = Number(req.params.id), want = req.body?.archived;
    if (typeof want !== 'boolean') throw bad('Посочете archived: true или false');
    const p = db.prepare('SELECT * FROM projects WHERE id = ?').get(id);
    if (!p) throw new HttpError(404, 'Обектът не е намерен');
    needProject(db, req.user, id);
    if (!!p.archived === want) return { ok: true, archived: p.archived, status: p.status };
    const next = want ? 'closed' : deriveProjectStatus(db, id);
    db.prepare('UPDATE projects SET archived = ?, status = ?, row_version = row_version + 1 WHERE id = ?').run(want ? 1 : 0, next, id);
    record(db, req.user, { type: want ? 'project.archived' : 'project.unarchived', project_id: id, entity_type: 'project', entity_id: id, action: want ? 'archive' : 'unarchive',
      before: { archived: p.archived, status: p.status }, after: { archived: want ? 1 : 0, status: next }, module: 'projects' });
    return { ok: true, archived: want, status: next };
  })));
  // т.26: annexes for work outside the contract — list and decide (rules in amendments.js)
  app.get('/api/projects/:id/amendments', h(req => { need(req.user, 'projects'); needProject(db, req.user, req.params.id); return amendmentsOf(db, Number(req.params.id)); }));
  app.post('/api/amendments/:id/:action', h(req => tx(db, () => {
    const am = db.prepare('SELECT project_id, kind FROM amendments WHERE id = ?').get(Number(req.params.id));
    if (!am) throw new HttpError(404, 'Няма такъв анекс');
    if (am.kind === 'annex_terms') throw bad('Анексът по срокове и стойност се одобрява на неговия си вход — там се прилагат и промените');
    needProject(db, req.user, am.project_id);
    if (!['approve', 'reject'].includes(req.params.action)) throw bad('Непозната операция');
    return decideExtraWork(db, req.user, Number(req.params.id), req.params.action, req.body?.note);
  })));
  // ТЪмния 7 т.1/6/7: the project's notes with their history, by category; a КС line's notes include those its element
  // carried from earlier projects. Notes are appended, never edited or deleted — the list is the history.
  app.get('/api/projects/:id/notes', h(req => {
    need(req.user, 'projects'); const id = Number(req.params.id); needProject(db, req.user, id);
    const notes = db.prepare(`SELECT n.*, u.full_name AS created_by_name, l.description AS line_description FROM project_notes n
      LEFT JOIN users u ON u.id = n.created_by LEFT JOIN project_lines l ON l.id = n.project_line_id WHERE n.project_id = ? ORDER BY n.id DESC`).all(id).map(r => ({ ...r }));
    const lines = db.prepare('SELECT id, smr_type_id, product_id, code, description FROM project_lines WHERE project_id = ? AND removed = 0').all(id);
    const keys = [...new Set(lines.map(elementKey))];
    const byKey = new Map();
    if (keys.length) for (const n of db.prepare(`SELECT n.id, n.body, n.category, n.created_at, n.element_key, n.project_id, p.code AS project_code, p.name AS project_name, u.full_name AS created_by_name
      FROM project_notes n JOIN projects p ON p.id = n.project_id LEFT JOIN users u ON u.id = n.created_by
      WHERE n.element_key IN (${keys.map(() => '?').join(',')}) ORDER BY n.id DESC`).all(...keys)) {
      if (!byKey.has(n.element_key)) byKey.set(n.element_key, []);
      byKey.get(n.element_key).push({ ...n, here: n.project_id === id });
    }
    return { categories: noteCategories(db), notes, line_notes: Object.fromEntries(lines.map(l => [l.id, byKey.get(elementKey(l)) || []])) };
  }));
  app.post('/api/projects/:id/notes', h(req => tx(db, () => {
    // whoever keeps the project, or the brigade reporting progress, writes notes
    if (!can(req.user, 'projects', 'write') && !can(req.user, 'progress', 'write')) need(req.user, 'projects', 'write');
    const id = Number(req.params.id); needProject(db, req.user, id);
    const body = reqStr(String(req.body?.body ?? ''), 'Текст на бележката');
    const line = req.body?.project_line_id ? db.prepare('SELECT * FROM project_lines WHERE id = ? AND project_id = ?').get(Number(req.body.project_line_id), id) : null;
    if (req.body?.project_line_id && !line) throw bad('Няма такъв ред от КС на този обект');
    const cats = noteCategories(db);
    const category = String(req.body?.category ?? '').trim() || (line ? EXEC_CATEGORY : cats[0]);
    if (!cats.includes(category) && !(line && category === EXEC_CATEGORY)) throw bad(`Категорията е една от: ${cats.join(', ')}`);
    const nid = Number(db.prepare('INSERT INTO project_notes(project_id, category, body, project_line_id, element_key, created_by) VALUES (?,?,?,?,?,?)')
      .run(id, category, body, line?.id ?? null, line ? elementKey(line) : null, req.user.id).lastInsertRowid);
    emit(db, req.user, { type: 'project.note_added', origin: 'projects', project_id: id, entity_type: 'project', entity_id: id, dedupe_key: `project.note_added:${nid}`,
      next: { category, body, ...(line ? { line: line.description } : {}) } });
    return { ...db.prepare('SELECT * FROM project_notes WHERE id = ?').get(nid) };
  })));
  // ТЪмния 7 т.2/4: the stays Accounting keeps, on the site card — hotel, address, location, phone; the price only for finance
  app.get('/api/projects/:id/accommodations', h(req => {
    need(req.user, 'projects'); const id = Number(req.params.id); needProject(db, req.user, id);
    const money = can(req.user, 'finance');
    return db.prepare('SELECT * FROM accommodations WHERE project_id = ? ORDER BY COALESCE(date_from, \'9999\') DESC, id DESC').all(id)
      .map(a => ({ ...a, cost_per_night: money ? a.cost_per_night : null, payment_method: money ? a.payment_method : null }));
  }));
  app.get('/api/projects/:id/timeline', h(req => { need(req.user, 'projects'); needProject(db, req.user, req.params.id);
    const mask = canSeeMoney(req.user) ? r => r : redactMoney;
    return mask(db.prepare(`SELECT e.id, e.type, e.origin_module, e.ts, e.status, e.approval_status, e.affected_modules, e.prev_value, e.new_value, e.last_error, u.full_name AS user_name
      FROM events e LEFT JOIN users u ON u.id = e.user_id WHERE e.project_id = ? ORDER BY e.id DESC LIMIT 300`).all(req.params.id)).map(e => humanEvent(db, e)); }));
  app.get('/api/projects/:id/audit', h(req => { need(req.user, 'projects'); needProject(db, req.user, req.params.id);
    const mask = canSeeMoney(req.user) ? r => r : redactMoney;
    return mask(db.prepare('SELECT a.*, u.full_name AS user_name FROM audit_log a LEFT JOIN users u ON u.id = a.user_id WHERE a.project_id = ? ORDER BY a.id DESC LIMIT 500').all(req.params.id)).map(a => humanAudit(db, a)); }));

  // ---- engine visibility, notifications, search
  app.get('/api/events', h(req => { need(req.user, 'events'); return db.prepare(`SELECT e.*, p.code AS project_code, u.full_name AS user_name,
    (SELECT json_group_array(json_object('handler', handler, 'status', status, 'result', result)) FROM event_effects f WHERE f.event_id = e.id) AS effects
    FROM events e LEFT JOIN projects p ON p.id = e.project_id LEFT JOIN users u ON u.id = e.user_id ORDER BY e.id DESC LIMIT 300`).all(); }));
  app.post('/api/events/:id/retry', h(req => { need(req.user, 'events', 'write');
    const r = db.prepare("UPDATE events SET status = 'pending', attempts = 0, next_attempt_at = NULL WHERE id = ? AND status = 'failed'").run(req.params.id);
    if (!r.changes) throw bad('Само неуспешни събития могат да се повторят');
    audit(db, req.user, { entity_type: 'event', entity_id: Number(req.params.id), action: 'retry', module: 'events' });
    return { ok: true }; }));
  app.get('/api/notifications', h(req => {
    let rows = db.prepare(`SELECT n.*, p.code AS project_code, p.name AS project_name, au.full_name AS author_name,
        (r.user_id IS NOT NULL) AS is_read,
        CASE WHEN n.ref_type = 'task' THEN (SELECT status FROM tasks t WHERE t.id = n.ref_id) END AS ref_status,
        CASE WHEN n.ref_type = 'task' THEN (SELECT title FROM tasks t WHERE t.id = n.ref_id) END AS ref_title
      FROM notifications n LEFT JOIN projects p ON p.id = n.project_id LEFT JOIN users au ON au.id = n.author_id
      LEFT JOIN notification_reads r ON r.notification_id = n.id AND r.user_id = ?
      WHERE n.user_id = ? OR n.department = ? ORDER BY n.id DESC LIMIT 300`)
      .all(req.user.id, req.user.id, req.user.department)
      // Д1: a notice addressed to me personally always reaches me (e.g. a brigadier who was just replaced on the project);
      // a department notice needs the project to be mine, and never tells me about my own action
      .filter(n => n.user_id === req.user.id || ((!n.project_id || visible(req.user, n.project_id)) && n.author_id !== req.user.id));
    rows = rows.map(n => ({ ...n, link: recordLink(n.ref_type, n.ref_id, n.project_id, req.user.department) ?? n.link }));
    if (req.query.unread === '1') rows = rows.filter(n => !n.is_read);
    if (req.query.project_id) rows = rows.filter(n => n.project_id === Number(req.query.project_id));
    return rows;
  }));
  app.post('/api/notifications/read', h(req => { const ins = db.prepare('INSERT INTO notification_reads(notification_id, user_id) VALUES (?,?) ON CONFLICT DO NOTHING');
    for (const id of req.body?.ids || []) ins.run(Number(id), req.user.id); return { ok: true }; }));
  app.get('/api/search', h(req => {
    const q = String(req.query.q || '').replace(/["*():^]/g, ' ').trim().split(/\s+/).filter(Boolean).map(t => `"${t}"*`).join(' ');
    if (!q) return [];
    const allowed = { project: 'projects', customer: 'customers', contract: 'contracts', offer: 'offers', product: 'catalog', smr: 'catalog' };
    return db.prepare('SELECT kind, ref_id, code, title, body FROM search_index WHERE search_index MATCH ? LIMIT 60').all(q)
      .filter(r => can(req.user, allowed[r.kind]) && (r.kind !== 'project' || visible(req.user, r.ref_id)));
  }));
}
// a change of technician or brigadier is told to the person who takes over and to the one replaced
onNotify('project.assigned', 'notify_people', (db, ev) => {
  const [k] = Object.keys(ev.next || {}); if (!k) return { skipped: true };
  const p = db.prepare('SELECT code, name FROM projects WHERE id = ?').get(ev.project_id);
  const nm = id => id ? db.prepare('SELECT full_name FROM users WHERE id = ?').get(id)?.full_name || '—' : '—';
  const role = { technical_id: 'техник', brigadier_id: 'бригадир', accountant_id: 'отговорник от счетоводството' }[k] || 'отговорник';
  const body = `Нов ${role}: ${nm(ev.next[k])} (преди: ${nm(ev.prev?.[k])})`;
  notify(db, ev, { users: [ev.next[k]], title: `Вие сте ${role} на ${p?.code || ''} — ${p?.name || ''}`, body, link: `/projects/${ev.project_id}` });
  return notify(db, ev, { users: [ev.prev?.[k]].filter(x => x && x !== ev.next[k]), title: `Смяна на ${role} на ${p?.code || ''}`, body, link: `/projects/${ev.project_id}` });
});

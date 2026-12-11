// Сроковете на договор в работни дни — едно място, от което ги четат изгледът на договора, подписът и линейният график.
// (Преди изгледът сглобяваше контекста сам, а линейният график ползваше ръчни дати — два източника за една дата.)
import { setting, activeOverrides } from './core.js';
import { milestones, localToday } from './payments.js';
import { contractTerms, workCalendar } from './calc.js';

const confirmedFact = (db, contractId, fact) => db.prepare(`SELECT value FROM document_facts WHERE entity_type = 'contract' AND entity_id = ? AND fact = ? AND status = 'confirmed'
  ORDER BY id DESC LIMIT 1`).get(contractId, fact)?.value ?? null;

/** Engine terms of a contract row, or null for a contract counted in calendar days. `payments` may be passed when the
 *  caller already has milestones(db, c.id) — they are the same rows. */
export function termsFor(db, c, payments = null, today = localToday()) {
  if (!c || c.days_unit !== 'working') return null;
  return contractTerms(c, {
    milestones: payments || milestones(db, c.id),
    proformas: db.prepare('SELECT * FROM proformas WHERE project_id = ?').all(c.project_id),
    facts: { readiness_date: confirmedFact(db, c.id, 'readiness_date'), delivery_ppp: deliveryPppOf(db, c) },
    overrides: activeOverrides(db, 'contract', c.id), today, cal: workCalendar(db), convention: setting(db, 'terms_day0_convention', 'A'),
  });
}
export { confirmedFact };

/** Decision 11 (11.12.2026): the real delivery of the contract's goods — the ППП confirmed in Section А, else the latest ППП
 *  of Logistics once every live order of the КС is on site in full. Null while any of the goods is still on its way. */
export function deliveryPppOf(db, c) {
  const a = db.prepare(`SELECT MAX(value) d FROM document_facts WHERE entity_type = 'contract' AND entity_id = ? AND fact = 'ppp_date' AND status = 'confirmed'`).get(c.id)?.d;
  if (a) return a;
  const items = db.prepare(`SELECT i.id, i.qty, (SELECT COALESCE(SUM(x.qty), 0) FROM delivery_items x JOIN deliveries d ON d.id = x.delivery_id
      WHERE x.supplier_order_item_id = i.id AND d.status = 'delivered') AS delivered
    FROM supplier_order_items i JOIN supplier_orders o ON o.id = i.order_id WHERE o.project_id = ? AND o.status != 'cancelled'`).all(c.project_id);
  if (!items.length || items.some(i => i.delivered < i.qty - 1e-9)) return null;
  return db.prepare(`SELECT MAX(d.delivered_on) d FROM deliveries d JOIN supplier_orders o ON o.id = d.supplier_order_id
    WHERE o.project_id = ? AND d.status = 'delivered'`).get(c.project_id)?.d ?? null;
}

/** §14.3: a calendar-day contract's computed term — it runs from the day the advance is complete in the ledger (a contract
 *  without an advance, from its signing) and ends after the production/delivery and montage days; empty until both are known.
 *  The one rule the contract screen („СРОК НА ДОГОВОРА“) and the contracts list read (second review 10.12.2026, C12: the list
 *  built the whole contract view per row to read it). `payments` are the contract's milestones. */
export function calendarTerm(c, payments, typed = {}) {
  const adv = payments.find(p => p.kind === 'advance');
  const start = adv?.paid_at || (c.status === 'signed' && adv && adv.gross === 0 ? c.signed_on : null);
  const days = (a, n) => new Date(Date.parse(a) + Math.round(Number(n)) * 86400000).toISOString().slice(0, 10);
  // decision 21: the end an approved annex wrote (the montage end; the delivery deadline of a supply-only contract) is the
  // agreed end, over the one worked out from the advance
  const agreed = c.subject_kind === 'supply_only' ? typed.delivery_deadline?.value : typed.install_deadline?.value;
  return { start, end: agreed || (start && c.prod_delivery_days != null && c.install_days != null ? days(days(start, c.prod_delivery_days), c.install_days) : null) };
}
/** How far the montage window is inverted (its end before its start), in ms; 0 when it is not. Every change that moves the
 *  window — a pin, the day terms, Ден 0, the signing date — is refused when it inverts it or makes an inversion worse. */
export function montageInversion(terms) {
  const s = terms?.install_start?.value, e = terms?.install_end?.value;
  return s && e && e < s ? Date.parse(s) - Date.parse(e) : 0;
}
/** Decision 21 (C34-91/95): the typed dates of a calendar-day contract that an approved annex wrote — by column, with the
 *  annex and the date it replaced — while the column still holds what the annex wrote (a later edit is no longer the
 *  annex's). Empty for a working-day contract (its annex dates are pins with their own trace). */
export function annexTypedDates(db, c) {
  if (!c || c.days_unit === 'working') return {};
  const out = {};
  for (const a of db.prepare("SELECT code, changes, decided_at, created_at FROM amendments WHERE project_id = ? AND kind = 'annex_terms' AND status = 'approved' ORDER BY id").all(c.project_id)) {
    const ch = JSON.parse(a.changes || '{}'), date = String(a.decided_at || a.created_at || '').slice(0, 10);
    for (const [col, value] of Object.entries(ch._typed_to || {}))
      out[col] = { value, was: ch._typed?.[col] ?? null, code: a.code, date, text: `Актуализирано по Анекс №${a.code}/${date}` };
  }
  for (const col of Object.keys(out)) if (c[col] !== out[col].value) delete out[col];
  return out;
}
/** The contract's end as the contract screen shows it: the engine's end by kind for working days, the computed term for
 *  calendar days. `payments`/`terms` may be passed when the caller already has them. */
export function contractTermEnd(db, c, payments = milestones(db, c.id), terms = termsFor(db, c, payments)) {
  return terms ? terms.contract_end ?? null : calendarTerm(c, payments, annexTypedDates(db, c)).end;
}
/** The contract dates every reader outside the contract screen shows (tasks, linear schedule, supplier orders, project card):
 *  for a working-day contract the engine's (empty until Ден 0), for a calendar-day one the dates typed on the contract.
 *  One function, so no reader keeps a second copy of the rule. `terms` may be passed when the caller already has them.
 *  install_end is the montage end and nothing else: empty while the montage days are unknown or there is no montage.
 *  contract_end is the end of the contract as the engine decides it by the contract's kind (the delivery for supply only).
 *  Calendar days keep the live rule: both are the typed montage deadline. */
export function contractDates(db, c, terms = undefined) {
  const t = terms === undefined ? termsFor(db, c) : terms;
  if (t) return { engine: true, delivery_deadline: t.delivery_deadline?.value ?? null, install_start: t.install_start?.value ?? null,
    install_end: t.install_end?.value ?? null, contract_end: t.contract_end ?? null };
  return { engine: false, delivery_deadline: c?.delivery_deadline ?? null, install_start: c?.install_start ?? null, install_end: c?.install_deadline ?? null,
    contract_end: c?.install_deadline ?? null };
}
/** The montage window a project plans with: the engine's for a working-day contract, the typed one otherwise. */
export function montageWindow(db, c) {
  const d = contractDates(db, c);
  return { start: d.install_start, end: d.install_end, engine: d.engine };
}
/** What a supplier order's arrival is held against (decision 8, 11.12.2026): the contract's delivery deadline — the goods
 *  must be on site by then — and the contract's end when the contract has no delivery term (service only). Null without a
 *  contract or while unknown (a working-day contract before Ден 0). */
export function orderDeadlineOf(db, projectId) {
  const c = projectId == null ? null : db.prepare('SELECT * FROM contracts WHERE project_id = ?').get(projectId);
  if (!c) return null;
  const d = contractDates(db, c);
  return d.delivery_deadline || d.contract_end || null;
}

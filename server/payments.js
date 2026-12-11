// Едно плащане — един запис: всичко „платено“ се чете от книгата (transactions). Този модул само смята, никога не пише.
// Сумите в книгата са с ДДС; брои се единствено status = 'paid'.
import { roleOf } from './roles.js';
import { planValue } from './plan.js';   // plan.js → calc.js → this file: used only at call time
const r2 = n => Math.round((n + Number.EPSILON) * 100) / 100;
const EPS = 0.005;
const vatSetting = db => Number(db.prepare("SELECT value FROM settings WHERE key = 'vat_pct'").get()?.value ?? 20);

export const grossOf = (net, vatPct) => r2(net * (1 + vatPct / 100));
export const vatInside = (gross, vatPct) => r2(gross * vatPct / (100 + vatPct));
export const netOf = (tx, vatPct = 20) => tx.has_vat ? tx.amount - (tx.vat_amount ?? vatInside(tx.amount, vatPct)) : tx.amount;
/** The rate a row was recorded at, read back from its amounts. */
export const ratePct = t => t.has_vat && t.vat_amount ? Math.round(t.vat_amount / (t.amount - t.vat_amount) * 1000) / 10 : 0;
/** Today's date where the company works; the server clock may be in another zone. */
export const localToday = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Sofia' });

/** A stage's net amount from the contract value and its percent — the one rule every writer and signing use. */
export const stageNet = (total, pct) => r2(total * pct / 100);
/** Advance / 30 % interim / the rest: net and gross parts always add up to the contract. */
export function splitSchedule(net, vatPct, advancePct) {
  const interimPct = Math.min(30, Math.max(0, 100 - advancePct)), finalPct = r2(100 - advancePct - interimPct);
  const total = r2(net), gross = grossOf(total, vatPct);
  const a = stageNet(total, advancePct), i = stageNet(total, interimPct), ga = grossOf(a, vatPct), gi = grossOf(i, vatPct);
  return [{ kind: 'advance', pct: advancePct, net: a, gross: ga }, { kind: 'interim', pct: interimPct, net: i, gross: gi },
    { kind: 'final', pct: finalPct, net: r2(total - a - i), gross: r2(gross - ga - gi) }];
}

const ORDER = { advance: 1, interim: 2, final: 3 };
// the float noise of a sum or a difference goes (100 − 75.55 = 24.450000000000003 → 24.45), a real decimal stays: an
// advance stored before the hundredths rule (70.004 %) keeps its exact default 29.996 (fifth check wf_ff7855bd)
const noFloat = (n) => Math.round(n * 1e9) / 1e9;
/** The percents of the stages their money decides (an interim typed by amount, the final as the rest), worked out so that
 *  with the decided percents they add up to exactly `target`: each rounded down to the hundredth, the hundredths left given
 *  to the largest remainders, none taken below 0 (third check wf_1fdb3f77, 10.12.2026: each rounded on its own, 3 × 26.67
 *  left the final −0.01 %, which an annex turned into a negative amount). With no target, or over the value, each is its
 *  own share, rounded. */
export function sharePcts(list, t, target) {
  const exact = list.map(r => (r.net ?? 0) / t * 100);
  list.forEach((r, i) => { r.pct = r2(exact[i]); });
  // only a plan inside 100 % is apportioned: a decided percent out of range (a negative typed on the screen, past 100)
  // leaves each its own share — the hundredths to hand out are then never more than the 10 000 of 100 % (fourth check
  // wf_f6f757a2: −7e33 typed made the loop below endless and froze the screen)
  if (target == null || !(target >= 0 && target <= 100) || !list.length || !exact.every(e => Number.isFinite(e) && e >= 0)) return;
  const pct = exact.map(e => Math.floor(e * 100 + 1e-7));   // in hundredths
  const rem = exact.map((e, i) => Math.round((e * 100 - pct[i]) * 1e6));
  let left = Math.round(target * 100) - pct.reduce((s, x) => s + x, 0);
  if (Math.abs(left) > 10000) return;
  const desc = list.map((_, i) => i).sort((a, b) => rem[b] - rem[a] || a - b);
  for (let k = 0; left > 0; k++, left--) pct[desc[k % desc.length]]++;
  for (let k = 0, skipped = 0; left < 0 && skipped < desc.length; k++) {
    const i = desc[desc.length - 1 - (k % desc.length)];
    if (pct[i] > 0) { pct[i]--; left++; skipped = 0; } else skipped++;
  }
  list.forEach((r, i) => { r.pct = pct[i] / 100; });
}
/** The payment plan before signing (дизайн „График до подписа и четец на анекси“, 10.12.2026): the plan keeps only what a
 *  person decided and every amount is worked out from the one plan value whenever it is read — signing writes this, once.
 *  - the advance is the contract's advance %, its amount that % of the value (empty while the % is not decided);
 *  - an interim is the % or the amount that was typed, the other worked out from the value; with no interim typed, the
 *    first one is the default interim signing has always made, min(30, 100 − advance)%;
 *  - the final is the rest, and its gross the rest of the gross value, so the gross parts add up as at signing.
 *  `rows` are the written stages (the decisions); a kind not written yet comes back as a virtual stage (no id). Each stage
 *  says what its money stands on (`by`: clause / pct / amount / default / rest). `over`: by how much the advance and the
 *  interims exceed the value — the final would be negative and signing refuses. Pure: the screen runs the same rule
 *  (web/src/pages/contract/schedulePlan.ts planOf, test/plan_rule_mirror.test.mjs). */
export function planOf(rows, { total, advancePct = null, vat = 20 }) {
  const t = total ? r2(total) : 0, adv = advancePct == null ? null : Number(advancePct);
  const list = rows.map(r => ({ ...r }));
  for (const kind of Object.keys(ORDER)) if (!list.some(r => r.kind === kind)) list.push({ id: null, kind, seq: 1, pct: null, amount: null, virtual: true });
  list.sort((a, b) => ORDER[a.kind] - ORDER[b.kind] || (a.seq ?? 1) - (b.seq ?? 1) || (a.id ?? 0) - (b.id ?? 0));
  const set = (r, pct, net, by) => Object.assign(r, { pct, amount: net, net, by, vat_pct: vat });
  for (const r of list.filter(r => r.kind === 'advance')) set(r, adv, adv == null || !t ? null : stageNet(t, adv), 'clause');
  const ints = list.filter(r => r.kind === 'interim'), typed = ints.filter(r => r.amount != null || r.pct != null);
  for (const r of ints) {
    if (r.amount != null) set(r, t ? r2(r.amount / t * 100) : null, r2(r.amount), 'amount');
    else if (r.pct != null) set(r, Number(r.pct), t ? stageNet(t, Number(r.pct)) : null, 'pct');
    else if (!typed.length && r === ints[0]) { const pct = adv == null ? null : Math.min(30, Math.max(0, noFloat(100 - adv))); set(r, pct, pct == null || !t ? null : stageNet(t, pct), 'default'); }
    else set(r, null, null, null);   // an empty interim beside a typed one: nothing decided, nothing counted
  }
  const others = list.filter(r => r.kind !== 'final'), finals = list.filter(r => r.kind === 'final');
  const rest = adv != null && t ? r2(t - others.reduce((s, r) => s + (r.net ?? 0), 0)) : null;
  // the percents a person decided: the advance, an interim by %, the default interim
  const decided = r2(others.filter(r => r.by !== 'amount').reduce((s, r) => s + (r.pct ?? 0), 0));
  finals.forEach((r, i) => set(r, null, i ? null : rest, i ? null : 'rest'));
  if (!t) { if (adv != null && finals[0]) finals[0].pct = r2(100 - decided); }   // a value of 0: there are only percents
  else sharePcts([...ints.filter(r => r.by === 'amount'), ...(rest != null && finals[0] ? [finals[0]] : [])], t, rest == null ? null : r2(100 - decided));
  for (const r of list) r.gross = r.net == null ? null : grossOf(r.net, vat);
  if (finals[0] && rest != null) finals[0].gross = r2(grossOf(t, vat) - others.reduce((s, r) => s + (r.gross ?? 0), 0));
  // with no rest to count (no advance decided, or a value of 0) the stages are over by whatever money they carry: 500
  // typed on a contract worth 0 signed as owed (review wf_2e7be613, 10.12.2026)
  const owed = others.reduce((s, r) => s + (r.net ?? 0), 0);
  const over = rest != null ? (rest < 0 ? r2(-rest) : 0) : Math.max(0, r2(owed - t));
  // percents decided past 100 are over where the money does not show it: on a value of 0 a percent is no money, on a value
  // of 1 the cents round it away (reviews wf_13b28655, wf_1fdb3f77: 80 % + 30 % signed a final of −10 %)
  const overPct = !over && decided > 100 ? r2(decided - 100) : 0;
  return { stages: list, total: t, over, overPct };
}
/** The words of the stages over the value — the signing refusal and the screen's warning say the same (schedulePlan.ts). */
// an empty currency setting reads as EUR, as on the screen (ui.tsx useCurrency; third check wf_1fdb3f77)
export const overText = (over, cur) => `Авансът и междинните плащания надхвърлят договорната стойност с ${new Intl.NumberFormat('bg-BG', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(over)} ${cur || 'EUR'} без ДДС — намалете междинните плащания.`;
export const overPctText = pct => `Авансът и междинните плащания надхвърлят 100 % от договорната стойност с ${new Intl.NumberFormat('bg-BG', { maximumFractionDigits: 2 }).format(pct)} % — намалете междинните плащания.`;
/** The plan of a contract not signed yet, worked out (planOf) — null once it is signed: then the written stages are the plan. */
export function contractPlan(db, contractId) {
  const c = db.prepare('SELECT id, project_id, status, advance_set, advance_pct FROM contracts WHERE id = ?').get(contractId);
  if (!c || c.status === 'signed') return null;
  return planOf(db.prepare('SELECT * FROM contract_payments WHERE contract_id = ?').all(c.id),
    { total: planValue(db, c.project_id).plan_total, advancePct: c.advance_set ? Number(c.advance_pct) : null, vat: vatSetting(db) });
}
/** The written stages of a contract with their money — the one reading every reader of a stage's amount takes (the
 *  schedule, the proforma's stage, the terms): as written once the contract is signed, worked out from the decisions and
 *  the value before that. */
export function stagesOf(db, contractId) {
  const plan = contractPlan(db, contractId);
  return plan ? plan.stages.filter(s => !s.virtual)
    : db.prepare("SELECT * FROM contract_payments WHERE contract_id = ? ORDER BY CASE kind WHEN 'advance' THEN 1 WHEN 'interim' THEN 2 ELSE 3 END, seq").all(contractId);
}

/** When a target is reached by dated rows; null until then. A zero target is never "paid". */
/** With `net`, rows carrying their own VAT may also reach it in net terms (another rate, or cents lost by splitting). */
export function paidState(rows, gross, net = null) {
  let sum = 0, netSum = 0, n = 0, paid_at = null;
  for (const t of [...rows].sort((a, b) => a.tx_date < b.tx_date ? -1 : a.tx_date > b.tx_date ? 1 : a.id - b.id)) {
    sum = r2(sum + t.amount);
    netSum += netOf(t); n++;
    if (!paid_at && gross > 0 && (sum >= gross - EPS || (net > 0 && netSum >= net - 0.01 * n - EPS))) paid_at = t.tx_date;
  }
  return { paid: sum, paid_at, over: gross > 0 ? r2(Math.max(0, sum - gross)) : 0 };
}

// a payment counts for a stage when it names the stage, or pays the proforma that bills the stage (Q4 link); an unlinked proforma
// of the same kind counts only when the contract has a single stage of that kind (several interim stages: an unnamed interim
// proforma would otherwise be counted for each of them)
// `without`: leave out the payments made on that proforma (what the stage received from other money)
/** Decision 25 (C34-16): the invoice booked against a proforma is a document, not money — the money is the payment on the
 *  proforma (or on the invoice). Counted as „Платено“ it doubled „Получена сума“, or marked a stage paid with no money in. */
export const NOT_PF_INVOICE = a => `NOT (${a}.document_id IS NULL AND ${a}.proforma_id IS NOT NULL AND COALESCE(${a}.tx_kind, '') IN ('client', 'proforma'))`;
const milestoneRows = (db, m, projectId, status, without = null) => db.prepare(`SELECT * FROM transactions t WHERE direction = 'in' AND status = ? AND project_id = ? AND ${NOT_PF_INVOICE('t')} AND NOT EXISTS (SELECT 1 FROM transactions k WHERE k.document_id = t.id AND k.status = 'paid') AND
  (contract_payment_id = ? OR (contract_payment_id IS NULL AND proforma_id IN (SELECT id FROM proformas WHERE contract_payment_id = ?))
    OR (contract_payment_id IS NULL AND (SELECT COUNT(*) FROM contract_payments x WHERE x.contract_id = ? AND x.kind = ?) = 1
    AND proforma_id IN (SELECT id FROM proformas WHERE project_id = ? AND kind = ?))) AND (? IS NULL OR proforma_id IS NOT ?)`).all(status, projectId, m.id, m.id, m.contract_id, m.kind, projectId, m.kind, without, without);
const KIND_LABEL = { advance: 'Аванс', interim: 'Междинно плащане', final: 'Окончателно плащане' };
export const stageLabel = (m, count = 1) => m.label || (m.kind === 'interim' && (count > 1 || m.seq > 1) ? `Междинно плащане №${m.seq}` : KIND_LABEL[m.kind] || m.kind);

/** The proforma that bills a stage: linked to the stage, or the only stage of its kind — one rule for the contract terms and the schedule. */
export const stageProforma = (pfs, m, stages) => {
  const live = pfs.filter(p => p.status !== 'cancelled');
  return live.find(p => p.contract_payment_id === m.id)
    || (stages.filter(x => x.kind === m.kind).length === 1 ? live.find(p => p.contract_payment_id == null && p.kind === m.kind) : null) || null;
};
/** QUESTIONS Q4: the stage a proforma bills — one rule for every writer (issue, signing, change request, backfill).
 *  Named: a stage of this project's contract, of the proforma's kind, not billed by another live proforma.
 *  Not named: the first stage of the kind (by seq, with an amount) no live proforma bills yet and the client has not already
 *  paid in full with other money (zone 3's reading of the stage, this proforma's own payments left out). None left, an annex proforma or kind 'other' → null: an
 *  additional proforma. Reads only; returns { id } or { error } for the caller to refuse. */
export function stageForProforma(db, { id = null, project_id, kind, amendment_id = null }, named = null) {
  const c = db.prepare('SELECT id FROM contracts WHERE project_id = ?').get(project_id);
  const billedBy = sid => db.prepare("SELECT code FROM proformas WHERE contract_payment_id = ? AND status != 'cancelled' AND id IS NOT ?").get(sid, id);
  if (named != null && named !== '') {
    const m = c && db.prepare('SELECT * FROM contract_payments WHERE id = ? AND contract_id = ?').get(Number(named), c.id);
    if (!m) return { error: 'Няма такъв етап на плащане в договора на този обект' };
    if (amendment_id != null || m.kind !== kind) return { error: 'Етапът е от друг вид плащане' };
    const other = billedBy(m.id);
    return other ? { error: `Етапът вече е фактуриран с проформа ${other.code}` } : { id: m.id };
  }
  if (!c || amendment_id != null || kind === 'other') return { id: null };
  // paid in full by money other than this proforma's own payments (the stage reading zone 3 uses, without them)
  const vat = vatSetting(db);
  const paidByOthers = m => paidState(milestoneRows(db, m, project_id, 'paid', id), m.gross ?? (m.amount == null ? 0 : grossOf(m.amount, m.vat_pct ?? vat)), m.amount).paid_at;
  // the stage's amount is the plan's — before signing worked out from the value (stagesOf), so a draft stage is billed too
  return { id: stagesOf(db, c.id).filter(m => m.kind === kind && m.amount > 0).find(m => !billedBy(m.id) && !paidByOthers(m))?.id ?? null };
}
/** Payment state of a stage (DESIGN §7.7 zone 3): paid when the ledger reached it, partial while short, otherwise upcoming —
 *  overdue once nothing came in and its due date is past. */
export const stageStatus = (m, due, today) => m.paid_at ? 'paid' : m.paid > 0 ? 'partial' : due && today > due ? 'overdue' : 'upcoming';

/** Stages of a contract with everything zone 3 shows, read from the records: the stage document (an invoice that replaced
 *  the proforma wins), when it went to the client, received, last payment date, state and remainder. */
export function milestones(db, contractId, today = localToday()) {
  const c = db.prepare('SELECT project_id FROM contracts WHERE id = ?').get(contractId);
  if (!c) return [];
  const all = stagesOf(db, contractId);   // before signing the money is worked out from the value (planOf)
  const interims = all.filter(m => m.kind === 'interim').length;
  const pfs = db.prepare('SELECT * FROM proformas WHERE project_id = ?').all(c.project_id);
  const invoiceOf = pf => db.prepare("SELECT * FROM transactions WHERE proforma_id = ? AND direction = 'in' AND document_id IS NULL AND status IN ('committed', 'paid') ORDER BY tx_date DESC, id DESC")
    .all(pf.id).find(t => roleOf(t) === 'income_doc') || null;
  return all.map(m => {
    const vat = m.vat_pct ?? vatSetting(db);
    const gross = m.gross ?? (m.amount == null ? null : grossOf(m.amount, vat));
    const rows = milestoneRows(db, m, c.project_id, 'paid'), st = paidState(rows, gross ?? 0, m.amount);
    const repRows = milestoneRows(db, m, c.project_id, 'reported'), reported = r2(repRows.reduce((s, t) => s + t.amount, 0));
    // notes written with each payment, read from the ledger rows themselves: one note per payment, shown on its milestone
    const payment_notes = [...rows, ...repRows].filter(t => t.note && String(t.note).trim()).sort((x, y) => String(x.tx_date).localeCompare(String(y.tx_date)))
      .map(t => ({ date: t.tx_date, amount: t.amount, note: t.note }));
    const pf = stageProforma(pfs, m, all), inv = pf ? invoiceOf(pf) : null;
    // C34-15: column 5 shows the document's own value with VAT — the invoice as booked, or the proforma's gross
    const document = inv ? { type: 'invoice', code: inv.document_ref || inv.code, date: inv.tx_date, proforma: pf.code, gross: inv.amount }
      : pf ? { type: 'proforma', code: pf.code, date: pf.issued_on, proforma: pf.code, gross: grossOf(pf.amount, pf.vat_pct ?? vat) } : null;
    const last_paid_at = rows.reduce((d, t) => !d || t.tx_date > d ? t.tx_date : d, null);
    return { id: m.id, kind: m.kind, seq: m.seq, label: stageLabel(m, interims), custom_label: m.label, due_on: m.due_on, due_note: m.due_note, pct: m.pct, amount: m.amount, net: m.amount, gross, vat_pct: vat, typed_by: m.by ?? null, note: m.note, payment_notes, paid: st.paid, paid_at: st.paid_at,
      over: gross > 0 ? r2(Math.max(0, st.paid - gross)) : 0, reported, unmatched_date: m.paid_at && !rows.length ? m.paid_at : null,
      last_paid_at, sent_at: pf?.sent_at ?? null, proforma_id: pf?.id ?? null, document, status: stageStatus(st, m.due_on, today),
      remainder: st.paid_at || !(gross > 0) ? 0 : r2(Math.max(0, gross - st.paid)) };
  });
}

export function proformaState(db, pf) {
  const gross = grossOf(pf.amount, pf.vat_pct);
  const st = paidState(db.prepare(`SELECT * FROM transactions t WHERE proforma_id = ? AND direction = 'in' AND status = 'paid' AND ${NOT_PF_INVOICE('t')} AND NOT EXISTS (SELECT 1 FROM transactions k WHERE k.document_id = t.id AND k.status = 'paid')`).all(pf.id), gross);
  return { gross, paid: st.paid, paid_at: st.paid_at, status: pf.status === 'cancelled' ? 'cancelled' : st.paid_at ? 'paid' : 'issued' };
}
/** SQL condition: the proforma (alias) is issued and its payments have not reached its gross amount. */
export const proformaOpenSql = a => `${a}.status != 'cancelled' AND (SELECT COALESCE(SUM(t.amount), 0) FROM transactions t WHERE t.proforma_id = ${a}.id AND ${NOT_PF_INVOICE('t')} AND NOT EXISTS (SELECT 1 FROM transactions k WHERE k.document_id = t.id AND k.status = 'paid') AND t.direction = 'in' AND t.status = 'paid') < ROUND(${a}.amount * (1 + ${a}.vat_pct / 100.0), 2) - ${EPS}`;

/** A document with payments is worth what was paid on it; without payments its own status decides. */
export function documentState(doc, paidChildren) {
  const kids = paidChildren.filter(k => k.status === 'paid');
  if (doc.status === 'voided' || doc.status === 'reported') return { settled: 0, open: 0 };
  const settled = kids.length ? r2(kids.reduce((s, k) => s + k.amount, 0)) : doc.status === 'paid' ? doc.amount : 0;
  return { settled, open: r2(Math.max(0, doc.amount - settled)) };
}

export function projectMoney(db, projectId) {
  const vat = vatSetting(db);
  const docs = db.prepare("SELECT * FROM transactions WHERE project_id = ? AND document_id IS NULL AND status NOT IN ('voided', 'reported')").all(projectId);
  const kids = db.prepare("SELECT * FROM transactions WHERE document_id = ? AND status = 'paid'");
  const m = { received: 0, paid_out: 0, payables: 0, received_net: 0, paid_net: 0, expense_net: 0, planned_out: 0 };
  for (const d of docs) {
    const role = roleOf(d), paid = kids.all(d.id), { settled, open } = documentState(d, paid), share = netOf(d, vat) / d.amount;
    // decision 25: an invoice on a proforma brings money only through the payments made on it
    if (d.direction === 'in') { if (role !== 'return' && !(role === 'income_doc' && d.proforma_id != null && !paid.length)) { m.received += settled; m.received_net += settled * share; } continue; }
    if (role === 'stock') { if (d.status !== 'planned') m.expense_net += d.amount * share; continue; } // cost of the project, never a bill, never money paid
    if (role === 'advance') continue; // money handed to a person: the project spends it through the costs the person pays
    m.paid_out += settled; m.paid_net += settled * share;
    if (role === 'payment') continue; // money moved, not a cost: the cost is the document it pays
    if (d.status === 'planned' && !paid.length) { m.planned_out += d.amount; continue; }
    m.payables += open; m.expense_net += Math.max(d.amount, settled) * share;
  }
  return Object.fromEntries(Object.entries(m).map(([k, v]) => [k, r2(v)]));
}

/** Client documents (with VAT and without) and the proformas no invoice has replaced yet. */
export function clientDocuments(db, projectId) {
  const vat = vatSetting(db);
  const docs = db.prepare("SELECT * FROM transactions WHERE project_id = ? AND direction = 'in' AND document_id IS NULL AND status IN ('committed', 'paid')").all(projectId).filter(t => roleOf(t) === 'income_doc');
  let gross = docs.reduce((s, d) => s + d.amount, 0), net = docs.reduce((s, d) => s + netOf(d, vat), 0);
  for (const f of db.prepare("SELECT * FROM proformas WHERE project_id = ? AND status != 'cancelled'").all(projectId)) {
    const g = grossOf(f.amount, f.vat_pct), invoiced = docs.filter(d => d.proforma_id === f.id).reduce((s, d) => s + d.amount, 0), rest = Math.max(0, g - invoiced);
    gross += rest; net += g ? f.amount * rest / g : 0; // only what the invoices have not yet covered
  }
  return { gross: r2(gross), net: r2(net) };
}

/** The project result block of the company workbook, line by line. */
export function projectResult(db, projectId) {
  const vat = vatSetting(db), rate = Number(db.prepare("SELECT value FROM settings WHERE key = 'indirect_per_manday'").get()?.value ?? 150);
  const rows = db.prepare("SELECT * FROM transactions WHERE project_id = ? AND document_id IS NULL AND status NOT IN ('voided', 'reported', 'planned')").all(projectId);
  let materials = 0, labour = 0, days = 0, unknown = 0;
  for (const t of rows) {
    if (t.direction !== 'out') continue;
    const role = roleOf(t);
    if (role === 'cost' && t.tx_kind === 'labour') { labour += netOf(t, vat); if (t.labour_days > 0) days += t.labour_days; else unknown++; continue; }
    if (role === 'cost' || role === 'stock' || (role === 'legacy' && t.status !== 'planned')) materials += netOf(t, vat);
  }
  const income = clientDocuments(db, projectId).net, total = materials + labour, before = income - total, indirect = days * rate;
  return { income_net: r2(income), materials_net: r2(materials), labour: r2(labour), total_cost: r2(total), result_before: r2(before),
    man_days: r2(days), indirect_rate: rate, indirect: r2(indirect), result_after: r2(before - indirect), unknown_days: unknown };
}

export function orderDates(db, order) {
  const rows = stage => db.prepare("SELECT * FROM transactions WHERE supplier_order_id = ? AND order_stage = ? AND status = 'paid'").all(order.id, stage);
  const rest = r2((order.total_eur || 0) - (order.advance_eur || 0));
  const a = paidState(rows('advance'), order.advance_eur || 0), f = paidState(rows('final'), rest);
  const unlinked = db.prepare("SELECT 1 FROM transactions WHERE supplier_order_id = ? AND status = 'paid' AND document_id IS NULL").get(order.id);
  const last = db.prepare("SELECT * FROM transactions WHERE supplier_order_id = ? AND status IN ('paid', 'reported') ORDER BY id DESC LIMIT 1").get(order.id);
  // L2-03: an advance that is the whole total is the final payment too — the goods are paid when it is booked
  const final_paid_at = f.paid_at ?? (rest <= 0 && (order.total_eur || 0) > 0 && a.paid_at ? a.paid_at : null);
  return { awaiting_invoice: !!unlinked, last_vat_pct: last ? ratePct(last) : null, advance_paid_at: a.paid_at, final_paid_at, advance_paid_amount: a.paid, final_paid_amount: f.paid };
}

/** Payments that could be the same transfer: same project and direction, same amount, within 5 days. An invoice on a
 *  proforma is a document, never money (decision 25): it is no transfer to compare with (review wf_406a3f68, M0). */
export const similarPayments = (db, { id = 0, project_id, direction, amount, tx_date }) => db.prepare(`SELECT t.id, t.code, t.amount, t.tx_date, t.status, t.document_ref, t.tx_kind, t.document_id FROM transactions t
  WHERE t.id != ? AND t.project_id = ? AND t.direction = ? AND t.status IN ('reported', 'paid') AND ABS(t.amount - ?) < ${EPS} AND ABS(julianday(t.tx_date) - julianday(?)) <= 5
    AND ${NOT_PF_INVOICE('t')} ORDER BY t.id`).all(id, project_id, direction, amount, tx_date);

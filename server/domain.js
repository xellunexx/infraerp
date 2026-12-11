// Phase 1 business operations and the event handlers that keep departments in sync.
import { tx, nextCode } from './db.js';
import { on, onNotify, emit, notify, audit, record, reindex, bad, HttpError, setting } from './core.js';
import { progressSummary, round2, consumption, scheduleStatus, workCalendar, workdaysIn, ADVANCE_DUE_WD } from './calc.js';
import { montageWindow, contractDates } from './terms.js';
import { validUntil } from './pricing.js';
import { stageForProforma, planOf, stageLabel, overText, overPctText } from './payments.js';
import { planValue } from './plan.js';
import { parseMaterials } from './materials.js';
import { reqDate } from './app.js'; // cycle app.js → domain.js → app.js is safe: reqDate is only called while a request runs

/** Lines that count towards the offer: no section, a normal section, or (once confirmed) the chosen alternative. */
export const COUNTED_LINES = `FROM offer_lines l LEFT JOIN offer_sections s ON s.id = l.section_id WHERE l.version_id = ? AND (s.id IS NULL OR s.alternative = 0 OR s.selected = 1)`;

export function offerTotals(db, versionId) {
  const v = db.prepare('SELECT discount_pct, offer_date, validity_months FROM offer_versions WHERE id = ?').get(versionId);
  const vat = Number(setting(db, 'vat_pct', '20')), f = 1 - (v?.discount_pct || 0) / 100;
  const wrap = s => { const net = s.gross * f; return { gross: round2(s.gross), net: round2(net), cost: round2(s.cost), margin: round2(net - s.cost), vat_pct: vat, vat: round2(net * vat / 100), total_with_vat: round2(net * (1 + vat / 100)) }; };
  const all = db.prepare(`SELECT COALESCE(SUM(l.qty * l.unit_price), 0) AS gross, COALESCE(SUM(l.qty * l.unit_cost), 0) AS cost ${COUNTED_LINES}`).get(versionId);
  const sections = db.prepare(`SELECT s.id AS section_id, s.alternative, s.selected, COALESCE(SUM(l.qty * l.unit_price), 0) AS gross, COALESCE(SUM(l.qty * l.unit_cost), 0) AS cost
    FROM offer_sections s LEFT JOIN offer_lines l ON l.section_id = s.id WHERE s.version_id = ? GROUP BY s.id ORDER BY s.sort, s.id`).all(versionId)
    .map(s => ({ section_id: s.section_id, alternative: !!s.alternative, selected: !!s.selected, ...wrap(s) }));
  return { ...wrap(all), sections, valid_until: validUntil(v?.offer_date, v?.validity_months ?? 1) };
}

/** Customer confirmed the offer: lock the version and raise the event. Everything else happens in handlers. */
export function confirmOffer(db, user, offerId, chosenSections = []) {
  return tx(db, () => {
    const o = db.prepare('SELECT * FROM offers WHERE id = ?').get(offerId);
    if (!o) throw new HttpError(404, 'Офертата не е намерена');
    if (o.status === 'confirmed') throw bad('Офертата вече е потвърдена');
    const v = db.prepare('SELECT * FROM offer_versions WHERE offer_id = ? AND version = ?').get(offerId, o.current_version);
    // alternatives (e.g. four padel court variants): the customer confirms specific ones, the rest stay in the offer for the record only
    const alts = db.prepare('SELECT id FROM offer_sections WHERE version_id = ? AND alternative = 1').all(v.id).map(s => s.id);
    const chosen = [...new Set((chosenSections || []).map(Number))].filter(id => alts.includes(id));
    if (alts.length && !chosen.length) throw bad('Офертата съдържа варианти. Изберете кой вариант е потвърдил клиентът.');
    db.prepare('UPDATE offer_sections SET selected = 0 WHERE version_id = ?').run(v.id);
    for (const id of chosen) db.prepare('UPDATE offer_sections SET selected = 1 WHERE id = ?').run(id);
    const n = db.prepare(`SELECT COUNT(*) AS n ${COUNTED_LINES}`).get(v.id).n;
    if (!n) throw bad('Офертата няма редове');
    db.prepare("UPDATE offer_versions SET status = 'confirmed', locked = 1 WHERE id = ?").run(v.id);
    db.prepare("UPDATE offers SET status = 'confirmed', confirmed_version = ?, row_version = row_version + 1 WHERE id = ?").run(v.version, offerId);
    audit(db, user, { entity_type: 'offer', entity_id: offerId, action: 'confirm', before: { status: o.status }, after: { status: 'confirmed', version: v.version }, module: 'offers' });
    const eventId = emit(db, user, { type: 'offer.confirmed', origin: 'offers', entity_type: 'offer', entity_id: offerId, dedupe_key: `offer.confirmed:${offerId}`,
      prev: { status: o.status }, next: { status: 'confirmed', version: v.version, totals: offerTotals(db, v.id) }, affected: ['contracts', 'technical', 'management'] });
    return { event_id: eventId, version: v.version };
  });
}

function snapshotContract(db, projectId) {
  // the special terms are an operational note outside the contract text (decision 4): no version holds them
  const c = db.prepare(`SELECT delivery_deadline, install_start, install_deadline, advance_pct, payment_terms_days, template, days_unit, prod_delivery_days,
    internal_prod_days, install_days, final_payment_days, subject_kind FROM contracts WHERE project_id = ?`).get(projectId);
  const lines = db.prepare('SELECT id, sort, code, description, unit, qty, unit_price, unit_cost FROM project_lines WHERE project_id = ? AND removed = 0 ORDER BY sort, id').all(projectId);
  return { terms: c, lines, total: round2(lines.reduce((s, l) => s + l.qty * l.unit_price, 0)) };
}
/** The one writer of a contract version and its value. `agreed_total`: the value agreed by an annex, when it differs from
 *  the КС lines; the record keeps both (snapshot.total = the lines, snapshot.agreed_total = the agreed value). A later version
 *  keeps what an earlier annex agreed above or below the lines (част 3 т.6: extra work after a value annex dropped it). */
export function newContractVersion(db, projectId, reason, { amendment_id = null, approved_by = null, agreed_total = null } = {}) {
  const c = db.prepare('SELECT * FROM contracts WHERE project_id = ?').get(projectId);
  const snap = snapshotContract(db, projectId);
  const prev = c.active_version ? db.prepare('SELECT total_value, snapshot FROM contract_versions WHERE contract_id = ? AND version = ?').get(c.id, c.active_version) : null;
  const carried = prev ? round2(prev.total_value - (JSON.parse(prev.snapshot || '{}').total ?? prev.total_value)) : 0;
  if (agreed_total != null) snap.agreed_total = agreed_total;
  else if (Math.abs(carried) > 0.005) snap.agreed_total = round2(snap.total + carried);
  const version = (db.prepare('SELECT MAX(version) AS v FROM contract_versions WHERE contract_id = ?').get(c.id).v || 0) + 1;
  db.prepare('INSERT INTO contract_versions(contract_id, version, reason, snapshot, total_value, amendment_id, approved_by) VALUES (?,?,?,?,?,?,?)')
    .run(c.id, version, reason, JSON.stringify(snap), snap.agreed_total ?? snap.total, amendment_id, approved_by);
  db.prepare('UPDATE contracts SET active_version = ?, row_version = row_version + 1 WHERE id = ?').run(version, c.id);
  db.prepare('UPDATE projects SET baseline_version = ?, row_version = row_version + 1 WHERE id = ?').run(version, projectId);
  writeAppendices(db, c.id, projectId, version);
  return { version, total: snap.agreed_total ?? snap.total };
}
/** Decision 19 (C1-02): an unsigned contract moved from calendar to working days says so in its text at once — the version
 *  it shows is re-stated (a new version of an approved contract, the draft appendices otherwise), so Приложение №3 never
 *  promises the typed calendar dates a working-day contract no longer counts (review wf_406a3f68, 11.12.2026). */
export function restateWorkingDays(db, user, projectId) {
  const c = db.prepare('SELECT * FROM contracts WHERE project_id = ?').get(projectId);
  if (!c || c.status === 'signed' || c.days_unit !== 'working') return null;
  if (c.active_version) return newContractVersion(db, projectId, 'Сроковете се броят в работни дни (решение 19)', { approved_by: user?.id ?? null }).version;
  writeAppendices(db, c.id, projectId, 0);
  return 0;
}

/** Decision 19 (11.12.2026, C1-02): a contract counts working days; calendar days stay only on the contracts already
 *  concluded that way. Once, at startup: every unsigned calendar-day contract with no typed date (delivery deadline,
 *  montage start or end) and no booked payment counts working days from now on — nothing it says is lost, since it has no
 *  calendar date to lose. Each switch is in the history. An unsigned one with typed dates is switched by a person (the
 *  contract screen offers it in every status before signing); a signed one stays as concluded. Runs from createApp (app.js),
 *  after the schema, so the contract's text is re-stated in the same step (restateWorkingDays). */
export function ensureWorkingDaysUnsigned(db) {
  if (db.prepare("SELECT 1 FROM settings WHERE key = 'contracts_working_days_unsigned'").get()) return null;
  return tx(db, () => {
    const rows = db.prepare(`SELECT c.id, c.project_id, c.code, c.status FROM contracts c WHERE c.days_unit = 'calendar' AND c.status IN ('draft', 'review', 'approved')
      AND c.delivery_deadline IS NULL AND c.install_start IS NULL AND c.install_deadline IS NULL
      AND NOT EXISTS (SELECT 1 FROM transactions t JOIN contract_payments cp ON cp.id = t.contract_payment_id
        WHERE cp.contract_id = c.id AND t.direction = 'in' AND t.status != 'voided')`).all();
    const set = db.prepare("UPDATE contracts SET days_unit = 'working', row_version = row_version + 1 WHERE id = ?");
    const log = db.prepare(`INSERT INTO audit_log(user_id, project_id, entity_type, entity_id, action, before, after, module) VALUES (NULL, ?, 'contract', ?, 'update', ?, ?, 'sync')`);
    for (const c of rows) {
      set.run(c.id);
      log.run(c.project_id, c.id, JSON.stringify({ days_unit: 'calendar' }), JSON.stringify({ days_unit: 'working', reason: 'Решение 19: неподписан договор без въведени дати се брои в работни дни' }));
      restateWorkingDays(db, null, c.project_id);
    }
    db.prepare("INSERT INTO settings(key, value) VALUES ('contracts_working_days_unsigned', ?) ON CONFLICT(key) DO NOTHING").run(`${new Date().toISOString()} switched ${rows.map(r => r.code).join(', ') || 'none'}`);
    return rows.length;
  });
}

/** The contract's lines changed before signing (change request): the draft appendices are rewritten from the lines,
 *  so the contract never shows a second, stale copy; if it was already sent or approved, Contracts and the Manager are told.
 *  The payment plan needs nothing: before signing its amounts are worked out from the value whenever it is read. */
export function linesChanged(db, user, projectId) {
  const c = db.prepare('SELECT * FROM contracts WHERE project_id = ?').get(projectId);
  if (!c || c.status === 'signed') return null;
  writeAppendices(db, c.id, projectId, 0);
  if (c.status !== 'draft') emit(db, user, { type: 'contract.lines_changed', origin: 'contracts', project_id: projectId, entity_type: 'contract', entity_id: c.id,
    dedupe_key: `contract.lines_changed:${c.id}:${Date.now()}`, next: { status: c.status, total: round2(db.prepare('SELECT COALESCE(SUM(qty * unit_price), 0) t FROM project_lines WHERE project_id = ? AND removed = 0').get(projectId).t) },
    affected: ['contracts', 'management'] });
  return c.id;
}
function writeAppendices(db, contractId, projectId, version) {
  const lines = db.prepare('SELECT * FROM project_lines WHERE project_id = ? AND removed = 0 ORDER BY sort, id').all(projectId);
  const c = db.prepare('SELECT * FROM contracts WHERE id = ?').get(contractId);
  const a1 = lines.map((l, i) => `${i + 1}. ${l.code || ''} ${l.description} | ${l.unit} | ${l.qty} | ${l.unit_price.toFixed(2)} | ${(l.qty * l.unit_price).toFixed(2)}`).join('\n');
  const a2 = lines.map((l, i) => `${i + 1}. ${l.description}${l.tech_note ? ' — ' + l.tech_note : ''}`).join('\n');
  // 2.1: a contract counted in working days states its terms as the contract does — working days from Ден 0 — never as empty dates
  const wd = n => n == null ? 'не е уточнен' : `${n} р.д.`, kind = c.subject_kind || 'supply_install';
  const a3 = (c.days_unit === 'working' ? [
    `Сроковете се броят в работни дни от Ден 0 — ${Number(c.advance_pct) > 0 ? 'датата, на която авансът е постъпил' : 'датата на подписване'}.`,
    ...(kind === 'service_only' ? [] : [`Срок за производство и доставка: ${wd(c.prod_delivery_days)}`]),
    ...(kind === 'supply_only' ? [] : [`Срок за монтаж: ${wd(c.install_days)}`]),
    `Окончателно плащане: ${wd(c.final_payment_days)} след ${kind === 'supply_only' ? 'доставката' : 'монтажа'}`,
    `Аванс: ${c.advance_pct}% — платим до ${ADVANCE_DUE_WD} р.д. от подписване и получена проформа`]
    : [`Срок за доставка: ${c.delivery_deadline || 'не е въведен'}`, `Начало на монтажа: ${c.install_start || 'не е въведено'}`, `Краен срок за монтаж: ${c.install_deadline || 'не е въведен'}`,
      `Аванс: ${c.advance_pct}%`, `Срок за плащане: ${c.payment_terms_days} дни`]).join('\n');
  const ins = db.prepare('INSERT INTO contract_appendices(contract_id, number, title, body, contract_version) VALUES (?,?,?,?,?) ON CONFLICT(contract_id, number, contract_version) DO UPDATE SET body = excluded.body');
  ins.run(contractId, 1, 'Приложение №1 — Количествено-стойностна сметка (КС)', a1, version);
  ins.run(contractId, 2, 'Приложение №2 — Техническа спецификация', a2, version);
  ins.run(contractId, 3, 'Приложение №3 — Срокове и условия на плащане', a3, version);
}

/** The advance is an explicit number: 0 is a decision, empty is not. */
export function advancePct(v) {
  const n = v === null || v === undefined || v === '' || typeof v === 'boolean' ? NaN : Number(v);
  if (!Number.isFinite(n) || n < 0 || n > 100) throw bad('Въведете аванс % между 0 и 100 (0 = без аванс)');
  if (!inHundredths(n)) throw bad(PCT_DECIMALS);
  return n;
}
/** A percent of the payment plan is in hundredths, like every amount: a typed 12.345 % signed a plan of 100.005 %, which the
 *  screen then refused on every correction by Accounting (third check wf_1fdb3f77, 10.12.2026). */
export const inHundredths = n => Math.abs(n * 100 - Math.round(n * 100)) < 1e-6;
export const PCT_DECIMALS = 'Процентът се пише с най-много два знака след запетаята.';

export function signContract(db, user, projectId, { signed_on, install_start, install_deadline, advance_pct } = {}) {
  return tx(db, () => {
    const c = db.prepare('SELECT * FROM contracts WHERE project_id = ?').get(projectId);
    if (!c) throw new HttpError(404, 'Няма договор за този обект');
    if (c.status === 'signed') throw bad('Договорът вече е подписан');
    if (c.status !== 'approved') throw bad('Договорът трябва първо да бъде одобрен');
    // Монтажният прозорец се уточнява при подписване — актът го записва атомарно със статуса,
    // защото печатните клаузи са заключени след изпращане и няма друг легален вход за тях.
    // a contract in working days takes its montage window from the engine after Ден 0 — a typed window would be a second
    // source for the same dates, so none is kept; a calendar-day contract still fixes its window at signing
    const working = c.days_unit === 'working';
    const instStart = working ? null : c.install_start || install_start || null;
    const instEnd = working ? null : c.install_deadline || install_deadline || null;
    if (!working && (!instStart || !instEnd)) throw bad('Въведете начало и краен срок за монтаж при подписване');
    // the one date gate, before any comparison: 2026-02-31 would otherwise be signed and spread to the schedule and tasks
    for (const [d, label] of [[signed_on, 'Дата на подписване'], [instStart, 'Начало на монтажа'], [instEnd, 'Краен срок за монтаж']]) reqDate(d, label, { required: false });
    if (instEnd < instStart) throw bad('Крайният срок е преди началото на монтажа');
    // договори, одобрени преди правилото: авансът се посочва при подписа и влиза като нова версия, за да съвпада Приложение 3
    if (!c.advance_set) {
      c.advance_pct = advancePct(advance_pct);
      db.prepare('UPDATE contracts SET advance_pct = ?, advance_set = 1 WHERE id = ?').run(c.advance_pct, c.id);
      c.active_version = newContractVersion(db, projectId, 'Уточнен аванс при подписване', { approved_by: user?.id ?? null }).version;
    }
    const docFacts = db.prepare(`SELECT d.id AS doc, f.fact, f.value FROM documents d JOIN document_facts f ON f.document_id = d.id AND f.version = d.current_version AND f.status = 'confirmed'
      WHERE d.section = 'A' AND d.entity_type = 'contract' AND d.category = 'contract' AND d.entity_id = ? ORDER BY f.id`).all(c.id);   // the contract file only
    // the evidence is one file's: its date (one per file, corrected in place) and its bilateral mark. Taken apart, the date
    // came from the oldest file and the mark from any (second review 10.12.2026, C5); two files with different confirmed dates
    // wait for a person — which of them counts is the operator's decision (Д2), not the row order
    const files = new Map();
    for (const x of docFacts) {
      const e = files.get(x.doc) ?? {};
      if (x.fact === 'signed_date') e.date = x.value;
      if (x.fact === 'bilateral_signed' && x.value === '1') e.both = true;
      files.set(x.doc, e);
    }
    const dated = [...files.values()].filter(e => e.date), dates = [...new Set(dated.map(e => e.date))];
    if (dates.length > 1) throw bad(`Файловете „Договор“ в Секция А имат различни потвърдени дати на сключване (${dates.map(d => d.split('-').reverse().join('.')).join(', ')}). Поправете датата на файла, който греши, после подпишете.`);
    const confirmedSigned = dates[0] || null;
    const bilateral = dated.some(e => e.both);
    if (Number(c.advance_pct) === 0 && (!confirmedSigned || !bilateral)) throw bad('Срокът по този договор тече от датата на подписване: качете двустранно подписания договор в Секция А и потвърдете датата и подписите на двете страни.');
    const signDate = confirmedSigned || signed_on || new Date().toISOString().slice(0, 10);
    db.prepare("UPDATE contracts SET status = 'signed', signed_on = ?, install_start = ?, install_deadline = ?, row_version = row_version + 1 WHERE id = ?").run(signDate, instStart, instEnd, c.id);

    // Разплащателният график се записва при подписа — веднъж и точно такъв, какъвто екранът го показва: решенията на човек
    // (аванс %, всяко междинно като % или сума), сметнати от стойността на плана по едно правило (payments.js planOf).
    // Окончателното е остатъкът; етапи, които надхвърлят стойността, не се подписват.
    const total = planValue(db, projectId).plan_total;   // the value the plan adds up to (one source with the screen)
    const vat = Number(setting(db, 'vat_pct', '20'));
    const plan = planOf(db.prepare('SELECT * FROM contract_payments WHERE contract_id = ?').all(c.id), { total, advancePct: Number(c.advance_pct), vat });
    if (plan.over > 0) throw bad(overText(plan.over, setting(db, 'currency', 'EUR')));   // the screen's words (schedulePlan.ts)
    if (plan.overPct > 0) throw bad(overPctText(plan.overPct));
    const upsert = db.prepare(`INSERT INTO contract_payments(contract_id, kind, seq, pct, amount, vat_pct, gross) VALUES (?,?,?,?,?,?,?)
      ON CONFLICT(contract_id, kind, seq) DO UPDATE SET pct = excluded.pct, amount = excluded.amount, vat_pct = excluded.vat_pct, gross = excluded.gross`);
    // a written interim with no % and no amount beside a typed one decided nothing: signed, it would be a stage with no money
    // that can never be removed and that reads as unpaid for good (review wf_2e7be613, 10.12.2026) — a person removes or fills it
    const ints = plan.stages.filter(s => s.kind === 'interim'), empty = ints.find(s => !s.by && !s.virtual);
    if (empty) throw bad(`„${stageLabel(empty, ints.length)}“ няма нито %, нито сума. Въведете ги или махнете етапа, после подпишете договора.`);
    for (const s of plan.stages) if (s.by) upsert.run(c.id, s.kind, s.seq, s.pct, s.net, vat, s.gross);

    // Авансовата проформа излиза веднага след подписа — счетоводството я маркира платена,
    // което първо отбелязва етапа в графика и стартира договорния календар.
    const advAmount = db.prepare("SELECT amount FROM contract_payments WHERE contract_id = ? AND kind = 'advance'").get(c.id).amount;
    if (advAmount > 0 && !db.prepare("SELECT 1 FROM proformas WHERE project_id = ? AND kind = 'advance' AND status != 'cancelled'").get(projectId)) {
      const pfId = Number(db.prepare(`INSERT INTO proformas(code, project_id, kind, amount, vat_pct, issued_on, due_on, status, note, created_by, contract_payment_id) VALUES (?,?,?,?,?,?,?,?,?,?,?)`)
        .run(nextCode(db, 'PF'), projectId, 'advance', advAmount, Number(setting(db, 'vat_pct', '20')), signDate,
          // 2.3: working days — the engine's advance term counted from today's issue; it moves to the sending day when Accounting records it
          working ? workCalendar(db).addWorkdays(signDate, ADVANCE_DUE_WD)
            : new Date(Date.parse(signDate) + (Number(c.payment_terms_days) || 14) * 86400000).toISOString().slice(0, 10),
          'issued', 'Аванс по подписан договор', user?.id ?? null, stageForProforma(db, { project_id: projectId, kind: 'advance' }).id).lastInsertRowid);
      audit(db, user, { project_id: projectId, entity_type: 'proforma', entity_id: pfId, action: 'issue', after: { amount: advAmount, kind: 'advance' }, module: 'accounting' });
      emit(db, user, { type: 'proforma.issued', origin: 'accounting', project_id: projectId, entity_type: 'proforma', entity_id: pfId,
        dedupe_key: `proforma.issued:${pfId}`, next: { amount: advAmount, kind: 'advance' }, affected: ['accounting', 'management'] });
    }
    audit(db, user, { project_id: projectId, entity_type: 'contract', entity_id: c.id, action: 'sign', before: { status: c.status }, after: { status: 'signed' }, module: 'contracts' });
    return emit(db, user, { type: 'contract.signed', origin: 'contracts', project_id: projectId, entity_type: 'contract', entity_id: c.id, dedupe_key: `contract.signed:${c.id}`,
      prev: { status: c.status }, next: { status: 'signed', install_start: instStart, install_deadline: instEnd, delivery_deadline: c.delivery_deadline },
      affected: ['technical', 'warehouse', 'logistics', 'accounting', 'management'] });
  });
}

const MANUAL_PROJECT_STATUSES = new Set(['closed', 'on_hold']);

/** Coarse projects.status = the leading edge of the stage checklist: the phase of the
 *  furthest-progressed (active/done) stage. Pending earlier stages don't hold the status
 *  back — work in progress is work in progress; 'skipped' counts as finished for the
 *  all-done check but does not advance the frontier. Wrap-up stages (completion onward)
 *  read as 'completed'; 'closed'/'on_hold' are manual states, never auto-derived. */
export function deriveProjectStatus(db, projectId) {
  const contract = db.prepare("SELECT status FROM contracts WHERE project_id = ? ORDER BY id DESC LIMIT 1").get(projectId);
  if (!contract || contract.status !== 'signed') return 'contract_pending';
  const stages = db.prepare('SELECT code, sort, status FROM project_stages WHERE project_id = ? ORDER BY sort, id').all(projectId);
  if (stages.every(s => s.status === 'done' || s.status === 'skipped')) return 'completed';
  const progressed = stages.filter(s => s.status === 'active' || s.status === 'done');
  if (!progressed.length) return 'preparation';
  const frontier = progressed[progressed.length - 1];
  const execSort = stages.find(s => s.code === 'execution')?.sort ?? Infinity;
  const wrapSort = stages.find(s => s.code === 'completion')?.sort ?? Infinity;
  return frontier.sort >= wrapSort ? 'completed' : frontier.sort >= execSort ? 'execution' : 'preparation';
}

export function syncProjectStatus(db, projectId) {
  const p = db.prepare('SELECT status FROM projects WHERE id = ?').get(projectId);
  if (!p || MANUAL_PROJECT_STATUSES.has(p.status)) return p?.status ?? null;
  const next = deriveProjectStatus(db, projectId);
  if (next !== p.status) db.prepare('UPDATE projects SET status = ?, row_version = row_version + 1 WHERE id = ?').run(next, projectId);
  return next;
}

export function setStage(db, projectId, code, status, user = null, note = null) {
  const s = db.prepare('SELECT * FROM project_stages WHERE project_id = ? AND code = ?').get(projectId, code);
  if (!s || s.status === status) return false;
  // Печатът на изпълнение живее само докато етапът е done — връщане го чисти (както reopen-ляната)
  // и маркира „reverted“, за да не изглежда върнатият етап все едно е завършен.
  db.prepare(`UPDATE project_stages SET status = ?,
    done_at = CASE WHEN ? = 'done' THEN datetime('now') ELSE NULL END,
    done_by = CASE WHEN ? = 'done' THEN ? ELSE NULL END,
    reverted = CASE WHEN ? NOT IN ('done','skipped') AND status IN ('done','skipped') THEN 1 WHEN ? IN ('done','skipped') THEN 0 ELSE reverted END,
    note = COALESCE(?, note) WHERE id = ?`).run(status, status, status, user?.id ?? null, status, status, note, s.id);
  syncProjectStatus(db, projectId);
  return true;
}

// ---------------------------------------------------------------- handlers
on('offer.confirmed', 'init_project_card', (db, ev) => {
  const o = db.prepare('SELECT * FROM offers WHERE id = ?').get(ev.entity_id);
  if (o.project_id) return { project_id: o.project_id, reused: true };
  const v = db.prepare('SELECT * FROM offer_versions WHERE offer_id = ? AND version = ?').get(o.id, o.confirmed_version);
  const code = nextCode(db, 'PRJ');
  const pid = Number(db.prepare(`INSERT INTO projects(code, name, customer_id, offer_id, site_address, status, customer_questionnaire) VALUES (?,?,?,?,?, 'contract_pending', ?)`)
    .run(code, o.title, o.customer_id, o.id, o.site_address, o.questionnaire || '{}').lastInsertRowid);
  db.prepare('UPDATE offers SET project_id = ? WHERE id = ?').run(pid, o.id);
  db.prepare('UPDATE events SET project_id = ? WHERE id = ?').run(pid, ev.id);
  const insLine = db.prepare(`INSERT INTO project_lines(project_id, sort, source_offer_line_id, smr_type_id, product_id, code, description, unit, qty, unit_price, unit_cost, tech_note, supplier_id)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  // decision 14 (L1-08): the producer comes from the catalogue product — its registry supplier, or the register row named like it
  const supplierOfProduct = db.prepare(`SELECT COALESCE(p.supplier_id, (SELECT s.id FROM suppliers s WHERE s.name = p.supplier COLLATE NOCASE AND s.active = 1)) id
    FROM products p WHERE p.id = ?`);
  const insRec = db.prepare('INSERT INTO project_line_recipe(project_line_id, product_id, norm_per_unit, waste_pct) VALUES (?,?,?,?)');
  const factor = 1 - (v.discount_pct || 0) / 100;
  let n = 0, cursor = 0;
  const sched = db.prepare('INSERT INTO schedule_items(project_id, project_line_id, name, sort, crew) VALUES (?,?,?,?,?)');
  for (const l of db.prepare(`SELECT l.* ${COUNTED_LINES} ORDER BY l.sort, l.id`).all(v.id)) {
    const lid = Number(insLine.run(pid, l.sort, l.id, l.smr_type_id, l.product_id, l.code, l.description, l.unit, l.qty, round2(l.unit_price * factor), l.unit_cost, l.tech_note,
      l.product_id ? supplierOfProduct.get(l.product_id)?.id ?? null : null).lastInsertRowid);
    if (l.smr_type_id) for (const r of db.prepare('SELECT * FROM recipe_items WHERE smr_type_id = ?').all(l.smr_type_id)) insRec.run(lid, r.product_id, r.norm_per_unit, r.waste_pct);
    else if (l.product_id) insRec.run(lid, l.product_id, 1, 0);
    for (const m of parseMaterials(l.materials)) db.prepare(`INSERT INTO project_line_recipe(project_line_id, product_id, norm_per_unit, waste_pct, adjustment_note) VALUES (?,?,?,?,?)
      ON CONFLICT(project_line_id, product_id) DO UPDATE SET norm_per_unit = excluded.norm_per_unit, waste_pct = excluded.waste_pct, adjustment_note = excluded.adjustment_note`).run(lid, m.product_id, m.norm_per_unit, m.waste_pct || 0, m.note || null);
    // the linear schedule covers every work line: catalogue СМР rows AND free-text work; pure product lines are procurement, not site work
    // Тъмния 3 т.8: with a brigade size on the offer a work line lasts its man-days (qty × надници per unit) ÷ workers, rounded up;
    // a line without man-days keeps its typed planned days. The crew column holds the days until dates exist.
    const manDays = Number(l.qty || 0) * Number(l.labour_days || 0);
    const days = v.crew_size > 0 && manDays > 0 ? Math.max(1, Math.ceil(manDays / v.crew_size - 1e-9)) : (l.planned_days || 1);
    // decision 16 (C34-65): an equipment line with montage labour is site work too — it becomes an activity
    if (!l.product_id || manDays > 0 || Number(l.install_cost) > 0) { sched.run(pid, lid, l.description, l.sort, String(days)); cursor += days; }
    n++;
  }
  const st = db.prepare('INSERT INTO project_stages(project_id, code, name, department, sort, status) VALUES (?,?,?,?,?,?)');
  const doneCodes = new Set(['inquiry', 'customer_info', 'offer_prep', 'offer_negotiation', 'customer_confirmation']);
  for (const t of db.prepare('SELECT * FROM stage_templates WHERE active = 1 ORDER BY sort').all())
    st.run(pid, t.code, t.name, t.department, t.sort, doneCodes.has(t.code) ? 'done' : t.code === 'contract_generation' ? 'active' : 'pending');
  const cust = db.prepare('SELECT name FROM customers WHERE id = ?').get(o.customer_id);
  reindex(db, 'project', pid, code, o.title, `${cust.name} ${o.site_address || ''}`);
  audit(db, null, { project_id: pid, entity_type: 'project', entity_id: pid, action: 'create_from_offer', after: { code, offer: o.code, version: v.version, lines: n }, module: 'sync' });
  return { project_id: pid, code, lines: n, planned_days: cursor };
});

on('offer.confirmed', 'create_contract_draft', (db, ev) => {
  const o = db.prepare('SELECT * FROM offers WHERE id = ?').get(ev.entity_id);
  const exists = db.prepare('SELECT id, code FROM contracts WHERE project_id = ?').get(o.project_id);
  if (exists) return { contract_id: exists.id, reused: true };
  const code = nextCode(db, 'CTR');
  // 2.1: the specification counts contract terms in working days — a new contract starts there; it may be switched until signing
  const cid = Number(db.prepare("INSERT INTO contracts(code, project_id, offer_id, offer_version, days_unit) VALUES (?,?,?,?, 'working')").run(code, o.project_id, o.id, o.confirmed_version).lastInsertRowid);
  writeAppendices(db, cid, o.project_id, 0); // version 0 = draft, becomes v1 when approved
  reindex(db, 'contract', cid, code, o.title, '');
  setStage(db, o.project_id, 'project_card', 'done');
  return { contract_id: cid, code };
});

onNotify('offer.confirmed', 'notify', (db, ev) => {
  const o = db.prepare('SELECT o.*, p.code AS pcode FROM offers o JOIN projects p ON p.id = o.project_id WHERE o.id = ?').get(ev.entity_id);
  ev.project_id = o.project_id;
  return notify(db, ev, { departments: ['contracts', 'technical', 'management'], title: `Потвърдена оферта ${o.code} → обект ${o.pcode}`,
    body: `${o.title}. Създаден е Картон на обекта и проект на договор.`, link: `/projects/${o.project_id}` });
});

on('contract.signed', 'activate_baseline', (db, ev) => {
  const c = db.prepare('SELECT * FROM contracts WHERE id = ?').get(ev.entity_id);
  const w = montageWindow(db, c);   // working days: the engine's window (empty until Ден 0); calendar days: the typed one
  db.prepare("UPDATE projects SET status = 'preparation', planned_start = ?, planned_end = ?, row_version = row_version + 1 WHERE id = ?").run(w.start, w.end, c.project_id);
  for (const code of ['contract_generation', 'contract_approval', 'project_card']) setStage(db, c.project_id, code, 'done');
  setStage(db, c.project_id, 'technical_review', 'active');
  return { baseline_version: c.active_version, planned_start: w.start, planned_end: w.end };
});

/** C1-01 / C34-66: the activities are crew work — laid out in working days (the official holidays and the decree days of
 *  workCalendar), whatever unit the contract counts its terms in. The spec's example: Поз.1 06.01–08.01 (Fri), Поз.2 from
 *  11.01 (Mon). A row's length is its working days; the first day is the window start or the next working day. */
const firstWorkday = (cal, iso) => !iso || cal.isWorkday(iso) ? iso : cal.nextWorkday(iso);
const workdaysBetween = (cal, a, b) => { let n = 0, d = a; if (b > a) while (d < b) { d = cal.addWorkdays(d, 1); n++; } else while (d > b) { d = cal.addWorkdays(d, -1); n--; } return n; };
/** C34-66/97: a plan that runs past the montage end is said to Technical (once per window end and plan end), not squeezed. */
function warnPastWindow(db, projectId, w, last) {
  if (!(last && w.end && last > w.end)) return false;
  emit(db, null, { type: 'schedule.exceeds_window', origin: 'sync', project_id: projectId, entity_type: 'project', entity_id: projectId,
    dedupe_key: `schedule.exceeds_window:${projectId}:${w.end}:${last}`, next: { install_end: w.end, schedule_end: last }, affected: ['technical'] });
  return true;
}
/** Dates the undated activities of the linear schedule one after another from the montage start. Used at signing and, for a
 *  working-day contract, again when the engine first knows the montage window (the advance is booked). Idempotent. */
export function dateSchedule(db, projectId, { deferredOnly = false } = {}) {
  const c = db.prepare('SELECT * FROM contracts WHERE project_id = ?').get(projectId);
  if (!c || c.status !== 'signed') return { skipped: 'not signed' };
  const w = montageWindow(db, c);
  // after signing only a schedule that waited for Ден 0 is dated: a working-day contract none of whose activities has a date yet.
  // Activities the technician added later without dates stay undated on purpose.
  if (deferredOnly && (!w.engine || db.prepare('SELECT 1 FROM schedule_items WHERE project_id = ? AND start_date IS NOT NULL LIMIT 1').get(projectId))) return { skipped: 'schedule already dated' };
  if (!w.start) return { deferred: 'montage start not known yet (Ден 0)' };
  const items = db.prepare('SELECT * FROM schedule_items WHERE project_id = ? AND start_date IS NULL ORDER BY sort, id').all(projectId);
  const cal = workCalendar(db);
  let cur = firstWorkday(cal, w.start);
  const upd = db.prepare('UPDATE schedule_items SET start_date = ?, end_date = ?, baseline_start = ?, baseline_end = ?, crew = ? WHERE id = ?');
  // once dated, every activity shows how many people work on it — the brigade size typed on the confirmed offer (Тъмния 3 т.8)
  const crew = db.prepare("SELECT v.crew_size FROM offers o JOIN offer_versions v ON v.offer_id = o.id AND v.version = o.current_version WHERE o.project_id = ? AND o.status = 'confirmed'").get(projectId)?.crew_size;
  let last = null;
  for (const s of items) {
    const days = Math.max(1, parseInt(s.crew, 10) || 1);
    const end = days > 1 ? cal.addWorkdays(cur, days - 1) : cur;
    upd.run(cur, end, cur, end, crew ? String(crew) : null, s.id);
    last = end;
    cur = cal.addWorkdays(end, 1);
  }
  if (w.engine) db.prepare('UPDATE projects SET planned_start = COALESCE(planned_start, ?), planned_end = COALESCE(planned_end, ?), row_version = row_version + 1 WHERE id = ?').run(w.start, w.end, projectId);
  return { items: items.length, schedule_end: last, exceeds_deadline: warnPastWindow(db, projectId, w, last) };
}
on('contract.signed', 'build_schedule', (db, ev) => dateSchedule(db, db.prepare('SELECT project_id FROM contracts WHERE id = ?').get(ev.entity_id).project_id));
/** C34-66/97: the activities follow the montage window. The window the plan was laid on is its earliest formula date
 *  (baseline_start); when the window's start moves (an annex, a lifted PAUSE, a hand-set Ден 0, a typed start on a
 *  calendar-day contract), every activity's formula dates move by the same number of working days. The ones nobody
 *  moved by hand go with them; the ones a person moved stay where they were put (their formula date still moves, so the
 *  trace „по график“ stays true). An unmoved window changes nothing; a plan now past the montage end is said to Technical. */
export function redateSchedule(db, projectId) {
  const c = db.prepare('SELECT * FROM contracts WHERE project_id = ?').get(projectId);
  if (!c || c.status !== 'signed') return { skipped: 'not signed' };
  const w = montageWindow(db, c);
  if (!w.start) return { skipped: 'no montage window' };
  const items = db.prepare('SELECT * FROM schedule_items WHERE project_id = ? AND start_date IS NOT NULL AND baseline_start IS NOT NULL ORDER BY sort, id').all(projectId);
  if (!items.length) return { skipped: 'nothing dated' };
  const cal = workCalendar(db);
  const lastEnd = () => db.prepare('SELECT MAX(end_date) e FROM schedule_items WHERE project_id = ?').get(projectId).e;
  const from = firstWorkday(cal, items.map(s => s.baseline_start).sort()[0]), to = firstWorkday(cal, w.start);
  // a shorter montage window alone moves nothing — but a plan now past its end is said
  if (from === to) return { skipped: 'window unmoved', exceeds_deadline: warnPastWindow(db, projectId, w, lastEnd()) };
  const delta = workdaysBetween(cal, from, to);
  const move = (s, e) => { const start = cal.addWorkdays(firstWorkday(cal, s), delta), len = workdaysIn(cal, s, e); return [start, len > 1 ? cal.addWorkdays(start, len - 1) : start]; };
  const both = db.prepare('UPDATE schedule_items SET start_date = ?, end_date = ?, baseline_start = ?, baseline_end = ? WHERE id = ?');
  const base = db.prepare('UPDATE schedule_items SET baseline_start = ?, baseline_end = ? WHERE id = ?');
  let moved = 0, kept = 0;
  for (const s of items) {
    const [bs, be] = move(s.baseline_start, s.baseline_end || s.baseline_start);
    if (s.start_date === s.baseline_start && s.end_date === s.baseline_end) { both.run(bs, be, bs, be, s.id); moved++; }
    else { base.run(bs, be, s.id); kept++; }
  }
  const last = lastEnd();
  audit(db, null, { project_id: projectId, entity_type: 'project', entity_id: projectId, action: 'schedule_redated', before: { start: from }, after: { start: to, working_days: delta, items: moved, kept_by_hand: kept }, module: 'sync' });
  return { items: moved, kept, from, to, exceeds_deadline: warnPastWindow(db, projectId, w, last) };
}
onNotify('schedule.exceeds_window', 'notify_technical', (db, ev) => {
  const n = ev.next || {}, bg = iso => iso ? iso.split('-').reverse().join('.') : '—';
  return notify(db, ev, { departments: ['technical'], severity: 'warn',
    title: 'Дейностите излизат след срока за монтаж',
    body: `Линейният график свършва на ${bg(n.schedule_end)}, а срокът за монтаж по договора е ${bg(n.install_end)}. Преподредете дейностите, добавете хора или подгответе анекс.`,
    link: `/technical/${ev.project_id}?tab=schedule` });
});
for (const type of ['contract.updated', 'contract.payment_recorded', 'proforma.paid', 'document.fact_confirmed'])
  on(type, 'redate_schedule', (db, ev) => ev.project_id ? redateSchedule(db, ev.project_id) : { skipped: 'no project' });
// a booked advance is Ден 0 of a working-day contract: the montage window exists from now on, so the schedule gets its dates
for (const type of ['contract.payment_recorded', 'proforma.paid'])
  on(type, 'date_schedule_from_terms', (db, ev) => ev.project_id ? dateSchedule(db, ev.project_id, { deferredOnly: true }) : { skipped: 'no project' });

on('contract.signed', 'open_procurement', (db, ev) => {
  const c = db.prepare('SELECT * FROM contracts WHERE id = ?').get(ev.entity_id);
  const key = `procure:${c.project_id}`;
  const dd = contractDates(db, c), due = dd.delivery_deadline || dd.install_start;   // working days: empty until Ден 0, never a guessed date
  db.prepare(`INSERT INTO tasks(code, project_id, title, description, assignee_dept, due_date, priority, source_event_id, dedupe_key) VALUES (?,?,?,?,?,?,?,?,?) ON CONFLICT(dedupe_key) DO NOTHING`)
    .run(nextCode(db, 'TSK'), c.project_id, 'Заявка за материали по подписан договор', 'Договорът е подписан. Създайте заявка за материали и продукти по КС и рецептите.', 'contracts', due, 'high', ev.id, key);
  db.prepare(`INSERT INTO tasks(code, project_id, title, description, assignee_dept, due_date, priority, source_event_id, dedupe_key) VALUES (?,?,?,?,?,?,?,?,?) ON CONFLICT(dedupe_key) DO NOTHING`)
    .run(nextCode(db, 'TSK'), c.project_id, 'Технически преглед на обекта с Бригадир', 'Прегледайте Картона на обекта, потвърдете логиката на изпълнение и определете Бригадир.', 'technical', dd.install_start, 'high', ev.id, `review:${c.project_id}`);
  return { tasks: 2 };
});

onNotify('contract.signed', 'notify', (db, ev) => {
  const p = db.prepare('SELECT p.code, p.name, c.code AS ccode FROM projects p JOIN contracts c ON c.project_id = p.id WHERE p.id = ?').get(ev.project_id);
  const total = progressSummary(db, ev.project_id).contract_value;
  return notify(db, ev, { departments: ['technical', 'warehouse', 'logistics', 'accounting', 'management'], title: `Подписан договор ${p.ccode} — ${p.code}`,
    body: `${p.name}. Договорна стойност ${total.toFixed(2)}. Сроковете и потребностите от материали са активни.`, link: `/projects/${ev.project_id}` });
});

// ------------------------------------------------ Phase 2: execution watch
// Progress/consumption/schedule figures are computed on read, so the work after a
// progress entry is watch-dogging: every alarm materializes as a tracked issue
// (one open issue per product / КС line per kind), never a bare notification.
onNotify('progress.recorded', 'execution_watch', (db, ev) => {
  const pid = ev.project_id;
  if (!pid) return { skipped: true };
  const opened = [];
  const tol = Number(setting(db, 'overconsumption_tolerance_pct', '5'));
  for (const r of consumption(db, pid, tol)) {
    if (!r.over && !r.unplanned) continue;
    if (db.prepare("SELECT 1 FROM issues WHERE project_id = ? AND product_id = ? AND kind = 'overconsumption' AND status = 'open'").get(pid, r.product_id)) continue;
    const title = r.unplanned ? `Непланиран материал: ${r.name}` : `Наднормен разход: ${r.name}`;
    const body = r.unplanned ? `Изразходени ${r.consumed} ${r.unit} без ред в КС/рецепта.`
      : `Очаквано по рецепта за извършеното: ${r.expected} ${r.unit}; изразходено: ${r.consumed} ${r.unit} (допуск ${tol}%).`;
    opened.push(Number(db.prepare(`INSERT INTO issues(code, project_id, kind, severity, title, description, product_id, project_line_id, status, assigned_dept)
      VALUES (?,?,?,?,?,?,?,?,'open','technical')`).run(nextCode(db, 'ISS'), pid, 'overconsumption', 'high', title, body, r.product_id, ev.entity_id ?? null).lastInsertRowid));
  }
  if (ev.entity_id) for (const s of scheduleStatus(db, pid).filter(x => x.project_line_id === ev.entity_id && (x.late_days > 0 || x.behind))) {
    if (db.prepare("SELECT 1 FROM issues WHERE project_id = ? AND project_line_id = ? AND kind = 'schedule_delay' AND status = 'open'").get(pid, s.project_line_id)) continue;
    const body = s.late_days > 0 ? `Срокът ${s.end_date} е минал с ${s.late_days} дни при ${s.pct}% готовност.`
      : `Планирано изпълнение към днес ${s.planned_pct}%, реално ${s.pct}%.`;
    opened.push(Number(db.prepare(`INSERT INTO issues(code, project_id, kind, severity, title, description, project_line_id, status, assigned_dept)
      VALUES (?,?,?,?,?,?,?,'open','technical')`).run(nextCode(db, 'ISS'), pid, 'schedule_delay', 'medium', `Изоставане по график: ${s.name}`, body, s.project_line_id).lastInsertRowid));
  }
  if (opened.length) {
    const p = db.prepare('SELECT code FROM projects WHERE id = ?').get(pid);
    notify(db, ev, { departments: ['technical', 'management'], title: `Сигнали при изпълнение — ${p?.code || pid}`,
      body: `Открити са ${opened.length} нов(и) проблема при дневен отчет (наднормен разход / изоставане).`, link: `/technical/${pid}`, severity: 'warn' });
  }
  return { issues_opened: opened.length, ids: opened };
});

onNotify('progress.voided', 'notify', (db, ev) => notify(db, ev, { departments: ['accounting'], title: 'Анулиран дневен отчет',
  body: `Запис #${ev.prev?.entry_id} (${ev.prev?.qty} от ${ev.prev?.work_date}) е анулиран. Извършените количества се преизчисляват.`, link: `/technical/${ev.project_id}` }));

onNotify('schedule.changed', 'notify', (db, ev) => {
  const n = ev.next || {};
  const body = n.added ? `Нова дейност „${n.name}“ (${n.start_date || '—'} → ${n.end_date || '—'}).`
    : `„${n.name}“: ${ev.prev?.start_date || '—'} → ${ev.prev?.end_date || '—'} става ${n.start_date || '—'} → ${n.end_date || '—'}.`;
  return notify(db, ev, { departments: ['brigadier', 'logistics'], title: 'Промяна в линейния график', body, link: `/technical/${ev.project_id}` });
});

onNotify('task.assigned', 'notify', (db, ev) => {
  const n = ev.next || {};
  return notify(db, ev, { departments: [n.assignee_dept].filter(Boolean), users: [n.assignee_id].filter(Boolean),
    title: `Нова задача ${n.code || ''}`, body: n.title || '', link: ev.project_id ? `/projects/${ev.project_id}` : '/' });
});

// §14.7 reopen: the request goes to Management; the decision reaches every linked role.
onNotify('project.reopen_requested', 'notify', (db, ev) => {
  const p = db.prepare('SELECT code, name FROM projects WHERE id = ?').get(ev.project_id);
  return notify(db, ev, { departments: ['management'], severity: 'warn', title: `Заявка за връщане на ${p?.code || 'обект'} към „${ev.next?.stage_code || ''}“`,
    body: ev.next?.reason || '', link: ev.project_id ? `/projects/${ev.project_id}` : '/' });
});
onNotify('project.reopened', 'notify', (db, ev) => {
  const p = db.prepare('SELECT code FROM projects WHERE id = ?').get(ev.project_id);
  return notify(db, ev, { departments: ['technical', 'brigadier', 'accounting', 'logistics', 'warehouse', 'management'], severity: 'warn',
    title: `Обект ${p?.code || ''} е върнат в изпълнение (етап „${ev.next?.stage_code || ''}“)`, body: `Предишен статус: ${ev.prev?.status || '—'}`,
    link: ev.project_id ? `/projects/${ev.project_id}` : '/' });
});
onNotify('project.reopen_decided', 'notify', (db, ev) => {
  const p = db.prepare('SELECT code FROM projects WHERE id = ?').get(ev.project_id);
  const a = db.prepare("SELECT requested_by FROM approvals WHERE entity_type = 'project' AND entity_id = ? AND kind = 'project_reopen' ORDER BY id DESC").get(ev.project_id);
  return notify(db, ev, { departments: ['management'], users: [a?.requested_by], title: `Заявката за връщане на ${p?.code || 'обект'} е отхвърлена`,
    body: ev.next?.note || '', link: ev.project_id ? `/projects/${ev.project_id}` : '/' });
});

// ---- Склад: заявките и преносите достигат до хората, които ги чакат (§4 sync chain)
onNotify('material_request.submitted', 'notify', (db, ev) => {
  const p = db.prepare('SELECT code FROM projects WHERE id = ?').get(ev.project_id);
  return notify(db, ev, { departments: ['warehouse'], title: `Нова заявка ${ev.next?.code || ''}${p ? ' — ' + p.code : ''}`,
    body: `Позиции: ${ev.next?.items ?? '—'}; от: ${ev.next?.origin || 'manual'}`, link: '/warehouse' });
});
const requesterOf = (db, id) => db.prepare('SELECT code, requested_by FROM material_requests WHERE id = ?').get(id) || {};
onNotify('material_request.approved', 'notify', (db, ev) => {
  const m = requesterOf(db, ev.entity_id);
  return notify(db, ev, { users: [m.requested_by], title: `Заявка ${m.code || ''} е одобрена — материалите са резервирани`, link: '/warehouse' });
});
onNotify('material_request.fulfilled', 'notify', (db, ev) => {
  const m = requesterOf(db, ev.entity_id);
  return notify(db, ev, { users: [m.requested_by], title: `Заявка ${m.code || ''} е изпълнена — изписано от склада`, link: '/warehouse' });
});
onNotify('material_request.cancelled', 'notify', (db, ev) => {
  const m = requesterOf(db, ev.entity_id);
  return notify(db, ev, { users: [m.requested_by], severity: 'warn', title: `Заявка ${m.code || ''} е отменена`, link: '/warehouse' });
});
onNotify('warehouse.transfer', 'notify', (db, ev) => {
  const p = db.prepare('SELECT code FROM projects WHERE id = ?').get(ev.project_id);
  const n = ev.next || {};
  return notify(db, ev, { departments: ['logistics', 'warehouse'], title: `Пренос на ${n.product || 'материал'}: ${p?.code || ''} → ${n.to_project_code || ''}`,
    body: `Количество: ${n.qty ?? '—'}.`, link: '/warehouse' });
});

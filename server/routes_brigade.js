// Бригадир: работно място на обекта — присъствие, дневен прогрес (в routes_technical), проблеми, съобщения, снимки/документи.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import multer from 'multer';
import { readDocumentText } from './docread.js';
import { tx, nextCode, FILES_DIR } from './db.js';
import { HttpError, bad, need, canSeeProject, audit, record, updateRow, emit, notify, onNotify } from './core.js';
import { progressSummary } from './calc.js';
import { h, pick, num, reqStr, reqDate, refId } from './app.js';
import { registerEditor } from './editors.js';
import { confirmedFact } from './terms.js';

const today = () => new Date().toISOString().slice(0, 10);
const ISSUE_KINDS = ['problem', 'delay', 'material_shortage', 'damage', 'additional_work', 'other'];
const SEVERITIES = ['low', 'medium', 'high', 'critical'];
const ISSUE_STATUSES = ['open', 'in_progress', 'resolved', 'cancelled'];
const ISSUE_FLOW = { open: ['in_progress', 'cancelled'], in_progress: ['resolved', 'cancelled', 'open'], resolved: ['open'], cancelled: ['open'] };
// the kinds of documents; their Bulgarian names live in one place, web/src/docKinds.ts. „document“ is the generic kind,
// a readiness letter is a kind of its own (it was „document“, so every working file read as a readiness letter)
export const DOC_CATEGORIES = ['photo', 'document', 'act', 'contract', 'appendix', 'annex', 'readiness_letter', 'other'];
const DOC_ENTITIES = { contract: 'contracts', appendix: 'contract_appendices', amendment: 'amendments', project_line: 'project_lines', offer_line: 'offer_lines', issue: 'issues', smr: 'smr_types', material_request: 'material_requests', supplier_order: 'supplier_orders', delivery: 'deliveries' };
const OK_MIME = /^(image\/(jpeg|png|gif|webp|heic|heif|vnd\.dwg)|application\/(pdf|json|msword|vnd\.openxmlformats-officedocument\.[\w.]+|vnd\.ms-excel|vnd\.ms-powerpoint|vnd\.oasis\.opendocument\.[\w.]+|acad|dxf)|text\/(plain|csv))/i;
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 25 * 1024 * 1024 }, defParamCharset: 'utf8' });
const ha = fn => async (req, res, next) => { try { const r = await fn(req, res); if (r !== undefined && !res.headersSent) res.json(r); } catch (e) { next(e); } };
const shouldRead = (section, entityType, entityId) => section === 'A' && entityType === 'contract' && entityId != null;

// DESIGN §8 / T18: a file never writes a business field by itself. A .docx uploaded in Section А (the signed files)
// is read: the date it carries becomes a document_facts row with status 'proposed' plus the text snippet it came from;
// a person confirms (optionally corrects) and only then the engine uses it. Section Б working files are never read.
// .doc/.pdf/scans fall back to manual entry — the upload answer carries reading: 'manual'.
// The parsers live in server/docread.js; this file keeps the business rules and provenance rows.
const BG_DATE = /(\d{1,2})\.(\d{1,2})\.(\d{4})\s*(?:г\.?)?/;
function firstDate(text) {
  const m = text.match(BG_DATE);
  if (!m) return null;
  const [dd, mm, yyyy] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (mm < 1 || mm > 12 || dd < 1 || dd > 31) return null;
  return { iso: `${yyyy}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`,
    snippet: text.slice(Math.max(0, m.index - 80), m.index + m[0].length + 80).replace(/\s+/g, ' ').trim() };
}
// which business date the document carries, by its own words (§8.2 R1 heuristics): an act mentions the
// приемо-предавателен протокол, a readiness letter opens with писмо … готовност, a contract opens with договор
function factKindOf(text) {
  const low = text.toLowerCase(), head = low.slice(0, 600);
  if (low.includes('приемо-предавателен протокол')) return 'ppp_date';
  if (head.includes('писмо') && head.includes('готовност')) return 'readiness_date';
  if (low.slice(0, 300).includes('договор')) return 'signed_date';
  if (low.includes('готовност')) return 'readiness_date';
  return null;
}
// §8.3: an annex carries terms, not one date — every „N работни дни" (also „25 (двадесет и пет) работни дни“ and „двадесет и
// пет (25) работни дни“) takes the term its own clause names: монтаж → install_days, производство (и доставка) →
// prod_delivery_days, доставка → internal_delivery_days; and every amount in евро near „стойност" → total_net. Bulgarian
// numbers (27 910,02) parse with the space thousands and comma decimals. A reading only proposes: a person confirms it.
const bgNum = s => { const n = Number(String(s).replace(/[ \s]/g, '').replace(',', '.')); return Number.isFinite(n) ? Math.round(n * 100) / 100 : null; };
// A sentence ends at „;“ „!“ „?“ or „. “ — not after a clause reference or a name that follows its abbreviation („т. 4“,
// „чл. 3, ал. 1“, „гр. София“); „г.“ after a year ends one only when a new sentence starts („2027 г. Страните“, not „2026 г.
// за доставка“). A line break ends one when the next line starts a sentence (a capital letter) and the line before does not
// stop on a word that needs its continuation („по\nДоговора“): headings and paragraphs end, wrapped table and scan lines do not.
// Dates like 01.12.2026 have no space after their dots, so they never end one.
const REF_ABBR = new Set(['т', 'чл', 'ал', 'гр', 'бр', 'ул', 'вкл', 'напр', 'пр', 'др', 'стр', 'т.е', 'т.н', 'р', 'изр']);
const CONTINUES = /(?:^|\s)(?:по|за|на|и|от|в|във|с|със|към|до|при|след|че|а|или|като|който|която|което|които)$/;
function sentenceEnds(text, low) {
  const ends = [];
  for (const b of text.matchAll(/[.;!?](?=\s)|\n/g)) {
    const capital = /^\s*[А-ЯЁA-Z]/.test(text.slice(b.index + 1));
    if (b[0] === '\n') { if (capital && !CONTINUES.test(low.slice(Math.max(0, b.index - 20), b.index).trimEnd())) ends.push(b.index); continue; }
    if (b[0] === '.') {
      const word = low.slice(Math.max(0, b.index - 12), b.index).match(/[^\s(„"“]*$/)[0];
      if (word === 'г' ? !capital : REF_ABBR.has(word)) continue;
    }
    ends.push(b.index);
  }
  return ends;
}
const TERM_WORD = /производств[а-я]*(?:\s+и\s+доставк[а-я]*)?|монтаж[а-я]*|доставк[а-я]*/g;
const termOf = w => w.startsWith('монтаж') ? 'install_days' : w.startsWith('производств') ? 'prod_delivery_days' : 'internal_delivery_days';
// a term word right after „от/след/при/преди“ is a reference point („считано от доставката“, „след доставката“), not the term
const isReference = (low, at) => /(?:^|\s)(?:от|след|при|преди)\s+(?:\S+\s+)?$/.test(low.slice(Math.max(0, at - 30), at));
const CLAUSE_BREAK = /[,;:–—]|\s-\s/;
/** Which term each number belongs to (second review 10.12.2026, C8/C9: the nearest word before the number lost to side
 *  mentions and to the previous sentence). In order: the subject of its clause („Срокът за монтаж[, считано от доставката,]
 *  се променя на 25“ — the first term word after the nearest „срок…“ before the number); the term right after the number in
 *  its clause („18 работни дни е новият срок за монтаж“, „24 работни дни за производство и доставка и 25 …“); the nearest
 *  term before it in its span; else the sentence's (a later number of the same clause, „от 20 … на 25 работни дни“). A number's
 *  span ends where the next number's begins. */
/** The version an annex file is applied from: the newest version that carries a reading of its terms (a signed scan saved as
 *  the next version reads nothing and must not hide the reading before it — second review 10.12.2026, C6), else the current. */
export const annexVersion = (db, doc) => db.prepare("SELECT MAX(version) v FROM document_facts WHERE document_id = ? AND fact = 'annex_terms'").get(doc.id)?.v ?? doc.current_version;
export function annexTerms(text) {
  const low = [...text].map(ch => { const l = ch.toLowerCase(); return l.length === 1 ? l : ch; }).join(''), out = {};
  const ends = sentenceEnds(text, low);
  const nums = [...low.matchAll(/\(?(\d{1,3})\)?\s*(?:\([^)\d]{1,40}\)\s*)?работни\s+дни/g)];
  nums.forEach((m, i) => {
    const at = m.index, to = at + m[0].length;
    const sStart = ends.filter(e => e < at).reduce((x, e) => e + 1, 0), sEnd = ends.find(e => e >= to) ?? low.length;
    const from = Math.max(sStart, i ? nums[i - 1].index + nums[i - 1][0].length : 0), till = Math.min(sEnd, nums[i + 1]?.index ?? low.length);
    const words = (x, y) => [...low.slice(x, y).matchAll(TERM_WORD)].map(w => ({ w: w[0], at: x + w.index }));
    const own = list => list.filter(w => !isReference(low, w.at));
    const span = words(from, till), before = own(span.filter(w => w.at < at));
    const srok = [...low.slice(from, at).matchAll(/(?:^|[^а-я])срок[а-я]*/g)].pop();
    const subject = srok ? before.find(w => w.at > from + srok.index) : undefined;
    const brk = low.slice(to, till).search(CLAUSE_BREAK), clauseEnd = brk < 0 ? till : to + brk;
    const after = own(span.filter(w => w.at >= to && w.at < clauseEnd))[0];
    const sentence = words(sStart, at);
    const word = subject ?? after ?? before.at(-1) ?? own(sentence).at(-1) ?? sentence.at(-1);
    if (word) out[termOf(word.w)] = Number(m[1]);
  });
  for (const m of text.matchAll(/(\d[\d\s ]*\d[.,]\d{2})\s*(?:евро|EUR|€)/gi)) {
    const near = low.slice(Math.max(0, m.index - 120), m.index + m[0].length + 60);
    const v = bgNum(m[1]);
    if (v != null && near.includes('стойност')) { out.total_net = v; break; }
  }
  return Object.keys(out).length ? out : null;
}
/** Section А .docx reading: at most one primary fact per file — its kind by content, the first date in it;
 *  an annex instead yields one annex_terms fact with the JSON of the terms it carries.
 *  Returns 'proposed' when rows were written, 'manual' when a person must type the date, undefined for Section Б. */
// The kind chosen at upload decides what a Section А file is read for (second review 10.12.2026, C7 — the identity and the
// signing evidence already go by it): a contract its signing date, a ППП its date, a readiness letter its date, an annex its
// terms; an appendix carries none. A file of no Section А kind (older uploads, „Документ“) is read by its own words.
const KIND_FACT = { contract: 'signed_date', act: 'ppp_date', readiness_letter: 'readiness_date', annex: 'annex_terms', appendix: null };
function readProposal(db, user, doc, versionNo, text, method) {
  if (doc.section !== 'A') return undefined;
  const stated = Object.hasOwn(KIND_FACT, doc.category) ? KIND_FACT[doc.category] : undefined;
  if (stated === null) return undefined;   // nothing to read: no date to confirm, none to type
  if (!text) return 'manual';
  if (doc.entity_type !== 'contract' || doc.entity_id == null) return 'manual'; // a fact lands on the contract it belongs to
  const scanned = method === 'ocr' ? '[скан] ' : '';
  const ins = (fact, value, snippet) => {
    db.prepare(`INSERT INTO document_facts (document_id, version, entity_type, entity_id, fact, value, snippet, status) VALUES (?,?,?,?,?,?,?, 'proposed')`)
      .run(doc.id, versionNo, 'contract', doc.entity_id, fact, value, scanned + snippet);
    audit(db, user, { project_id: doc.project_id, entity_type: 'document', entity_id: doc.id, action: 'fact_proposed', after: { fact, value }, module: 'contracts' });
  };
  const isAnnex = stated ? stated === 'annex_terms' : text.toLowerCase().slice(0, 400).includes('анекс');
  if (isAnnex) {
    const terms = annexTerms(text);
    if (!terms) return 'manual';
    ins('annex_terms', JSON.stringify(terms), text.replace(/\s+/g, ' ').slice(0, 200));
    return 'proposed';
  }
  const kind = stated ?? factKindOf(text), date = firstDate(text);
  if (!kind || !date) return 'manual';
  ins(kind, date.iso, date.snippet);
  return 'proposed';
}

export default function mountBrigade(app, db) {
  const project = id => db.prepare('SELECT * FROM projects WHERE id = ?').get(id);
  const needField = (req, pid, { resource = 'progress', action = 'read' } = {}) => {
    need(req.user, resource, action);
    if (pid == null) return;
    if (!project(pid)) throw new HttpError(404, 'Обектът не е намерен');
    if (!canSeeProject(db, req.user, pid)) throw new HttpError(403, 'Нямате достъп до този обект');
  };
  const optPid = (req, v, opts) => { const pid = v == null || v === '' ? null : Number(v); if (pid != null) needField(req, pid, opts); return pid; };

  // ---- работно място: моите обекти + задача/проблеми в пощенската кутия
  app.get('/api/brigade', h(req => {
    need(req.user, 'progress');
    const projects = db.prepare(`SELECT p.id, p.code, p.name, p.status, p.site_address, p.planned_end, p.brigadier_id, c.name AS customer_name
      FROM projects p JOIN customers c ON c.id = p.customer_id WHERE p.archived = 0 ORDER BY p.id DESC`).all()
      .filter(p => canSeeProject(db, req.user, p.id))
      .map(p => {
        const issues = db.prepare("SELECT COUNT(*) n FROM issues WHERE project_id = ? AND status = 'open'").get(p.id).n;
        const crew = db.prepare('SELECT COUNT(*) n FROM attendance WHERE project_id = ? AND work_date = ?').get(p.id, today()).n;
        return { ...p, progress_pct: progressSummary(db, p.id).progress_pct, open_issues: issues, today_workers: crew };
      });
    const tasks = db.prepare(`SELECT t.*, p.code AS project_code, p.name AS project_name, u.full_name AS assignee_name
      FROM tasks t LEFT JOIN projects p ON p.id = t.project_id LEFT JOIN users u ON u.id = t.assignee_id
      WHERE t.status = 'open' AND (t.assignee_id = ? OR t.assignee_dept = ?) ORDER BY t.due_date IS NULL, t.due_date, t.id DESC LIMIT 100`)
      .all(req.user.id, req.user.department).filter(t => !t.project_id || canSeeProject(db, req.user, t.project_id));
    const issues = db.prepare(`${issueView} WHERE i.status = 'open' AND (i.assigned_dept = ? OR i.reported_by = ?) ORDER BY i.id DESC LIMIT 100`)
      .all(req.user.department, req.user.id).filter(i => canSeeProject(db, req.user, i.project_id));
    return { projects, tasks, issues };
  }));

  // ---- Присъствие (дневна присъстваща листа)
  const attView = `SELECT a.*, u.full_name AS recorded_by_name FROM attendance a LEFT JOIN users u ON u.id = a.recorded_by`;
  app.get('/api/projects/:pid/attendance', h(req => {
    needField(req, Number(req.params.pid));
    const pid = Number(req.params.pid);
    const date = req.query.date ? reqDate(req.query.date, 'Дата') : null;
    return db.prepare(`${attView} WHERE a.project_id = ?${date ? ' AND a.work_date = ?' : ''} ORDER BY a.work_date DESC, a.id DESC LIMIT 200`)
      .all(...(date ? [pid, date] : [pid]));
  }));
  // one write path (server/editors.js): an approved change request edits an attendance row through editAttendance — the
  // create rules; one row per worker and day, so moving a row onto a day the worker already has is refused by name
  const ATT_EDIT = ['work_date', 'hours', 'team'];
  const editAttendance = (user, rawId, body) => {
    const r = db.prepare('SELECT * FROM attendance WHERE id = ?').get(Number(rawId));
    if (!r) throw new HttpError(404, 'Няма такъв запис за присъствие');
    const f = pick(body || {}, ATT_EDIT);
    if (f.work_date !== undefined) f.work_date = reqDate(f.work_date, 'Дата');
    if (f.hours !== undefined) f.hours = num(f.hours, 'Часове', { min: 0 });
    if (f.work_date !== undefined && f.work_date !== r.work_date
      && db.prepare('SELECT 1 FROM attendance WHERE project_id = ? AND work_date = ? AND worker = ? AND id != ?').get(r.project_id, f.work_date, r.worker, r.id))
      throw bad(`За ${r.worker} вече има присъствие на ${f.work_date}`);
    if (!Object.keys(f).length) return r;
    updateRow(db, 'attendance', r.id, f);
    record(db, user, { type: 'attendance.updated', project_id: r.project_id, entity_type: 'attendance', entity_id: r.id, action: 'update', before: pick(r, Object.keys(f)), after: f, module: 'brigade' });
    return db.prepare(`${attView} WHERE a.id = ?`).get(r.id);
  };
  registerEditor(db, 'attendance', ATT_EDIT, editAttendance);
  app.post('/api/attendance', h(req => tx(db, () => {
    const pid = Number(req.body?.project_id);
    if (!pid) throw bad('Обектът е задължителен');
    needField(req, pid, { action: 'write' });
    const b = req.body || {};
    const worker = reqStr(b.worker, 'Работник');
    const workDate = reqDate(b.work_date, 'Дата');
    const hours = b.hours != null && b.hours !== '' ? num(b.hours, 'Часове', { min: 0 }) : 8;
    db.prepare(`INSERT INTO attendance(project_id, work_date, worker, hours, team, recorded_by) VALUES (?,?,?,?,?,?)
      ON CONFLICT(project_id, work_date, worker) DO UPDATE SET hours = excluded.hours, team = excluded.team, recorded_by = excluded.recorded_by`)
      .run(pid, workDate, worker, hours, b.team || null, req.user.id);
    const row = db.prepare(`${attView} WHERE a.project_id = ? AND a.work_date = ? AND a.worker = ?`).get(pid, workDate, worker);
    record(db, req.user, { type: 'attendance.recorded', project_id: pid, entity_type: 'attendance', entity_id: row.id, action: 'upsert', after: { worker, work_date: workDate, hours, team: b.team || null }, module: 'brigade' });
    return row;
  })));

  // ---- Проблеми
  const issueView = `SELECT i.*, p.code AS project_code, p.name AS project_name, c.name AS customer_name,
      pr.code AS product_code, pr.name AS product_name, l.description AS line_description,
      u.full_name AS reported_by_name, d.name AS assigned_dept_name
    FROM issues i JOIN projects p ON p.id = i.project_id JOIN customers c ON c.id = p.customer_id
    LEFT JOIN products pr ON pr.id = i.product_id LEFT JOIN project_lines l ON l.id = i.project_line_id
    LEFT JOIN users u ON u.id = i.reported_by LEFT JOIN departments d ON d.code = i.assigned_dept`;
  app.get('/api/issues', h(req => {
    need(req.user, 'progress');
    const w = [], args = [];
    const pid = optPid(req, req.query.project_id);
    if (pid != null) { w.push('i.project_id = ?'); args.push(pid); }
    if (req.query.status) { w.push('i.status = ?'); args.push(String(req.query.status)); }
    if (req.query.assigned_dept) { w.push('i.assigned_dept = ?'); args.push(String(req.query.assigned_dept)); }
    return db.prepare(`${issueView}${w.length ? ' WHERE ' + w.join(' AND ') : ''} ORDER BY i.id DESC LIMIT 300`).all(...args)
      .filter(i => canSeeProject(db, req.user, i.project_id));
  }));
  app.post('/api/issues', h(req => tx(db, () => {
    const pid = Number(req.body?.project_id);
    if (!pid) throw bad('Обектът е задължителен');
    needField(req, pid, { action: 'write' });
    const b = req.body || {};
    const kind = ISSUE_KINDS.includes(b.kind) ? b.kind : (b.kind ? 'other' : 'problem');
    const severity = SEVERITIES.includes(b.severity) ? b.severity : 'medium';
    const assigned = b.assigned_dept || 'technical';
    if (!db.prepare('SELECT 1 FROM departments WHERE code = ?').get(assigned)) throw bad('Няма такъв отдел');
    let productId = null;
    if (b.product_id != null && b.product_id !== '') {
      if (!db.prepare('SELECT 1 FROM products WHERE id = ?').get(Number(b.product_id))) throw bad('Няма такъв продукт');
      productId = Number(b.product_id);
    }
    let lineId = null;
    if (b.project_line_id != null && b.project_line_id !== '') {
      const l = db.prepare('SELECT project_id FROM project_lines WHERE id = ?').get(Number(b.project_line_id));
      if (!l || l.project_id !== pid) throw bad('Редът не е от този обект');
      lineId = Number(b.project_line_id);
    }
    const code = nextCode(db, 'ISS');
    const id = Number(db.prepare(`INSERT INTO issues(code, project_id, kind, severity, title, description, product_id, project_line_id, status, reported_by, assigned_dept)
      VALUES (?,?,?,?,?,?,?,?,'open',?,?)`)
      .run(code, pid, kind, severity, reqStr(b.title, 'Заглавие'), b.description || null, productId, lineId, req.user.id, assigned).lastInsertRowid);
    audit(db, req.user, { project_id: pid, entity_type: 'issue', entity_id: id, action: 'report', after: { code, kind, severity, title: b.title, assigned_dept: assigned }, module: 'brigade' });
    emit(db, req.user, { type: 'issue.reported', origin: 'brigade', project_id: pid, entity_type: 'issue', entity_id: id,
      dedupe_key: `issue.reported:${id}`, next: { code, kind, severity, title: b.title, assigned_dept: assigned }, affected: [assigned] });
    return db.prepare(`${issueView} WHERE i.id = ?`).get(id);
  })));
  // one write path (server/editors.js): this route and an approved change request both edit an issue through editIssue
  const ISSUE_EDIT = ['title', 'description', 'kind', 'severity', 'assigned_dept', 'resolution', 'product_id', 'project_line_id', 'status'];
  const editIssue = (user, id, body, { guard } = {}) => {
    const i = db.prepare('SELECT * FROM issues WHERE id = ?').get(Number(id));
    if (!i) throw new HttpError(404, 'Няма такъв проблем');
    guard?.(i);
    const b = body || {};
    const f = pick(b, ['title', 'description', 'kind', 'severity', 'assigned_dept', 'resolution', 'product_id', 'project_line_id']);
    if (f.title !== undefined) f.title = reqStr(f.title, 'Заглавие');
    if (f.kind !== undefined && !ISSUE_KINDS.includes(f.kind)) throw bad('Невалиден вид проблем');
    if (f.severity !== undefined && !SEVERITIES.includes(f.severity)) throw bad('Невалиден приоритет');
    if (f.assigned_dept !== undefined && !db.prepare('SELECT 1 FROM departments WHERE code = ?').get(f.assigned_dept)) throw bad('Няма такъв отдел');
    // the same link rules as reporting: the product exists, the line is from the issue's own project
    if (f.product_id !== undefined) f.product_id = refId(db, 'products', f.product_id, 'Продукт');
    if (f.project_line_id !== undefined) f.project_line_id = refId(db, 'project_lines', f.project_line_id, 'Ред от КС', { where: 'project_id = ?', args: [i.project_id] });
    if (b.status !== undefined && b.status !== i.status) {
      if (!ISSUE_STATUSES.includes(b.status)) throw bad('Невалиден статус');
      if (!ISSUE_FLOW[i.status]?.includes(b.status)) throw bad(`Статусът не може да мине от „${i.status}“ към „${b.status}“`);
      f.status = b.status;
      if (b.status === 'resolved') {
        const res = String(b.resolution || f.resolution || '').trim();
        if (!res) throw bad('При затваряне е нужна бележка за решението');
        f.resolution = res; f.resolved_at = new Date().toISOString().slice(0, 19).replace('T', ' ');
      } else if (i.status === 'resolved') { f.resolved_at = null; f.resolution = null; }
    }
    updateRow(db, 'issues', i.id, f, b.row_version);
    audit(db, user, { project_id: i.project_id, entity_type: 'issue', entity_id: i.id, action: b.status && b.status !== i.status ? 'status' : 'update',
      before: pick(i, Object.keys(f)), after: f, module: 'brigade' });
    if (f.status !== 'resolved' && Object.keys(f).length)
      emit(db, user, { type: 'issue.updated', origin: 'brigade', project_id: i.project_id, entity_type: 'issue', entity_id: i.id, prev: pick(i, Object.keys(f)), next: f });
    // every resolve is its own event: the key carries the row's version before it (a reopened issue resolved again is told again)
    if (f.status === 'resolved')
      emit(db, user, { type: 'issue.resolved', origin: 'brigade', project_id: i.project_id, entity_type: 'issue', entity_id: i.id,
        dedupe_key: `issue.resolved:${i.id}:${i.row_version}`, prev: { status: i.status }, next: { status: 'resolved', resolution: f.resolution }, affected: ['brigadier', 'technical'] });
    return db.prepare(`${issueView} WHERE i.id = ?`).get(i.id);
  };
  registerEditor(db, 'issue', ISSUE_EDIT, editIssue);
  app.patch('/api/issues/:id', h(req => tx(db, () => {
    need(req.user, 'progress', 'write');
    return editIssue(req.user, req.params.id, req.body, { guard: i => needField(req, i.project_id, { action: 'write' }) });
  })));

  // ---- Съобщения по обекта
  app.get('/api/projects/:pid/messages', h(req => {
    needField(req, Number(req.params.pid), { resource: 'messages' });
    // the newest page, oldest first; ?before=<id> pages back
    const before = Number(req.query.before) || null;
    return db.prepare(`SELECT m.*, u.full_name AS author_name FROM messages m LEFT JOIN users u ON u.id = m.author_id
      WHERE m.project_id = ? AND (? IS NULL OR m.id < ?) ORDER BY m.id DESC LIMIT 300`).all(Number(req.params.pid), before, before).reverse();
  }));
  app.post('/api/messages', h(req => tx(db, () => {
    const pid = Number(req.body?.project_id);
    if (!pid) throw bad('Обектът е задължителен');
    needField(req, pid, { resource: 'messages', action: 'write' });
    const b = req.body || {};
    const body = reqStr(b.body, 'Съобщение');
    if (body.length > 4000) throw bad('Съобщението е твърде дълго');
    let entityType = null, entityId = null;
    if (b.entity_type && b.entity_id) {
      entityType = String(b.entity_type); entityId = Number(b.entity_id);
      if (entityType === 'issue' && !db.prepare('SELECT 1 FROM issues WHERE id = ? AND project_id = ?').get(entityId, pid)) throw bad('Проблемът не е от този обект');
    }
    const parentId = b.parent_id != null ? Number(b.parent_id) : null;
    if (parentId != null && !db.prepare('SELECT 1 FROM messages WHERE id = ? AND project_id = ?').get(parentId, pid)) throw bad('Няма такова нишка');
    const id = Number(db.prepare(`INSERT INTO messages(project_id, parent_id, entity_type, entity_id, kind, body, mentions, author_id) VALUES (?,?,?,?, 'comment', ?, '[]', ?)`)
      .run(pid, parentId, entityType, entityId, body, req.user.id).lastInsertRowid);
    record(db, req.user, { type: 'message.created', project_id: pid, entity_type: 'message', entity_id: id, action: 'create', after: { body: body.slice(0, 120) }, module: 'messages' });
    return db.prepare(`SELECT m.*, u.full_name AS author_name FROM messages m LEFT JOIN users u ON u.id = m.author_id WHERE m.id = ?`).get(id);
  })));

  // ---- Документи и снимки
  const docView = `SELECT d.*, u.full_name AS created_by_name,
      (SELECT COUNT(*) FROM document_versions v WHERE v.document_id = d.id) AS versions_count,
      (SELECT v.id FROM document_versions v WHERE v.document_id = d.id ORDER BY v.version DESC LIMIT 1) AS latest_version_id
    FROM documents d LEFT JOIN users u ON u.id = d.created_by`;
  const docVersions = docId => db.prepare(`SELECT v.id, v.version, v.filename, v.stored_name, v.mime, v.size, v.sha256, v.note, v.created_at, u.full_name AS uploaded_by_name
    FROM document_versions v LEFT JOIN users u ON u.id = v.uploaded_by WHERE v.document_id = ? ORDER BY v.version`).all(docId);
  app.get('/api/projects/:pid/documents', h(req => {
    needField(req, Number(req.params.pid), { resource: 'documents' });
    return db.prepare(`${docView} WHERE d.project_id = ? ORDER BY d.shared_with_brigade DESC, d.id DESC`).all(Number(req.params.pid))
      .map(d => { const versions = docVersions(d.id), annex_version = annexVersion(db, d);
        return { ...d, versions, uploaded_by_name: versions.at(-1)?.uploaded_by_name || d.created_by_name, annex_version,
          annex_terms_pending: db.prepare("SELECT COUNT(*) n FROM document_facts WHERE document_id = ? AND version = ? AND fact = 'annex_terms' AND status = 'proposed'").get(d.id, annex_version).n }; });
  }));
  // §8.3: the annex review window reads what the file proposed — facts of one document, newest first
  app.get('/api/documents/:id/facts', h(req => {
    const d = db.prepare('SELECT * FROM documents WHERE id = ?').get(Number(req.params.id));
    if (!d) throw new HttpError(404, 'Няма такъв документ');
    needField(req, d.project_id, { resource: 'documents' });
    return db.prepare('SELECT * FROM document_facts WHERE document_id = ? ORDER BY id DESC').all(d.id);
  }));
  // one write path: an approved change request renames or re-files a document through editDocument — a title, a listed
  // category; a catalogue document keeps its category (the catalogue finds its pictures by it)
  const DOC_EDIT = ['title', 'category'];
  const editDocument = (user, rawId, body) => {
    const d = db.prepare('SELECT * FROM documents WHERE id = ?').get(Number(rawId));
    if (!d) throw new HttpError(404, 'Няма такъв документ');
    const f = pick(body || {}, DOC_EDIT);
    if (f.title !== undefined) f.title = reqStr(f.title, 'Заглавие');
    if (f.category !== undefined && f.category !== d.category) {
      if (d.category === 'catalog') throw bad('Документ от каталога — видът не се променя');
      if (!DOC_CATEGORIES.includes(f.category)) throw bad('Невалиден вид документ');
    }
    if (!Object.keys(f).length) return d;
    updateRow(db, 'documents', d.id, f);
    record(db, user, { type: 'document.updated', project_id: d.project_id, entity_type: 'document', entity_id: d.id, action: 'update', before: pick(d, Object.keys(f)), after: f, module: 'documents' });
    return db.prepare('SELECT * FROM documents WHERE id = ?').get(d.id);
  };
  registerEditor(db, 'document', DOC_EDIT, editDocument);
  app.post('/api/projects/:pid/documents', upload.single('file'), ha(async req => {
    needField(req, Number(req.params.pid), { resource: 'documents', action: 'write' });
    const pid = Number(req.params.pid);
    if (!req.file) throw bad('Файлът липсва');
    if (!OK_MIME.test(req.file.mimetype || '')) throw bad('Типът файл не е позволен');
    const title = reqStr(req.body?.title || req.file.originalname, 'Заглавие');
    const category = DOC_CATEGORIES.includes(req.body?.category) ? req.body.category : 'document';
    const section = req.body?.section === 'A' ? 'A' : (req.body?.section === 'B' ? 'B' : null);
    const entityType = req.body?.entity_type || null;
    const entityId = req.body?.entity_id ? Number(req.body.entity_id) : null;
    if (entityType != null || entityId != null) {
      const table = DOC_ENTITIES[entityType];
      if (!table || entityId == null || !db.prepare(`SELECT id FROM ${table} WHERE id = ?`).get(entityId)) throw bad('Невалидна връзка към обект');
    }
    // the same place = same project, same link (contract, appendix, …) and same section: a file is never a second document
    // there. Without the section a working file in Б named like the signed contract became a version of the signed contract.
    // The same document = the same place, the same kind and the same file name: without the kind an appendix scan named like
    // the contract scan became v2 of the contract (review 10.12.2026). The same bytes are refused anywhere in the place.
    const sha = crypto.createHash('sha256').update(req.file.buffer).digest('hex');
    const here = db.prepare(`SELECT d.*, v.version AS v_version, v.sha256, v.filename FROM documents d JOIN document_versions v ON v.document_id = d.id
      WHERE d.project_id = ? AND d.entity_type IS ? AND d.entity_id IS ? AND d.section IS ? ORDER BY d.id, v.version`).all(pid, entityType, entityId, section);
    const dup = here.find(x => x.sha256 === sha);
    if (dup) throw bad(`Този файл вече е качен: „${dup.title}“ (v${dup.v_version}).`);
    const sameName = here.filter(x => x.v_version === x.current_version && x.category === category).find(x => x.filename === String(req.file.originalname || ''));
    if (sameName) return await addVersion(req, db.prepare('SELECT * FROM documents WHERE id = ?').get(sameName.id));
    const ext = (String(req.file.originalname || '').match(/\.([a-z0-9]{1,8})$/i)?.[1] || 'bin').toLowerCase();
    const stored = `${crypto.randomUUID()}.${ext}`;
    fs.mkdirSync(FILES_DIR, { recursive: true });
    fs.writeFileSync(path.join(FILES_DIR, stored), req.file.buffer);
    const read = shouldRead(section, entityType, entityId) ? await readDocumentText(req.file.buffer, req.file.originalname, req.file.mimetype) : null;
    try {
      return tx(db, () => {
        const did = Number(db.prepare('INSERT INTO documents(project_id, entity_type, entity_id, category, title, created_by, section) VALUES (?,?,?,?,?,?,?)')
          .run(pid, entityType, entityId, category, title, req.user.id, section).lastInsertRowid);
        db.prepare('INSERT INTO document_versions(document_id, version, filename, stored_name, mime, size, sha256, note, uploaded_by) VALUES (?,?,?,?,?,?,?,?,?)')
          .run(did, 1, String(req.file.originalname || 'file').slice(0, 200), stored, req.file.mimetype, req.file.size, sha, req.body?.note || null, req.user.id);
        audit(db, req.user, { project_id: pid, entity_type: 'document', entity_id: did, action: 'upload', after: { title, category, filename: req.file.originalname, size: req.file.size }, module: 'documents' });
        emit(db, req.user, { type: 'document.uploaded', origin: 'brigade', project_id: pid, entity_type: 'document', entity_id: did,
          dedupe_key: `document.uploaded:${did}`, next: { title, category }, affected: ['technical', 'brigadier'] });
        const reading = readProposal(db, req.user, db.prepare('SELECT * FROM documents WHERE id = ?').get(did), 1, read?.text, read?.method);
        return { ...db.prepare(`${docView} WHERE d.id = ?`).get(did), versions: docVersions(did), ...(reading ? { reading, reading_method: read?.method || null } : {}) };
      });
    } catch (e) { try { fs.unlinkSync(path.join(FILES_DIR, stored)); } catch {} throw e; }
  }));
  /** Next version of an existing document (the caller has checked rights and the file). */
  async function addVersion(req, doc) {
    const same = db.prepare('SELECT version FROM document_versions WHERE document_id = ? AND sha256 = ?').get(doc.id, crypto.createHash('sha256').update(req.file.buffer).digest('hex'));
    if (same) throw bad(`Този файл вече е качен: „${doc.title}“ (v${same.version}).`);
    const ext = (String(req.file.originalname || '').match(/\.([a-z0-9]{1,8})$/i)?.[1] || 'bin').toLowerCase();
    const stored = `${crypto.randomUUID()}.${ext}`;
    const sha = crypto.createHash('sha256').update(req.file.buffer).digest('hex');
    fs.mkdirSync(FILES_DIR, { recursive: true });
    fs.writeFileSync(path.join(FILES_DIR, stored), req.file.buffer);
    const read = shouldRead(doc.section, doc.entity_type, doc.entity_id) ? await readDocumentText(req.file.buffer, req.file.originalname, req.file.mimetype) : null;
    try {
      return tx(db, () => {
        const ver = doc.current_version + 1;
        db.prepare('INSERT INTO document_versions(document_id, version, filename, stored_name, mime, size, sha256, note, uploaded_by) VALUES (?,?,?,?,?,?,?,?,?)')
          .run(doc.id, ver, String(req.file.originalname || 'file').slice(0, 200), stored, req.file.mimetype, req.file.size, sha, req.body?.note || null, req.user.id);
        db.prepare('UPDATE documents SET current_version = ? WHERE id = ?').run(ver, doc.id);
        audit(db, req.user, { project_id: doc.project_id, entity_type: 'document', entity_id: doc.id, action: 'new_version', after: { version: ver, filename: req.file.originalname, size: req.file.size }, module: 'documents' });
        emit(db, req.user, { type: 'document.versioned', origin: 'documents', project_id: doc.project_id, entity_type: 'document', entity_id: doc.id,
          dedupe_key: `document.versioned:${doc.id}:${ver}`, next: { title: doc.title, version: ver }, affected: ['technical', 'contracts'] });
        const reading = readProposal(db, req.user, doc, ver, read?.text, read?.method);
        return { ...db.prepare(`${docView} WHERE d.id = ?`).get(doc.id), versions: docVersions(doc.id), ...(reading ? { reading, reading_method: read?.method || null } : {}) };
      });
    } catch (e) { try { fs.unlinkSync(path.join(FILES_DIR, stored)); } catch {} throw e; }
  }
  // T18: a proposed fact becomes the record only when a person confirms it — optionally with a corrected date.
  // The confirmation of a signing date writes contracts.signed_on through the audited update; the readiness and ППП
  // dates live as the confirmed fact row itself (§8.1). A rejection keeps the provenance but the date never applies.
  const factProject = fid => db.prepare('SELECT d.project_id FROM document_facts f JOIN documents d ON d.id = f.document_id WHERE f.id = ?').get(fid)?.project_id ?? null;
  // The contract's signing evidence (its date, the bilateral mark) comes from a Section А contract file, and only until the
  // contract is signed; after that the date moves only through the contract's own terms. One check for every writer: the
  // confirm of a reading, the manual date, the correction and the mark (review 10.12.2026: each path had its own half).
  const signingEvidence = d => {
    if (!d || d.section !== 'A' || d.entity_type !== 'contract' || d.entity_id == null || d.category !== 'contract') throw bad('Датата на сключване и подписите на двете страни се вземат само от файл „Договор“ в Секция А');
    if (db.prepare('SELECT status FROM contracts WHERE id = ?').get(d.entity_id)?.status === 'signed') throw bad('Договорът е подписан — датата на подписване вече не се променя от файл');
  };
  const decideFact = (req, status) => {
    need(req.user, 'contracts', 'write');
    const f = db.prepare('SELECT * FROM document_facts WHERE id = ?').get(Number(req.params.id));
    if (!f) throw new HttpError(404, 'Няма такъв факт');
    const pid = factProject(f.id);
    if (pid != null && !canSeeProject(db, req.user, pid)) throw new HttpError(403, 'Нямате достъп до този обект');
    if (f.status !== 'proposed') throw bad('Фактът вече е решен — нова версия или ръчна дата предлага наново');
    const value = status === 'confirmed' && req.body?.value != null ? String(req.body.value).trim() : f.value;
    if (status === 'confirmed' && !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw bad('Невалидна дата');
    if (status === 'confirmed' && f.fact === 'signed_date') signingEvidence(db.prepare('SELECT * FROM documents WHERE id = ?').get(f.document_id));
    // the engine reads the latest confirmed letter date: what it was before this confirm, for the notice
    const readinessBefore = status === 'confirmed' && f.fact === 'readiness_date' && f.entity_type === 'contract' ? confirmedFact(db, f.entity_id, 'readiness_date') : undefined;
    db.prepare('UPDATE document_facts SET value = ?, status = ?, decided_by = ?, decided_at = datetime(\'now\') WHERE id = ?').run(value, status, req.user.id, f.id);
    // review 10.12.2026: the letter date lifts the PAUSE and moves the contract's dates — announced as the typed date is.
    // The notice names the date the engine reads after the confirm, and only a change: a letter older than a date typed
    // later on the contract moves nothing (second review 10.12.2026, C13/C15)
    const readinessAfter = readinessBefore !== undefined ? confirmedFact(db, f.entity_id, 'readiness_date') : undefined;
    if (readinessBefore !== undefined && readinessAfter !== readinessBefore) record(db, req.user, { type: 'contract.updated', project_id: pid, entity_type: 'contract', entity_id: f.entity_id, action: 'fact',
      before: { readiness_date: readinessBefore }, after: { readiness_date: readinessAfter, source: 'документ в Секция А' }, module: 'contracts' });
    if (status === 'confirmed' && f.fact === 'signed_date' && req.body?.bilateral === true) {
      db.prepare(`INSERT INTO document_facts (document_id, version, entity_type, entity_id, fact, value, snippet, status, decided_by, decided_at) VALUES (?,?,?,?,?,?,?, 'confirmed', ?, datetime('now'))`)
        .run(f.document_id, f.version, f.entity_type, f.entity_id, 'bilateral_signed', '1', 'потвърдено от човек', req.user.id);
    }
    if (status === 'confirmed' && f.fact === 'signed_date' && f.entity_type === 'contract') {
      const c = db.prepare('SELECT signed_on FROM contracts WHERE id = ?').get(f.entity_id);
      updateRow(db, 'contracts', f.entity_id, { signed_on: value });
      record(db, req.user, { type: 'contract.updated', project_id: pid, entity_type: 'contract', entity_id: f.entity_id, action: 'update', before: { signed_on: c?.signed_on }, after: { signed_on: value, source: 'документ в Секция А' }, module: 'contracts' });
    }
    record(db, req.user, { type: status === 'confirmed' ? 'document.fact_confirmed' : 'document.fact_rejected', project_id: pid, entity_type: 'document', entity_id: f.document_id, action: `fact_${status}`, after: { fact: f.fact, value }, module: 'contracts' });
    return db.prepare('SELECT * FROM document_facts WHERE id = ?').get(f.id);
  };
  app.post('/api/document-facts/:id/confirm', h(req => tx(db, () => decideFact(req, 'confirmed'))));
  app.post('/api/document-facts/:id/reject', h(req => tx(db, () => decideFact(req, 'rejected'))));
  app.post('/api/documents/:id/facts', h(req => tx(db, () => {
    need(req.user, 'contracts', 'write');
    const d = db.prepare('SELECT * FROM documents WHERE id = ?').get(Number(req.params.id));
    if (!d) throw new HttpError(404, 'Няма такъв документ');
    // the contract's signing date comes from the contract file only: on an annex or an appendix it rewrote contracts.signed_on
    signingEvidence(d);
    if (d.project_id != null && !canSeeProject(db, req.user, d.project_id)) throw new HttpError(403, 'Нямате достъп до този обект');
    // т.8 (Добавка 10.12.2026): the file's evidence stays correctable until the contract is signed — the date (one per file,
    // corrected in place) and the bilateral mark on its own. A date confirmed without the tick left no control at all.
    if (!['signed_date', 'bilateral_signed'].includes(req.body?.fact)) throw bad('Невалиден факт');
    const confirmed = fact => db.prepare("SELECT * FROM document_facts WHERE document_id = ? AND version = ? AND fact = ? AND status = 'confirmed' ORDER BY id DESC").get(d.id, d.current_version, fact);
    const ins = db.prepare(`INSERT INTO document_facts (document_id, version, entity_type, entity_id, fact, value, snippet, status, decided_by, decided_at) VALUES (?,?,?,?,?,?,?, 'confirmed', ?, datetime('now'))`);
    const c = db.prepare('SELECT status, signed_on FROM contracts WHERE id = ?').get(d.entity_id);
    const markBilateral = () => {
      if (confirmed('bilateral_signed')) throw bad('Подписите на двете страни вече са отбелязани');
      const id = Number(ins.run(d.id, d.current_version, 'contract', d.entity_id, 'bilateral_signed', '1', 'потвърдено от човек', req.user.id).lastInsertRowid);
      record(db, req.user, { type: 'document.fact_confirmed', project_id: d.project_id, entity_type: 'document', entity_id: d.id, action: 'fact_confirmed', after: { fact: 'bilateral_signed', value: true }, module: 'contracts' });
      return id;
    };
    if (req.body.fact === 'bilateral_signed') {
      if (!confirmed('signed_date')) throw bad('Първо потвърдете датата на сключване от файла');
      return db.prepare('SELECT * FROM document_facts WHERE id = ?').get(markBilateral());
    }
    const value = String(req.body?.value || '').trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw bad('Невалидна дата');
    const prev = confirmed('signed_date');
    let fid;
    if (prev) {
      // the excerpt the date was read from stays with the row (review 10.12.2026); the correction is marked once
      const snippet = !prev.snippet ? 'поправено ръчно' : prev.snippet.includes('поправено ръчно') ? prev.snippet : `${prev.snippet} · поправено ръчно`;
      db.prepare("UPDATE document_facts SET value = ?, snippet = ?, decided_by = ?, decided_at = datetime('now') WHERE id = ?").run(value, snippet, req.user.id, prev.id);
      fid = prev.id;
      record(db, req.user, { type: 'document.fact_confirmed', project_id: d.project_id, entity_type: 'document', entity_id: d.id, action: 'fact_confirmed', before: { signed_date: prev.value }, after: { signed_date: value }, module: 'contracts' });
    } else fid = Number(ins.run(d.id, d.current_version, 'contract', d.entity_id, 'signed_date', value, 'въведено ръчно', req.user.id).lastInsertRowid);
    if (req.body?.bilateral === true && !confirmed('bilateral_signed')) markBilateral();
    updateRow(db, 'contracts', d.entity_id, { signed_on: value });
    record(db, req.user, { type: 'contract.updated', project_id: d.project_id, entity_type: 'contract', entity_id: d.entity_id, action: 'update', before: { signed_on: c?.signed_on }, after: { signed_on: value, source: 'документ в Секция А' }, module: 'contracts' });
    return db.prepare('SELECT * FROM document_facts WHERE id = ?').get(fid);
  })));

  // т.40: the office marks which project files go to the brigadier; the brigadier is told and sees them first
  app.post('/api/projects/:pid/documents/brigade', h(req => tx(db, () => {
    const pid = Number(req.params.pid);
    needField(req, pid, { resource: 'documents', action: 'write' });
    if (req.user.department === 'brigadier') throw new HttpError(403, 'Документите за бригадира се избират от офиса');
    const ids = [...new Set((req.body?.ids || []).map(Number))].filter(Boolean), share = req.body?.share !== false;
    if (!ids.length) throw bad('Изберете поне един файл');
    const sent = [];
    for (const id of ids) {
      const d = db.prepare('SELECT * FROM documents WHERE id = ? AND project_id = ?').get(id, pid);
      if (!d) throw bad(`Документ ${id} не е от този обект`);
      if (!!d.shared_with_brigade === share) continue;
      db.prepare("UPDATE documents SET shared_with_brigade = ?, shared_at = CASE WHEN ? THEN datetime('now') END, shared_by = CASE WHEN ? THEN ? END WHERE id = ?").run(share ? 1 : 0, share ? 1 : 0, share ? 1 : 0, req.user.id, id);
      audit(db, req.user, { project_id: pid, entity_type: 'document', entity_id: id, action: share ? 'share_brigade' : 'unshare_brigade', before: { shared_with_brigade: !!d.shared_with_brigade }, after: { shared_with_brigade: share, title: d.title }, module: 'documents' });
      if (share) { emit(db, req.user, { type: 'document.shared', origin: 'documents', project_id: pid, entity_type: 'document', entity_id: id,
        dedupe_key: `document.shared:${id}:${Date.now()}`, next: { title: d.title }, affected: ['brigadier'] }); sent.push(id); }
    }
    return { ok: true, shared: sent };
  })));
  app.post('/api/documents/:id/versions', upload.single('file'), ha(async req => {
    const doc = db.prepare('SELECT * FROM documents WHERE id = ?').get(Number(req.params.id));
    if (!doc) throw new HttpError(404, 'Няма такъв документ');
    if (doc.project_id != null) needField(req, doc.project_id, { resource: 'documents', action: 'write' });
    else need(req.user, 'documents', 'write');
    if (!req.file) throw bad('Файлът липсва');
    if (!OK_MIME.test(req.file.mimetype || '')) throw bad('Типът файл не е позволен');
    return await addVersion(req, doc);
  }));
  app.get('/api/documents/:vid/file', h((req, res) => {
    need(req.user, 'documents');
    const v = db.prepare(`SELECT v.*, d.project_id, d.title FROM document_versions v JOIN documents d ON d.id = v.document_id WHERE v.id = ?`).get(Number(req.params.vid));
    if (!v) throw new HttpError(404, 'Няма такъв файл');
    if (v.project_id != null && !canSeeProject(db, req.user, v.project_id)) throw new HttpError(403, 'Нямате достъп до този обект');
    const file = path.join(FILES_DIR, v.stored_name);
    if (!fs.existsSync(file)) throw new HttpError(404, 'Файлът липсва на диска');
    res.setHeader('Content-Type', v.mime || 'application/octet-stream');
    res.setHeader('Content-Length', v.size);
    const name = String(v.filename || 'file');
    res.setHeader('Content-Disposition', `inline; filename="${name.replace(/[^\x20-\x7e]|["\\%]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(name.toWellFormed()).replace(/['()*]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase())}`);
    fs.createReadStream(file).pipe(res);
  }));
}

// Събития -> известия до хора.
onNotify('issue.reported', 'notify_assignee', (db, ev) => {
  const i = db.prepare('SELECT i.code, p.code AS pcode FROM issues i JOIN projects p ON p.id = i.project_id WHERE i.id = ?').get(ev.entity_id);
  if (!i) return { skipped: true };
  const dept = ev.next?.assigned_dept || 'technical';
  return notify(db, ev, { departments: [dept], severity: ev.next?.severity === 'critical' || ev.next?.severity === 'high' ? 'warn' : 'info',
    title: `Нов проблем ${i.code}${i.pcode ? ' — ' + i.pcode : ''}`,
    body: `${ev.next?.kind || ''}: ${ev.next?.title || ''}`.trim(), link: `/brigade/${ev.project_id}` });
});
onNotify('issue.resolved', 'notify_reporter', (db, ev) => {
  const i = db.prepare('SELECT i.code, i.reported_by, u.department AS rdept, p.code AS pcode FROM issues i JOIN projects p ON p.id = i.project_id LEFT JOIN users u ON u.id = i.reported_by WHERE i.id = ?').get(ev.entity_id);
  if (!i) return { skipped: true };
  return notify(db, ev, { departments: i.rdept ? [i.rdept] : [], users: i.reported_by ? [i.reported_by] : [],
    title: `Проблем ${i.code} е решен${i.pcode ? ' — ' + i.pcode : ''}`,
    body: ev.next?.resolution || '', link: `/brigade/${ev.project_id}` });
});
onNotify('document.shared', 'notify_brigadier', (db, ev) => {
  const d = db.prepare('SELECT d.title, p.code AS pcode, p.brigadier_id FROM documents d JOIN projects p ON p.id = d.project_id WHERE d.id = ?').get(ev.entity_id);
  if (!d) return { skipped: true };
  return notify(db, ev, { users: d.brigadier_id ? [d.brigadier_id] : [], departments: d.brigadier_id ? [] : ['brigadier'],
    title: `Документ за обекта ${d.pcode || ''}: ${d.title}`, body: 'Изпратен от офиса', link: `/brigade/${ev.project_id}?tab=docs` });
});
onNotify('document.uploaded', 'notify_technical', (db, ev) => {
  const d = db.prepare('SELECT d.title, p.code AS pcode FROM documents d JOIN projects p ON p.id = d.project_id WHERE d.id = ?').get(ev.entity_id);
  if (!d) return { skipped: true };
  return notify(db, ev, { departments: ['technical'], title: `Нов документ: ${d.title}${d.pcode ? ' — ' + d.pcode : ''}`, link: `/brigade/${ev.project_id}` });
});

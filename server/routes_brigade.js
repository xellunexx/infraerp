// Бригадир: работно място на обекта — присъствие, дневен прогрес (в routes_technical), проблеми, съобщения, снимки/документи.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import multer from 'multer';
import { readDocumentText, SOFT_BREAK, ANCHOR } from './docread.js';
import { tx, nextCode, FILES_DIR } from './db.js';
import { HttpError, bad, need, canSeeProject, audit, record, updateRow, emit, notify, onNotify } from './core.js';
import { progressSummary, calendarDay } from './calc.js';
import { h, pick, num, reqStr, reqDate, refId } from './app.js';
import { registerEditor, editorOf } from './editors.js';
import { confirmedFact, termsFor, montageInversion } from './terms.js';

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
// which business date the document carries, by its own words (§8.2 R1 heuristics): an act is a приемо-предавателен протокол,
// a readiness letter tells of готовност (a letter, a notice), a contract is a договор. Its words are read whatever stands
// between them — a space, a tab (a cell), a line break inside a cell (sixth review wf_7e15bec2: a title split by a break in
// its cell was not found). The head of the document decides, by the kind it names first: a contract that speaks of the act in
// a clause is a contract, a letter that cites its contract is a letter (seventh review wf_5f362733: a contract whose body said
// „приемо-предавателен⏎протокол“ was read as an act); the body counts only when the head names no kind.
// Kept as the seventh round left it (ninth check wf_91008e5a-12b): the eighth round's title-line rule read a contract that
// speaks of „готовност“, a „РАМКОВ ДОГОВОР“ and a „ДВУСТРАНЕН ПРИЕМО-ПРЕДАВАТЕЛЕН ПРОТОКОЛ“ as other kinds, and offered more
// letters' first dates as readiness dates. A letter read as a contract is harmless (a contract's date is confirmed only from
// a file of the kind „Договор“ — signingEvidence). The illness stays: the date offered is the FIRST date of the text
// (firstDate), whatever it dates — a letter headed „ОТНОСНО: Уведомление за готовност по Договор …“ offers its outgoing
// number's date as its readiness date, even when its kind is chosen at upload (tenth check wf_c42ccd55-de3, K1; pinned todo
// in annex_reader_review10). Reading a date from a known form is an operator decision (CHANGELOG 2026-12-11).
export function factKindOf(text) {
  const low = text.toLowerCase().replace(/\s+/g, ' '), head = low.slice(0, 600);
  const at = (word, within = 600) => { const i = head.indexOf(word); return i < 0 || i >= within ? Infinity : i; };
  const ready = head.includes('готовност') ? Math.min(at('готовност'), at('писмо'), at('уведомление')) : Infinity;
  const [kind, first] = [['ppp_date', at('приемо-предавателен протокол')], ['readiness_date', ready], ['signed_date', at('договор', 300)]]
    .reduce((a, b) => b[1] < a[1] ? b : a);
  if (first < Infinity) return kind;
  if (low.includes('приемо-предавателен протокол')) return 'ppp_date';
  if (low.includes('готовност')) return 'readiness_date';
  return null;
}
// §8.3 / дизайн „Четецът на анекси — познати форми“ (Вариант А, одобрен 10.12.2026). Three rewrites of the reader listed the
// words that make a number unsure („удължава“, „плаща“, „досега“, „с ДДС“…) and each review found new wordings read wrong or
// lost (29, then 9, then 18): Bulgarian never lets that list close. Now the reader proposes a term or the contract value only
// when the part it stands in is one of a few known forms (below, as data); every other „N работни дни“ and every amount in евро
// comes open with its words, and a person picks its term in the annex window or removes it with ✕ — nothing guessed, nothing
// lost. A reading only proposes: a person confirms it, the Manager approves it. Every pattern reads in linear time: a number
// is read from where it starts over at most six groups of digits, and the gaps of a loose reading stay on their line (fifth
// and sixth reviews wf_33b7c541, wf_7e15bec2: one paragraph of cents in words, of numbers in a list, froze the server).
const round2n = n => Math.round(n * 100) / 100;
// A space inside a line, of any width — no-break, narrow, thin, figure (Word, the bg-BG number format — reviews wf_13b28655,
// wf_1fdb3f77). A tab (a table cell), a line end and a SOFT_BREAK (a tab in a paragraph, a cell's own paragraphs —
// docread.js) are none: no number is split by them.
const HS = ' ' + String.fromCharCode(0xa0, 0x1680, 0x2000) + '-' + String.fromCharCode(0x200a, 0x202f, 0x205f, 0x3000);
const BREAK = new RegExp(`[\\n\\t${SOFT_BREAK}]`);
// A form's marks — a box, a tick, an arrow bullet („☑ EUR ☐ BGN“, „➢ Срокът …“) — are read as a space: never a letter of a
// word, never glue (seventh review: a ticked box between an amount and its currency lost the amount).
const SYMBOLS = '←-⇿⌀-⏿■-➿⬀-⯿', SYMBOL_MARK = new RegExp(`[${SYMBOLS}]`);
// A number of a clause, an alinea or a list is no count: „по т. 4 (работни дни): 25“, „съгласно т. 4 работни дни са …“,
// „(1) Работни дни по смисъла …“ (seventh review: these read 4 and 1 working days).
const NOT_REF = `(?<!(?:(?<![а-яёa-z])(?:т|чл|ал|п|точка|член|алинея|раздел)\\.?|№)[${HS}]*)`;
const ITEM_NO = /^\s*\(?(\d{1,4})[.)]\s+[А-ЯЁA-Z]/d;   // a part that starts with its list number before a capital
// „N работни дни“ (also „25 (двадесет и пет)“, „25 /двадесет и пет/“, „двадесет и пет (25)“, „раб. дни“); the words in
// brackets are group 2
const DAYS = new RegExp(`(?<![\\d.,])\\(?${NOT_REF}(\\d{1,4})\\)?\\s*(?:[(/]([^()/\\d]{1,40})[)/]\\s*)?(?:работни\\s+|раб\\.\\s*)дни`, 'g');
// An amount: „27 910,02 евро“, „8 700,- евро“, „8 700,– евро“, „1 750,00 €“, „8 700,00 EUR / EURO“, „8 700,00 (осем хиляди и
// седемстотин) евро“, „8 700 /осем хиляди и седемстотин/ евро“ (the amount in words before the currency, group 5: no known
// form — open, the operator decides). „евро“ ends a word: „50 евроцента“ is the cents in words, „Еврострой“ a name. Thousands
// are split by a space or a dot (27 910,02 / 27.910,02), at most six groups — so a number is read from where it starts in
// constant time (fifth review: a long run of groups was read again from every group; sixth review: forbidding a start after
// „digit + space“ instead glued „Вноска 1“ into „2 610,00 евро“ as 12 610). A number never starts inside another one's digits
// or after its dot or comma, nor inside a word or a code („м3 875,00“, „C25 120,00“, „C25/30 120,00“ — seventh review: read as
// 3 875 and 25 120). After a letter it starts only when that is a times sign between two numbers („24х12,00“, „24м2х1 200,00“),
// and after „/“ unless the slash ends a code — „/2 760,00 евро с ДДС/“, „без ДДС/2 760,00“, „12,00/288,00“ start there (eighth
// review wf_3c220bf8: a start refused there was read from the number's next group, „/2 760,00“ as 760).
const CUR = '(?:евро(?![а-яё])|euro?(?![a-zа-яё])|€)';
const NUM = sep => `\\d{1,3}(?:[${sep}]\\d{3}){1,5}|\\d+`;
const BRACKET_WORDS = `[(/]([а-яё,.\\d\\n${HS}${SOFT_BREAK}-]{1,160})[)/]`;
const START = `(?:(?<![а-яёa-z])|(?<=\\d[хx]))(?<![а-яёa-z]\\d{1,3}/)`;
const MONEY = new RegExp(`(?<![\\d.,])${START}(${NUM(HS + '.')})(?:,(\\d{1,2})|[,.]([-–—])|\\.(\\d{2})(?!\\d))?\\s*(?:${BRACKET_WORDS}\\s*)?${CUR}`, 'gi');
const amountOf = (num, cents) => round2n(Number(`${num.replace(/\D/g, '')}.${cents ?? '0'}`));
// A currency sign between two numbers, where the number after it has no sign of its own, is that number's when the sign
// starts its line or cell („Плащане 1⇥€ 2 610,00“, „350,00⏎€ 1 750,00 е…“), or when the number before is a bare count — no
// thousands, no cents — and the one after an amount with cents or thousands („Плащане 1 € 2 610,00“; sixth review: the
// number before took the sign, and the amount after it was lost). Otherwise the sign is the number's before it („350,00 €
// 1 750,00 общо“, „1 € 2 бр.“, „2 610 евро 15.01.2027 г.“ — a date's day and month are no cents: seventh review, the sign
// went to the date and the amount was lost).
const NEXT_NUM = new RegExp(`[${HS}]*(${NUM(HS + ".,'")})([.,]\\d{1,2}(?![.,]?\\d))?[${HS}]*`, 'y'), OWN_CUR = new RegExp(CUR, 'iy');
function takesCurrency(low, m, cents) {
  NEXT_NUM.lastIndex = m.index + m[0].length;
  const next = NEXT_NUM.exec(low);
  if (!next) return true;
  OWN_CUR.lastIndex = NEXT_NUM.lastIndex;
  if (OWN_CUR.test(low)) return true;
  if (BREAK.test(m[0])) return false;
  return cents != null || /\D/.test(m[1]) || !(next[2] || /\D/.test(next[1]));
}
// What no form reads but is plainly an amount comes open with its value read loosely — never proposed, never lost: the
// currency first („€ 8 700,00“, „EUR 8 700,00“), other spellings („8,700.00“, a scan's „8 700 ,00“ and „8 700,00 евробез“),
// a scale („2,5 хил. евро“, „1,2 млн. евро“). Thousands by a space, a dot, a comma or „'“, at most six groups.
const LNUM = `(${NUM(HS + ".,'")})(?:[${HS}]?[.,](\\d{1,2})(?!\\d)|[${HS}]?[,.]([-–—]))?`;   // the number, its cents, a dash
const MONEY_PRE = new RegExp(`(?<![а-яёa-z])(?:€|eur(?:o)?(?![a-zа-яё]))[${HS}]{0,3}${LNUM}`, 'gi');
const MONEY_LOOSE = new RegExp(`(?<![\\d.,'])${START}${LNUM}\\s*(?:(хил\\.|хиляди|хиляда|млн\\.|милиона|милион)\\s*)?(?:${BRACKET_WORDS}\\s*)?(?:${CUR}|евро(?=без(?![а-яё])))`, 'gi');
const SCALE = { 'хил.': 1e3, хиляди: 1e3, хиляда: 1e3, 'млн.': 1e6, милиона: 1e6, милион: 1e6 };
// Working days in words no form reads — „1 работен ден“, „10 допълнителни работни дни“, „25 (двадесет и пет) допълнителни
// работни дни“, „двадесет и пет /25/ работни дни“, „25 (двадесет и пет работни дни)“, „25 р.д.“, „25-те работни дни“, a scan's
// „работ-⏎ни дни“: open, never proposed, never lost. Between the number and the days, on its line or the line its sentence
// runs on to (seventh review: „10 допълнителни⏎работни дни“ was lost): its words in brackets, then at most three words of three
// letters or more (or „и“) — „по т. 4 е в работни дни“ is no number of days; a bracket closes after the number only when one
// opens before it („(25) работни дни“, not a list item „2) … всеки работен ден“). „работен ден“ is one day: only a number that
// ends in 1 (not 11) counts it, and not when a word between them names a unit or a frequency of its own — „21 часа всеки
// работен ден“, „1 бригада всеки работен ден“, „120 лева/работен ден“, „8-часов работен ден“ count none (sixth and seventh
// reviews); any other word tells of the day: „1 допълнителен / следващ / цял работен ден“ (eighth review wf_3c220bf8: only
// words in -ен/-ин were let through, „1 следващ работен ден“ was lost — and that test split a crafted word at every „ен“ and
// held the server for seconds). Groups: 1 the number, 2 the words between, 3 days, 4 one day.
const DAY_PLURAL = 'работни[\\s-]+(?:дни|дена)(?![а-яё])|работ-\\s*ни\\s+дни|раб\\.\\s*(?:дни|д\\.)|(?<![а-яё])р\\.\\s?д\\.?(?![а-яё])';
const DAY_ONE = 'работен[\\s-]+ден(?![а-яё])';
const DAYS_LOOSE = new RegExp(`(?<![\\d.,])${NOT_REF}(\\d{1,4})(?!\\d|[.,]\\d)(?:-т[еа](?![а-яё]))?(?:(?<=[(/]\\d{1,4})[)/])?(?:[${HS}]*[(/][а-яё,${HS}-]{1,60}[)/])?((?:[${HS}]+\\(?(?:[а-яё]{3,}|и)(?![а-яё-])){0,3})[${HS}]*\\(?(?:(${DAY_PLURAL})|(${DAY_ONE}))`, 'g');
const NOT_DAY = /(?<![а-яё])(?:всек[иа]|всяк[аоия]|час[а-яё]*|бригад[а-яё]*|лев[аи]?|евро|душ[аи]|човек[а]?|работни[кц][а-яё]*|смян[аи]|смени|пъти?)(?![а-яё])/;
// A unit written before its number: a label „Срок за монтаж (работни дни): 25“, „…, работни дни – 30“, „Стойност (евро без
// ДДС): 8 700,00“, „…, EUR: 8 700,00“ — open, never lost (sixth review). The value is the number right after the label, read
// whole — its thousands, its cents (eighth review wf_3c220bf8: „2 300,50 – 10 %“ lost its cents) — and refused only for what
// it is: a leading zero (a phone „0888 123 456“), a group after it (a phone), the start of clock hours („8 – 17 часа“, „8:00“
// — seventh review); a range of days after it („25 – 30“) comes open with its words (eighth review: it was dropped).
// (each word is taken whole — a word never splits into two, so a long word is read once)
const UNIT_AT = unit => `[(,](?:[${HS}]*[а-яё]+(?![а-яё])){0,2}[${HS}]*(?:${unit})(?:[${HS}]+[а-яё]+(?![а-яё])){0,3}\\)?[${HS}]*[:–—-][${HS}]*`;
// (clock hours in any spelling — „8 – 17 ч“, „8 – 17:30 ч.“, „8 – 17 h“ — and a phone in dashed groups „981-23-45“ are no
// count: ninth check wf_91008e5a-12b, only „ч.“ and „час“ were known)
const HOURS_AFTER = `(?![${HS}]*(?:[–—-][${HS}]*\\d{1,4}(?::\\d{2})?[${HS}]*)?(?:ч(?![а-яё])|час|h(?![a-z])|:\\d))(?![${HS}]*[–—-][${HS}]*\\d+[${HS}]*[–—-][${HS}]*\\d)`;
const LABEL_DAYS = new RegExp(`${UNIT_AT(`${DAY_PLURAL}|${DAY_ONE}`)}([1-9]\\d{0,3})(?!\\d|[.,:]\\d|[${HS}]\\d)${HOURS_AFTER}`, 'g');
const LABEL_MONEY = new RegExp(`${UNIT_AT(CUR)}(?!0\\d)${LNUM}(?!\\d|[${HS}.,']\\d)(?![${HS}]*%)`, 'gi');
const UNIT_DAYS = new RegExp(`${DAY_PLURAL}|${DAY_ONE}`), UNIT_MONEY = new RegExp(CUR, 'i');
const UNITS_DAYS = new RegExp(`${DAY_PLURAL}|${DAY_ONE}`, 'g'), UNITS_MONEY = new RegExp(CUR, 'gi');
// a bare number under a title: „25“, „(25)“, „25 дни“, „до 30“, „25 (двадесет и пет)“; „8 700,00“ — after a count only its
// days, never another unit („3 седмици“, „5 години“, „2 бригади“ — eighth review wf_3c220bf8: read as working days)
const BARE_DAYS = new RegExp(`^(?:[а-яё.]+\\s+){0,4}\\(?([1-9]\\d{0,3})\\)?(?:\\s*[(/][а-яё\\s,-]{1,60}[)/])?(?:\\s*(?:${DAY_PLURAL}|дни|дена))?$`);
const BARE_MONEY = new RegExp(`^${LNUM}$`);
// A value cell: one with a number that is no part of a title. A title's numbers are a date, a year, a percent, a unit's
// exponent or a code glued to its letters, a reference to a clause or another document („Срок по Договора от 01.10.2026 г.“,
// „Удължение за 2027 г.“, „ДДС 20%“, „К-во (м2)“, „по т. 4“, „Приложение 1“ — eighth review: one such digit made the whole
// header a data row); any other number makes the cell a value wherever it stands („максимум 30“, „не повече от 30“, „общо 25“,
// „+5“ — ninth check wf_91008e5a-12b: a value had to start the cell, and such a row became a header with every count below
// lost). A number read with its unit makes a value too. Known gap (tenth check wf_c42ccd55-de3, T3, todo in
// annex_reader_review10): a data cell that holds only a date, a percent or a year („01.02.2027“, „30%“) is no value, so its row
// of words can replace the header and the counts below it are lost.
// (each tried only where its number starts, and with no two runs of spaces in a row: linear in the cell)
const TITLE_NUMBERS = new RegExp([
  '(?<!\\d)\\d{1,2}[./]\\d{1,2}[./]\\d{2,4}',
  `(?<!\\d)\\d{4}[${HS}]*г\\.?(?![а-яё])`,
  `(?<![\\d.,])\\d+(?:[.,]\\d+)?[${HS}]*%`,
  '(?<=[а-яёa-z])\\d+',
  `(?<![а-яёa-z])(?:т|чл|ал|п|№|точка|член|алинея|раздел|приложение|анекс)\\.?[${HS}]*(?:№[${HS}]*)?\\d+(?:[./]\\d+)*\\.?`,
].join('|'), 'g');
const NUMW = '(?:и|нула|един|една|едно|два|две|три|четири|пет|шест|седем|осем|девет|десет|[а-я]+надесет|[а-я]+найсет|[а-я]+десет|[а-я]+йсет|сто|двеста|триста|[а-я]+стотин|хиляд[аи]|[а-я]+хиляди)';
const NUM_SAID = `((?:${NUMW}\\s+){0,6})`;   // the number in words before its digits, „двадесет и пет (25)“: the last group

// A number said twice — in digits and in words — is a known form only when both say the same (seventh review: „25 (тридесет и
// пет) работни дни“ was proposed as 25). Words that are no number at all („25 (календарни) дни“) say something else too.
const SAID = {
  нула: 0, един: 1, една: 1, едно: 1, два: 2, две: 2, три: 3, четири: 4, пет: 5, шест: 6, седем: 7, осем: 8, девет: 9, десет: 10,
  единадесет: 11, единайсет: 11, дванадесет: 12, дванайсет: 12, тринадесет: 13, тринайсет: 13, четиринадесет: 14, четиринайсет: 14,
  петнадесет: 15, петнайсет: 15, шестнадесет: 16, шестнайсет: 16, седемнадесет: 17, седемнайсет: 17, осемнадесет: 18, осемнайсет: 18,
  деветнадесет: 19, деветнайсет: 19, двадесет: 20, двайсет: 20, тридесет: 30, трийсет: 30, четиридесет: 40, четирийсет: 40,
  петдесет: 50, шестдесет: 60, седемдесет: 70, осемдесет: 80, деветдесет: 90, сто: 100, двеста: 200, триста: 300,
  четиристотин: 400, петстотин: 500, шестстотин: 600, седемстотин: 700, осемстотин: 800, деветстотин: 900,
};
function wordsValue(s) {
  let total = 0, cur = 0, any = false;
  for (const w of s.toLowerCase().split(/[\s,.;:()/–—-]+/).filter(Boolean)) {
    if (w === 'и') continue;
    if (Object.hasOwn(SAID, w)) { cur += SAID[w]; any = true; }
    else if (w === 'хиляда' || w === 'милион') { total += (cur || 1) * (w === 'хиляда' ? 1e3 : 1e6); cur = 0; any = true; }
    else if ((w === 'хиляди' || w === 'милиона') && cur) { total += cur * (w === 'хиляди' ? 1e3 : 1e6); cur = 0; }
    else return null;
  }
  return any ? total + cur : null;
}
// an amount in words: „осем хиляди и седемстотин евро“, „хиляда и петстотин евро и 50 евроцента“
function moneySaid(s) {
  const t = s.toLowerCase().split(/[\s,.;:()/–—-]+/).filter(Boolean), cur = t.indexOf('евро');
  const euros = wordsValue((cur < 0 ? t : t.slice(0, cur)).join(' '));
  const rest = cur < 0 ? [] : t.slice(cur + 1);
  if (euros == null || !rest.length) return euros;
  if (!/^(?:евро)?цент(?:а)?$/.test(rest.at(-1))) return null;
  const c = rest.slice(0, -1).filter(w => w !== 'и');
  const cents = c.length === 1 && /^\d{1,2}$/.test(c[0]) ? Number(c[0]) : wordsValue(c.join(' '));
  return cents == null || cents > 99 ? null : round2n(euros + cents / 100);
}
const agrees = (value, ...said) => said.every(s => !s?.trim() || wordsValue(s) === value);

// ---- The known forms (operator 10.12.2026) ----
// The terms a form names: one kind each. „Доставка“ or „производство“ alone is none — which contract field it is waits on the
// operator — so a number of it comes open.
const TERM_FORMS = [
  ['install_days', 'монтаж(?:а)?'],
  ['prod_delivery_days', '(?:производство(?:то)?|изработка(?:та)?)\\s+и\\s+доставка(?:та)?'],
];
const TERM = TERM_FORMS.map(([, re]) => `(${re})`).join('|');
const fieldOf = m => TERM_FORMS[m.slice(1, 1 + TERM_FORMS.length).findIndex(g => g !== undefined)][0];
const TERM_IN = new RegExp(`(?<![а-яё])(?:${TERM})(?![а-яё])`);   // a cell that names a term
// a clause of the contract: „по т. 4“, „по чл. 3, ал. 1 от Договора“, „по т. 4.2. от Договора“, „съгласно чл. 4“
const REF = '(?:по|съгласно)\\s+(?:чл|т)\\.\\s*\\d+(?:\\.\\d+)*\\.?(?:,?\\s*(?:ал|т)\\.\\s*\\d+(?:\\.\\d+)*\\.?)*(?:\\s+от\\s+(?:основния\\s+)?договора?)?';
const SUBJECT = `срок(?:ът|а)?\\s+за\\s+(?:${TERM})(?:\\s+${REF})?\\s+`;
// The words of a whole sentence before its one number, the number last (nothing after it but the full stop):
//  - „Срокът за ‹term› [по …] се променя / се изменя [и става] / става / е [на / до] N работни дни“;
//  - „… се удължава / се намалява до N работни дни“.
const DAY_FORMS = [
  new RegExp(`^${SUBJECT}(?:се\\s+(?:променя|изменя)(?:\\s+и\\s+става)?|става|е)\\s+(?:(?:на|до)\\s+)?${NUM_SAID}$`),
  new RegExp(`^${SUBJECT}се\\s+(?:удължава|намалява)\\s+до\\s+${NUM_SAID}$`),
];
// „… се променя / се изменя от N1 работни дни на N2 работни дни“ → N2; N1 is the old value of the same form
const DAY_FROM = new RegExp(`^${SUBJECT}се\\s+(?:променя|изменя)\\s+от\\s+${NUM_SAID}$`), DAY_TO = new RegExp(`^\\s+на\\s+${NUM_SAID}$`);
// a table row: one cell names one kind of term („Монтаж“, „Срок за монтаж“), one cell holds the number and nothing else; a
// row-number cell may stand first (only first: a bare number in another column is a value of its own — fifth review). Under a
// header, the number's column is headed as the term itself — „Срок“, „Нов срок (работни дни)“ — or not at all: a column of
// the extension, of the old term, of anything else is no known form (seventh review: „Удължение (работни дни)“ over „10
// работни дни“ was proposed as the new term).
const ROW_TERM = new RegExp(`^(?:срок(?:ът|а)?\\s+за\\s+)?(?:${TERM})$`), ROW_NO = /^\d{1,3}\.?$/, ROW_NUM = new RegExp(`^${NUM_SAID}$`);
const TERM_HEAD = /^(?:нов(?:ият|ия)?\s+)?срок(?:ът|а)?(?:\s+за\s+изпълнение)?(?:\s*[(,]\s*(?:в\s+)?работни\s+дни\)?)?$/;
// „(Общата) стойност(та) на / по договора става / се променя на / се изменя на / е X евро [(the amount in words)] без ДДС“
const MONEY_FORM = /^(?:общата\s+)?стойност(?:та)?\s+(?:на|по)\s+договора\s+(?:става|се\s+(?:променя|изменя)\s+на|е)\s+$/;
// (each character of the words in brackets is read one way only — a letter after „цент“ is a letter, not more of „цент“)
const MONEY_TAIL = /^\s*(?:\(((?:[а-яё,\s-]|\d{1,2}\s+(?:евро)?цент)*)\)\s*)?без\s+ддс\s*(?:[.;!?]\s*)?$/;
// a list item before the sentence: „1.“ „2)“ „а)“ „§ 1.“ „Чл. 1.“ „•“ „–“, and every mark the Word reader gives a symbol font
// („➢“ „■“ „✓“ — eighth review wf_3c220bf8: „• при …“ ran on, „➢ при …“ did not)
const LIST_MARK = new RegExp(`^(?:(?:§\\s*\\d+\\.?|чл\\.\\s*\\d+\\.?|\\d{1,2}(?:\\.\\d{1,2})*[.)]|[а-яa-z]\\)|[•▪◦*–—${SYMBOLS}-])\\s*)+`);
const BULLET = new RegExp(`^[•▪◦*–—${SYMBOLS}-]`);
const RUN_ON = /^[а-яё(]/;   // what cannot start a sentence of its own, after its mark: a small letter, a bracket
const END = /^\s*(?:[.;!?]\s*)?$/;   // what may stand after the number: the end of the sentence
const FORM_MAX = 400;                // a known form is one short sentence (or cell): a longer one is read as open, never matched
const CELL_CUT = new RegExp(`[\\t${SOFT_BREAK}]`);   // how the words show a cell or a break inside a line: „ | “
const ROW_CUT = new RegExp(`[\\t\\n${SOFT_BREAK}]`); // … and in a table, a row's end too

// The parts a form is read in. A line is a paragraph of the file. A tab splits a line into cells (a Word table row —
// server/docread.js). A sentence ends at „. ! ?“ — not before a small letter („т. 4.2. от Договора“), not after a clause
// reference, a title or a name that follows its abbreviation („т. 4“, „чл. 3, ал. 1“, „гр. София“, „раб. дни“); „г.“ after a
// year ends one only when a new sentence starts („2027 г. Срокът“). „;“ ends none: what follows it („; при лошо време – 30
// работни дни“) belongs to the sentence. Dates (01.12.2026) have no space after their dots.
// Lines that run on (fifth review wf_33b7c541; sixth review wf_7e15bec2): a scan keeps the lines of its page, so a sentence
// may go on on the next line. A line that ends in „,“ goes on; one that ends a clause („:“ „;“) or a whole sentence („. ! ?“,
// not a dot after an abbreviation) does not — the next line is a part of its own even with a small letter (a Word list item);
// an unfinished one goes on into what cannot start a sentence of its own: a small letter, a number, a bracket, a quote, also
// after a dash, a bullet or a list mark („– при лошо време“, „а) при неблагоприятни условия;“ — seventh review: a lettered
// condition under an unfinished term was read as a part of its own) — never into a capital (a title above its text, „•
// Срокът …“, „а) Срокът …“). A numbered item is an item of its own under a heading in capitals or after a finished line; after
// an open line of words it runs on — a title in words („Срокове за изпълнение“) cannot be told from a condition („В случай на
// неблагоприятни условия“), nor a dated line from a dated condition: its items come open (ninth check wf_91008e5a-12b: the
// eighth round took any line with no digit, or one ending in a year's „г.“, for a title and proposed a list under a condition;
// the cost is an open row, a wrong proposal is worse). A line that holds a known form and ends
// with no stop at all is no finished sentence when a line of text follows it that is no heading and no new intro („…:“):
// its form comes open whatever that line's case or mark (eighth review: Word numbers a list by itself and capitalises its
// items — „Срокът … до 40 работни дни⏎При неблагоприятни условия;“ was proposed). A table row whose term cell runs on into
// the next row is one term with more rows, when that row reaches past the term's column (a row of fewer cells is another
// table's) and its cell under the term names no term: a merged (empty) term cell or a qualifier that runs on („при лошо
// време“) joins whatever the row holds — a count in digits or in words, an amount, words only, nothing after it (seventh
// review); a cell in capitals („При неблагоприятни условия“ — Word capitalises a cell by itself) joins when the row holds a
// count, in the term's own column too (a full-width condition row: eighth review). The ninth check (wf_91008e5a-12b) found
// the eighth round had replaced the first reason with the second instead of adding it: a merged condition in words left the
// term proposed. A row of another activity („Доставка | 10 работни дни“) cannot be told from a qualifier by its words: it too
// keeps the term above open, never proposed (the cost is an open row, a wrong proposal is worse); only a row that names
// another term stands on its own. The term cell is the cell that names a term — an empty first column (Word's automatic
// numbering) or a group column is none. Known gap (tenth check wf_c42ccd55-de3, T2, todo in annex_reader_review10): a
// lettered row in capitals with no digit („а) При лошо време | срокът спира да тече“) is read from its capital and does not join. A table's last row runs on into a paragraph that cannot start a sentence of its own („при условие
// че …“, „– при …“; not „а) Срокът …“ — its mark is read first: eighth review). Their numbers come open, with the words of
// all the lines.
const REF_ABBR = new Set(['т', 'чл', 'ал', 'гр', 'бр', 'ул', 'вкл', 'напр', 'пр', 'др', 'стр', 'т.е', 'т.н', 'р', 'изр', 'раб', 'инж', 'арх', 'д-р']);
// a heading: a line in capitals that names no unit („АНЕКС № 1“, „II. СРОКОВЕ“) — a list under it is items of their own
const isHeading = t => /[А-ЯЁA-Z]/.test(t) && !/[а-яёa-z]/.test(t) && !UNIT_DAYS.test(t.toLowerCase()) && !UNIT_MONEY.test(t);
function lineEnd(t) {
  const m = t.match(/([.!?:;,])[\s"'“”»)\]–—-]*$/);
  if (!m) return 'open';
  if (m[1] === ',') return 'comma';
  if (m[1] !== '.') return m[1] === ':' || m[1] === ';' ? 'clause' : 'sentence';
  const word = t.slice(Math.max(0, m.index - 12), m.index).toLowerCase().match(/[^\s(„"“]*$/)[0];
  if (word === 'г') return 'year';   // a year's „г.“: the line runs on like an open one, but is no unfinished form
  return REF_ABBR.has(word) || /^[а-яёa-z]$/.test(word) ? 'open' : 'sentence';
}
const markOf = t => LIST_MARK.exec(t.slice(0, 40).toLowerCase())?.[0] ?? '';
function partsOf(text, low) {
  const units = [], lines = [];
  const unit = (s, e, line) => { const u = { s, e, line }; units.push(u); line.units.push(u); };
  let ls = 0;
  for (const lineText of text.split('\n')) {
    const line = { s: ls, e: ls + lineText.length, tabbed: lineText.includes('\t'), marked: lineText.includes(ANCHOR), cells: [], units: [] };
    lines.push(line);
    let cs = ls;
    for (const cellText of lineText.split('\t')) {
      const ce = cs + cellText.length;
      line.cells.push({ s: cs, e: ce });
      let us = cs;
      for (const b of low.slice(cs, ce).matchAll(/[.!?](?=\s)/g)) {
        const at = cs + b.index;
        if (b[0] === '.') {
          const next = text.slice(at + 1, ce).match(/^\s*(\S)/)?.[1] ?? '';
          if (/[а-яёa-z]/.test(next)) continue;
          const word = low.slice(Math.max(cs, at - 12), at).match(/[^\s(„"“]*$/)[0];
          if (word === 'г' ? !/[А-ЯЁA-Z]/.test(next) : REF_ABBR.has(word)) continue;
        }
        unit(us, at + 1, line);
        us = at + 1;
      }
      unit(us, ce, line);
      cs = ce + 1;
    }
    ls = line.e + 1;
  }
  const val = c => low.slice(c.s, c.e).trim(), join = (a, b) => { a.joinNext = b; b.joinPrev = a; };
  for (let i = 1; i < lines.length; i++) {
    const a = lines[i - 1], b = lines[i];
    if (a.tabbed && b.tabbed) {
      const t = a.termCol = a.joinPrev ? a.joinPrev.termCol : a.cells.findIndex(c => TERM_IN.test(val(c)));
      if (t < 0 || b.cells.length <= t + 1 || !b.cells.some(c => val(c))) continue;
      if (TERM_IN.test(val(b.cells[t]))) continue;
      const tc = text.slice(b.cells[t].s, b.cells[t].e).trim(), qualifier = !tc || RUN_ON.test(tc.slice(markOf(tc).length));
      if (qualifier || b.cells.slice(t).some(c => { const v = val(c); return /\d/.test(v) && !UNIT_MONEY.test(v); })) join(a, b);
    } else if (a.tabbed) {
      const bt = text.slice(b.s, b.e).trim();
      if (RUN_ON.test(bt.slice(markOf(bt).length))) join(a, b);
    } else if (!b.tabbed) {
      const at = text.slice(a.s, a.e).trim(), bt = text.slice(b.s, b.e).trim();
      if (!at || !bt) continue;
      const mark = markOf(bt);
      // after a bullet, a dash or a list mark, what follows decides: „– при лошо време“ goes on, „• Срокът за монтаж…“ is an
      // item; a numbered item after a finished line or under a heading („АНЕКС №1⏎а) срокът за … се изменя на 24 работни
      // дни;“) is a part of its own — a heading's other next lines still run on, its words with them; after a year's „г.“ an
      // item runs on as after any open line
      const end = lineEnd(at), rest = bt.slice(mark.length);
      a.unfinished = end === 'open' && !isHeading(at) && !isHeading(bt) && !/:\s*$/.test(bt);
      if (mark && !BULLET.test(mark) && ((end !== 'open' && end !== 'year') || isHeading(at))) continue;
      if (end === 'comma' || ((end === 'open' || end === 'year') && /^[а-яёa-z\d(„"«“'/[]/.test(rest))) join(a, b);
    }
  }
  return { units, lines };
}

/** The version an annex file is applied from: the newest version that carries a reading of its terms (a signed scan saved as
 *  the next version reads nothing and must not hide the reading before it — second review 10.12.2026, C6), else the current. */
export const annexVersion = (db, doc) => db.prepare("SELECT MAX(version) v FROM document_facts WHERE document_id = ? AND fact = 'annex_terms'").get(doc.id)?.v ?? doc.current_version;
/** The terms an annex text proposes: `{ install_days: 25, …, total_net, _src: { install_days: 'the words it was read from' },
 *  _open: [{ days | money, text }] }` — the open numbers have no term yet; null when the text has no number of days and no
 *  amount. A term is proposed only from a known form; one term read with two values comes open (a person decides).
 *  Решение 11.12.2026 „Само отворени числа“: no term named here reaches a person as a choice — the review window
 *  (web/src/pages/contract/annexReview.ts reviewRows) starts every row with no field; a known form only fills in the value. */
export function annexTerms(text) {
  const low = [...text].map(ch => { if (SYMBOL_MARK.test(ch)) return ' '; const l = ch.toLowerCase(); return l.length === 1 ? l : ch; }).join('');
  const { units, lines } = partsOf(text, low);
  const unitOf = at => { let lo = 0, hi = units.length - 1; while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (units[mid].s <= at) lo = mid; else hi = mid - 1; } return units[lo]; };
  const read = (re, kind, loose = false, src = low) => [...src.matchAll(re)].map(m => ({ kind, m, loose, at: m.index, to: m.index + m[0].length, unit: unitOf(m.index) }));
  const val = c => low.slice(c.s, c.e).trim();
  const isItem = (u, num) => { const m = ITEM_NO.exec(text.slice(u.s, Math.min(u.e, u.s + 24))); return !!m && u.s + m.indices[1][0] === num; };
  // The words a number was read from — its sentence, or its table row with the cells (and in a table the rows) shown „ | “ —
  // at most `max` characters, whole words at both ends of a cut (seventh review: a word was cut in half). The text is shown
  // once, in one pass — a run of spaces is a space, one that holds a cut „ | “ (empty cells between are none) — and each
  // number takes its piece of it (seventh review: every open row read and rewrote its own window).
  const shown = {};
  const shownOf = table => shown[table] ??= (() => {
    const cut = table ? ROW_CUT : CELL_CUT, pos = new Int32Array(text.length + 1), out = [];
    let len = 0;
    for (const m of text.matchAll(/\s+|\S+/g)) {
      const space = /\s/.test(m[0][0]), piece = space ? (cut.test(m[0]) ? ' | ' : ' ') : m[0];
      for (let i = 0; i < m[0].length; i++) pos[m.index + i] = space ? len : len + i;
      out.push(piece);
      len += piece.length;
    }
    pos[text.length] = len;
    return { str: out.join(''), pos };
  })();
  const words = (x, y, at, max = 300, table = false) => {
    const { str, pos } = shownOf(table), A = pos[at];
    let X = pos[x], Y = pos[y];
    if (Y - X > max) {
      const lo = X, hi = Y;
      X = Math.max(lo, A - Math.floor(max * 2 / 3)); Y = Math.min(hi, X + max);
      // a space is looked for inside the window only (eighth review wf_3c220bf8: a search to the text's end for every open row
      // of a text with no spaces read in quadratic time)
      if (X > lo && str[X - 1] !== ' ') { const k = str.slice(X, A).indexOf(' '); if (k >= 0) X += k + 1; }
      if (Y < hi && str[Y] !== ' ') { const k = str.slice(A + 1, Y).lastIndexOf(' '); if (k >= 0) Y = A + 1 + k; }
    }
    while (X < Y && (str[X] === ' ' || str[X] === '|')) X++;
    while (Y > X && (str[Y - 1] === ' ' || str[Y - 1] === '|')) Y--;
    return str.slice(X, Y);
  };
  // a title's words, once and short
  const clip = (c, max = 80) => {
    const s = text.slice(c.s, Math.min(c.e, c.s + 4 * max)).replace(/\s+/g, ' ').trim();
    if (s.length <= max) return s;
    const cut = s.slice(0, max - 1), sp = cut.lastIndexOf(' ');
    return (sp > max / 2 ? cut.slice(0, sp) : cut) + '…';
  };
  const days = read(DAYS, 'days').filter(d => !isItem(d.unit, d.at + d.m[0].indexOf(d.m[1]))), amounts = read(MONEY, 'money').filter(n => takesCurrency(low, n.m, n.m[2] ?? n.m[3] ?? n.m[4]));
  for (const d of days) d.value = Number(d.m[1]);
  for (const a of amounts) a.value = amountOf(a.m[1], a.m[2] ?? a.m[4]);
  // the loose readings, only where no form-ready one stands and no loose one before it; working days are read across the
  // line a sentence runs on to and the breaks inside a line (same length: the positions stay the text's)
  const covered = new Uint8Array(low.length), loose = [];
  for (const n of [...days, ...amounts]) covered.fill(1, n.at, n.to);
  const keep = (n, value) => { if (covered.subarray(n.at, n.to).includes(1)) return; n.value = value; covered.fill(1, n.at, n.to); loose.push(n); };
  const runOn = [];
  let from0 = 0;
  for (const L of lines) if (L.joinNext && !L.tabbed && !L.joinNext.tabbed) { runOn.push(low.slice(from0, L.e), ' '); from0 = L.e + 1; }
  runOn.push(low.slice(from0));
  const lowRunOn = runOn.join('').replaceAll(SOFT_BREAK, ' ');
  for (const n of read(DAYS_LOOSE, 'days', true, lowRunOn)) {
    const v = Number(n.m[1]);
    if (isItem(n.unit, n.at) || (n.m[4] && !(v % 10 === 1 && v % 100 !== 11 && !NOT_DAY.test(n.m[2])))) continue;
    keep(n, v);
  }
  for (const n of read(LABEL_DAYS, 'days', true)) keep(n, Number(n.m[1]));
  for (const n of read(MONEY_PRE, 'money', true)) keep(n, amountOf(n.m[1], n.m[2]));
  for (const n of read(MONEY_LOOSE, 'money', true)) if (takesCurrency(low, n.m, n.m[2] ?? n.m[3])) keep(n, round2n(amountOf(n.m[1], n.m[2]) * (SCALE[n.m[4]] ?? 1)));
  for (const n of read(LABEL_MONEY, 'money', true)) keep(n, amountOf(n.m[1], n.m[2]));
  // A unit written in a title cell reads the bare numbers it stands over (a header row) or beside (a row's own label cell):
  // „Срок (работни дни)“ over „25“, „Срок за монтаж (работни дни) | 25“ — open, never lost (sixth and seventh reviews). Each
  // cell is decided by itself (eighth review wf_3c220bf8: „no digit in the whole row“ made a header with „м2“, „20%“, a year, a
  // date or „Приложение 1“ a data row — its column titles were lost, the extension column proposed as the new term). A value
  // cell holds a number that is no title's (TITLE_NUMBERS) or one read with its unit; a row with one is a data row. A merged
  // title (Word's gridSpan leaves its other columns empty) titles every column it spans: an empty header cell takes the title
  // on its left (ninth check: the second column under „Срок (работни дни)“ — the annex's new term — was no row; a number
  // read under an empty column it does not title comes open, never proposed). A title is no value: its
  // unit closes it — at its end („Срок за монтаж, работни дни“), in its last brackets („Стойност (евро без ДДС)“, „Ед. цена
  // (евро/м2)“) or after its last comma („…, евро без ДДС“) — and the last unit decides its kind; a unit inside a description
  // („Доставка на PVC евро прозорци“) labels nothing, a bare unit („евро“) titles nothing (seventh review: „Валута | евро“); in a
  // header row a unit titles its column wherever it stands („Срок (работни дни) съгласно графика“). A column the header titles
  // keeps its title; a row's own label reads only the columns the header leaves untitled. A row of words only is a new header
  // when a unit closes one of its titles, or it names two columns or more from its first one and no term („Позиция |
  // Количество“); any other („Производство и доставка | без промяна“, „Етап II – изпълнение“, a sub-header under a merged
  // title) keeps the header above it (eighth review: it replaced it, and the counts below were lost). The columns' numbers („1
  // 2 3 4 5 6“) are no row. Each row is read over its own cells only, and a title's words are cut short once (seventh review: a
  // wide header was walked for every row, a long one copied into every row).
  const isValue = (c, v) => /\d/.test(v.replace(TITLE_NUMBERS, ' ')) || covered.subarray(c.s, c.e).includes(1);
  const titleOf = (c, v) => {
    if (isValue(c, v)) return null;
    let last = null;
    for (const [kind, re] of [['days', UNITS_DAYS], ['money', UNITS_MONEY]]) {
      for (const m of v.matchAll(re)) if (!last || m.index > last.at) last = { kind, at: m.index, end: m.index + m[0].length };
    }
    if (!last || !/[а-яёa-z]/.test(v.replace(UNITS_DAYS, ' ').replace(UNITS_MONEY, ' '))) return null;
    const open = v.lastIndexOf('('), comma = v.lastIndexOf(',');
    const closes = /^[\s).:]*$/.test(v.slice(last.end)) ||
      (open >= 0 && open < last.at && /^\([^()]*\)[\s.:]*$/.test(v.slice(open))) ||
      (comma >= 0 && comma < last.at && !/[()]/.test(v.slice(comma)) && v.slice(comma + 1).trim().split(/\s+/).length <= 3);
    return { kind: last.kind, text: clip(c), closes };
  };
  let heads = null, headLine = null;
  for (const line of lines) {
    if (!line.tabbed) { heads = headLine = null; continue; }
    const vals = line.cells.map(val);
    if (!vals.some((v, k) => v && isValue(line.cells[k], v))) {
      const titles = new Map();
      vals.forEach((v, k) => { const t = v && titleOf(line.cells[k], v); if (t) titles.set(k, t); });
      if (!heads || [...titles.values()].some(t => t.closes) || (vals.filter(Boolean).length >= 2 && vals[0] && !vals.some(v => TERM_IN.test(v)))) {
        let left = null;
        vals.forEach((v, k) => { if (v) left = titles.get(k) ?? null; else if (left) titles.set(k, left); });
        headLine = line; heads = titles;
      }
      continue;
    }
    line.head = headLine;
    const nums = vals.filter(Boolean);
    if (nums.length >= 3 && nums.every((v, k) => v === String(k + 1))) continue;
    let label = null;
    vals.forEach((v, k) => {
      if (!v) return;
      const head = heads?.get(k), t = !head && titleOf(line.cells[k], v);
      if (t) { if (t.closes) label = t; return; }
      const h = head ?? label, m = h && v.match(h.kind === 'days' ? BARE_DAYS : BARE_MONEY);
      if (!m) return;
      const c = line.cells[k], at = c.s + low.slice(c.s, c.e).indexOf(v), n = { kind: h.kind, m, loose: true, at, to: at + v.length, unit: unitOf(at) };
      if (head) n.prefix = head.text;
      keep(n, h.kind === 'days' ? Number(m[1]) : amountOf(m[1], m[2]));
    });
  }
  // a number's words reach as far as its sentence (or merged cell) runs on — back and forth over the lines, within the bound
  // and at most a dozen lines each way (seventh review: a chain of short lines was walked for every number on it)
  const from = v => v.line.tabbed ? v.line.s : v.s, till = v => v.line.tabbed ? v.line.e : v.e;
  // A number read under a header shows the header's title before its words (eighth review: only its own row was shown — the
  // rows run on with it were not).
  const wordsOf = n => {
    let b = n.unit, e = unitOf(Math.max(n.at, n.to - 1));
    for (let k = 0; k < 12 && b.line.joinPrev && (b.line.tabbed || b === b.line.units[0]) && from(b) > n.at - 300; k++) b = b.line.joinPrev.units.at(-1);
    for (let k = 0; k < 12 && e.line.joinNext && (e.line.tabbed || e === e.line.units.at(-1)) && till(e) < n.at + 300; k++) e = e.line.joinNext.units[0];
    const table = b.line.tabbed || e.line.tabbed;
    return n.prefix ? `${n.prefix}: ${words(from(b), till(e), n.at, 298 - n.prefix.length, table)}` : words(from(b), till(e), n.at, 300, table);
  };
  const runsOn = u => { const L = u.line; return L.tabbed ? !!(L.joinPrev || L.joinNext) : (L.joinPrev && u === L.units[0]) || (L.joinNext && u === L.units.at(-1)); };
  const props = [], done = new Set();
  const propose = (n, key) => { props.push({ key, value: n.value, text: wordsOf(n), at: n.at }); done.add(n); };
  // a table row of one term and one number, under no header or under the term's own — a header of the row's own columns,
  // the number's titled as the term itself (eighth review wf_3c220bf8: under a header of other columns the title above the
  // number was another column's); a line that anchors a text box is no known form — the box may qualify it (eighth review)
  const marked = L => L.marked;   // once per line, in partsOf (a line of many cells is looked at once, not once a cell)
  const dayLine = new Map(), busyLine = new Set([...amounts, ...loose].map(n => n.unit.line));
  for (const d of days) (dayLine.get(d.unit.line) || dayLine.set(d.unit.line, []).get(d.unit.line)).push(d);
  for (const line of lines) {
    const inLine = dayLine.get(line);
    if (!line.tabbed || inLine?.length !== 1 || busyLine.has(line) || line.joinPrev || line.joinNext || marked(line)) continue;
    const d = inLine[0], cells = line.cells.filter((c, k) => val(c) && !(k === 0 && ROW_NO.test(val(c))));
    if (cells.length !== 2 || !(cells[1].s <= d.at && d.to <= cells[1].e) || cells[1].e - cells[1].s > FORM_MAX) continue;
    if (line.head && (line.head.cells.length !== line.cells.length || !TERM_HEAD.test(val(line.head.cells[line.cells.indexOf(cells[1])])))) continue;
    const term = val(cells[0]).match(ROW_TERM), said = low.slice(cells[1].s, d.at).trimStart().match(ROW_NUM);
    if (term && said && END.test(low.slice(d.to, cells[1].e)) && agrees(d.value, said[1], d.m[2])) propose(d, fieldOf(term));
  }
  // a sentence in a known form — never one with a number read loosely, a number running past its line, a line running on, a
  // line that anchors a text box, or the last sentence of a line left unfinished before a line of text (eighth review)
  const byUnit = new Map();
  for (const n of [...days, ...amounts, ...loose]) if (!done.has(n)) (byUnit.get(n.unit) || byUnit.set(n.unit, []).get(n.unit)).push(n);
  for (const [u, ns] of byUnit) {
    if (u.e - u.s > FORM_MAX || ns.some(n => n.to > u.e || n.loose) || runsOn(u) || marked(u.line) || (u.line.unfinished && u === u.line.units.at(-1))) continue;
    ns.sort((p, q) => p.at - q.at);
    const head = n => low.slice(u.s, n.at).trimStart().replace(LIST_MARK, ''), last = ns.at(-1), tail = low.slice(last.to, u.e);
    if (ns.length === 1 && last.kind === 'days' && END.test(tail)) {
      const f = DAY_FORMS.map(re => head(last).match(re)).find(Boolean);
      if (f && agrees(last.value, f.at(-1), last.m[2])) propose(last, fieldOf(f));
    } else if (ns.length === 2 && ns.every(n => n.kind === 'days') && END.test(tail)) {
      const f = head(ns[0]).match(DAY_FROM), to = low.slice(ns[0].to, last.at).match(DAY_TO);
      if (f && to && agrees(ns[0].value, f.at(-1), ns[0].m[2]) && agrees(last.value, to[1], last.m[2])) { propose(last, fieldOf(f)); done.add(ns[0]); }   // N1: the old value
    } else if (ns.length === 1 && last.kind === 'money' && !last.m[5] && MONEY_FORM.test(head(last))) {
      const t = tail.match(MONEY_TAIL);
      if (t && (!t[1]?.trim() || moneySaid(t[1]) === last.value)) propose(last, 'total_net');
    }
  }
  const out = {}, src = {}, open = [];
  const byKey = {};
  for (const p of props) (byKey[p.key] ||= []).push(p);
  for (const [k, list] of Object.entries(byKey)) {
    if (new Set(list.map(p => p.value)).size === 1) { out[k] = list[0].value; src[k] = list[0].text; }
    else for (const p of list) open.push({ [k === 'total_net' ? 'money' : 'days']: p.value, text: p.text, at: p.at });   // one term, two values
  }
  for (const n of [...days, ...amounts, ...loose]) if (!done.has(n)) open.push({ [n.kind]: n.value, text: wordsOf(n), at: n.at });
  if (!Object.keys(out).length && !open.length) return null;
  const res = { ...out };
  if (Object.keys(src).length) res._src = src;
  if (open.length) res._open = open.sort((p, q) => p.at - q.at).map(({ at, ...o }) => o);
  return res;
}
/** Section А .docx reading: at most one primary fact per file — its kind by content, the first date in it;
 *  an annex instead yields one annex_terms fact with the JSON of the terms it carries.
 *  Returns 'proposed' when rows were written, 'manual' when a person must type the date, undefined for Section Б. */
// The kind chosen at upload decides what a Section А file is read for (second review 10.12.2026, C7 — the identity and the
// signing evidence already go by it): a contract its signing date, a ППП its date, a readiness letter its date, an annex its
// terms; an appendix carries none. A file of no Section А kind (older uploads, „Документ“) is read by its own words.
const KIND_FACT = { contract: 'signed_date', act: 'ppp_date', readiness_letter: 'readiness_date', annex: 'annex_terms', appendix: null };
// C34-80: Sections А and Б hold Word and PDF only
const SECTION_FILE = /\.(docx?|pdf)$/i;
const SECTION_FILE_MSG = 'В Секция А и Секция Б се качват само Word (.doc, .docx) и PDF (.pdf)';
/** C1-17, C34-82: the contract's subject as its text states it — the clause after „Предмет на договора“ (its heading) or
 *  „Чл. 1“, to the end of its first sentence, at most 300 characters. A person confirms or corrects it; nothing found,
 *  nothing offered. */
export function subjectOf(text) {
  const flat = String(text || '').replace(/\s+/g, ' ');
  const m = /предмет на договора\s*[:.\-–—]?\s*/i.exec(flat) || /чл\.\s*1\.?\s*/i.exec(flat);
  if (!m) return null;
  const rest = flat.slice(m.index + m[0].length).replace(/^чл\.\s*1\.?\s*/i, '').replace(/^\(1\)\s*/, '');
  const end = rest.search(/[.;](\s|$)/);
  const value = (end > 0 ? rest.slice(0, end) : rest).trim().slice(0, 300);
  if (value.length < 10) return null;
  return { value, snippet: flat.slice(Math.max(0, m.index), m.index + m[0].length + value.length + 1).slice(0, 400) };
}
// A reading runs on the server's own thread, inside the upload. An annex longer than any annex (READ_MAX characters), or a
// reading with more open numbers than a person goes through (OPEN_MAX), is read by a person — never held, never cut short
// (seventh review wf_5f362733: tens of thousands of open rows held the server and, stored, filled its heap). Any other kind
// is read for its kind and its first date from its head.
const READ_MAX = 200000, OPEN_MAX = 1000;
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
  // an annex by any of its words in its head (as the seventh round: ninth check wf_91008e5a-12b — see factKindOf)
  const isAnnex = stated ? stated === 'annex_terms' : text.slice(0, 400).toLowerCase().includes('анекс');
  if (isAnnex) {
    const terms = text.length > READ_MAX ? null : annexTerms(text);
    if (!terms || (terms._open?.length ?? 0) > OPEN_MAX) return 'manual';
    ins('annex_terms', JSON.stringify(terms), text.slice(0, 1000).replace(/\s+/g, ' ').slice(0, 200));
    return 'proposed';
  }
  const head = text.slice(0, READ_MAX), kind = stated ?? factKindOf(head), date = firstDate(head);
  // C1-17: a contract also offers its subject (Глава I / Чл. 1 „Предмет на договора“) — confirmed or corrected by a person
  const subject = kind === 'signed_date' ? subjectOf(head) : null;
  if (subject) ins('subject_text', subject.value, subject.snippet);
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
    if ((req.body?.section === 'A' || req.body?.section === 'B') && !SECTION_FILE.test(String(req.file.originalname || ''))) throw bad(SECTION_FILE_MSG);
    const title = reqStr(req.body?.title || req.file.originalname, 'Заглавие');
    const category = DOC_CATEGORIES.includes(req.body?.category) ? req.body.category : 'document';
    const section = req.body?.section === 'A' ? 'A' : (req.body?.section === 'B' ? 'B' : null);
    const entityType = req.body?.entity_type || null;
    const entityId = req.body?.entity_id ? Number(req.body.entity_id) : null;
    if (entityType != null || entityId != null) {
      const table = DOC_ENTITIES[entityType];
      if (!table || entityId == null || !db.prepare(`SELECT id FROM ${table} WHERE id = ?`).get(entityId)) throw bad('Невалидна връзка към обект');
    }
    // L2-84 (Указания „Логистика“): a signed ППП uploaded to a delivery closes it — its date is the real arrival. Logistics' act,
    // checked before the file is stored; the delivery moves through its one write path (editDelivery) in the same transaction
    const pppDelivery = entityType === 'delivery' && category === 'act';
    const pppDate = pppDelivery ? reqDate(req.body?.ppp_date, 'Дата на ППП') : null;
    if (pppDelivery) {
      need(req.user, 'logistics', 'write');
      const dl = db.prepare('SELECT project_id, status FROM deliveries WHERE id = ?').get(entityId);
      if (dl.project_id !== pid) throw bad('Доставката е за друг обект');
      if (!['in_transit', 'delivered'].includes(dl.status)) throw bad('ППП се качва за доставка, която е на път');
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
        if (pppDelivery) editorOf(db, 'delivery').fn(req.user, entityId, { delivered_on: pppDate });
        emit(db, req.user, { type: 'document.uploaded', origin: 'brigade', project_id: pid, entity_type: 'document', entity_id: did,
          dedupe_key: `document.uploaded:${did}`, next: { title, category }, affected: ['technical', 'brigadier'] });
        const reading = readProposal(db, req.user, db.prepare('SELECT * FROM documents WHERE id = ?').get(did), 1, read?.text, read?.method);
        return { ...db.prepare(`${docView} WHERE d.id = ?`).get(did), versions: docVersions(did), ...(reading ? { reading, reading_method: read?.method || null } : {}) };
      });
    } catch (e) { try { fs.unlinkSync(path.join(FILES_DIR, stored)); } catch {} throw e; }
  }));
  /** Next version of an existing document (the caller has checked rights and the file). */
  async function addVersion(req, doc) {
    if ((doc.section === 'A' || doc.section === 'B') && !SECTION_FILE.test(String(req.file.originalname || ''))) throw bad(SECTION_FILE_MSG);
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
  const signingEvidence = (d, { evidenceOnly = false } = {}) => {
    if (!d || d.section !== 'A' || d.entity_type !== 'contract' || d.entity_id == null || d.category !== 'contract') throw bad('Датата на сключване и подписите на двете страни се вземат само от файл „Договор“ в Секция А');
    // C34-46: after signing a new contract file is not signing evidence by itself (only the confirm/correct paths below,
    // which write the date with its trace — C1-34)
    if (!evidenceOnly && db.prepare('SELECT status FROM contracts WHERE id = ?').get(d.entity_id)?.status === 'signed') throw bad('Договорът е подписан — датата на подписване вече не се променя от файл');
  };
  // decision 9 (L2-85): a contract ППП names the deliveries it closes — Contracts picks them from the trips on the road of the
  // same project; each is delivered on the ППП date through the delivery's one write path. Nothing is closed by guess.
  const closeDeliveries = (req, projectId, ids, value) => {
    if (ids == null) return [];
    if (!Array.isArray(ids)) throw bad('Изберете доставките, които ППП приключва');
    const edit = editorOf(db, 'delivery');
    return ids.map(Number).map(id => {
      const dl = db.prepare('SELECT * FROM deliveries WHERE id = ?').get(id);
      if (!dl || dl.project_id !== projectId) throw bad('Доставката не е от този обект');
      if (dl.status !== 'in_transit') throw bad(`Доставката ${dl.code} не е на път`);
      return edit.fn(req.user, id, { delivered_on: value });
    });
  };
  // the signing date moves Ден 0 of a contract with no advance: like every other change of Ден 0 it is refused when it
  // inverts the montage window or makes an inversion worse (montageInversion, the contract route's rule)
  const writeSignedOn = (cid, value) => {
    const windowOf = () => { const c = db.prepare('SELECT * FROM contracts WHERE id = ?').get(cid); return c ? montageInversion(termsFor(db, c)) : 0; };
    const before = windowOf();
    updateRow(db, 'contracts', cid, { signed_on: value });
    if (windowOf() > before) throw bad('С тази дата на сключване краят на монтажа идва преди началото му — първо махнете ръчния срок за монтаж');
  };
  const decideFact = (req, status) => {
    need(req.user, 'contracts', 'write');
    const f = db.prepare('SELECT * FROM document_facts WHERE id = ?').get(Number(req.params.id));
    if (!f) throw new HttpError(404, 'Няма такъв факт');
    const pid = factProject(f.id);
    if (pid != null && !canSeeProject(db, req.user, pid)) throw new HttpError(403, 'Нямате достъп до този обект');
    if (f.status !== 'proposed') throw bad('Фактът вече е решен — нова версия или ръчна дата предлага наново');
    const value = status === 'confirmed' && req.body?.value != null ? String(req.body.value).trim().slice(0, 500) : f.value;
    const isText = f.fact === 'subject_text';
    if (status === 'confirmed' && isText && !value) throw bad('Въведете предмета на договора');
    if (status === 'confirmed' && !isText && !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw bad('Невалидна дата');
    // a date read from paper may not exist (31.02): confirmed, it would date the contract with no day (review wf_406a3f68)
    if (status === 'confirmed' && !isText && !calendarDay(value)) throw bad('Такава дата няма в календара');
    if (status === 'confirmed' && f.fact === 'signed_date') signingEvidence(db.prepare('SELECT * FROM documents WHERE id = ?').get(f.document_id), { evidenceOnly: true });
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
    // C1-17: the confirmed subject is the contract's short description (card 3 and zone 2)
    if (status === 'confirmed' && isText && f.entity_type === 'contract') {
      const c = db.prepare('SELECT subject_text FROM contracts WHERE id = ?').get(f.entity_id);
      updateRow(db, 'contracts', f.entity_id, { subject_text: value });
      record(db, req.user, { type: 'contract.updated', project_id: pid, entity_type: 'contract', entity_id: f.entity_id, action: 'update', before: { subject_text: c?.subject_text ?? null },
        after: { subject_text: value, source: 'документ в Секция А' }, module: 'contracts' });
    }
    // C1-34 / decision 18: the confirmed date of the contract file is the signing date — before signing it dates the
    // contract, after signing it corrects it with a trace (the old date, who, when; Zone 2 shows it). With an advance the
    // term runs from the advance, so only the advance due date moves; without one Ден 0 moves with it.
    if (status === 'confirmed' && f.fact === 'signed_date' && f.entity_type === 'contract' && db.prepare('SELECT signed_on FROM contracts WHERE id = ?').get(f.entity_id)?.signed_on !== value) {
      const c = db.prepare('SELECT signed_on FROM contracts WHERE id = ?').get(f.entity_id);
      writeSignedOn(f.entity_id, value);
      record(db, req.user, { type: 'contract.updated', project_id: pid, entity_type: 'contract', entity_id: f.entity_id, action: 'update', before: { signed_on: c?.signed_on }, after: { signed_on: value, source: 'документ в Секция А' }, module: 'contracts' });
    }
    if (status === 'confirmed' && f.fact === 'ppp_date' && f.entity_type === 'contract') closeDeliveries(req, pid, req.body?.delivery_ids, value);
    record(db, req.user, { type: status === 'confirmed' ? 'document.fact_confirmed' : 'document.fact_rejected', project_id: pid, entity_type: 'document', entity_id: f.document_id, action: `fact_${status}`, after: { fact: f.fact, value }, module: 'contracts' });
    return db.prepare('SELECT * FROM document_facts WHERE id = ?').get(f.id);
  };
  // C34-83: the real delivery date stands on the ППП file in Section А — read and confirmed, or typed by a person when the
  // reading found none; one date per file version, corrected in place. The contract calendar's header reads the latest one.
  const pppFact = (req, d) => {
    if (d.section !== 'A' || d.category !== 'act' || d.entity_type !== 'contract' || d.entity_id == null) throw bad('Датата на реалната доставка се взема само от ППП (приемо-предавателен протокол) в Секция А');
    const value = String(req.body?.value || '').trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || !calendarDay(value)) throw bad('Невалидна дата');
    const prev = db.prepare("SELECT * FROM document_facts WHERE document_id = ? AND version = ? AND fact = 'ppp_date' AND status = 'confirmed' ORDER BY id DESC").get(d.id, d.current_version);
    let fid;
    if (prev) { db.prepare("UPDATE document_facts SET value = ?, decided_by = ?, decided_at = datetime('now') WHERE id = ?").run(value, req.user.id, prev.id); fid = prev.id; }
    else fid = Number(db.prepare(`INSERT INTO document_facts (document_id, version, entity_type, entity_id, fact, value, snippet, status, decided_by, decided_at) VALUES (?,?,?,?,?,?,?, 'confirmed', ?, datetime('now'))`)
      .run(d.id, d.current_version, 'contract', d.entity_id, 'ppp_date', value, 'въведено ръчно', req.user.id).lastInsertRowid);
    record(db, req.user, { type: 'document.fact_confirmed', project_id: d.project_id, entity_type: 'document', entity_id: d.id, action: 'fact_confirmed',
      before: prev ? { ppp_date: prev.value } : null, after: { fact: 'ppp_date', value }, module: 'contracts' });
    closeDeliveries(req, d.project_id, req.body?.delivery_ids, value);
    return db.prepare('SELECT * FROM document_facts WHERE id = ?').get(fid);
  };
  app.post('/api/document-facts/:id/confirm', h(req => tx(db, () => decideFact(req, 'confirmed'))));
  app.post('/api/document-facts/:id/reject', h(req => tx(db, () => decideFact(req, 'rejected'))));
  app.post('/api/documents/:id/facts', h(req => tx(db, () => {
    need(req.user, 'contracts', 'write');
    const d = db.prepare('SELECT * FROM documents WHERE id = ?').get(Number(req.params.id));
    if (!d) throw new HttpError(404, 'Няма такъв документ');
    if (d.project_id != null && !canSeeProject(db, req.user, d.project_id)) throw new HttpError(403, 'Нямате достъп до този обект');
    if (req.body?.fact === 'ppp_date') return pppFact(req, d);
    // the contract's signing date comes from the contract file only: on an annex or an appendix it rewrote contracts.signed_on
    signingEvidence(d, { evidenceOnly: true });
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
    if (!calendarDay(value)) throw bad('Такава дата няма в календара');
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
    // C1-34 / decision 18: the file's date (typed or corrected) is the signing date, on a signed contract too — with its trace
    if (c?.signed_on !== value) writeSignedOn(d.entity_id, value);
    if (c?.signed_on !== value) record(db, req.user, { type: 'contract.updated', project_id: d.project_id, entity_type: 'contract', entity_id: d.entity_id, action: 'update', before: { signed_on: c?.signed_on }, after: { signed_on: value, source: 'документ в Секция А' }, module: 'contracts' });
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

// The ninth check of the annex reader (wf_91008e5a-12b, 11.12.2026) — a review of the eighth round, each finding reproduced by
// a second agent (26 confirmed, 1 refuted). Eleven of them were regressions of the eighth round itself; they are fixed here
// for the inputs pinned below. The tenth check (annex_reader_review10) found two of these fixes narrower than their class (a
// lettered condition row in capitals; a data row whose only number is a date or a percent). The fifteen older gaps the ninth
// check found are listed in CHANGELOG.md, not fixed: they wait on the operator's decision about the reader's approach.
//  - a table row joined the term row above it only when a later cell held a count in digits: a merged term cell over a
//    condition in words, a count in words or a full-width condition row left the conditional term proposed;
//  - a value cell had to start with its number: „максимум 30“, „не повече от 30“, „общо 25“ made the row a header and the
//    counts below were lost;
//  - a line with no digit was taken for a title, so a numbered list under a condition line was proposed;
//  - the kind of a document by its first title line: a contract with „готовност“ in a clause was read as a readiness letter,
//    an act with a modifier before its noun as a contract, and a letter's first date became a confirmable readiness date;
//  - a merged title titled only its first column; a text box's table ran on from the body's last table; clock hours and a
//    phone after a days label were read as working days.
import test from 'node:test';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import { start, seedOffer } from './helpers.mjs';
import { annexTerms, factKindOf } from '../server/routes_brigade.js';
import { readDocumentText } from '../server/docread.js';

const seen = r => { if (!r) return r; const { _src, _open, ...terms } = r; return _open ? { ...terms, _open: _open.map(o => o.days ?? `€${o.money}`) } : terms; };
const check = cases => { for (const [text, want] of cases) assert.deepEqual(seen(annexTerms(text)), want, text); };

const NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:wps="http://schemas.microsoft.com/office/word/2010/wordprocessingShape"';
const HEAD = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document ${NS}><w:body>`, TAIL = '</w:body></w:document>';
const zip = async documentXml => {
  const z = new JSZip();
  z.file('word/document.xml', documentXml);
  return z.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
};
const read = async body => (await readDocumentText(await zip(HEAD + body + TAIL), 'aneks.docx', ''))?.text ?? null;
const r = t => `<w:r><w:t xml:space="preserve">${t}</w:t></w:r>`, p = (...runs) => `<w:p>${runs.join('')}</w:p>`;
const cell = (...ps) => `<w:tc>${ps.join('')}</w:tc>`, row = (...cs) => `<w:tr>${cs.join('')}</w:tr>`, tbl = (...rs) => `<w:tbl>${rs.join('')}</w:tbl>`;
const c = t => cell(p(r(t)));
const span = (n, ...ps) => `<w:tc><w:tcPr><w:gridSpan w:val="${n}"/></w:tcPr>${ps.join('')}</w:tc>`;
const vm = (...ps) => `<w:tc><w:tcPr><w:vMerge w:val="restart"/></w:tcPr>${ps.join('')}</w:tc>`;
const vc = () => '<w:tc><w:tcPr><w:vMerge/></w:tcPr><w:p/></w:tc>';
const drawn = (kind, ...ps) => `<w:r><mc:AlternateContent><mc:Choice Requires="wps"><w:drawing><wp:${kind}><wps:txbx><w:txbxContent>${ps.join('')}</w:txbxContent></wps:txbx></wp:${kind}></w:drawing></mc:Choice><mc:Fallback><w:pict><v:shape><v:textbox><w:txbxContent>${ps.join('')}</w:txbxContent></v:textbox></v:shape></w:pict></mc:Fallback></mc:AlternateContent></w:r>`;
const box = (...ps) => drawn('anchor', ...ps);

test('a row under a term row runs on with it whatever its cells hold — words, a count in words, no count, an amount', async () => {
  const head = 'АНЕКС № 1\nСроковете по Договора се изменят, както следва:\nДейност\tСрок\nМонтаж\t25 работни дни\n';
  check([
    [head + '\tпри благоприятни метеорологични условия', { _open: [25] }],
    [head + '\tпри лошо време – до четиридесет работни дни', { _open: [25] }],
    ['АНЕКС № 1\nМонтаж\t25 работни дни\nпри лошо време\tтридесет работни дни', { _open: [25] }],
    ['АНЕКС № 1\nДейност\tСрок\nМонтаж\t25 работни дни\nпри неблагоприятни метеорологични условия\tсрокът спира да тече', { _open: [25] }],
    ['АНЕКС № 1\nМонтаж\t25 работни дни\nпри лошо време\t40 работни дни, неустойка 50 евро', { _open: [25, 40, '€50'] }],
    ['АНЕКС № 1\nМонтаж\t25 работни дни\n\tтридесет работни дни\nпри условие че материалите са доставени.', { _open: [25] }],
    // a full-width condition row (one merged cell): its count stands in the term's own column
    [head + 'при неблагоприятни метеорологични условия – 40 работни дни\t', { _open: [25, 40] }],
    // a row that names another term still stands on its own
    ['АНЕКС № 1\nДейност\tСрок\nМонтаж\t25 работни дни\nПроизводство и доставка\t30 работни дни', { install_days: 25, prod_delivery_days: 30 }],
  ]);
  // the same through Word: a vertically merged term cell over its condition
  const text = await read(p(r('АНЕКС № 1')) + p(r('Сроковете по чл. 4 от Договора се изменят, както следва:')) +
    tbl(row(c('Дейност'), c('Срок')), row(vm(p(r('Монтаж'))), c('25 работни дни')), row(vc(), c('при неблагоприятни метеорологични условия – тридесет работни дни'))) +
    p(r('Всички останали условия остават непроменени.')));
  assert.deepEqual(seen(annexTerms(text)), { _open: [25] });
});

test('a value cell is any cell with a number that is no part of a title — a date, a year, a percent, a unit, a reference', () => check([
  ['АНЕКС № 1\nСроковете по Договора се изменят, както следва:\nДейност\tСрок (работни дни)\nДоставка\tмаксимум 30\nМонтаж\t25', { _open: [30, 25] }],
  ['АНЕКС № 1\nСроковете по Договора се изменят, както следва:\nДейност\tСрок (работни дни)\nМонтаж\tне повече от 30\nПроизводство и доставка\t25', { _open: [30, 25] }],
  ['АНЕКС № 1\nДейност\tСрок (работни дни)\nДоставка\tприбл. 30\nМонтаж\tобщо 25', { _open: [30, 25] }],
  ['АНЕКС № 1\nСроковете по Договора се изменят, както следва:\nДейност\tУдължение (работни дни)\nДоставка\t+5\nМонтаж\t10', { _open: [10] }],
  ['АНЕКС № 1\nПоказател\tСтойност (евро)\nНамаление\t-1 200,00\nНова обща стойност\t7 500,00', { _open: ['€7500'] }],
]));

// Only the first item: an item after „…;“ is still a part of its own, as in the seventh round — the condition over a whole list
// is the older gap the ninth check called sentences-3 (an open line looks at its next line only), listed in CHANGELOG.md.
test('a numbered list under an open line of words runs on from it: a condition cannot be told from a title', () => {
  for (const marks of [['1. ', '2. '], ['а) ', 'б) ']]) {
    const got = seen(annexTerms(`АНЕКС № 1\nВ случай на неблагоприятни метеорологични условия\n${marks[0]}срокът за монтаж се изменя на 40 работни дни;\n${marks[1]}срокът за производство и доставка се изменя на 60 работни дни.`));
    assert.equal(got.install_days, undefined, JSON.stringify(got));
    assert.ok(got._open.includes(40), JSON.stringify(got));
  }
  check([
    ['АНЕКС № 1\nСамо ако Възложителят не осигури достъп до обекта\n1) срокът за монтаж става 40 работни дни.', { _open: [40] }],
    // a heading in capitals is still a title: its items stand on their own
    ['АНЕКС № 1\nСРОКОВЕ ЗА ИЗПЪЛНЕНИЕ\n1. срокът за монтаж се изменя на 25 работни дни;\n2. срокът за производство и доставка се изменя на 30 работни дни.', { install_days: 25, prod_delivery_days: 30 }],
  ]);
});

test('a document’s kind: a contract that speaks of готовност, an act or a letter with a word before its noun', () => {
  assert.equal(factKindOf(['РАМКОВ ДОГОВОР № 15/01.10.2026 г.', 'Днес, 01.10.2026 г., в гр. София, между „ИНВЕСТ ПРОПЪРТИС“ АД и „СТРОЙ ИНЖЕНЕРИНГ“ ЕООД се сключи настоящият договор:',
    '1. Монтажът започва в срок от 5 работни дни от уведомлението за готовност на обекта.'].join('\n')), 'signed_date');
  assert.equal(factKindOf(['Д О Г О В О Р', '№ 15/01.10.2026 г.', 'за изработка и монтаж на алуминиева дограма', 'Днес, 01.10.2026 г., в гр. София, между „ИНВЕСТ ПРОПЪРТИС“ АД, наричано ВЪЗЛОЖИТЕЛ, и „СТРОЙ ИНЖЕНЕРИНГ“ ЕООД, наричано ИЗПЪЛНИТЕЛ, се сключи настоящият договор за следното:',
    '1. Изпълнителят изработва и монтира дограмата на обекта след писмено уведомление от Възложителя за готовност на обекта.'].join('\n')), 'signed_date');
  assert.equal(factKindOf(['ДВУСТРАНЕН ПРИЕМО-ПРЕДАВАТЕЛЕН ПРОТОКОЛ', 'Обект: Жилищна сграда, гр. София, ул. „Витоша“ 15', 'Договор: № 15 за изработка и монтаж на алуминиева дограма',
    'Днес, 10.12.2026 г., долуподписаните предадоха и приеха изпълнените работи.'].join('\n')), 'ppp_date');
  assert.equal(factKindOf(['УВЕДОМИТЕЛНО ПИСМО', 'ДО: „ИНВЕСТ ПРОПЪРТИС“ АД', 'Обект: Жилищна сграда, гр. София', 'Договор: № 15 за изработка и монтаж на алуминиева дограма',
    'Уважаеми г-н Петров, уведомяваме Ви, че обектът е в готовност за монтаж на дограмата, считано от 10.12.2026 г.'].join('\n')), 'readiness_date');
});

// The letters below name their contract before „уведомление“: read as contracts, their dates cannot be confirmed. A letter that
// names „Уведомление за готовност“ first still offers its FIRST date (the outgoing number's) — tenth check K1, a todo in review10.
test('a Section А „Документ“: an annex by any of its words, a contract as a contract, a letter citing its contract first offers no wrong readiness date', async () => {
  const t = await start();
  try {
    const a = t.admin, s = await seedOffer(t);
    await a.post(`/api/offers/${s.offer.id}/confirm`); t.sync();
    const pid = t.db.prepare('SELECT MAX(id) i FROM projects').get().i, cid = t.db.prepare('SELECT id FROM contracts WHERE project_id = ?').get(pid).id;
    const cookie = (await fetch(t.base + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: 'password123' }) })).headers.get('set-cookie').split(';')[0];
    const upload = async (name, paras) => {
      const fd = new FormData();
      fd.append('file', new Blob([await zip(HEAD + paras.map(x => p(r(x))).join('') + TAIL)], { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' }), name);
      for (const [k, v] of Object.entries({ title: name, category: 'document', section: 'A', entity_type: 'contract', entity_id: cid })) fd.append(k, String(v));
      const res = await fetch(t.base + `/api/projects/${pid}/documents`, { method: 'POST', headers: { cookie }, body: fd });
      const data = await res.json();
      assert.equal(res.status, 200, JSON.stringify(data));
      return t.db.prepare('SELECT fact, value FROM document_facts WHERE document_id = ?').all(data.id).map(f => ({ ...f }));
    };
    const annex = await upload('aneks.docx', ['А Н Е К С № 1', 'към Договор № 15/01.10.2026 г. за изработка и монтаж на алуминиева дограма',
      'Днес, 10.12.2026 г., в гр. София, страните по Договора подписаха настоящото допълнително споразумение. С подписването на анекса страните се споразумяха:',
      '1. Срокът за монтаж се променя на 25 работни дни.']);
    assert.deepEqual(annex.map(f => f.fact), ['annex_terms']);
    assert.equal(JSON.parse(annex[0].value).install_days, 25);
    const contract = await upload('dogovor.docx', ['РАМКОВ ДОГОВОР № 15/01.10.2026 г.', 'Днес, 01.10.2026 г., в гр. София, между „ИНВЕСТ ПРОПЪРТИС“ АД и „СТРОЙ ИНЖЕНЕРИНГ“ ЕООД се сключи настоящият договор:',
      '1. Монтажът започва в срок от 5 работни дни от уведомлението за готовност на обекта.']);
    assert.deepEqual(contract.map(f => f.fact), ['signed_date']);
    // a letter that cites its contract: whatever it is read as, no readiness date other than the one it states is offered
    for (const paras of [['„СТРОЙ ИНЖЕНЕРИНГ“ ЕООД', 'Изх. № 45/05.12.2026 г.', 'ДО „ИНВЕСТ ПРОПЪРТИС“ АД', 'ОТНОСНО: Договор № 15/01.10.2026 г. за изработка и монтаж на алуминиева дограма',
      'С настоящото писмо Ви уведомяваме, че обектът е в готовност за монтаж на дограмата, считано от 10.12.2026 г.'],
    ['ДО „ИНВЕСТ ПРОПЪРТИС“ АД', 'ОТНОСНО: Уведомление за готовност по Договор № 15/01.10.2026 г., изменен с Анекс № 1 от 10.11.2026 г.',
      'С настоящото писмо Ви уведомяваме, че обектът е в готовност за монтаж на дограмата, считано от 10.12.2026 г. Моля, в срок от 5 работни дни да осигурите достъп до обекта.']]) {
      for (const f of await upload('pismo.docx', paras)) if (f.fact === 'readiness_date') assert.equal(f.value, '2026-12-10', JSON.stringify(f));
    }
  } finally { await t.stop(); }
});

test('a merged title titles every column it spans; a sub-header under it keeps it', async () => {
  check([
    ['АНЕКС № 1\nДейност\tСрок (работни дни)\t\n\tпо договора\tслед анекса\nМонтаж\t20\t25', { _open: [20, 25] }],
    ['АНЕКС № 1\n№\tНаименование\tЕд. м.\tКоличество\tЦена (евро)\t\n\t\t\t\tединична\tобща\n1\tДемонтаж на стара дограма\tм2\t24\t12,00\t288,00\n2\tМонтаж на нова дограма\tм2\t24\t45,00\t1 080,00',
      { _open: ['€12', '€288', '€45', '€1080'] }],
  ]);
  const text = await read(p(r('АНЕКС № 1')) + tbl(row(vm(p(r('Дейност'))), span(2, p(r('Срок (работни дни)')))), row(vc(), c('по договора'), c('след анекса')), row(c('Монтаж'), c('20'), c('25'))));
  assert.deepEqual(seen(annexTerms(text)), { _open: [20, 25] });
});

test('Word: a text box’s table is a table of its own, never more rows of the body’s last table', async () => {
  const days = await read(p(r('АНЕКС № 1')) + p(r('Сроковете се изменят, както следва:')) + p(r('Страните подписаха настоящия анекс.'), box(tbl(row(c('Вх. №'), c('123')), row(c('Брой листа'), c('2'))))) +
    tbl(row(c('Дейност'), c('Срок (работни дни)')), row(c('Монтаж'), c('25'))) + '<w:p/>');
  assert.deepEqual(seen(annexTerms(days)), { _open: [25] });
  const money = await read(p(r('АНЕКС № 1')) + p(r('Допълнителни работи:'), box(tbl(row(c('Вх. №'), c('123'))))) + tbl(row(c('Позиция'), c('Стойност (евро)')), row(c('Демонтаж'), c('288,00'))));
  assert.deepEqual(seen(annexTerms(money)), { _open: ['€288'] });
});

test('after a days label, clock hours of any spelling and a phone are no count', () => check([
  ['АНЕКС № 1\nРаботно време на обекта (работни дни): 8 – 17 ч', null],
  ['АНЕКС № 1\nРаботно време на обекта (работни дни): 8 – 17:30 ч.', null],
  ['АНЕКС № 1\nРаботно време на обекта (работни дни): 8 – 17 h', null],
  ['АНЕКС № 1\nТелефон за връзка (в работни дни): 981-23-45', null],
  // a range of days still comes open
  ['АНЕКС № 1\nСрок за монтаж (работни дни): 25 – 30 при лошо време.', { _open: [25] }],
]));

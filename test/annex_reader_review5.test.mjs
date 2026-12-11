// The fifth review of the annex reader (wf_33b7c541, 10.12.2026), each finding verified by a second agent. Under the known
// forms (Вариант А) a number is proposed only from a known form and every other one comes open — so the text the reader is
// given must be the text the document shows, and no number may be lost or glued:
//  - Word: tracked deletions, moved-away text, hidden text, field codes and drawing positions are not text; a cell's own
//    paragraphs, a line break in a cell, a nested table and a tab in a paragraph break the line without gluing the numbers
//    either side and without making a table row;
//  - a sentence wrapped onto the next line (a scan) is no whole sentence; a term cell that runs on into the next row (a
//    merged cell) is no row of one number; a row-number cell is the first cell only;
//  - amounts and working days in wordings no form reads („8 700,00 EURO“, „€ 8 700,00“, „1 работен ден“, „/25/“…) come open;
//  - every pattern reads in linear time: one paragraph froze the server for seconds.
import test from 'node:test';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import { annexTerms } from '../server/routes_brigade.js';
import { readDocumentText, SOFT_BREAK as S, ANCHOR } from '../server/docread.js';

const seen = r => { if (!r) return r; const { _src, _open, ...terms } = r; return _open ? { ...terms, _open: _open.map(o => o.days ?? `€${o.money}`) } : terms; };
const check = cases => { for (const [text, want] of cases) assert.deepEqual(seen(annexTerms(text)), want, text); };
const timed = fn => { const t0 = performance.now(); const r = fn(); return [r, performance.now() - t0]; };

const NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"';
const docx = async (body, raw) => {
  const zip = new JSZip();
  zip.file('word/document.xml', raw ?? `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document ${NS}><w:body>${body}</w:body></w:document>`);
  return readDocumentText(await zip.generateAsync({ type: 'nodebuffer' }), 'aneks.docx', '');
};
const r = t => `<w:r><w:t xml:space="preserve">${t}</w:t></w:r>`, p = (...runs) => `<w:p>${runs.join('')}</w:p>`;
const DATE = 'w:author="A" w:date="2027-01-10T10:00:00Z"';
const del = t => `<w:del w:id="1" ${DATE}><w:r><w:delText xml:space="preserve">${t}</w:delText></w:r></w:del>`;
const ins = t => `<w:ins w:id="2" ${DATE}>${r(t)}</w:ins>`;
const cell = (...paras) => `<w:tc>${paras.join('')}</w:tc>`, row = (...cells) => `<w:tr>${cells.join('')}</w:tr>`, tbl = (...rows) => `<w:tbl>${rows.join('')}</w:tbl>`;
const tab = '<w:r><w:tab/></w:r>', br = '<w:r><w:br/></w:r>';

test('Word: only the text the document shows is read — never a deleted, moved-away, hidden or code text glued to a number', async () => {
  const body = [
    p(r('АНЕКС №1')),
    p(r('Срокът за монтаж се изменя на '), del('20'), ins('25'), r(' работни дни.')),
    p(r('Общата стойност на договора става '), del('6'), ins('8'), r(' 700,00 евро без ДДС.')),
    p(del('Срокът за производство и доставка е 20 работни дни.')),
    `<w:p><w:moveFrom w:id="3" ${DATE}>${r('Демонтаж – 5 работни дни.')}</w:moveFrom></w:p>`,
    `<w:p><w:r><w:rPr><w:vanish/></w:rPr><w:t>1</w:t></w:r>${r('5 работни дни за демонтаж.')}</w:p>`,
    `<w:p>${r('Позиция П1: ')}<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> =SUM(ABOVE) "# ##0,00 €" </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r>${r('1 750,00 €')}<w:r><w:fldChar w:fldCharType="end"/></w:r></w:p>`,
    `<w:p>${r('Монтажът на П2 се извършва за ')}<w:r><w:drawing><wp:anchor><wp:positionH relativeFrom="column"><wp:posOffset>-12700</wp:posOffset></wp:positionH><wp:positionV relativeFrom="paragraph"><wp:posOffset>0</wp:posOffset></wp:positionV></wp:anchor></w:drawing></w:r>${r('3 работни дни.')}</w:p>`,
    `<w:p>${r('Печат')}<w:r><mc:AlternateContent><mc:Choice Requires="wps"><w:txbxContent>${p(r('Вх. № 15'))}</w:txbxContent></mc:Choice><mc:Fallback><w:pict><w:txbxContent>${p(r('Вх. № 15'))}</w:txbxContent></w:pict></mc:Fallback></mc:AlternateContent></w:r></w:p>`,
    p(r('Гаранцията за изпълнение е 1&#160;395,50 евро. Транспорт: 120,00 &#x20AC;.')),
    // a paragraph whose mark is deleted runs on into the next one, as the accepted document reads
    `<w:p><w:pPr><w:rPr><w:del w:id="5" ${DATE}/></w:rPr></w:pPr>${r('Срокът за производство и доставка се променя на')}</w:p>`,
    p(r(' 30 работни дни.')),
  ].join('');
  const { text, method } = await docx(body);
  assert.equal(method, 'docx');
  for (const shown of ['Срокът за монтаж се изменя на 25 работни дни.', 'Общата стойност на договора става 8 700,00 евро без ДДС.',
    '\n5 работни дни за демонтаж.', 'Позиция П1: 1 750,00 €', 'Монтажът на П2 се извършва за 3 работни дни.', 'Печат' + ANCHOR + '\nГаранцията',
    'Гаранцията за изпълнение е 1' + String.fromCharCode(0xa0) + '395,50 евро. Транспорт: 120,00 €.',
    'Срокът за производство и доставка се променя на 30 работни дни.']) assert.ok(text.includes(shown), `shown: ${shown}\n---\n${text}`);
  for (const hidden of ['2025', '68 700', 'доставка е 20', 'Демонтаж – 5', '15 работни', '12700', 'SUM', '##0'])
    assert.ok(!text.includes(hidden), `not shown: ${hidden}\n---\n${text}`);
  assert.equal(text.split('Вх. № 15').length, 2, 'the text box once, not its old copy too');
  assert.ok(text.endsWith('\nВх. № 15') && !text.includes('\n\nВх.'), 'a text box is a story of its own, read after the body (seventh review) — no blank line before it (eighth review)');
  assert.deepEqual(seen(annexTerms(text)), { install_days: 25, prod_delivery_days: 30, total_net: 8700, _open: [5, '€1750', 3, '€1395.5', '€120'] });
});

test('Word: a tab, a cell’s own paragraphs, a line break in a cell and a nested table break the line — never glue, never a row', async () => {
  const body = [
    p(r('АНЕКС №1')),
    p(r('Срок за монтаж'), tab, r('25 работни дни')),
    tbl(row(cell(p(r('Позиция 3')), p(r('120,00 евро'))), cell(p(r('Етап 2')), p(r('Пакет 1'), br, r('500,00 евро'))))),
    tbl(row(cell(p(r('Производство и доставка'))), cell(tbl(row(cell(p(r('24 работни дни')))), row(cell(p(r('при лошо време 30 работни дни'))))), '<w:p/>'))),
    tbl(row(`<w:tc><w:tcPr><w:vMerge w:val="restart"/></w:tcPr>${p(r('Срок за монтаж'))}</w:tc>`, cell(p(r('25 работни дни')))),
      row('<w:tc><w:tcPr><w:vMerge/></w:tcPr><w:p/></w:tc>', cell(p(r('при лошо време – 40 работни дни'))))),
  ].join('');
  const { text } = await docx(body);
  assert.equal(text, `АНЕКС №1\nСрок за монтаж${S}25 работни дни\nПозиция 3${S}120,00 евро\tЕтап 2${S}Пакет 1${S}500,00 евро\n`
    + `Производство и доставка\t24 работни дни${S}при лошо време 30 работни дни\nСрок за монтаж\t25 работни дни\n\tпри лошо време – 40 работни дни`);
  const got = annexTerms(text);
  assert.deepEqual(seen(got), { _open: [25, '€120', '€500', 24, 30, 25, 40] });
  assert.equal(got._open[0].text, 'Срок за монтаж | 25 работни дни', 'a tab shows as a break');
  assert.equal(got._open[6].text, 'Срок за монтаж | 25 работни дни | при лошо време – 40 работни дни', 'a merged cell’s rows carry their term');
});

test('Word: malformed or padded XML is read in linear time', async () => {
  const lt = `<?xml version="1.0"?><w:document ${NS}><w:body><w:p><w:r><w:t>Срокът за монтаж е 5 работни дни.</w:t></w:r></w:p>${'<'.repeat(60000)}</w:body></w:document>`;
  const sp = `<?xml version="1.0"?><w:document ${NS}><w:body><w:p><w:r><w:t xml:space="preserve">Позиция${' '.repeat(60000)}x</w:t></w:r></w:p></w:body></w:document>`;
  for (const raw of [lt, sp]) {
    const t0 = performance.now(); await docx(null, raw); const ms = performance.now() - t0;
    assert.ok(ms < 400, `read in ${Math.round(ms)} ms`);
  }
});

test('every pattern of the reader runs in linear time', () => {
  const inputs = [
    'АНЕКС №1. Стойността на договора е 100 евро (' + '1 центааа '.repeat(13) + 'x',
    'АНЕКС №1. Стойността на договора е 100 евро (' + '1 центааа '.repeat(12) + ') с ДДС',
    'АНЕКС №1\nМонтаж\t25 работни дни' + ' '.repeat(60000) + 'x',
    'АНЕКС №1. ' + '1 000 '.repeat(30000),
    'АНЕКС №1. 5 ' + 'а'.repeat(100000) + ' работни дни',
    'АНЕКС №1. 5' + ' '.repeat(100000) + 'x',
  ];
  for (const text of inputs) { const [, ms] = timed(() => annexTerms(text)); assert.ok(ms < 300, `${text.slice(0, 60)}… read in ${Math.round(ms)} ms`); }
});

test('a table row: the row-number cell is the first cell only; a term cell running on into the next row (merged) comes open', () => check([
  ['АНЕКС №1\nМонтаж\t20\t25 работни дни', { _open: [25] }],
  ['АНЕКС №1\nДейност\tСтар срок\tНов срок (работни дни)\nМонтаж\t20\t25 работни дни', { _open: [25] }],
  ['АНЕКС №1\nМонтаж\t25 работни дни\t3', { _open: [25] }],
  ['АНЕКС №1\n1\tМонтаж\t25 работни дни', { install_days: 25 }],
  ['АНЕКС №1\nСрок за монтаж\t25 работни дни\n\tпри лошо време – 40 работни дни', { _open: [25, 40] }],
  ['АНЕКС №1\n1\tСрок за монтаж\t25 работни дни\n\t\tпри лошо време – 40 работни дни', { _open: [25, 40] }],
  ['АНЕКС №1\nМонтаж\t25 работни дни\nДемонтаж\t', { install_days: 25 }],
]));

test('a sentence wrapped onto the next line is no whole sentence: open, with the words of both lines', () => {
  check([
    ['АНЕКС №1. Страните се съгласяват, че ако до 31.03.2027 г. не бъде издадено разрешение за строеж,\nсрокът за монтаж се удължава до 40 работни дни.', { _open: [40] }],
    ['АНЕКС №1\nСтраните не приемат предложението на Изпълнителя, според което\nсрокът за монтаж става 40 работни дни.', { _open: [40] }],
    ['АНЕКС №1\nСчитано от 01.03.2027 г. до 31.03.2027 г.\nсрокът за монтаж е 30 работни дни.', { _open: [30] }],
    ['АНЕКС №1\nСрокът за монтаж се удължава до 30 работни дни\nпри неблагоприятни метеорологични условия.', { _open: [30] }],
    ['АНЕКС №1\nОбщата стойност на договора става 8 700,00 евро без ДДС\nи без стойността на допълнителните работи по Приложение № 2.', { _open: ['€8700'] }],
    // a new line after „:“ or „;“, a list item, a capital: a sentence of its own
    ['АНЕКС №1\nСтраните се споразумяха за следното:\n1. Срокът за монтаж се променя на 25 работни дни.', { install_days: 25 }],
    ['АНЕКС №1\nСтраните се споразумяха:\nсрокът за монтаж се променя на 25 работни дни;\nсрокът за производство и доставка се променя на 30 работни дни.', { install_days: 25, prod_delivery_days: 30 }],
    ['АНЕКС №1\nСрокът за монтаж се променя на 25 работни дни.', { install_days: 25 }],
  ]);
  const wrapped = annexTerms('АНЕКС №1\nСтраните не приемат предложението на Изпълнителя, според което\nсрокът за монтаж става 40 работни дни.');
  assert.equal(wrapped._open[0].text, 'Страните не приемат предложението на Изпълнителя, според което срокът за монтаж става 40 работни дни.');
  const money = annexTerms('АНЕКС №1\nОбщата стойност на договора става 27\n910,02 евро без ДДС.');
  assert.equal(money.total_net, undefined);
  assert.ok(money._open[0].text.includes('става 27 910,02 евро'), money._open[0].text);
});

test('amounts no form reads come open, never lost: EURO, words before евро, the currency first, other spellings', () => check([
  ['АНЕКС №1. Срокът за монтаж се променя на 25 работни дни. Допълнителната работа е 8 700,00 EURO.', { install_days: 25, _open: ['€8700'] }],
  ['АНЕКС №1. Срокът за монтаж се променя на 25 работни дни. Допълнителната работа е 8 700,00 Euro.', { install_days: 25, _open: ['€8700'] }],
  ['АНЕКС №1. Общата стойност на договора става 8 700,00 EURO без ДДС.', { total_net: 8700 }],
  ['АНЕКС №1. Общата стойност на договора става 8 700,- евро без ДДС.', { total_net: 8700 }],
  ['АНЕКС №1. Срокът за монтаж се променя на 25 работни дни. Стойността на договора се увеличава с 8 700,00 (осем хиляди и седемстотин) евро.', { install_days: 25, _open: ['€8700'] }],
  // the amount in words before „евро“ is no known form (the operator decides): open
  ['АНЕКС №1. Общата стойност на договора става 8 700,00 (осем хиляди и седемстотин) евро без ДДС.', { _open: ['€8700'] }],
  ['АНЕКС №1. Срокът за монтаж се променя на 25 работни дни. Цената на допълнителната работа е € 8 700,00.', { install_days: 25, _open: ['€8700'] }],
  ['АНЕКС №1. Срокът за монтаж се променя на 25 работни дни. Цената на допълнителната работа е €8 700,00.', { install_days: 25, _open: ['€8700'] }],
  ['АНЕКС №1. Срокът за монтаж се променя на 25 работни дни. Цената на допълнителната работа е EUR 8 700,00.', { install_days: 25, _open: ['€8700'] }],
  ['АНЕКС №1. Общата стойност на договора става € 8 700,00 без ДДС.', { _open: ['€8700'] }],
  ['АНЕКС №1. Срокът за монтаж се променя на 25 работни дни. Допълнителната работа е 8,700.00 евро.', { install_days: 25, _open: ['€8700'] }],
  ['АНЕКС №1. Срокът за монтаж се променя на 25 работни дни. Допълнителната работа е 8 700 ,00 евро.', { install_days: 25, _open: ['€8700'] }],
  ['АНЕКС №1. Срокът за монтаж се променя на 25 работни дни. Допълнителната работа е 8 700,00 евробез ДДС.', { install_days: 25, _open: ['€8700'] }],
  ['АНЕКС №1. Цените са в евро. Срокът за монтаж се променя на 25 работни дни.', { install_days: 25 }],
]));

test('working days in words no form reads come open, never lost', () => check([
  ['АНЕКС №1. Общата стойност на договора става 8 700,00 евро без ДДС. Монтажът започва 1 работен ден след доставката.', { total_net: 8700, _open: [1] }],
  ['АНЕКС №1. Срокът за монтаж се удължава с 10 допълнителни работни дни.', { _open: [10] }],
  ['АНЕКС №1. Срокът за монтаж се променя на 25 последователни работни дни.', { _open: [25] }],
  ['АНЕКС №1. Срокът за монтаж се променя на двадесет и пет /25/ работни дни.', { _open: [25] }],
  ['АНЕКС №1. Срокът за монтаж се променя на 25 (двадесет и пет работни дни).', { _open: [25] }],
  ['АНЕКС №1. Срокът за монтаж се променя на 25 р. д. Общата стойност на договора става 8 700,00 евро без ДДС.', { total_net: 8700, _open: [25] }],
  ['АНЕКС №1. Срокът за монтаж се променя на 25 р.д.', { _open: [25] }],
  ['АНЕКС №1\nСрокът за монтаж се променя на 25 работ-\nни дни.', { _open: [25] }],
  ['АНЕКС №1. Монтажът се извършва с 3 работника. Срокът за монтаж по т. 4 е в работни дни.', null],
]));

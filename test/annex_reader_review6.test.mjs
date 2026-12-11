// The sixth review of the annex reader (wf_7e15bec2, 11.12.2026) — a review of the fifth review's fixes, each finding verified
// by a second agent. The illnesses it found:
//  - a fix made a reading slower than linear again (a „<“ with a long name and no „>“, closing tags never opened, a list of
//    numbers in one paragraph) — and a synchronous read stops the server;
//  - making the amounts linear (a number never started after „digit + space“) glued the number before an amount into it
//    („Вноска 1 2 610,00 евро“ → 12 610): a value the reader read right before was read wrong;
//  - the loose nets read what is no amount or no count of days („Еврострой“, „8-часов работен ден“) and ran across a line or
//    a cell; a currency sign that starts the next cell was taken by the number before it;
//  - a table's empty first column (Word's automatic numbering) was taken for a merged term cell; a line that ends a whole
//    sentence was joined to the next; a qualifier on the next line was joined only when it started with a small letter;
//  - Word: text hidden by a style was read; a deleted paragraph mark leaked into a text box; a Symbol-font € was dropped;
//    a title split by a break inside a cell was not found;
//  - numbers whose unit stands before them (a table header „Срок (работни дни)“, a label „(евро): 8 700,00“) and amounts in
//    common spellings („/осем хиляди/ евро“, „8 700,– евро“, „2,5 хил. евро“) were lost.
import test from 'node:test';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import { annexTerms, factKindOf } from '../server/routes_brigade.js';
import { readDocumentText, SOFT_BREAK as S } from '../server/docread.js';

const seen = r => { if (!r) return r; const { _src, _open, ...terms } = r; return _open ? { ...terms, _open: _open.map(o => o.days ?? `€${o.money}`) } : terms; };
const check = cases => { for (const [text, want] of cases) assert.deepEqual(seen(annexTerms(text)), want, text); };
const timed = fn => { const t0 = performance.now(); const r = fn(); return [r, performance.now() - t0]; };

const NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"';
const docx = async (body, raw, styles) => {
  const zip = new JSZip();
  zip.file('word/document.xml', raw ?? `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document ${NS}><w:body>${body}</w:body></w:document>`);
  if (styles) zip.file('word/styles.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles ${NS}>${styles}</w:styles>`);
  return readDocumentText(await zip.generateAsync({ type: 'nodebuffer' }), 'aneks.docx', '');
};
const r = t => `<w:r><w:t xml:space="preserve">${t}</w:t></w:r>`, p = (...runs) => `<w:p>${runs.join('')}</w:p>`;
const DATE = 'w:author="A" w:date="2027-01-10T10:00:00Z"';

test('Word: a malformed file is read in linear time — a long name with no „>“, closing tags never opened', async () => {
  const head = `<?xml version="1.0"?><w:document ${NS}><w:body>${p(r('АНЕКС №1'))}`;
  const longName = head + '<w:' + 'a'.repeat(100000) + p(r('Срокът за монтаж става 25 работни дни.')) + '</w:body></w:document>';
  const strayCloses = head + '<w:rPr>'.repeat(400) + '</w:tbl>'.repeat(60000) + '</w:body></w:document>';
  for (const raw of [longName, strayCloses]) {
    const t0 = performance.now(); const got = await docx(null, raw); const ms = performance.now() - t0;
    assert.ok(ms < 400, `read in ${Math.round(ms)} ms`);
    assert.ok(got.text.startsWith('АНЕКС №1'), got.text.slice(0, 80));
  }
  // elements nested deeper than Word ever writes: no document this reader reads — a person reads it, at once (seventh review)
  const deep = head + '<w:rPr>'.repeat(30000) + '</w:tbl>'.repeat(30000) + '</w:body></w:document>';
  const t0 = performance.now(), got = await docx(null, deep);
  assert.equal(got, null);
  assert.ok(performance.now() - t0 < 400);
  assert.equal((await docx(null, longName)).text, 'АНЕКС №1\nСрокът за монтаж става 25 работни дни.');
});

test('Word: text hidden by a style is not read; a style shows it again, direct formatting wins, two hidden levels toggle', async () => {
  const styles = [
    '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>',
    '<w:style w:type="character" w:styleId="HiddenChar"><w:name w:val="Hidden Char"/><w:rPr><w:vanish/></w:rPr></w:style>',
    '<w:style w:type="paragraph" w:styleId="HiddenPara"><w:basedOn w:val="Normal"/><w:rPr><w:vanish/></w:rPr></w:style>',
    '<w:style w:type="paragraph" w:styleId="Note"><w:basedOn w:val="HiddenPara"/></w:style>',
    '<w:style w:type="paragraph" w:styleId="Shown"><w:basedOn w:val="HiddenPara"/><w:rPr><w:vanish w:val="0"/></w:rPr></w:style>',
  ].join('');
  const para = (style, ...runs) => `<w:p><w:pPr><w:pStyle w:val="${style}"/></w:pPr>${runs.join('')}</w:p>`;
  const body = [
    p(r('АНЕКС №1')),
    p(r('Срокът за монтаж се променя на '), '<w:r><w:rPr><w:rStyle w:val="HiddenChar"/></w:rPr><w:t>2</w:t></w:r>', r('5 работни дни.')),
    para('HiddenPara', r('Срокът за производство и доставка е 99 работни дни.')),   // hidden with its mark: the paragraph is gone
    para('Note', r('Демонтаж – 7 работни дни.')),                                  // hidden through the style it is based on
    para('Shown', r('Транспорт – 3 работни дни.')),                                // a derived style shows it again
    // a paragraph of a hidden style: a run shown by direct formatting, and one whose character style is hidden too —
    // two style levels of a toggle property cancel (ECMA-376 §17.7.3); the hidden mark runs the paragraph on into the next
    para('HiddenPara', '<w:r><w:rPr><w:vanish w:val="0"/></w:rPr><w:t xml:space="preserve">Почистване – 2 работни дни. </w:t></w:r>',
      '<w:r><w:rPr><w:rStyle w:val="HiddenChar"/></w:rPr><w:t>Разтоварване – 4 работни дни.</w:t></w:r>'),
    p(r(' Край.')),
  ].join('');
  const { text } = await docx(body, null, styles);
  assert.equal(text, 'АНЕКС №1\nСрокът за монтаж се променя на 5 работни дни.\nТранспорт – 3 работни дни.\nПочистване – 2 работни дни. Разтоварване – 4 работни дни. Край.');
  assert.deepEqual(seen(annexTerms(text)), { install_days: 5, _open: [3, 2, 4] });
});

test('Word: a deleted paragraph mark runs on only its own paragraph — a text box inside keeps its lines', async () => {
  const body = `<w:p><w:pPr><w:rPr><w:del w:id="5" ${DATE}/></w:rPr></w:pPr><w:r><mc:AlternateContent><mc:Choice Requires="wps"><w:drawing><wp:anchor><wps:txbx><w:txbxContent>${p(r('Позиция 3'))}${p(r('120,00 евро'))}</w:txbxContent></wps:txbx></wp:anchor></w:drawing></mc:Choice><mc:Fallback/></mc:AlternateContent></w:r>${r('Текст.')}</w:p>${p(r('Следващ абзац.'))}`;
  const { text } = await docx(body);
  assert.ok(text.includes('Позиция 3\n120,00 евро'), text);
  assert.ok(text.includes('Текст.Следващ абзац.'), text);
  assert.deepEqual(seen(annexTerms(text)), { _open: ['€120'] });
});

test('Word: a symbol (w:sym) is its character — a Symbol-font € keeps the amount', async () => {
  const sym = (font, ch) => `<w:r><w:sym w:font="${font}" w:char="${ch}"/></w:r>`;
  const body = [p(r('АНЕКС №1')), p(r('Общата стойност на договора става 8 700,00 '), sym('Symbol', 'F0A0'), r(' без ДДС.')),
    p(r('Количество 3 '), sym('Symbol', 'F0B4'), r(' 120 бр.')), p(r('Отметка'), sym('Wingdings', 'F0FC'), r('1'))].join('');
  const { text } = await docx(body);
  assert.ok(text.includes('става 8 700,00 € без ДДС.'), text);
  assert.ok(text.includes('Количество 3 × 120 бр.'), text);
  assert.ok(!text.includes('Отметка1'), 'an unknown symbol is still a character between its neighbours');
  assert.deepEqual(seen(annexTerms(text)), { total_net: 8700 });
});

test('a document’s kind is found in its words across a break inside a cell or a tab', () => {
  for (const gap of [S, '\t', '\n'])
    assert.equal(factKindOf(`ПРИЕМО-ПРЕДАВАТЕЛЕН${gap}ПРОТОКОЛ\tОбр. 19\nкъм Договор № 15 от 01.03.2026 г.\nДнес, 10.12.2026 г., се подписа настоящият протокол.`), 'ppp_date');
});

test('an amount after „digit + space“ keeps its own value — the number before it is not glued in', () => check([
  ['АНЕКС №1\nВноска 1 2 610,00 евро\nВноска 2 6 090,00 евро', { _open: ['€2610', '€6090'] }],
  ['АНЕКС №1\nДоставка на плочки м2 120 45,00 евро', { _open: ['€45'] }],
  ['АНЕКС №1\nДопълнителни работи по т. 4.2 1 250,00 евро без ДДС.', { _open: ['€1250'] }],
  ['АНЕКС №1\nПротокол 3 от 15.01.2027 8 700,00 евро', { _open: ['€8700'] }],
  ['АНЕКС №1\nЕтап 1 8 700,00 евро', { _open: ['€8700'] }],
  ['АНЕКС №1\n2 Демонтаж на стара дограма м2 24 12,00 евро 288,00 евро', { _open: ['€12', '€288'] }],
  ['АНЕКС №1. Единичната цена за 1 м2 8,50 евро без ДДС.', { _open: ['€8.5'] }],
  ['АНЕКС №1. Плащане на 10.12.2026 8 700,00 евро без ДДС.', { _open: ['€8700'] }],
  ['АНЕКС №1. Сума по т. 2.1 8 700,00 евро.', { _open: ['€8700'] }],
  ['АНЕКС №1. Анекс № 2 8 700,00 евро.', { _open: ['€8700'] }],
  ['АНЕКС №1. Позиция 3 1 750,00 евро.', { _open: ['€1750'] }],
]));

test('every pattern of the reader runs in linear time — runs of numbers by any separator', () => {
  const list = Array.from({ length: 30000 }, (_, i) => i + 1).join(', ');
  const inputs = [
    'АНЕКС №1. ' + '1 000  '.repeat(30000),
    'АНЕКС №1. ' + '12  '.repeat(32000),
    'АНЕКС №1. ' + '12 . '.repeat(8000),
    'АНЕКС №1. ' + '1 250,00  '.repeat(6000),
    'АНЕКС №1. Позиции ' + '1, '.repeat(66000),
    'АНЕКС №1. ' + "1 ' ".repeat(50000),
    'АНЕКС №1. ' + '1. '.repeat(60000),
    'АНЕКС №1. ' + '12,50, '.repeat(30000),
    'АНЕКС №1. ' + ('1' + String.fromCharCode(0x2009, 0x2009)).repeat(60000),
    'АНЕКС №1. 5 ' + 'ааа '.repeat(50000) + 'работни дни',
    'АНЕКС №1. ' + '(евро): '.repeat(20000) + '(работни дни) – '.repeat(10000),
    `АНЕКС №1\nПозиции ${list} от КСС се изпълняват.\nСрокът за монтаж се променя на 25 работни дни.`,
  ];
  for (const text of inputs) { const [, ms] = timed(() => annexTerms(text)); assert.ok(ms < 300, `${text.slice(0, 50)}… read in ${Math.round(ms)} ms`); }
  assert.deepEqual(seen(annexTerms(inputs.at(-1))), { install_days: 25 });
});

test('no amount is read from a word that only starts with „евро“ / „eur“, nor from a phone or an ЕИК on the line before', () => check([
  ['АНЕКС №1. Доставка и монтаж на 45 м2 евровагонка по стените на склада.', null],
  ['АНЕКС №1. Материалите се доставят на 12 европалета до обекта.', null],
  ['АНЕКС №1\nПодизпълнител:\n1\tЕврострой ЕООД\tмонтаж на дограма', null],
  ['АНЕКС №1. Изолацията е клас A1 съгласно EN 13501-1 Европейска класификация.', null],
  ['АНЕКС №1. Конструкцията се изчислява по EN 1992-1-1 Eurocode 2.', null],
  ['АНЕКС №1. Финансиране по Програма 2021-2027 Европейски фонд за регионално развитие.', null],
  ['АНЕКС №1. Считано от 01.01.2026 еврото е официалната парична единица.', null],
  ['АНЕКС №1. Сертификат № 1234 Eurofins за изпитване на бетона.', null],
  ['АНЕКС №1. Обектът е финансиран по 2 европейски програми.', null],
  ['АНЕКС №1\nтел. 0888 123 456\nЕвроком ООД', null],
  ['АНЕКС №1\nИзпълнител: „Строй“ ЕООД, ЕИК 201234567\nЕвроинс АД е застраховател по договора.', null],
]));

test('no count of working days is read from hours, rates, crews or list numbers', () => check([
  ['АНЕКС №1. Изпълнителят работи при 8-часов работен ден, 5 дни в седмицата.', null],
  ['АНЕКС №1. Достъпът до обекта е от 8 до 17 часа всеки работен ден.', null],
  ['АНЕКС №1. Дневната ставка е 120 лева/работен ден.', null],
  ['АНЕКС №1. Неустойката е 50 лева всеки просрочен работен ден.', null],
  ['АНЕКС №1. Изпълнителят осигурява 3 бригади всеки работен ден.', null],
  ['АНЕКС №1. Изпълнителят осигурява минимум 6 работника всеки работен ден на обекта.', null],
  ['АНЕКС №1. Работно време: 8 часа/работен ден.', null],
  ['АНЕКС №1\n2) Изпълнителят отчита всеки работен ден напредъка по графика.', null],
]));

test('a reading never runs across a line or a cell into another one’s unit', () => check([
  ['АНЕКС № 3\nкъм Договор № 15\nДейност\tНов срок (работни дни)\nМонтаж\t25 работни дни', { install_days: 25 }],
  ['АНЕКС № 3\nОбщата стойност на договора става 8 700,00 евро без ДДС.\nПриложение № 2\nДейност\tСрок (работни дни)\nМонтаж\t25', { total_net: 8700, _open: [25] }],
  ['АНЕКС № 1\nДейност\tСрок (работни дни)\nМонтаж\t25', { _open: [25] }],
  ['АНЕКС №1\nгр. София, ул. Витоша 15\nДопълнителни работни дни се заплащат отделно.', null],
]));

test('a currency sign that starts the next cell or line belongs to the amount after it', () => check([
  ['АНЕКС №1\nПлащане 1\t€ 2 610,00\nПлащане 2\t€ 6 090,00', { _open: ['€2610', '€6090'] }],
  ['АНЕКС №1\nПлащане 1\tEUR 2 610,00', { _open: ['€2610'] }],
  [`АНЕКС №1\nПозиция 3${S}EUR 120,00`, { _open: ['€120'] }],
  ['АНЕКС №1\nСтойност по Приложение № 2 (КСС)\tEUR 8 700,00', { _open: ['€8700'] }],
  ['АНЕКС №1. Единичната цена е 350,00\n€ 1 750,00 е общата цена на позицията.', { _open: ['€1750'] }],
  ['АНЕКС №1. Плащане 1 € 2 610,00.', { _open: ['€2610'] }],
  ['АНЕКС №1. Цената е 350,00 € 1 750,00 € общо.', { _open: ['€350', '€1750'] }],
]));

test('a table: an empty first column (automatic numbering) or a group column is no merged term cell', () => {
  check([
    ['АНЕКС №1\nСроковете се променят, както следва:\n№\tДейност\tСрок\n\tМонтаж\t25 работни дни\n\tПроизводство и доставка\t30 работни дни', { install_days: 25, prod_delivery_days: 30 }],
    ['АНЕКС № 1\n\tСрокът за монтаж се променя на 25 работни дни.\n\tОбщата стойност на договора става 8 700,00 евро без ДДС.', { install_days: 25, total_net: 8700 }],
    ['АНЕКС № 1\nЕтап\tДейност\tСрок\nЕтап 2\tПроизводство и доставка\t30 работни дни\n\tМонтаж\t25 работни дни', { install_days: 25, _open: [30] }],
    ['АНЕКС №1\nСроковете се променят, както следва:\nМонтаж\t25 работни дни\n\tпри лошо време – 40 работни дни\n\tпри зимни условия – 50 работни дни', { _open: [25, 40, 50] }],
  ]);
  const merged = annexTerms('АНЕКС №1\nСроковете се променят, както следва:\nМонтаж\t25 работни дни\n\tпри лошо време – 40 работни дни\n\tпри зимни условия – 50 работни дни');
  assert.equal(merged._open[2].text, 'Монтаж | 25 работни дни | при лошо време – 40 работни дни | при зимни условия – 50 работни дни', 'the third row of a merged cell shows its term');
});

test('lines: a whole sentence ends its line; an unfinished one runs on into a qualifier, a bracket, a quote, a dash or a number', () => {
  check([
    // a line that ends a whole sentence — the next one is a sentence of its own, even with a small letter (a Word list item)
    ['АНЕКС № 1\nСтраните се споразумяха:\nсрокът за монтаж се променя на 25 работни дни.\nсрокът за производство и доставка се променя на 30 работни дни.\nНастоящият анекс е неразделна част от договора.', { install_days: 25, prod_delivery_days: 30 }],
    ['АНЕКС №1\nСтраните се договарят:\nсрокът за монтаж става 25 работни дни.\nстойността на договора става 8 700 евро без ДДС.', { install_days: 25, total_net: 8700 }],
    ['АНЕКС №1\nСрокът за монтаж става 25 работни дни.\nвсички останали условия на договора остават непроменени.', { install_days: 25 }],
    ['АНЕКС №1\nСрокът за монтаж се променя на 25 работни дни.\nгр. София, 12.12.2026 г.', { install_days: 25 }],
    ['АНЕКС №1\nСтраните се споразумяха за следното:-\nсрокът за монтаж се променя на 25 работни дни.', { install_days: 25 }],
    ['АНЕКС №1\nСтраните се споразумяха за следното: –\nсрокът за монтаж се променя на 25 работни дни.', { install_days: 25 }],
    ['АНЕКС №1\nСтраните се споразумяха за следното:“\nсрокът за монтаж се променя на 25 работни дни.', { install_days: 25 }],
    // a line with no full stop runs on into what cannot start a sentence of its own
    ['АНЕКС № 1\nкъм Договор № 15/01.10.2026 г.\nСрокът за монтаж се удължава до 40 работни дни\n– при неблагоприятни метеорологични условия.', { _open: [40] }],
    ['АНЕКС № 1\nСрокът за монтаж се удължава до 40 работни дни\n- при неблагоприятни метеорологични условия.', { _open: [40] }],
    ['АНЕКС № 1\nСрокът за монтаж се удължава до 40 работни дни\n(при условие че Възложителят не осигури достъп до обекта).', { _open: [40] }],
    ['АНЕКС № 1\nСрокът за монтаж се удължава до 40 работни дни\n„при неблагоприятни метеорологични условия“.', { _open: [40] }],
    ['АНЕКС № 1\nСрокът за монтаж се удължава до 40 работни дни\n30 от които при благоприятни метеорологични условия.', { _open: [40] }],
    ['АНЕКС № 1\nОбщата стойност на договора става 8 700,00 евро без ДДС\n– след приемане на допълнителните работи.', { _open: ['€8700'] }],
    ['АНЕКС №1\nСрокът за монтаж се променя на\n25 работни дни.', { _open: [25] }],
    // a line that ends in „,“ never ends a sentence; the list item after „;“ stands on its own (accepted, design)
    ['АНЕКС № 1\nАко до 31.03.2027 г. не бъде издадено разрешение за строеж,\nСрокът за монтаж се удължава до 40 работни дни;\nСрокът за производство и доставка се удължава до 50 работни дни.', { prod_delivery_days: 50, _open: [40] }],
  ]);
  assert.equal(annexTerms('АНЕКС №1\nСрокът за монтаж се променя на\n25 работни дни.')._open[0].text, 'Срокът за монтаж се променя на 25 работни дни.');
});

test('working days with the number in words and a word before „работни дни“ come open', () => check([
  ['АНЕКС №1. Срокът за монтаж се удължава с 25 (двадесет и пет) допълнителни работни дни.', { _open: [25] }],
  ['АНЕКС №1. Срокът за монтаж се удължава с 21 (двадесет и един) допълнителен работен ден.', { _open: [21] }],
  ['АНЕКС №1. Изпълнителят получава 35 (тридесет и пет) последователни работни дни за монтажа.', { _open: [35] }],
  ['АНЕКС №1. Срокът за монтаж се удължава със 125 (сто двадесет и пет) допълнителни работни дни.', { _open: [125] }],
  ['АНЕКС №1. Срокът за монтаж се удължава с 25 /двадесет и пет/ допълнителни работни дни.', { _open: [25] }],
]));

test('amounts in common spellings come open — or are the known form when they are one', () => check([
  ['АНЕКС №1. Стойността на договора става 8 700 /осем хиляди и седемстотин/ евро без ДДС.', { _open: ['€8700'] }],
  ['АНЕКС №1. Възложителят заплаща допълнително 1 500,00 /хиляда и петстотин/ евро.', { _open: ['€1500'] }],
  ['АНЕКС №1. Стойността на договора става 8 700,– евро без ДДС.', { total_net: 8700 }],
  ['АНЕКС №1. Стойността на договора става 8 700.- евро без ДДС.', { total_net: 8700 }],
  ['АНЕКС №1. Допълнителните работи са на стойност 2,5 хил. евро без ДДС.', { _open: ['€2500'] }],
  ['АНЕКС №1. Допълнителните работи са на стойност 1,2 млн. евро без ДДС.', { _open: ['€1200000'] }],
  ['АНЕКС №1. Стойността на договора става 8 700,00 (осем хил. и седемстотин) евро без ДДС.', { _open: ['€8700'] }],
]));

test('a unit written before the number — a table header, a label — makes the number open, never lost', () => {
  check([
    ['АНЕКС №1\nСроковете се изменят, както следва:\nДейност\tСрок (работни дни)\nМонтаж\t25\nИзработка и доставка\t30', { _open: [25, 30] }],
    ['АНЕКС №1. Срок за монтаж (работни дни): 25', { _open: [25] }],
    ['АНЕКС №1. Нов срок за изработка и доставка, работни дни – 30.', { _open: [30] }],
    ['АНЕКС №1. Стойност без ДДС (евро): 8 700,00', { _open: ['€8700'] }],
    ['АНЕКС №1. Нова стойност на договора, EUR: 8 700,00', { _open: ['€8700'] }],
    ['АНЕКС №1\nДейност\tСтойност (евро без ДДС)\nМонтаж\t8 700,00', { _open: ['€8700'] }],
  ]);
  const got = annexTerms('АНЕКС №1\nСроковете се изменят, както следва:\nДейност\tСрок (работни дни)\nМонтаж\t25\nИзработка и доставка\t30');
  assert.equal(got._open[0].text, 'Срок (работни дни): Монтаж | 25');
});

test('a reading that runs onto the next line shows that line’s words whole', () => {
  const got = annexTerms('АНЕКС №1\nОбщата стойност на договора става 8 700,00\nевро без ДДС, платими на две вноски.');
  assert.deepEqual(seen(got), { _open: ['€8700'] });
  assert.equal(got._open[0].text, 'Общата стойност на договора става 8 700,00 евро без ДДС, платими на две вноски.');
});

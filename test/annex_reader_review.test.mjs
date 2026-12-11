// The wordings the reviews of the annex reader found read wrong or lost (wf_2e7be613 R1–R9, wf_13b28655, wf_1fdb3f77,
// wf_f6f757a2 — 10.12.2026), read again under the known forms (Вариант А, test/annex_reader.test.mjs): none of them is a
// known form, so none is guessed — each number comes open with its words — and none is lost. And the Word file itself:
// a tab, a line break and a table cell are boundaries, never glue („Позиция 3⇥120 евро“ was read as 3 120 евро, fourth
// review wf_f6f757a2).
import test from 'node:test';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import { annexTerms } from '../server/routes_brigade.js';
import { readDocumentText, SOFT_BREAK as S } from '../server/docread.js';

const seen = r => { if (!r) return r; const { _src, _open, ...terms } = r; return _open ? { ...terms, _open: _open.map(o => o.days ?? `€${o.money}`) } : terms; };
const check = cases => { for (const [text, want] of cases) assert.deepEqual(seen(annexTerms(text)), want, text); };

test('an old value, an extension, an addition: open, never proposed as the term', () => check([
  ['АНЕКС №1. Досегашният срок за монтаж от 20 работни дни се заменя с 25 работни дни.', { _open: [20, 25] }],
  ['АНЕКС №1. Срокът за монтаж в размер на 20 работни дни се изменя на 25 работни дни.', { _open: [20, 25] }],
  ['АНЕКС №1. Срокът за монтаж се променя от 20 работни дни, както е посочено в чл. 4, на 25 работни дни.', { _open: [20, 25] }],
  ['АНЕКС №1. Монтажът се извършва в срок от 20 работни дни с бригада от 4 души.', { _open: [20] }],
  ['АНЕКС №1. 1. Срокът за монтаж по чл. 3, ал. 2 от Договора се удължава със срок от 10 (десет) работни дни поради неблагоприятни метеорологични условия.', { _open: [10] }],
  ['АНЕКС №1. Срокът за монтаж се удължава с десет (10) работни дни.', { _open: [10] }],
  ['АНЕКС №1. Срокът за монтаж се удължава с допълнителни 10 работни дни.', { _open: [10] }],
  ['АНЕКС №1. Срокът за монтаж се удължава с още 10 работни дни.', { _open: [10] }],
  ['АНЕКС №1. Срокът за монтаж се удължава 10 работни дни.', { _open: [10] }],
  ['АНЕКС №1. Към срока за монтаж се добавят 10 работни дни.', { _open: [10] }],
  ['АНЕКС №1. Монтажът се отлага за 10 работни дни.', { _open: [10] }],
  ['АНЕКС №1. Срокът за монтаж се удължава с 5 работни дни и става 25 работни дни.', { _open: [5, 25] }],
]));

test('one term for two things, other work, payments in any words: open', () => check([
  ['АНЕКС №1. Изпълнителят се задължава в срок до 30 работни дни да извърши доставката и монтажа.', { _open: [30] }],
  ['АНЕКС №1. Новият срок е 25 работни дни за монтаж и доставка.', { _open: [25] }],
  ['АНЕКС №1. Срокът за изпълнение се изменя на 30 работни дни за доставката и монтажа.', { _open: [30] }],
  ['АНЕКС №1. Страните договарят нови срокове: 24 работни дни за производство и доставка и 25 работни дни за монтаж.', { _open: [24, 25] }],
  ['АНЕКС №1. Демонтажът и монтажът се извършват в 15 работни дни.', { _open: [15] }],
  ['АНЕКС №1. Срокът за поддоставка на обкова е 7 работни дни.', { _open: [7] }],
  ['АНЕКС № 2\n1. Възложителят превежда на Изпълнителя сумата за монтажа в срок до 5 работни дни след подписване на приемо-предавателния протокол.', { _open: [5] }],
  ['АНЕКС №1. Сумата за доставката се превежда в 5 работни дни.', { _open: [5] }],
  ['АНЕКС №1. Възложителят издължава цената на монтажа в 5 работни дни.', { _open: [5] }],
]));

test('money: a change, a part, a price with ДДС, a penalty, cents in words — open, never the contract value', () => check([
  ['АНЕКС №1. Стойността на договора се увеличава със сума в размер на 7 910,02 евро.', { _open: ['€7910.02'] }],
  ['АНЕКС №1. Стойността на настоящия анекс е 2 500,00 евро без ДДС.', { _open: ['€2500'] }],
  ['АНЕКС №1\nП1\tПрозорец\tЕдинична стойност\t350,00 евро\tОбща стойност\t1 750,00 евро', { _open: ['€350', '€1750'] }],
  ['АНЕКС №1. Увеличението на стойността на договора е 2 500,00 евро.', { _open: ['€2500'] }],
  ['АНЕКС №1. Стойността на договора се увеличава с 10 %, т.е. 2 500,00 евро.', { _open: ['€2500'] }],
  ['АНЕКС №1. Към стойността на договора се добавят 2 500,00 евро.', { _open: ['€2500'] }],
  ['АНЕКС №1. Стойността на договора се увеличава с 2 500,00 евро и става 8 700,00 евро.', { _open: ['€2500', '€8700'] }],
  ['АНЕКС №1. Досегашната стойност на договора 25 410,02 евро се заменя с 27 910,02 евро.', { _open: ['€25410.02', '€27910.02'] }],
  ['АНЕКС №1. Отпада позиция П3 на стойност 700,00 евро без ДДС.', { _open: ['€700'] }],
  ['АНЕКС №1. Стойността на монтажа се увеличава на 3 000,00 евро.', { _open: ['€3000'] }],
  ['АНЕКС №1. Стойността на договора остава 27 910,02 евро. Гаранцията за изпълнение е 1 395,50 евро.', { _open: ['€27910.02', '€1395.5'] }],
  ['АНЕКС №1. Единичната стойност на прозорец тип П1 става 350,00 евро.', { _open: ['€350'] }],
  ['АНЕКС №1. Общата стойност на договора става 33 492,02 евро, с ДДС.', { _open: ['€33492.02'] }],
  ['АНЕКС №1. Общата стойност на договора става 33 492,02 евро вкл. ДДС.', { _open: ['€33492.02'] }],
  ['АНЕКС №1. Стойността на договора, вкл. ДДС, е 33 492,02 евро.', { _open: ['€33492.02'] }],
  ['АНЕКС №1. Стойност на договора (с ДДС) – 33 492,02 евро.', { _open: ['€33492.02'] }],
  ['АНЕКС №1. Стойността на договора се увеличава с 2 500,50 евро (две хиляди и петстотин евро и 50 евроцента).', { _open: ['€2500.5'] }],
]));

test('a long table: every amount comes open with its own row, read in linear time', () => {
  const row = i => `П${i}\tПрозорец 120/150\tЕдинична стойност\t350,00 евро\tОбща стойност\t1 750,00 евро\n`;
  const small = annexTerms('АНЕКС №1\n' + Array.from({ length: 8 }, (_, i) => row(i + 1)).join(''));
  assert.equal(small._open.length, 16, 'nothing lost: two amounts a row');
  for (const [k, o] of small._open.entries()) assert.ok(o.text.startsWith(`П${(k >> 1) + 1} |`) && o.text.includes(o.money === 350 ? '350,00' : '1 750,00'), `the text of €${o.money} is its row: ${o.text}`);
  const big = 'АНЕКС №1\n' + Array.from({ length: 1400 }, (_, i) => row(i + 1)).join('');   // ~100 KB, no full stops
  const t0 = performance.now(); const r = annexTerms(big); const ms = performance.now() - t0;
  assert.equal(r._open.length, 2800);
  assert.ok(ms < 1500, `100 KB read in ${Math.round(ms)} ms`);
});

// A Word file as Word writes it: a run tab (<w:tab/>), a tab stop of the paragraph (<w:tabs><w:tab w:pos/></w:tabs> — no
// character), a line break (<w:br/>), a non-breaking hyphen, a table of rows and cells (each cell its own paragraphs).
test('a Word tab, line break and table cell are boundaries, never glue', async () => {
  const r = t => `<w:r><w:t xml:space="preserve">${t}</w:t></w:r>`, p = (...runs) => `<w:p>${runs.join('')}</w:p>`;
  const tab = '<w:r><w:tab/></w:r>', br = '<w:r><w:br/></w:r>';
  const cell = (...paras) => `<w:tc><w:tcPr><w:tcW w:w="2000" w:type="dxa"/></w:tcPr>${paras.join('')}</w:tc>`;
  const body = [
    p(r('АНЕКС №1')),
    `<w:p><w:pPr><w:tabs><w:tab w:val="left" w:pos="720"/></w:tabs></w:pPr>${r('Позиция 3')}${tab}${r('120,00 евро')}</w:p>`,
    p(r('Позиция 4'), br, r('130,00 евро')),
    p(r('Приемо'), '<w:r><w:noBreakHyphen/></w:r>', r('предавателен протокол')),
    `<w:tbl><w:tr>${cell(p(r('Срок за')), p(r('монтаж')))}${cell(p(r('25 работни дни')))}</w:tr>`
      + `<w:tr>${cell(p(r('Доставка')))}${cell(p(r('10 работни дни')))}</w:tr></w:tbl>`,
    p(r('Общата стойност на договора става 6 820,00 евро без ДДС.')),
  ].join('');
  const zip = new JSZip();
  zip.file('word/document.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}</w:body></w:document>`);
  const read = await readDocumentText(await zip.generateAsync({ type: 'nodebuffer' }), 'aneks.docx', '');
  assert.equal(read.method, 'docx');
  // a tab in a paragraph and the paragraphs of one cell break the line without ending it (fifth review wf_33b7c541: a tab made
  // a paragraph read as a table row, a space between a cell's paragraphs glued „Позиция 3“ to „120,00 евро“)
  assert.equal(read.text, `АНЕКС №1\nПозиция 3${S}120,00 евро\nПозиция 4\n130,00 евро\nПриемо-предавателен протокол\nСрок за${S}монтаж\t25 работни дни\nДоставка\t10 работни дни\nОбщата стойност на договора става 6 820,00 евро без ДДС.`);
  // a row after a term's row that names no term may qualify it: the term comes open (eighth review wf_3c220bf8)
  assert.deepEqual(seen(annexTerms(read.text)), { total_net: 6820, _open: ['€120', '€130', 25, 10] });
});

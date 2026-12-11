// The eighth check of the annex reader (wf_3c220bf8, 11.12.2026) — a review of the seventh round, each finding reproduced by
// a second agent (27 confirmed, none refuted). The illnesses it found:
//  - this round's own patterns could hold the server: a test of the words before „работен ден“ split one crafted word at
//    every „ен“ (seconds for one short line), and the words of each open row searched the whole text for a space;
//  - a table's header was decided for the whole row („no digit anywhere“): a year, a date, „м2“ or „20%“ in one title made
//    the header a data row — the extension column was proposed as the new term, a whole bill of quantities was lost; a merged
//    (gridSpan) title moved every column; a row of words only replaced the header; a description with „евро“ in it became a
//    label over the column's own title;
//  - an amount right after „/“ or a glued letter was read from its second group of thousands (2 760,00 → 760); a label's
//    value lost its cents or was dropped when a range followed;
//  - capitals and Word's own marks decided what runs on: a capitalised qualifier row, a ➢ bullet, an auto-numbered condition
//    left a conditional term proposed; a citation („ОТНОСНО: Договор …“, „към Договор“, „изменен с Анекс № 1“) was taken
//    for the document's own title;
//  - the Word reader: text boxes were set off by a blank line, a box anchored in the term's own paragraph was moved away with
//    no trace, an inline box was cut out of its sentence, an empty <w:p/> ended nothing, every upload started a worker of its
//    own with no limit.
import test from 'node:test';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import { start, seedOffer } from './helpers.mjs';
import { annexTerms, factKindOf } from '../server/routes_brigade.js';
import * as docread from '../server/docread.js';

const { readDocumentText } = docread;
const seen = r => { if (!r) return r; const { _src, _open, ...terms } = r; return _open ? { ...terms, _open: _open.map(o => o.days ?? `€${o.money}`) } : terms; };
const check = cases => { for (const [text, want] of cases) assert.deepEqual(seen(annexTerms(text)), want, text); };
const timed = fn => { const t0 = performance.now(); const r = fn(); return [r, performance.now() - t0]; };
const ch = (...codes) => String.fromCharCode(...codes);
const ANCHOR = ch(0x2029);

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
const DATE = 'w:author="A" w:date="2027-01-10T10:00:00Z"';
const drawn = (kind, ...ps) => `<w:r><mc:AlternateContent><mc:Choice Requires="wps"><w:drawing><wp:${kind}><wps:txbx><w:txbxContent>${ps.join('')}</w:txbxContent></wps:txbx></wp:${kind}></w:drawing></mc:Choice><mc:Fallback><w:pict><v:shape><v:textbox><w:txbxContent>${ps.join('')}</w:txbxContent></v:textbox></v:shape></w:pict></mc:Fallback></mc:AlternateContent></w:r>`;
const box = (...ps) => drawn('anchor', ...ps), ibox = (...ps) => drawn('inline', ...ps);

test('no crafted word and no run without spaces holds the reader: every pattern and every row’s words stay linear', () => {
  const inputs = [
    'АНЕКС № 1\nМонтажът започва в срок до 1 ' + 'ен'.repeat(26) + 'а работен ден.',
    'Срокът е 1 ' + 'ен'.repeat(26) + 'х работен ден.',
    'АНЕКС № 1\n' + Array.from({ length: 5 }, () => 'Монтажът започва в срок до 1 ' + 'ин'.repeat(26) + 'а работен ден.').join('\n'),
    ('Стойност' + ch(0x200b) + '100' + ch(0x20ac) + ch(0x200b)).repeat(14000),
    ('100' + ch(0x20ac) + ';').repeat(40000),
    ('Позиция|100' + ch(0x20ac) + '|').repeat(15000),
    ('1' + ch(0x20ac) + ';').repeat(66000),
    'АНЕКС №1 ' + ('8700' + ch(0x20ac)).repeat(39990),
  ];
  annexTerms('АНЕКС № 1\nСрокът е 1 допълнителен работен ден.');
  for (const text of inputs) {
    const [got, ms] = timed(() => annexTerms(text));
    assert.ok(ms < 500, `${JSON.stringify(text.slice(0, 50))}… read in ${Math.round(ms)} ms`);
    for (const o of got?._open ?? []) assert.ok(o.text.length <= 300);
  }
});

test('a count before „работен ден“ is no count only when the words between name a unit or a frequency of their own', () => check([
  ['АНЕКС №1. Изпълнителят започва монтажа в срок до 1 следващ работен ден от уведомлението.', { _open: [1] }],
  ['АНЕКС №1. Срокът за монтаж се удължава с 1 цял работен ден.', { _open: [1] }],
  ['АНЕКС №1. Изпълнителят започва монтажа в срок до 1 (един) следващ работен ден от уведомлението.', { _open: [1] }],
  ['АНЕКС №1. Срокът за монтаж се удължава с 1 последващ работен ден.', { _open: [1] }],
  ['АНЕКС №1. Срокът за монтаж се удължава с 1 допълнителен работен ден.', { _open: [1] }],
  ['АНЕКС №1. Изпълнителят осигурява 1 бригада всеки работен ден.', null],
  ['АНЕКС №1. Достъпът до обекта е от 9 до 21 часа всеки работен ден.', null],
]));

test('a table’s header is decided cell by cell: a year, a date, „м2“ or „20%“ in a title keeps it a header', () => check([
  // the header still names the column: an extension, the old term — never proposed as the new term
  ['АНЕКС №1\nДейност\tУдължение за 2027 г.\nМонтаж\t10 работни дни', { _open: [10] }],
  ['АНЕКС №1\nДейност\tСрок по Договора от 01.10.2026 г.\nМонтаж\t20 работни дни', { _open: [20] }],
  ['АНЕКС №1\nСроковете по чл. 4 от Договора се удължават, както следва:\nДейност съгласно Приложение 1\tУдължение (работни дни)\nМонтаж\t10 работни дни', { _open: [10] }],
  ['АНЕКС №1\nДейност\tУдължение, считано от 15.01.2027 г.\nМонтаж\t10 работни дни', { _open: [10] }],
  ['АНЕКС № 1\nДейност\tУдължение с Анекс 1\nМонтаж\t10 работни дни', { _open: [10] }],
  // a row whose cells do not stand under the header's is no known form
  ['АНЕКС № 1\nДейност\tНов срок\tУдължение (работни дни)\nМонтаж\t10 работни дни', { _open: [10] }],
  ['АНЕКС № 1\nДейност\tСрок\n1.\tМонтаж\t10 работни дни', { _open: [10] }],
  // a title with a unit’s exponent, a percent, a year still heads its column — the amounts and counts under it come open
  ['АНЕКС № 1\nКоличествено-стойностна сметка\n№\tНаименование\tК-во (м2)\tЕд. цена (евро/м2)\tСтойност (евро)\n1\tДемонтаж на стара дограма\t24\t12,00\t288,00\n2\tМонтаж на нова дограма\t24\t45,00\t1 080,00', { _open: ['€12', '€288', '€45', '€1080'] }],
  ['АНЕКС № 1\nДейност\tСтойност без ДДС (евро)\tДДС 20% (евро)\tСтойност с ДДС (евро)\nДопълнителни работи\t2 300,00\t460,00\t2 760,00', { _open: ['€2300', '€460', '€2760'] }],
  ['АНЕКС № 1\nДейност\tМ2\tСрок (работни дни)\nМонтаж\t120\t25', { _open: [25] }],
  ['АНЕКС № 1\nДейност\tКоличество, м2\tСрок (работни дни)\nМонтаж\t120\t25', { _open: [25] }],
  ['АНЕКС № 1\nДопълнителни работи:\n№\tДейност\tПлощ (м2)\tЕд. цена (евро)\tСтойност (евро)\n1\tДоставка и монтаж на дограма\t24\t120,00\t2 880,00\n2\tДемонтаж на стара дограма\t24\t12,00\t288,00', { _open: ['€120', '€2880', '€12', '€288'] }],
  ['АНЕКС № 1\nДейност\tСрок (работни дни)\tСтойност с 20% ДДС (евро)\nМонтаж\t25\t10 440,00', { _open: [25, '€10440'] }],
  ['АНЕКС № 1\nВид работа\tК-во (м3)\tСтойност (евро без ДДС)\nИзкоп\t35\t875,00', { _open: ['€875'] }],
]));

test('a row of words only keeps the header unless it titles the columns itself', () => {
  check([
    ['АНЕКС № 1\nСроковете се изменят, както следва:\nДейност\tСрок (работни дни)\nПроизводство и доставка\tбез промяна\nМонтаж\t25', { _open: [25] }],
    ['АНЕКС № 1\nДейност\tСрок (работни дни)\nЕтап I – подготовка\t\nДемонтаж\t5\nЕтап II – изпълнение\t\nМонтаж\t25', { _open: [5, 25] }],
    // a new header of its own still reads nothing under it (seventh review)
    ['АНЕКС №1\nДейност\tСрок (работни дни)\nМонтаж\t25\nПозиция\tКоличество\n1\t120', { _open: [25] }],
  ]);
  assert.ok(seen(annexTerms('АНЕКС № 1\nДейност\tСрок (работни дни)\n\tпо договор\tс анекса\nМонтаж\t20\t25'))?._open?.includes(20));
});

test('a label is a title its unit closes; a column the header titles keeps its title', () => {
  const kss = annexTerms('АНЕКС № 1\nДопълнителни работи:\n№\tНаименование\tЕд. м.\tК-во\tЕд. цена (евро)\tСтойност (евро)\n1\tДоставка и монтаж на PVC евро прозорци\tбр.\t12\t350,00\t4 200,00\n2\tДемонтаж на стара дограма\tбр.\t12\t25,00\t300,00');
  assert.deepEqual(seen(kss), { _open: ['€350', '€4200', '€25', '€300'] });
  assert.ok(kss._open[0].text.startsWith('Ед. цена (евро): '), kss._open[0].text);
  check([
    ['АНЕКС № 1\nНеустойка за всеки просрочен работен ден, евро\t50', { _open: ['€50'] }],
    ['АНЕКС № 1\nПоказател\tСтойност (евро)\nНеустойка за всеки просрочен работен ден\t50,00\nНова обща стойност на договора\t11 000,00', { _open: ['€50', '€11000'] }],
  ]);
});

test('under a days title only a count of days is read — no weeks, years or crews', () => check([
  ['АНЕКС № 1\nДейност\tСрок (работни дни)\nМонтаж\t3 седмици', null],
  ['АНЕКС № 1\nДейност\tСрок (работни дни)\nГаранция\t5 години', null],
  ['АНЕКС № 1\nДейност\tСрок (работни дни)\nМонтаж\t3 календарни седмици', null],
  ['АНЕКС № 1\nСрок за монтаж (работни дни)\t25\tот 2 бригади', { _open: [25] }],
  ['АНЕКС № 1\nДейност\tСрок (работни дни)\nМонтаж\t25 дни', { _open: [25] }],
]));

test('an amount is read whole: never from its second group of thousands, never without its cents', () => check([
  ['АНЕКС № 1\nЦената на допълнителните работи е 2 300,00 евро без ДДС /2 760,00 евро с ДДС/.', { _open: ['€2300', '€2760'] }],
  ['АНЕКС № 1\nСтойност без ДДС/с ДДС: 8 700,00/10 440,00 евро.', { _open: ['€10440'] }],
  ['АНЕКС № 1\nЕд. цена/обща стойност: 12,00/288,00 евро.', { _open: ['€288'] }],
  ['АНЕКС № 1\nДемонтаж на стара дограма – 24х12,00 евро = 288,00 евро.', { _open: ['€12', '€288'] }],
  ['АНЕКС № 1\nДопълнителни работи: 2 300,00 евро без ДДС/2 760,00 евро с ДДС.', { _open: ['€2300', '€2760'] }],
  ['АНЕКС № 1\nДемонтаж – 24м2х1 200,00 евро.', { _open: ['€1200'] }],
  // still: a code, a unit's exponent
  ['АНЕКС № 1\nДоставка на бетон C25/30 120,00 евро/м3.', { _open: ['€120'] }],
  ['АНЕКС № 1\nДопълнителен изкоп 35 м3 875,00 евро без ДДС.', { _open: ['€875'] }],
  // a label's value: with its cents, whatever follows it
  ['АНЕКС № 1\nСтойност на допълнителните работи (евро без ДДС): 2 300,50 – 10 % от стойността на договора.', { _open: ['€2300.5'] }],
  ['АНЕКС № 1\nСума (EUR): 2 610,50 - 15.01.2027 г.', { _open: ['€2610.5'] }],
  ['АНЕКС № 1\nАванс (EUR): 2 610,50 - 30 % от стойността.', { _open: ['€2610.5'] }],
]));

test('a range of working days after a days label comes open; phones and clock hours stay out', () => check([
  ['АНЕКС № 1\nСрок за монтаж (работни дни): 25 – 30 при лошо време.', { _open: [25] }],
  ['АНЕКС № 1\nСрок за монтаж (работни дни): 25 – 30.', { _open: [25] }],
  ['АНЕКС № 1\nСрок за монтаж, работни дни – 25 – 30 при неблагоприятни условия.', { _open: [25] }],
  ['АНЕКС №1. Телефон за връзка (в работни дни): 0888 123 456', null],
  ['АНЕКС №1. Работно време (работни дни): 8 – 17 часа.', null],
  ['АНЕКС №1. Работно време (работни дни): 8:00 – 17:00 ч.', null],
]));

test('what runs on is decided by what it is, not by its capital or its mark', async () => {
  const table = 'АНЕКС № 1\nСроковете по чл. 4 от Договора се изменят, както следва:\n№\tДейност\tСрок\n1.\tПроизводство и доставка\t30 работни дни\n2.\tМонтаж\t25 работни дни\n\t';
  check([
    // a qualifier row names no term: it runs on from the term row whatever its case
    [table + 'При неблагоприятни метеорологични условия\t40 работни дни', { prod_delivery_days: 30, _open: [25, 40] }],
    [table + '– При неблагоприятни метеорологични условия\t40 работни дни', { prod_delivery_days: 30, _open: [25, 40] }],
    // an unfinished term sentence goes on into its conditions: a Word mark, a capital after a letter, a dash, an automatic number
    ['АНЕКС № 1\nСрокът за монтаж се удължава до 40 работни дни\n' + ch(0x25a0) + ' при неблагоприятни метеорологични условия;', { _open: [40] }],
    ['АНЕКС № 1\nСрокът за монтаж се удължава до 40 работни дни\nа) При неблагоприятни метеорологични условия;\nб) При спиране на работата по искане на Възложителя.', { _open: [40] }],
    ['АНЕКС № 1\nСрокът за монтаж се удължава до 40 работни дни\n– При неблагоприятни метеорологични условия.', { _open: [40] }],
    ['АНЕКС № 1\nСрокът за монтаж се удължава до 40 работни дни\nПри неблагоприятни метеорологични условия;', { _open: [40] }],
    // still parts of their own: finished sentences, a signature in capitals, an item after a table
    ['АНЕКС № 1\nСрокът за монтаж се изменя на 25 работни дни.\nСрокът за производство и доставка се изменя на 30 работни дни.', { install_days: 25, prod_delivery_days: 30 }],
    ['АНЕКС № 1\nСрокът за монтаж се променя на 25 работни дни\nВЪЗЛОЖИТЕЛ: ………………', { install_days: 25 }],
    // the first item under a title in words or a dated line runs on from it: such a line cannot be told from a condition
    // (ninth check wf_91008e5a-12b reversed the eighth round here — a list under a condition was proposed)
    ['АНЕКС № 1\nкъм Договор № 15 от 01.10.2026 г.\n1. срокът за монтаж се изменя на 25 работни дни;\n2. срокът за производство и доставка се изменя на 30 работни дни.', { prod_delivery_days: 30, _open: [25] }],
    ['АНЕКС № 1\nСрокове за изпълнение\n1. срокът за монтаж се изменя на 25 работни дни;\n2. срокът за производство и доставка се изменя на 30 работни дни.', { prod_delivery_days: 30, _open: [25] }],
    ['АНЕКС № 1\nСтраните се споразумяха:\nДейност\tСрок\nПроизводство и доставка\t30 работни дни\nа) Срокът за монтаж се променя на 25 работни дни.\nб) Общата стойност на договора става 8 700,00 евро без ДДС.', { install_days: 25, prod_delivery_days: 30, total_net: 8700 }],
  ]);
  const bullets = await read(p(r('АНЕКС № 1')) + p(r('Срокът за монтаж се удължава до 40 работни дни')) +
    p('<w:r><w:sym w:font="Wingdings" w:char="F0D8"/></w:r><w:r><w:tab/></w:r>', r('при неблагоприятни метеорологични условия;')) +
    p('<w:r><w:sym w:font="Wingdings" w:char="F0D8"/></w:r><w:r><w:tab/></w:r>', r('при спиране на работата по искане на Възложителя.')));
  const got = annexTerms(bullets);
  assert.deepEqual(seen(got), { _open: [40] });
  assert.ok(got._open[0].text.includes('при неблагоприятни'), got._open[0].text);
});

test('the words of a number read under a header show the rows that run on with it', () => {
  const got = annexTerms('АНЕКС № 1\nДейност\tСрок (работни дни)\nМонтаж\t25\nпри неблагоприятни метеорологични условия\t40')._open;
  assert.deepEqual(got.map(o => o.days), [25, 40]);
  for (const o of got) assert.equal(o.text, 'Срок (работни дни): Монтаж | 25 | при неблагоприятни метеорологични условия | 40');
});

// The two tests below pin the eighth round's kind rule, which the ninth check (wf_91008e5a-12b) undid: read right as a letter,
// a letter's FIRST date (its outgoing number's, its contract's) became a readiness date a person could confirm, and the title
// rule read contracts and acts as other kinds. They wait on the operator's decision to read a document's date from a known
// form (CHANGELOG 2026-12-11, open questions).
const KIND_TODO = { todo: 'waits on the operator: a dated fact read from a known form before a letter is read as a letter' };
test('a document’s kind is its own title, never a document it cites', KIND_TODO, () => {
  const letter = ['„СТРОЙ ИНЖЕНЕРИНГ“ ЕООД, ЕИК 201234567', 'гр. София 1000, ул. „Витоша“ № 15', 'Изх. № 45/05.12.2026 г.', 'ДО „ИНВЕСТ ПРОПЪРТИС“ АД',
    'ОТНОСНО: Договор № 15/01.10.2026 г. за изработка и монтаж на алуминиева дограма', 'Уважаеми г-н Петров,',
    'С настоящото писмо Ви уведомяваме, че обектът е в готовност за монтаж на дограмата, считано от 10.12.2026 г.'].join('\n');
  assert.equal(factKindOf(letter), 'readiness_date');
  assert.equal(factKindOf('Приложение № 3 към Договор № 15/01.10.2026 г.\nПРИЕМО-ПРЕДАВАТЕЛЕН ПРОТОКОЛ\nДнес, 10.12.2026 г., в гр. София, долуподписаните: …'), 'ppp_date');
  assert.equal(factKindOf('Във връзка с уведомление изх. № 45/05.12.2026 г. за готовност на обекта\nПРИЕМО-ПРЕДАВАТЕЛЕН ПРОТОКОЛ\nДнес, 10.12.2026 г., …'), 'ppp_date');
  assert.equal(factKindOf(['ДО „ИНВЕСТ ПРОПЪРТИС“ АД', 'ОТНОСНО: Уведомление за готовност по Договор № 15/01.10.2026 г., изменен с Анекс № 1 от 10.11.2026 г.',
    'С настоящото писмо Ви уведомяваме, че обектът е в готовност за монтаж на дограмата, считано от 10.12.2026 г.'].join('\n')), 'readiness_date');
  assert.equal(factKindOf('АНЕКС № 1\nкъм Договор № 15/01.10.2026 г.\nСрокът за монтаж се променя на 25 работни дни.'), 'annex_terms');
});

test('a Section А „Документ“ that cites its contract or its annex is read for its own kind', KIND_TODO, async () => {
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
      return t.db.prepare('SELECT fact FROM document_facts WHERE document_id = ?').all(data.id).map(f => f.fact);
    };
    assert.deepEqual(await upload('pismo1.docx', ['„СТРОЙ ИНЖЕНЕРИНГ“ ЕООД', 'Изх. № 45/05.12.2026 г.', 'ДО „ИНВЕСТ ПРОПЪРТИС“ АД', 'ОТНОСНО: Договор № 15/01.10.2026 г. за изработка и монтаж на алуминиева дограма',
      'С настоящото писмо Ви уведомяваме, че обектът е в готовност за монтаж на дограмата, считано от 10.12.2026 г.']), ['readiness_date']);
    assert.deepEqual(await upload('pismo2.docx', ['ДО „ИНВЕСТ ПРОПЪРТИС“ АД', 'ОТНОСНО: Уведомление за готовност по Договор № 15/01.10.2026 г., изменен с Анекс № 1 от 10.11.2026 г.',
      'С настоящото писмо Ви уведомяваме, че обектът е в готовност за монтаж на дограмата, считано от 10.12.2026 г. Моля, в срок от 5 работни дни да осигурите достъп до обекта.']), ['readiness_date']);
  } finally { await t.stop(); }
});

test('Word: text boxes are no paragraph gap; a box anchored in a paragraph marks it; an inline box is read in its line', async () => {
  assert.equal(docread.ANCHOR, ANCHOR, 'the Word reader marks where a floating box with text is anchored');
  // boxes of one anchor paragraph (a layout-keeping conversion): the condition in the next box still runs on
  const three = await read('<w:p>' + box(p(r('АНЕКС № 1'))) + box(p(r('Срокът за монтаж се удължава до 40 работни дни'))) + box(p(r('– при неблагоприятни метеорологични условия.'))) + '</w:p>');
  assert.ok(!three.includes('\n\n'), JSON.stringify(three));
  assert.deepEqual(seen(annexTerms(three)), { _open: [40] });
  const money = await read('<w:p>' + box(p(r('АНЕКС № 1'))) + box(p(r('Общата стойност на договора става 8 700,00 евро без ДДС'))) + box(p(r('след приемане на допълнителните работи.'))) + '</w:p>');
  assert.deepEqual(seen(annexTerms(money)), { _open: ['€8700'] });
  // a box anchored in the term's own paragraph may qualify it: the term comes open
  const sign = p(r('ВЪЗЛОЖИТЕЛ: ………………')) + p(r('ИЗПЪЛНИТЕЛ: ………………'));
  const anchored = await read(p(r('АНЕКС № 1')) + p(r('Срокът за монтаж се удължава до 40 работни дни'), box(p(r('– при неблагоприятни метеорологични условия.')))) + sign);
  assert.ok(anchored.includes('40 работни дни' + ANCHOR), JSON.stringify(anchored));
  assert.deepEqual(seen(annexTerms(anchored)), { _open: [40] });
  const anchoredMoney = await read(p(r('АНЕКС № 1')) + p(r('Общата стойност на договора става 8 700,00 евро без ДДС'), box(p(r('след приемане на допълнителните работи.')))) + sign);
  assert.deepEqual(seen(annexTerms(anchoredMoney)), { _open: ['€8700'] });
  // an empty box (a picture's frame) marks nothing
  const empty = await read(p(r('АНЕКС № 1')) + p(r('Срокът за монтаж се променя на 25 работни дни.'), box(p(''))));
  assert.deepEqual(seen(annexTerms(empty)), { install_days: 25 });
  // an inline box stands in its line like a character
  const inline = await read(p(r('АНЕКС № 1')) + p(r('Срокът за монтаж се променя на '), ibox(p(r('25'))), r(' работни дни.')) + sign);
  assert.ok(!inline.includes('\n25'), JSON.stringify(inline));
  assert.deepEqual(seen(annexTerms(inline)), { install_days: 25 });
  const inlineMoney = await read(p(r('АНЕКС № 1')) + p(r('Общата стойност на договора става '), ibox(p(r('8 700,00'))), r(' евро без ДДС.')) + sign);
  assert.deepEqual(seen(annexTerms(inlineMoney)), { total_net: 8700 });
  const glued = await read(p(r('АНЕКС № 1')) + p(r('Позиция 3'), ibox(p(r('120,00 евро')))));
  assert.deepEqual(seen(annexTerms(glued)), { _open: ['€120'] });
});

test('Word: an empty paragraph <w:p/> ends a paragraph like any other', async () => {
  const del = `<w:p><w:pPr><w:rPr><w:del w:id="5" ${DATE}/></w:rPr></w:pPr>`;
  const empty = '<w:p w:rsidR="00F53F5E" w:rsidRDefault="00F53F5E"/>';
  const a = await read(p(r('АНЕКС № 1')) + del + r('Срокът за монтаж се променя на 25 работни дни.') + '</w:p>' + empty + p(r('Общата стойност на договора става 8 700,00 евро без ДДС.')));
  assert.equal(a, 'АНЕКС № 1\nСрокът за монтаж се променя на 25 работни дни.\nОбщата стойност на договора става 8 700,00 евро без ДДС.');
  assert.deepEqual(seen(annexTerms(a)), { install_days: 25, total_net: 8700 });
  const b = await read(p(r('АНЕКС № 1')) + p(r('Срокът за монтаж се променя на 25 работни дни.')) + del + r('Допълнителни работи по позиция 3') + '</w:p>' + empty + p(r('120,00 евро без ДДС')));
  assert.deepEqual(seen(annexTerms(b)), { install_days: 25, _open: ['€120'] });
  assert.equal(await read(p(r('Първи.')) + empty + p(r('Втори.'))), 'Първи.\n\nВтори.');
});

test('Word: a merged title spans its columns, an empty last cell is a cell — the text’s columns are the table’s', async () => {
  const span = '<w:tc><w:tcPr><w:gridSpan w:val="2"/></w:tcPr>' + p(r('Дейност')) + '</w:tc>';
  const text = await read(p(r('АНЕКС № 1')) + p(r('Сроковете по Договора се удължават, както следва:')) +
    tbl(row(span, cell(p(r('Удължение (работни дни)')))), row(cell(p(r('1.'))), cell(p(r('Монтаж'))), cell(p(r('10 работни дни'))))) + p(r('Всички останали условия остават непроменени.')));
  assert.equal(text, 'АНЕКС № 1\nСроковете по Договора се удължават, както следва:\nДейност\t\tУдължение (работни дни)\n1.\tМонтаж\t10 работни дни\nВсички останали условия остават непроменени.');
  assert.deepEqual(seen(annexTerms(text)), { _open: [10] });
  const remark = await read(p(r('АНЕКС № 1')) + tbl(row(cell(p(r('Дейност'))), cell(p(r('Срок'))), cell(p(r('Забележка')))), row(cell(p(r('Монтаж'))), cell(p(r('25 работни дни'))), cell(p()))));
  assert.equal(remark, 'АНЕКС № 1\nДейност\tСрок\tЗабележка\nМонтаж\t25 работни дни\t');
  assert.deepEqual(seen(annexTerms(remark)), { install_days: 25 });
});

test('Word: a fixed few workers read .docx files — the rest wait in a bounded queue, never a thread each', async () => {
  assert.equal(typeof docread.docxLoad, 'function', 'docread reports its workers');
  const buf = await zip(HEAD + p(r('АНЕКС №1')) + p(r('Срокът за монтаж се променя на 25 работни дни. '.repeat(2000))) + TAIL);
  const { max, queue } = docread.docxLoad();
  assert.ok(max >= 1 && max <= 4 && queue >= max, JSON.stringify(docread.docxLoad()));
  let peak = 0;
  const tick = setInterval(() => { peak = Math.max(peak, docread.docxLoad().running); }, 1);
  const n = max + queue + 3, got = await Promise.all(Array.from({ length: n }, () => readDocumentText(buf, 'a.docx', '')));
  clearInterval(tick);
  assert.ok(peak >= 1 && peak <= max, `peak ${peak} workers`);
  const read = got.filter(Boolean);
  assert.equal(read.length, max + queue, 'the ones over the queue are read by a person');
  for (const g of read) assert.ok(g.text.startsWith('АНЕКС №1\nСрокът за монтаж'));
  for (let k = 0; k < 300 && docread.docxLoad().running; k++) await new Promise(res => setTimeout(res, 10));
  assert.deepEqual({ running: docread.docxLoad().running, waiting: docread.docxLoad().waiting }, { running: 0, waiting: 0 }, 'no worker outlives its read');
  assert.ok((await readDocumentText(buf, 'a.docx', ''))?.text.startsWith('АНЕКС №1'));
});

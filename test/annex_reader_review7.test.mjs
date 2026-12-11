// The seventh check of the annex reader (wf_5f362733, 11.12.2026) — a review of the sixth review's fixes, each finding
// reproduced by a second agent. The illnesses it found:
//  - a document read could still hold or kill the server: nested text boxes copied their text at every level, an unbounded
//    styles.xml or a run of unclosed tags filled the heap, a header's words were copied into every row under it — the read
//    ran on the server's own thread with no budget and no cap on what a zip entry unpacks to;
//  - malformed XML lost the whole text (a paragraph property outside a paragraph, many boxes spread into one call) or glued
//    it (a box closed only by its parent);
//  - a text box line stood between a sentence and its condition, a moved-away paragraph left a blank line, a run-on paragraph
//    ran into a table — and a conditional term was proposed;
//  - this round's own reading rules lost counts („10 допълнителни⏎работни дни“, „25-те работни дни“), took a date for the
//    amount after a currency sign, read phones and hours after a label, read under a header that is no header;
//  - a known form was proposed though its table's header says it is an extension or the old term, though its digits and
//    its words disagree, though a qualifier row, a lettered condition or a lowercase paragraph runs on from it.
import test from 'node:test';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import { annexTerms, factKindOf } from '../server/routes_brigade.js';
import { readDocumentText, SOFT_BREAK as S, ANCHOR } from '../server/docread.js';

const seen = r => { if (!r) return r; const { _src, _open, ...terms } = r; return _open ? { ...terms, _open: _open.map(o => o.days ?? `€${o.money}`) } : terms; };
const check = cases => { for (const [text, want] of cases) assert.deepEqual(seen(annexTerms(text)), want, text); };
const timed = fn => { const t0 = performance.now(); const r = fn(); return [r, performance.now() - t0]; };
const ch = (...codes) => String.fromCharCode(...codes);

const NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:wps="http://schemas.microsoft.com/office/word/2010/wordprocessingShape"';
const HEAD = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document ${NS}><w:body>`, TAIL = '</w:body></w:document>';
const zip = async (documentXml, stylesXml) => {
  const z = new JSZip();
  z.file('word/document.xml', documentXml);
  if (stylesXml != null) z.file('word/styles.xml', stylesXml);
  return z.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE', compressionOptions: { level: 9 } });
};
const read = async (body, raw) => (await readDocumentText(await zip(raw ?? HEAD + body + TAIL), 'aneks.docx', ''))?.text ?? null;
const r = t => `<w:r><w:t xml:space="preserve">${t}</w:t></w:r>`, p = (...runs) => `<w:p>${runs.join('')}</w:p>`;
const cell = (...ps) => `<w:tc>${ps.join('')}</w:tc>`, row = (...cs) => `<w:tr>${cs.join('')}</w:tr>`, tbl = (...rs) => `<w:tbl>${rs.join('')}</w:tbl>`;
const DATE = 'w:author="A" w:date="2027-01-10T10:00:00Z"';
const box = (...ps) => `<w:r><mc:AlternateContent><mc:Choice Requires="wps"><w:drawing><wp:anchor><wps:txbx><w:txbxContent>${ps.join('')}</w:txbxContent></wps:txbx></wp:anchor></w:drawing></mc:Choice><mc:Fallback><w:pict><v:shape><v:textbox><w:txbxContent>${ps.join('')}</w:txbxContent></v:textbox></v:shape></w:pict></mc:Fallback></mc:AlternateContent></w:r>`;
const sym = (font, code) => `<w:r><w:sym w:font="${font}" w:char="${code}"/></w:r>`;
// the longest pause of this thread while fn runs: a read that runs here holds every other request that long
async function longestPause(fn) {
  let last = performance.now(), worst = 0;
  const tick = setInterval(() => { const now = performance.now(); worst = Math.max(worst, now - last); last = now; }, 5);
  try { return [await fn(), () => worst]; } finally { clearInterval(tick); worst = Math.max(worst, performance.now() - last); }
}

test('Word: no file holds the server or kills it — nested boxes, an unbounded styles.xml, unclosed tags, a deflate bomb', async () => {
  const say = p(r('АНЕКС №1')) + p(r('Срокът за монтаж се променя на 25 работни дни.'));
  const files = [
    ['nested boxes', HEAD + p(r('АНЕКС №1')) + ('<w:p><w:r><w:t>' + 'Срокът за монтаж '.repeat(4) + '</w:t></w:r><w:r><w:txbxContent>').repeat(20000) + '</w:txbxContent></w:r></w:p>'.repeat(20000) + TAIL],
    ['boxes never closed', HEAD + p(r('АНЕКС №1')) + ('<w:txbxContent><w:p><w:r><w:t>' + 'Срокът за монтаж '.repeat(4) + '</w:t></w:r></w:p>').repeat(20000) + TAIL],
    ['unclosed tags', HEAD + say + '<a>'.repeat(4_000_000) + TAIL],
    ['a deflate bomb', HEAD + say + '<w:p><w:r><w:t>x</w:t></w:r></w:p>'.repeat(3_000_000) + TAIL],
  ];
  for (const [name, xml] of files) {
    const buf = await zip(xml);
    const [got, pause] = await longestPause(() => readDocumentText(buf, 'aneks.docx', ''));
    assert.ok(pause() < 250, `${name}: the server paused ${Math.round(pause())} ms`);
    if (got) assert.ok(got.text.startsWith('АНЕКС №1'), `${name}: ${got.text.slice(0, 60)}`);
  }
  const styles = `<?xml version="1.0"?><w:styles ${NS}>` + '<a>'.repeat(10_000_000);
  const buf = await zip(HEAD + say + TAIL, styles);
  const [got, pause] = await longestPause(() => readDocumentText(buf, 'aneks.docx', ''));
  assert.ok(pause() < 250, `styles.xml: the server paused ${Math.round(pause())} ms`);
  assert.equal(got?.text, 'АНЕКС №1\nСрокът за монтаж се променя на 25 работни дни.', 'an unreadable styles.xml never costs the text');
});

test('Word: odd XML keeps the text — properties outside a paragraph, many boxes, a box or a paragraph closed only by its parent', async () => {
  const say = p(r('АНЕКС №1')) + p(r('Срокът за монтаж се променя на 25 работни дни.'));
  assert.equal(await read(say + '<w:pPr><w:rPr><w:vanish/></w:rPr></w:pPr>'), 'АНЕКС №1\nСрокът за монтаж се променя на 25 работни дни.');
  assert.equal(await read(say + `<w:tbl><w:tr><w:tc><w:pPr><w:rPr><w:del w:id="1" ${DATE}/></w:rPr></w:pPr>${p(r('x'))}</w:tc></w:tr></w:tbl>`), 'АНЕКС №1\nСрокът за монтаж се променя на 25 работни дни.\nx');
  const many = await read(say + '<w:p><w:r><w:t>Текст</w:t></w:r>' + '<w:r><w:txbxContent><w:p><w:r><w:t>x</w:t></w:r></w:p></w:txbxContent></w:r>'.repeat(200000) + '</w:p>');
  assert.ok(many?.startsWith('АНЕКС №1\nСрокът за монтаж се променя на 25 работни дни.\nТекст'), String(many).slice(0, 80));
  // a box closed only by its parent: its text is the box's, the paragraph's text after the box is the paragraph's
  const a = await read(p(r('АНЕКС №1')) + '<w:p>' + r('Позиция 3') + '<w:r><w:pict><v:textbox><w:txbxContent>' + p(r('120,00 евро')) + '</v:textbox></w:pict></w:r></w:p>' + p(r('Срокът за монтаж става 25 работни дни.')));
  assert.ok(!a.includes('3120') && a.includes('Позиция 3' + ANCHOR + '\n'), a);
  assert.deepEqual(seen(annexTerms(a)), { install_days: 25, _open: ['€120'] });
  const c = await read(p(r('АНЕКС №1')) + '<w:p>' + r('Общата стойност на договора става') + '<w:r><w:pict><v:textbox><w:txbxContent>' + p(r('Строй Инвест ЕООД')) + '</v:textbox></w:pict></w:r>' + r(' 8 700,00 евро без ДДС.') + '</w:p>');
  assert.ok(c.includes('Общата стойност на договора става' + ANCHOR + ' 8 700,00 евро без ДДС.'), c);
  // a paragraph closed only by its parent still ends, and its boxes are read — the term beside its box comes open (eighth review)
  const d = await read('<w:p>' + r('Срокът за монтаж се променя на 25 работни дни.') + '<w:r><w:txbxContent>' + p(r('Общата стойност на договора става 8 700,00 евро без ДДС.')) + '</w:txbxContent></w:r>');
  assert.deepEqual(seen(annexTerms('АНЕКС №1\n' + d)), { total_net: 8700, _open: [25] });
  const e = await read(p(r('АНЕКС №1')) + tbl(row('<w:tc><w:p>' + r('Монтаж') + '<w:r><w:txbxContent>' + p(r('8 700,00 евро')) + '</w:txbxContent></w:r></w:tc>', cell(p(r('25 работни дни'))))));
  assert.ok(e.includes('8 700,00 евро'), e);
});

test('Word: a text box is read after the body — it never stands between a sentence and its condition', async () => {
  const cond = p(r('– при неблагоприятни метеорологични условия.'));
  for (const where of ['start', 'end']) {
    const host = where === 'start' ? p(box(p(r('Строй Инвест ЕООД'))), r('Срокът за монтаж се удължава до 40 работни дни')) : p(r('Срокът за монтаж се удължава до 40 работни дни'), box(p(r('Строй Инвест ЕООД'))));
    const text = await read(p(r('АНЕКС № 1')) + host + cond);
    assert.equal(text, where === 'start' ? 'АНЕКС № 1\n' + ANCHOR + 'Срокът за монтаж се удължава до 40 работни дни\n– при неблагоприятни метеорологични условия.\nСтрой Инвест ЕООД'
      : 'АНЕКС № 1\nСрокът за монтаж се удължава до 40 работни дни' + ANCHOR + '\n– при неблагоприятни метеорологични условия.\nСтрой Инвест ЕООД');
    assert.deepEqual(seen(annexTerms(text)), { _open: [40] });
  }
  const money = await read(p(r('АНЕКС № 1')) + p(box(p(r('Печат'))), r('Общата стойност на договора става 8 700,00 евро без ДДС')) + p(r('– след приемане на допълнителните работи.')));
  assert.deepEqual(seen(annexTerms(money)), { _open: ['€8700'] });
  const comma = await read(p(r('АНЕКС № 1')) + p(r('Срокът за монтаж се удължава до 40 работни дни,'), box(p(r('Строй Инвест ЕООД')))) + p(r('при неблагоприятни метеорологични условия.')));
  assert.equal(annexTerms(comma)._open[0].text, 'Срокът за монтаж се удължава до 40 работни дни, при неблагоприятни метеорологични условия.');
});

test('Word: a moved-away paragraph goes with its mark; a run-on paragraph ends before a table', async () => {
  const moved = await read(p(r('АНЕКС №1')) + p(r('Срокът за монтаж се удължава до 40 работни дни')) + `<w:p><w:pPr><w:rPr><w:moveFrom w:id="7" ${DATE}/></w:rPr></w:pPr><w:moveFrom w:id="8" ${DATE}><w:r><w:t>Гаранционният срок е 5 години.</w:t></w:r></w:moveFrom></w:p>` + p(r('– при неблагоприятни метеорологични условия.')));
  assert.equal(moved, 'АНЕКС №1\nСрокът за монтаж се удължава до 40 работни дни\n– при неблагоприятни метеорологични условия.');
  assert.deepEqual(seen(annexTerms(moved)), { _open: [40] });
  const table = tbl(row(cell(p(r('Монтаж'))), cell(p(r('25 работни дни')))), row(cell(p(r('Производство и доставка'))), cell(p(r('30 работни дни')))));
  const deleted = await read(p(r('АНЕКС №1')) + p(r('Сроковете се изменят, както следва:')) + `<w:p><w:pPr><w:rPr><w:del w:id="9" ${DATE}/></w:rPr></w:pPr>` + box(p(r('Изх. № 15')), p(r('гр. София'))) + '</w:p>' + table);
  assert.deepEqual(seen(annexTerms(deleted)), { install_days: 25, prod_delivery_days: 30 });
  const hidden = await read(p(r('АНЕКС №1')) + '<w:p><w:pPr><w:rPr><w:vanish/><w:specVanish/></w:rPr></w:pPr>' + r('Срокове за изпълнение') + '</w:p>' + table);
  assert.ok(hidden.startsWith('АНЕКС №1\nСрокове за изпълнение\nМонтаж\t25 работни дни'), hidden);
  assert.deepEqual(seen(annexTerms(hidden)), { install_days: 25, prod_delivery_days: 30 });
});

test('Word: symbols of the Wingdings font are their characters; an unknown symbol stops no reading', async () => {
  const boxes = await read(p(r('АНЕКС № 1')) + p(r('Срокът за монтаж се променя на 25 работни дни.')) + p(r('Сума за плащане: 8 700,00 '), sym('Wingdings', 'F0FE'), r(' EUR '), sym('Wingdings', 'F0A8'), r(' BGN')));
  assert.ok(boxes.includes('8 700,00 ' + ch(0x2611) + ' EUR ' + ch(0x2610) + ' BGN'), boxes);
  assert.deepEqual(seen(annexTerms(boxes)), { install_days: 25, _open: ['€8700'] });
  const bullet = await read(p(r('АНЕКС № 1')) + p(sym('Wingdings', 'F0D8'), '<w:r><w:tab/></w:r>', r('Общата стойност на договора става 8 700 евро без ДДС.')) + p(sym('Wingdings', 'F0D8'), '<w:r><w:tab/></w:r>', r('Срокът за монтаж се променя на 25 работни дни.')));
  assert.deepEqual(seen(annexTerms(bullet)), { install_days: 25, total_net: 8700 });
  const odd = await read(p(r('АНЕКС № 1')) + p(r('Сума 8 700,00'), sym('Webdings', 'F041'), r('евро')));
  assert.ok(!odd.includes(ch(0xfffd)), odd);
  assert.deepEqual(seen(annexTerms(odd)), { _open: ['€8700'] });
});

test('a date after a currency sign is no amount, and an amount with thousands keeps its sign', () => check([
  ['АНЕКС № 1\nСрокът за монтаж се променя на 25 работни дни.\nВъзложителят заплаща аванс от 2 610 евро 15.01.2027 г., а остатъкът – след приемане на работите.', { install_days: 25, _open: ['€2610'] }],
  ['АНЕКС № 1 График на плащанията: Аванс 2 610 € 15.01.2027 г. Междинно плащане 3 480 € 15.03.2027 г.', { _open: ['€2610', '€3480'] }],
  ['АНЕКС №1. Стойност 8 700 евро 1 740,00 ДДС 10 440,00 евро общо.', { _open: ['€8700', '€10440'] }],
  ['АНЕКС №1\nАванс 900 евро 15.01.2027 г.', { _open: ['€900'] }],
  ['АНЕКС №1 Аванс 2 610 EUR 15.01.2027', { _open: ['€2610'] }],
  ['АНЕКС №1\nПлащане 1 € 2 610,00.', { _open: ['€2610'] }],
]));

test('a digit inside a word or a code never starts an amount', () => check([
  ['АНЕКС № 1\nДопълнителен изкоп 35 м3 875,00 евро без ДДС.', { _open: ['€875'] }],
  ['АНЕКС № 1\nДоставка на бетон C25 120,00 евро/м3.', { _open: ['€120'] }],
  ['АНЕКС №1. Доставка и полагане на бетон м3 120,00 евро.', { _open: ['€120'] }],
  ['АНЕКС №1. Доставка на бетон C25/30 120,00 евро/м3.', { _open: ['€120'] }],
]));

test('a count of working days is read across a line its sentence runs on to, and with its article („25-те“)', () => check([
  ['АНЕКС №1\nСрокът за монтаж се удължава с 10 допълнителни\nработни дни поради лошо време.', { _open: [10] }],
  ['АНЕКС №1\nСрокът за монтаж се удължава с 10\nдопълнителни работни дни поради лошо време.', { _open: [10] }],
  ['АНЕКС №1. Монтажът започва в срок до 1\nработен ден от узнаването.', { _open: [1] }],
  [`АНЕКС №1\nМонтаж\t10 (десет) допълнителни${S}работни дни`, { _open: [10] }],
  ['АНЕКС №1. След изтичане на 25-те работни дни Възложителят приема работата.', { _open: [25] }],
  ['АНЕКС №1. Срокът за монтаж се удължава с 10-те допълнителни работни дни по т. 3.', { _open: [10] }],
  ['АНЕКС №1\nгр. София, ул. Витоша 15\nДопълнителни работни дни се заплащат отделно.', null],
]));

test('no count of days from a clause, an alinea, a phone, clock hours or a daily frequency', () => check([
  ['АНЕКС №1. Срок за монтаж по т. 4 (работни дни): 25', { _open: [25] }],
  ['АНЕКС №1\nЧл. 5. (1) Работни дни по смисъла на договора са дните от понеделник до петък.', null],
  ['АНЕКС №1. Съгласно т. 4 работни дни са дните от понеделник до петък.', null],
  ['АНЕКС №1. Телефон за връзка (в работни дни): 0888 123 456', null],
  ['АНЕКС №1. Работно време (работни дни): 8 – 17 часа.', null],
  ['АНЕКС №1. Достъпът до обекта е от 9 до 21 часа всеки работен ден.', null],
  ['АНЕКС №1. Изпълнителят осигурява 1 бригада всеки работен ден.', null],
]));

test('a table: the header decides what a column holds — a row is proposed only under a term header', () => check([
  ['АНЕКС №1\nСроковете се изменят, както следва:\nДейност\tУдължение (работни дни)\nМонтаж\t10 работни дни', { _open: [10] }],
  ['АНЕКС №1\nДейност\tУдължение на срока\nМонтаж\t10 работни дни\nПроизводство и доставка\t5 работни дни', { _open: [10, 5] }],
  ['АНЕКС №1\nДейност\tДосегашен срок\nМонтаж\t20 работни дни', { _open: [20] }],
  ['АНЕКС №1\nДейност\tНов срок (работни дни)\nМонтаж\t25 работни дни', { install_days: 25 }],
  ['АНЕКС №1\nМонтаж\t25 работни дни', { install_days: 25 }],
  // a unit in a header cell reads the numbers under it; a unit in a row's own label cell reads that row's numbers
  ['АНЕКС №1\nДейност\tСрок (работни дни)\nМонтаж\t25 (двадесет и пет)\nПроизводство и доставка\t30 (тридесет)', { _open: [25, 30] }],
  ['АНЕКС №1\nДейност\tСрок (работни дни)\nМонтаж\t25 дни\nПроизводство и доставка\tдо 30', { _open: [25, 30] }],
  ['АНЕКС №1\nСрок за монтаж (работни дни)\t25\nСрок за производство и доставка (работни дни)\t30', { _open: [25, 30] }],
  ['АНЕКС №1\nДейност\tМонтаж\tПроизводство и доставка\nСрок (работни дни)\t25\t30', { _open: [25, 30] }],
  ['АНЕКС №1\nСрок за монтаж, работни дни\t25', { _open: [25] }],
  ['АНЕКС № 1\nСтойност на допълнителните работи (евро без ДДС)\t2 300,00\nНова обща стойност на договора, евро без ДДС\t11 000,00', { _open: ['€2300', '€11000'] }],
  ['АНЕКС №1\nДейност\tСрок по т. 4 (работни дни)\nМонтаж\t25', { _open: [25] }],
  ['АНЕКС №1\nДейност\tНов срок съгласно Анекс № 2 (работни дни)\nМонтаж\t25', { _open: [25] }],
  // a header is a title row: a value cell („евро“), a new header with no unit and a column-numbering row read nothing
  ['АНЕКС № 1\nСрокът за монтаж се променя на 25 работни дни.\nВалута на договора\tевро\nСрок за плащане на фактурите\t30\nГаранционен срок, години\t5', { install_days: 25 }],
  ['АНЕКС №1\nДейност\tСрок (работни дни)\nМонтаж\t25\nПозиция\tКоличество\n1\t120', { _open: [25] }],
  ['АНЕКС № 1\n№\tНаименование\tЕд. м.\tК-во\tЕд. цена (евро)\tСтойност (евро)\n1\t2\t3\t4\t5\t6\n1\tДемонтаж на стара дограма\tм2\t24\t12,00\t288,00', { _open: ['€12', '€288'] }],
]));

test('a known form whose digits and words disagree comes open; agreeing words keep it', () => check([
  ['АНЕКС №1. Срокът за монтаж се променя на 25 (тридесет и пет) работни дни.', { _open: [25] }],
  ['АНЕКС №1. Срокът за монтаж се променя на тридесет и пет (25) работни дни.', { _open: [25] }],
  ['АНЕКС №1. Срокът за монтаж се променя на 25 /тридесет/ работни дни.', { _open: [25] }],
  ['АНЕКС №1. Общата стойност на договора става 8 700,00 евро (девет хиляди и седемстотин евро) без ДДС.', { _open: ['€8700'] }],
  ['АНЕКС №1. Срокът за монтаж се променя на 25 (двадесет и пет) работни дни.', { install_days: 25 }],
  ['АНЕКС №1. Срокът за монтаж се променя на двадесет и пет (25) работни дни.', { install_days: 25 }],
  ['АНЕКС №1. Срокът за монтаж се променя на 125 (сто двадесет и пет) работни дни.', { install_days: 125 }],
  ['АНЕКС №1. Срокът за монтаж се променя на 21 (двадесет и един) работни дни.', { install_days: 21 }],
  ['АНЕКС №1. Срокът за монтаж се променя на 12 /дванадесет/ работни дни.', { install_days: 12 }],
  ['АНЕКС №1. Срокът за монтаж се променя на 14 (четиринайсет) работни дни.', { install_days: 14 }],
  ['АНЕКС №1. Общата стойност на договора става 8 700,00 евро (осем хиляди и седемстотин евро) без ДДС.', { total_net: 8700 }],
  ['АНЕКС №1. Общата стойност на договора става 18 500 евро (осемнадесет хиляди и петстотин евро) без ДДС.', { total_net: 18500 }],
  ['АНЕКС №1. Общата стойност на договора става 1 500,50 евро (хиляда и петстотин евро и 50 евроцента) без ДДС.', { total_net: 1500.5 }],
  ['АНЕКС №1. Общата стойност на договора става 2 000 000 евро (два милиона евро) без ДДС.', { total_net: 2000000 }],
]));

test('a qualifier that runs on from a term row — in the table, as a lettered item, as a paragraph after it — makes it open', () => check([
  ['АНЕКС №1\n№\tДейност\tСрок\n\tМонтаж\t25 работни дни\n\tпри лошо време\t40 работни дни', { _open: [25, 40] }],
  ['АНЕКС № 1\nСроковете по чл. 4 от Договора се изменят, както следва:\n№\tДейност\tСрок\n\tПроизводство и доставка\t30 работни дни\n\tМонтаж\t25 работни дни\n\t– при неблагоприятни метеорологични условия\t40 работни дни', { prod_delivery_days: 30, _open: [25, 40] }],
  ['АНЕКС №1\n№\tДейност\tСрок\n1.\tМонтаж\t25 работни дни\n\tпри лошо време\t40 работни дни', { _open: [25, 40] }],
  ['АНЕКС № 1\nСрокът за монтаж се удължава до 40 работни дни\nа) при неблагоприятни метеорологични условия;\nб) при спиране на работата по искане на Възложителя.', { _open: [40] }],
  ['АНЕКС № 1\nСрокът за монтаж се удължава до 40 работни дни\n1. при неблагоприятни метеорологични условия;\n2. при спиране на работата по искане на Възложителя.', { _open: [40] }],
  ['АНЕКС № 1\nСроковете се променят, както следва:\nДейност\tСрок\nМонтаж\t25 работни дни\nпри условие че Възложителят осигури достъп до обекта до 15.01.2027 г.', { _open: [25] }],
  // still items of their own: a capital after the mark, a finished line before it, a heading in capitals above them
  ['АНЕКС № 1\nСтраните се споразумяха:\nа) Срокът за монтаж се променя на 25 работни дни.\nб) Срокът за производство и доставка се променя на 30 работни дни.', { install_days: 25, prod_delivery_days: 30 }],
  ['АНЕКС №1\n• Срокът за монтаж се изменя на 25 работни дни.', { install_days: 25 }],
  ['АНЕКС №1\nа) срокът за монтаж се изменя на 25 работни дни;\nб) срокът за производство и доставка се изменя на 30 работни дни.', { install_days: 25, prod_delivery_days: 30 }],
  // a sentence in capitals is no heading: its condition still runs on from it
  ['АНЕКС № 1\nСРОКЪТ ЗА МОНТАЖ СЕ УДЪЛЖАВА ДО 40 РАБОТНИ ДНИ\n– при неблагоприятни метеорологични условия.', { _open: [40] }],
]));

test('the words of an open row: whole words, a row boundary shown, the header cut short, bounded per row', () => {
  const lines = ['АНЕКС № 1', 'към Договор за изработка и монтаж на алуминиева дограма № 15/01.10.2026 г.', 'Днес, 10.12.2026 г., в гр. София, между страните по договора се сключи', 'настоящият анекс, с който страните се споразумяха, че във връзка с', 'забавеното издаване на разрешение за строеж и поради неблагоприятните', 'метеорологични условия срокът за монтаж се удължава с 15 работни дни,', 'като удължението се отчита от датата на подписване на настоящия анекс', 'и не засяга сроковете за плащане по раздел IV от основния договор, нито', 'отговорността на Изпълнителя за забава на доставките от неговите', 'подизпълнители, която се урежда съгласно общите условия на договора.'];
  const source = new Set(lines.join(' ').split(/\s+/));
  const words = annexTerms(lines.join('\n'))._open[0].text;
  assert.ok(words.includes('се удължава с 15 работни дни'), words);
  for (const w of words.split(' ')) assert.ok(source.has(w), `„${w}“ is no whole word of the annex: ${words}`);
  const rows = annexTerms('АНЕКС № 1\nЕтап\tДейност\tСрок\nЕтап I\tМонтаж\t25 работни дни\nЕтап II\t\t15 работни дни')._open;
  assert.deepEqual(rows.map(o => o.text), ['Етап I | Монтаж | 25 работни дни | Етап II | 15 работни дни', 'Етап I | Монтаж | 25 работни дни | Етап II | 15 работни дни']);
  const long = 'Етап\tСрок за изпълнение (работни дни) ' + 'съгласно графика и условията на договора '.repeat(3572) + '\n' + '\t5\n'.repeat(50000);
  const [got, ms] = timed(() => annexTerms(long));
  assert.equal(got._open.length, 50000);
  assert.ok(got._open.every(o => o.text.length <= 300), 'every open row shows at most 300 characters');
  assert.ok(ms < 600, `read in ${Math.round(ms)} ms`);
});

test('the reader stays linear where this round walked more: wide headers, long chains of joined lines', () => {
  const inputs = [
    'АНЕКС №1\n' + 'Стойност (евро)\t'.repeat(20000) + '\n' + '\tа\n'.repeat(40000),
    'АНЕКС №1\n' + '1€,\n'.repeat(75000),
    'АНЕКС №1\nМонтаж\t1 евро\n' + '\t1 евро\n'.repeat(40000),
    '€\t'.repeat(75000) + '\n' + '\t\n'.repeat(75000),
  ];
  for (const text of inputs) { const [, ms] = timed(() => annexTerms(text)); assert.ok(ms < 700, `${JSON.stringify(text.slice(0, 40))}… read in ${Math.round(ms)} ms`); }
});

test('a document’s kind is decided by its title — a contract that mentions the act, a letter that cites its contract', () => {
  const contract = 'ДОГОВОР № 15\nза изработка, доставка и монтаж на алуминиева дограма\nДнес, 01.10.2026 г., в гр. София, между „Инвест“ АД, наричано Възложител, и „Строй“ ЕООД, наричано Изпълнител, се сключи настоящият договор.\nЧл. 1. Изпълнителят се задължава да изработи, достави и монтира дограмата.\nЧл. 7. Приемането на работата се извършва с двустранно подписан приемо-предавателен\nпротокол.';
  assert.equal(factKindOf(contract), 'signed_date');
  assert.equal(factKindOf(contract.replaceAll('\n', S)), 'signed_date');
  const letter = ['„СТРОЙ ИНЖЕНЕРИНГ“ ЕООД, ЕИК 201234567', 'гр. София 1000, ул. „Витоша“ № 15, тел.: 02 123 4567', '', 'Изх. № 45/05.12.2026 г.', '', ' '.repeat(70) + 'ДО', ' '.repeat(70) + '„ИНВЕСТ ПРОПЪРТИС“ АД', ' '.repeat(70) + 'гр. София, бул. „България“ № 1', '', 'ОТНОСНО: Уведомление за готовност за монтаж по Договор № 15/01.10.2026 г.', '', 'Уважаеми г-н Петров,', 'С настоящото Ви уведомяваме, че обектът е в готовност за монтаж на дограмата, считано от 10.12.2026 г.'];
  assert.equal(factKindOf(letter.join('\n')), 'readiness_date');
  assert.equal(factKindOf(letter.map(l => l.trim()).join('\n')), 'readiness_date');
  assert.equal(factKindOf(`ПРИЕМО-ПРЕДАВАТЕЛЕН${S}ПРОТОКОЛ\tОбр. 19\nкъм Договор № 15 от 01.03.2026 г.\nДнес, 10.12.2026 г., се подписа настоящият протокол.`), 'ppp_date');
  assert.equal(factKindOf('ПИСМО\nДо „Инвест“ АД\nОтносно: Договор № 15\nУведомяваме Ви за готовност на обекта.'), 'readiness_date');
});

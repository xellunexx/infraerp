// The tenth check of the annex reader (wf_c42ccd55-de3, 11.12.2026) — a review of the ninth-check fixes against the seventh
// round, each finding rerun by a second agent: 22 findings, 0 refuted. Ten are cases where the reader now does worse than the
// seventh round (two from the ninth-check fixes: the lettered condition row, the date/percent data row; eight from the eighth
// round), seven are in a class a ninth-check fix claims and misses, five are older gaps. They are NOT fixed: ten rounds of
// review have each found some twenty new defects, and each round's fixes traded one class for another — the fix loop stopped
// here for the operator's decision on the reader's approach (CHANGELOG 2026-12-11). The operator chose „Само отворени числа“
// (11.12.2026): the window chooses no field, so the four readings that took a qualified or an old number for the term (T1, T2,
// sentences-10-1, sentences-10-3) reach a person as numbers with no field — checked in annex_open_only.test.mjs. The tests
// below are the readings that LOSE a number or date it wrong: each is the design's answer (every number reaches the window;
// no wrong date is offered), marked todo — it reports, it does not fail the suite.
import test from 'node:test';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import { start, seedOffer } from './helpers.mjs';
import { annexTerms } from '../server/routes_brigade.js';
import { readDocumentText } from '../server/docread.js';

const TODO = { todo: 'tenth check: a number lost or a date offered wrong — known, not fixed (CHANGELOG 2026-12-11)' };
const opens = r => (r?._open ?? []).map(o => o.days ?? `€${o.money}`);
// every number reaches the review window — read in a known form or open (the window chooses no field either way)
const read10 = r => { if (!r) return []; const { _src, _open, ...terms } = r; return [...Object.entries(terms).map(([k, v]) => k === 'total_net' ? `€${v}` : v), ...opens(r)]; };
const expect = (text, numbers) => {
  const got = read10(annexTerms(text));
  for (const n of numbers) assert.ok(got.includes(n), `${text}\n→ ${JSON.stringify(got)} has no ${n}`);
};

const NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:wps="http://schemas.microsoft.com/office/word/2010/wordprocessingShape"';
const HEAD = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document ${NS}><w:body>`, TAIL = '</w:body></w:document>';
const zip = async documentXml => { const z = new JSZip(); z.file('word/document.xml', documentXml); return z.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }); };
const read = async body => (await readDocumentText(await zip(HEAD + body + TAIL), 'aneks.docx', ''))?.text ?? null;
const r = t => `<w:r><w:t xml:space="preserve">${t}</w:t></w:r>`, p = (...runs) => `<w:p>${runs.join('')}</w:p>`;
const drawn = (kind, ...ps) => `<w:r><mc:AlternateContent><mc:Choice Requires="wps"><w:drawing><wp:${kind}><wps:txbx><w:txbxContent>${ps.join('')}</w:txbxContent></wps:txbx></wp:${kind}></w:drawing></mc:Choice><mc:Fallback><w:pict><v:shape><v:textbox><w:txbxContent>${ps.join('')}</w:txbxContent></v:textbox></v:shape></w:pict></mc:Fallback></mc:AlternateContent></w:r>`;

test('T3: a data row whose only number is a date, a percent or a year keeps the header — the numbers below are read', TODO, () => {
  expect('АНЕКС № 1\nСтойността на договора става 8 700,00 евро без ДДС.\nЕтап\tСрок (работни дни)\tКраен срок\nДоставка\t\t01.02.2027\nМонтаж\t25\t15.03.2027', [25]);
  expect('АНЕКС № 1\nПлащане\tСума (евро)\nАванс\t30%\nМеждинно плащане\t2 610,00\nОкончателно плащане\t3 480,00', ['€2610', '€3480']);
  expect('АНЕКС № 1\nСрок за монтаж (работни дни)\t25\nКраен срок за монтаж (работни дни)\t31.03.2027 г.\nСтойност (евро без ДДС)\t8 700,00', [25, '€8700']);
});

test('T4: a row’s own unit label reads its number even under a column the header titles', TODO, () => {
  expect('АНЕКС № 1\nСтойността на договора става 8 700,00 евро без ДДС.\nДейност\tСрок (работни дни)\nМонтаж\t25\nСтойност на допълнителните работи (евро без ДДС)\t1 200,00', [25, '€1200']);
  expect('АНЕКС № 1\nПозиция\tСрок (работни дни)\t\nМонтаж\t25\t\nНеустойка (евро)\t\t500,00', [25, '€500']);
  expect('АНЕКС № 1\nПоказател\tСтойност (евро)\nОбща стойност\t8 700,00\nСрок за монтаж (работни дни)\t25', ['€8700', 25]);
});

test('T5: under a days title a count of calendar days or an abbreviated unit comes open, never lost', TODO, () => {
  expect('АНЕКС № 1\nСтойността на договора става 8 700,00 евро без ДДС.\nДейност\tСрок (работни дни)\nМонтаж\t30 календарни дни', [30]);
  expect('АНЕКС № 1\nДейност\tСрок (работни дни)\nМонтаж\t30 к.д.', [30]);
  expect('АНЕКС № 1\nДейност\tСрок (работни дни)\nМонтаж\t30 раб.', [30]);
  expect('АНЕКС № 1\nСрок за монтаж (работни дни)\t30 календарни дни', [30]);
});

test('sentences-10-8: a word that starts with „час“ or „ч.“ for „част“ after a days label is no clock hour — the count is kept', TODO, () => {
  expect('АНЕКС № 1\nСрок за монтаж (работни дни): 25 частично, 40 цялостно', [25]);
  expect('АНЕКС № 1\nСрок за монтаж (работни дни): 25 ч. АР и 30 ч. ВиК', [25]);
});

test('D2: a text box anchored inside a number never cuts it — „2[box]5 работни дни“ is 25, „1[box]200,00“ is 1 200', TODO, async () => {
  const box = drawn('anchor', p(r('Забележка')));
  const g1 = annexTerms(await read(p(r('АНЕКС № 1')) + p(r('Срокът за монтаж се изменя на 2'), box, r('5 работни дни.'))));
  assert.ok(opens(g1).includes(25) && !opens(g1).includes(5) && g1.install_days === undefined, JSON.stringify(g1));
  const g3 = annexTerms(await read(p(r('АНЕКС № 1')) + p(r('Стойността на Договора се изменя на 1'), box, r('200,00 евро без ДДС.'))));
  assert.ok(opens(g3).includes('€1200') && !opens(g3).includes('€200'), JSON.stringify(g3));
  const g2 = annexTerms(await read(p(r('АНЕКС № 1')) + p(r('Срокът за монтаж се изменя на 25 работ'), box, r('ни дни.')) + p(r('Срокът за производство и доставка се изменя на 30 работни дни.'))));
  assert.ok(opens(g2).includes(25) || g2.install_days === 25, JSON.stringify(g2));
});

test('K1, K2: a letter never offers the date of its outgoing number or of the contract it cites as its readiness date', TODO, async () => {
  const t = await start();
  try {
    const a = t.admin, s = await seedOffer(t);
    await a.post(`/api/offers/${s.offer.id}/confirm`); t.sync();
    const pid = t.db.prepare('SELECT MAX(id) i FROM projects').get().i, cid = t.db.prepare('SELECT id FROM contracts WHERE project_id = ?').get(pid).id;
    const cookie = (await fetch(t.base + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: 'password123' }) })).headers.get('set-cookie').split(';')[0];
    const upload = async (name, category, body) => {
      const fd = new FormData();
      fd.append('file', new Blob([await zip(HEAD + body + TAIL)], { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' }), name);
      for (const [k, v] of Object.entries({ title: name, category, section: 'A', entity_type: 'contract', entity_id: cid })) fd.append(k, String(v));
      const res = await fetch(t.base + `/api/projects/${pid}/documents`, { method: 'POST', headers: { cookie }, body: fd });
      const data = await res.json();
      assert.equal(res.status, 200, JSON.stringify(data));
      return t.db.prepare('SELECT fact, value FROM document_facts WHERE document_id = ?').all(data.id).map(f => ({ ...f }));
    };
    const k1 = ['„СТРОЙ ИНЖЕНЕРИНГ“ ЕООД', 'Изх. № 45/05.12.2026 г.', 'ДО „ИНВЕСТ ПРОПЪРТИС“ АД', 'ОТНОСНО: Уведомление за готовност по Договор № 15/01.10.2026 г.',
      'Уведомяваме Ви, че обектът е в готовност за монтаж на дограмата, считано от 10.12.2026 г.'].map(x => p(r(x))).join('');
    const k2 = p(drawn('inline', p(r('„СТРОЙ ИНЖЕНЕРИНГ“ ЕООД')), p(r('Изх. № 45/05.12.2026 г.')))) + p(r('УВЕДОМЛЕНИЕ ЗА ГОТОВНОСТ')) + p(r('ДО „ИНВЕСТ ПРОПЪРТИС“ АД')) +
      p(r('Уведомяваме Ви, че обектът е в готовност за монтаж на дограмата, считано от 10.12.2026 г.'));
    for (const [name, category, body] of [['k1.docx', 'document', k1], ['k1b.docx', 'readiness_letter', k1], ['k2.docx', 'document', k2]]) {
      for (const f of await upload(name, category, body)) if (f.fact === 'readiness_date') assert.equal(f.value, '2026-12-10', `${name}: ${JSON.stringify(f)}`);
    }
  } finally { await t.stop(); }
});

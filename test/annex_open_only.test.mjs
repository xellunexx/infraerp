// Решение 11.12.2026 „Само отворени числа“ (ДИЗАЙН-ЧЕТЕЦ-САМО-ОТВОРЕНИ-2026-12-11.md): ten rounds of review found some twenty
// new defects each in the reader's choice of a term, every fix trading one class for another. The reader keeps reading the
// numbers; it never chooses the field. Every row of the review window starts with „Поле“ empty, whatever the reading holds —
// a known form, an open number, a reading stored in an older shape — and „Потвърди и приложи“ waits until a person chose each.
import test from 'node:test';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import { annexTerms } from '../server/routes_brigade.js';
import { readDocumentText } from '../server/docread.js';
import { reviewRows, reviewChanges } from '../web/src/pages/contract/annexReview.ts';

const windowOf = text => reviewRows(JSON.stringify(annexTerms(text)));
const d = { install_days: 19, prod_delivery_days: 20, internal_prod_days: 17, internal_delivery_days: 3 };

test('the window chooses no field: a known form, an open number and a change all start with „Поле“ empty', () => {
  const rows = windowOf('АНЕКС №1. Срокът за монтаж се променя на 25 работни дни. Срокът за монтаж и доставка се променя на 30 работни дни. Стойността се увеличава с 2 500,00 евро.');
  assert.deepEqual(rows.map(r => [r.field, r.value, r.read]), [['', '25', true], ['', '30', true], ['', '', true]]);
  assert.match(rows[0].text, /монтаж се променя на 25 работни дни/, 'a known form keeps its words');
  assert.match(rows[2].text, /увеличава с 2 500,00 евро/, 'a change keeps its words and no value: the new value is typed by a person');
  // the new value of a known form is still filled in — only the field is left to a person
  assert.deepEqual(windowOf('АНЕКС №1. Общата стойност на договора става 8 700,00 евро без ДДС.').map(r => [r.field, r.value]), [['', '8700']]);
  // a reading stored in the older shape (a term per key, no words) chooses no field either
  assert.deepEqual(reviewRows('{"install_days":24,"total_net":27910.02}').map(r => [r.field, r.value, r.text]), [['', '24', null], ['', '27910.02', null]]);
});

test('„Потвърди и приложи“ waits until a person chose the field of every row — a known form too', () => {
  const rows = windowOf('АНЕКС №1. Срокът за монтаж се променя на 25 работни дни.');
  assert.match(reviewChanges(rows, d, 6200).error, /^Ред 1: изберете кой срок е 25 \(„Срокът за монтаж се променя на 25 работни дни\.“\)/);
  rows[0].field = 'install_days';
  assert.deepEqual(reviewChanges(rows, d, 6200), { out: { install_days: 25 } });
});

// The four readings of the tenth check (wf_c42ccd55-de3) in which the reader took a qualified or an old number for the new term:
// the number now reaches a person with no field chosen.
const NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
const zip = async xml => { const z = new JSZip(); z.file('word/document.xml', xml); return z.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }); };
const p = t => `<w:p><w:r><w:t xml:space="preserve">${t}</w:t></w:r></w:p>`;
test('the tenth check’s wrong terms (T1, T2, sentences-10-1, sentences-10-3) reach a person as numbers with no field', async () => {
  const empty = await readDocumentText(await zip(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document ${NS}><w:body>${p('АНЕКС № 1')}${p('В случай на неблагоприятни метеорологични условия')}<w:p/>${p('1. срокът за монтаж се изменя на 40 работни дни;')}</w:body></w:document>`), 'aneks.docx', '');
  for (const [text, n] of [
    ['АНЕКС № 1\nДейност\tСрок\t\n\tудължение\tобщо\nМонтаж\t10 работни дни\t', '10'],
    ['АНЕКС № 1\nДейност\tСрок (работни дни)\t\n\tпо договора\tслед анекса\nМонтаж\t20 работни дни\t', '20'],
    ['АНЕКС № 1\nДейност\tСрок\nМонтаж\t25 работни дни\nа) При неблагоприятни условия\tсрокът се удължава съответно', '25'],
    ['АНЕКС № 1\nСрокът за монтаж се изменя на 25 работни дни\nПри неблагоприятни метеорологични условия\nСрокът за монтаж се изменя на 40 работни дни', '40'],
    [empty.text, '40'],
  ]) {
    const rows = windowOf(text);
    assert.ok(rows.length && rows.every(r => r.field === ''), `${text}\n→ ${JSON.stringify(rows)}`);
    assert.ok(rows.some(r => r.value === n), `${text}\n→ ${JSON.stringify(rows)} has no ${n}`);
  }
  // one term with two amounts, the first line with no stop (sentences-10-1): both reach a person with their words, no field
  const money = windowOf('АНЕКС № 1\nСтойността на договора става 8 700,00 евро без ДДС\nСтойността на договора става 9 900,00 евро без ДДС.');
  assert.ok(money.every(r => r.field === '') && money.some(r => /8 700,00/.test(r.text ?? '')) && money.some(r => /9 900,00/.test(r.text ?? '')), JSON.stringify(money));
});

// Дизайн „Четецът предлага срок само когато е сигурен“ (10.12.2026, част 2): the annex review window. The field of a row was a
// fixed label, so a number read with the wrong term could not be moved, a missed term could not be added, and a number with
// no term (or the reading of „монтаж и доставка … 30“) had no row at all. The rows the window builds and what it sends.
import test from 'node:test';
import assert from 'node:assert/strict';
import { annexTerms } from '../server/routes_brigade.js';
import { reviewRows, reviewChanges } from '../web/src/pages/contract/annexReview.ts';

const d = { install_days: 19, prod_delivery_days: 20, internal_prod_days: 17, internal_delivery_days: 3 };

test('the window shows the known forms with their words, then the open numbers — „кой срок“ empty on every row', () => {
  // (Вариант А „познати форми“, 10.12.2026: the first sentence is a known form, the other two are not; решение 11.12.2026
  // „Само отворени числа“: the known form's field is no longer chosen either — test/annex_open_only.test.mjs)
  const read = annexTerms('АНЕКС №1. Срокът за монтаж се променя на 25 работни дни. Срокът за монтаж и доставка се променя на 30 работни дни. Стойността на договора се увеличава с 2 500,00 евро.');
  const rows = reviewRows(JSON.stringify(read));
  assert.deepEqual(rows.map(r => [r.field, r.value, r.read]), [['', '25', true], ['', '30', true], ['', '', true]]);
  assert.match(rows[0].text, /монтаж се променя на 25 работни дни/);
  assert.match(rows[2].text, /увеличава с 2 500,00 евро/, 'the change is shown in its words; the new value is typed by a person');
  // a reading stored before the open numbers existed gives a row per number, no field chosen
  assert.deepEqual(reviewRows('{"install_days":24,"total_net":27910.02}').map(r => [r.field, r.value, r.text]), [['', '24', null], ['', '27910.02', null]]);
});

test('„Потвърди и приложи“ refuses a number with no term, a term twice and a term with no value', () => {
  const rows = reviewRows(JSON.stringify(annexTerms('АНЕКС №1. Срокът за монтаж и доставка се променя на 30 работни дни.')));
  assert.match(reviewChanges(rows, d, 6200).error, /^Ред 1: изберете кой срок е 30 \(„Срокът за монтаж и доставка се променя на 30 работни дни\.“\)/);
  rows[0].field = 'install_days';
  assert.deepEqual(reviewChanges(rows, d, 6200), { out: { install_days: 30 } });
  const twice = [...rows, { id: 9, field: 'install_days', value: '31', text: null, read: false }];
  assert.match(reviewChanges(twice, d, 6200).error, /„Срок за монтаж, раб. дни“ е избрано на два реда/);
  const empty = [...rows, { id: 9, field: 'total_net', value: '', text: null, read: false }];
  assert.match(reviewChanges(empty, d, 6200).error, /Въведете стойността по анекса за „Стойност без ДДС“/);
  // „+ ред“ left empty is no decision; a read row is decided or removed — never skipped
  assert.deepEqual(reviewChanges([...rows, { id: 9, field: '', value: '', text: null, read: false }], d, 6200), { out: { install_days: 30 } });
  assert.match(reviewChanges([{ id: 1, field: '', value: '', text: 'увеличава с 2 500,00 евро', read: true }], d, 6200).error, /^Ред 1: изберете кой срок е \(/);
  // a row equal to the page's „Сега“ is sent: the server compares it with the contract as it is (review wf_13b28655 —
  // test/plan_annex_review2.test.mjs); no row at all is nothing to apply
  assert.deepEqual(reviewChanges([{ id: 1, field: 'install_days', value: '19', text: null, read: true }], d, 6200), { out: { install_days: 19 } });
  assert.deepEqual(reviewChanges([], d, 6200), { error: 'Няма промяна за прилагане.' });
  assert.deepEqual(reviewChanges([{ id: 1, field: 'total_net', value: '6820', text: null, read: false }, { id: 2, field: 'prod_delivery_days', value: '24', text: null, read: true }], d, 6200),
    { out: { total_net: 6820, prod_delivery_days: 24 } });
});

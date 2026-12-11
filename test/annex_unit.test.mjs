// Решение 11.12.2026 „Пази мярката“ (after „Само отворени числа“): the reader is sure whether a number is a count of days or
// an amount — the key of a known form, `days`/`money` of an open number — but the row dropped it, so one wrong pick in the
// menu sent 1 500,00 евро as „Срок за монтаж“ 1500 and it was applied and approved (check wf_d0be9cdd-83a). The row keeps its
// unit; the menu offers only the fields of that unit; „Потвърди и приложи“ refuses a field of the other unit. The field is
// still the person's choice — a row the person added has no unit and may take any field.
import test from 'node:test';
import assert from 'node:assert/strict';
import { annexTerms } from '../server/routes_brigade.js';
import { reviewRows, reviewChanges, fieldsFor } from '../web/src/pages/contract/annexReview.ts';

const windowOf = text => reviewRows(JSON.stringify(annexTerms(text)));
const DAYS = ['install_days', 'prod_delivery_days', 'internal_prod_days', 'internal_delivery_days'];

test('every read row keeps its unit — a known form, an open number, a reading stored in the older shape', () => {
  const rows = windowOf('АНЕКС №1. Срокът за монтаж се променя на 25 работни дни. Срокът за монтаж и доставка се променя на 30 работни дни. Стойността се увеличава с 2 500,00 евро. Общата стойност на договора става 8 700,00 евро без ДДС.');
  assert.deepEqual(rows.map(r => [r.field, r.value, r.unit]).sort(), [['', '', 'money'], ['', '25', 'days'], ['', '30', 'days'], ['', '8700', 'money']]);
  assert.deepEqual(reviewRows('{"install_days":24,"total_net":27910.02}').map(r => [r.field, r.value, r.unit]), [['', '24', 'days'], ['', '27910.02', 'money']]);
});

test('the menu offers only the fields of the row’s unit; a row with no unit offers every field', () => {
  assert.deepEqual(fieldsFor('days'), DAYS);
  assert.deepEqual(fieldsFor('money'), ['total_net']);
  // C34-91 (11.12.2026): a row a person adds may also be a date the annex names
  const DATES = ['delivery_deadline', 'install_start', 'install_end'];
  assert.deepEqual(fieldsFor('date'), DATES);
  assert.deepEqual(fieldsFor(null), [...DAYS, 'total_net', ...DATES]);
  assert.deepEqual(fieldsFor(undefined), [...DAYS, 'total_net', ...DATES]);
  assert.deepEqual(reviewChanges([{ id: 1, field: 'install_end', value: '2027-02-10', text: null, read: false }]), { out: { install_end: '2027-02-10' } });
  assert.ok('error' in reviewChanges([{ id: 1, field: 'install_end', value: '10', text: null, read: false }]), 'a date row takes a date');
});

test('„Потвърди и приложи“ refuses an amount as a term and days as the value; the right unit and an added row pass', () => {
  const [money] = windowOf('АНЕКС №1. Общата стойност на договора става 1 500,00 евро без ДДС.');
  assert.match(reviewChanges([{ ...money, field: 'install_days' }]).error, /^Ред 1: 1500 е сума — не може да е „Срок за монтаж, раб\. дни“\./);
  assert.deepEqual(reviewChanges([{ ...money, field: 'total_net' }]), { out: { total_net: 1500 } });
  const [days] = windowOf('АНЕКС №1. Срокът за монтаж се променя на 24 работни дни.');
  assert.match(reviewChanges([{ ...days, field: 'total_net' }]).error, /^Ред 1: 24 е брой дни — не може да е „Стойност без ДДС“\./);
  assert.deepEqual(reviewChanges([{ ...days, field: 'prod_delivery_days' }]), { out: { prod_delivery_days: 24 } });
  // an open change amount keeps its unit while the person types the new value
  const [change] = windowOf('АНЕКС №1. Стойността се увеличава с 2 500,00 евро.');
  assert.match(reviewChanges([{ ...change, field: 'install_days', value: '30' }]).error, /^Ред 1: 30 е сума — не може да е „Срок за монтаж, раб\. дни“\./);
  // a row the person added („+ ред“) has no unit: any field
  assert.deepEqual(reviewChanges([{ id: 1, field: 'total_net', value: '9000', text: null, read: false }]), { out: { total_net: 9000 } });
  assert.deepEqual(reviewChanges([{ id: 1, field: 'install_days', value: '40', text: null, read: false }]), { out: { install_days: 40 } });
});

// Решение 11.12.2026 „Друга мярка“ (after check wf_896a744d-f8f): in a table the reader can take a number's unit from a title
// or a label in a neighbouring cell, so the menu hid the right field and the only way was ✕ and „+ ред“, which loses the
// words. The first try put „друга мярка…“ in the menu; on Windows a closed select changes its value on every arrow key, so
// stepping through the menu freed the row, and a freed row could not be bound again (check wf_a5536888-682). Решение
// 11.12.2026 „Бутон до менюто“: the menu holds only fields; a button next to it frees the row („друга мярка“) and binds it
// back („мярката от текста“). The row keeps its words and value either way.
test('„друга мярка“ is a button next to the menu: the menu holds only fields; the button frees the row and binds it back', async () => {
  const { menuOf, unitButton, toggleUnit, ANNEX_FIELD_LABEL } = await import('../web/src/pages/contract/annexReview.ts');
  const values = r => menuOf(r).map(o => o.value);
  const onlyFields = r => values(r).every(v => v === '' || v in ANNEX_FIELD_LABEL);
  // „Срок за монтаж, работни дни | 25 | Стойност в евро без ДДС | 1500“ — the reader reads 1500 as days
  const [, amount] = windowOf('АНЕКС №1\nСрок за монтаж, работни дни\t25\tСтойност в евро без ДДС\t1500');
  assert.equal(amount.unit, 'days');
  assert.deepEqual(values(amount), ['', ...DAYS], 'the arrow keys can reach only the fields of the unit');
  assert.deepEqual(unitButton(amount), { label: 'друга мярка', pressed: false, title: 'Числото е прочетено като брой дни. Натиснете, ако е сума — ще се предложат всички полета.' });
  assert.match(reviewChanges([{ ...amount, field: 'total_net' }]).error, /е брой дни — не може да е „Стойност без ДДС“\. .*бутона „друга мярка“/);
  // free: every field, the words and the value stay, the button shows how to bind back
  const freed = { ...amount, ...toggleUnit(amount) };
  assert.deepEqual([freed.free, freed.field, freed.value, freed.text, freed.unit], [true, '', '1500', amount.text, 'days']);
  assert.deepEqual(values(freed), ['', ...DAYS, 'total_net', 'delivery_deadline', 'install_start', 'install_end'], 'every field, the annex dates included (C34-91)');
  assert.deepEqual(unitButton(freed), { label: 'мярката от текста', pressed: true, title: 'Всички полета са отворени. Натиснете, за да предлагате пак само полетата за брой дни.' });
  const chosen = { ...freed, field: 'total_net' };
  assert.deepEqual(reviewChanges([chosen]), { out: { total_net: 1500 } });
  // bind back: a field of the other unit is cleared and the refusal returns; a field of the unit stays
  const rebound = { ...chosen, ...toggleUnit(chosen) };
  assert.deepEqual([rebound.free, rebound.field], [false, '']);
  assert.match(reviewChanges([{ ...rebound, field: 'total_net' }]).error, /е брой дни — не може да е „Стойност без ДДС“/);
  assert.deepEqual(toggleUnit({ ...freed, field: 'install_days' }), { free: false });
  // freeing keeps a field already chosen
  assert.deepEqual(toggleUnit({ ...amount, field: 'install_days' }), { free: true });
  // the mirror: a count under an empty header cell is read as money
  const [, count] = windowOf('АНЕКС № 1\nДейност\tСтойност (евро без ДДС)\t\nМонтаж\t8 700,00\t25');
  assert.deepEqual(values(count), ['', 'total_net']);
  assert.equal(unitButton(count).title, 'Числото е прочетено като сума. Натиснете, ако е брой дни — ще се предложат всички полета.');
  assert.deepEqual(reviewChanges([{ ...count, ...toggleUnit(count), field: 'install_days', value: '25' }]), { out: { install_days: 25 } });
  // a row a person added has no unit: every field, no button; no menu ever holds anything but fields
  const added = { id: 9, field: '', value: '', text: null, read: false };
  assert.deepEqual(values(added), ['', ...DAYS, 'total_net', 'delivery_deadline', 'install_start', 'install_end']);
  assert.equal(unitButton(added), null);
  for (const r of [amount, freed, rebound, count, added]) assert.ok(onlyFields(r), JSON.stringify(values(r)));
});

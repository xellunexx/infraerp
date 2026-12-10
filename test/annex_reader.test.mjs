// Review 10.12.2026 (#3, #4, #22) — част 3 т.4: a term belongs to the term word nearest to its number in its own sentence.
// The sentence splitter cut at every „. “ (also „т. 4“, „чл. 3, ал. 1“, „г.“) and at every line break (table cells, scans),
// so the keyword was cut off from its number; and two terms in one sentence both went to montage.
import test from 'node:test';
import assert from 'node:assert/strict';
import { annexTerms } from '../server/routes_brigade.js';

test('the annex reader ties each term to its own term word', () => {
  const cases = [
    ['АНЕКС №1. Срокът за монтаж по т. 4 от Договора се променя на 25 работни дни.', { install_days: 25 }],
    ['АНЕКС №1. 1. Срокът за производство и доставка по чл. 3, ал. 1 от Договора се изменя на 24 работни дни.', { prod_delivery_days: 24 }],
    ['АНЕКС №1. Срокът за монтаж се променя на 25 работни дни, а срокът за производство и доставка – на 24 работни дни.', { install_days: 25, prod_delivery_days: 24 }],
    ['АНЕКС №1\nСрок за монтаж\n25 работни дни\nСрок за производство и доставка\n24 работни дни', { install_days: 25, prod_delivery_days: 24 }],
    ['АНЕКС №1. Срокът за производство и доставка по\nДоговора става 24 работни дни.', { prod_delivery_days: 24 }],
    ['АНЕКС №1. Срокът за монтаж е 25 работни дни. Срокът за производство е 24 работни дни.', { install_days: 25, prod_delivery_days: 24 }],
    ['АНЕКС №1 към договор за монтаж на ограда.\n1. Срокът за доставка се променя на 5 работни дни.', { internal_delivery_days: 5 }],
    ['АНЕКС №1. Срокът за монтаж се променя от 20 работни дни на 25 работни дни.', { install_days: 25 }],
    ['АНЕКС №1. Подписан на 15.01.2027 г. Срокът за монтаж става 25 работни дни.', { install_days: 25 }],
    ['АНЕКС №3. Страните се споразумяха, че 18 работни дни е новият срок за монтаж.', { install_days: 18 }],
  ];
  for (const [text, want] of cases) assert.deepEqual(annexTerms(text), want, text);
});

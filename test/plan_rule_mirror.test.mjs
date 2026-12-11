// Дизайн „График до подписа“ (10.12.2026): the screen shows the plan while a person types it by the server's own rule, so
// the amounts typed and the amounts read and signed are the same to the cent. Two copies of one rule: this test holds them
// together on the cases that decide the plan — no advance yet, 0 % and 100 %, the default interim, interims by % and by
// amount, an empty interim beside a typed one, a value of 0, odd cents, and stages that exceed the value.
import test from 'node:test';
import assert from 'node:assert/strict';
import { planOf as server } from '../server/payments.js';
import { planOf as screen, previewPlan } from '../web/src/pages/contract/schedulePlan.ts';

const I = (seq, pct = null, amount = null, id = seq + 10) => ({ id, kind: 'interim', seq, pct, amount });
const cases = [
  [[], 6200, null], [[], 6200, 0], [[], 6200, 100], [[], 6200, 50], [[], 0, 30], [[], null, 30],
  [[I(1, 30)], 6200, 50], [[I(1, null, 500)], 6200, 50], [[I(1, 30), I(2, null, 500)], 6200, 30],
  [[I(1), I(2)], 6200, 50], [[I(1), I(2, 25)], 6200, 50], [[I(1, 33.33)], 1000.7, 15], [[I(1, null, 999.99)], 1234.57, 7.5],
  [[I(1, null, 4000)], 6200, 50], [[I(1, 30)], 0, 30], [[I(1, null, 500)], 0, 30], [[I(1, null, 7000)], 6200, null], [[{ id: 1, kind: 'advance', seq: 1, pct: 40, amount: 1000 }, { id: 2, kind: 'final', seq: 1, pct: 20, amount: 1240 }, I(1, 30, 1860)], 6200, 50],
];
test('the screen works the plan out by the server rule, to the cent', () => {
  for (const [rows, total, advancePct] of cases) for (const vat of [20, 9]) {
    const pick = p => ({ over: p.over, stages: p.stages.map(s => [s.kind, s.seq, s.pct, s.net, s.gross, s.by]) });
    assert.deepEqual(pick(screen(rows, { total, advancePct, vat })), pick(server(rows, { total, advancePct, vat })), JSON.stringify({ rows, total, advancePct, vat }));
  }
});
test('while typing, an interim stands on what was typed last and the final takes the rest', () => {
  const rows = [{ id: 1, kind: 'advance', seq: 1, pct: 50, net: 3100, typed_by: 'clause' }, { id: 2, kind: 'interim', seq: 1, pct: 30, net: 1860, typed_by: 'pct' },
    { id: null, kind: 'final', seq: 1, pct: 20, net: 1240, typed_by: 'rest', virtual: true }];
  const d = { plan_total: 6200, advance_set: 1, advance_pct: 50, plan_vat: 20 };
  const net = edits => previewPlan(rows, m => edits[m.kind], d).stages.map(s => s.net);
  assert.deepEqual(net({}), [3100, 1860, 1240]);
  assert.deepEqual(net({ interim: { pct: '30', amount: '1000', by: 'amount', touched: true } }), [3100, 1000, 2100], 'the amount typed last wins');
  assert.deepEqual(net({ interim: { pct: '20', amount: '1860', by: 'pct', touched: false } }), [3100, 1240, 1860], 'the percent typed last wins');
  assert.deepEqual(net({ advance: { pct: '', amount: '', by: null, touched: false } }), [null, 1860, null], 'no advance yet: no rest yet');
  assert.equal(previewPlan(rows, m => ({ interim: { pct: '60', amount: '', by: 'pct', touched: false } })[m.kind], d).over, 620, 'the stages exceed the value by 620');
});

// DESIGN §5.2–5.6 / §9 T3: contract terms in working days, computed from the shared records (nothing stored).
// CTR-2026-005 is the client's own example; all values are convention A (Ден 0 not counted) unless the test says B.
import test from 'node:test';
import assert from 'node:assert/strict';
import { contractTerms } from '../server/calc.js';
import { splitSchedule } from '../server/payments.js';

const CTR = { signed_on: '2026-11-28', advance_pct: 50, subject_kind: 'supply_install', prod_delivery_days: 20, internal_prod_days: 17,
  internal_delivery_days: null, install_days: 19, final_payment_days: 14, readiness_letter_required: 1 };
const stages = ({ advancePaid = '2026-12-01', interimPaid = '2026-12-29' } = {}) => [
  { id: 1, kind: 'advance', seq: 1, gross: 15846.01, paid: advancePaid ? 15846.01 : 0, paid_at: advancePaid },
  { id: 2, kind: 'interim', seq: 1, gross: 9507.61, paid: interimPaid ? 9507.61 : 0, paid_at: interimPaid },
  { id: 3, kind: 'final', seq: 1, gross: 6338.40, paid: 0, paid_at: null }];
const PROFORMAS = [{ id: 11, kind: 'advance', contract_payment_id: 1, issued_on: '2026-11-28', sent_at: '2026-11-28', status: 'issued' },
  { id: 12, kind: 'interim', contract_payment_id: 2, issued_on: '2026-12-18', sent_at: '2026-12-18', status: 'issued' }];
const ctx = (over = {}) => ({ milestones: stages(), proformas: PROFORMAS, facts: { readiness_date: '2026-12-30' }, overrides: new Map(), today: '2027-01-10', ...over });
const v = (terms, ...fields) => Object.fromEntries(fields.map(f => [f, terms[f].value]));
const pause = p => ({ active: p.active, from: p.from, lift: p.lift, open: p.open, reasons: p.reasons });

test('CTR-2026-005 dates (convention A)', () => {
  const t = contractTerms(CTR, ctx());
  assert.equal(t.convention, 'A');
  assert.equal(t.status, 'scheduled');
  assert.deepEqual(v(t, 'advance_due', 'base_date', 'prod_start', 'prod_end', 'planned_delivery_end', 'interim_due', 'delivery_start', 'delivery_deadline',
    'install_start', 'install_end', 'final_due'), {
    advance_due: '2026-12-04', base_date: '2026-12-01', prod_start: '2026-12-02', prod_end: '2026-12-29', planned_delivery_end: '2027-01-04',
    interim_due: '2026-12-22', delivery_start: '2026-12-31', delivery_deadline: '2027-01-05', install_start: '2027-01-06', install_end: '2027-02-01',
    final_due: '2027-02-19' });
  assert.deepEqual(pause(t.pause), { active: true, from: '2026-12-30', lift: '2026-12-30', open: false, reasons: ['readiness'] });
  assert.deepEqual(t.card4, { from: '2026-12-01', to: '2027-02-01', shift_wd: 1 });
  assert.equal(t.internal_delivery_days, 3, '20 − 17');
  assert.equal(t.prod_end.override, null);
  assert.equal(t.forecast, false);
});

test('CTR-2026-005 amounts: 50 % advance, 30 % interim, the rest final (net and gross add up)', () => {
  const [a, i, f] = splitSchedule(26410.02, 20, 50);
  assert.deepEqual([a.net, a.gross, i.net, i.gross, f.net, f.gross], [13205.01, 15846.01, 7923.01, 9507.61, 5282.00, 6338.40]);
});

test('PAUSE lifts on the later of the two conditions', () => {
  const letterFirst = contractTerms(CTR, ctx({ milestones: stages({ interimPaid: '2027-01-07' }), facts: { readiness_date: '2027-01-05' } }));
  const paidFirst = contractTerms(CTR, ctx({ milestones: stages({ interimPaid: '2027-01-05' }), facts: { readiness_date: '2027-01-07' } }));
  for (const t of [letterFirst, paidFirst]) {
    assert.deepEqual(pause(t.pause), { active: true, from: '2026-12-30', lift: '2027-01-07', open: false, reasons: ['payment', 'readiness'] });
    assert.deepEqual(v(t, 'delivery_start', 'delivery_deadline', 'install_start'), { delivery_start: '2027-01-08', delivery_deadline: '2027-01-12', install_start: '2027-01-13' });
  }
  // paid, but the readiness letter has not come: the pause is open and every later date rolls forward with today
  const open = contractTerms(CTR, ctx({ milestones: stages({ interimPaid: '2027-01-05' }), facts: {}, today: '2027-01-11' }));
  assert.deepEqual(pause(open.pause), { active: true, from: '2026-12-30', lift: null, open: true, reasons: ['payment', 'readiness'] });
  assert.equal(open.delivery_anchor, '2027-01-11');
  assert.deepEqual(v(open, 'delivery_start', 'delivery_deadline'), { delivery_start: '2027-01-12', delivery_deadline: '2027-01-14' });
  assert.equal(open.forecast, true);
  const nextDay = contractTerms(CTR, ctx({ milestones: stages({ interimPaid: '2027-01-05' }), facts: {}, today: '2027-01-12' }));
  assert.equal(nextDay.delivery_deadline.value, '2027-01-15', 'rolls one working day a day');
});

test('partial interim keeps the pause', () => {
  const ms = stages({ interimPaid: null }); ms[1].paid = 5000;   // 21.12 a first tranche, the rest not yet booked
  const t = contractTerms(CTR, ctx({ milestones: ms, today: '2027-01-11' }));
  assert.equal(t.pause.active, true);
  assert.equal(t.pause.open, true);
  assert.deepEqual(t.pause.reasons, ['payment', 'readiness']);
  assert.equal(t.delivery_anchor, '2027-01-11');
  // C1-61 (Ч.3 „Финансово условие“): sent 28.12, still inside the 3 working days of grace at the first delivery day (30.12).
  // It is judged when the grace ends (31.12): unpaid then, it holds from the next working day and the pause stays open
  const late = [{ ...PROFORMAS[0] }, { ...PROFORMAS[1], sent_at: '2026-12-28' }];
  const g = contractTerms(CTR, ctx({ milestones: stages({ interimPaid: null }), proformas: late }));
  assert.deepEqual(g.pause.reasons, ['payment', 'readiness']);
  assert.equal(g.pause.from, '2026-12-30');
  assert.equal(g.pause.open, true);
  // paid inside the grace (31.12): no financial hold, only the letter
  const inGrace = contractTerms(CTR, ctx({ milestones: stages({ interimPaid: '2026-12-31' }), proformas: late }));
  assert.deepEqual(inGrace.pause.reasons, ['readiness']);
  assert.equal(inGrace.pause.lift, '2026-12-30');
  // paid after the grace (05.01): held from 04.01 (the working day after 31.12) and lifted by the payment
  const after = contractTerms(CTR, ctx({ milestones: stages({ interimPaid: '2027-01-05' }), proformas: late, facts: { readiness_date: '2026-12-01' } }));
  assert.deepEqual(pause(after.pause), { active: true, from: '2027-01-04', lift: '2027-01-05', open: false, reasons: ['payment'] });
  // today still inside the grace and unpaid: nothing holds yet
  const waiting = contractTerms(CTR, ctx({ milestones: stages({ interimPaid: null }), proformas: late, facts: { readiness_date: '2026-12-01' }, today: '2026-12-30' }));
  assert.equal(waiting.pause.active, false);
  // not sent at all counts as holding
  const unsent = contractTerms(CTR, ctx({ milestones: stages({ interimPaid: null }), proformas: [PROFORMAS[0]], facts: { readiness_date: '2026-12-01' }, today: '2027-01-11' }));
  assert.deepEqual(unsent.pause.reasons, ['payment']);
  assert.equal(unsent.pause.open, true);
});

test('subject kinds: supply only, service only, no pause conditions', () => {
  const s = contractTerms({ ...CTR, subject_kind: 'supply_only' }, ctx());
  assert.equal(s.install_start.value, null);
  assert.equal(s.install_end.value, null);
  assert.equal(s.final_due.value, '2027-01-25', 'delivery deadline 05.01 + 14 wd');
  assert.deepEqual(s.card4, { from: '2026-12-01', to: '2027-01-05', shift_wd: 1 });
  const sv = contractTerms({ ...CTR, subject_kind: 'service_only' }, ctx());
  assert.deepEqual(v(sv, 'prod_start', 'prod_end', 'delivery_start', 'delivery_deadline', 'install_start', 'install_end', 'final_due'), {
    prod_start: null, prod_end: null, delivery_start: null, delivery_deadline: null, install_start: '2026-12-02', install_end: '2026-12-31', final_due: '2027-01-21' });
  assert.equal(sv.pause.active, false);
  const plain = contractTerms({ ...CTR, readiness_letter_required: 0 }, ctx());
  assert.equal(plain.pause.active, false);
  assert.equal(plain.delivery_anchor, '2026-12-29');
  assert.deepEqual(v(plain, 'delivery_start', 'delivery_deadline', 'install_end'), { delivery_start: '2026-12-30', delivery_deadline: '2027-01-04', install_end: '2027-01-29' });
  assert.equal(plain.card4.shift_wd, 0);
});

test('no booked advance: nothing is computed and the contract waits for it', () => {
  const t = contractTerms(CTR, ctx({ milestones: stages({ advancePaid: null, interimPaid: null }) }));
  assert.equal(t.status, 'awaiting_advance');
  assert.equal(t.base_date.value, null);
  assert.equal(t.prod_end.value, null);
  assert.equal(t.final_due.value, null);
  assert.equal(t.advance_due.value, '2026-12-04', 'the advance due date is known before the advance is paid');
  const noAdvance = contractTerms({ ...CTR, advance_pct: 0 }, ctx({ milestones: stages({ advancePaid: null }) }));
  assert.equal(noAdvance.base_date.value, '2026-11-28', 'advance 0 % → Ден 0 = signing');
  assert.equal(noAdvance.advance_due.value, null);
  const unsigned = contractTerms({ ...CTR, signed_on: null, advance_pct: 0 }, ctx());
  assert.equal(unsigned.status, 'awaiting_signature');
});

test('convention B shifts by one working day (Ден 0 counts as production day 1)', () => {
  const t = contractTerms(CTR, ctx({ convention: 'B' }));
  assert.equal(t.convention, 'B');
  assert.deepEqual(v(t, 'advance_due', 'base_date', 'prod_start', 'prod_end', 'planned_delivery_end', 'interim_due', 'delivery_start', 'delivery_deadline',
    'install_start', 'install_end', 'final_due'), {
    advance_due: '2026-12-04', base_date: '2026-12-01', prod_start: '2026-12-02', prod_end: '2026-12-23', planned_delivery_end: '2026-12-31',
    interim_due: '2026-12-21', delivery_start: '2026-12-31', delivery_deadline: '2027-01-05', install_start: '2027-01-06', install_end: '2027-02-01',
    final_due: '2027-02-19' });
  assert.deepEqual(pause(t.pause), { active: true, from: '2026-12-29', lift: '2026-12-30', open: false, reasons: ['payment', 'readiness'] });
  assert.equal(t.card4.shift_wd, 2);
  // Ден 0 on a day off cannot count: B falls back to A for that contract
  const sat = contractTerms({ ...CTR, advance_pct: 0, readiness_letter_required: 0 }, ctx({ convention: 'B', milestones: [] }));
  const satA = contractTerms({ ...CTR, advance_pct: 0, readiness_letter_required: 0 }, ctx({ milestones: [] }));
  assert.equal(sat.prod_end.value, satA.prod_end.value);
});

test('an override pins its field and the fields after it follow the pinned value', () => {
  const ov = new Map([['delivery_deadline', { field: 'delivery_deadline', value: '2027-01-08', formula_value: '2027-01-05', created_by: 7, created_at: '2026-12-20 10:00:00', reason: 'x', kind: 'override', amendment_id: null }]]);
  const t = contractTerms(CTR, ctx({ overrides: ov }));
  assert.equal(t.delivery_deadline.value, '2027-01-08');
  assert.equal(t.delivery_deadline.formula, '2027-01-05');
  assert.deepEqual(t.delivery_deadline.override, { value: '2027-01-08', formula_value: '2027-01-05', by: 7, at: '2026-12-20 10:00:00', reason: 'x', kind: 'override', amendment: null });
  assert.deepEqual(v(t, 'install_start', 'install_end', 'final_due'), { install_start: '2027-01-11', install_end: '2027-02-04', final_due: '2027-02-24' });
  assert.equal(t.install_start.formula, '2027-01-11', 'a dependent formula reads the pinned parent');
  // UNCOV Ч.4 кол.7: the interim falls due 5 р.д. before the deadline that was set by hand (08.01 − 5 р.д., през 01.01 и уикенда = 31.12)
  assert.equal(t.interim_due.value, '2026-12-31');
  // C1-21: a pinned date is not a pause shift — the deadline is set by hand, so the PAUSE (30.12) moves nothing: 0
  assert.equal(t.card4.shift_wd, 0);
  const unpinned = contractTerms(CTR, ctx());
  assert.equal(unpinned.card4.shift_wd, 1);
  // no pause at all: a later hand-set deadline moves nothing on card 4
  const calm = contractTerms({ ...CTR, readiness_letter_required: 0 }, ctx({ overrides: ov }));
  assert.equal(calm.pause.active, false);
  assert.equal(calm.card4.shift_wd, 0);
});

test('C1-47: the internal delivery days are worked out from the typed terms before Ден 0 (a draft shows „авт. 3“)', () => {
  const draft = contractTerms({ ...CTR, signed_on: null, status: 'draft' }, ctx({ milestones: [] }));
  assert.equal(draft.status, 'awaiting_signature');
  assert.equal(draft.internal_delivery_days, 3, '20 − 17');
  assert.equal(contractTerms({ ...CTR, signed_on: null, status: 'draft', internal_delivery_days: 4 }, ctx({ milestones: [] })).internal_delivery_days, 4);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { start } from './helpers.mjs';
import { seedExample } from './contract_example_seed.mjs';
import { contractCalendar } from '../server/calendar.js';
import { ORDER_PHASE_LABELS } from '../server/calc.js';
import { stageStatus } from '../server/payments.js';

const r2 = n => Math.round((n + Number.EPSILON) * 100) / 100;
const TODAY = '2027-01-15';
const user = { perms: { projects: { read: true }, contracts: { read: true }, finance: { read: true }, logistics: { read: true }, technical: { read: true } } };
const val = (c, k) => c.terms[k]?.value ?? null;

test('CTR-2026-005 example: zone 1 cards and notes', async () => {
  const t = await start();
  try {
    const { pid } = await seedExample(t);
    const c = (await t.admin.get(`/api/projects/${pid}/contract`)).data;
    const got = {
      total: c.total,
      stageGross: r2(c.payments.reduce((s, m) => s + m.gross, 0)),
      codeMatches: /^CTR-\d{4}-\d{3}$/.test(c.code),
      subject_text: c.subject_text,
      progress_pct: c.progress_pct,
      card4: c.terms.card4,
      execution_notes: c.execution_notes,
      special_terms: c.special_terms,
    };
    assert.deepEqual(got, {
      total: 26410.02,
      stageGross: 31692.02,
      codeMatches: true,
      subject_text: 'Доставка и монтаж на детски съоръжения и настилка на обект: Детска площадка Театрална',
      progress_pct: 45,
      card4: { from: '2026-12-01', to: '2027-02-01', shift_wd: 1 },
      execution_notes: 'Спешно изпълнение до началото на февруари. Ограничен достъп за камион в часовете 08:00–10:00 ч. Предварително съгласуване с общината.',
      special_terms: 'Обещан от управителя безплатен монтаж на 1 бр. информационна табела и 1 кофа за отпадъци извън основната КС.',
    });
  } finally { await t.stop(); }
});

test('CTR-2026-005 example: zone 2 parameters and terms', async () => {
  const t = await start();
  try {
    const { pid } = await seedExample(t);
    const c = (await t.admin.get(`/api/projects/${pid}/contract`)).data;
    const got = {
      signed_on: c.signed_on,
      base: val(c, 'base_date'),
      days: [c.prod_delivery_days, c.internal_prod_days, c.install_days, c.final_payment_days],
      internal_delivery_days: c.terms.internal_delivery_days,
      readiness_required: c.readiness_letter_required,
      readiness_date: c.readiness_date,
      advance_due: val(c, 'advance_due'),
      prod_start: val(c, 'prod_start'),
      prod_end: val(c, 'prod_end'),
      interim_due: val(c, 'interim_due'),
      pause: { active: c.terms.pause.active, open: c.terms.pause.open, from: c.terms.pause.from, lift: c.terms.pause.lift },
      delivery_start: val(c, 'delivery_start'),
      delivery_deadline: val(c, 'delivery_deadline'),
      install_start: val(c, 'install_start'),
      install_end: val(c, 'install_end'),
      final_due: val(c, 'final_due'),
    };
    assert.deepEqual(got, {
      signed_on: '2026-11-28',
      base: '2026-12-01',
      days: [20, 17, 19, 14],
      internal_delivery_days: 3,
      readiness_required: 1,
      readiness_date: '2026-12-30',
      advance_due: '2026-12-04',
      prod_start: '2026-12-02',
      prod_end: '2026-12-29',
      interim_due: '2026-12-22',
      pause: { active: true, open: false, from: '2026-12-30', lift: '2026-12-30' },
      delivery_start: '2026-12-31',
      delivery_deadline: '2027-01-05',
      install_start: '2027-01-06',
      install_end: '2027-02-01',
      final_due: '2027-02-19',
    });
  } finally { await t.stop(); }
});

test('CTR-2026-005 example: zone 3 payment schedule rows', async () => {
  const t = await start();
  try {
    const { pid } = await seedExample(t);
    const c = (await t.admin.get(`/api/projects/${pid}/contract`)).data;
    const advPf = t.db.prepare("SELECT code FROM proformas WHERE project_id = ? AND kind = 'advance'").get(pid).code;
    const intPf = t.db.prepare("SELECT code FROM proformas WHERE project_id = ? AND kind = 'interim'").get(pid).code;
    const doc = m => m.document ? { type: m.document.type, code: m.document.code, date: m.document.date, proforma: m.document.proforma } : null;
    const got = {
      rows: c.payments.map(m => ({
        pct: m.pct,
        net: m.net,
        gross: m.gross,
        document: doc(m),
        sent: m.sent_at,
        due: m.due.value,
        paid: r2(m.paid),
        last_paid: m.last_paid_at,
        status: stageStatus(m, m.due.value, TODAY),
        note: m.note,
      })),
      schedule_gap: c.schedule_gap,
    };
    assert.deepEqual(got, {
      rows: [
        { pct: 50, net: 13205.01, gross: 15846.01, document: { type: 'invoice', code: 'Ф-ра 100045', date: '2026-12-01', proforma: advPf }, sent: '2026-11-28', due: '2026-12-04', paid: 15846.01, last_paid: '2026-12-01', status: 'paid', note: 'По банка' },
        { pct: 30, net: 7923.01, gross: 9507.61, document: { type: 'invoice', code: 'Ф-ра 100089', date: '2026-12-29', proforma: intPf }, sent: '2026-12-18', due: '2026-12-22', paid: 9507.61, last_paid: '2026-12-29', status: 'paid', note: '2 транша (21.12 и 29.12)' },
        { pct: 20, net: 5282.00, gross: 6338.40, document: null, sent: null, due: '2027-02-19', paid: 0, last_paid: null, status: 'upcoming', note: 'След ППП монтаж' },
      ],
      schedule_gap: 0,
    });
  } finally { await t.stop(); }
});

test('CTR-2026-005 example: zone 4 calendar lanes', async () => {
  const t = await start();
  try {
    const { pid } = await seedExample(t);
    const c = (await t.admin.get(`/api/projects/${pid}/contract`)).data;
    const cal5 = contractCalendar(t.db, user, pid, c, '2027-01-05');
    const cal15 = contractCalendar(t.db, user, pid, c, TODAY);
    const lane = (cal, key) => cal.lanes.find(l => l.key === key);
    const cl = lane(cal15, 'contract');
    const ci = Object.fromEntries(cl.items.map(i => [i.id, i]));
    const dl5 = lane(cal5, 'deliveries'), dl15 = lane(cal15, 'deliveries');
    const sup5 = Object.fromEntries(dl5.items.filter(i => i.id.startsWith('so-')).map(i => [i.label, i]));
    const sup15 = Object.fromEntries(dl15.items.filter(i => i.id.startsWith('so-')).map(i => [i.label, i]));
    const acts = lane(cal15, 'activities').items;
    const pays = lane(cal15, 'payments').items;
    const got = {
      contract: {
        ids: cl.items.map(i => i.id),
        signed: ci.signed.date,
        advance: ci.advance.date,
        advanceLabel: ci.advance.label,
        production: [ci.production.start, ci.production.end],
        pause: [ci.pause.start, ci.pause.end],
        pauseState: ci.pause.state,
        delivery: [ci.delivery.start, ci.delivery.end],
        install: [ci.install.start, ci.install.end],
      },
      deliveries: {
        deadline: dl15.deadline,
        counter: dl15.counter,
        real_delivery: dl15.real_delivery,
        suppliers: ['„Хъс“ ООД', '„Евронастилки“ ЕООД', '„Парк Дизайн“ АД'].map(name => ({
          name,
          sub: sup5[name].sub,
          ppp: sup5[name].ppp ?? null,
          ...(sup5[name].ppp ? {} : { eta: sup5[name].eta ?? null }),
          state15: sup15[name].state,
        })),
      },
      activities: acts.map(i => ({ pct: Number(String(i.sub).match(/^(\d+)%$/)?.[1]), state: i.state })),
      payments: pays.map(i => ({ date: i.date, amount: i.amount, state: i.state })),
    };
    assert.deepEqual(got, {
      contract: {
        ids: ['signed', 'advance', 'production', 'pause', 'delivery', 'install'],
        signed: '2026-11-28',
        advance: '2026-12-01',
        advanceLabel: 'Потвърден аванс',
        production: ['2026-12-02', '2026-12-29'],
        pause: ['2026-12-30', '2026-12-30'],
        pauseState: 'done',
        delivery: ['2026-12-31', '2027-01-05'],
        install: ['2027-01-06', '2027-02-01'],
      },
      deliveries: {
        deadline: '2027-01-05',
        counter: '2/3',
        real_delivery: '2027-01-04',
        suppliers: [
          { name: '„Хъс“ ООД', sub: ORDER_PHASE_LABELS.delivered, ppp: '2027-01-04', state15: 'done' },
          { name: '„Евронастилки“ ЕООД', sub: ORDER_PHASE_LABELS.delivered, ppp: '2027-01-04', state15: 'done' },
          // decision 8 (11.12.2026): the arrival is held against the delivery deadline (05.01) — an ETA of 06.01 is late already on 05.01
          { name: '„Парк Дизайн“ АД', sub: ORDER_PHASE_LABELS.late, ppp: null, eta: '2027-01-06', state15: 'late' },
        ],
      },
      activities: [{ pct: 100, state: 'done' }, { pct: 50, state: 'active' }, { pct: 0, state: 'pending' }],
      payments: [
        { date: '2026-12-01', amount: 15846.01, state: 'done' },
        { date: '2026-12-29', amount: 9507.61, state: 'done' },
        { date: '2027-02-19', amount: 6338.40, state: 'pending' },
      ],
    });
  } finally { await t.stop(); }
});

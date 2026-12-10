// DESIGN §9 T4 + ruling R-C1: the contract view computes working-day terms only for contracts with days_unit = 'working';
// a signed (or paid) contract cannot be switched by PATCH. Since 2.1 (10.12.2026) a new contract starts in working days;
// the existing contracts keep their unit (the calendar-day tests below switch their draft back with calendarDays).
import test from 'node:test';
import assert from 'node:assert/strict';
import { start, seedOffer, calendarDays } from './helpers.mjs';

const CONVERT_MSG = 'Смяната към работни дни за подписан договор става с отделна стъпка за преобразуване.';
async function project(t) {
  const s = await seedOffer(t); await t.admin.post(`/api/offers/${s.offer.id}/confirm`); t.sync();
  return t.db.prepare('SELECT MAX(id) i FROM projects').get().i;
}
async function signWorking(t, pid, extra = {}) {
  const a = t.admin;
  const p = await a.patch(`/api/projects/${pid}/contract`, { days_unit: 'working', subject_kind: 'supply_install', prod_delivery_days: 20, internal_prod_days: 17,
    install_days: 19, final_payment_days: 14, ...extra });
  assert.equal(p.status, 200, JSON.stringify(p.data));
  for (const x of ['submit', 'approve']) assert.equal((await a.post(`/api/projects/${pid}/contract/${x}`, { advance_pct: 50 })).status, 200);
  const s = await a.post(`/api/projects/${pid}/contract/sign`, { signed_on: '2026-11-28', install_start: '2027-01-06', install_deadline: '2027-02-01' });
  assert.equal(s.status, 200, JSON.stringify(s.data)); t.sync();
  return (await a.get(`/api/projects/${pid}/contract`)).data;
}

test('a working-day contract shows engine terms', async () => {
  const t = await start();
  try {
    const pid = await project(t), a = t.admin;
    const fresh = (await a.get(`/api/projects/${pid}/contract`)).data;
    assert.equal(fresh.days_unit, 'working', '2.1: a new contract counts working days, as the specification asks');
    assert.equal(fresh.terms.status, 'awaiting_signature', 'the engine answers from the start: no Ден 0 yet');
    let c = await signWorking(t, pid);
    assert.equal(c.days_unit, 'working');
    assert.equal(c.subject_kind, 'supply_install');
    assert.equal(c.terms.status, 'awaiting_advance', 'no advance booked yet');
    assert.equal(c.terms.base_date.value, null);
    assert.equal(c.terms.prod_end.value, null);
    const adv = c.payments.find(m => m.kind === 'advance');
    const pay = await a.post(`/api/projects/${pid}/payments`, { contract_payment_id: adv.id, amount: adv.gross, tx_date: '2026-12-01' });
    assert.equal(pay.status, 200, JSON.stringify(pay.data));
    c = (await a.get(`/api/projects/${pid}/contract`)).data;
    assert.equal(c.terms.convention, 'A');
    assert.equal(c.terms.base_date.value, '2026-12-01');
    assert.equal(c.terms.prod_start.value, '2026-12-02');
    assert.equal(c.terms.prod_end.value, '2026-12-29');
    assert.equal(c.terms.planned_delivery_end.value, '2027-01-04');
    assert.equal(c.terms.interim_due.value, '2026-12-22');
    // one deadline: the fields the calendar and the rest of the app read follow the engine for this contract
    assert.equal(c.delivery_due, c.terms.delivery_deadline.value);
    assert.equal(c.final_deadline, c.terms.install_end.value);
    // the start-day setting is read on every view
    t.db.prepare("UPDATE settings SET value = 'B' WHERE key = 'terms_day0_convention'").run();
    c = (await a.get(`/api/projects/${pid}/contract`)).data;
    assert.equal(c.terms.convention, 'B');
    assert.equal(c.terms.prod_end.value, '2026-12-23');
    // a decree rest day moves the term on the next read, nothing stale is stored
    t.db.prepare("UPDATE settings SET value = 'A' WHERE key = 'terms_day0_convention'").run();
    t.db.prepare("INSERT INTO holiday_adjustments (day, kind, name) VALUES ('2026-12-29', 'rest', 'Решение на МС')").run();
    c = (await a.get(`/api/projects/${pid}/contract`)).data;
    assert.equal(c.terms.prod_end.value, '2026-12-30');
  } finally { await t.stop(); }
});

test('the start-day setting exists with A as the default', async () => {
  const t = await start();
  try { assert.equal(t.db.prepare("SELECT value FROM settings WHERE key = 'terms_day0_convention'").get()?.value, 'A'); }
  finally { await t.stop(); }
});

test('a signed calendar-day contract cannot be switched to working days by PATCH', async () => {
  const t = await start();
  try {
    const pid = await project(t), a = t.admin; calendarDays(t);
    for (const x of ['submit', 'approve']) await a.post(`/api/projects/${pid}/contract/${x}`, { advance_pct: 50 });
    assert.equal((await a.post(`/api/projects/${pid}/contract/sign`, { signed_on: '2026-11-28', install_start: '2027-01-06', install_deadline: '2027-02-01' })).status, 200);
    t.sync();
    const before = t.db.prepare('SELECT * FROM contracts WHERE project_id = ?').get(pid);
    const r = await a.patch(`/api/projects/${pid}/contract`, { days_unit: 'working' });
    assert.equal(r.status, 400);
    assert.equal(r.data.error, CONVERT_MSG);
    assert.deepEqual(t.db.prepare('SELECT * FROM contracts WHERE project_id = ?').get(pid), before, 'row unchanged');
    // the operational day terms of a signed contract are still editable, and the unit stays calendar
    assert.equal((await a.patch(`/api/projects/${pid}/contract`, { prod_delivery_days: 25 })).status, 200);
    const c = (await a.get(`/api/projects/${pid}/contract`)).data;
    assert.equal(c.days_unit, 'calendar');
    assert.equal(c.terms, null);
  } finally { await t.stop(); }
});

test('an unsigned contract with booked money cannot be switched either; bad values are refused', async () => {
  const t = await start();
  try {
    const pid = await project(t), a = t.admin; calendarDays(t);
    assert.equal((await a.patch(`/api/projects/${pid}/contract`, { days_unit: 'weeks' })).status, 400);
    assert.equal((await a.patch(`/api/projects/${pid}/contract`, { subject_kind: 'x' })).status, 400);
    assert.equal((await a.patch(`/api/projects/${pid}/contract`, { internal_prod_days: -1 })).status, 400);
    const st = await a.put(`/api/projects/${pid}/contract/payments`, { kind: 'advance', amount: 100 });
    assert.equal(st.status, 200, JSON.stringify(st.data));
    const adv = st.data.payments.find(m => m.kind === 'advance');
    const pay = await a.post(`/api/projects/${pid}/payments`, { contract_payment_id: adv.id, amount: adv.gross, tx_date: '2026-11-20' });
    assert.equal(pay.status, 200, JSON.stringify(pay.data));
    const before = t.db.prepare('SELECT * FROM contracts WHERE project_id = ?').get(pid);
    const r = await a.patch(`/api/projects/${pid}/contract`, { days_unit: 'working' });
    assert.equal(r.status, 400);
    assert.equal(r.data.error, CONVERT_MSG);
    assert.deepEqual(t.db.prepare('SELECT * FROM contracts WHERE project_id = ?').get(pid), before);
  } finally { await t.stop(); }
});

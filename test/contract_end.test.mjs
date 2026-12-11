// Добавка към „Договорът в екрана“ (10.12.2026), част 1 т.3: an unknown montage end stays empty, never a guess.
// contractDates took „no install_end“ for „no montage phase“ and fell back to the delivery deadline. Null also means
// „the montage days are not typed yet“, and then the guessed end came out one working day BEFORE the montage start
// (measured: planned 2026-12-23..2026-12-22). The engine decides the contract's end by its kind and says so once.
import test from 'node:test';
import assert from 'node:assert/strict';
import { start, seedOffer, calendarDays } from './helpers.mjs';
import { supplierOrderPhase } from '../server/calc.js';

async function working(t, terms) {
  const a = t.admin, s = await seedOffer(t); await a.post(`/api/offers/${s.offer.id}/confirm`); t.sync();
  const pid = t.db.prepare('SELECT MAX(id) i FROM projects').get().i;
  const c0 = (await a.get(`/api/projects/${pid}/contract`)).data;
  const r = await a.patch(`/api/projects/${pid}/contract`, { days_unit: 'working', advance_pct: 50, prod_delivery_days: 20, internal_prod_days: 17, final_payment_days: 14, ...terms, row_version: c0.row_version });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  for (const x of ['submit', 'approve']) assert.equal((await a.post(`/api/projects/${pid}/contract/${x}`, {})).status, 200, x);
  assert.equal((await a.post(`/api/projects/${pid}/contract/sign`, { signed_on: '2026-11-20' })).status, 200); t.sync();
  const pf = t.db.prepare("SELECT id FROM proformas WHERE project_id = ? AND kind = 'advance'").get(pid);
  assert.equal((await a.post(`/api/proformas/${pf.id}/paid`, { paid_at: '2026-11-24' })).status, 200); t.sync();   // Ден 0
  return pid;
}
async function readers(t, pid) {
  const a = t.admin, v = (await a.get(`/api/projects/${pid}/contract`)).data;
  return { v, planned: { ...t.db.prepare('SELECT planned_start, planned_end FROM projects WHERE id = ?').get(pid) },
    card: (await a.get(`/api/projects/${pid}`)).data.contract, deadline: (await a.get(`/api/projects/${pid}/schedule`)).data.deadline };
}

for (const [label, terms] of [
  ['supply_install, montage days not typed', { subject_kind: 'supply_install' }],
  ['supply_install, montage days 0', { subject_kind: 'supply_install', install_days: 0 }],
  ['other, montage days not typed', { subject_kind: 'other' }],
  ['kind not set, montage days not typed', {}],
]) test(`${label}: the montage end and the contract end stay empty, nowhere before the start`, async () => {
  const t = await start();
  try {
    const pid = await working(t, terms), r = await readers(t, pid);
    assert.ok(r.v.terms.install_start.value, 'the engine knows the montage start');
    assert.equal(r.v.terms.install_end.value, null, 'the contract screen: unknown end');
    assert.equal(r.planned.planned_end, null, 'the project window');
    assert.equal(r.card.install_deadline, null, 'the card\'s montage deadline');
    assert.equal(r.deadline, null, 'the schedule deadline');
    assert.equal(r.v.final_deadline, null, 'the card\'s contract deadline');
    assert.equal(r.v.terms.contract_end, null);
  } finally { await t.stop(); }
});

test('supply only: the contract ends at the delivery deadline and has no montage', async () => {
  const t = await start();
  try {
    const pid = await working(t, { subject_kind: 'supply_only' }), r = await readers(t, pid);
    assert.ok(r.v.terms.delivery_deadline.value);
    assert.equal(r.v.terms.contract_end, r.v.terms.delivery_deadline.value);
    assert.equal(r.v.final_deadline, r.v.terms.delivery_deadline.value);
    assert.equal(r.card.install_deadline, null);
    assert.equal(r.planned.planned_end, null, 'no montage window, as for a calendar-day supply-only contract');
  } finally { await t.stop(); }
});

test('with the montage days typed, the window runs start..end and the contract ends with the montage', async () => {
  const t = await start();
  try {
    const pid = await working(t, { subject_kind: 'supply_install', install_days: 5 }), r = await readers(t, pid);
    const { install_start: s, install_end: e } = r.v.terms;
    assert.ok(s.value && e.value && e.value >= s.value);
    assert.equal(r.v.terms.contract_end, e.value);
    assert.deepEqual(r.planned, { planned_start: s.value, planned_end: e.value });
    assert.equal(r.deadline, e.value);
  } finally { await t.stop(); }
});

for (const [field, value] of [['install_end', 'before the start'], ['install_start', 'after the end']]) test(`a hand-set ${field} ${value} is refused`, async () => {
  const t = await start();
  try {
    const a = t.admin, pid = await working(t, { subject_kind: 'supply_install', install_days: 5 });
    const w = (await a.get(`/api/projects/${pid}/contract`)).data.terms;
    // a hand-set start moves a computed end with it, so the window inverts only against a hand-set end
    if (field === 'install_start') {
      assert.equal((await a.put(`/api/projects/${pid}/contract/terms/install_end`, { value: w.install_end.formula, reason: 'заключен' })).status, 200);
      assert.ok(t.db.prepare("SELECT COUNT(*) n FROM events WHERE type = 'contract.updated' AND new_value LIKE ?").get(`%${w.install_end.formula}%`).n > 0, 'an accepted pin leaves its event');
    }
    const bad = field === 'install_end' ? w.install_start.formula : w.install_end.formula;
    const shifted = new Date(Date.parse(bad) + (field === 'install_end' ? -86400000 : 86400000)).toISOString().slice(0, 10);
    const r = await a.put(`/api/projects/${pid}/contract/terms/${field}`, { value: shifted, reason: 'проба' });
    assert.equal(r.status, 400, JSON.stringify(r.data));
    assert.match(r.data.error, /преди началото на монтажа/);
    assert.equal(t.db.prepare("SELECT COUNT(*) n FROM term_overrides WHERE field = ? AND superseded_at IS NULL").get(field).n, 0, 'nothing pinned');
    assert.equal(t.db.prepare("SELECT COUNT(*) n FROM events WHERE type = 'contract.updated' AND new_value LIKE ?").get(`%${shifted}%`).n, 0, 'no event for a refused pin');
  } finally { await t.stop(); }
});

// Review 10.12.2026 (#9, #10, #24): the rule „the montage window runs start..end“ sat on the two pin routes only, and judged
// the whole window instead of the change. A PATCH of the day terms after signing inverted the window against a hand-set end
// (200); once inverted, every unrelated pin (an interim due date) was refused.
test('the day terms cannot invert the window; an unrelated pin is not blocked by an inversion it did not make', async () => {
  const t = await start();
  try {
    const a = t.admin, pid = await working(t, { subject_kind: 'supply_install', install_days: 5 });
    const cid = t.db.prepare('SELECT id FROM contracts WHERE project_id = ?').get(pid).id;
    const w = (await a.get(`/api/projects/${pid}/contract`)).data.terms;
    assert.equal((await a.put(`/api/projects/${pid}/contract/terms/install_end`, { value: w.install_end.formula, reason: 'заключен' })).status, 200);
    const rv = (await a.get(`/api/projects/${pid}/contract`)).data.row_version;
    const r = await a.patch(`/api/projects/${pid}/contract`, { internal_delivery_days: 10, row_version: rv });
    assert.equal(r.status, 400, 'the delivery moves the start past the hand-set end');
    assert.match(r.data.error, /преди началото на монтажа/);
    // an inversion that came another way (a pause, a holiday) does not block a change that leaves the window alone
    t.db.prepare("UPDATE term_overrides SET value = ? WHERE entity_type = 'contract' AND entity_id = ? AND field = 'install_end' AND superseded_at IS NULL")
      .run(new Date(Date.parse(w.install_start.formula) - 3 * 86400000).toISOString().slice(0, 10), cid);
    assert.equal((await a.put(`/api/projects/${pid}/contract/terms/interim_due`, { value: w.interim_due.formula, reason: 'по договорка' })).status, 200, 'an interim due date does not touch the montage window');
    assert.equal((await a.del(`/api/projects/${pid}/contract/terms/install_end`)).status, 200, 'clearing the hand-set end repairs the window');
  } finally { await t.stop(); }
});

// Review 10.12.2026 (#11, #12, #27): readers that mean the contract's end were left on install_end (the montage end only), so a
// supply-only contract lost its schedule deadline and planned end; and only one of the two supplier-order paths compared the
// arrival with the contract end, so Logistics and the contract calendar never marked a late order.
test('the readers of the contract end read contract_end on every path', async () => {
  const t = await start();
  try {
    const a = t.admin, pid = await working(t, { subject_kind: 'supply_only' });
    const v = (await a.get(`/api/projects/${pid}/contract`)).data;
    assert.ok(v.terms.contract_end, 'the engine knows the end after Ден 0');
    assert.equal((await a.get(`/api/projects/${pid}/schedule`)).data.deadline, v.terms.contract_end, 'the linear schedule deadline');
    // a supplier order arriving after the contract end is at risk on every path
    const lg = await t.mkUser('logi1', 'logistics');
    const sup = (await lg.post('/api/suppliers', { name: 'Късен доставчик' })).data;
    const line = t.db.prepare('SELECT * FROM project_lines WHERE project_id = ? ORDER BY sort, id LIMIT 1').get(pid);
    await lg.patch(`/api/project-lines/${line.id}`, { supplier_id: sup.id, row_version: line.row_version });
    const o = (await lg.post('/api/supplier-orders', { project_id: pid, supplier_id: sup.id, total_eur: 1000, advance_eur: 500, prod_days: 200, transport_days: 3, days_unit: 'working',
      items: [{ project_line_id: line.id, qty: 1 }] })).data;
    assert.equal((await a.post(`/api/supplier-orders/${o.id}/payments`, { stage: 'advance', vat_pct: 0, amount: 500, tx_date: '2026-11-25' })).status, 200); t.sync();
    const row = (await lg.get(`/api/supplier-orders?project_id=${pid}`)).data.find(x => x.id === o.id);
    assert.equal(row.terms.at_risk, true, 'the supplier-order list');
    const order = t.db.prepare('SELECT * FROM supplier_orders WHERE id = ?').get(o.id);
    assert.equal(supplierOrderPhase(t.db, order).terms.at_risk, true, 'Logistics and the contract calendar');
  } finally { await t.stop(); }
});

// Second review 10.12.2026 (C10): the window guard on PATCH ran only after signing, but Ден 0 can be pinned before signing and
// then the engine has a window. The guard goes by the window, not by the status.
test('before signing too: with Ден 0 pinned, the day terms cannot invert the window', async () => {
  const t = await start();
  try {
    const a = t.admin, s = await seedOffer(t); await a.post(`/api/offers/${s.offer.id}/confirm`); t.sync();
    const pid = t.db.prepare('SELECT MAX(id) i FROM projects').get().i;
    const c0 = (await a.get(`/api/projects/${pid}/contract`)).data;
    assert.equal((await a.patch(`/api/projects/${pid}/contract`, { days_unit: 'working', subject_kind: 'supply_install', advance_pct: 50, prod_delivery_days: 20, internal_prod_days: 17, install_days: 5, final_payment_days: 14, row_version: c0.row_version })).status, 200);
    const pin = await a.put(`/api/projects/${pid}/contract/terms/base_date`, { value: '2026-11-24', reason: 'по договорка' });
    assert.equal(pin.status, 200, JSON.stringify(pin.data));
    const w = (await a.get(`/api/projects/${pid}/contract`)).data;
    assert.equal(w.status, 'draft');
    assert.ok(w.terms.install_end.formula, 'the engine has a window before signing');
    assert.equal((await a.put(`/api/projects/${pid}/contract/terms/install_end`, { value: w.terms.install_end.formula, reason: 'заключен' })).status, 200);
    const rv = (await a.get(`/api/projects/${pid}/contract`)).data.row_version;
    const r = await a.patch(`/api/projects/${pid}/contract`, { internal_delivery_days: 10, row_version: rv });
    assert.equal(r.status, 400, 'the delivery moves the start past the hand-set end');
    assert.match(r.data.error, /преди началото на монтажа/);
  } finally { await t.stop(); }
});

// Second review 10.12.2026 (C11, C12): the project card's period lost the computed end of a calendar-day contract (the contract
// screen shows it), and the contracts list read the typed columns, empty for every signed working-day contract.
import { contractEnd } from '../web/src/pages/contract/contractEnd.ts';
test('the card and the contracts list show the contract end the contract screen shows', async () => {
  assert.equal(contractEnd({ days_unit: 'calendar', final_deadline: '2026-12-30', install_deadline: '2026-12-15' }), '2026-12-30', 'calendar days: the computed end first');
  assert.equal(contractEnd({ days_unit: 'calendar', final_deadline: null, install_deadline: '2026-12-15' }), '2026-12-15', 'calendar days: the typed end while none is computed');
  assert.equal(contractEnd({ days_unit: 'working', final_deadline: null, install_deadline: '2026-12-15' }), null, 'working days: never a typed date');
  const t = await start();
  try {
    const a = t.admin, pid = await working(t, { subject_kind: 'supply_install', install_days: 5 });
    const v = (await a.get(`/api/projects/${pid}/contract`)).data;
    const row = (await a.get('/api/contracts')).data.find(r => r.project_id === pid);
    assert.ok(v.terms.install_start.value && v.terms.contract_end);
    assert.equal(row.install_from, v.terms.install_start.value, '„Монтаж от“ from the engine');
    assert.equal(contractEnd(row), v.terms.contract_end, '„Краен срок“ from the engine');
    // a calendar-day contract: the list's end is the term the contract screen computes from the advance, not the typed date
    const s2 = await seedOffer(t); await a.post(`/api/offers/${s2.offer.id}/confirm`); t.sync();
    const p2 = t.db.prepare('SELECT MAX(id) i FROM projects').get().i;
    const c2 = (await a.get(`/api/projects/${p2}/contract`)).data;
    calendarDays(t);   // an older contract counted in calendar days (new ones cannot be — decision 1, 11.12.2026)
    assert.equal((await a.patch(`/api/projects/${p2}/contract`, { advance_pct: 50, prod_delivery_days: 20, install_days: 19, row_version: c2.row_version })).status, 200);
    for (const x of ['submit', 'approve']) assert.equal((await a.post(`/api/projects/${p2}/contract/${x}`, {})).status, 200, x);
    assert.equal((await a.post(`/api/projects/${p2}/contract/sign`, { signed_on: '2026-12-01', install_start: '2026-12-10', install_deadline: '2026-12-20' })).status, 200); t.sync();
    const pf = t.db.prepare("SELECT id FROM proformas WHERE project_id = ? AND kind = 'advance'").get(p2).id;
    assert.equal((await a.post(`/api/proformas/${pf}/paid`, { paid_at: '2026-12-03' })).status, 200); t.sync();
    const v2 = (await a.get(`/api/projects/${p2}/contract`)).data, row2 = (await a.get('/api/contracts')).data.find(r => r.project_id === p2);
    assert.equal(v2.final_deadline, '2027-01-11', '03.12 + 20 + 19 days');
    assert.equal(row2.final_deadline, v2.final_deadline);
    assert.equal(contractEnd(row2), '2027-01-11');
    assert.equal(row2.install_from, '2026-12-10', 'calendar days: the typed montage start');
  } finally { await t.stop(); }
});

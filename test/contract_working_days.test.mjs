// 2.1 / 2.3 (дизайн „Договорът в екрана“, 10.12.2026): новите договори се броят в работни дни, както иска заданието, и всяко
// място, което показва срок на такъв договор, чете изчислителя — не ръчно въведена дата и не календарни дни.
import test from 'node:test';
import assert from 'node:assert/strict';
import { start, seedOffer } from './helpers.mjs';
import { addWorkdays } from '../server/calc.js';

async function approved(t) {
  const a = t.admin, s = await seedOffer(t); await a.post(`/api/offers/${s.offer.id}/confirm`); t.sync();
  const pid = t.db.prepare('SELECT MAX(id) i FROM projects').get().i;
  const c0 = (await a.get(`/api/projects/${pid}/contract`)).data;
  return { a, pid, c0 };
}

test('a new contract counts working days; the unit is chosen until signing', async () => {
  const t = await start();
  try {
    const { a, pid, c0 } = await approved(t);
    assert.equal(c0.days_unit, 'working', 'the specification: terms in working days');
    // decision 1 (11.12.2026, C1-02): a contract is not switched to calendar days — they stay only on older contracts
    let r = await a.patch(`/api/projects/${pid}/contract`, { days_unit: 'calendar', row_version: c0.row_version });
    assert.equal(r.status, 400);
    assert.match(r.data.error, /работни дни/);
    r = await a.get(`/api/projects/${pid}/contract`);
    r = await a.patch(`/api/projects/${pid}/contract`, { days_unit: 'working', advance_pct: 50, prod_delivery_days: 20, internal_prod_days: 17, install_days: 10, final_payment_days: 14, row_version: r.data.row_version });
    assert.equal(r.status, 200);
    for (const x of ['submit', 'approve']) assert.equal((await a.post(`/api/projects/${pid}/contract/${x}`, {})).status, 200, x);
    // Приложение 3 of a working-day contract states its terms in working days, not empty dates
    const a3 = t.db.prepare('SELECT body FROM contract_appendices WHERE number = 3 ORDER BY id DESC LIMIT 1').get().body;
    assert.match(a3, /20 р\.д\./);
    assert.doesNotMatch(a3, /не е въведен/);
    // typed montage dates are not a second source: the engine gives them after Ден 0
    assert.equal((await a.post(`/api/projects/${pid}/contract/sign`, { signed_on: '2026-11-20', install_start: '2026-12-01', install_deadline: '2026-12-20' })).status, 200);
    t.sync();
    const c = t.db.prepare('SELECT id, install_start, install_deadline FROM contracts WHERE project_id = ?').get(pid);
    assert.deepEqual([c.install_start, c.install_deadline], [null, null]);
    // 2.3: the advance proforma falls due 5 working days after signing and moves with the day it is sent
    const pf = t.db.prepare("SELECT id, due_on FROM proformas WHERE project_id = ? AND kind = 'advance'").get(pid);
    assert.equal(pf.due_on, addWorkdays('2026-11-20', 5));
    assert.equal((await a.post(`/api/proformas/${pf.id}/sent`, { sent_at: '2026-11-23' })).status, 200);
    const view = (await a.get(`/api/projects/${pid}/contract`)).data;
    assert.equal(t.db.prepare('SELECT due_on FROM proformas WHERE id = ?').get(pf.id).due_on, view.terms.advance_due.value);
    assert.equal(view.terms.advance_due.value, addWorkdays('2026-11-23', 5));
    // after Ден 0 every reader shows the engine's montage window
    assert.equal((await a.post(`/api/proformas/${pf.id}/paid`, { paid_at: '2026-11-24' })).status, 200);
    t.sync();
    const terms = (await a.get(`/api/projects/${pid}/contract`)).data.terms;
    assert.equal((await a.get(`/api/projects/${pid}/schedule`)).data.deadline, terms.install_end.value, 'the linear schedule deadline');
    const card = (await a.get(`/api/projects/${pid}`)).data.contract;
    assert.deepEqual([card.install_start, card.install_deadline, card.delivery_deadline], [terms.install_start.value, terms.install_end.value, terms.delivery_deadline.value]);
    // the unit no longer changes once signed
    assert.equal((await a.patch(`/api/projects/${pid}/contract`, { days_unit: 'calendar' })).status, 400);
  } finally { await t.stop(); }
});

test('2.3: a supplier order in working days counts its readiness and delivery columns in working days', async () => {
  const t = await start();
  try {
    const { pid } = await approved(t);
    const lg = await t.mkUser('logi1', 'logistics');
    const sup = (await lg.post('/api/suppliers', { name: '3D Program' })).data;
    const line = t.db.prepare('SELECT * FROM project_lines WHERE project_id = ? ORDER BY sort, id LIMIT 1').get(pid);
    await lg.patch(`/api/project-lines/${line.id}`, { supplier_id: sup.id, row_version: line.row_version });
    const o = (await lg.post('/api/supplier-orders', { project_id: pid, supplier_id: sup.id, total_eur: 1000, advance_eur: 500, prod_days: 10, transport_days: 3, days_unit: 'working',
      items: [{ project_line_id: line.id, qty: 1 }] })).data;
    assert.equal((await t.admin.post(`/api/supplier-orders/${o.id}/payments`, { stage: 'advance', vat_pct: 0, amount: 500, tx_date: '2026-12-04' })).status, 200);
    const row = (await lg.get(`/api/supplier-orders?project_id=${pid}`)).data.find(x => x.id === o.id);
    // decision 7 (11.12.2026): the advance day (a working day here) is production day 1
    assert.equal(row.ready_date, addWorkdays('2026-12-04', 9));
    assert.equal(row.ready_date, row.terms.ready_date, 'the list and the order card show one date');
    assert.equal(row.expected_delivery, addWorkdays(row.ready_date, 3));
  } finally { await t.stop(); }
});

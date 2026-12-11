// DESIGN §9 T11: supplier-order terms in working days, rolling forecasts and producer-delay history.
import test from 'node:test';
import assert from 'node:assert/strict';
import { start, seedOffer } from './helpers.mjs';
import { addWorkdays, isWorkday } from '../server/calc.js';

async function world(t) {
  const s = await seedOffer(t);
  assert.equal((await t.admin.post(`/api/offers/${s.offer.id}/confirm`)).status, 200);
  t.sync();
  const project = (await t.admin.get('/api/projects')).data[0];
  const lg = await t.mkUser('logi1', 'logistics');
  const sup = (await lg.post('/api/suppliers', { name: '3D Program' })).data;
  const line = t.db.prepare('SELECT * FROM project_lines WHERE project_id = ? ORDER BY sort, id LIMIT 1').get(project.id);
  await lg.patch(`/api/project-lines/${line.id}`, { supplier_id: sup.id, row_version: line.row_version });
  return { project, lg, sup, line };
}

test('ready date from booked advance in working days; no advance rolls; producer delay keeps history', async () => {
  const t = await start();
  try {
    const { project, lg, sup, line } = await world(t);
    const create = await lg.post('/api/supplier-orders', { project_id: project.id, supplier_id: sup.id, total_eur: 14200, advance_eur: 7100,
      prod_days: 15, transport_days: 4, days_unit: 'working', owner_dept: 'technical', items: [{ project_line_id: line.id, qty: 1 }] });
    assert.equal(create.status, 200, JSON.stringify(create.data));
    const oid = create.data.id;

    const waiting = (await lg.get(`/api/supplier-orders?project_id=${project.id}`)).data.find(o => o.id === oid);
    assert.equal(waiting.phase, 'awaiting_advance');
    assert.equal(waiting.phase_label, 'Поръчано от Технически');
    assert.equal(waiting.terms.ready_date, null);
    const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Sofia' });
    // decision 7 (11.12.2026): today counts as production day 1 when it is a working day
    assert.equal(waiting.terms.ready_forecast, isWorkday(today) ? addWorkdays(today, 14) : addWorkdays(today, 15), 'rolling forecast = today + production working days');
    assert.equal(waiting.terms.ready_signal_on, null);

    const pay = await t.admin.post(`/api/supplier-orders/${oid}/payments`, { stage: 'advance', vat_pct: 0, amount: 7100, tx_date: '2026-12-02' });
    assert.equal(pay.status, 200, JSON.stringify(pay.data));
    const booked = (await lg.get(`/api/supplier-orders?project_id=${project.id}`)).data.find(o => o.id === oid);
    assert.equal(booked.phase, 'in_production');
    assert.equal(booked.terms.advance_booked_at, '2026-12-02');
    // the logistics spec's own example (decision 7): 02.12.2026 + 15 р.д. = 22.12.2026, the 7-day signal on 11.12.2026
    assert.equal(booked.terms.ready_date, '2026-12-22');
    assert.equal(booked.terms.ready_signal_on, '2026-12-11');
    assert.equal(booked.terms.ready_forecast, null);

    const d1 = await lg.post(`/api/supplier-orders/${oid}/delay`, { new_date: '2026-12-29', reason: 'производителят няма материал' });
    assert.equal(d1.status, 200, JSON.stringify(d1.data));
    const d2 = await lg.post(`/api/supplier-orders/${oid}/delay`, { new_date: '2027-01-05', reason: 'нов срок от завода' });
    assert.equal(d2.status, 200);
    const delayed = (await lg.get(`/api/supplier-orders?project_id=${project.id}`)).data.find(o => o.id === oid);
    assert.equal(delayed.terms.ready_date, '2027-01-05', 'latest delay wins');
    assert.equal(delayed.terms.ready_signal_on, '2026-12-21');
    assert.equal(delayed.terms.delay_history.length, 2, 'both delay rows stay in history');
    assert.match(delayed.terms.delay_history[0].reason, /нов срок|няма материал/);
    assert.equal((await lg.post(`/api/supplier-orders/${oid}/delay`, { new_date: '2027-01-06' })).status, 400, 'reason required');
  } finally { await t.stop(); }
});

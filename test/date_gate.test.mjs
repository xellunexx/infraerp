// One date gate (server/app.js reqDate, on calc.js calendarDay): a date that does not exist in the calendar (2026-02-31)
// is refused on every route that takes a date, and nothing is written. Date.parse('2026-02-31') is NOT NaN — it rolls to
// 03-03 — so a check built on it lets the date through; the guards below keep such copies from coming back.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { start, seedOffer, calendarDays, supplierId } from './helpers.mjs';
import * as app from '../server/app.js';
import * as cr from '../server/routes_change_requests.js';

const BAD = '2026-02-31';
const BANK = /датата на плащането по банка/;

test('the gate: real days pass, non-existent ones are refused, an empty optional date is null', () => {
  assert.equal(typeof app.reqDate, 'function', 'server/app.js exports reqDate');
  assert.equal(app.reqDate('2024-02-29', 'Дата'), '2024-02-29');
  assert.equal(app.reqDate('2026-12-31', 'Дата'), '2026-12-31');
  assert.equal(app.reqDate('', 'Дата', { required: false }), null);
  assert.equal(app.reqDate(null, 'Дата', { required: false }), null);
  for (const v of ['2026-02-29', '2026-02-31', '2026-04-31', '2026-13-01', '2026-00-10', '2026-01-00'])
    assert.throws(() => app.reqDate(v, 'Дата'), /календара/, v);
  for (const v of ['31.02.2026', '2026-2-3', 'утре', '2026-02-03T10:00'])
    assert.throws(() => app.reqDate(v, 'Дата'), /Невалидна дата/, v);
  assert.throws(() => app.reqDate('', 'Дата'), /задължително/);
});

test('every route that takes a date refuses 2026-02-31 and writes nothing', async () => {
  const t = await start();
  try {
    const a = t.admin, s = await seedOffer(t); await a.post(`/api/offers/${s.offer.id}/confirm`); t.sync(); calendarDays(t);
    const pid = t.db.prepare('SELECT MAX(id) i FROM projects').get().i;
    const line = t.db.prepare('SELECT id FROM project_lines WHERE project_id = ? AND removed = 0 ORDER BY id LIMIT 1').get(pid).id;
    const asset = (await a.post('/api/assets', { name: 'Бус', kind: 'vehicle' })).data;
    const okTx = (await a.post('/api/transactions', { project_id: pid, direction: 'out', category: 'x', amount: 10, tx_date: '2026-11-01' })).data;
    const inq = (await a.post('/api/inquiries', { customer_id: s.cust.id, title: 'Запитване' })).data;
    const offer = (await a.post('/api/offers', { customer_id: s.cust.id, title: 'Нова', site_address: 'София' })).data;
    const acc = (await a.post('/api/accommodations', { project_id: pid, place: 'Хотел', cost_per_night: 50 })).data;
    const task = (await a.post('/api/tasks', { project_id: pid, title: 'Задача', due_date: '2026-02-28' })).data;
    const pfPaid = (await a.post('/api/proformas', { project_id: pid, kind: 'other', amount: 10 })).data;
    const order = (await a.post('/api/supplier-orders', { project_id: pid, supplier_id: await supplierId(a, 'S'), total_eur: 1000, advance_eur: 500 })).data;
    const reported = (await a.post('/api/transactions', { project_id: pid, direction: 'in', category: 'client', amount: 10, tx_date: '2026-11-02' })).data;
    t.db.prepare("UPDATE transactions SET status = 'reported' WHERE id = ?").run(reported.id); // a payment waiting for Accounting
    assert.ok(okTx.id && inq.id && offer.id && acc.id && task.id && pfPaid.id && order.id && reported.id, 'fixtures');
    const snap = sql => JSON.stringify(t.db.prepare(sql).all());
    const cases = [
      ['POST /api/proformas issued_on', () => a.post('/api/proformas', { project_id: pid, kind: 'advance', amount: 10, issued_on: BAD }), 'SELECT * FROM proformas'],
      ['POST /api/proformas due_on', () => a.post('/api/proformas', { project_id: pid, kind: 'advance', amount: 10, due_on: BAD }), 'SELECT * FROM proformas'],
      ['POST /api/transactions tx_date', () => a.post('/api/transactions', { project_id: pid, direction: 'out', category: 'x', amount: 10, tx_date: BAD }), 'SELECT * FROM transactions'],
      ['POST /api/transactions due_on', () => a.post('/api/transactions', { project_id: pid, direction: 'out', category: 'x', amount: 10, tx_date: '2026-11-01', due_on: BAD }), 'SELECT * FROM transactions'],
      ['PATCH /api/transactions tx_date', () => a.patch(`/api/transactions/${okTx.id}`, { tx_date: BAD }), 'SELECT * FROM transactions'],
      ['GET /api/ledger from', () => a.get(`/api/ledger?from=${BAD}`), null],
      ['POST /api/accommodations date_from', () => a.post('/api/accommodations', { project_id: pid, place: 'Хотел', date_from: BAD }), 'SELECT * FROM accommodations'],
      ['PATCH /api/accommodations date_to', () => a.patch(`/api/accommodations/${acc.id}`, { date_to: BAD }), 'SELECT * FROM accommodations'],
      ['POST /api/deliveries planned_date', () => a.post('/api/deliveries', { project_id: pid, planned_date: BAD, items: [{ product_id: s.tile.id, qty: 1 }] }), 'SELECT * FROM deliveries'],
      ['POST /api/asset-allocations date_from', () => a.post('/api/asset-allocations', { asset_id: asset.id, project_id: pid, date_from: BAD, date_to: '2026-03-10' }), 'SELECT * FROM asset_allocations'],
      ['POST /api/attendance work_date', () => a.post('/api/attendance', { project_id: pid, work_date: BAD, worker: 'Иван' }), 'SELECT * FROM attendance'],
      ['GET attendance ?date', () => a.get(`/api/projects/${pid}/attendance?date=${BAD}`), null],
      ['POST /api/tasks due_date', () => a.post('/api/tasks', { project_id: pid, title: 'Друга', due_date: BAD }), 'SELECT * FROM tasks'],
      ['POST schedule start_date', () => a.post(`/api/projects/${pid}/schedule`, { name: 'Дейност', start_date: BAD }), 'SELECT * FROM schedule_items'],
      ['POST progress work_date', () => a.post(`/api/projects/${pid}/progress`, { project_line_id: line, qty: 1, work_date: BAD }), 'SELECT * FROM progress_entries'],
      ['POST /api/inquiries received_on', () => a.post('/api/inquiries', { customer_id: s.cust.id, title: 'Друго', received_on: BAD }), 'SELECT * FROM inquiries'],
      ['PATCH /api/inquiries received_on', () => a.patch(`/api/inquiries/${inq.id}`, { received_on: BAD }), 'SELECT * FROM inquiries'],
      ['PUT /api/offers offer_date', () => a.put(`/api/offers/${offer.id}`, { offer_date: BAD }), 'SELECT * FROM offer_versions'],
      ['POST /api/material-requests needed_by', () => a.post('/api/material-requests', { project_id: pid, needed_by: BAD, items: [{ product_id: s.tile.id, qty: 1 }] }), 'SELECT * FROM material_requests'],
      ['GET /api/reports/attendance from', () => a.get(`/api/reports/attendance?from=${BAD}`), null],
      ['PATCH contract delivery_deadline', () => a.patch(`/api/projects/${pid}/contract`, { delivery_deadline: BAD }), 'SELECT * FROM contracts'],
      ['PATCH contract install_start', () => a.patch(`/api/projects/${pid}/contract`, { install_start: BAD }), 'SELECT * FROM contracts'],
      ['PUT contract payments due_on', () => a.put(`/api/projects/${pid}/contract/payments`, { kind: 'interim', amount: 100, due_on: BAD }), 'SELECT * FROM contract_payments'],
      ['POST change request with a date', () => a.post('/api/change-requests', { entity_type: 'task', entity_id: task.id, kind: 'edit', payload: { due_date: BAD }, reason: 'корекция' }), 'SELECT * FROM change_requests'],
      // the bank date of a payment goes through ledger_rules.js bankDate (on calendarDay), with its own wording
      ['POST proforma paid_at', () => a.post(`/api/proformas/${pfPaid.id}/paid`, { paid_at: BAD }), 'SELECT * FROM transactions', BANK],
      ['POST project payment tx_date', () => a.post(`/api/projects/${pid}/payments`, { amount: 10, tx_date: BAD }), 'SELECT * FROM transactions', BANK],
      ['POST supplier order payment tx_date', () => a.post(`/api/supplier-orders/${order.id}/payments`, { stage: 'advance', vat_pct: 0, amount: 10, tx_date: BAD }), 'SELECT * FROM transactions', BANK],
      ['POST payment confirm tx_date', () => a.post(`/api/payments/${reported.id}/confirm`, { tx_date: BAD }), 'SELECT * FROM transactions', BANK],
    ];
    const missed = [];
    for (const [name, call, table, re = /календара/] of cases) {
      const before = table && snap(table), r = await call();
      if (r.status !== 400 || !re.test(r.data?.error || '')) missed.push(`${name}: ${r.status} ${r.data?.error ?? ''}`);
      else if (table && snap(table) !== before) missed.push(`${name}: refused but ${table} changed`);
    }
    // signing: the dates typed at signature go through the same gate
    for (const x of ['submit', 'approve']) await a.post(`/api/projects/${pid}/contract/${x}`, { advance_pct: 50 });
    for (const body of [{ signed_on: BAD, install_start: '2027-01-06', install_deadline: '2027-02-01' }, { signed_on: '2026-11-28', install_start: BAD, install_deadline: '2027-02-01' }]) {
      const before = snap('SELECT * FROM contracts'), r = await a.post(`/api/projects/${pid}/contract/sign`, body);
      if (r.status !== 400 || !/календара/.test(r.data?.error || '')) missed.push(`sign ${JSON.stringify(body)}: ${r.status} ${r.data?.error ?? ''}`);
      else if (snap('SELECT * FROM contracts') !== before) missed.push('sign: refused but contracts changed');
    }
    // a change request stored before this rule is checked again when it is applied (on a proforma; the apply path for every
    // record type is covered in change_request_apply.test.mjs)
    const pf = (await a.post('/api/proformas', { project_id: pid, kind: 'other', amount: 10, due_on: '2026-02-28' })).data;
    const ok = (await a.post('/api/change-requests', { entity_type: 'proforma', entity_id: pf.id, kind: 'edit', payload: { due_on: '2026-03-01' }, reason: 'корекция' })).data;
    t.db.prepare('UPDATE change_requests SET payload = ? WHERE id = ?').run(JSON.stringify({ due_on: BAD }), ok.id);
    const applied = await a.post(`/api/change-requests/${ok.id}/decide`, { decision: 'approve' });
    if (applied.status !== 400 || !/календара/.test(applied.data?.error || '')) missed.push(`change request apply: ${applied.status} ${applied.data?.error ?? ''}`);
    assert.equal(t.db.prepare('SELECT due_on FROM proformas WHERE id = ?').get(pf.id).due_on, '2026-02-28', 'proforma unchanged');
    assert.deepEqual(missed, []);
  } finally { await t.stop(); }
});

test('guard: no server file checks a date with Date.parse by hand — only calendarDay (server/calc.js) does', () => {
  const dir = path.resolve('server'), hits = [];
  for (const f of fs.readdirSync(dir).filter(f => f.endsWith('.js') && f !== 'calc.js'))
    fs.readFileSync(path.join(dir, f), 'utf8').split('\n').forEach((l, i) => { if (/isNaN\(\s*Date\.parse\(/.test(l)) hits.push(`${f}:${i + 1}`); });
  assert.deepEqual(hits, []);
});

test('guard: every change-request field that holds a date goes through the gate', () => {
  assert.ok(cr.DATE_COLS instanceof Set, 'routes_change_requests.js exports DATE_COLS');
  const NOT_DATES = new Set(['depends_on']); // schedule_items.depends_on is the id of the item it depends on
  const looksLikeDate = c => !NOT_DATES.has(c) && /(_on|_date|_start|_end|_deadline|^date_from|^date_to|^needed_by)$/.test(c);
  const missing = Object.entries(cr.ENTITY_TYPES).flatMap(([type, e]) => e.cols.filter(looksLikeDate).filter(c => !cr.DATE_COLS.has(c)).map(c => `${type}.${c}`));
  assert.deepEqual(missing, []);
});

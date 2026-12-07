// An approved change request is applied for every record type it offers. core.js updateRow always bumps row_version, so
// every table it writes to must have that column: tasks, project_stages, material_requests, attendance and documents had
// none, and approving an edit on them failed with „no such column: row_version" (the request stayed pending for good).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { start, seedOffer } from './helpers.mjs';
import { ENTITY_TYPES } from '../server/routes_change_requests.js';
import { migrateColumns } from '../server/db.js';

const TEXT_COLS = ['title', 'note', 'notes', 'name', 'description', 'team', 'special_terms', 'reason', 'crew'];

test('an approved edit is applied for every change-request record type', async () => {
  const t = await start();
  try {
    const a = t.admin, s = await seedOffer(t); await a.post(`/api/offers/${s.offer.id}/confirm`); t.sync();
    const pid = t.db.prepare('SELECT MAX(id) i FROM projects').get().i;
    const asset = (await a.post('/api/assets', { name: 'Бус', kind: 'vehicle' })).data;
    for (const [url, body] of [
      ['/api/transactions', { project_id: pid, direction: 'out', category: 'x', amount: 10, tx_date: '2026-11-01' }],
      ['/api/inquiries', { customer_id: s.cust.id, title: 'Запитване' }],
      ['/api/accommodations', { project_id: pid, place: 'Хотел', cost_per_night: 50 }],
      ['/api/tasks', { project_id: pid, title: 'Задача' }],
      ['/api/proformas', { project_id: pid, kind: 'other', amount: 10 }],
      ['/api/deliveries', { project_id: pid, planned_date: '2026-12-20', items: [{ product_id: s.tile.id, qty: 1 }] }],
      ['/api/asset-allocations', { asset_id: asset.id, project_id: pid, date_from: '2026-12-01', date_to: '2026-12-10' }],
      ['/api/attendance', { project_id: pid, work_date: '2026-12-01', worker: 'Иван' }],
      [`/api/projects/${pid}/schedule`, { name: 'Дейност' }],
      ['/api/material-requests', { project_id: pid, items: [{ product_id: s.tile.id, qty: 1 }] }],
      ['/api/smr-types', { code: 'SMR-T', name: 'Монтаж', unit: 'бр' }],
      ['/api/payment-requests', { project_id: pid, category: 'materialy', amount: 500, payee: 'Доставчик' }],
      ['/api/issues', { project_id: pid, kind: 'problem', title: 'Проблем' }],
    ]) assert.equal((await a.post(url, body)).status, 200, `fixture ${url}`);
    // a document row as the upload route writes it: the file itself plays no part in a change request
    t.db.prepare('INSERT INTO documents(project_id, entity_type, entity_id, category, title, created_by) VALUES (?,?,?,?,?,?)').run(pid, null, null, 'other', 'Документ', 1);
    const results = [];
    for (const [type, e] of Object.entries(ENTITY_TYPES)) {
      const row = t.db.prepare(`SELECT id FROM ${e.table} ORDER BY id DESC LIMIT 1`).get();
      if (!row) { results.push(`${type}: no fixture row — add one above`); continue; }
      const col = TEXT_COLS.find(c => e.cols.includes(c) && !e.versionCols?.includes(c)), val = `Проверка ${type}`;
      if (!col) { results.push(`${type}: no plain text column to edit`); continue; }
      const sub = await a.post('/api/change-requests', { entity_type: type, entity_id: row.id, kind: 'edit', payload: { [col]: val }, reason: 'проверка' });
      if (sub.status !== 200) { results.push(`${type}: submit ${sub.status} ${sub.data?.error}`); continue; }
      const dec = await a.post(`/api/change-requests/${sub.data.id}/decide`, { decision: 'approve' });
      const now = t.db.prepare(`SELECT ${col} v FROM ${e.table} WHERE id = ?`).get(row.id).v;
      const st = t.db.prepare('SELECT status FROM change_requests WHERE id = ?').get(sub.data.id).status;
      if (dec.status !== 200 || now !== val || st !== 'approved') results.push(`${type}: ${dec.status} ${dec.data?.error ?? ''} value=${now} request=${st}`);
    }
    assert.deepEqual(results, []);
  } finally { await t.stop(); }
});

/** Every table whose row_version the server bumps: the change-request types, the generic catalogue CRUD, each updateRow
 *  call that names its table, and each raw `UPDATE <table> SET … row_version = row_version + 1`. An updateRow call whose
 *  table is not a string literal must be the known one (the catalogue CRUD, covered above), or this list cannot be trusted.
 *  The change request's generic write is gone (phase 2): every type is written by its editor, under a literal table. */
const KNOWN_DYNAMIC = ['app.js: updateRow(db, table,'];
function updateRowTables() {
  const dir = path.resolve('server'), out = new Set(Object.values(ENTITY_TYPES).map(e => e.table)), dynamic = [];
  for (const f of fs.readdirSync(dir).filter(f => f.endsWith('.js'))) {
    const src = fs.readFileSync(path.join(dir, f), 'utf8');
    for (const m of src.matchAll(/updateRow\(\s*db\s*,\s*'(\w+)'/g)) out.add(m[1]);
    for (const m of src.matchAll(/\bcrud\(\s*'[^']*'\s*,\s*'(\w+)'/g)) out.add(m[1]);
    for (const m of src.matchAll(/UPDATE\s+(\w+)\s+SET\b[^;`'"]*?\brow_version\s*=\s*row_version\s*\+/g)) out.add(m[1]);
    for (const m of src.matchAll(/(?<!function )updateRow\(\s*(\w+)\s*,\s*([^'\s][^,]*),/g)) dynamic.push(`${f}: updateRow(${m[1]}, ${m[2]},`);
  }
  assert.deepEqual(dynamic.sort(), [...KNOWN_DYNAMIC].sort(), 'an updateRow call with a computed table: add its tables to this guard');
  return [...out].sort();
}

test('the status of a task or a material request is not changed by a change request (it has its own actions)', async () => {
  const t = await start();
  try {
    const a = t.admin, s = await seedOffer(t); await a.post(`/api/offers/${s.offer.id}/confirm`); t.sync();
    const pid = t.db.prepare('SELECT MAX(id) i FROM projects').get().i;
    const task = (await a.post('/api/tasks', { project_id: pid, title: 'Задача' })).data;
    const mr = (await a.post('/api/material-requests', { project_id: pid, items: [{ product_id: s.tile.id, qty: 1 }] })).data;
    assert.ok(task.id && mr.id, 'fixtures');
    const missed = [];
    for (const [type, id, table, to] of [['task', task.id, 'tasks', 'done'], ['material_request', mr.id, 'material_requests', 'approved']]) {
      const was = t.db.prepare(`SELECT status FROM ${table} WHERE id = ?`).get(id).status;
      const sub = await a.post('/api/change-requests', { entity_type: type, entity_id: id, kind: 'edit', payload: { status: to }, reason: 'проверка' });
      if (sub.status !== 400) missed.push(`${type} submit: ${sub.status}`);
      // a request stored while status was still offered is refused when it is applied
      const ok = (await a.post('/api/change-requests', { entity_type: type, entity_id: id, kind: 'edit', payload: { [type === 'task' ? 'title' : 'note']: 'x' }, reason: 'проверка' })).data;
      t.db.prepare('UPDATE change_requests SET payload = ? WHERE id = ?').run(JSON.stringify({ status: to }), ok.id);
      const dec = await a.post(`/api/change-requests/${ok.id}/decide`, { decision: 'approve' });
      if (dec.status !== 400) missed.push(`${type} apply: ${dec.status}`);
      const now = t.db.prepare(`SELECT status FROM ${table} WHERE id = ?`).get(id).status;
      if (now !== was) missed.push(`${type}: status ${was} -> ${now}`);
    }
    const meta = (await a.get('/api/change-requests/meta')).data;
    for (const type of ['task', 'material_request']) {
      const m = meta.find(x => x.type === type);
      assert.ok(m && m.cols.length && !m.cols.some(c => c.key === 'status'), `the form does not offer the status of ${type}`);
    }
    assert.deepEqual(missed, []);
  } finally { await t.stop(); }
});

test('guard: every table updateRow writes to has row_version', async () => {
  const t = await start();
  try {
    const tables = updateRowTables();
    assert.ok(tables.length > 20 && tables.includes('tasks') && tables.includes('customers'), `found ${tables.join(',')}`);
    const missing = tables.filter(tb => !t.db.prepare(`PRAGMA table_info(${tb})`).all().some(c => c.name === 'row_version'));
    assert.deepEqual(missing, []);
  } finally { await t.stop(); }
});

test('an existing database gets row_version on start (migrateColumns), its rows at 1', async () => {
  const t = await start();
  try {
    await t.admin.post('/api/tasks', { title: 'Стара задача' });
    const tables = updateRowTables(), has = tb => t.db.prepare(`PRAGMA table_info(${tb})`).all().some(c => c.name === 'row_version');
    // a database from before the column: take it away where it is, as an older deploy would have it
    for (const tb of tables) if (has(tb)) t.db.exec(`ALTER TABLE ${tb} DROP COLUMN row_version`);
    const added = migrateColumns(t.db);
    assert.deepEqual(tables.filter(tb => !has(tb)), [], 'every table has the column again');
    for (const tb of ['tasks', 'project_stages', 'material_requests', 'attendance', 'documents']) assert.ok(added.includes(`${tb}.row_version`), `${tb} migrated`);
    const bad = tables.filter(tb => t.db.prepare(`SELECT COUNT(*) n FROM ${tb} WHERE row_version IS NOT 1`).get().n);
    assert.deepEqual(bad, [], 'existing rows start at 1');
    assert.ok(t.db.prepare('SELECT COUNT(*) n FROM tasks').get().n >= 1, 'the old task is still there');
  } finally { await t.stop(); }
});

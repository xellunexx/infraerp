// Every real event is written once and only once: a repeat cycle (resolve again, reopen again) gets its own dedupe key,
// a record created after a delete never takes the deleted record's id (so it never inherits its keys or history),
// and a dropped duplicate is said in the log, not swallowed silently.
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import os from 'node:os'; import path from 'node:path'; import fs from 'node:fs';
import { start, seedOffer } from './helpers.mjs';
import { openDb } from '../server/db.js';
import { emit } from '../server/core.js';

const count = (db, type, id) => db.prepare(`SELECT COUNT(*) n FROM events WHERE type = ?${id == null ? '' : ' AND entity_id = ?'}`).get(...(id == null ? [type] : [type, id])).n;
const ok = (r, what) => assert.ok(r.status < 300, `${what}: ${r.status} ${JSON.stringify(r.data)}`);

test('an issue resolved a second time (after reopening) is announced again', async () => {
  const t = await start();
  try {
    const a = t.admin, db = t.db;
    const s = await seedOffer(t);
    await a.post(`/api/offers/${s.offer.id}/confirm`); t.sync();
    const p = (await a.get('/api/projects')).data[0];
    const i = (await a.post('/api/issues', { project_id: p.id, kind: 'problem', title: 'Теч' })).data;
    for (const [status, resolution] of [['in_progress'], ['resolved', 'оправено'], ['open'], ['in_progress'], ['resolved', 'оправено пак']])
      ok(await a.patch(`/api/issues/${i.id}`, { status, resolution }), `issue -> ${status}`);
    t.sync();
    assert.equal(count(db, 'issue.resolved', i.id), 2, 'each resolve is its own event');
    const last = db.prepare("SELECT new_value, status FROM events WHERE type = 'issue.resolved' AND entity_id = ? ORDER BY id DESC").get(i.id);
    assert.equal(JSON.parse(last.new_value).resolution, 'оправено пак');
    assert.equal(last.status, 'processed', 'its handlers ran');
  } finally { await t.stop(); }
});

test('a project reopened, requested and decided again: every cycle has its events', async () => {
  const t = await start();
  try {
    const a = t.admin, db = t.db;
    const s = await seedOffer(t);
    await a.post(`/api/offers/${s.offer.id}/confirm`); t.sync();
    const p = (await a.get('/api/projects')).data[0];
    // the reopen flow does not need a finished project; what is checked is that each cycle writes its own events
    ok(await a.post(`/api/projects/${p.id}/reopen-request`, { stage_code: 'execution', reason: 'r1' }), 'request 1');
    ok(await a.post(`/api/projects/${p.id}/reopen-decide`, { action: 'reject' }), 'reject 1');
    ok(await a.post(`/api/projects/${p.id}/reopen-request`, { stage_code: 'execution', reason: 'r2' }), 'request 2');
    ok(await a.post(`/api/projects/${p.id}/reopen-decide`, { action: 'reject' }), 'reject 2');
    ok(await a.post(`/api/projects/${p.id}/reopen-request`, { stage_code: 'execution', reason: 'r3' }), 'request 3');
    ok(await a.post(`/api/projects/${p.id}/reopen-decide`, { action: 'approve' }), 'approve 3');
    ok(await a.post(`/api/projects/${p.id}/reopen-request`, { stage_code: 'execution', reason: 'r4' }), 'request 4');
    ok(await a.post(`/api/projects/${p.id}/reopen-decide`, { action: 'approve' }), 'approve 4');
    t.sync();
    assert.equal(count(db, 'project.reopen_requested', p.id), 4, 'four requests');
    assert.equal(count(db, 'project.reopen_decided', p.id), 2, 'two rejections');
    assert.equal(count(db, 'project.reopened', p.id), 2, 'two reopenings');
    const reasons = db.prepare("SELECT new_value FROM events WHERE type = 'project.reopen_requested' AND entity_id = ? ORDER BY id").all(p.id).map(e => JSON.parse(e.new_value).reason);
    assert.deepEqual(reasons, ['r1', 'r2', 'r3', 'r4']);
    // the manager's queue shows the live request, not an earlier one
    const pending = db.prepare("SELECT COUNT(*) n FROM events WHERE type = 'project.reopen_requested' AND approval_status = 'pending'").get().n;
    assert.equal(pending, 0, 'every request was decided');
  } finally { await t.stop(); }
});

test('a record created after a delete gets a new id, its own events and no inherited history', async () => {
  const t = await start();
  try {
    const a = t.admin, db = t.db;
    const s = await seedOffer(t);
    await a.post(`/api/offers/${s.offer.id}/confirm`); t.sync();
    const p = (await a.get('/api/projects')).data[0];
    const i1 = (await a.post('/api/issues', { project_id: p.id, kind: 'problem', title: 'Първи' })).data;
    const cr = await a.post('/api/change-requests', { entity_type: 'issue', entity_id: i1.id, kind: 'delete', reason: 'грешка' });
    ok(cr, 'delete request'); ok(await a.post(`/api/change-requests/${cr.data.id}/decide`, { decision: 'approve' }), 'approve delete');
    assert.equal(db.prepare('SELECT COUNT(*) n FROM issues WHERE id = ?').get(i1.id).n, 0, 'deleted');
    const i2 = (await a.post('/api/issues', { project_id: p.id, kind: 'problem', title: 'Втори' })).data;
    assert.ok(i2.id > i1.id, `new id ${i2.id} is not the deleted ${i1.id}`);
    t.sync();
    assert.equal(count(db, 'issue.reported', i2.id), 1, 'the new issue is announced');
    assert.equal(db.prepare("SELECT COUNT(*) n FROM audit_log WHERE entity_type = 'issue' AND entity_id = ?").get(i2.id).n, 1, 'its history is its own');
  } finally { await t.stop(); }
});

test('a dropped duplicate event is said in the log', async () => {
  const t = await start();
  const warned = [], orig = console.warn;
  console.warn = (...m) => warned.push(m.join(' '));
  try {
    const first = emit(t.db, null, { type: 'x.test', origin: 'test', dedupe_key: 'x.test:1' });
    const again = emit(t.db, null, { type: 'x.test', origin: 'test', dedupe_key: 'x.test:1' });
    assert.ok(first); assert.equal(again, null);
    assert.equal(warned.filter(w => w.includes('x.test:1')).length, 1, 'one warning naming the key');
    emit(t.db, null, { type: 'x.test', origin: 'test' });
    assert.equal(warned.length, 1, 'an event without a key never collides');
  } finally { console.warn = orig; await t.stop(); }
});

const NEVER_REUSED = ['customers', 'products', 'smr_types', 'inquiries', 'offers', 'projects', 'transactions', 'proformas', 'payment_requests', 'accommodations',
  'deliveries', 'assets', 'asset_allocations', 'tasks', 'issues', 'schedule_items', 'attendance', 'material_requests', 'contract_payments'];

test('an existing database: the tables whose records can be deleted are rebuilt with AUTOINCREMENT, every row and id kept', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'autoinc-')), f = path.join(dir, 'old.db');
  let db, raw;
  try {
    // a database as production has it: the same tables without AUTOINCREMENT, with rows and a gap left by a delete
    db = openDb(f); db.close();
    raw = new DatabaseSync(f);
    raw.exec('PRAGMA foreign_keys = OFF');
    for (const tb of NEVER_REUSED) {
      const sql = raw.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?").get(tb).sql;
      assert.match(sql, /AUTOINCREMENT/, `${tb}: a fresh database has it`);
      raw.exec(`DROP TABLE ${tb}`); raw.exec(sql.replace(/\s+AUTOINCREMENT/, ''));
    }
    raw.exec("DELETE FROM sqlite_sequence");
    raw.exec('ALTER TABLE customers ADD COLUMN legacy_note TEXT'); // a column production still has and SCHEMA no longer names
    raw.exec("INSERT INTO customers(id, code, name) VALUES (1, 'CUS-1', 'A'), (2, 'CUS-2', 'B'), (5, 'CUS-5', 'C')");
    raw.exec("INSERT INTO projects(id, code, name, customer_id) VALUES (1, 'PRJ-1', 'P', 1)");
    // customer 9 was the newest once and was deleted: its history is still there
    raw.exec("INSERT INTO audit_log(entity_type, entity_id, action) VALUES ('customer', 9, 'create'), ('customer', 9, 'delete')");
    raw.exec("INSERT INTO issues(id, code, project_id, kind, title, status) VALUES (3, 'ISS-3', 1, 'problem', 'x', 'open')");
    raw.close();
    db = openDb(f);
    for (const tb of NEVER_REUSED)
      assert.match(db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?").get(tb).sql, /AUTOINCREMENT/, `${tb}: rebuilt`);
    assert.deepEqual(db.prepare('SELECT id, code FROM customers ORDER BY id').all().map(r => ({ ...r })), [{ id: 1, code: 'CUS-1' }, { id: 2, code: 'CUS-2' }, { id: 5, code: 'CUS-5' }]);
    assert.equal(db.prepare('SELECT title FROM issues WHERE id = 3').get().title, 'x');
    const next = Number(db.prepare("INSERT INTO customers(code, name) VALUES ('CUS-10', 'D')").run().lastInsertRowid);
    assert.equal(next, 10, 'the next id is above every id the history names (9), not the free 6');
    db.prepare('DELETE FROM customers WHERE id = 10').run();
    assert.equal(Number(db.prepare("INSERT INTO customers(code, name) VALUES ('CUS-11', 'E')").run().lastInsertRowid), 11, 'a deleted newest id does not come back');
    assert.equal(Number(db.prepare("INSERT INTO issues(code, project_id, kind, title) VALUES ('ISS-4', 1, 'problem', 'y')").run().lastInsertRowid), 4, 'no history above: the next id');
    assert.equal(db.prepare("SELECT COUNT(*) n FROM sqlite_master WHERE name LIKE '%__new'").get().n, 0, 'no half-built table left');
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
    db.close();
    // a second start changes nothing
    const schemaOf = () => { const h = new DatabaseSync(f); try { return h.prepare("SELECT name, sql FROM sqlite_master WHERE type = 'table' ORDER BY name").all().map(r => ({ ...r })); } finally { h.close(); } };
    const before = schemaOf();
    db = openDb(f); db.close();
    const after = schemaOf();
    assert.deepEqual(after, before);
  } finally {
    for (const h of [db, raw]) try { h?.close(); } catch { /* already closed */ }
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a table whose rows do not fit its definition is left as it is, said in the log, and the server still starts', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'autoinc-bad-')), f = path.join(dir, 'old.db');
  let db, raw; const errs = [], orig = console.error;
  try {
    db = openDb(f); db.close();
    raw = new DatabaseSync(f);
    raw.exec('PRAGMA foreign_keys = OFF');
    raw.exec('DROP TABLE tasks');
    raw.exec('CREATE TABLE tasks (id INTEGER PRIMARY KEY, code TEXT, title TEXT, status TEXT)'); // an old shape: title could be empty
    raw.exec("INSERT INTO tasks(id, code, title, status) VALUES (1, 'TSK-1', NULL, 'open')");
    raw.close();
    console.error = (...m) => errs.push(m.join(' '));
    db = openDb(f);
    console.error = orig;
    assert.equal(errs.filter(e => e.includes('tasks')).length, 1, 'one log line names the table');
    assert.doesNotMatch(db.prepare("SELECT sql FROM sqlite_master WHERE name = 'tasks'").get().sql, /AUTOINCREMENT/, 'left as it was');
    assert.equal(db.prepare('SELECT COUNT(*) n FROM tasks').get().n, 1, 'its rows kept');
    assert.match(db.prepare("SELECT sql FROM sqlite_master WHERE name = 'issues'").get().sql, /AUTOINCREMENT/, 'the other tables are rebuilt');
  } finally {
    console.error = orig;
    for (const h of [db, raw]) try { h?.close(); } catch { /* already closed */ }
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// BRIEF turn 3 AC1 + ruling R-M1: the contract opens in the „Договори“ module at /contracts/:id.
// GET /api/contracts/:id is a thin alias over the same view code as GET /api/projects/:pid/contract —
// same JSON, 404 for an unknown id, 403 for a role without contracts read.
import test from 'node:test';
import assert from 'node:assert/strict';
import { start, seedOffer } from './helpers.mjs';

async function project(t) {
  const s = await seedOffer(t);
  await t.admin.post(`/api/offers/${s.offer.id}/confirm`);
  t.sync();
  return t.db.prepare('SELECT MAX(id) i FROM projects').get().i;
}

test('GET /api/contracts/:id returns exactly what GET /api/projects/:pid/contract returns', async () => {
  const t = await start();
  try {
    const pid = await project(t), a = t.admin;
    const cid = t.db.prepare('SELECT id FROM contracts WHERE project_id = ?').get(pid)?.id;
    assert.ok(cid, 'a contract exists for the confirmed offer');
    const byProject = await a.get(`/api/projects/${pid}/contract`);
    assert.equal(byProject.status, 200, JSON.stringify(byProject.data));
    const byId = await a.get(`/api/contracts/${cid}`);
    assert.equal(byId.status, 200, JSON.stringify(byId.data));
    assert.deepEqual(byId.data, byProject.data, 'the module alias returns the same view, no second copy of the logic');
  } finally { await t.stop(); }
});

test('GET /api/contracts/:id is 404 for an unknown id', async () => {
  const t = await start();
  try {
    await project(t);
    const r = await t.admin.get('/api/contracts/999999');
    assert.equal(r.status, 404);
  } finally { await t.stop(); }
});

test('GET /api/contracts/:id is 403 for a role without contracts read', async () => {
  const t = await start();
  try {
    const pid = await project(t);
    const cid = t.db.prepare('SELECT id FROM contracts WHERE project_id = ?').get(pid)?.id;
    const brig = await t.mkUser('brig', 'brigadier');
    const r = await brig.get(`/api/contracts/${cid}`);
    assert.equal(r.status, 403);
  } finally { await t.stop(); }
});

// DESIGN §9 T9: supplier registry and procurement view over the КС lines.
import test from 'node:test';
import assert from 'node:assert/strict';
import { start, seedOffer } from './helpers.mjs';

async function project(t) {
  const s = await seedOffer(t);
  assert.equal((await t.admin.post(`/api/offers/${s.offer.id}/confirm`)).status, 200);
  t.sync();
  return { ...s, project: (await t.admin.get('/api/projects')).data[0] };
}

test('КС lines carry supplier, owner and the X–Y–Z counter', async () => {
  const t = await start();
  try {
    const lg = await t.mkUser('logi1', 'logistics');
    const tech = await t.mkUser('tech1', 'technical');
    const { project: p, tile } = await project(t);

    const sup = await lg.post('/api/suppliers', { name: '3D Program', country: 'България', city: 'Пловдив', address: 'инд. зона', email: 'sales@3d.example', phone: '032' });
    assert.equal(sup.status, 200, JSON.stringify(sup.data));
    assert.equal(sup.data.name, '3D Program');

    const lines = t.db.prepare('SELECT * FROM project_lines WHERE project_id = ? ORDER BY sort, id').all(p.id);
    assert.ok(lines.length >= 2);
    t.db.prepare('UPDATE project_lines SET product_id = ? WHERE id = ?').run(tile.id, lines[0].id);
    t.db.prepare('UPDATE products SET supplier = ? WHERE id = ?').run('3D Program', tile.id);

    const before = await lg.get(`/api/projects/${p.id}/procurement`);
    assert.equal(before.status, 200, JSON.stringify(before.data));
    const row0 = before.data.lines.find(x => x.id === lines[0].id);
    assert.equal(row0.supplier_name, '3D Program', 'default supplier comes from the product');
    assert.equal(row0.order_owner, 'logistics');
    assert.equal(row0.order_owner_label, 'Логистика');
    assert.equal(row0.transport_by_logistics, 0);
    assert.deepEqual(row0.counter, { contracted: row0.qty, ordered: 0, remaining: row0.qty });
    assert.equal(row0.ordered_qty, undefined, 'the counter is derived, never a stored column');

    const patch = await lg.patch(`/api/project-lines/${lines[0].id}`, { supplier_id: sup.data.id, order_owner: 'technical', transport_by_logistics: 1, row_version: row0.row_version });
    assert.equal(patch.status, 200, JSON.stringify(patch.data));
    assert.equal(patch.data.order_owner, 'technical');
    assert.equal(patch.data.order_owner_label, 'Технически р-л');
    assert.equal(patch.data.transport_by_logistics, 1);

    t.sync();
    const notes = t.db.prepare("SELECT department, title FROM notifications WHERE department = 'technical'").all();
    assert.ok(notes.some(n => n.title.includes('доставчик') || n.title.includes('Доставчик')), 'technical is notified of the supplier change');

    const after = await lg.get(`/api/projects/${p.id}/procurement`);
    const row = after.data.lines.find(x => x.id === lines[0].id);
    assert.equal(row.supplier_name, '3D Program');
    assert.equal(row.order_owner, 'technical');
    assert.equal(row.transport_by_logistics, 1);
    assert.deepEqual(row.counter, { contracted: row.qty, ordered: 0, remaining: row.qty });
    assert.equal((await tech.get(`/api/projects/${p.id}/procurement`)).status, 200);
  } finally { await t.stop(); }
});

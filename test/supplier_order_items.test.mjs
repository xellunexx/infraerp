// DESIGN §9 T10: one supplier order carries several КС positions within their remaining quantities.
import test from 'node:test';
import assert from 'node:assert/strict';
import { start, seedOffer, supplierId } from './helpers.mjs';

async function world(t) {
  const s = await seedOffer(t);
  assert.equal((await t.admin.post(`/api/offers/${s.offer.id}/confirm`)).status, 200);
  t.sync();
  const project = (await t.admin.get('/api/projects')).data[0];
  const lg = await t.mkUser('logi1', 'logistics');
  const sup = (await lg.post('/api/suppliers', { name: '3D Program' })).data;
  const lines = t.db.prepare('SELECT * FROM project_lines WHERE project_id = ? ORDER BY sort, id').all(project.id);
  for (const l of lines) await lg.patch(`/api/project-lines/${l.id}`, { supplier_id: sup.id, row_version: l.row_version });
  return { s, project, lg, sup, lines };
}

test('group order respects remaining quantity, cancel frees lines, legacy orders still listed', async () => {
  const t = await start();
  try {
    const { project, lg, sup, lines } = await world(t);
    const [l1, l2] = lines;

    const mixed = await lg.post('/api/supplier-orders', { project_id: project.id, supplier_id: sup.id, total_eur: 10, advance_eur: 0, prod_days: 1,
      items: [{ project_line_id: l1.id, qty: 1 }, { project_line_id: 99999, qty: 1 }] });
    assert.equal(mixed.status, 400);

    const first = await lg.post('/api/supplier-orders', { project_id: project.id, supplier_id: sup.id, total_eur: 1000, advance_eur: 0, prod_days: 15, transport_days: 4,
      items: [{ project_line_id: l1.id, qty: 1 }, { project_line_id: l2.id, qty: l2.qty }] });
    assert.equal(first.status, 200, JSON.stringify(first.data));
    assert.equal(first.data.supplier, '3D Program');
    assert.equal(first.data.items.length, 2);
    assert.equal(first.data.items.reduce((s, x) => s + x.qty, 0), 1 + l2.qty);

    const proc = (await lg.get(`/api/projects/${project.id}/procurement`)).data.lines;
    assert.equal(proc.find(x => x.id === l1.id).counter.ordered, 1);
    assert.equal(proc.find(x => x.id === l2.id).counter.ordered, l2.qty);
    assert.equal(proc.find(x => x.id === l1.id).counter.remaining, l1.qty - 1);
    assert.equal(proc.find(x => x.id === l2.id).counter.remaining, 0);

    const tooMuch = await lg.post('/api/supplier-orders', { project_id: project.id, supplier_id: sup.id, total_eur: 5, advance_eur: 0,
      items: [{ project_line_id: l2.id, qty: 1 }] });
    assert.equal(tooMuch.status, 400);
    assert.match(tooMuch.data.error, /остава 0/, 'second order racing for the last units is refused with the remainder');

    const legacy = await lg.post('/api/supplier-orders', { project_id: project.id, supplier_id: await supplierId(lg, 'Legacy Co'), total_eur: 50, advance_eur: 0, prod_days: 3 });
    assert.equal(legacy.status, 200);
    const listed = (await lg.get(`/api/supplier-orders?project_id=${project.id}`)).data;
    assert.ok(listed.some(o => o.id === legacy.data.id), 'legacy order without items still listed');
    assert.equal(listed.find(o => o.id === first.data.id).items.length, 2);

    const cancel = await lg.patch(`/api/supplier-orders/${first.data.id}`, { status: 'cancelled', row_version: first.data.row_version });
    assert.equal(cancel.status, 200, JSON.stringify(cancel.data));
    const freed = (await lg.get(`/api/projects/${project.id}/procurement`)).data.lines;
    assert.equal(freed.find(x => x.id === l2.id).counter.ordered, 0);
    assert.equal(freed.find(x => x.id === l2.id).counter.remaining, l2.qty);
  } finally { await t.stop(); }
});

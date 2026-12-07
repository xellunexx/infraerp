// One type gate for request input: a number field takes a number, a yes/no field takes yes or no, a link takes an id that exists.
// A wrong value is refused with a 400 that names the field — never stored as text, never swapped for a default, never a 500.
import test from 'node:test';
import assert from 'node:assert/strict';
import { start, seedOffer } from './helpers.mjs';

const refused = (r, label, what) => {
  assert.equal(r.status, 400, `${what}: expected 400, got ${r.status} ${JSON.stringify(r.data)}`);
  if (label) assert.match(String(r.data?.error), new RegExp(label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')), `${what}: the error names the field`);
};
const ok = (r, what) => assert.ok(r.status < 300, `${what}: expected 2xx, got ${r.status} ${JSON.stringify(r.data)}`);

test('catalogue: numbers and yes/no are typed on create and on edit', async () => {
  const t = await start();
  try {
    const a = t.admin, db = t.db;
    refused(await a.post('/api/products', { code: 'P1', name: 'x', unit: 'бр', unit_cost: 'abc' }), 'Себестойност', 'POST product unit_cost text');
    refused(await a.post('/api/products', { code: 'P1', name: 'x', unit: 'бр', unit_cost: '' }), 'Себестойност', 'POST product unit_cost empty');
    refused(await a.post('/api/products', { code: 'P1', name: 'x', unit: 'бр', unit_cost: -1 }), 'Себестойност', 'POST product unit_cost negative');
    refused(await a.post('/api/products', { code: 'P1', name: 'x', unit: 'бр', active: 'yes' }), 'Активен', 'POST product active text');
    assert.equal(db.prepare("SELECT COUNT(*) n FROM products WHERE code = 'P1'").get().n, 0, 'nothing stored after a refusal');
    const p = (await a.post('/api/products', { code: 'P1', name: 'x', unit: 'бр', unit_cost: '12.5', pallet_qty: '' })).data;
    const row = () => db.prepare('SELECT unit_cost, typeof(unit_cost) uc, pallet_qty, active, typeof(active) at, min_stock FROM products WHERE id = ?').get(p.id);
    assert.equal(row().uc, 'real'); assert.equal(row().unit_cost, 12.5); assert.equal(row().pallet_qty, null);
    for (const [body, label] of [[{ unit_cost: 'abc' }, 'Себестойност'], [{ unit_cost: '' }, 'Себестойност'], [{ unit_cost: true }, 'Себестойност'], [{ unit_price: 'x' }, 'Цена'],
      [{ min_stock: '' }, 'Мин. наличност'], [{ pallet_qty: 'x' }, 'Количество на палет'], [{ active: 'yes' }, 'Активен'], [{ active: 2 }, 'Активен'], [{ active: '' }, 'Активен']])
      refused(await a.patch(`/api/products/${p.id}`, body), label, `PATCH product ${JSON.stringify(body)}`);
    assert.equal(row().unit_cost, 12.5, 'refused edits change nothing');
    ok(await a.patch(`/api/products/${p.id}`, { active: '0', pallet_qty: '' }), 'PATCH product active "0"');
    assert.equal(row().active, 0); assert.equal(row().at, 'integer');
    ok(await a.patch(`/api/products/${p.id}`, { active: true, min_stock: '3' }), 'PATCH product active true');
    assert.equal(row().active, 1); assert.equal(row().min_stock, 3);
    const s = (await a.post('/api/smr-types', { code: 'S1', name: 's', unit: 'м2' })).data;
    refused(await a.patch(`/api/smr-types/${s.id}`, { labour_norm_h: 'x' }), 'Труд', 'PATCH smr labour_norm_h text');
    refused(await a.post('/api/smr-types', { code: 'S2', name: 's', unit: 'м2', labour_norm_h: '' }), 'Труд', 'POST smr labour_norm_h empty');
    // a text field stays free text
    ok(await a.patch(`/api/customers/${(await a.post('/api/customers', { name: 'C' })).data.id}`, { notes: '12abc' }), 'customer notes free text');
  } finally { await t.stop(); }
});

test('settings: a numeric setting takes only a number; a cleared one is refused, not stored as 0%', async () => {
  const t = await start();
  try {
    const a = t.admin, db = t.db;
    ok(await a.put('/api/settings', { vat_pct: '20' }), 'vat 20');
    const vat = () => db.prepare("SELECT value FROM settings WHERE key = 'vat_pct'").get()?.value;
    refused(await a.put('/api/settings', { vat_pct: '' }), 'vat_pct', 'vat_pct empty');
    refused(await a.put('/api/settings', { vat_pct: 'abc' }), 'vat_pct', 'vat_pct text');
    refused(await a.put('/api/settings', { company_name: 'X', overhead_pct: 'x' }), 'overhead_pct', 'overhead_pct text');
    assert.equal(vat(), '20', 'refused saves change nothing');
    assert.notEqual(db.prepare("SELECT value FROM settings WHERE key = 'company_name'").get()?.value, 'X', 'the whole save is refused, not half of it');
    ok(await a.put('/api/settings', { weather_min_temp: '-3', company_name: '', extra_work_limit: '2500' }), 'negative temperature and an empty text setting');
    assert.equal(db.prepare("SELECT value FROM settings WHERE key = 'weather_min_temp'").get().value, '-3');
  } finally { await t.stop(); }
});

test('contract, offer, accounting registers and project: typed fields', async () => {
  const t = await start();
  try {
    const a = t.admin, db = t.db;
    const s = await seedOffer(t);
    // POST /api/offers: a bad validity is refused like on edit, not silently replaced by 1
    refused(await a.post('/api/offers', { customer_id: s.cust.id, title: 'v', validity_months: 'abc' }), 'Валидност', 'POST offer validity text');
    const o2 = (await a.post('/api/offers', { customer_id: s.cust.id, title: 'v' })).data;
    assert.equal(db.prepare('SELECT validity_months v FROM offer_versions WHERE offer_id = ?').get(o2.id).v, 1, 'no validity given: the default 1');
    refused(await a.post('/api/offers', { customer_id: s.cust.id, title: 'v', inquiry_id: 99999 }), 'Запитване', 'POST offer inquiry_id unknown');
    // offer prelim_days
    refused(await a.put(`/api/offers/${o2.id}`, { prelim_days: 'x' }), 'Предварителни дни', 'offer prelim_days text');
    refused(await a.put(`/api/offers/${o2.id}`, { prelim_days: 1.5 }), 'Предварителни дни', 'offer prelim_days fraction');
    ok(await a.put(`/api/offers/${o2.id}`, { prelim_days: '5' }), 'offer prelim_days "5"');
    assert.deepEqual({ ...db.prepare('SELECT prelim_days v, typeof(prelim_days) t FROM offer_versions WHERE offer_id = ?').get(o2.id) }, { v: 5, t: 'integer' });
    ok(await a.put(`/api/offers/${o2.id}`, { prelim_days: '' }), 'offer prelim_days cleared');
    assert.equal(db.prepare('SELECT prelim_days v FROM offer_versions WHERE offer_id = ?').get(o2.id).v, null);
    // offer lines and sections: links to records that exist
    const line = { description: 'x', unit: 'бр', qty: 1, unit_price: 5 };
    refused(await a.put(`/api/offers/${o2.id}`, { lines: [{ ...line, product_id: 99999 }] }), 'Ред 1', 'offer line product_id unknown');
    refused(await a.put(`/api/offers/${o2.id}`, { lines: [{ ...line, smr_type_id: 99999 }] }), 'Ред 1', 'offer line smr_type_id unknown');
    refused(await a.put(`/api/offers/${o2.id}`, { lines: [{ ...line, image_document_id: 99999 }] }), 'Ред 1', 'offer line image unknown');
    refused(await a.put(`/api/offers/${o2.id}`, { sections: [{ title: 'S', image_document_id: 99999 }], lines: [line] }), 'Раздел 1', 'offer section image unknown');
    ok(await a.put(`/api/offers/${o2.id}`, { lines: [{ ...line, product_id: String(s.tile.id) }] }), 'offer line with an existing product id as text');
    assert.deepEqual({ ...db.prepare("SELECT product_id v, typeof(product_id) t FROM offer_lines l JOIN offer_versions v ON v.id = l.version_id WHERE v.offer_id = ?").get(o2.id) }, { v: s.tile.id, t: 'integer' });

    await a.post(`/api/offers/${s.offer.id}/confirm`); t.sync();
    const p = (await a.get('/api/projects')).data[0];
    // contract payment_terms_days
    for (const v of ['abc', '', 1.5, -1, 100000]) refused(await a.patch(`/api/projects/${p.id}/contract`, { payment_terms_days: v }), 'Срок за плащане', `contract payment_terms_days ${JSON.stringify(v)}`);
    ok(await a.patch(`/api/projects/${p.id}/contract`, { payment_terms_days: '30' }), 'contract payment_terms_days "30"');
    assert.deepEqual({ ...db.prepare('SELECT payment_terms_days v, typeof(payment_terms_days) t FROM contracts WHERE project_id = ?').get(p.id) }, { v: 30, t: 'integer' });
    // accountable persons and cost centres: active is yes/no
    const per = (await a.post('/api/accountable-persons', { name: 'W1' })).data;
    refused(await a.patch(`/api/accountable-persons/${per.id}`, { active: 'x' }), 'Активен', 'person active text');
    ok(await a.patch(`/api/accountable-persons/${per.id}`, { active: '0' }), 'person active "0"');
    assert.equal(db.prepare('SELECT active v FROM accountable_persons WHERE id = ?').get(per.id).v, 0);
    const cc = (await a.post('/api/cost-centers', { name: 'Офис' })).data;
    refused(await a.patch(`/api/cost-centers/${cc.id}`, { active: 'нe' }), 'Активен', 'cost centre active text');
    ok(await a.patch(`/api/cost-centers/${cc.id}`, { active: false }), 'cost centre active false');
    assert.equal(db.prepare('SELECT active v FROM cost_centers WHERE id = ?').get(cc.id).v, 0);
    // project
    for (const [body, label] of [[{ courier_pallets: 'x' }, 'Офисът приема палети'], [{ courier_pallets: 5 }, 'Офисът приема палети'],
      [{ payment_urgency: '' }, 'Спешност'], [{ payment_urgency: 'bogus' }, 'Спешност'],
      [{ technical_id: 99999 }, 'Технически'], [{ technical_id: 'abc' }, 'Технически'], [{ brigadier_id: 99999 }, 'Бригадир']])
      refused(await a.patch(`/api/projects/${p.id}`, body), label, `PATCH project ${JSON.stringify(body)}`);
    ok(await a.patch(`/api/projects/${p.id}`, { courier_pallets: 1, payment_urgency: 'urgent', technical_id: 1 }), 'project typed values');
    t.sync();
    const count = type => db.prepare('SELECT COUNT(*) n FROM events WHERE type = ?').get(type).n;
    const site0 = count('project.site_changed'), asg0 = count('project.assigned');
    ok(await a.patch(`/api/projects/${p.id}`, { courier_pallets: '1', technical_id: '1' }), 'same values as text');
    t.sync();
    assert.equal(count('project.site_changed'), site0, 'no change, no site_changed event');
    assert.equal(count('project.assigned'), asg0, 'no change, no assigned event');
    assert.deepEqual({ ...db.prepare('SELECT courier_pallets c, typeof(courier_pallets) ct, technical_id ti, typeof(technical_id) tt, payment_urgency u FROM projects WHERE id = ?').get(p.id) },
      { c: 1, ct: 'integer', ti: 1, tt: 'integer', u: 'urgent' });
    ok(await a.patch(`/api/projects/${p.id}`, { technical_id: '' }), 'unassign the technical person');
    assert.equal(db.prepare('SELECT technical_id v FROM projects WHERE id = ?').get(p.id).v, null);
  } finally { await t.stop(); }
});

test('links on create and edit: tasks, schedule, issues take ids that exist and store them as numbers', async () => {
  const t = await start();
  try {
    const a = t.admin, db = t.db;
    const s = await seedOffer(t);
    await a.post(`/api/offers/${s.offer.id}/confirm`); t.sync();
    const p = (await a.get('/api/projects')).data[0];
    const task = await a.post('/api/tasks', { title: 'T', project_id: p.id, assignee_id: '1' });
    ok(task, 'task with assignee id as text');
    assert.deepEqual({ ...db.prepare('SELECT assignee_id v, typeof(assignee_id) t FROM tasks WHERE id = ?').get(task.data.id) }, { v: 1, t: 'integer' });
    refused(await a.post('/api/tasks', { title: 'T', assignee_id: true }), null, 'task assignee true');
    refused(await a.post(`/api/projects/${p.id}/schedule`, { name: 'n', depends_on: true }), null, 'schedule depends_on true');
    refused(await a.post(`/api/projects/${p.id}/schedule`, { name: 'n', project_line_id: true }), null, 'schedule project_line_id true');
    const first = await a.post(`/api/projects/${p.id}/schedule`, { name: 'a' });
    const dep = await a.post(`/api/projects/${p.id}/schedule`, { name: 'b', depends_on: String(first.data.id) });
    ok(dep, 'schedule depends_on as text');
    assert.equal(db.prepare('SELECT typeof(depends_on) t FROM schedule_items WHERE id = ?').get(dep.data.id).t, 'integer');
    // issue edit: the product exists, the line is from the issue's own project
    const iss = (await a.post('/api/issues', { project_id: p.id, kind: 'problem', title: 'I' })).data;
    refused(await a.patch(`/api/issues/${iss.id}`, { product_id: 99999 }), null, 'issue product unknown');
    const o2 = (await a.post('/api/offers', { customer_id: s.cust.id, title: 'Втори' })).data;
    await a.put(`/api/offers/${o2.id}`, { lines: [{ description: 'Ред', unit: 'бр', qty: 2, unit_price: 10 }] });
    await a.post(`/api/offers/${o2.id}/confirm`); t.sync();
    const p2 = (await a.get('/api/projects')).data.find(x => x.id !== p.id);
    const foreignLine = db.prepare('SELECT id FROM project_lines WHERE project_id = ?').get(p2.id).id;
    refused(await a.patch(`/api/issues/${iss.id}`, { project_line_id: foreignLine }), null, 'issue line from another project');
    ok(await a.patch(`/api/issues/${iss.id}`, { product_id: String(s.tile.id) }), 'issue product as text');
    assert.equal(db.prepare('SELECT typeof(product_id) t FROM issues WHERE id = ?').get(iss.id).t, 'integer');
  } finally { await t.stop(); }
});

test('change requests: yes/no is strict, and a bad number is refused when the request is made', async () => {
  const t = await start();
  try {
    const a = t.admin, db = t.db;
    const s = await seedOffer(t);
    await a.patch(`/api/products/${s.tile.id}`, { active: 0 });
    const cr = await a.post('/api/change-requests', { entity_type: 'product', entity_id: s.tile.id, kind: 'edit', reason: 'r', payload: { active: '0', unit_cost: '7' } });
    ok(cr, 'CR active "0"');
    ok(await a.post(`/api/change-requests/${cr.data.id}/decide`, { decision: 'approve' }), 'approve');
    assert.deepEqual({ ...db.prepare('SELECT active, unit_cost FROM products WHERE id = ?').get(s.tile.id) }, { active: 0, unit_cost: 7 }, '"0" stays no');
    refused(await a.post('/api/change-requests', { entity_type: 'product', entity_id: s.tile.id, kind: 'edit', reason: 'r', payload: { active: 'maybe' } }), null, 'CR active text');
    refused(await a.post('/api/change-requests', { entity_type: 'product', entity_id: s.tile.id, kind: 'edit', reason: 'r', payload: { unit_cost: 'abc' } }), null, 'CR unit_cost text');
    await a.post(`/api/offers/${s.offer.id}/confirm`); t.sync();
    const p = (await a.get('/api/projects')).data[0];
    await a.patch(`/api/projects/${p.id}`, { courier_pallets: 1 });
    const cr2 = await a.post('/api/change-requests', { entity_type: 'project', entity_id: p.id, kind: 'edit', reason: 'r', payload: { courier_pallets: '0' } });
    ok(cr2, 'CR courier_pallets "0"');
    ok(await a.post(`/api/change-requests/${cr2.data.id}/decide`, { decision: 'approve' }), 'approve courier_pallets');
    assert.equal(db.prepare('SELECT courier_pallets v FROM projects WHERE id = ?').get(p.id).v, 0);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM change_requests WHERE status = 'pending'").get().n, 0, 'no request is left pending');
  } finally { await t.stop(); }
});

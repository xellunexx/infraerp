// Тъмния 3 (tester notes, 2026-11-28): contracts go to the Manager, proforma prefill data, products (unit / supplier / code),
// offer crew size, site names on warehouse requests.
import test from 'node:test';
import assert from 'node:assert/strict';
import { start, seedOffer, calendarDays, supplierId } from './helpers.mjs';
import { addSignedContractEvidence } from './helpers_signed_doc.mjs';

/** offer -> confirm; returns the project with a draft contract that has dates. */
async function draftContract(t) {
  const s = await seedOffer(t);
  assert.equal((await t.admin.post(`/api/offers/${s.offer.id}/confirm`)).status, 200);
  t.sync();
  const p = (await t.admin.get('/api/projects')).data[0];
  const c0 = (await t.admin.get(`/api/projects/${p.id}/contract`)).data;
  assert.equal((await t.admin.patch(`/api/projects/${p.id}/contract`, { install_start: '2026-01-05', install_deadline: '2026-12-20', delivery_deadline: '2025-12-28', row_version: c0.row_version })).status, 200);
  return { ...s, p };
}

test('т.1: every contract sent for approval reaches the Manager, and only the Manager approves it', async () => {
  const t = await start();
  try {
    const { p } = await draftContract(t);
    const georgi = await t.mkUser('georgi', 'contracts');
    const boss = await t.mkUser('boss', 'manager');
    const sub = await georgi.post(`/api/projects/${p.id}/contract/submit`, { advance_pct: 50 });
    assert.equal(sub.status, 200, JSON.stringify(sub.data));
    assert.equal(sub.data.status, 'review');
    t.sync();
    // a standard contract (no special terms) — before this change it went only to Договори
    const told = (await boss.get('/api/notifications')).data.filter(n => (n.title || '').startsWith('Договорът е изпратен за одобрение'));
    assert.ok(told.length >= 1, 'the Manager is told about the submitted contract');
    const queue = (await boss.get('/api/management')).data;
    assert.ok(queue.attention.approvals.some(a => a.type === 'contract.submitted'), 'the contract is in the Manager queue');
    // Договори cannot approve its own contract any more
    const self = await georgi.post(`/api/projects/${p.id}/contract/approve`);
    assert.equal(self.status, 403);
    const ok = await boss.post(`/api/projects/${p.id}/contract/approve`);
    assert.equal(ok.status, 200, JSON.stringify(ok.data));
    assert.equal(ok.data.status, 'approved');
    assert.ok(!(await boss.get('/api/management')).data.attention.approvals.some(a => a.type === 'contract.submitted'), 'decided contracts leave the queue');
  } finally { await t.stop(); }
});

test('т.10–12: a product keeps supplier and origin, its code can change (unique, recorded) and links follow by id', async () => {
  const t = await start();
  try {
    const { tile, smr } = await seedOffer(t);
    const tech = await t.mkUser('tech', 'technical');
    const before = (await tech.get('/api/products')).data.find(p => p.id === tile.id);
    await supplierId(tech, 'Керамика АД');   // decision 14/15 (11.12.2026): the producer is a row of the supplier register
    const r = await tech.patch(`/api/products/${tile.id}`, { ...before, code: 'PL-60', supplier: 'Керамика АД', origin_city: 'Кашан', origin_country: 'България', origin_address: 'Индустриална зона 3' });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.code, 'PL-60');
    assert.equal(r.data.supplier, 'Керамика АД');
    assert.equal(r.data.origin_country, 'България');
    // the recipe joins the product by id, so it shows the new code at once
    const recipe = (await t.admin.get(`/api/smr-types/${smr.id}/recipe`)).data;
    assert.ok(recipe.some(i => i.code === 'PL-60'), 'recipe shows the new code');
    // duplicate codes are refused
    const dup = await tech.patch(`/api/products/${tile.id}`, { ...r.data, code: 'M-002' });
    assert.equal(dup.status, 400);
    assert.match(dup.data.error, /M-002 вече съществува/);
    const empty = await tech.patch(`/api/products/${tile.id}`, { ...r.data, code: '  ' });
    assert.equal(empty.status, 400);
    // the change is in the record's history (who, old → new)
    const ev = t.db.prepare("SELECT prev_value, new_value, user_id FROM events WHERE type = 'product.updated' AND entity_id = ? ORDER BY id DESC LIMIT 1").get(tile.id);
    assert.equal(JSON.parse(ev.prev_value).code, 'M-001');
    assert.equal(JSON.parse(ev.new_value).code, 'PL-60');
    // customers keep their running number: a code in the body is ignored there
    const cus = (await t.admin.get('/api/customers')).data[0];
    const cu = await t.admin.patch(`/api/customers/${cus.id}`, { ...cus, code: 'X-1' });
    assert.equal(cu.status, 200);
    assert.equal(cu.data.code, cus.code);
  } finally { await t.stop(); }
});

test('т.9: the brigade size is typed on the offer, validated, and carried into a new revision', async () => {
  const t = await start();
  try {
    const { offer } = await seedOffer(t);
    const o0 = (await t.admin.get(`/api/offers/${offer.id}`)).data;
    const r = await t.admin.put(`/api/offers/${offer.id}`, { crew_size: 4, row_version: o0.row_version });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    const cur = d => d.versions.find(v => v.version === d.current_version);
    assert.equal(cur(r.data).crew_size, 4);
    assert.equal((await t.admin.put(`/api/offers/${offer.id}`, { crew_size: 0, row_version: r.data.row_version })).status, 400, 'at least one worker');
    const rev = await t.admin.post(`/api/offers/${offer.id}/revise`, { reason: 'нова цена' });
    assert.equal(rev.status, 200, JSON.stringify(rev.data));
    const o2 = (await t.admin.get(`/api/offers/${offer.id}`)).data;
    assert.equal(o2.current_version, 2);
    assert.equal(cur(o2).crew_size, 4, 'the new revision keeps the brigade size');
    const cleared = await t.admin.put(`/api/offers/${offer.id}`, { crew_size: '', row_version: o2.row_version });
    assert.equal(cur(cleared.data).crew_size, null);
  } finally { await t.stop(); }
});

test('т.13: warehouse requests, movements and reservations carry the site name, not only its code', async () => {
  const t = await start();
  try {
    const { offer, tile } = await seedOffer(t);
    assert.equal((await t.admin.post(`/api/offers/${offer.id}/confirm`)).status, 200);
    t.sync();
    const p = (await t.admin.get('/api/projects')).data[0];
    const mr = await t.admin.post('/api/material-requests', { project_id: p.id, needed_by: '2026-12-01', items: [{ product_id: tile.id, qty: 5 }] });
    assert.equal(mr.status, 200, JSON.stringify(mr.data));
    const list = (await t.admin.get('/api/material-requests')).data;
    assert.equal(list[0].project_code, p.code);
    assert.equal(list[0].project_name, p.name);
    const byProject = (await t.admin.get(`/api/projects/${p.id}/material-requests`)).data;
    assert.equal(byProject[0].project_name, p.name);
  } finally { await t.stop(); }
});

test('т.3: the site technician corrects the client contact from the site card; name stays; others cannot', async () => {
  const t = await start();
  try {
    const { offer } = await seedOffer(t);
    assert.equal((await t.admin.post(`/api/offers/${offer.id}/confirm`)).status, 200);
    t.sync();
    const p = (await t.admin.get('/api/projects')).data[0];
    const tech = await t.mkUser('tech', 'technical');
    const lg = await t.mkUser('lg', 'logistics');
    const row = (await t.admin.get(`/api/projects/${p.id}`)).data;
    await t.admin.patch(`/api/projects/${p.id}`, { technical_id: t.db.prepare("SELECT id FROM users WHERE username = 'tech'").get().id, row_version: row.row_version });
    const r = await tech.patch(`/api/projects/${p.id}/customer-contact`, { contact_person: 'Мария Петрова', phone: '0899 111 222', email: 'm.petrova@example.bg', name: 'Друго име' });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.contact_person, 'Мария Петрова');
    assert.equal(r.data.phone, '0899 111 222');
    assert.equal(r.data.name, 'Тест Клиент ООД', 'the name is not changed from the site card');
    // one customer row: Клиенти shows the same contact
    const cus = (await t.admin.get('/api/customers')).data.find(c => c.id === r.data.id);
    assert.equal(cus.email, 'm.petrova@example.bg');
    // recorded in the project's history (old → new)
    const ev = t.db.prepare("SELECT project_id, prev_value, new_value FROM events WHERE type = 'customer.updated' ORDER BY id DESC LIMIT 1").get();
    assert.equal(ev.project_id, p.id);
    assert.equal(JSON.parse(ev.prev_value).contact_person, 'Иван Иванов');
    assert.equal(JSON.parse(ev.new_value).contact_person, 'Мария Петрова');
    assert.equal((await tech.patch(`/api/projects/${p.id}/customer-contact`, { email: 'не-е-имейл' })).status, 400);
    assert.equal((await lg.patch(`/api/projects/${p.id}/customer-contact`, { phone: '1' })).status, 403, 'read-only roles cannot');
  } finally { await t.stop(); }
});

test('т.8: with a brigade size, each activity lasts man-days ÷ workers and shows how many people work on it', async () => {
  const t = await start();
  try {
    const s = await seedOffer(t);
    const o0 = (await t.admin.get(`/api/offers/${s.offer.id}`)).data;
    const v0 = o0.versions.find(v => v.version === o0.current_version);
    // line 1: 100 м2 × 0.05 надници = 5 man-days ÷ 2 workers → 3 days; line 2 has no man-days → keeps its 2 planned days
    const lines = v0.lines.map((l, i) => ({ ...l, labour_days: i === 0 ? 0.05 : 0 }));
    const put = await t.admin.put(`/api/offers/${s.offer.id}`, { crew_size: 2, lines, row_version: o0.row_version });
    assert.equal(put.status, 200, JSON.stringify(put.data));
    assert.equal((await t.admin.post(`/api/offers/${s.offer.id}/confirm`)).status, 200);
    t.sync(); calendarDays(t);
    const p = (await t.admin.get('/api/projects')).data[0];
    const planned = t.db.prepare('SELECT name, crew FROM schedule_items WHERE project_id = ? ORDER BY sort, id').all(p.id);
    assert.deepEqual(planned.map(x => x.crew), ['3', '2']);
    const c0 = (await t.admin.get(`/api/projects/${p.id}/contract`)).data;
    await t.admin.patch(`/api/projects/${p.id}/contract`, { install_start: '2026-03-02', install_deadline: '2026-12-20', delivery_deadline: '2026-02-20', row_version: c0.row_version });
    await t.admin.post(`/api/projects/${p.id}/contract/submit`, { advance_pct: 0 });
    await t.admin.post(`/api/projects/${p.id}/contract/approve`);
    const cid = t.db.prepare('SELECT id FROM contracts WHERE project_id = ?').get(p.id).id;
    await addSignedContractEvidence(t, p.id, cid, '2026-02-01');
    assert.equal((await t.admin.post(`/api/projects/${p.id}/contract/sign`, { signed_on: '2026-02-01' })).status, 200);
    t.sync();
    const dated = t.db.prepare('SELECT start_date, end_date, crew FROM schedule_items WHERE project_id = ? ORDER BY sort, id').all(p.id);
    // C1-01 (11.12.2026): laid out in working days — 3 March is a public holiday, so 3 days from Mon 02.03 end Thu 05.03,
    // and the next 2 days are Fri 06.03 and Mon 09.03
    assert.deepEqual({ ...dated[0] }, { start_date: '2026-03-02', end_date: '2026-03-05', crew: '2' });
    assert.deepEqual({ ...dated[1] }, { start_date: '2026-03-06', end_date: '2026-03-09', crew: '2' });
    const acts = (await t.admin.get(`/api/projects/${p.id}/calendar`)).data.lanes.find(l => l.key === 'activities');
    assert.ok(acts.items.every(i => / · 2 души$/.test(i.label)), JSON.stringify(acts.items.map(i => i.label)));
  } finally { await t.stop(); }
});

// One write path: an approved change request changes a record through the same function as the record's own edit route —
// the same refusals, the same side effects, the same notices. Before, approval wrote with a bare updateRow and skipped
// them all (measured: double-booked machines, an issue „resolved" with no resolution, a delivery skipping „in transit",
// a 150 % discount, a signed contract moved without an annex).
import test from 'node:test';
import assert from 'node:assert/strict';
import { start, seedOffer } from './helpers.mjs';
import { ENTITY_TYPES } from '../server/routes_change_requests.js';

/** Types with no edit route of their own: phase 2 gives them an editor (until then they keep the old path). */
const PHASE2 = ['task', 'proforma', 'payment_request', 'project_stage', 'attendance', 'document', 'material_request', 'project_line'];

async function world() {
  const t = await start();
  const a = t.admin, s = await seedOffer(t); await a.post(`/api/offers/${s.offer.id}/confirm`); t.sync();
  const pid = t.db.prepare('SELECT MAX(id) i FROM projects').get().i;
  const cr = async (type, id, payload) => {
    const sub = await a.post('/api/change-requests', { entity_type: type, entity_id: id, kind: 'edit', payload, reason: 'проверка' });
    if (sub.status !== 200) return { stage: 'submit', status: sub.status, error: sub.data?.error };
    const d = await a.post(`/api/change-requests/${sub.data.id}/decide`, { decision: 'approve' });
    return { stage: 'apply', status: d.status, error: d.data?.error, id: sub.data.id };
  };
  return { t, a, s, pid, cr };
}

test('a change the own route refuses is refused the same way through a change request, and nothing is written', async () => {
  const { t, a, s, pid, cr } = await world();
  try {
    const asset = (await a.post('/api/assets', { name: 'Бус', kind: 'vehicle' })).data;
    await a.post('/api/asset-allocations', { asset_id: asset.id, project_id: pid, date_from: '2026-12-01', date_to: '2026-12-10' });
    const al = (await a.post('/api/asset-allocations', { asset_id: asset.id, project_id: pid, date_from: '2026-12-20', date_to: '2026-12-25' })).data;
    const issue = (await a.post('/api/issues', { project_id: pid, kind: 'problem', title: 'Теч' })).data;
    const si = (await a.post(`/api/projects/${pid}/schedule`, { name: 'Дейност', start_date: '2026-12-10', end_date: '2026-12-20' })).data;
    const dl = (await a.post('/api/deliveries', { project_id: pid, planned_date: '2026-12-20', items: [{ product_id: s.tile.id, qty: 1 }] })).data;
    const offer = (await a.post('/api/offers', { customer_id: s.cust.id, title: 'Нова', site_address: 'София' })).data;
    const acc = (await a.post('/api/accommodations', { project_id: pid, place: 'Хотел', cost_per_night: 50 })).data;
    const tx = (await a.post('/api/transactions', { project_id: pid, direction: 'in', category: 'client', amount: 10, tx_date: '2026-11-02' })).data;
    t.db.prepare("UPDATE transactions SET status = 'reported' WHERE id = ?").run(tx.id); // waiting for Accounting
    assert.ok(al.id && issue.id && si.id && dl.id && offer.id && acc.id && tx.id, 'fixtures');
    const snap = sql => JSON.stringify(t.db.prepare(sql).all());
    const cases = [
      ['asset_allocation', al.id, { date_from: '2026-12-05' }, () => a.patch(`/api/asset-allocations/${al.id}`, { date_from: '2026-12-05' }), 'SELECT * FROM asset_allocations'],
      ['issue', issue.id, { status: 'resolved' }, () => a.patch(`/api/issues/${issue.id}`, { status: 'resolved' }), 'SELECT * FROM issues'],
      ['schedule_item', si.id, { end_date: '2026-12-01' }, () => a.patch(`/api/schedule-items/${si.id}`, { end_date: '2026-12-01' }), 'SELECT * FROM schedule_items'],
      ['delivery', dl.id, { status: 'delivered' }, () => a.patch(`/api/deliveries/${dl.id}`, { status: 'delivered' }), 'SELECT * FROM deliveries'],
      ['delivery', dl.id, { pallets: -5 }, () => a.patch(`/api/deliveries/${dl.id}`, { pallets: -5 }), 'SELECT * FROM deliveries'],
      ['asset', asset.id, { status: 'broken' }, () => a.patch(`/api/assets/${asset.id}`, { status: 'broken' }), 'SELECT * FROM assets'],
      ['offer', offer.id, { discount_pct: 150 }, () => a.put(`/api/offers/${offer.id}`, { discount_pct: 150 }), 'SELECT * FROM offer_versions'],
      ['accommodation', acc.id, { cost_per_night: -100 }, () => a.patch(`/api/accommodations/${acc.id}`, { cost_per_night: -100 }), 'SELECT * FROM accommodations'],
      ['transaction', tx.id, { category: 'друго' }, () => a.patch(`/api/transactions/${tx.id}`, { category: 'друго' }), 'SELECT * FROM transactions'],
      ['project', pid, { latitude: 500, longitude: 20 }, () => a.patch(`/api/projects/${pid}`, { latitude: 500, longitude: 20 }), 'SELECT * FROM projects'],
    ];
    const missed = [];
    const check = async (type, id, payload, ownCall, table) => {
      const own = await ownCall();
      if (own.status !== 400) { missed.push(`${type} ${JSON.stringify(payload)}: own route gave ${own.status} — not a refusal case`); return; }
      const before = snap(table), r = await cr(type, id, payload);
      if (r.status !== 400 || r.error !== own.data.error) missed.push(`${type} ${JSON.stringify(payload)}: own „${own.data.error}“, change request ${r.stage} ${r.status} „${r.error ?? ''}“`);
      else if (snap(table) !== before) missed.push(`${type} ${JSON.stringify(payload)}: refused but ${table} changed`);
    };
    for (const c of cases) await check(...c);
    // a signed contract changes only by annex: the own route refuses, so must the change request
    for (const x of ['submit', 'approve']) await a.post(`/api/projects/${pid}/contract/${x}`, { advance_pct: 50 });
    assert.equal((await a.post(`/api/projects/${pid}/contract/sign`, { signed_on: '2026-11-28', install_start: '2027-01-06', install_deadline: '2027-02-01' })).status, 200, 'signed');
    const cid = t.db.prepare('SELECT id FROM contracts WHERE project_id = ?').get(pid).id;
    await check('contract', cid, { install_start: '2027-03-01' }, () => a.patch(`/api/projects/${pid}/contract`, { install_start: '2027-03-01' }), 'SELECT * FROM contracts');
    assert.deepEqual(missed, []);
  } finally { await t.stop(); }
});

test('a valid change through a change request has the same effects as through the own route', async () => {
  const { t, a, s, pid, cr } = await world();
  try {
    // only events written by the change request itself count (creation events of the same record do not)
    const eventsOf = (type, id, since) => t.db.prepare("SELECT type FROM events WHERE entity_type = ? AND entity_id = ? AND id > ? AND type NOT LIKE '%.changed_by_request' ORDER BY id").all(type, id, since).map(e => e.type);
    const lastEvent = () => t.db.prepare('SELECT COALESCE(MAX(id), 0) i FROM events').get().i;
    const asset = (await a.post('/api/assets', { name: 'Бус', kind: 'vehicle' })).data;
    const al = (await a.post('/api/asset-allocations', { asset_id: asset.id, project_id: pid, date_from: '2026-12-01', date_to: '2026-12-10' })).data;
    const issue = (await a.post('/api/issues', { project_id: pid, kind: 'problem', title: 'Теч' })).data;
    const si = (await a.post(`/api/projects/${pid}/schedule`, { name: 'Дейност', start_date: '2026-12-10', end_date: '2026-12-20' })).data;
    const acc = (await a.post('/api/accommodations', { project_id: pid, place: 'Хотел', cost_per_night: 50 })).data;
    const tx = (await a.post('/api/transactions', { project_id: pid, direction: 'out', category: 'x', amount: 10, tx_date: '2026-11-01' })).data;
    const inq = (await a.post('/api/inquiries', { customer_id: s.cust.id, title: 'Запитване' })).data;
    const offer = (await a.post('/api/offers', { customer_id: s.cust.id, title: 'Нова', site_address: 'София' })).data;
    const smr = (await a.post('/api/smr-types', { code: 'SMR-T', name: 'Монтаж', unit: 'бр' })).data;
    const cid = t.db.prepare('SELECT id FROM contracts WHERE project_id = ?').get(pid).id;
    // a delivery linked to an approved material request: „delivered" issues the stock (one fact, not two)
    const mr = (await a.post('/api/material-requests', { project_id: pid, items: [{ product_id: s.tile.id, qty: 2 }] })).data;
    assert.equal((await a.post(`/api/material-requests/${mr.id}/approve`)).status, 200, 'request approved');
    const dl = (await a.post('/api/deliveries', { project_id: pid, request_id: mr.id, planned_date: '2026-12-20', items: [{ product_id: s.tile.id, qty: 2 }] })).data;
    assert.equal((await a.patch(`/api/deliveries/${dl.id}`, { status: 'in_transit' })).status, 200, 'in transit');
    assert.ok(asset.id && al.id && issue.id && si.id && acc.id && tx.id && inq.id && offer.id && smr.id && dl.id, 'fixtures');
    await a.patch(`/api/issues/${issue.id}`, { status: 'in_progress' });

    const missed = [];
    const expect = async (type, id, payload, eventType, extra) => {
      const since = lastEvent(), r = await cr(type, id, payload);
      if (r.status !== 200) { missed.push(`${type}: ${r.stage} ${r.status} ${r.error}`); return; }
      if (eventType && !eventsOf(type, id, since).includes(eventType)) missed.push(`${type}: no ${eventType} event (have ${eventsOf(type, id, since).join(',') || 'none'})`);
      const why = extra?.(); if (why) missed.push(`${type}: ${why}`);
    };
    await expect('customer', s.cust.id, { notes: 'бележка' }, 'customer.updated');
    await expect('product', s.tile.id, { name: 'Плочка 2' }, 'product.updated');
    await expect('smr', smr.id, { name: 'Монтаж 2' }, 'smr.updated');
    await expect('inquiry', inq.id, { title: 'Ново запитване' }, 'inquiry.updated');
    await expect('offer', offer.id, { title: 'Преименувана' }, null,
      () => t.db.prepare("SELECT title FROM search_index WHERE kind = 'offer' AND ref_id = ?").get(offer.id)?.title === 'Преименувана' ? null : 'search still has the old offer title');
    await expect('project', pid, { name: 'Обект 2', access_notes: 'вход отзад' }, 'project.site_changed',
      () => t.db.prepare("SELECT title FROM search_index WHERE kind = 'project' AND ref_id = ?").get(pid)?.title === 'Обект 2' ? null : 'search still has the old project name');
    await expect('contract', cid, { special_terms: 'без' }, 'contract.updated');
    await expect('transaction', tx.id, { note: 'бележка' }, 'transaction.corrected');
    await expect('accommodation', acc.id, { note: 'бележка' }, 'accommodation.updated');
    await expect('asset', asset.id, { notes: 'бележка' }, 'asset.updated');
    await expect('asset_allocation', al.id, { note: 'бележка' }, 'asset_allocation.updated');
    await expect('schedule_item', si.id, { name: 'Дейност 2' }, 'schedule.changed');
    await expect('issue', issue.id, { status: 'resolved', resolution: 'сменено уплътнение' }, 'issue.resolved',
      () => t.db.prepare('SELECT resolved_at FROM issues WHERE id = ?').get(issue.id).resolved_at ? null : 'resolved without resolved_at');
    await expect('delivery', dl.id, { status: 'delivered' }, null, () => {
      const m = t.db.prepare('SELECT status FROM material_requests WHERE id = ?').get(mr.id).status;
      const moved = t.db.prepare("SELECT COUNT(*) n FROM stock_movements WHERE request_id = ? AND kind = 'issue'").get(mr.id).n;
      return m === 'fulfilled' && moved > 0 ? null : `delivered but request ${m}, ${moved} stock issues`;
    });
    assert.deepEqual(missed, []);
  } finally { await t.stop(); }
});

test('a change request notifies the same people as the same edit made directly — not twice', async () => {
  const { t, a, pid, cr } = await world();
  try {
    await t.mkUser('tech1', 'technical');
    const tech = t.db.prepare("SELECT id FROM users WHERE username = 'tech1'").get().id;
    assert.equal((await a.patch(`/api/projects/${pid}`, { technical_id: tech })).status, 200, 'tech1 is the project technician'); // notices go to the project's own person
    const one =(await a.post('/api/issues', { project_id: pid, kind: 'problem', title: 'Едно' })).data;
    const two = (await a.post('/api/issues', { project_id: pid, kind: 'problem', title: 'Две' })).data;
    t.sync();
    // the technical department is who an issue edit reaches; the requester's own notices about the request are not counted
    const count = () => t.db.prepare('SELECT COUNT(*) n FROM notifications WHERE user_id = ?').get(tech).n;
    let n0 = count();
    assert.equal((await a.patch(`/api/issues/${one.id}`, { description: 'по-подробно' })).status, 200);
    t.sync(); const direct = count() - n0;
    n0 = count();
    const r = await cr('issue', two.id, { description: 'по-подробно' });
    assert.equal(r.status, 200, JSON.stringify(r));
    t.sync();
    const viaRequest = count() - n0;
    assert.ok(direct > 0, 'the direct edit notifies the technical department');
    assert.equal(viaRequest, direct);
  } finally { await t.stop(); }
});

test('guard: every change-request type edits through its own editor (phase 2 types listed), with no field the editor ignores', async () => {
  const ed = await import('../server/editors.js').catch(() => null);
  assert.ok(ed?.editorOf, 'server/editors.js exports editorOf');
  const routing = await import('../server/routing.js');
  const t = await start();
  try {
    const problems = [];
    for (const [type, e] of Object.entries(ENTITY_TYPES)) {
      const x = ed.editorOf(t.db, type);
      if (PHASE2.includes(type)) { if (x) problems.push(`${type}: has an editor — take it off PHASE2`); continue; }
      if (!x) { problems.push(`${type}: no editor`); continue; }
      const ignored = [...e.cols, ...(e.versionCols || [])].filter(c => !x.fields.includes(c));
      if (ignored.length) problems.push(`${type}: change request offers ${ignored.join(',')}, which its editor does not take`);
    }
    assert.deepEqual(problems, []);
    assert.deepEqual([...routing.CR_ROUTED_AS_UPDATE].sort(), [...PHASE2].sort(), 'only the types without an editor route their change-request event like an edit');
  } finally { await t.stop(); }
});

test('each own edit route still checks the project of the record it edits (the check moved into the editor call)', async () => {
  const { t, a, s, pid: mine } = await world();
  try {
    const o2 = (await a.post('/api/offers', { customer_id: s.cust.id, title: 'Втори обект' })).data;
    await a.put(`/api/offers/${o2.id}`, { lines: [{ description: 'ред', unit: 'м2', qty: 10, unit_price: 20, unit_cost: 10 }] });
    await a.post(`/api/offers/${o2.id}/confirm`); t.sync();
    const other = t.db.prepare('SELECT MAX(id) i FROM projects').get().i;
    assert.notEqual(other, mine, 'two projects');
    const b = await t.mkUser('brig', 'brigadier');
    const uid = t.db.prepare("SELECT id FROM users WHERE username = 'brig'").get().id;
    assert.equal((await a.patch(`/api/projects/${mine}`, { brigadier_id: uid })).status, 200, 'brig runs the first project only');
    // widened by module, so the module check passes and only the project boundary can refuse
    assert.equal((await a.put(`/api/users/${uid}/overrides`, { rows: ['logistics', 'technical', 'finance', 'progress'].map(resource => ({ resource, can_read: 1, can_write: 1, can_approve: 0 })) })).status, 200, 'overrides');
    const asset = (await a.post('/api/assets', { name: 'Бус', kind: 'vehicle' })).data;
    const rec = {};
    for (const [key, p] of [['mine', mine], ['other', other]]) rec[key] = {
      delivery: (await a.post('/api/deliveries', { project_id: p, planned_date: '2026-12-20', items: [{ product_id: s.tile.id, qty: 1 }] })).data.id,
      allocation: (await a.post('/api/asset-allocations', { asset_id: asset.id, project_id: p, date_from: key === 'mine' ? '2026-12-01' : '2027-01-01', date_to: key === 'mine' ? '2026-12-10' : '2027-01-10' })).data.id,
      issue: (await a.post('/api/issues', { project_id: p, kind: 'problem', title: 'Теч' })).data.id,
      schedule: (await a.post(`/api/projects/${p}/schedule`, { name: 'Дейност', start_date: '2026-12-10', end_date: '2026-12-20' })).data.id,
      transaction: (await a.post('/api/transactions', { project_id: p, direction: 'out', category: 'x', amount: 10, tx_date: '2026-11-01' })).data.id,
      accommodation: (await a.post('/api/accommodations', { project_id: p, place: 'Хотел', cost_per_night: 50 })).data.id };
    const calls = r => [
      ['delivery', `/api/deliveries/${r.delivery}`, { note: 'x' }, 'SELECT note v FROM deliveries WHERE id = ?', r.delivery],
      ['asset_allocation', `/api/asset-allocations/${r.allocation}`, { note: 'x' }, 'SELECT note v FROM asset_allocations WHERE id = ?', r.allocation],
      ['issue', `/api/issues/${r.issue}`, { description: 'x' }, 'SELECT description v FROM issues WHERE id = ?', r.issue],
      ['schedule_item', `/api/schedule-items/${r.schedule}`, { name: 'x' }, 'SELECT name v FROM schedule_items WHERE id = ?', r.schedule],
      ['transaction', `/api/transactions/${r.transaction}`, { note: 'x' }, 'SELECT note v FROM transactions WHERE id = ?', r.transaction],
      ['accommodation', `/api/accommodations/${r.accommodation}`, { note: 'x' }, 'SELECT note v FROM accommodations WHERE id = ?', r.accommodation]];
    const missed = [];
    for (const [type, url, body, sql, id] of calls(rec.other)) {
      const r = await b.patch(url, body);
      if (r.status !== 403) missed.push(`${type} of another project: ${r.status} ${r.data?.error ?? ''}`);
      if (t.db.prepare(sql).get(id).v === 'x') missed.push(`${type} of another project was written`);
    }
    for (const [type, url, body] of calls(rec.mine)) { const r = await b.patch(url, body); if (r.status !== 200) missed.push(`${type} of own project: ${r.status} ${r.data?.error ?? ''}`); }
    assert.deepEqual(missed, []);
  } finally { await t.stop(); }
});

test('the change-request form sends yes/no as true/false and numbers as typed: they are read as the stored kind before the editor', async () => {
  const { t, a, s, cr } = await world();
  try {
    const smr = (await a.post('/api/smr-types', { code: 'SMR-B', name: 'Монтаж', unit: 'бр' })).data;
    const missed = [];
    for (const [type, id, payload, sql, want] of [
      ['product', s.tile.id, { active: false }, 'SELECT active v FROM products WHERE id = ?', 0],
      ['smr', smr.id, { active: false }, 'SELECT active v FROM smr_types WHERE id = ?', 0],
      ['smr', smr.id, { active: true }, 'SELECT active v FROM smr_types WHERE id = ?', 1],
      ['product', s.tile.id, { min_stock: '7' }, 'SELECT min_stock v FROM products WHERE id = ?', 7]]) {
      const r = await cr(type, id, payload);
      if (r.status !== 200) missed.push(`${type} ${JSON.stringify(payload)}: ${r.stage} ${r.status} ${r.error}`);
      else if (t.db.prepare(sql).get(id).v !== want) missed.push(`${type} ${JSON.stringify(payload)}: stored ${JSON.stringify(t.db.prepare(sql).get(id).v)}`);
    }
    // a value that is not a number is refused for a number field, never stored as text
    const before = t.db.prepare('SELECT min_stock v FROM products WHERE id = ?').get(s.tile.id).v;
    const bad = await cr('product', s.tile.id, { min_stock: 'abc' });
    if (bad.status !== 400) missed.push(`product min_stock 'abc': ${bad.stage} ${bad.status}`);
    if (t.db.prepare('SELECT min_stock v FROM products WHERE id = ?').get(s.tile.id).v !== before) missed.push('product min_stock changed by a refused request');
    assert.deepEqual(missed, []);
  } finally { await t.stop(); }
});

test('fields with no edit path of their own are not offered: a request for them is refused', async () => {
  const { t, a, pid, cr } = await world();
  try {
    // not offered in the form either (the transaction's direction is also frozen, so the submit refusal alone proves nothing for it)
    const meta = (await a.get('/api/change-requests/meta')).data, colsOf = type => meta.find(m => m.type === type).cols.map(c => c.key);
    assert.deepEqual(colsOf('project').filter(k => ['planned_start', 'planned_end', 'actual_start', 'actual_end', 'geo_label'].includes(k)), [], 'project form');
    assert.ok(!colsOf('transaction').includes('direction'), 'transaction form');
    const tx = (await a.post('/api/transactions', { project_id: pid, direction: 'out', category: 'x', amount: 10, tx_date: '2026-11-01' })).data;
    const missed = [];
    for (const [type, id, payload] of [['project', pid, { planned_start: '2027-01-01' }], ['project', pid, { actual_start: '2027-01-01' }], ['project', pid, { geo_label: 'x' }], ['transaction', tx.id, { direction: 'in' }]]) {
      const r = await cr(type, id, payload);
      if (!(r.stage === 'submit' && r.status === 400)) missed.push(`${type} ${JSON.stringify(payload)}: ${r.stage} ${r.status}`);
    }
    assert.deepEqual(missed, []);
  } finally { await t.stop(); }
});

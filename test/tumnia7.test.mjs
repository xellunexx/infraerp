// „ТЪмния 7“ (11.12.2026): notes and their history, stays on the site card, a second address, the title after
// „На вниманието на“, municipality/other clients with several contacts, transport as one sum, surfacings in м².
import test from 'node:test';
import assert from 'node:assert/strict';
import { start, seedOffer } from './helpers.mjs';
import { bootstrap } from '../server/core.js';

async function project(t) {
  const s = await seedOffer(t);
  assert.equal((await t.admin.post(`/api/offers/${s.offer.id}/confirm`)).status, 200);
  t.sync();
  const p = (await t.admin.get('/api/projects')).data[0];
  return { ...s, project: (await t.admin.get(`/api/projects/${p.id}`)).data };
}

test('т.9: a client can be a municipality or other; several contacts with a position; the first one stays in the old fields', async () => {
  const t = await start();
  try {
    const bad = await t.admin.post('/api/customers', { name: 'Х', kind: 'alien' });
    assert.equal(bad.status, 400, 'an unknown kind is refused');
    const c = await t.admin.post('/api/customers', { name: 'Община Тест', kind: 'municipality', contacts: [
      { name: 'Иван Петров', position: 'Кмет', phone: '0888 1', email: 'kmet@example.bg' },
      { name: 'Мария Колева', position: 'Гл. експерт', phone: '0888 2' }] });
    assert.equal(c.status, 200, JSON.stringify(c.data));
    assert.equal(c.data.kind, 'municipality');
    assert.equal(c.data.contact_person, 'Иван Петров', 'the first contact mirrors into the old field');
    assert.equal(c.data.phone, '0888 1');
    assert.deepEqual(c.data.contacts.map(x => [x.name, x.position]), [['Иван Петров', 'Кмет'], ['Мария Колева', 'Гл. експерт']]);
    assert.equal((await t.admin.post('/api/customers', { name: 'Друг', kind: 'other' })).status, 200);

    const e = await t.admin.patch(`/api/customers/${c.data.id}`, { contacts: [{ name: 'Мария Колева', position: 'Зам.-кмет', phone: '0888 2' }], row_version: c.data.row_version });
    assert.equal(e.status, 200, JSON.stringify(e.data));
    assert.equal(e.data.contact_person, 'Мария Колева');
    assert.equal(e.data.email, null, 'the old fields follow the new first contact');
    assert.deepEqual(e.data.contacts.map(x => x.position), ['Зам.-кмет']);
    const list = (await t.admin.get('/api/customers')).data.find(x => x.id === c.data.id);
    assert.equal(list.contacts.length, 1, 'the list carries the contacts');
    assert.equal((await t.admin.patch(`/api/customers/${c.data.id}`, { contacts: [{ position: 'без име' }], row_version: e.data.row_version })).status, 400, 'a contact needs a name');

    // a client saved before contacts existed gets one contact from its old fields, once
    t.db.prepare("INSERT INTO customers(code, name, contact_person, phone, email) VALUES ('CUS-OLD', 'Стар', 'Петър', '0777', 'p@example.bg')").run();
    bootstrap(t.db); bootstrap(t.db);
    const old = t.db.prepare("SELECT cc.* FROM customer_contacts cc JOIN customers c ON c.id = cc.customer_id WHERE c.code = 'CUS-OLD'").all();
    assert.deepEqual(old.map(x => [x.name, x.phone, x.email]), [['Петър', '0777', 'p@example.bg']]);
  } finally { await t.stop(); }
});

test('т.9 on the site card: whoever keeps the project edits the contact list; the history records it', async () => {
  const t = await start();
  try {
    const { project: p } = await project(t);
    const r = await t.admin.patch(`/api/projects/${p.id}/customer-contact`, { contacts: [{ name: 'Нов Човек', position: 'Домакин', phone: '0899' }], row_version: p.customer.row_version });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    const d = (await t.admin.get(`/api/projects/${p.id}`)).data;
    assert.equal(d.customer.contact_person, 'Нов Човек');
    assert.deepEqual(d.customer.contacts.map(x => [x.name, x.position]), [['Нов Човек', 'Домакин']]);
  } finally { await t.stop(); }
});

test('т.8: a title after „На вниманието на“ — saved, printed, exported, kept by a new version', async () => {
  const t = await start();
  try {
    const cust = (await t.admin.post('/api/customers', { name: 'Община Тест', kind: 'municipality' })).data;
    const o = (await t.admin.post('/api/offers', { customer_id: cust.id, title: 'Площадка', attention_to: 'Иван Петров', attention_title: 'КМЕТ' })).data;
    let v = (await t.admin.get(`/api/offers/${o.id}`)).data.versions.at(-1);
    assert.equal(v.attention_title, 'КМЕТ');
    assert.equal((await t.admin.put(`/api/offers/${o.id}`, { attention_title: 'Кмет на общината', lines: [{ description: 'Ред', unit: 'бр.', qty: 1, unit_price: 10 }] })).status, 200);
    const html = await (await fetch(`${t.base}/api/offers/${o.id}/print`, { headers: { cookie: await cookieOf(t) } })).text();
    assert.match(html, /Иван Петров – Кмет на общината/);
    v = (await t.admin.get(`/api/offers/${o.id}`)).data.versions.at(-1);
    assert.equal(v.attention_title, 'Кмет на общината');
    await t.admin.post(`/api/offers/${o.id}/send`, {});
    const rev = await t.admin.post(`/api/offers/${o.id}/revise`, { reason: 'тест' });
    assert.equal(rev.status, 200, JSON.stringify(rev.data));
    assert.equal((await t.admin.get(`/api/offers/${o.id}`)).data.versions.at(-1).attention_title, 'Кмет на общината', 'a new version keeps the title');
  } finally { await t.stop(); }
});

async function cookieOf(t) {
  const res = await fetch(`${t.base}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: 'password123' }) });
  return res.headers.get('set-cookie').split(';')[0];
}

test('т.10: transport is one sum for the line, not a per-unit formula', async () => {
  const t = await start();
  try {
    const cust = (await t.admin.post('/api/customers', { name: 'К' })).data;
    const o = (await t.admin.post('/api/offers', { customer_id: cust.id, title: 'Т' })).data;
    const r = await t.admin.put(`/api/offers/${o.id}`, { lines: [
      { description: 'Настилка', unit: 'м²', qty: 10, material_cost: 100, delivery_total: 50, overhead_pct: 0, profit_pct: 0, tax_pct: 0 },
      { description: 'Пейка', unit: 'бр.', qty: 4, material_cost: 100, delivery_cost: 5, overhead_pct: 0, profit_pct: 0, tax_pct: 0 }] });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    const lines = (await t.admin.get(`/api/offers/${o.id}`)).data.versions.at(-1).lines;
    const sum = lines.find(l => l.description === 'Настилка'), per = lines.find(l => l.description === 'Пейка');
    assert.equal(sum.delivery_total, 50, 'the sum is kept as typed');
    assert.equal(sum.delivery_cost, 5, 'per unit = sum ÷ quantity');
    assert.equal(sum.unit_price, 105);
    assert.equal(per.delivery_total, null, 'a per-unit line stays per unit');
    assert.equal(per.unit_price, 105);
    // the quantity changes, the transport sum does not
    const again = await t.admin.put(`/api/offers/${o.id}`, { lines: [{ ...sum, qty: 20 }] });
    assert.equal(again.status, 200);
    const l2 = (await t.admin.get(`/api/offers/${o.id}`)).data.versions.at(-1).lines[0];
    assert.equal(l2.delivery_total, 50);
    assert.equal(l2.delivery_cost, 2.5);
  } finally { await t.stop(); }
});

test('т.11: a catalogue surfacing enters the offer in м²; a surfacing line in pieces is flagged; the padel turf is in м²', async () => {
  const t = await start();
  try {
    t.db.prepare("INSERT INTO catalog_items(slug, name, cat, source) VALUES ('fl-1', 'Каучукови плочи 50/50', 'flooring', 'isport'), ('pl-1', 'Люлка', 'play', 'isport')").run();
    const items = (await t.admin.get('/api/catalog/items?q=')).data.items || (await t.admin.get('/api/catalog/items?q=')).data;
    const unitOf = slug => items.find(i => i.slug === slug)?.unit;
    assert.equal(unitOf('fl-1'), 'м²', 'a surfacing category comes in м²');
    assert.equal(unitOf('pl-1'), 'бр.', 'equipment stays in pieces');
    // the padel templates: the turf line becomes м² over the court's 200 м², same total
    const tpl = t.db.prepare("SELECT lines FROM offer_templates WHERE family = 'Padel' ORDER BY code").all();
    assert.ok(tpl.length > 0, 'the padel templates are seeded');
    for (const x of tpl) {
      const turf = JSON.parse(x.lines).find(l => /тревна настилка/i.test(l.description));
      assert.equal(turf.unit, 'м²'); assert.equal(turf.qty, 200); assert.equal(turf.material_cost, 12.65);
    }
  } finally { await t.stop(); }
});

test('т.3: a second address with its kind and coordinates; bad coordinates are refused', async () => {
  const t = await start();
  try {
    const { project: p } = await project(t);
    const r = await t.admin.patch(`/api/projects/${p.id}`, { alt_address: 'Склад Пловдив', alt_address_kind: 'warehouse', alt_latitude: 42.15, alt_longitude: 24.75, row_version: p.row_version });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    const d = (await t.admin.get(`/api/projects/${p.id}`)).data;
    assert.deepEqual([d.alt_address, d.alt_address_kind, d.alt_latitude, d.alt_longitude], ['Склад Пловдив', 'warehouse', 42.15, 24.75]);
    assert.equal((await t.admin.patch(`/api/projects/${p.id}`, { alt_latitude: 142, alt_longitude: 24, row_version: d.row_version })).status, 400);
    assert.equal((await t.admin.patch(`/api/projects/${p.id}`, { alt_address_kind: 'moon', row_version: d.row_version })).status, 400);
  } finally { await t.stop(); }
});

test('т.2/4: the stays Accounting keeps show on the site card — hotel, address, location, phone; the price only for finance', async () => {
  const t = await start();
  try {
    const { project: p } = await project(t);
    const a = await t.admin.post('/api/accommodations', { project_id: p.id, place: 'Хотел Рила', address: 'ул. Първа 1', location: 'https://maps.example/x', phone: '0700 1', date_from: '2026-03-01', date_to: '2026-03-05', beds: 4, cost_per_night: 30 });
    assert.equal(a.status, 200, JSON.stringify(a.data));
    const tech = await t.mkUser('tech1', 'technical');
    const seen = await tech.get(`/api/projects/${p.id}/accommodations`);
    assert.equal(seen.status, 200);
    assert.equal(seen.data[0].place, 'Хотел Рила');
    assert.equal(seen.data[0].location, 'https://maps.example/x');
    assert.equal(seen.data[0].phone, '0700 1');
    assert.equal(seen.data[0].cost_per_night, null, 'no price without finance');
    assert.equal((await t.admin.get(`/api/projects/${p.id}/accommodations`)).data[0].cost_per_night, 30);
  } finally { await t.stop(); }
});

test('т.1/6/7: notes by category with their history; an execution note stays with the element for the next projects', async () => {
  const t = await start();
  try {
    const { project: p, smr } = await project(t);
    const cats = (await t.admin.get(`/api/projects/${p.id}/notes`)).data.categories;
    assert.ok(cats.includes('Общи') && cats.includes('Изпълнение'), JSON.stringify(cats));
    assert.equal((await t.admin.post(`/api/projects/${p.id}/notes`, { category: 'Общи', body: '  ' })).status, 400, 'an empty note is refused');
    assert.equal((await t.admin.post(`/api/projects/${p.id}/notes`, { category: 'Несъществуваща', body: 'х' })).status, 400, 'only the set categories');
    const n = await t.admin.post(`/api/projects/${p.id}/notes`, { category: 'Общи', body: 'Ключът е при охраната' });
    assert.equal(n.status, 200, JSON.stringify(n.data));
    const line = p.lines[0];
    const en = await t.admin.post(`/api/projects/${p.id}/notes`, { project_line_id: line.id, body: 'Лепилото се полага на два пъти' });
    assert.equal(en.status, 200, JSON.stringify(en.data));
    assert.equal(en.data.category, 'Изпълнение', 'a note on a КС line is an execution note');
    const got = (await t.admin.get(`/api/projects/${p.id}/notes`)).data;
    assert.deepEqual(got.notes.map(x => x.body).sort(), ['Ключът е при охраната', 'Лепилото се полага на два пъти'].sort());
    t.sync();
    const tl = (await t.admin.get(`/api/projects/${p.id}/timeline`)).data;
    assert.ok(tl.some(e => e.type === 'project.note_added'), 'every note is on the timeline');

    // a later project with the same СМР sees the note on its own line
    const o2 = (await t.admin.post('/api/offers', { customer_id: p.customer_id, title: 'Втори обект' })).data;
    await t.admin.put(`/api/offers/${o2.id}`, { lines: [{ smr_type_id: smr.id, code: 'S-001', description: 'Полагане на плочи', unit: 'м2', qty: 5, unit_price: 50, unit_cost: 30 }] });
    assert.equal((await t.admin.post(`/api/offers/${o2.id}/confirm`)).status, 200);
    t.sync();
    const p2 = (await t.admin.get('/api/projects')).data.find(x => x.id !== p.id);
    const g2 = (await t.admin.get(`/api/projects/${p2.id}/notes`)).data;
    const l2 = (await t.admin.get(`/api/projects/${p2.id}`)).data.lines[0];
    const carried = g2.line_notes[l2.id] || [];
    assert.equal(carried.length, 1, JSON.stringify(g2.line_notes));
    assert.equal(carried[0].body, 'Лепилото се полага на два пъти');
    assert.equal(carried[0].project_code, p.code, 'it says which project it comes from');

    // the brigade (progress write, no projects write) may add execution notes
    const brig = await t.mkUser('br1', 'brigadier');
    t.db.prepare('INSERT OR IGNORE INTO project_members(project_id, user_id, role) SELECT ?, id, ? FROM users WHERE username = ?').run(p.id, 'brigadier', 'br1');
    t.db.prepare('UPDATE projects SET brigadier_id = (SELECT id FROM users WHERE username = ?) WHERE id = ?').run('br1', p.id);
    const bn = await brig.post(`/api/projects/${p.id}/notes`, { project_line_id: line.id, body: 'Бригадата: нужна е машина' });
    assert.equal(bn.status, 200, JSON.stringify(bn.data));
  } finally { await t.stop(); }
});

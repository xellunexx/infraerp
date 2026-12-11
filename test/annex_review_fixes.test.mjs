// The adversarial review of the annex window (workflow wf_2e7be613-de1, 10.12.2026) confirmed two defects of „Потвърди и
// приложи“:
//  - the apply was not tied to the reading the window opened: with a second version of the file saved meanwhile (or a page
//    not reloaded), the window confirmed version 1's rows under version 2, and version 2's own terms could never be applied;
//  - the new „Поле“ dropdown can set „Вътрешно производство“ longer than „Производство и доставка“; the contract form refuses
//    that (PATCH /contract), the annex took it.
import test from 'node:test';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import { start, seedOffer } from './helpers.mjs';

const docx = async text => {
  const zip = new JSZip();
  zip.file('word/document.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>${text}</w:t></w:r></w:p></w:body></w:document>`);
  zip.file('[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/></Types>');
  return zip.generateAsync({ type: 'nodebuffer' });
};
const upload = async (t, pid, buf, fields, name = 'aneks-1.docx') => {
  const fd = new FormData();
  fd.append('file', new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' }), name);
  for (const [k, v] of Object.entries(fields)) fd.append(k, String(v));
  const cookie = (await fetch(t.base + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: 'password123' }) })).headers.get('set-cookie').split(';')[0];
  const r = await fetch(t.base + `/api/projects/${pid}/documents`, { method: 'POST', headers: { cookie }, body: fd });
  return { status: r.status, data: await r.json() };
};
async function signed(t) {
  const a = t.admin, s = await seedOffer(t); await a.post(`/api/offers/${s.offer.id}/confirm`); t.sync();
  const pid = t.db.prepare('SELECT MAX(id) i FROM projects').get().i, cid = t.db.prepare('SELECT id FROM contracts WHERE project_id = ?').get(pid).id;
  const c0 = (await a.get(`/api/projects/${pid}/contract`)).data;
  assert.equal((await a.patch(`/api/projects/${pid}/contract`, { days_unit: 'working', subject_kind: 'supply_install', advance_pct: 50, prod_delivery_days: 20,
    internal_prod_days: 17, install_days: 19, final_payment_days: 14, row_version: c0.row_version })).status, 200);
  for (const x of ['submit', 'approve']) assert.equal((await a.post(`/api/projects/${pid}/contract/${x}`, {})).status, 200, x);
  assert.equal((await a.post(`/api/projects/${pid}/contract/sign`, { signed_on: '2026-12-01' })).status, 200); t.sync();
  return { a, pid, cid };
}
const A = cid => ({ title: 'Анекс №1', category: 'annex', section: 'A', entity_type: 'contract', entity_id: cid });

test('the apply confirms the version the window opened; a newer version of the file is refused until it is opened', async () => {
  const t = await start();
  try {
    const x = await signed(t);
    const v1 = await upload(t, x.pid, await docx('АНЕКС №1. Срокът за монтаж се удължава на 25 работни дни.'), A(x.cid));
    assert.equal(v1.status, 200, JSON.stringify(v1.data));
    // someone saves the next annex under the same file name: a second version of the same document
    const v2 = await upload(t, x.pid, await docx('АНЕКС №1. Срокът за монтаж се удължава на 40 работни дни.'), A(x.cid));
    assert.equal(v2.status, 200, JSON.stringify(v2.data));
    assert.equal(v2.data.id, v1.data.id, 'one document, two versions');
    const facts = () => t.db.prepare("SELECT version, status, value FROM document_facts WHERE document_id = ? AND fact = 'annex_terms' ORDER BY version").all(v1.data.id).map(f => ({ ...f }));
    const was = facts();
    // a window opened on version 1 (a page not reloaded) sends its version
    let r = await x.a.post(`/api/projects/${x.pid}/annexes/${v1.data.id}/apply`, { rows: { install_days: 25 }, version: 1 });
    assert.equal(r.status, 400, JSON.stringify(r.data));
    assert.match(r.data.error, /по-нова версия/);
    assert.deepEqual(facts(), was, 'no reading is confirmed under another version');
    assert.equal(t.db.prepare("SELECT COUNT(*) n FROM amendments WHERE project_id = ?").get(x.pid).n, 0);
    // the window opened on version 2 applies
    r = await x.a.post(`/api/projects/${x.pid}/annexes/${v1.data.id}/apply`, { rows: { install_days: 40 }, version: 2 });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(JSON.parse(r.data.changes).install_days.new, 40);
  } finally { await t.stop(); }
});

test('an annex keeps the contract\'s rule: the internal production is never longer than production and delivery', async () => {
  const t = await start();
  try {
    const x = await signed(t);   // production and delivery 20, internal production 17
    const up = await upload(t, x.pid, await docx('АНЕКС №1. Срокът за производство и доставка става 25 работни дни.'), A(x.cid));
    assert.equal(up.status, 200, JSON.stringify(up.data));
    const apply = rows => x.a.post(`/api/projects/${x.pid}/annexes/${up.data.id}/apply`, { rows });
    for (const rows of [{ internal_prod_days: 21 }, { prod_delivery_days: 15 }, { prod_delivery_days: 22, internal_prod_days: 23 }]) {
      const r = await apply(rows);
      assert.equal(r.status, 400, `${JSON.stringify(rows)}: ${JSON.stringify(r.data)}`);
      assert.match(r.data.error, /Вътрешният срок за производство не може да е по-дълъг/);
    }
    assert.equal(t.db.prepare("SELECT COUNT(*) n FROM amendments WHERE project_id = ?").get(x.pid).n, 0, 'nothing waits for approval');
    // both moved together, in order: accepted
    const r = await apply({ prod_delivery_days: 25, internal_prod_days: 21 });
    assert.equal(r.status, 200, JSON.stringify(r.data));
  } finally { await t.stop(); }
});

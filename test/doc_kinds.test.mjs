// Добавка към „Договорът в екрана“ (10.12.2026), част 1 т.10: one vocabulary for the kinds of documents, and the waiting
// state says what the contract waits for. The Section А list mapped the generic code „document“ to „Писмо за готовност“, so
// every Section Б file read as a readiness letter; other screens showed a real readiness letter as „Документ“ and an annex as
// the raw code. An unsigned contract with an advance read „Очаква аванс“ when its next step is the signature.
import test from 'node:test';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import { start, seedOffer } from './helpers.mjs';

const docx = async text => {
  const zip = new JSZip();
  zip.file('word/document.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>${text}</w:t></w:r></w:p></w:body></w:document>`);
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


import { DOC_CATEGORIES } from '../server/routes_brigade.js';
import { DOC_KIND_LABEL, SECTION_A_KINDS, docKindLabel } from '../web/src/docKinds.ts';

test('every kind of document has one label, and the generic kind is not a readiness letter', () => {
  for (const k of DOC_CATEGORIES.filter(k => k !== 'catalog')) assert.ok(DOC_KIND_LABEL[k], `no label for ${k}`);
  assert.ok(DOC_CATEGORIES.includes('readiness_letter'), 'a readiness letter has its own kind');
  assert.equal(docKindLabel('document'), 'Документ');
  assert.equal(docKindLabel('readiness_letter'), 'Писмо за готовност');
  assert.equal(docKindLabel('annex'), 'Анекс');
  for (const k of SECTION_A_KINDS) assert.ok(DOC_CATEGORIES.includes(k), `the server takes ${k}`);
  assert.ok(!SECTION_A_KINDS.includes('document'), 'Section А never sends the generic kind');
});

test('an unsigned contract waits for its signature, a signed one for its advance', async () => {
  const t = await start();
  try {
    const a = t.admin, s = await seedOffer(t); await a.post(`/api/offers/${s.offer.id}/confirm`); t.sync();
    const pid = t.db.prepare('SELECT MAX(id) i FROM projects').get().i;
    const c0 = (await a.get(`/api/projects/${pid}/contract`)).data;
    assert.equal((await a.patch(`/api/projects/${pid}/contract`, { advance_pct: 50, prod_delivery_days: 20, internal_prod_days: 17, install_days: 19, final_payment_days: 14, row_version: c0.row_version })).status, 200);
    const status = async () => (await a.get(`/api/projects/${pid}/contract`)).data.terms.status;
    assert.equal(await status(), 'awaiting_signature', 'draft');
    for (const x of ['submit', 'approve']) assert.equal((await a.post(`/api/projects/${pid}/contract/${x}`, {})).status, 200, x);
    assert.equal(await status(), 'awaiting_signature', 'approved, not signed');
    assert.equal((await a.post(`/api/projects/${pid}/contract/sign`, { signed_on: '2026-12-01' })).status, 200);
    assert.equal(await status(), 'awaiting_advance', 'signed, advance unpaid');
  } finally { await t.stop(); }
});

test('a manual signing date is taken only on a contract file of Section А', async () => {
  const t = await start();
  try {
    const a = t.admin, s = await seedOffer(t); await a.post(`/api/offers/${s.offer.id}/confirm`); t.sync();
    const pid = t.db.prepare('SELECT MAX(id) i FROM projects').get().i, cid = t.db.prepare('SELECT id FROM contracts WHERE project_id = ?').get(pid).id;
    const an = await upload(t, pid, await docx('Анекс без дата'), { title: 'Анекс', category: 'annex', section: 'A', entity_type: 'contract', entity_id: cid }, 'aneks.docx');
    const r = await a.post(`/api/documents/${an.data.id}/facts`, { fact: 'signed_date', value: '2026-12-05' });
    assert.equal(r.status, 400, 'an annex does not carry the contract signing date');
    assert.equal(t.db.prepare('SELECT signed_on FROM contracts WHERE id = ?').get(cid).signed_on, null);
  } finally { await t.stop(); }
});

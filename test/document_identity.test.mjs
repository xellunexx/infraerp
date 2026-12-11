// Добавка към „Договорът в екрана“ (10.12.2026), част 1 т.7: the section is part of „the same document“. A working file in
// Section Б with the name of the signed contract in Section А became version 2 of the signed contract (and was then read as
// signed evidence); a file of the same name in Section А became a version of an old unsectioned file and never showed in А.
import test from 'node:test';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import { start, seedOffer } from './helpers.mjs';
import { readingRows } from '../web/src/pages/contract/docReading.ts';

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


const docs = (t, pid) => t.db.prepare('SELECT id, section, current_version FROM documents WHERE project_id = ? ORDER BY id').all(pid).map(r => ({ ...r }));

test('a file in Section Б with the name of a Section А file is a document of its own', async () => {
  const t = await start();
  try {
    const a = t.admin, s = await seedOffer(t); await a.post(`/api/offers/${s.offer.id}/confirm`); t.sync();
    const pid = t.db.prepare('SELECT MAX(id) i FROM projects').get().i, cid = t.db.prepare('SELECT id FROM contracts WHERE project_id = ?').get(pid).id;
    const link = { entity_type: 'contract', entity_id: cid };
    const signed = await upload(t, pid, await docx('ДОГОВОР № 1 подписан на 01.12.2026'), { title: 'Договор', category: 'contract', section: 'A', ...link }, 'dogovor.docx');
    assert.equal(signed.status, 200, JSON.stringify(signed.data));
    const work = await upload(t, pid, await docx('Работен вариант с бележки'), { title: 'Договор (работен)', category: 'document', section: 'B', ...link }, 'dogovor.docx');
    assert.equal(work.status, 200, JSON.stringify(work.data));
    assert.notEqual(work.data.id, signed.data.id, 'not a version of the signed contract');
    assert.deepEqual(docs(t, pid).map(d => [d.section, d.current_version]), [['A', 1], ['B', 1]]);
    // the same name in the same section is still the next version of that document
    const v2 = await upload(t, pid, await docx('Работен вариант 2'), { title: 'Договор (работен)', category: 'document', section: 'B', ...link }, 'dogovor.docx');
    assert.equal(v2.data.id, work.data.id);
    assert.deepEqual(docs(t, pid).map(d => [d.section, d.current_version]), [['A', 1], ['B', 2]]);
  } finally { await t.stop(); }
});

test('a Section А file with the name of an old unsectioned file shows in Section А', async () => {
  const t = await start();
  try {
    const a = t.admin, s = await seedOffer(t); await a.post(`/api/offers/${s.offer.id}/confirm`); t.sync();
    const pid = t.db.prepare('SELECT MAX(id) i FROM projects').get().i, cid = t.db.prepare('SELECT id FROM contracts WHERE project_id = ?').get(pid).id;
    const link = { entity_type: 'contract', entity_id: cid };
    const old = await upload(t, pid, await docx('стар файл'), { title: 'Договор', category: 'contract', ...link }, 'dogovor.docx');   // no section: a file from before Section А/Б
    const now = await upload(t, pid, await docx('ДОГОВОР № 1 подписан на 01.12.2026'), { title: 'Договор', category: 'contract', section: 'A', ...link }, 'dogovor.docx');
    assert.notEqual(now.data.id, old.data.id);
    assert.equal(now.data.section, 'A');
    assert.equal(t.db.prepare("SELECT COUNT(*) n FROM document_facts WHERE document_id = ? AND fact = 'signed_date'").get(now.data.id).n, 1, 'read as signed evidence');
  } finally { await t.stop(); }
});

// Review 10.12.2026 (#5, #6, #26, #32): the kind chosen at upload is part of „the same document“ too, and an applied annex is
// one VERSION of a file, not the file. An appendix scan named like the contract scan became v2 of the contract (its kind
// dropped, the confirmed signing evidence hidden); a second annex saved under the first one's name became v2 of the first and
// was refused forever as „вече е приложен“.
test('a file of another kind is a document of its own; a new annex version can be applied', async () => {
  const t = await start();
  try {
    const a = t.admin, s = await seedOffer(t); await a.post(`/api/offers/${s.offer.id}/confirm`); t.sync();
    const pid = t.db.prepare('SELECT MAX(id) i FROM projects').get().i, cid = t.db.prepare('SELECT id FROM contracts WHERE project_id = ?').get(pid).id;
    const link = { section: 'A', entity_type: 'contract', entity_id: cid };
    const ctr = await upload(t, pid, await docx('ДОГОВОР № 1, сключен на 01.12.2026 г.'), { title: 'Договор', category: 'contract', ...link }, 'scan.docx');
    const app = await upload(t, pid, await docx('ПРИЛОЖЕНИЕ № 1 — КСС'), { title: 'Приложение 1', category: 'appendix', ...link }, 'scan.docx');
    assert.equal(app.status, 200, JSON.stringify(app.data));
    assert.notEqual(app.data.id, ctr.data.id, 'not a version of the contract file');
    assert.deepEqual(t.db.prepare('SELECT category, current_version v FROM documents WHERE project_id = ? ORDER BY id').all(pid).map(r => [r.category, r.v]), [['contract', 1], ['appendix', 1]]);
    // the annex: signed contract, annex 1 applied and approved, annex 2 under the same name
    for (const x of ['submit', 'approve']) assert.equal((await a.post(`/api/projects/${pid}/contract/${x}`, { advance_pct: 50 })).status, 200, x);
    assert.equal((await a.post(`/api/projects/${pid}/contract/sign`, { signed_on: '2026-12-01' })).status, 200); t.sync();
    const apply = async (text, days) => {
      const up = await upload(t, pid, await docx(text), { title: 'Анекс', category: 'annex', ...link }, 'aneks.docx');
      assert.equal(up.status, 200, JSON.stringify(up.data));
      const r = await a.post(`/api/projects/${pid}/annexes/${up.data.id}/apply`, { rows: { install_days: days } });
      return { up, r };
    };
    const one = await apply('АНЕКС №1. Срокът за монтаж се променя на 25 работни дни.', 25);
    assert.equal(one.r.status, 200, JSON.stringify(one.r.data));
    const am1 = t.db.prepare("SELECT id FROM amendments WHERE kind = 'annex_terms' AND status = 'pending'").get().id;
    assert.equal((await a.post(`/api/annex-terms/${am1}/approve`, {})).status, 200); t.sync();
    assert.equal((await a.post(`/api/projects/${pid}/annexes/${one.up.data.id}/apply`, { rows: { install_days: 26 } })).status, 400, 'the same version is applied once');
    const two = await apply('АНЕКС №2. Срокът за монтаж се променя на 30 работни дни.', 30);
    assert.equal(two.up.data.id, one.up.data.id, 'the same name and kind: the next version of the annex file');
    assert.equal(two.r.status, 200, JSON.stringify(two.r.data));
  } finally { await t.stop(); }
});

const factsOf = (t, doc) => t.db.prepare('SELECT fact, value, status, version FROM document_facts WHERE document_id = ? ORDER BY id').all(doc).map(r => [r.fact, r.value, r.status, r.version]);

// Second review 10.12.2026 (C7): the first upload read a file by its words only — the kind chosen at upload was not passed
// to the reader (a new version passed it), so an annex that did not say „анекс“ became a signing date proposal, and an
// appendix that names its contract proposed a signing date nobody may confirm. The kind decides what a file is read for.
test('the kind chosen at upload decides what a Section А file is read for', async () => {
  const t = await start();
  try {
    const a = t.admin, s = await seedOffer(t); await a.post(`/api/offers/${s.offer.id}/confirm`); t.sync();
    const pid = t.db.prepare('SELECT MAX(id) i FROM projects').get().i, cid = t.db.prepare('SELECT id FROM contracts WHERE project_id = ?').get(pid).id;
    const link = { section: 'A', entity_type: 'contract', entity_id: cid };
    const ann = await upload(t, pid, await docx('ДОПЪЛНИТЕЛНО СПОРАЗУМЕНИЕ № 1 към Договор № 7 от 01.12.2026 г. Срокът за монтаж се променя на 25 работни дни.'), { title: 'Допълнително споразумение', category: 'annex', ...link }, 'dop-spor.docx');
    assert.equal(ann.status, 200, JSON.stringify(ann.data));
    // the reading keeps the words each term was read from (_src, дизайн 10.12.2026 част 2)
    assert.deepEqual(factsOf(t, ann.data.id).map(([f, v, ...r]) => [f, JSON.parse(v), ...r]),
      [['annex_terms', { install_days: 25, _src: { install_days: 'Срокът за монтаж се променя на 25 работни дни.' } }, 'proposed', 1]], 'read as an annex, not as a contract');
    const app = await upload(t, pid, await docx('ПРИЛОЖЕНИЕ № 1 към Договор № 1. КСС, изготвена на 20.11.2026 г.'), { title: 'Приложение 1', category: 'appendix', ...link }, 'prilozhenie.docx');
    assert.equal(app.status, 200, JSON.stringify(app.data));
    assert.deepEqual(factsOf(t, app.data.id), [], 'an appendix carries no date the contract takes');
    assert.equal(app.data.reading, undefined, 'nothing to confirm, nothing to type');
  } finally { await t.stop(); }
});

// Second review 10.12.2026 (C6): the open annex reading was looked up on the current version only, so a signed scan
// uploaded as the next version (nothing read from it) hid the reading of the version before — no screen could apply it.
// The annex is the newest version that carries a reading; it is applied once.
test('an annex version that reads nothing keeps the reading before it open, applied once', async () => {
  const t = await start();
  try {
    const a = t.admin, s = await seedOffer(t); await a.post(`/api/offers/${s.offer.id}/confirm`); t.sync();
    const pid = t.db.prepare('SELECT MAX(id) i FROM projects').get().i, cid = t.db.prepare('SELECT id FROM contracts WHERE project_id = ?').get(pid).id;
    for (const x of ['submit', 'approve']) assert.equal((await a.post(`/api/projects/${pid}/contract/${x}`, { advance_pct: 50 })).status, 200, x);
    assert.equal((await a.post(`/api/projects/${pid}/contract/sign`, { signed_on: '2026-12-01' })).status, 200); t.sync();
    const link = { section: 'A', entity_type: 'contract', entity_id: cid };
    const v1 = await upload(t, pid, await docx('АНЕКС №1. Срокът за монтаж се променя на 25 работни дни.'), { title: 'Анекс №1', category: 'annex', ...link }, 'aneks.docx');
    const v2 = await upload(t, pid, await docx('Подписан екземпляр.'), { title: 'Анекс №1', category: 'annex', ...link }, 'aneks.docx');
    assert.equal(v2.data.id, v1.data.id, 'the next version of the annex file');
    assert.equal(v2.data.current_version, 2);
    const listed = (await a.get(`/api/projects/${pid}/documents`)).data.find(d => d.id === v1.data.id);
    assert.equal(listed.annex_terms_pending, 1, 'the reading of version 1 is still open');
    // the contract screen shows the same reading (adversarial check of bae2781: its Section А block filtered by current_version)
    assert.equal(listed.annex_version, 1, 'the documents list names the version the annex is read from');
    const shown = readingRows((await a.get(`/api/documents/${v1.data.id}/facts`)).data, listed);
    assert.deepEqual(shown.map(f => [f.fact, f.version, f.status]), [['annex_terms', 1, 'proposed']], 'the Section А block lists the open reading');
    const r = await a.post(`/api/projects/${pid}/annexes/${v1.data.id}/apply`, { rows: { install_days: 25 } });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(JSON.parse(r.data.changes)._version, 1, 'the version whose reading was applied');
    assert.deepEqual(factsOf(t, v1.data.id).map(f => f[2]), ['confirmed'], 'the reading is decided');
    const am = t.db.prepare("SELECT id FROM amendments WHERE kind = 'annex_terms' AND status = 'pending'").get().id;
    assert.equal((await a.post(`/api/annex-terms/${am}/approve`, {})).status, 200); t.sync();
    assert.equal((await a.post(`/api/projects/${pid}/annexes/${v1.data.id}/apply`, { rows: { install_days: 26 } })).status, 400, 'applied once');
  } finally { await t.stop(); }
});

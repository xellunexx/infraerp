// Добавка към „Договорът в екрана“ (10.12.2026), част 1 т.7: the section is part of „the same document“. A working file in
// Section Б with the name of the signed contract in Section А became version 2 of the signed contract (and was then read as
// signed evidence); a file of the same name in Section А became a version of an old unsectioned file and never showed in А.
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

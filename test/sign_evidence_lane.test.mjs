// Добавка към „Договорът в екрана“ (10.12.2026), част 1 т.8: until the contract is signed, Управител/Договори can mark the
// bilateral signature and correct the date on a Section А contract file. A date confirmed without the „двете страни“ tick
// left no control at all: a 0%-advance contract could never be signed, and re-uploading the same file was refused as a duplicate.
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



async function zeroAdvance(t) {
  const a = t.admin, s = await seedOffer(t); await a.post(`/api/offers/${s.offer.id}/confirm`); t.sync();
  const pid = t.db.prepare('SELECT MAX(id) i FROM projects').get().i, cid = t.db.prepare('SELECT id FROM contracts WHERE project_id = ?').get(pid).id;
  const c0 = (await a.get(`/api/projects/${pid}/contract`)).data;
  assert.equal((await a.patch(`/api/projects/${pid}/contract`, { advance_pct: 0, prod_delivery_days: 20, internal_prod_days: 17, install_days: 19, final_payment_days: 14, row_version: c0.row_version })).status, 200);
  for (const x of ['submit', 'approve']) assert.equal((await a.post(`/api/projects/${pid}/contract/${x}`, {})).status, 200, x);
  const up = await upload(t, pid, await docx('ДОГОВОР № 1, сключен на 01.12.2026 г.'), { title: 'Договор', category: 'contract', section: 'A', entity_type: 'contract', entity_id: cid }, 'dogovor.docx');
  assert.equal(up.status, 200, JSON.stringify(up.data));
  const fact = t.db.prepare("SELECT id, value FROM document_facts WHERE document_id = ? AND fact = 'signed_date'").get(up.data.id);
  assert.equal(fact.value, '2026-12-01');
  return { a, pid, cid, doc: up.data.id, fact: fact.id };
}
const facts = (t, doc) => t.db.prepare("SELECT fact, value, status FROM document_facts WHERE document_id = ? AND status = 'confirmed' ORDER BY id").all(doc).map(r => [r.fact, r.value]);

test('a date confirmed without the bilateral tick: the tick is added later and the contract signs', async () => {
  const t = await start();
  try {
    const { a, pid, doc, fact } = await zeroAdvance(t);
    assert.equal((await a.post(`/api/documents/${doc}/facts`, { fact: 'bilateral_signed' })).status, 400, 'no confirmed date yet');
    assert.equal((await a.post(`/api/document-facts/${fact}/confirm`, { value: '2026-12-01', bilateral: false })).status, 200);
    assert.equal((await a.post(`/api/projects/${pid}/contract/sign`, { signed_on: '2026-12-01' })).status, 400, 'the bilateral signature is still missing');
    const mark = await a.post(`/api/documents/${doc}/facts`, { fact: 'bilateral_signed' });
    assert.equal(mark.status, 200, JSON.stringify(mark.data));
    assert.equal((await a.post(`/api/documents/${doc}/facts`, { fact: 'bilateral_signed' })).status, 400, 'marked once');
    assert.deepEqual(facts(t, doc), [['signed_date', '2026-12-01'], ['bilateral_signed', '1']]);
    const s = await a.post(`/api/projects/${pid}/contract/sign`, { signed_on: '2026-12-01' });
    assert.equal(s.status, 200, JSON.stringify(s.data));
    assert.equal((await a.post(`/api/documents/${doc}/facts`, { fact: 'bilateral_signed' })).status, 400, 'nothing to mark on a signed contract');
  } finally { await t.stop(); }
});

test('a confirmed date is corrected in place before signing: one date per file, the contract follows it', async () => {
  const t = await start();
  try {
    const { a, pid, cid, doc, fact } = await zeroAdvance(t);
    assert.equal((await a.post(`/api/document-facts/${fact}/confirm`, { value: '2026-12-01', bilateral: true })).status, 200);
    const fix = await a.post(`/api/documents/${doc}/facts`, { fact: 'signed_date', value: '2026-12-02' });
    assert.equal(fix.status, 200, JSON.stringify(fix.data));
    assert.deepEqual(facts(t, doc), [['signed_date', '2026-12-02'], ['bilateral_signed', '1']], 'the same row, corrected');
    // review 10.12.2026 (#7): the excerpt the date was read from stays with the row
    const row = t.db.prepare("SELECT snippet FROM document_facts WHERE document_id = ? AND fact = 'signed_date'").get(doc);
    assert.match(row.snippet, /01\.12\.2026/, 'the excerpt is kept');
    assert.match(row.snippet, /поправено ръчно/);
    assert.equal(t.db.prepare('SELECT signed_on FROM contracts WHERE id = ?').get(cid).signed_on, '2026-12-02');
    const ev = t.db.prepare("SELECT new_value FROM events WHERE type = 'contract.updated' ORDER BY id DESC LIMIT 1").get();
    assert.doesNotMatch(ev.new_value, /by_fact/, 'no raw keys in the notice');
    assert.equal((await a.post(`/api/projects/${pid}/contract/sign`, { signed_on: '2026-12-02' })).status, 200);
    assert.equal(t.db.prepare('SELECT signed_on FROM contracts WHERE id = ?').get(cid).signed_on, '2026-12-02');
  } finally { await t.stop(); }
});

// Review 10.12.2026 (#1, #23, #28): the rule „the contract's signing date comes from a Section А contract file, and only until
// signing“ held on the manual route only. Confirming a proposal on an appendix rewrote contracts.signed_on and opened the
// 0%-advance gate with appendix evidence; signing counted any Section А kind; after signing a file still moved the date (Ден 0).
test('only a contract file, and only until signing, decides the signing date', async () => {
  const t = await start();
  try {
    const a = t.admin, s = await seedOffer(t); await a.post(`/api/offers/${s.offer.id}/confirm`); t.sync();
    const pid = t.db.prepare('SELECT MAX(id) i FROM projects').get().i, cid = t.db.prepare('SELECT id FROM contracts WHERE project_id = ?').get(pid).id;
    const c0 = (await a.get(`/api/projects/${pid}/contract`)).data;
    assert.equal((await a.patch(`/api/projects/${pid}/contract`, { advance_pct: 0, prod_delivery_days: 20, internal_prod_days: 17, install_days: 19, final_payment_days: 14, row_version: c0.row_version })).status, 200);
    for (const x of ['submit', 'approve']) assert.equal((await a.post(`/api/projects/${pid}/contract/${x}`, {})).status, 200, x);
    const signedOn = () => t.db.prepare('SELECT signed_on FROM contracts WHERE id = ?').get(cid).signed_on;
    const app = await upload(t, pid, await docx('ПРИЛОЖЕНИЕ № 1 към Договор № 7. КСС, изготвена на 20.11.2026 г.'), { title: 'Приложение 1', category: 'appendix', section: 'A', entity_type: 'contract', entity_id: cid }, 'prilozhenie.docx');
    const pf = t.db.prepare("SELECT id FROM document_facts WHERE document_id = ? AND fact = 'signed_date'").get(app.data.id);
    if (pf) assert.equal((await a.post(`/api/document-facts/${pf.id}/confirm`, { value: '2026-11-20', bilateral: true })).status, 400, 'an appendix does not carry the signing date');
    assert.equal(signedOn(), null);
    assert.equal((await a.post(`/api/projects/${pid}/contract/sign`, {})).status, 400, 'no contract-file evidence: a 0%-advance contract is not signed');
    // the contract file decides; after signing no file moves the date any more
    const ctr = await upload(t, pid, await docx('ДОГОВОР № 7, сключен на 01.12.2026 г.'), { title: 'Договор', category: 'contract', section: 'A', entity_type: 'contract', entity_id: cid }, 'dogovor.docx');
    const cf = t.db.prepare("SELECT id FROM document_facts WHERE document_id = ? AND fact = 'signed_date'").get(ctr.data.id).id;
    assert.equal((await a.post(`/api/document-facts/${cf}/confirm`, { value: '2026-12-01', bilateral: true })).status, 200);
    assert.equal((await a.post(`/api/projects/${pid}/contract/sign`, {})).status, 200);
    assert.equal(signedOn(), '2026-12-01');
    // C1-34 / decision 18 (11.12.2026): after signing the contract file's date still corrects the signing date — with its
    // trace (the date it replaced, who, when), shown in Zone 2
    assert.equal((await a.post(`/api/documents/${ctr.data.id}/facts`, { fact: 'signed_date', value: '2026-12-15' })).status, 200, 'the file is evidence after signing');
    assert.equal(signedOn(), '2026-12-15', 'the file corrects the signing date after signing');
    // review wf_406a3f68 (SD2): a date read from paper may not exist — refused, the contract keeps its date and opens
    assert.equal((await a.post(`/api/documents/${ctr.data.id}/facts`, { fact: 'signed_date', value: '2026-02-31' })).status, 400, 'no 31 February');
    assert.equal((await a.post(`/api/documents/${ctr.data.id}/facts`, { fact: 'signed_date', value: '2026-13-01' })).status, 400, 'no 13th month');
    assert.equal(signedOn(), '2026-12-15');
    assert.equal((await a.get(`/api/projects/${pid}/contract`)).status, 200);
    const view = (await a.get(`/api/projects/${pid}/contract`)).data;
    assert.equal(view.signed_source, 'section_a');
    assert.equal(view.signed_trace?.was, '2026-12-01', 'the corrected date keeps the one it replaced');
    const v2 = await upload(t, pid, await docx('ДОГОВОР № 7, сключен на 15.12.2026 г.'), { title: 'Договор', category: 'contract', section: 'A', entity_type: 'contract', entity_id: cid }, 'dogovor.docx');
    assert.equal(v2.data.id, ctr.data.id, 'a new version of the contract file');
    const nf = t.db.prepare("SELECT id FROM document_facts WHERE document_id = ? AND fact = 'signed_date' AND status = 'proposed'").get(ctr.data.id);
    if (nf) assert.equal((await a.post(`/api/document-facts/${nf.id}/confirm`, { value: '2026-12-15' })).status, 200, 'a new reading confirms the same date');
    assert.equal(signedOn(), '2026-12-15');
  } finally { await t.stop(); }
});

// Second review 10.12.2026 (C5): the evidence is one file's — its date and its bilateral mark. Signing took the date from
// the oldest contract file and the mark from any of them, so a date confirmed without the tick opened the 0%-advance gate
// with another file's mark and silently replaced the date confirmed last. Two contract files with different confirmed
// dates are refused until a person makes them agree (which of two dates counts is the operator's decision Д2).
test('the signing date and the bilateral mark come from one file; two contract files that disagree are refused', async () => {
  const t = await start();
  try {
    const { a, pid, cid, doc, fact } = await zeroAdvance(t);
    assert.equal((await a.post(`/api/document-facts/${fact}/confirm`, { value: '2026-12-01', bilateral: false })).status, 200);
    const two = await upload(t, pid, await docx('ДОГОВОР № 1, сключен на 02.12.2026 г.'), { title: 'Договор (подписан)', category: 'contract', section: 'A', entity_type: 'contract', entity_id: cid }, 'dogovor-podpisan.docx');
    assert.equal(two.status, 200, JSON.stringify(two.data));
    assert.notEqual(two.data.id, doc, 'another file, another document');
    const f2 = t.db.prepare("SELECT id FROM document_facts WHERE document_id = ? AND fact = 'signed_date'").get(two.data.id).id;
    assert.equal((await a.post(`/api/document-facts/${f2}/confirm`, { value: '2026-12-02', bilateral: true })).status, 200);
    const s = await a.post(`/api/projects/${pid}/contract/sign`, {});
    assert.equal(s.status, 400, JSON.stringify(s.data));
    assert.match(s.data.error, /различни потвърдени дати/);
    assert.equal(t.db.prepare('SELECT status FROM contracts WHERE id = ?').get(cid).status, 'approved');
    // a person makes the files agree: the first file's date is corrected
    assert.equal((await a.post(`/api/documents/${doc}/facts`, { fact: 'signed_date', value: '2026-12-02' })).status, 200);
    const ok = await a.post(`/api/projects/${pid}/contract/sign`, {});
    assert.equal(ok.status, 200, JSON.stringify(ok.data));
    assert.equal(t.db.prepare('SELECT signed_on FROM contracts WHERE id = ?').get(cid).signed_on, '2026-12-02', 'the date the bilateral file carries');
  } finally { await t.stop(); }
});

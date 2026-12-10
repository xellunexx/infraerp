// DESIGN §8 / §9 T18: a file never writes a business field by itself. A .docx uploaded in Section А is read —
// the dates it carries become document_facts rows with status 'proposed' and the snippet they came from; a person
// confirms and only then the pause engine uses the date. Section Б uploads never create facts; a .doc (Word 97)
// yields no facts and the answer carries the manual-entry flag. Mutant guarded: auto-confirm on upload.
import test from 'node:test';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import { start, seedOffer } from './helpers.mjs';

const docx = async text => {
  const zip = new JSZip();
  zip.file('word/document.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>${text}</w:t></w:r></w:p></w:body></w:document>`);
  return zip.generateAsync({ type: 'nodebuffer' });
};
const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

/** CTR-2026-005 seed without the readiness letter: signed 28.11, advance booked 01.12, interim fully booked by 29.12 —
 *  the pause then hangs only on the missing letter. */
async function ctr(t) {
  const a = t.admin, s = await seedOffer(t); await a.post(`/api/offers/${s.offer.id}/confirm`); t.sync();
  const pid = t.db.prepare('SELECT MAX(id) i FROM projects').get().i;
  assert.equal((await a.patch(`/api/projects/${pid}/contract`, { days_unit: 'working', subject_kind: 'supply_install', prod_delivery_days: 20, internal_prod_days: 17,
    install_days: 19, final_payment_days: 14, readiness_letter_required: 1 })).status, 200);
  for (const x of ['submit', 'approve']) await a.post(`/api/projects/${pid}/contract/${x}`, { advance_pct: 50 });
  assert.equal((await a.post(`/api/projects/${pid}/contract/sign`, { signed_on: '2026-11-28', install_start: '2027-01-06', install_deadline: '2027-02-01' })).status, 200);
  t.sync();
  const advPf = t.db.prepare("SELECT id FROM proformas WHERE project_id = ? AND kind = 'advance'").get(pid).id;
  assert.equal((await a.post(`/api/proformas/${advPf}/sent`, { sent_at: '2026-11-28' })).status, 200);
  let c = (await a.get(`/api/projects/${pid}/contract`)).data;
  const adv = c.payments.find(m => m.kind === 'advance'), int = c.payments.find(m => m.kind === 'interim');
  assert.equal((await a.post(`/api/projects/${pid}/payments`, { contract_payment_id: adv.id, amount: adv.gross, tx_date: '2026-12-01' })).status, 200);
  const intPf = await a.post('/api/proformas', { project_id: pid, kind: 'interim', amount: int.net, issued_on: '2026-12-18' });
  t.db.prepare("UPDATE proformas SET sent_at = '2026-12-18' WHERE id = ?").run(intPf.data.id);
  const book = (amount, date, n) => t.db.prepare(`INSERT INTO transactions (code, uid, project_id, direction, category, amount, status, tx_date, contract_payment_id)
    VALUES (?, ?, ?, 'in', 'Плащане по договор', ?, 'paid', ?, ?)`).run(`TX-T18-${n}`, `t18-${n}`, pid, amount, date, int.id);
  const part = Math.round(int.gross * 40) / 100;
  book(part, '2026-12-21', 1);
  book(Math.round((int.gross - part) * 100) / 100, '2026-12-29', 2);
  const cid = t.db.prepare('SELECT id FROM contracts WHERE project_id = ?').get(pid).id;
  return { pid, cid };
}
const upload = async (t, pid, name, buf, mime, fields = {}) => {
  const fd = new FormData();
  fd.append('file', new Blob([buf], { type: mime }), name);
  for (const [k, v] of Object.entries(fields)) fd.append(k, String(v));
  const cookie = (await fetch(t.base + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: 'password123' }) })).headers.get('set-cookie').split(';')[0];
  const r = await fetch(t.base + `/api/projects/${pid}/documents`, { method: 'POST', headers: { cookie }, body: fd });
  return { status: r.status, data: await r.json() };
};

test('a .docx readiness letter in Section А proposes its date; the confirm feeds the pause', async () => {
  const t = await start();
  try {
    const { pid, cid } = await ctr(t), a = t.admin;
    const before = (await a.get(`/api/projects/${pid}/contract`)).data;
    assert.equal(before.terms.pause.lift, null, 'no letter yet — the pause is open');

    const buf = await docx('ПИСМО ЗА ГОТОВНОСТ. Уважаеми, с настоящото уведомяваме, че производството по договора приключи и стоката е готова за доставка на 30.12.2026 г.');
    const up = await upload(t, pid, 'pismo-gotovnost.docx', buf, DOCX_MIME, { title: 'Писмо за готовност', category: 'document', section: 'A', entity_type: 'contract', entity_id: cid });
    assert.equal(up.status, 200, JSON.stringify(up.data));
    assert.equal(up.data.reading, 'proposed', 'the upload answer tells the screen facts were proposed');

    const fact = t.db.prepare("SELECT * FROM document_facts WHERE entity_type = 'contract' AND entity_id = ? AND fact = 'readiness_date'").get(cid);
    assert.ok(fact, 'a fact row exists');
    assert.equal(fact.value, '2026-12-30', 'the date from the document, ISO');
    assert.equal(fact.status, 'proposed', 'never auto-confirmed (mutant guard)');
    assert.ok(fact.snippet && fact.snippet.includes('30.12.2026'), 'the snippet shows where the date came from');
    assert.equal(fact.document_id, up.data.id, 'provenance to the file');
    assert.equal(t.db.prepare("SELECT COUNT(*) n FROM document_facts WHERE entity_id = ? AND fact = 'readiness_date' AND status = 'confirmed'").get(cid).n, 0, 'nothing confirmed by the upload itself');

    const mid = (await a.get(`/api/projects/${pid}/contract`)).data;
    assert.equal(mid.terms.pause.lift, null, 'a proposed fact does not move the engine');

    const cf = await a.post(`/api/document-facts/${fact.id}/confirm`, {});
    assert.equal(cf.status, 200, JSON.stringify(cf.data));
    assert.equal(t.db.prepare('SELECT status FROM document_facts WHERE id = ?').get(fact.id).status, 'confirmed');
    const after = (await a.get(`/api/projects/${pid}/contract`)).data;
    assert.deepEqual([after.terms.pause.from, after.terms.pause.lift], ['2026-12-30', '2026-12-30'], 'the confirmed letter closes the pause exactly as the typed date does');
    // review 10.12.2026 (#25): the letter moves the contract's dates, so it is announced as the typed date is
    const ev = t.db.prepare("SELECT new_value FROM events WHERE type = 'contract.updated' AND entity_id = ? ORDER BY id DESC LIMIT 1").get(cid);
    assert.ok(ev && /2026-12-30/.test(ev.new_value) && /readiness_date/.test(ev.new_value), 'contract.updated carries the confirmed letter date');
  } finally { await t.stop(); }
});

test('Section Б never proposes facts', async () => {
  const t = await start();
  try {
    const { pid, cid } = await ctr(t);
    const buf = await docx('ПИСМО ЗА ГОТОВНОСТ. Стоката е готова за доставка на 30.12.2026 г.');
    const up = await upload(t, pid, 'cherkova.docx', buf, DOCX_MIME, { title: 'Чернова писмо', category: 'document', section: 'B', entity_type: 'contract', entity_id: cid });
    assert.equal(up.status, 200, JSON.stringify(up.data));
    assert.ok(up.data.reading == null, 'no reading claimed for Section Б');
    assert.equal(t.db.prepare('SELECT COUNT(*) n FROM document_facts WHERE entity_id = ?').get(cid).n, 0, 'not one fact row');
  } finally { await t.stop(); }
});

test('a .doc (Word 97) yields no facts and the manual-entry flag', async () => {
  const t = await start();
  try {
    const { pid, cid } = await ctr(t);
    const up = await upload(t, pid, 'pismo.doc', Buffer.from('D0CF11E0 binary word97 аршин 30.12.2026'), 'application/msword', { title: 'Писмо стар формат', category: 'document', section: 'A', entity_type: 'contract', entity_id: cid });
    assert.equal(up.status, 200, JSON.stringify(up.data));
    assert.equal(up.data.reading, 'manual', 'the screen prompts for hand entry');
    assert.equal(t.db.prepare('SELECT COUNT(*) n FROM document_facts WHERE entity_id = ?').get(cid).n, 0, 'no facts from an unreadable file');
  } finally { await t.stop(); }
});

// Second review 10.12.2026 (C13/C15): the engine reads the latest confirmed letter date by its row; a proposal keeps the row
// it got at upload. Confirming a letter after a date typed later on the contract changed nothing, yet everyone was told
// „Писмо за готовност: typed → letter“. The notice names the date the engine reads after the confirm, and only a change.
test('confirming a letter older than a typed date announces no change the engine does not make', async () => {
  const t = await start();
  try {
    const { pid, cid } = await ctr(t), a = t.admin;
    const buf = await docx('ПИСМО ЗА ГОТОВНОСТ. Стоката е готова за доставка на 30.12.2026 г.');
    const up = await upload(t, pid, 'pismo-gotovnost.docx', buf, DOCX_MIME, { title: 'Писмо за готовност', category: 'document', section: 'A', entity_type: 'contract', entity_id: cid });
    assert.equal(up.status, 200, JSON.stringify(up.data));
    const fact = t.db.prepare("SELECT id FROM document_facts WHERE entity_id = ? AND fact = 'readiness_date' AND status = 'proposed'").get(cid).id;
    assert.equal((await a.put(`/api/projects/${pid}/contract/facts/readiness_date`, { value: '2026-12-01' })).status, 200, 'typed on the contract after the upload');
    const mark = t.db.prepare('SELECT COALESCE(MAX(id), 0) i FROM events').get().i;
    assert.equal((await a.post(`/api/document-facts/${fact}/confirm`, {})).status, 200);
    assert.equal((await a.get(`/api/projects/${pid}/contract`)).data.readiness_date, '2026-12-01', 'the engine still reads the typed date');
    const told = t.db.prepare("SELECT new_value FROM events WHERE id > ? AND type = 'contract.updated' AND entity_id = ?").all(mark, cid).filter(e => /readiness_date/.test(e.new_value));
    assert.deepEqual(told, [], 'no notice of a move that did not happen');
  } finally { await t.stop(); }
});

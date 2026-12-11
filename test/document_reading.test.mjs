// Turn 8: Section А contract files are read as text PDF, scanned PDF, legacy .doc or page image;
// the carried date is only proposed, with OCR provenance marked in the snippet.
import test from 'node:test';
import assert from 'node:assert/strict';
import { start, contractCase, uploadContract, fixture } from './helpers_signed_doc.mjs';

async function one(fixtureName, mime, method) {
  const t = await start();
  try {
    const { pid, cid } = await contractCase(t);
    const t0 = Date.now();
    const up = await uploadContract(t, pid, cid, fixtureName, mime);
    const sec = ((Date.now() - t0) / 1000).toFixed(1);
    assert.equal(up.status, 200, JSON.stringify(up.data));
    console.log(`${fixtureName}: reading=${up.data.reading} method=${up.data.reading_method} seconds=${sec}`);
    assert.equal(up.data.reading, 'proposed');
    assert.equal(up.data.reading_method, method);
    const rows = t.db.prepare("SELECT * FROM document_facts WHERE fact = 'signed_date'").all();
    assert.equal(rows.length, 1, JSON.stringify(rows));
    assert.equal(rows[0].value, '2026-11-28');
    assert.equal(rows[0].status, 'proposed');
    assert.ok(rows[0].snippet.includes('28.11.2026'), rows[0].snippet);
    if (method === 'ocr') assert.ok(rows[0].snippet.startsWith('[скан] '), rows[0].snippet);
    assert.equal(t.db.prepare('SELECT signed_on FROM contracts WHERE id = ?').get(cid).signed_on, null, 'no date is applied before a person confirms');
  } finally { await t.stop(); }
}

test('text PDF is read and proposes its signing date', () => one('contract-text.pdf', 'application/pdf', 'pdf-text'));
test('scanned PDF is OCR-read and proposes its signing date', () => one('contract-scan.pdf', 'application/pdf', 'ocr'));
// contract-old.doc is a minimal Word 97 binary built by tools/make-signdoc-old-doc.mjs (no Microsoft Word involved).
test('legacy .doc is read and proposes its signing date', () => one('contract-old.doc', 'application/msword', 'doc'));
// Заданието „Договор и Финанси“ ч.6 (C34-80, 11.12.2026): Section А takes Word (.doc/.docx) and PDF only — a scan goes in
// as a PDF (read by OCR above); a page image is refused
test('a page image is refused in Section А — Word and PDF only', async () => {
  const t = await start();
  try {
    const { pid, cid } = await contractCase(t);
    const up = await uploadContract(t, pid, cid, 'contract-page.jpg', 'image/jpeg');
    assert.equal(up.status, 400, JSON.stringify(up.data));
    assert.match(up.data.error, /Word .*PDF/);
    assert.equal(t.db.prepare("SELECT COUNT(*) n FROM document_facts").get().n, 0);
  } finally { await t.stop(); }
});

test('blank scan stays manual and writes no fact', async () => {
  const t = await start();
  try {
    const { pid, cid } = await contractCase(t);
    const up = await uploadContract(t, pid, cid, 'blank-scan.pdf', 'application/pdf');
    assert.equal(up.status, 200, JSON.stringify(up.data));
    assert.equal(up.data.reading, 'manual');
    assert.equal(t.db.prepare("SELECT COUNT(*) n FROM document_facts WHERE fact = 'signed_date'").get().n, 0);
  } finally { await t.stop(); }
});

test('Section Б text PDF is not read and writes no fact', async () => {
  const t = await start();
  try {
    const { pid, cid } = await contractCase(t);
    const up = await uploadContract(t, pid, cid, 'contract-text.pdf', 'application/pdf', { section: 'B' });
    assert.equal(up.status, 200, JSON.stringify(up.data));
    assert.equal(up.data.reading, undefined);
    assert.equal(t.db.prepare('SELECT COUNT(*) n FROM document_facts').get().n, 0);
  } finally { await t.stop(); }
});

// keep the file reference live so accidental empty fixtures fail even before upload assertions
assert.ok(fixture('contract-text.pdf').length > 1000);

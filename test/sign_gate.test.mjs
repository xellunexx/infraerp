// Turn 8 gate: without an advance the signing date is a fact of the bilateral signed Section А contract,
// vouched for by a person; a newer file version resets that evidence until its own facts are confirmed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { start, contractCase, uploadContract, uploadVersion, signBody, GATE_TEXT } from './helpers_signed_doc.mjs';

async function sign(t, pid, body = signBody) { return t.admin.post(`/api/projects/${pid}/contract/sign`, body); }
async function uploadedFact(t) {
  const f = t.db.prepare("SELECT * FROM document_facts WHERE fact = 'signed_date' ORDER BY id DESC").get();
  assert.ok(f, 'the uploaded contract proposed a date');
  return f;
}

test('advance 0% requires confirmed bilateral Section А contract evidence', async () => {
  const t = await start();
  try {
    const { pid, cid } = await contractCase(t, { advancePct: 0 });
    let r = await sign(t, pid);
    assert.equal(r.status, 400); assert.equal(r.data.error, GATE_TEXT);

    const up = await uploadContract(t, pid, cid, 'contract-text.pdf', 'application/pdf');
    assert.equal(up.status, 200, JSON.stringify(up.data));
    r = await sign(t, pid);
    assert.equal(r.status, 400, 'uploaded but unconfirmed'); assert.equal(r.data.error, GATE_TEXT);

    const f = await uploadedFact(t);
    assert.equal((await t.admin.post(`/api/document-facts/${f.id}/confirm`, {})).status, 200);
    r = await sign(t, pid);
    assert.equal(r.status, 400, 'date without bilateral vouching'); assert.equal(r.data.error, GATE_TEXT);
  } finally { await t.stop(); }
});

test('confirmed date plus bilateral vouching signs with the document date, not the request date', async () => {
  const t = await start();
  try {
    const { pid, cid } = await contractCase(t, { advancePct: 0 });
    const up = await uploadContract(t, pid, cid, 'contract-text.pdf', 'application/pdf');
    assert.equal(up.status, 200, JSON.stringify(up.data));
    const f = await uploadedFact(t);
    const cf = await t.admin.post(`/api/document-facts/${f.id}/confirm`, { bilateral: true });
    assert.equal(cf.status, 200, JSON.stringify(cf.data));
    const r = await sign(t, pid);
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(t.db.prepare('SELECT signed_on FROM contracts WHERE id = ?').get(cid).signed_on, '2026-11-28');
  } finally { await t.stop(); }
});

test('a newer file version needs its own confirmed facts before signing', async () => {
  const t = await start();
  try {
    const { pid, cid } = await contractCase(t, { advancePct: 0 });
    const up = await uploadContract(t, pid, cid, 'contract-text.pdf', 'application/pdf');
    const f = await uploadedFact(t);
    await t.admin.post(`/api/document-facts/${f.id}/confirm`, { bilateral: true });
    const nv = await uploadVersion(t, up.data.id, 'blank-scan.pdf', (await import('./helpers_signed_doc.mjs')).fixture('blank-scan.pdf'), 'application/pdf');
    assert.equal(nv.status, 200, JSON.stringify(nv.data));
    const r = await sign(t, pid);
    assert.equal(r.status, 400); assert.equal(r.data.error, GATE_TEXT);
  } finally { await t.stop(); }
});

test('advance 50% signs without a Section А file exactly as before', async () => {
  const t = await start();
  try {
    const { pid } = await contractCase(t, { advancePct: 50 });
    const r = await sign(t, pid);
    assert.equal(r.status, 200, JSON.stringify(r.data));
  } finally { await t.stop(); }
});

// Добавка към „Договорът в екрана“ (10.12.2026), част 3 т.1: an annex never re-splits a stage the client has paid.
// The approval took „booked“ to mean „a ledger row names the stage“. Accounting's ordinary path, „Плащане по проформа“,
// books the money on the proforma and leaves the stage unnamed. The payment plan counts that money for the stage, but the
// approval did not: it re-split the paid advance (3100 → 3410, „частично“), Ден 0 vanished and every contract date went empty.
// One reader decides what a stage received: milestones().
import test from 'node:test';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import { start, seedOffer } from './helpers.mjs';

const docx = async text => {
  const zip = new JSZip();
  zip.file('word/document.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>${text}</w:t></w:r></w:p></w:body></w:document>`);
  return zip.generateAsync({ type: 'nodebuffer' });
};
const upload = async (t, pid, buf, fields) => {
  const fd = new FormData();
  fd.append('file', new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' }), 'aneks-1.docx');
  for (const [k, v] of Object.entries(fields)) fd.append(k, String(v));
  const cookie = (await fetch(t.base + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: 'password123' }) })).headers.get('set-cookie').split(';')[0];
  const r = await fetch(t.base + `/api/projects/${pid}/documents`, { method: 'POST', headers: { cookie }, body: fd });
  return { status: r.status, data: await r.json() };
};

test('an advance paid through its proforma keeps its amount, Ден 0 and every date after a value annex', async () => {
  const t = await start();
  try {
    const a = t.admin, s = await seedOffer(t); await a.post(`/api/offers/${s.offer.id}/confirm`); t.sync();
    const pid = t.db.prepare('SELECT MAX(id) i FROM projects').get().i, cid = t.db.prepare('SELECT id FROM contracts WHERE project_id = ?').get(pid).id;
    const c0 = (await a.get(`/api/projects/${pid}/contract`)).data;
    assert.equal((await a.patch(`/api/projects/${pid}/contract`, { days_unit: 'working', subject_kind: 'supply_install', advance_pct: 50, prod_delivery_days: 20,
      internal_prod_days: 17, install_days: 19, final_payment_days: 14, row_version: c0.row_version })).status, 200);
    for (const x of ['submit', 'approve']) assert.equal((await a.post(`/api/projects/${pid}/contract/${x}`, {})).status, 200, x);
    assert.equal((await a.post(`/api/projects/${pid}/contract/sign`, { signed_on: '2026-12-01' })).status, 200); t.sync();
    const pf = t.db.prepare("SELECT id FROM proformas WHERE project_id = ? AND kind = 'advance'").get(pid).id;
    assert.equal((await a.post(`/api/proformas/${pf}/sent`, { sent_at: '2026-12-01' })).status, 200);
    assert.equal((await a.post(`/api/proformas/${pf}/paid`, { paid_at: '2026-12-03' })).status, 200); t.sync();   // Accounting's path
    assert.equal(t.db.prepare('SELECT contract_payment_id FROM transactions WHERE proforma_id = ?').get(pf).contract_payment_id, null, 'the stage is not named');

    const before = (await a.get(`/api/projects/${pid}/contract`)).data, advBefore = before.payments.find(m => m.kind === 'advance');
    assert.equal(advBefore.status, 'paid');
    assert.equal(before.terms.base_date.value, '2026-12-03', 'Ден 0 is the booked advance');
    const total = before.versions.find(v => v.version === before.active_version).total_value, next = Math.round(total * 1.1 * 100) / 100;

    const up = await upload(t, pid, await docx(`АНЕКС №1. Общата стойност на договора става ${String(next).replace('.', ',')} евро без ДДС.`),
      { title: 'Анекс №1', category: 'annex', section: 'A', entity_type: 'contract', entity_id: cid });
    assert.equal(up.status, 200, JSON.stringify(up.data));
    assert.equal((await a.post(`/api/projects/${pid}/annexes/${up.data.id}/apply`, { rows: { total_net: next } })).status, 200);
    const am = t.db.prepare("SELECT id FROM amendments WHERE project_id = ? AND kind = 'annex_terms'").get(pid).id;
    assert.equal((await a.post(`/api/annex-terms/${am}/approve`, {})).status, 200); t.sync();

    const after = (await a.get(`/api/projects/${pid}/contract`)).data, advAfter = after.payments.find(m => m.kind === 'advance');
    assert.deepEqual([advAfter.net, advAfter.gross, advAfter.status, advAfter.paid_at], [advBefore.net, advBefore.gross, 'paid', advBefore.paid_at], 'the paid advance keeps its history');
    assert.equal(after.terms.base_date.value, '2026-12-03', 'Ден 0 stays');
    for (const f of ['delivery_deadline', 'install_start', 'install_end', 'final_due']) assert.ok(after.terms[f].value, `${f} is still known`);
    const open = after.payments.filter(m => m.kind !== 'advance').reduce((s, m) => s + m.net, 0);
    assert.equal(Math.round((advAfter.net + open) * 100) / 100, next, 'the open stages carry the rest of the annexed value');
  } finally { await t.stop(); }
});

// част 3 т.2: deciding an amendment closes it the same way whatever its kind. The terms annex forgot the Manager's queue:
// after the approval it still showed as „чака одобрение“ on the dashboard and the timeline, and the 12h reminder kept firing.
test('an approved terms annex leaves the Manager\'s approval queue', async () => {
  const t = await start();
  try {
    const a = t.admin, s = await seedOffer(t); await a.post(`/api/offers/${s.offer.id}/confirm`); t.sync();
    const pid = t.db.prepare('SELECT MAX(id) i FROM projects').get().i, cid = t.db.prepare('SELECT id FROM contracts WHERE project_id = ?').get(pid).id;
    const c0 = (await a.get(`/api/projects/${pid}/contract`)).data;
    assert.equal((await a.patch(`/api/projects/${pid}/contract`, { advance_pct: 50, prod_delivery_days: 20, internal_prod_days: 17, install_days: 19, final_payment_days: 14, row_version: c0.row_version })).status, 200);
    for (const x of ['submit', 'approve']) assert.equal((await a.post(`/api/projects/${pid}/contract/${x}`, {})).status, 200, x);
    assert.equal((await a.post(`/api/projects/${pid}/contract/sign`, { signed_on: '2026-12-01' })).status, 200); t.sync();
    const up = await upload(t, pid, await docx('АНЕКС №1. Срокът за монтаж се променя на 25 работни дни.'), { title: 'Анекс №1', category: 'annex', section: 'A', entity_type: 'contract', entity_id: cid });
    assert.equal((await a.post(`/api/projects/${pid}/annexes/${up.data.id}/apply`, { rows: { install_days: 25 } })).status, 200); t.sync();
    const am = t.db.prepare("SELECT id FROM amendments WHERE project_id = ? AND kind = 'annex_terms'").get(pid).id;
    const queue = async () => (await a.get('/api/management')).data.kpis.pending_approvals;
    assert.equal(await queue(), 1, 'the request waits in the queue');
    assert.equal((await a.post(`/api/annex-terms/${am}/approve`, {})).status, 200); t.sync();
    assert.equal(await queue(), 0, 'decided: out of the queue');
    assert.equal(t.db.prepare("SELECT approval_status s FROM events WHERE type = 'amendment.requested' AND entity_id = ?").get(am).s, 'approved');
  } finally { await t.stop(); }
});

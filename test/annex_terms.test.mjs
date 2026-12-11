// DESIGN §8.3 / §9 T19: an annex never applies itself. The uploaded file proposes annex_terms facts; the review window
// confirms with explicit rows („Потвърди и приложи") — even then the change waits for the approval act. On approval,
// one transaction: input days on the contract, a new contract version for the amount, the payment plan re-split, the
// derived end-dates pinned as term_overrides kind 'annex' with the amendment id, and the view carries the trace
// „Актуализирано по Анекс №…". Mutant guarded: silent apply without the confirm.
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

async function ctr(t) {
  const a = t.admin, s = await seedOffer(t); await a.post(`/api/offers/${s.offer.id}/confirm`); t.sync();
  const pid = t.db.prepare('SELECT MAX(id) i FROM projects').get().i;
  assert.equal((await a.patch(`/api/projects/${pid}/contract`, { days_unit: 'working', subject_kind: 'supply_install', prod_delivery_days: 20, internal_prod_days: 17,
    install_days: 19, final_payment_days: 14, readiness_letter_required: 1 })).status, 200);
  for (const x of ['submit', 'approve']) await a.post(`/api/projects/${pid}/contract/${x}`, { advance_pct: 50 });
  assert.equal((await a.post(`/api/projects/${pid}/contract/sign`, { signed_on: '2026-11-28', install_start: '2027-01-06', install_deadline: '2027-02-01' })).status, 200);
  t.sync();
  // the terms chain runs from the base date — the advance is sent and booked, as in the CTR fixture
  const advPf = t.db.prepare("SELECT id FROM proformas WHERE project_id = ? AND kind = 'advance'").get(pid).id;
  assert.equal((await a.post(`/api/proformas/${advPf}/sent`, { sent_at: '2026-11-28' })).status, 200);
  const c0v = (await a.get(`/api/projects/${pid}/contract`)).data;
  const adv = c0v.payments.find(m => m.kind === 'advance');
  assert.equal((await a.post(`/api/projects/${pid}/payments`, { contract_payment_id: adv.id, amount: adv.gross, tx_date: '2026-12-01' })).status, 200);
  t.sync();
  const cid = t.db.prepare('SELECT id FROM contracts WHERE project_id = ?').get(pid).id;
  return { pid, cid };
}
const upload = async (t, pid, name, buf, fields = {}) => {
  const fd = new FormData();
  fd.append('file', new Blob([buf], { type: DOCX_MIME }), name);
  for (const [k, v] of Object.entries(fields)) fd.append(k, String(v));
  const cookie = (await fetch(t.base + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: 'password123' }) })).headers.get('set-cookie').split(';')[0];
  const r = await fetch(t.base + `/api/projects/${pid}/documents`, { method: 'POST', headers: { cookie }, body: fd });
  return { status: r.status, data: await r.json() };
};

test('annex review applies with trace — nothing moves before the explicit confirm and approval', async () => {
  const t = await start();
  try {
    const { pid, cid } = await ctr(t), a = t.admin;
    const c0 = (await a.get(`/api/projects/${pid}/contract`)).data;
    assert.equal(c0.install_days, 19);
    const installEnd0 = c0.terms.install_end.value;
    assert.ok(installEnd0, 'the continuous chain yields an install end before the annex');

    // 1. the annex file proposes its terms — nothing applies at upload (the mutant)
    // the terms in their known forms (Вариант А, 10.12.2026 — „се удължава на“ or a value without „без ДДС“ would come open)
    const buf = await docx('АНЕКС №1 към договор CTR-0001. Срокът за монтаж се променя на 24 работни дни. Общата стойност на договора става 27 910,02 евро без ДДС.');
    const up = await upload(t, pid, 'aneks-1.docx', buf, { title: 'Анекс №1', category: 'annex', section: 'A', entity_type: 'contract', entity_id: cid });
    assert.equal(up.status, 200, JSON.stringify(up.data));
    assert.equal(up.data.reading, 'proposed');
    const fact = t.db.prepare("SELECT * FROM document_facts WHERE entity_id = ? AND fact = 'annex_terms'").get(cid);
    assert.ok(fact, 'annex_terms fact proposed');
    assert.equal(fact.status, 'proposed');
    const proposed = JSON.parse(fact.value);
    assert.equal(proposed.install_days, 24, 'the days read from the text');
    assert.equal(proposed.total_net, 27910.02, 'the Bulgarian amount read from the text');
    assert.equal(t.db.prepare('SELECT install_days FROM contracts WHERE id = ?').get(cid).install_days, 19, 'upload alone changes nothing');
    assert.equal(t.db.prepare("SELECT COUNT(*) n FROM amendments WHERE project_id = ? AND kind = 'annex_terms'").get(pid).n, 0, 'no amendment row yet');

    // 2. the review confirm creates the pending amendment — and still nothing applies
    const ap = await a.post(`/api/projects/${pid}/annexes/${up.data.id}/apply`, { rows: { install_days: 24, total_net: 27910.02 } });
    assert.equal(ap.status, 200, JSON.stringify(ap.data));
    const amendment = t.db.prepare("SELECT * FROM amendments WHERE project_id = ? AND kind = 'annex_terms'").get(pid);
    assert.ok(amendment, 'the amendment record exists');
    assert.equal(amendment.status, 'pending', 'it waits for the approval act');
    assert.equal(t.db.prepare('SELECT install_days FROM contracts WHERE id = ?').get(cid).install_days, 19, 'no silent apply at the confirm either');
    assert.equal(t.db.prepare("SELECT COUNT(*) n FROM term_overrides WHERE kind = 'annex'").get().n, 0, 'no annex overrides yet');

    // 3. the approval applies it in one transaction
    const ok = await a.post(`/api/annex-terms/${amendment.id}/approve`, {});
    assert.equal(ok.status, 200, JSON.stringify(ok.data));
    assert.equal(t.db.prepare('SELECT install_days FROM contracts WHERE id = ?').get(cid).install_days, 24, 'the input lands on the contract');
    const version = t.db.prepare('SELECT * FROM contract_versions WHERE contract_id = ? ORDER BY version DESC LIMIT 1').get(cid);
    assert.equal(version.amendment_id, amendment.id, 'the new contract version names its annex');
    assert.equal(version.total_value, 27910.02, 'the agreed value is the annexed one');
    const nets = t.db.prepare('SELECT kind, seq, amount FROM contract_payments WHERE contract_id = ? ORDER BY seq').all(cid);
    assert.equal(Math.round(nets.reduce((s, x) => s + x.amount, 0) * 100) / 100, 27910.02, 'the payment plan is re-split to the new total');

    // 4. install_end is recomputed from the annexed days — not pinned (C1-60: a later PAUSE still moves it) — and carries
    // the annex marker with the date before it
    assert.equal(t.db.prepare("SELECT COUNT(*) n FROM term_overrides WHERE kind = 'annex'").get().n, 0, 'the annex pins no date it did not name');
    const c1 = (await a.get(`/api/projects/${pid}/contract`)).data;
    assert.ok(c1.terms.install_end.value > installEnd0, `the longer montage pushes the end past the pre-annex ${installEnd0}, got ${c1.terms.install_end.value}`);
    assert.equal(c1.terms.install_end.override, null, 'the formula still decides the date');
    assert.ok(c1.terms.install_end.annex?.text?.includes('по Анекс'), `the marker names the annex, got ${c1.terms.install_end.annex?.text}`);
    assert.equal(c1.terms.install_end.annex.was, installEnd0, 'the marker keeps the date before the annex');
  } finally { await t.stop(); }
});

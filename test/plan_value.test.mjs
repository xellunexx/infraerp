// Review 10.12.2026 (#14, #15, #20, #21, #29) — добавка т.9 and част 3 т.6: the payment plan adds up to ONE value, for the
// server and the screen alike: the agreed value of the active version without the annex work billed on its own proforma.
// The screen settled against the КС line sum (after a value annex a one-cent edit pulled the final down by the annex
// difference), the server against the version total including extra work (billed twice), and a version written for extra
// work after a value annex dropped the annex value.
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


import { stageRows, withAmount, settleFinal } from '../web/src/pages/contract/schedulePlan.ts';
import { stageNet, grossOf } from '../server/payments.js';

async function signedPaid(t) {
  const a = t.admin, s = await seedOffer(t); await a.post(`/api/offers/${s.offer.id}/confirm`); t.sync();
  const pid = t.db.prepare('SELECT MAX(id) i FROM projects').get().i, cid = t.db.prepare('SELECT id FROM contracts WHERE project_id = ?').get(pid).id;
  const c0 = (await a.get(`/api/projects/${pid}/contract`)).data;
  assert.equal((await a.patch(`/api/projects/${pid}/contract`, { advance_pct: 50, prod_delivery_days: 20, internal_prod_days: 17, install_days: 19, final_payment_days: 14, row_version: c0.row_version })).status, 200);
  for (const x of ['submit', 'approve']) assert.equal((await a.post(`/api/projects/${pid}/contract/${x}`, {})).status, 200, x);
  assert.equal((await a.post(`/api/projects/${pid}/contract/sign`, { signed_on: '2026-12-01' })).status, 200); t.sync();
  const pf = t.db.prepare("SELECT id FROM proformas WHERE project_id = ? AND kind = 'advance'").get(pid).id;
  assert.equal((await a.post(`/api/proformas/${pf}/sent`, { sent_at: '2026-12-01' })).status, 200);
  assert.equal((await a.post(`/api/proformas/${pf}/paid`, { paid_at: '2026-12-03' })).status, 200); t.sync();
  return { a, pid, cid };
}
async function valueAnnex(t, { a, pid, cid }, total, n = 1) {
  const up = await upload(t, pid, await docx(`АНЕКС №${n}. Общата стойност на договора става ${String(total).replace('.', ',')} евро без ДДС.`), { title: `Анекс №${n}`, category: 'annex', section: 'A', entity_type: 'contract', entity_id: cid }, `aneks-${n}.docx`);
  assert.equal((await a.post(`/api/projects/${pid}/annexes/${up.data.id}/apply`, { rows: { total_net: total } })).status, 200);
  const am = t.db.prepare("SELECT id FROM amendments WHERE kind = 'annex_terms' AND status = 'pending'").get().id;
  assert.equal((await a.post(`/api/annex-terms/${am}/approve`, {})).status, 200); t.sync();
}
async function extraWork(t, pid) {   // 40 м × 10 = 400, two people from Contracts
  const tech = await t.mkUser('tech', 'technical'), c1 = await t.mkUser('dog1', 'contracts'), c2 = await t.mkUser('dog2', 'contracts');
  const r = await tech.post(`/api/projects/${pid}/schedule`, { name: 'Демонтаж на стара ограда', start_date: '2026-12-02', end_date: '2026-12-03', outside_contract: true, unit: 'м', qty: 40, unit_price: 10 });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const am = t.db.prepare("SELECT id FROM amendments WHERE project_id = ? AND kind = 'extra_work'").get(pid).id;
  for (const c of [c1, c2]) assert.equal((await c.post(`/api/amendments/${am}/approve`)).status, 200);
  t.sync();
}
const sum = d => Math.round(d.payments.reduce((s, p) => s + p.net, 0) * 100) / 100;

test('after a value annex the screen and the server settle the plan against the agreed value', async () => {
  const t = await start();
  try {
    const x = await signedPaid(t);
    await valueAnnex(t, x, 6820);
    const d = (await x.a.get(`/api/projects/${x.pid}/contract`)).data;
    assert.equal(d.plan_total, 6820, 'the value the plan adds up to');
    // the screen's own path: rows from the view, the interim typed by hand, the final settled
    let rows = stageRows(d.payments, d).map(m => ({ id: m.id, kind: m.kind, pct: String(m.pct), amount: String(m.net), touched: false }));
    rows = rows.map(r => r.kind === 'interim' ? withAmount(r, '2300') : r);
    rows = settleFinal(rows, d.plan_total);
    const stages = rows.filter(r => r.kind !== 'advance').map(r => ({ id: r.id, amount: Number(r.amount) }));
    assert.equal((await x.a.put(`/api/projects/${x.pid}/contract/payments/plan`, { stages })).status, 200);
    const d2 = (await x.a.get(`/api/projects/${x.pid}/contract`)).data;
    assert.equal(sum(d2), 6820);
    assert.equal(d2.schedule_gap, 0);
  } finally { await t.stop(); }
});

test('extra work billed on its own proforma is not part of the plan value', async () => {
  const t = await start();
  try {
    const x = await signedPaid(t);
    await extraWork(t, x.pid);
    const d = (await x.a.get(`/api/projects/${x.pid}/contract`)).data;
    assert.equal(d.plan_total, 6200);
    const interim = d.payments.find(p => p.kind === 'interim');
    assert.equal((await x.a.put(`/api/projects/${x.pid}/contract/payments/plan`, { stages: [{ id: interim.id, pct: 35 }] })).status, 200);
    assert.equal(t.db.prepare('SELECT amount FROM contract_payments WHERE id = ?').get(interim.id).amount, stageNet(6200, 35));
  } finally { await t.stop(); }
});

test('extra work after a value annex keeps the annex value in the new version', async () => {
  const t = await start();
  try {
    const x = await signedPaid(t);
    await valueAnnex(t, x, 6820);
    await extraWork(t, x.pid);
    const d = (await x.a.get(`/api/projects/${x.pid}/contract`)).data;
    assert.equal(d.versions.find(v => v.version === d.active_version).total_value, 7220, 'КС 6 600 + the annex 620');
    assert.equal(d.plan_total, 6820);
    assert.equal(d.schedule_gap, 0);
  } finally { await t.stop(); }
});

// Review 10.12.2026 (#17, #18): the annex re-split wrote negative stages for a value below the money already paid, and
// rounded each stage's gross on its own, so the plan's gross missed the contract's gross by a cent.
test('an annex value below the paid money is refused; the re-split gross adds up to the contract gross', async () => {
  const t = await start();
  try {
    const x = await signedPaid(t);
    const up = await upload(t, x.pid, await docx('АНЕКС №1. Общата стойност на договора става 3 000,00 евро без ДДС.'), { title: 'Анекс №1', category: 'annex', section: 'A', entity_type: 'contract', entity_id: x.cid }, 'aneks-1.docx');
    const r = await x.a.post(`/api/projects/${x.pid}/annexes/${up.data.id}/apply`, { rows: { total_net: 3000 } });
    assert.equal(r.status, 400, 'below the paid advance (3 100)');
    assert.match(r.data.error, /платен/);
    assert.equal(t.db.prepare('SELECT COUNT(*) n FROM contract_payments WHERE amount < 0').get().n, 0);
    await valueAnnex(t, x, 6820.03, 2);
    const ps = t.db.prepare('SELECT amount, gross FROM contract_payments WHERE contract_id = ?').all(x.cid);
    assert.equal(Math.round(ps.reduce((s, p) => s + p.amount, 0) * 100) / 100, 6820.03);
    assert.equal(Math.round(ps.reduce((s, p) => s + p.gross, 0) * 100) / 100, grossOf(6820.03, 20), 'the gross parts add up to the contract gross');
  } finally { await t.stop(); }
});

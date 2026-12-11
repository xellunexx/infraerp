// The third adversarial check (workflow wf_1fdb3f77-731, 10.12.2026) of the fixes after the second review confirmed:
//  - „the final is 100 − Σ“ signed a final of −0.01 % when the interims typed by amount took the whole rest (each % rounded
//    on its own: 3 × 26.67 = 80.01), and the next annex turned it into a negative amount; on a value of 1 an 80 % + 20.4 %
//    plan signed, the over-% check being keyed on a value of 0;
//  - a percent typed with three decimals (12.345) still signed a plan of 100.005 % that the screen then refused;
//  - an empty currency setting: the signing refusal said „620,00  без ДДС“, the screen „620,00 EUR без ДДС“;
//  - a term the annex restates (equal to the contract when confirmed) was dropped at confirming, so a colleague's edit before
//    the approval made the annex lose it; the approval's notice named the values of confirming, not those it replaced.
import test from 'node:test';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import { start, seedOffer } from './helpers.mjs';
import { planOf, overText } from '../server/payments.js';
import { planOf as screenPlanOf, overText as screenOverText } from '../web/src/pages/contract/schedulePlan.ts';

const docx = async text => {
  const zip = new JSZip();
  zip.file('word/document.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>${text}</w:t></w:r></w:p></w:body></w:document>`);
  zip.file('[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/></Types>');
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
const A = cid => ({ title: 'Анекс №1', category: 'annex', section: 'A', entity_type: 'contract', entity_id: cid });
async function draft(t, patch) {
  const a = t.admin, s = await seedOffer(t); await a.post(`/api/offers/${s.offer.id}/confirm`); t.sync();
  const pid = t.db.prepare('SELECT MAX(id) i FROM projects').get().i, cid = t.db.prepare('SELECT id FROM contracts WHERE project_id = ?').get(pid).id;
  const c0 = (await a.get(`/api/projects/${pid}/contract`)).data;
  const r = await a.patch(`/api/projects/${pid}/contract`, { days_unit: 'working', subject_kind: 'supply_install', prod_delivery_days: 20,
    internal_prod_days: 17, install_days: 19, final_payment_days: 14, row_version: c0.row_version, ...patch });
  return { a, pid, cid, patched: r, contract: async () => (await a.get(`/api/projects/${pid}/contract`)).data };
}
const sign = async x => {
  for (const s of ['submit', 'approve']) assert.equal((await x.a.post(`/api/projects/${x.pid}/contract/${s}`, {})).status, 200, s);
  return x.a.post(`/api/projects/${x.pid}/contract/sign`, { signed_on: '2026-12-01' });
};
const I = (id, pct, amount, seq = id) => ({ id, kind: 'interim', seq, pct, amount });
const sum = xs => Math.round(xs.reduce((s, x) => s + x, 0) * 100) / 100;

test('the percents worked out from money add up to exactly 100, each within 0.01 of its money, none below 0', () => {
  for (const [name, f] of [['server', planOf], ['screen', screenPlanOf]]) {
    // the interims take the whole rest: the final is 0 %, never −0.01 %
    let p = f([I(1, null, 1200), I(2, null, 1200), I(3, null, 1200)], { total: 4500, advancePct: 20 });
    assert.deepEqual(p.stages.map(s => s.pct), [20, 26.67, 26.67, 26.66, 0], name);
    assert.deepEqual(p.stages.map(s => s.net), [900, 1200, 1200, 1200, 0], `${name}: the money is unchanged`);
    p = f([I(1, null, 100.13)], { total: 6200, advancePct: 10 });
    assert.deepEqual(p.stages.map(s => s.pct), [10, 1.62, 88.38], name);
    p = f([I(1, null, 1550.31), I(2, null, 4029.69)], { total: 6200, advancePct: 10 });
    assert.equal(sum(p.stages.map(s => s.pct)), 100, name);
    assert.ok(p.stages.every(s => s.pct >= 0), `${name}: ${p.stages.map(s => s.pct)}`);
    // percents decided as percents past 100 are over, whatever the value
    assert.equal(f([I(1, 20.4, null)], { total: 1, advancePct: 80 }).overPct, 0.4, `${name}: 80 % + 20.4 % on a value of 1`);
    assert.equal(f([I(1, 20, null)], { total: 1, advancePct: 80 }).overPct, 0, name);
  }
});

test('a signed plan whose interims took the whole rest stays non-negative through an annex', async () => {
  const t = await start();
  try {
    const x = await draft(t, { advance_pct: 10 });
    assert.equal((await x.a.put(`/api/projects/${x.pid}/contract/payments/plan`, { stages: [{ kind: 'interim', amount: 1550.31 }, { kind: 'interim', amount: 4029.69 }] })).status, 200);
    assert.equal((await sign(x)).status, 200);
    const signed = t.db.prepare('SELECT pct, amount FROM contract_payments WHERE contract_id = ?').all(x.cid);
    assert.equal(sum(signed.map(r => r.pct)), 100, JSON.stringify(signed));
    assert.ok(signed.every(r => r.pct >= 0), JSON.stringify(signed));
    const up = await upload(t, x.pid, await docx('АНЕКС №1. Общата стойност на договора става 12 400,00 евро без ДДС.'), A(x.cid));
    const ap = await x.a.post(`/api/projects/${x.pid}/annexes/${up.data.id}/apply`, { rows: { total_net: 12400 }, version: 1 });
    assert.equal(ap.status, 200, JSON.stringify(ap.data));
    assert.equal((await x.a.post(`/api/annex-terms/${ap.data.id}/approve`, {})).status, 200);
    const after = t.db.prepare('SELECT kind, pct, amount, gross FROM contract_payments WHERE contract_id = ?').all(x.cid);
    assert.ok(after.every(r => r.amount >= 0 && r.gross >= 0), JSON.stringify(after));
    assert.equal(sum(after.map(r => r.amount)), 12400);
  } finally { await t.stop(); }
});

test('a percent has at most two decimals — the clause and every stage', async () => {
  const t = await start();
  try {
    const x = await draft(t, { advance_pct: 12.345 });
    assert.equal(x.patched.status, 400);
    assert.match(x.patched.data.error, /два знака след запетаята/);
    const v = await x.contract();
    assert.equal((await x.a.patch(`/api/projects/${x.pid}/contract`, { advance_pct: 10, row_version: v.row_version })).status, 200);
    const r = await x.a.put(`/api/projects/${x.pid}/contract/payments/plan`, { stages: [{ kind: 'interim', pct: 33.335 }] });
    assert.equal(r.status, 400);
    assert.match(r.data.error, /два знака след запетаята/);
    assert.equal((await x.a.put(`/api/projects/${x.pid}/contract/payments/plan`, { stages: [{ kind: 'interim', pct: 33.34 }] })).status, 200);
  } finally { await t.stop(); }
});

test('an empty currency setting reads as EUR on the server as on the screen', () => {
  assert.equal(overText(620, ''), screenOverText(620, ''));
  assert.match(overText(620, ''), /620,00 EUR без ДДС/);
});

test('a term the annex restates is no change: a hand edit since confirming stands, and the approval names what it replaced', async () => {
  const t = await start();
  try {
    const x = await draft(t, { advance_pct: 50 });
    assert.equal((await sign(x)).status, 200);
    const up = await upload(t, x.pid, await docx('АНЕКС №1. Срокът за монтаж остава 19 работни дни, а срокът за производство и доставка става 30 работни дни.'), A(x.cid));
    const ap = await x.a.post(`/api/projects/${x.pid}/annexes/${up.data.id}/apply`, { rows: { install_days: 19, prod_delivery_days: 30 }, version: 1 });
    assert.equal(ap.status, 200);
    assert.deepEqual(Object.keys(JSON.parse(ap.data.changes)).filter(k => !k.startsWith('_')), ['prod_delivery_days'], 'the restated term is no change');
    const v = await x.contract();
    assert.equal((await x.a.patch(`/api/projects/${x.pid}/contract`, { install_days: 25, prod_delivery_days: 25, row_version: v.row_version })).status, 200);   // a colleague, meanwhile
    assert.equal((await x.a.post(`/api/annex-terms/${ap.data.id}/approve`, {})).status, 200);
    const c = await x.contract();
    assert.deepEqual([c.install_days, c.prod_delivery_days], [25, 30]);
    const notice = t.db.prepare("SELECT before, after FROM audit_log WHERE entity_type = 'contract' AND action = 'update' ORDER BY id DESC").get();
    assert.deepEqual(JSON.parse(notice.before), { prod_delivery_days: 25 }, 'what the approval replaced, not what confirming saw (20)');
    assert.deepEqual(JSON.parse(notice.after), { prod_delivery_days: 30, annex: 'ANX-0001' });
    const stored = JSON.parse(t.db.prepare('SELECT changes FROM amendments WHERE id = ?').get(ap.data.id).changes);
    assert.deepEqual(stored.prod_delivery_days, { old: 25, new: 30 });
  } finally { await t.stop(); }
});

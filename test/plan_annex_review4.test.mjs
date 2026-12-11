// The fourth check (workflow wf_f6f757a2-468, 10.12.2026) of the fixes after the third confirmed:
//  - kept to the approval, a term the annex only restates (the contract value „остава 6 200“) was written back over extra
//    work approved in between: the value fell from 6 600 to 6 200 and the plan was re-split onto it;
//  - a huge negative percent typed on the screen (−7e33) made the apportioning loop endless — the tab froze;
//  - the default interim was 100 − advance as a raw float (24.450000000000003), shown and signed so.
// The fifth check (wf_ff7855bd-029) of those fixes confirmed:
//  - rounding the default to hundredths made a plan with an advance stored before the hundredths rule (70.004 %) exceed
//    the value by 0.25 and refused its signing — only the float noise goes, a real decimal stays;
//  - an annex whose value equals the contract by the approval (extra work approved in between) made no new version, so
//    Приложение №3 kept the old montage term.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import JSZip from 'jszip';
import { start, seedOffer } from './helpers.mjs';
import { planOf } from '../server/payments.js';
import { planOf as screenPlanOf } from '../web/src/pages/contract/schedulePlan.ts';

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
const activeTotal = (t, cid) => t.db.prepare('SELECT v.total_value FROM contract_versions v JOIN contracts c ON c.id = v.contract_id AND c.active_version = v.version WHERE c.id = ?').get(cid).total_value;

test('an annex restating the contract value leaves extra work approved since confirming in the value and the plan', async () => {
  const t = await start();
  try {
    const a = t.admin, s = await seedOffer(t); await a.post(`/api/offers/${s.offer.id}/confirm`); t.sync();
    const pid = t.db.prepare('SELECT MAX(id) i FROM projects').get().i, cid = t.db.prepare('SELECT id FROM contracts WHERE project_id = ?').get(pid).id;
    const c0 = (await a.get(`/api/projects/${pid}/contract`)).data;
    assert.equal((await a.patch(`/api/projects/${pid}/contract`, { days_unit: 'working', subject_kind: 'supply_install', advance_pct: 50, prod_delivery_days: 20, internal_prod_days: 17, install_days: 19, final_payment_days: 14, row_version: c0.row_version })).status, 200);
    for (const x of ['submit', 'approve']) assert.equal((await a.post(`/api/projects/${pid}/contract/${x}`, {})).status, 200, x);
    assert.equal((await a.post(`/api/projects/${pid}/contract/sign`, { signed_on: '2026-12-01' })).status, 200); t.sync();
    const up = await upload(t, pid, await docx('АНЕКС №1. Срокът за монтаж става 25 работни дни. Общата стойност на договора остава 6 200,00 евро без ДДС.'), A(cid));
    const ap = await a.post(`/api/projects/${pid}/annexes/${up.data.id}/apply`, { rows: { install_days: 25, total_net: 6200 }, version: 1 });
    assert.equal(ap.status, 200, JSON.stringify(ap.data));
    // extra work, agreed on its own, approved while the annex waits
    const tech = await t.mkUser('techx', 'technical');
    assert.equal((await tech.post(`/api/projects/${pid}/schedule`, { name: 'Демонтаж на стара ограда', start_date: '2026-12-02', end_date: '2026-12-03', outside_contract: true, unit: 'м', qty: 40, unit_price: 10 })).status, 200);
    const am = t.db.prepare("SELECT id FROM amendments WHERE project_id = ? AND kind = 'extra_work' AND status = 'pending'").get(pid).id;
    assert.equal((await a.post(`/api/amendments/${am}/approve`)).status, 200); t.sync();
    const value = activeTotal(t, cid), plan = (await a.get(`/api/projects/${pid}/contract`)).data.payments.map(p => p.net);
    assert.ok(value > 6200, `the extra work is in the value: ${value}`);
    const ok = await a.post(`/api/annex-terms/${ap.data.id}/approve`, {});
    assert.equal(ok.status, 200, JSON.stringify(ok.data));
    const c = (await a.get(`/api/projects/${pid}/contract`)).data;
    assert.equal(c.install_days, 25);
    assert.equal(activeTotal(t, cid), value, 'the restated value undoes nothing');
    assert.deepEqual(c.payments.map(p => p.net), plan, 'the plan is not re-split');
  } finally { await t.stop(); }
});

test('a percent out of range typed on the screen never freezes the plan: it returns at once, server and screen', () => {
  const files = [pathToFileURL('server/payments.js').href, pathToFileURL('web/src/pages/contract/schedulePlan.ts').href];
  const code = `const out = [];
for (const f of ${JSON.stringify(files)}) {
  const { planOf } = await import(f);
  for (const [adv, ip] of [[-7e33, null], [30, -7e33], [30, -1e25], [1e30, null], [30, 1e300]]) {
    const p = planOf(ip == null ? [] : [{ id: 1, kind: 'interim', seq: 1, pct: ip, amount: null }], { total: 6200, advancePct: adv });
    out.push(p.stages.length);
  }
}
console.log(out.join(','));`;
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', code], { timeout: 10000, encoding: 'utf8' });
  assert.equal(r.signal, null, 'killed after 10 s: the plan did not return');
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), Array(10).fill(3).join(','));
});

test('the default interim is 100 − advance without float noise (24.45, not 24.450000000000003)', () => {
  for (const f of [planOf, screenPlanOf]) {
    const p = f([], { total: 6200, advancePct: 75.55 });
    assert.equal(p.stages.find(s => s.kind === 'interim').pct, 24.45);
    assert.equal(p.stages.reduce((s, x) => s + x.pct, 0), 100);
  }
});

const signedWith = async (t, patch = {}) => {
  const a = t.admin, s = await seedOffer(t); await a.post(`/api/offers/${s.offer.id}/confirm`); t.sync();
  const pid = t.db.prepare('SELECT MAX(id) i FROM projects').get().i, cid = t.db.prepare('SELECT id FROM contracts WHERE project_id = ?').get(pid).id;
  const c0 = (await a.get(`/api/projects/${pid}/contract`)).data;
  assert.equal((await a.patch(`/api/projects/${pid}/contract`, { days_unit: 'working', subject_kind: 'supply_install', advance_pct: 50, prod_delivery_days: 20, internal_prod_days: 17, install_days: 19, final_payment_days: 14, row_version: c0.row_version, ...patch })).status, 200);
  return { a, pid, cid, contract: async () => (await a.get(`/api/projects/${pid}/contract`)).data };
};

test('an advance stored before the hundredths rule (70.004 %) keeps its default interim exact: no over, it signs', async () => {
  for (const f of [planOf, screenPlanOf]) {
    const p = f([], { total: 6200, advancePct: 70.004 });
    assert.equal(p.over, 0);
    assert.equal(p.stages.find(s => s.kind === 'interim').pct, 29.996);
  }
  const t = await start();
  try {
    const x = await signedWith(t);
    t.db.prepare('UPDATE contracts SET advance_pct = 70.004, advance_set = 1 WHERE id = ?').run(x.cid);   // as the old rule stored it
    const v = await x.contract();
    assert.equal(v.plan_over, 0);
    for (const s of ['submit', 'approve']) assert.equal((await x.a.post(`/api/projects/${x.pid}/contract/${s}`, {})).status, 200, s);
    const r = await x.a.post(`/api/projects/${x.pid}/contract/sign`, { signed_on: '2026-12-01' });
    assert.equal(r.status, 200, JSON.stringify(r.data));
  } finally { await t.stop(); }
});

test('an annex of the value and a term, the value reached by extra work before the approval: a new version, Приложение №3 says the new term', async () => {
  const t = await start();
  try {
    const x = await signedWith(t);
    for (const s of ['submit', 'approve']) assert.equal((await x.a.post(`/api/projects/${x.pid}/contract/${s}`, {})).status, 200, s);
    assert.equal((await x.a.post(`/api/projects/${x.pid}/contract/sign`, { signed_on: '2026-12-01' })).status, 200); t.sync();
    const up = await upload(t, x.pid, await docx('АНЕКС №1. Срокът за монтаж става 25 работни дни. Общата стойност на договора става 6 600,00 евро без ДДС.'), A(x.cid));
    const ap = await x.a.post(`/api/projects/${x.pid}/annexes/${up.data.id}/apply`, { rows: { install_days: 25, total_net: 6600 }, version: 1 });
    assert.equal(ap.status, 200, JSON.stringify(ap.data));
    const tech = await t.mkUser('techy', 'technical');
    assert.equal((await tech.post(`/api/projects/${x.pid}/schedule`, { name: 'Демонтаж на стара ограда', start_date: '2026-12-02', end_date: '2026-12-03', outside_contract: true, unit: 'м', qty: 40, unit_price: 10 })).status, 200);
    const am = t.db.prepare("SELECT id FROM amendments WHERE project_id = ? AND kind = 'extra_work' AND status = 'pending'").get(x.pid).id;
    assert.equal((await x.a.post(`/api/amendments/${am}/approve`)).status, 200); t.sync();
    const mid = await x.contract();
    assert.equal(activeTotal(t, x.cid), 6600);
    assert.equal((await x.a.post(`/api/annex-terms/${ap.data.id}/approve`, {})).status, 200);
    const c = await x.contract();
    assert.equal(c.install_days, 25);
    assert.equal(c.active_version, mid.active_version + 1, 'the annex is a version of the contract');
    assert.match(c.appendices.find(a => a.number === 3).body, /Срок за монтаж: 25 р\.д\./);
  } finally { await t.stop(); }
});

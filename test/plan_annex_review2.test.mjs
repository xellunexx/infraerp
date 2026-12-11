// The second adversarial review (workflow wf_13b28655-b99, 10.12.2026) of the fixes after the first one confirmed five more
// defects outside the reader:
//  - a plan value of 0: percents over 100 % (advance 80 % + interim 30 %) signed, with a final of −10 %, and a later annex
//    turned it into a negative final amount — the over check counted only money, and on a value of 0 a percent is no money;
//  - signing rounded the interim % and the final % each on its own, so a signed plan could add up to 100.01 %, and then the
//    screen refused every amount correction by Accounting (the server took them);
//  - the over warning said EUR whatever the currency setting, and the signing refusal said it in other words;
//  - an annex could invert the montage window that the contract form refuses to invert (keepsWindow ran on the form only);
//  - the annex window dropped a row equal to the „Сега“ loaded with the page — a colleague's later edit made the annex lose
//    a term it sets back; the server compares with the contract as it is and is the one judge of what changes.
import test from 'node:test';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import { start, seedOffer } from './helpers.mjs';
import { planOf } from '../server/payments.js';
import { planOf as screenPlanOf, overText, overPctText, planError } from '../web/src/pages/contract/schedulePlan.ts';
import { reviewChanges } from '../web/src/pages/contract/annexReview.ts';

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
// a draft contract on the seeded offer (value 6200 net); `zero` empties the offer lines first: a plan value of 0
async function draft(t, patch, { zero = false } = {}) {
  const a = t.admin, s = await seedOffer(t); await a.post(`/api/offers/${s.offer.id}/confirm`); t.sync();
  const pid = t.db.prepare('SELECT MAX(id) i FROM projects').get().i, cid = t.db.prepare('SELECT id FROM contracts WHERE project_id = ?').get(pid).id;
  if (zero) t.db.prepare('UPDATE project_lines SET qty = 0 WHERE project_id = ?').run(pid);
  const c0 = (await a.get(`/api/projects/${pid}/contract`)).data;
  assert.equal((await a.patch(`/api/projects/${pid}/contract`, { days_unit: 'working', subject_kind: 'supply_install', prod_delivery_days: 20,
    internal_prod_days: 17, install_days: 19, final_payment_days: 14, row_version: c0.row_version, ...patch })).status, 200);
  return { a, pid, cid, contract: async () => (await a.get(`/api/projects/${pid}/contract`)).data };
}
const sign = async (x, body = { signed_on: '2026-12-01' }) => {
  for (const s of ['submit', 'approve']) assert.equal((await x.a.post(`/api/projects/${x.pid}/contract/${s}`, {})).status, 200, s);
  return x.a.post(`/api/projects/${x.pid}/contract/sign`, body);
};

test('a plan value of 0: percents over 100 are over the value, on the server and on the screen, and signing refuses them', async () => {
  for (const [name, f] of [['server', planOf], ['screen', screenPlanOf]]) {
    const p = f([{ id: 1, kind: 'interim', seq: 1, pct: 30, amount: null }], { total: 0, advancePct: 80 });
    assert.equal(p.overPct, 10, `${name}: 80 % + 30 % is 10 % over`);
    assert.equal(f([{ id: 1, kind: 'interim', seq: 1, pct: 20, amount: null }], { total: 0, advancePct: 30 }).overPct, 0, `${name}: 50 % is not over`);
    assert.equal(f([{ id: 1, kind: 'interim', seq: 1, pct: 30, amount: null }], { total: 6200, advancePct: 80 }).overPct, 0, `${name}: with a value the money decides`);
  }
  assert.equal(overPctText(10), 'Авансът и междинните плащания надхвърлят 100 % от договорната стойност с 10 % — намалете междинните плащания.');
  const t = await start();
  try {
    const x = await draft(t, { advance_pct: 80 }, { zero: true });
    assert.equal((await x.contract()).plan_total, 0);
    assert.equal((await x.a.put(`/api/projects/${x.pid}/contract/payments/plan`, { stages: [{ kind: 'interim', pct: 30 }] })).status, 200);
    assert.equal((await x.contract()).plan_over_pct, 10, 'the screen reads it from the view');
    const r = await sign(x);
    assert.equal(r.status, 400);
    assert.equal(r.data.error, 'Авансът и междинните плащания надхвърлят 100 % от договорната стойност с 10 % — намалете междинните плащания.');
    assert.equal(t.db.prepare("SELECT status FROM contracts WHERE id = ?").get(x.cid).status, 'approved', 'nothing signed');
  } finally { await t.stop(); }
});

test('the final is the rest in percent too: a signed plan adds up to 100 %, so Accounting can correct its amounts', async () => {
  for (const [name, f] of [['server', planOf], ['screen', screenPlanOf]]) {
    const p = f([{ id: 1, kind: 'interim', seq: 1, pct: null, amount: 100.13 }], { total: 6200, advancePct: 10 });
    assert.deepEqual(p.stages.map(s => s.pct), [10, 1.62, 88.38], name);
    assert.deepEqual(p.stages.map(s => s.net), [620, 100.13, 5479.87], `${name}: the money is unchanged`);
  }
  const t = await start();
  try {
    const x = await draft(t, { advance_pct: 10 });
    assert.equal((await x.a.put(`/api/projects/${x.pid}/contract/payments/plan`, { stages: [{ kind: 'interim', amount: 100.13 }] })).status, 200);
    assert.equal((await sign(x)).status, 200);
    const rows = t.db.prepare('SELECT kind, pct, amount FROM contract_payments WHERE contract_id = ? ORDER BY id').all(x.cid);
    assert.equal(Math.round(rows.reduce((s, r) => s + r.pct, 0) * 100) / 100, 100, JSON.stringify(rows));
    // the screen's check of Accounting's correction (the interim lowered by 10, the final settled) passes
    assert.equal(planError(rows.map(r => ({ pct: String(r.pct) })), true), null);
  } finally { await t.stop(); }
});

test('the over warning names the currency of the settings, and signing refuses with the same words', async () => {
  assert.equal(overText(620, 'BGN'), 'Авансът и междинните плащания надхвърлят договорната стойност с 620,00 BGN без ДДС — намалете междинните плащания.');
  const t = await start();
  try {
    const x = await draft(t, { advance_pct: 80 });
    assert.equal((await x.a.put(`/api/projects/${x.pid}/contract/payments/plan`, { stages: [{ kind: 'interim', amount: 1860 }] })).status, 200);
    const r = await sign(x);
    assert.equal(r.status, 400);
    assert.equal(r.data.error, overText(620, 'EUR'));
  } finally { await t.stop(); }
});

test('an annex may not invert the montage window the contract form refuses to invert — at confirming and at approval', async () => {
  const t = await start();
  try {
    const setup = async () => {
      const x = await draft(t, { advance_pct: 50 });
      assert.equal((await sign(x)).status, 200);
      const pf = t.db.prepare("SELECT id FROM proformas WHERE project_id = ? AND kind = 'advance'").get(x.pid).id;
      await x.a.post(`/api/proformas/${pf}/sent`, { sent_at: '2026-12-01' });
      await x.a.post(`/api/proformas/${pf}/paid`, { paid_at: '2026-12-03' }); t.sync();   // Ден 0: the window has dates
      const up = await upload(t, x.pid, await docx('АНЕКС №1. Срокът за производство и доставка става 60 работни дни.'), A(x.cid));
      assert.equal(up.status, 200);
      const pin = async () => { const v = await x.contract(); return x.a.put(`/api/projects/${x.pid}/contract/terms/install_end`, { value: v.terms.install_end.value, reason: 'клиентът поиска' }); };
      return { ...x, doc: up.data.id, pin };
    };
    // the end pinned by hand, then the annex moves the start 40 working days past it: refused at confirming, as the form does
    const x = await setup();
    assert.equal((await x.pin()).status, 200);
    const v = await x.contract();
    assert.match((await x.a.patch(`/api/projects/${x.pid}/contract`, { prod_delivery_days: 60, row_version: v.row_version })).data.error, /Крайният срок е преди началото на монтажа/);
    const r = await x.a.post(`/api/projects/${x.pid}/annexes/${x.doc}/apply`, { rows: { prod_delivery_days: 60 }, version: 1 });
    assert.equal(r.status, 400);
    assert.match(r.data.error, /Крайният срок е преди началото на монтажа/);
    assert.equal(t.db.prepare("SELECT COUNT(*) n FROM amendments WHERE project_id = ?").get(x.pid).n, 0);
    assert.equal((await x.contract()).prod_delivery_days, 20, 'the probe left nothing behind');
    // confirmed while the window held; the end pinned before the approval: the approval refuses, nothing changes
    const y = await setup();
    const ap = await y.a.post(`/api/projects/${y.pid}/annexes/${y.doc}/apply`, { rows: { prod_delivery_days: 60 }, version: 1 });
    assert.equal(ap.status, 200);
    assert.equal((await y.pin()).status, 200);
    const ok = await y.a.post(`/api/annex-terms/${ap.data.id}/approve`, {});
    assert.equal(ok.status, 400);
    assert.match(ok.data.error, /Крайният срок е преди началото на монтажа/);
    assert.equal((await y.contract()).prod_delivery_days, 20);
    assert.equal(t.db.prepare('SELECT status FROM amendments WHERE id = ?').get(ap.data.id).status, 'pending');
  } finally { await t.stop(); }
});

test('the annex window sends every decided row; the server, reading the contract as it is, keeps what changes', async () => {
  // the page loaded „Сега“ 19; a colleague changed it to 25 since; the annex says 19 — the row is sent, not dropped
  const stale = { install_days: 19, prod_delivery_days: 20 };
  assert.deepEqual(reviewChanges([{ id: 1, field: 'install_days', value: '19', text: null, read: true }, { id: 2, field: 'prod_delivery_days', value: '30', text: null, read: true }], stale, 6200),
    { out: { install_days: 19, prod_delivery_days: 30 } });
  const t = await start();
  try {
    const x = await draft(t, { advance_pct: 50 });
    assert.equal((await sign(x)).status, 200);
    const v = await x.contract();
    assert.equal((await x.a.patch(`/api/projects/${x.pid}/contract`, { install_days: 25, row_version: v.row_version })).status, 200);
    const up = await upload(t, x.pid, await docx('АНЕКС №1. Срокът за монтаж става 19 работни дни, а срокът за производство и доставка – 30 работни дни.'), A(x.cid));
    const r = await x.a.post(`/api/projects/${x.pid}/annexes/${up.data.id}/apply`, { rows: { install_days: 19, prod_delivery_days: 30 }, version: 1 });
    assert.equal(r.status, 200);
    const ch = JSON.parse(t.db.prepare('SELECT changes FROM amendments WHERE id = ?').get(r.data.id).changes);
    assert.deepEqual([ch.install_days, ch.prod_delivery_days], [{ old: 25, new: 19 }, { old: 20, new: 30 }]);
    // a row equal to the contract as it is changes nothing — the server says so
    const up2 = await upload(t, x.pid, await docx('АНЕКС №2. Срокът за монтаж става 25 работни дни.'), { ...A(x.cid), title: 'Анекс №2' }, 'aneks-2.docx');
    assert.equal((await x.a.post(`/api/annex-terms/${r.data.id}/approve`, {})).status, 200);
    const same = await x.a.post(`/api/projects/${x.pid}/annexes/${up2.data.id}/apply`, { rows: { install_days: 19 }, version: 1 });
    assert.equal(same.status, 400);
    assert.match(same.data.error, /Няма промяна/);
  } finally { await t.stop(); }
});

// Дизайн „График до подписа и четец на анекси“ (10.12.2026), част 1: before signing the payment plan keeps only what a
// person decided — the advance % (the contract's clause), each interim as the % or the amount that was typed, and the final
// as the rest. Every amount is worked out from the one plan value whenever the plan is read, and written once, at signing.
// The plan used to store amounts and move them after the value (planFollows); the database never knew which number a person
// typed, and the third review (wzgf4q0yv) found the class: a held extra-work line removed raised the plan (#1), an advance
// cleared and set again came off the final twice (#2), the annex check and the approval split on different values (#4), and
// an interim's percent stopped following the value (#5).
import test from 'node:test';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import { start, seedOffer } from './helpers.mjs';
import { stageNet } from '../server/payments.js';

const r2 = x => Math.round(x * 100) / 100;
async function draft(t) {
  const a = t.admin, s = await seedOffer(t); await a.post(`/api/offers/${s.offer.id}/confirm`); t.sync();
  const pid = t.db.prepare('SELECT MAX(id) i FROM projects').get().i, cid = t.db.prepare('SELECT id FROM contracts WHERE project_id = ?').get(pid).id;
  const c0 = (await a.get(`/api/projects/${pid}/contract`)).data;
  assert.equal((await a.patch(`/api/projects/${pid}/contract`, { prod_delivery_days: 20, internal_prod_days: 17, install_days: 19, final_payment_days: 14, row_version: c0.row_version })).status, 200);
  const lines = () => r2(t.db.prepare('SELECT COALESCE(SUM(qty * unit_price), 0) v FROM project_lines WHERE project_id = ? AND removed = 0').get(pid).v);
  return { a, pid, cid, lines };
}
// the plan as the contract screen gets it: the written stages and the stages not written yet, each with its money
const view = async (x) => {
  const d = (await x.a.get(`/api/projects/${x.pid}/contract`)).data;
  const all = [...d.payments, ...(d.plan_virtual || [])].sort((p, q) => ({ advance: 1, interim: 2, final: 3 }[p.kind] - { advance: 1, interim: 2, final: 3 }[q.kind]) || p.seq - q.seq);
  return { d, rows: all.map(m => ({ kind: m.kind, seq: m.seq, pct: m.pct, net: m.net, by: m.typed_by ?? null })) };
};
const stored = (t, cid) => t.db.prepare('SELECT kind, seq, pct, amount, gross FROM contract_payments WHERE contract_id = ? ORDER BY kind, seq').all(cid).map(r => ({ ...r }));
const sum = rows => r2(rows.reduce((s, m) => s + (m.net ?? m.amount ?? 0), 0));
const changedEvents = (t, after) => t.db.prepare("SELECT COUNT(*) n FROM events WHERE id > ? AND type = 'contract_payment.changed'").get(after).n;
const lastEvent = t => t.db.prepare('SELECT COALESCE(MAX(id), 0) i FROM events').get().i;

test('before signing the plan stores the decisions and works every amount out from the value; signing writes what was shown', async () => {
  const t = await start();
  try {
    const x = await draft(t), L = x.lines();
    // the advance by %, the first interim by %, a second interim by amount; the final is not typed
    let r = await x.a.put(`/api/projects/${x.pid}/contract/payments/plan`, { stages: [{ kind: 'advance', pct: 30 }, { kind: 'interim', pct: 30 }] });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    r = await x.a.put(`/api/projects/${x.pid}/contract/payments/plan`, { stages: [{ kind: 'interim', amount: 500 }] });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    // stored: the decisions only — no advance amount, the interims as typed, nothing for the final
    const s = stored(t, x.cid);
    assert.deepEqual(s.filter(m => m.kind === 'interim').map(m => [m.pct, m.amount]), [[30, null], [null, 500]], 'each interim keeps only what was typed');
    for (const m of s.filter(m => m.kind !== 'interim')) assert.deepEqual([m.pct, m.amount, m.gross], [null, null, null], `${m.kind}: no money stored before signing`);
    // read: every amount from the value
    let v = await view(x);
    assert.deepEqual(v.rows, [
      { kind: 'advance', seq: 1, pct: 30, net: stageNet(L, 30), by: 'clause' },
      { kind: 'interim', seq: 1, pct: 30, net: stageNet(L, 30), by: 'pct' },
      { kind: 'interim', seq: 2, pct: r2(500 / L * 100), net: 500, by: 'amount' },
      { kind: 'final', seq: 1, pct: r2((L - 2 * stageNet(L, 30) - 500) / L * 100), net: r2(L - 2 * stageNet(L, 30) - 500), by: 'rest' },
    ]);
    assert.equal(sum(v.rows), L, 'the plan adds up to the value');
    // the value moves while the contract waits for approval: nothing is rewritten, the read follows it
    assert.equal((await x.a.post(`/api/projects/${x.pid}/contract/submit`, {})).status, 200);
    const line = t.db.prepare('SELECT * FROM project_lines WHERE project_id = ? ORDER BY sort, id LIMIT 1').get(x.pid);
    const cr = (await x.a.post('/api/change-requests', { entity_type: 'project_line', entity_id: line.id, kind: 'edit', payload: { qty: line.qty + 10 }, reason: 'Замерване на място' })).data;
    const ev = lastEvent(t);
    assert.equal((await x.a.post(`/api/change-requests/${cr.id}/decide`, { decision: 'approve' })).status, 200);
    const L2 = x.lines();
    assert.ok(L2 > L);
    assert.equal(changedEvents(t, ev), 0, 'no stage is rewritten when the value moves');
    assert.deepEqual(stored(t, x.cid), s, 'the stored decisions did not move');
    v = await view(x);
    assert.deepEqual(v.rows.map(m => m.net), [stageNet(L2, 30), stageNet(L2, 30), 500, r2(L2 - 2 * stageNet(L2, 30) - 500)], 'the % stages follow the value, the amount stays, the final is the rest');
    assert.equal(r2(v.rows.reduce((p, m) => p + m.pct, 0)), 100, 'the percents still add up to 100 (#5: they summed to 102.24)');
    // signing writes exactly what the screen showed
    assert.equal((await x.a.post(`/api/projects/${x.pid}/contract/approve`, {})).status, 200);
    const shown = (await view(x)).rows;
    r = await x.a.post(`/api/projects/${x.pid}/contract/sign`, { signed_on: '2026-12-01' });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    const signed = stored(t, x.cid);
    assert.deepEqual(signed.sort((p, q) => ({ advance: 1, interim: 2, final: 3 }[p.kind] - { advance: 1, interim: 2, final: 3 }[q.kind]) || p.seq - q.seq).map(m => [m.kind, m.seq, m.pct, m.amount]),
      shown.map(m => [m.kind, m.seq, m.pct, m.net]), 'signing wrote the plan the screen showed');
    assert.equal(r2(signed.reduce((p, m) => p + m.gross, 0)), r2(L2 * 1.2), 'the gross parts add up to the gross value');
  } finally { await t.stop(); }
});

test('an advance cleared and set again leaves the plan exactly as it was (#2: the final lost the advance twice)', async () => {
  const t = await start();
  try {
    const x = await draft(t);
    assert.equal((await x.a.put(`/api/projects/${x.pid}/contract/payments/plan`, { stages: [{ kind: 'advance', pct: 30 }, { kind: 'interim', pct: 30 }] })).status, 200);
    const first = (await view(x)).rows, L = x.lines();
    assert.equal(first.find(m => m.kind === 'final')?.net, r2(L - 2 * stageNet(L, 30)), 'the final shows as the rest before it is written');
    for (const advance_pct of [null, 30]) {
      const rv = (await x.a.get(`/api/projects/${x.pid}/contract`)).data.row_version;
      assert.equal((await x.a.patch(`/api/projects/${x.pid}/contract`, { advance_pct, row_version: rv })).status, 200, String(advance_pct));
    }
    assert.deepEqual((await view(x)).rows, first);
    assert.equal((await x.a.post(`/api/projects/${x.pid}/contract/submit`, {})).status, 200);
    assert.equal((await x.a.post(`/api/projects/${x.pid}/contract/approve`, {})).status, 200);
    const r = await x.a.post(`/api/projects/${x.pid}/contract/sign`, { signed_on: '2026-12-01' });
    assert.equal(r.status, 200, JSON.stringify(r.data));
  } finally { await t.stop(); }
});

test('before signing a stage takes one decision: the advance its %, an interim its % or its amount, the final nothing', async () => {
  const t = await start();
  try {
    const x = await draft(t), put = stages => x.a.put(`/api/projects/${x.pid}/contract/payments/plan`, { stages });
    let r = await put([{ kind: 'advance', amount: 1000 }]);
    assert.equal(r.status, 400); assert.match(r.data.error, /Авансът се договаря като процент/);
    r = await put([{ kind: 'final', pct: 20 }]);
    assert.equal(r.status, 400); assert.match(r.data.error, /Окончателното плащане е остатъкът/);
    r = await put([{ kind: 'interim', pct: 30, amount: 900 }]);
    assert.equal(r.status, 400); assert.match(r.data.error, /или процент, или сума/);
    assert.equal(t.db.prepare('SELECT COUNT(*) n FROM contract_payments WHERE contract_id = ?').get(x.cid).n, 0, 'a refused save writes nothing');
    // the final keeps its note and due date
    r = await put([{ kind: 'final', note: 'след приемо-предавателен протокол' }, { kind: 'interim', pct: 30 }]);
    assert.equal(r.status, 200, JSON.stringify(r.data));
    // an interim typed by %, then retyped by amount: the % goes, the amount stays
    const id = t.db.prepare("SELECT id FROM contract_payments WHERE contract_id = ? AND kind = 'interim'").get(x.cid).id;
    assert.equal((await put([{ id, amount: 700 }])).status, 200);
    assert.deepEqual({ ...t.db.prepare('SELECT pct, amount FROM contract_payments WHERE id = ?').get(id) }, { pct: null, amount: 700 });
    // the stages exceed the value: the read says so, signing refuses
    const L = x.lines();
    assert.equal((await put([{ kind: 'advance', pct: 50 }, { id, amount: r2(L * 0.6) }])).status, 200);
    const v = await view(x);
    assert.equal(v.d.plan_over, r2(stageNet(L, 50) + r2(L * 0.6) - L), 'the screen is told by how much the stages exceed the value');
    assert.equal((await x.a.post(`/api/projects/${x.pid}/contract/submit`, {})).status, 200);
    assert.equal((await x.a.post(`/api/projects/${x.pid}/contract/approve`, {})).status, 200);
    r = await x.a.post(`/api/projects/${x.pid}/contract/sign`, { signed_on: '2026-12-01' });
    assert.equal(r.status, 400); assert.match(r.data.error, /надхвърлят договорната стойност с 620,00 EUR без ДДС/);   // the screen's words (review wf_13b28655)
    assert.equal(t.db.prepare('SELECT status FROM contracts WHERE id = ?').get(x.cid).status, 'approved');
  } finally { await t.stop(); }
});

async function extraWork(t, pid) {   // 40 м × 10 = 400, two people from Contracts
  const tech = await t.mkUser('tech', 'technical'), c1 = await t.mkUser('dog1', 'contracts'), c2 = await t.mkUser('dog2', 'contracts');
  const r = await tech.post(`/api/projects/${pid}/schedule`, { name: 'Демонтаж на стара ограда', start_date: '2026-12-02', end_date: '2026-12-03', outside_contract: true, unit: 'м', qty: 40, unit_price: 10 });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const am = t.db.prepare("SELECT id FROM amendments WHERE project_id = ? AND kind = 'extra_work'").get(pid).id;
  for (const c of [c1, c2]) assert.equal((await c.post(`/api/amendments/${am}/approve`)).status, 200);
  t.sync();
}

test('extra work the approved version holds stays off the plan when its КС line is removed while its proforma stands (#1)', async () => {
  const t = await start();
  try {
    const x = await draft(t);
    assert.equal((await x.a.put(`/api/projects/${x.pid}/contract/payments/plan`, { stages: [{ kind: 'advance', pct: 30 }] })).status, 200);
    assert.equal((await x.a.post(`/api/projects/${x.pid}/contract/submit`, {})).status, 200);
    await extraWork(t, x.pid);
    assert.equal((await x.a.post(`/api/projects/${x.pid}/contract/approve`, {})).status, 200);
    const before = (await x.a.get(`/api/projects/${x.pid}/contract`)).data.plan_total;
    const lx = t.db.prepare('SELECT id FROM project_lines WHERE project_id = ? AND amendment_id IS NOT NULL').get(x.pid).id;
    const cr = (await x.a.post('/api/change-requests', { entity_type: 'project_line', entity_id: lx, kind: 'delete', reason: 'Отпада' })).data;
    assert.equal((await x.a.post(`/api/change-requests/${cr.id}/decide`, { decision: 'approve' })).status, 200);
    assert.equal(t.db.prepare("SELECT COUNT(*) n FROM proformas WHERE project_id = ? AND amendment_id IS NOT NULL AND status != 'cancelled'").get(x.pid).n, 1, 'its proforma still bills it');
    assert.equal((await x.a.get(`/api/projects/${x.pid}/contract`)).data.plan_total, before, 'the plan value did not take the billed work back');
    const r = await x.a.post(`/api/projects/${x.pid}/contract/sign`, { signed_on: '2026-12-01' });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r2(t.db.prepare('SELECT SUM(amount) s FROM contract_payments WHERE contract_id = ?').get(x.cid).s), before, 'the plan bills the contract once');
  } finally { await t.stop(); }
});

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

test('the annex check at „Потвърди и приложи“ splits the plan on the value the approval will split it on (#4)', async () => {
  const t = await start();
  try {
    const x = await draft(t);
    assert.equal((await x.a.put(`/api/projects/${x.pid}/contract/payments/plan`, { stages: [{ kind: 'advance', pct: 50 }] })).status, 200);
    for (const s of ['submit', 'approve']) assert.equal((await x.a.post(`/api/projects/${x.pid}/contract/${s}`, {})).status, 200, s);
    await extraWork(t, x.pid);   // after the approval: the signed version does not hold it, the annex version will
    assert.equal((await x.a.post(`/api/projects/${x.pid}/contract/sign`, { signed_on: '2026-12-01' })).status, 200); t.sync();
    const pf = t.db.prepare("SELECT id FROM proformas WHERE project_id = ? AND kind = 'advance'").get(x.pid).id;
    assert.equal((await x.a.post(`/api/proformas/${pf}/sent`, { sent_at: '2026-12-01' })).status, 200);
    assert.equal((await x.a.post(`/api/proformas/${pf}/paid`, { paid_at: '2026-12-03' })).status, 200); t.sync();
    const paidNet = t.db.prepare("SELECT amount FROM contract_payments WHERE contract_id = ? AND kind = 'advance'").get(x.cid).amount;
    // a value above the paid advance by less than the extra work: the approval's plan value (value − extra work) is below
    // the money booked, so the approval must refuse — and so must the check before it, not let it through to fail later
    const value = r2(paidNet + 200);
    const up = await upload(t, x.pid, await docx(`АНЕКС №1. Общата стойност на договора става ${value.toFixed(2).replace('.', ',')} евро без ДДС.`),
      { title: 'Анекс №1', category: 'annex', section: 'A', entity_type: 'contract', entity_id: x.cid });
    assert.equal(up.status, 200, JSON.stringify(up.data));
    const ap = await x.a.post(`/api/projects/${x.pid}/annexes/${up.data.id}/apply`, { rows: { total_net: value } });
    assert.equal(ap.status, 400, JSON.stringify(ap.data));
    assert.match(ap.data.error, /под вече платеното/);
    assert.equal(t.db.prepare("SELECT COUNT(*) n FROM amendments WHERE kind = 'annex_terms'").get().n, 0, 'nothing waits for an approval that could only fail');
  } finally { await t.stop(); }
});

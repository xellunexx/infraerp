// Добавка към „Договорът в екрана“ (10.12.2026), част 3 т.1: an annex never re-splits a stage the client has paid.
// The approval took „booked“ to mean „a ledger row names the stage“. Accounting's ordinary path, „Плащане по проформа“,
// books the money on the proforma and leaves the stage unnamed. The payment plan counts that money for the stage, but the
// approval did not: it re-split the paid advance (3100 → 3410, „частично“), Ден 0 vanished and every contract date went empty.
// One reader decides what a stage received: milestones().
import test from 'node:test';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import { start, seedOffer } from './helpers.mjs';
import { changes } from '../server/human.js';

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
    const asked = t.db.prepare("SELECT title FROM notifications WHERE event_id = (SELECT id FROM events WHERE type = 'amendment.requested' AND entity_id = ?)").all(am).map(n => n.title);
    assert.ok(asked.length && asked.every(x => /^Анекс за одобрение/.test(x)), `a terms annex is not called extra work: ${asked}`);
    assert.equal((await a.post(`/api/annex-terms/${am}/approve`, {})).status, 200); t.sync();
    assert.equal(await queue(), 0, 'decided: out of the queue');
    assert.equal(t.db.prepare("SELECT approval_status s FROM events WHERE type = 'amendment.requested' AND entity_id = ?").get(am).s, 'approved');
  } finally { await t.stop(); }
});

// част 3 т.3: a confirmed annex is closed. The file's proposal stayed „proposed“ for good: the card kept „предлага промени“,
// Section А kept „прегледай и приложи“, and the same file could be applied again as a second pending annex.
test('confirming an annex closes its proposal; one annex waits at a time and a file is applied once', async () => {
  const t = await start();
  try {
    const a = t.admin, s = await seedOffer(t); await a.post(`/api/offers/${s.offer.id}/confirm`); t.sync();
    const pid = t.db.prepare('SELECT MAX(id) i FROM projects').get().i, cid = t.db.prepare('SELECT id FROM contracts WHERE project_id = ?').get(pid).id;
    const c0 = (await a.get(`/api/projects/${pid}/contract`)).data;
    assert.equal((await a.patch(`/api/projects/${pid}/contract`, { advance_pct: 50, prod_delivery_days: 20, internal_prod_days: 17, install_days: 19, final_payment_days: 14, row_version: c0.row_version })).status, 200);
    for (const x of ['submit', 'approve']) assert.equal((await a.post(`/api/projects/${pid}/contract/${x}`, {})).status, 200, x);
    assert.equal((await a.post(`/api/projects/${pid}/contract/sign`, { signed_on: '2026-12-01' })).status, 200); t.sync();
    const up = await upload(t, pid, await docx('АНЕКС №1. Срокът за монтаж се променя на 25 работни дни.'), { title: 'Анекс №1', category: 'annex', section: 'A', entity_type: 'contract', entity_id: cid });
    const up2 = await upload(t, pid, await docx('АНЕКС №2. Срокът за монтаж се променя на 30 работни дни.'), { title: 'Анекс №2', category: 'annex', section: 'A', entity_type: 'contract', entity_id: cid }, 'aneks-2.docx');
    const pending = async () => (await a.get(`/api/projects/${pid}/documents`)).data.find(d => d.id === up.data.id).annex_terms_pending;
    assert.equal(await pending(), 1);
    assert.equal((await a.post(`/api/projects/${pid}/annexes/${up.data.id}/apply`, { rows: { install_days: 25 } })).status, 200);
    assert.equal(await pending(), 0, 'the proposal is closed by the confirm');
    assert.equal(t.db.prepare("SELECT status FROM document_facts WHERE document_id = ? AND fact = 'annex_terms'").get(up.data.id).status, 'confirmed');
    const again = await a.post(`/api/projects/${pid}/annexes/${up.data.id}/apply`, { rows: { install_days: 26 } });
    assert.equal(again.status, 400, 'the same file is not applied twice');
    const other = await a.post(`/api/projects/${pid}/annexes/${up2.data.id}/apply`, { rows: { install_days: 30 } });
    assert.equal(other.status, 400, 'a second annex waits until the first is decided');
    assert.match(other.data.error, /ANX-\d+/);
    assert.equal(t.db.prepare("SELECT COUNT(*) n FROM amendments WHERE kind = 'annex_terms'").get().n, 1);
    const am = t.db.prepare("SELECT id FROM amendments WHERE kind = 'annex_terms'").get().id;
    assert.equal((await a.post(`/api/annex-terms/${am}/approve`, {})).status, 200);
    assert.equal((await a.post(`/api/projects/${pid}/annexes/${up.data.id}/apply`, { rows: { install_days: 26 } })).status, 400, 'still applied once after the approval');
    assert.equal((await a.post(`/api/projects/${pid}/annexes/${up2.data.id}/apply`, { rows: { install_days: 30 } })).status, 200, 'the next annex goes once the first is decided');
  } finally { await t.stop(); }
});

// част 3 т.4: the reader gives each „N работни дни“ the term of its own sentence. It took any keyword within ±100 characters,
// монтаж first, so in „…производство и доставка … 24 работни дни. 2. … монтаж … 25 работни дни.“ both numbers read as montage.
test('an annex with the production and the montage term in adjacent sentences proposes both', async () => {
  const t = await start();
  try {
    const a = t.admin, s = await seedOffer(t); await a.post(`/api/offers/${s.offer.id}/confirm`); t.sync();
    const pid = t.db.prepare('SELECT MAX(id) i FROM projects').get().i, cid = t.db.prepare('SELECT id FROM contracts WHERE project_id = ?').get(pid).id;
    const read = async (text, name) => {
      const up = await upload(t, pid, await docx(text), { title: name, category: 'annex', section: 'A', entity_type: 'contract', entity_id: cid }, `${name}.docx`);
      assert.equal(up.status, 200, JSON.stringify(up.data));
      const { _src = {}, _open, ...terms } = JSON.parse(t.db.prepare("SELECT value FROM document_facts WHERE document_id = ? AND fact = 'annex_terms'").get(up.data.id).value);
      assert.deepEqual(Object.keys(_src).sort(), Object.keys(terms).sort(), 'each proposed term carries the words it was read from');
      return _open ? { ...terms, _open: _open.map(o => o.days ?? `€${o.money}`) } : terms;
    };
    assert.deepEqual(await read('АНЕКС №1. 1. Срокът за производство и доставка се променя на 24 работни дни. 2. Срокът за монтаж се променя на 25 работни дни. 3. Общата стойност на договора става 6 820,00 евро без ДДС.', 'a1'),
      { prod_delivery_days: 24, install_days: 25, total_net: 6820 });
    // Вариант А „познати форми“ (10.12.2026): „се удължава на 25“ and a number before its term are no known form — open
    assert.deepEqual(await read('АНЕКС №2. Срокът за монтаж се удължава на 25 работни дни. Срокът за производство и доставка става 30 работни дни.', 'a2'),
      { prod_delivery_days: 30, _open: [25] });
    assert.deepEqual(await read('АНЕКС №3. Страните се споразумяха, че 18 работни дни е новият срок за монтаж.', 'a3'), { _open: [18] }, 'not a known form: open, not guessed');
  } finally { await t.stop(); }
});

// част 3 т.5: the approval says what moved. The pinned dates were announced with the new date on both sides (the „before“
// was the formula already recomputed with the annex days), the value change and the new stage amounts were never announced,
// and the days notice ended in a raw „by_amendment: 1“.
test('the approval announces the old and new value, each re-split stage and each moved date', async () => {
  const t = await start();
  try {
    const a = t.admin, s = await seedOffer(t); await a.post(`/api/offers/${s.offer.id}/confirm`); t.sync();
    const pid = t.db.prepare('SELECT MAX(id) i FROM projects').get().i, cid = t.db.prepare('SELECT id FROM contracts WHERE project_id = ?').get(pid).id;
    const c0 = (await a.get(`/api/projects/${pid}/contract`)).data;
    assert.equal((await a.patch(`/api/projects/${pid}/contract`, { advance_pct: 50, prod_delivery_days: 20, internal_prod_days: 17, install_days: 19, final_payment_days: 14, row_version: c0.row_version })).status, 200);
    for (const x of ['submit', 'approve']) assert.equal((await a.post(`/api/projects/${pid}/contract/${x}`, {})).status, 200, x);
    assert.equal((await a.post(`/api/projects/${pid}/contract/sign`, { signed_on: '2026-12-01' })).status, 200); t.sync();
    const pf = t.db.prepare("SELECT id FROM proformas WHERE project_id = ? AND kind = 'advance'").get(pid).id;
    assert.equal((await a.post(`/api/proformas/${pf}/sent`, { sent_at: '2026-12-01' })).status, 200);
    assert.equal((await a.post(`/api/proformas/${pf}/paid`, { paid_at: '2026-12-03' })).status, 200); t.sync();
    const before = (await a.get(`/api/projects/${pid}/contract`)).data;
    const oldTotal = before.versions.find(v => v.version === before.active_version).total_value, next = Math.round(oldTotal * 1.1 * 100) / 100;
    const oldEnd = before.terms.install_end.value, oldStages = Object.fromEntries(before.payments.map(m => [m.id, m.net]));
    const evA = t.db.prepare('SELECT MAX(id) m FROM events').get().m;   // the annex flow starts here (the request included)
    const up = await upload(t, pid, await docx(`АНЕКС №1. Срокът за монтаж се променя на 25 работни дни. Общата стойност на договора става ${String(next).replace('.', ',')} евро без ДДС.`),
      { title: 'Анекс №1', category: 'annex', section: 'A', entity_type: 'contract', entity_id: cid });
    assert.equal((await a.post(`/api/projects/${pid}/annexes/${up.data.id}/apply`, { rows: { install_days: 25, total_net: next } })).status, 200);
    const am = t.db.prepare("SELECT id, code FROM amendments WHERE kind = 'annex_terms'").get();
    const ev0 = t.db.prepare('SELECT MAX(id) m FROM events').get().m;
    assert.equal((await a.post(`/api/annex-terms/${am.id}/approve`, {})).status, 200); t.sync();
    const evs = t.db.prepare('SELECT type, prev_value, new_value FROM events WHERE id > ? ORDER BY id').all(ev0).map(e => ({ type: e.type, prev: JSON.parse(e.prev_value || 'null'), next: JSON.parse(e.new_value || 'null') }));

    const value = evs.find(e => e.type === 'contract.updated' && e.next?.total_value != null);
    assert.ok(value, 'the value change is an event');
    assert.deepEqual([value.prev.total_value, value.next.total_value, value.next.annex], [oldTotal, next, am.code]);
    const stages = evs.filter(e => e.type === 'contract_payment.changed');
    const open = before.payments.filter(m => m.kind !== 'advance');
    assert.equal(stages.length, open.length, 'one notice per re-split stage');
    for (const e of stages) assert.ok(e.prev.amount !== e.next.amount && Object.values(oldStages).includes(e.prev.amount), 'old and new amount');
    const pin = evs.find(e => e.type === 'contract.updated' && e.next?.install_end);
    assert.ok(pin, 'the moved montage end is announced');
    assert.equal(pin.prev.install_end, oldEnd, 'with the date it had before the annex');
    assert.notEqual(pin.next.install_end, oldEnd);
    const bodies = t.db.prepare('SELECT body FROM notifications WHERE event_id IN (SELECT id FROM events WHERE id > ?)').all(ev0).map(n => n.body || '');
    // review 10.12.2026 (#30): every field a notice or the timeline shows has its Bulgarian name — no raw key of any kind
    // (install_end, seq, approver, …), across every event of the flow, the request included
    const RAW = /(?:^|[\s·;(])[a-z][a-z_]*: /;
    const all = t.db.prepare('SELECT type, prev_value, new_value FROM events WHERE id > ?').all(evA);
    const raw = all.flatMap(e => changes(t.db, e.prev_value, e.new_value).filter(x => RAW.test(x)).map(x => `${e.type}: ${x}`));
    assert.deepEqual(raw, [], 'raw keys in the timeline');
    assert.deepEqual(t.db.prepare('SELECT body FROM notifications WHERE event_id > ?').all(evA).map(n => n.body || '').filter(b => RAW.test(b)), [], 'raw keys in the notices');
    assert.ok(stages.every(e => e.next.stage), 'each re-split stage notice names its stage');
    assert.ok(bodies.some(b => b.includes(am.code)), 'the notices name the annex');
  } finally { await t.stop(); }
});

// част 1 т.9 (the part that needs no decision): a version is written with its agreed value by the one writer, and its record
// says both numbers — the КС lines and the agreed value. The annex version stored the line sum in its snapshot and was then
// patched, so the history window showed 6 200 for a 6 820 version.
test('a value annex writes its version with the agreed value and the line sum side by side', async () => {
  const t = await start();
  try {
    const a = t.admin, s = await seedOffer(t); await a.post(`/api/offers/${s.offer.id}/confirm`); t.sync();
    const pid = t.db.prepare('SELECT MAX(id) i FROM projects').get().i, cid = t.db.prepare('SELECT id FROM contracts WHERE project_id = ?').get(pid).id;
    const c0 = (await a.get(`/api/projects/${pid}/contract`)).data;
    assert.equal((await a.patch(`/api/projects/${pid}/contract`, { advance_pct: 50, prod_delivery_days: 20, internal_prod_days: 17, install_days: 19, final_payment_days: 14, row_version: c0.row_version })).status, 200);
    for (const x of ['submit', 'approve']) assert.equal((await a.post(`/api/projects/${pid}/contract/${x}`, {})).status, 200, x);
    assert.equal((await a.post(`/api/projects/${pid}/contract/sign`, { signed_on: '2026-12-01' })).status, 200); t.sync();
    const lines = (await a.get(`/api/projects/${pid}/contract`)).data.total;
    const up = await upload(t, pid, await docx('АНЕКС №1. Общата стойност на договора става 6 820,00 евро без ДДС.'), { title: 'Анекс №1', category: 'annex', section: 'A', entity_type: 'contract', entity_id: cid });
    assert.equal((await a.post(`/api/projects/${pid}/annexes/${up.data.id}/apply`, { rows: { total_net: 6820 } })).status, 200);
    const am = t.db.prepare("SELECT id FROM amendments WHERE kind = 'annex_terms'").get().id;
    assert.equal((await a.post(`/api/annex-terms/${am}/approve`, {})).status, 200);
    const d = (await a.get(`/api/projects/${pid}/contract`)).data;
    const v = await a.get(`/api/contract-versions/${d.versions.find(x => x.version === d.active_version).id}`);
    assert.equal(v.data.total_value, 6820);
    assert.equal(v.data.snapshot.agreed_total, 6820, 'the record carries the agreed value');
    assert.equal(v.data.snapshot.total, lines, 'and the КС line sum beside it');
  } finally { await t.stop(); }
});

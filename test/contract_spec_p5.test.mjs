// Пакет 5б (11.12.2026): остатъкът от „Техническо задание — Договор и Финанси“ след финалната проверка.
// Решения 19–25 в ДИЗАЙН-ТРИТЕ-ДОКУМЕНТА-2026-12-11.md.
import test from 'node:test';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import { start, seedOffer, calendarDays } from './helpers.mjs';
import { uploadFile } from './helpers_signed_doc.mjs';
import { ensureWorkingDaysUnsigned } from '../server/domain.js';
import { isWorkday, addWorkdays } from '../server/calc.js';

async function signedCase(t) {
  const a = t.admin, s = await seedOffer(t);
  await a.post(`/api/offers/${s.offer.id}/confirm`); t.sync();
  const pid = t.db.prepare('SELECT MAX(id) i FROM projects').get().i;
  assert.equal((await a.patch(`/api/projects/${pid}/contract`, { subject_kind: 'supply_install', prod_delivery_days: 20, internal_prod_days: 17, install_days: 19, final_payment_days: 14 })).status, 200);
  for (const x of ['submit', 'approve']) assert.equal((await a.post(`/api/projects/${pid}/contract/${x}`, { advance_pct: 50 })).status, 200, x);
  assert.equal((await a.post(`/api/projects/${pid}/contract/sign`, { signed_on: '2026-11-28' })).status, 200); t.sync();
  const advPf = t.db.prepare("SELECT id FROM proformas WHERE project_id = ? AND kind = 'advance'").get(pid).id;
  assert.equal((await a.post(`/api/proformas/${advPf}/sent`, { sent_at: '2026-11-28' })).status, 200);
  const adv = (await a.get(`/api/projects/${pid}/contract`)).data.payments.find(m => m.kind === 'advance');
  assert.equal((await a.post(`/api/projects/${pid}/payments`, { contract_payment_id: adv.id, amount: adv.gross, tx_date: '2026-12-01' })).status, 200);
  t.sync();
  return { s, pid, cid: t.db.prepare('SELECT id FROM contracts WHERE project_id = ?').get(pid).id };
}
const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const docx = async text => {
  const zip = new JSZip();
  zip.file('word/document.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t xml:space="preserve">${text}</w:t></w:r></w:p></w:body></w:document>`);
  return zip.generateAsync({ type: 'nodebuffer' });
};
const sched = (t, pid) => t.db.prepare('SELECT * FROM schedule_items WHERE project_id = ? AND start_date IS NOT NULL ORDER BY sort, id').all(pid);

test('C1-02 / decision 19: unsigned calendar-day contracts with no typed date count working days (once, in the history); one with dates is switched by a person before signing', async () => {
  const t = await start();
  try {
    const a = t.admin;
    const mk = async () => { const s = await seedOffer(t); await a.post(`/api/offers/${s.offer.id}/confirm`); t.sync(); return t.db.prepare('SELECT MAX(id) i FROM projects').get().i; };
    const p1 = await mk(), p2 = await mk(), p3 = await mk();
    // the way the live contracts were made before decision 1: calendar days; one approved without dates, one approved with
    // its typed montage window, one signed
    t.db.prepare("UPDATE contracts SET days_unit = 'calendar', status = 'approved' WHERE project_id = ?").run(p1);
    // p2 goes the real way: typed dates, sent, approved — version 1 states the calendar dates in Приложение №3
    t.db.prepare("UPDATE contracts SET days_unit = 'calendar' WHERE project_id = ?").run(p2);
    const d2 = (await a.get(`/api/projects/${p2}/contract`)).data;
    assert.equal((await a.patch(`/api/projects/${p2}/contract`, { install_start: '2027-03-01', install_deadline: '2027-03-20', delivery_deadline: '2027-02-26', row_version: d2.row_version })).status, 200);
    assert.equal((await a.post(`/api/projects/${p2}/contract/submit`, { advance_pct: 30 })).status, 200);
    assert.equal((await a.post(`/api/projects/${p2}/contract/approve`)).status, 200);
    const app3 = v => v.appendices.find(x => x.number === 3)?.body || '';
    assert.match(app3((await a.get(`/api/projects/${p2}/contract`)).data), /2027-03-01/);
    t.db.prepare("UPDATE contracts SET days_unit = 'calendar', status = 'signed', signed_on = '2026-11-01' WHERE project_id = ?").run(p3);
    t.db.prepare("DELETE FROM settings WHERE key = 'contracts_working_days_unsigned'").run();
    assert.equal(ensureWorkingDaysUnsigned(t.db), 1);
    const unit = pid => t.db.prepare('SELECT days_unit FROM contracts WHERE project_id = ?').get(pid).days_unit;
    assert.deepEqual([unit(p1), unit(p2), unit(p3)], ['working', 'calendar', 'calendar']);
    const h = t.db.prepare("SELECT after FROM audit_log WHERE entity_type = 'contract' AND module = 'sync' AND entity_id = (SELECT id FROM contracts WHERE project_id = ?)").get(p1);
    assert.match(h.after, /Решение 19/, 'the switch is in the history');
    // its text says so at once (review wf_406a3f68): Приложение №3 states working days
    assert.match(app3((await a.get(`/api/projects/${p1}/contract`)).data), /р\.д\./);
    assert.equal(ensureWorkingDaysUnsigned(t.db), null, 'it runs once');
    // the approved one with dates: a person moves it to working days (it was refused outside the draft); back is refused
    const c2 = (await a.get(`/api/projects/${p2}/contract`)).data;
    const sw = await a.patch(`/api/projects/${p2}/contract`, { days_unit: 'working', row_version: c2.row_version });
    assert.equal(sw.status, 200, JSON.stringify(sw.data));
    assert.equal(unit(p2), 'working');
    // the approved version is re-stated: a new version whose Приложение №3 counts working days, not the typed dates
    const v2 = (await a.get(`/api/projects/${p2}/contract`)).data;
    assert.equal(v2.active_version, 2);
    assert.match(app3(v2), /р\.д\./);
    assert.doesNotMatch(app3(v2), /2027-03-01/);
    assert.equal((await a.patch(`/api/projects/${p2}/contract`, { days_unit: 'calendar' })).status, 400);
    // the signed one stays as concluded
    assert.equal((await a.patch(`/api/projects/${p3}/contract`, { days_unit: 'working' })).status, 400);
  } finally { await t.stop(); }
});

test('C1-01 / C34-66 / C34-97: activities are laid in working days; a moved window carries the untouched ones by its working days, a hand-moved one stays; a plan past the montage end is said to Technical', async () => {
  const t = await start();
  try {
    const a = t.admin, { pid } = await signedCase(t);
    let rows = sched(t, pid);
    assert.ok(rows.length >= 2, 'the schedule is dated at Ден 0');
    for (const r of rows) assert.ok(isWorkday(r.start_date) && isWorkday(r.end_date), `${r.name}: ${r.start_date}–${r.end_date} on working days`);
    const c = (await a.get(`/api/projects/${pid}/contract`)).data;
    assert.equal(rows[0].start_date, c.terms.install_start.value);
    // the technician moves the first activity by hand
    const tech = await t.mkUser('tech1', 'technical');
    const r0 = rows[0], handStart = addWorkdays(r0.start_date, 2);   // inside the montage window
    assert.equal((await tech.patch(`/api/schedule-items/${r0.id}`, { start_date: handStart, end_date: handStart, row_version: r0.row_version })).status, 200);
    const before = sched(t, pid);
    // Ден 0 is set by hand 5 working days later: the window moves by 5 working days
    assert.equal((await a.put(`/api/projects/${pid}/contract/terms/base_date`, { value: '2026-12-08', reason: 'банката' })).status, 200); t.sync();
    const c2 = (await a.get(`/api/projects/${pid}/contract`)).data;
    const after = sched(t, pid);
    assert.equal(after[0].start_date, handStart, 'the hand-moved activity stays where it was put');
    assert.equal(after[0].baseline_start, c2.terms.install_start.value, 'its formula date follows the window');
    for (let i = 1; i < after.length; i++) {
      assert.ok(after[i].start_date > before[i].start_date, `${after[i].name} moved with the window`);
      assert.equal(after[i].start_date, after[i].baseline_start, 'the untouched activity keeps start = formula');
      assert.ok(isWorkday(after[i].start_date));
    }
    // one more event: the window did not move again — nothing doubles
    assert.equal((await a.patch(`/api/projects/${pid}/contract`, { special_terms: 'бележка' })).status, 200); t.sync();
    assert.deepEqual(sched(t, pid).map(r => r.start_date), after.map(r => r.start_date));
    // the montage term shrinks to 1 working day: the plan runs past it — Technical is told once, with the dates
    assert.equal((await a.patch(`/api/projects/${pid}/contract`, { install_days: 1 })).status, 200); t.sync();
    const n = t.db.prepare("SELECT body FROM notifications WHERE department = 'technical' AND title = 'Дейностите излизат след срока за монтаж'").all();
    assert.equal(n.length, 1, JSON.stringify(n));
    assert.match(n[0].body, /Линейният график свършва на \d\d\.\d\d\.\d{4}, а срокът за монтаж по договора е \d\d\.\d\d\.\d{4}/);
    assert.equal((await a.patch(`/api/projects/${pid}/contract`, { special_terms: 'още' })).status, 200); t.sync();
    assert.equal(t.db.prepare("SELECT COUNT(*) n FROM notifications WHERE title = 'Дейностите излизат след срока за монтаж'").get().n, 1, 'not twice');
  } finally { await t.stop(); }
});

test('C34-16 / decision 25: the invoice booked against a proforma is a document — it neither doubles the money received nor pays a stage by itself', async () => {
  const t = await start();
  try {
    const a = t.admin, { pid } = await signedCase(t);
    const { finance } = await import('../server/calc.js');
    const c = (await a.get(`/api/projects/${pid}/contract`)).data;
    const adv = c.payments.find(m => m.kind === 'advance'), fin = c.payments.find(m => m.kind === 'final');
    const advPf = t.db.prepare("SELECT id FROM proformas WHERE project_id = ? AND kind = 'advance'").get(pid).id;
    const received = finance(t.db, pid).payments_received;
    assert.ok(received > 0, 'the advance was paid by bank');
    // the invoice for the advance proforma, booked „Платено“ as the old form defaulted
    const inv = await a.post('/api/transactions', { project_id: pid, direction: 'in', tx_kind: 'client', category: 'Фактура', amount: adv.gross, status: 'paid', proforma_id: advPf, tx_date: '2026-12-02' });
    assert.equal(inv.status, 200, JSON.stringify(inv.data));  // see 409 below
    assert.equal(finance(t.db, pid).payments_received, received, '„Получена сума“ is not doubled by the invoice');
    assert.equal((await a.get(`/api/projects/${pid}/contract`)).data.payments.find(m => m.kind === 'advance').paid, adv.paid);
    // an invoice before the money: the stage is not paid by it
    const pf = await a.post('/api/proformas', { project_id: pid, kind: 'final', amount: fin.amount, issued_on: '2026-12-03' });
    assert.equal(pf.status, 200, JSON.stringify(pf.data));
    assert.equal((await a.post('/api/transactions', { project_id: pid, direction: 'in', tx_kind: 'client', category: 'Фактура', amount: fin.gross, status: 'paid', proforma_id: pf.data.id, tx_date: '2026-12-03' })).status, 200);
    const after = (await a.get(`/api/projects/${pid}/contract`)).data.payments.find(m => m.kind === 'final');
    assert.equal(after.paid, 0, 'no money came in');
    assert.equal(after.paid_at, null);
    assert.equal(finance(t.db, pid).payments_received, received);
  } finally { await t.stop(); }
});

test('C1-72/77 / decision 24: Accounting corrects a stage net and gross by hand; the formula value, who and when stay beside the cell', async () => {
  const t = await start();
  try {
    const a = t.admin, { pid } = await signedCase(t);
    let c = (await a.get(`/api/projects/${pid}/contract`)).data;
    const fin = c.payments.find(m => m.kind === 'final');
    const gross = Math.round((fin.gross + 0.01) * 100) / 100;
    // a cent of rounding on the client's document: the gross is typed
    const g = await a.put(`/api/projects/${pid}/contract/payments`, { id: fin.id, gross, reason: 'закръгляне по фактурата' });
    assert.equal(g.status, 200, JSON.stringify(g.data));
    let m = g.data.payments.find(x => x.id === fin.id);
    assert.equal(m.gross, gross);
    assert.equal(m.net, fin.net, 'the net stays');
    assert.equal(m.gross_trace.formula_value, fin.gross, 'по формула');
    assert.equal(m.gross_trace.reason, 'закръгляне по фактурата');
    assert.ok(m.gross_trace.by_name && m.gross_trace.at, 'ръчно от … на …');
    // the net corrected: its trace keeps the formula; the gross follows the new net by the VAT rule again
    const net = Math.round((fin.net - 0.02) * 100) / 100;
    m = (await a.put(`/api/projects/${pid}/contract/payments`, { id: fin.id, amount: net })).data.payments.find(x => x.id === fin.id);
    assert.equal(m.net, net);
    assert.equal(m.amount_trace.formula_value, fin.net);
    assert.equal(m.gross_trace, null, 'a new net carries its gross by the rule');
    // only Accounting corrects money; the gross is never below the net
    const ctr = await t.mkUser('ctr1', 'contracts');
    assert.equal((await ctr.put(`/api/projects/${pid}/contract/payments`, { id: fin.id, gross: m.gross + 1 })).status, 403);
    assert.equal((await a.put(`/api/projects/${pid}/contract/payments`, { id: fin.id, gross: net - 1 })).status, 400);
  } finally { await t.stop(); }
});

test('C34-91/95 / decision 21: an annex on a calendar-day contract writes its typed dates — the montage start moves with its length, a new length moves the end; the marker says „било“', async () => {
  const t = await start();
  try {
    const a = t.admin, s = await seedOffer(t);
    await a.post(`/api/offers/${s.offer.id}/confirm`); t.sync(); calendarDays(t);
    const pid = t.db.prepare('SELECT MAX(id) i FROM projects').get().i;
    const c0 = (await a.get(`/api/projects/${pid}/contract`)).data;
    assert.equal((await a.patch(`/api/projects/${pid}/contract`, { install_start: '2027-03-01', install_deadline: '2027-03-20', delivery_deadline: '2027-02-26', row_version: c0.row_version })).status, 200);
    await a.post(`/api/projects/${pid}/contract/submit`, { advance_pct: 50 });
    await a.post(`/api/projects/${pid}/contract/approve`);
    assert.equal((await a.post(`/api/projects/${pid}/contract/sign`, { signed_on: '2026-11-20' })).status, 200); t.sync();
    const cid = t.db.prepare('SELECT id FROM contracts WHERE project_id = ?').get(pid).id;
    const firstAct = () => t.db.prepare('SELECT start_date FROM schedule_items WHERE project_id = ? AND start_date IS NOT NULL ORDER BY sort, id LIMIT 1').get(pid)?.start_date;
    assert.equal(firstAct(), '2027-03-01');
    const annex = async (code, rows) => {
      const up = await uploadFile(t, pid, `aneks${code}.docx`, await docx(`АНЕКС №${code} към договора.`), DOCX, { title: `Анекс №${code}`, category: 'annex', section: 'A', entity_type: 'contract', entity_id: cid });
      assert.equal(up.status, 200, JSON.stringify(up.data));
      const ap = await a.post(`/api/projects/${pid}/annexes/${up.data.id}/apply`, { rows });
      assert.equal(ap.status, 200, JSON.stringify(ap.data));
      const am = t.db.prepare("SELECT id FROM amendments WHERE kind = 'annex_terms' AND status = 'pending'").get();
      assert.equal((await a.post(`/api/annex-terms/${am.id}/approve`, {})).status, 200); t.sync();
      return t.db.prepare('SELECT * FROM contracts WHERE id = ?').get(cid);
    };
    // the montage starts two weeks later: the end keeps the 19 days of the window
    let c = await annex(1, { install_start: '2027-03-15' });
    assert.deepEqual([c.install_start, c.install_deadline], ['2027-03-15', '2027-04-03']);
    const v = (await a.get(`/api/projects/${pid}/contract`)).data;
    assert.equal(v.typed_annex.install_start.was, '2027-03-01', 'било');
    assert.match(v.typed_annex.install_start.text, /^Актуализирано по Анекс №/);
    assert.equal(firstAct(), '2027-03-15', 'the activities follow the typed window');
    // a new montage length: the end moves from the start
    const daysBefore = c.install_days;
    c = await annex(2, { install_days: 10 });
    assert.equal(c.install_deadline, '2027-03-24');
    // C34-98: the day term names the annex with the days before it
    assert.equal((await a.get(`/api/projects/${pid}/contract`)).data.day_annex.install_days.was, daysBefore ?? null);
    // the delivery deadline by annex
    c = await annex(3, { delivery_deadline: '2027-03-10' });
    assert.equal(c.delivery_deadline, '2027-03-10');
    const v3 = (await a.get(`/api/projects/${pid}/contract`)).data;
    assert.equal(v3.typed_annex.delivery_deadline.was, '2027-02-26');
    // review wf_406a3f68 (U0): the screen's delivery deadline is the annex-agreed one, not the formula's
    assert.equal(v3.delivery_due, '2027-03-10');
    // review wf_406a3f68 (CS8): an annex that would end the montage before it starts is refused at apply, nothing pending
    const bad = await uploadFile(t, pid, 'aneks5.docx', await docx('АНЕКС №5 към договора.'), DOCX, { title: 'Анекс №5', category: 'annex', section: 'A', entity_type: 'contract', entity_id: cid });
    const inv = await a.post(`/api/projects/${pid}/annexes/${bad.data.id}/apply`, { rows: { install_end: '2027-03-01' } });
    assert.equal(inv.status, 400, JSON.stringify(inv.data));
    assert.equal(t.db.prepare("SELECT COUNT(*) n FROM amendments WHERE kind = 'annex_terms' AND status = 'pending'").get().n, 0);
    // CS5: a day term typed by hand after the annex drops the annex marker of that term
    const cv = (await a.get(`/api/projects/${pid}/contract`)).data;
    assert.ok(cv.day_annex?.install_days, 'the annex marker is there');
    assert.equal((await a.patch(`/api/projects/${pid}/contract`, { install_days: 12, row_version: cv.row_version })).status, 200);
    assert.equal((await a.get(`/api/projects/${pid}/contract`)).data.day_annex?.install_days, undefined, 'a hand edit is no annex any more');
    // C34-98/99: a value annex re-splits the stages — each names the annex with its amount and % before
    const before = (await a.get(`/api/projects/${pid}/contract`)).data;
    const total = Math.round((before.contract_value + 1000) * 100) / 100;
    await annex(4, { total_net: total });
    const after = (await a.get(`/api/projects/${pid}/contract`)).data;
    const moved = after.payments.filter(m => m.annex);
    assert.ok(moved.length >= 1, 'the re-split stages carry the annex');
    for (const m of moved) {
      const was = before.payments.find(x => x.id === m.id);
      assert.equal(m.annex.was_amount, was.net, 'било — the amount before');
      assert.match(m.annex.text, /^Актуализирано по Анекс №/);
    }
  } finally { await t.stop(); }
});

// Заданието „Договор и Финанси“ (11.12.2026, пакет 2 от „всичко от прикачените файлове“): the gaps of zones 1–4 closed by
// mechanism. Each test fails on the code before the package (b4b770c + ТЪмния 7).
import test from 'node:test';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import { start, seedOffer, supplierId } from './helpers.mjs';
import { uploadFile, addSignedContractEvidence } from './helpers_signed_doc.mjs';
import { contractTerms, addWorkdays } from '../server/calc.js';

const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const docx = async text => {
  const zip = new JSZip();
  zip.file('word/document.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${
    text.split('\n').map(p => `<w:p><w:r><w:t xml:space="preserve">${p}</w:t></w:r></w:p>`).join('')}</w:body></w:document>`);
  zip.file('[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>');
  return zip.generateAsync({ type: 'nodebuffer' });
};

/** A working-day contract signed 28.11.2026 with a 50 % advance booked on 01.12 (the CTR-2026-005 chain). */
async function signedCase(t, { lines } = {}) {
  const a = t.admin, s = await seedOffer(t);
  if (lines) assert.equal((await a.put(`/api/offers/${s.offer.id}`, { discount_pct: 0, lines })).status, 200);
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
const lane = (cal, key) => cal.lanes.find(l => l.key === key);

test('C1-15, C1-02, C1-27: CTR-ГГГГ-NNN, working days only, the special terms an operational note', async () => {
  const t = await start();
  try {
    const a = t.admin, s = await seedOffer(t); await a.post(`/api/offers/${s.offer.id}/confirm`); t.sync();
    const pid = t.db.prepare('SELECT MAX(id) i FROM projects').get().i;
    const c0 = (await a.get(`/api/projects/${pid}/contract`)).data;
    assert.match(c0.code, new RegExp(`^CTR-${new Date().getFullYear()}-\\d{3}$`), 'the contract number has its year and three digits');
    const cal = await a.patch(`/api/projects/${pid}/contract`, { days_unit: 'calendar' });
    assert.equal(cal.status, 400, 'no contract is switched to calendar days');
    for (const x of ['submit', 'approve']) assert.equal((await a.post(`/api/projects/${pid}/contract/${x}`, { advance_pct: 30 })).status, 200, x);
    const st = await a.patch(`/api/projects/${pid}/contract`, { special_terms: 'Подарък: пейка' });
    assert.equal(st.status, 200, JSON.stringify(st.data));
    assert.equal(st.data.special_terms, 'Подарък: пейка');
    const snap = JSON.parse(t.db.prepare('SELECT snapshot FROM contract_versions ORDER BY id DESC LIMIT 1').get().snapshot);
    assert.equal('special_terms' in snap.terms, false, 'no version holds the operational note');
  } finally { await t.stop(); }
});

test('C1-25, C1-23: the accounting responsible on card 5; the project card shows card 4 as the contract term', async () => {
  const t = await start();
  try {
    const { pid } = await signedCase(t);
    await t.mkUser('acc1', 'accounting');
    const uid = t.db.prepare("SELECT id FROM users WHERE username = 'acc1'").get().id;
    assert.equal((await t.admin.patch(`/api/projects/${pid}`, { accountant_id: uid })).status, 200);
    const c = (await t.admin.get(`/api/projects/${pid}/contract`)).data;
    assert.ok(c.accountant_name, 'card 5 names the accounting responsible');
    const p = (await t.admin.get(`/api/projects/${pid}`)).data;
    assert.equal(p.accountant_name, c.accountant_name);
    assert.deepEqual([p.contract.term.from, p.contract.term.to], [c.terms.card4.from, c.terms.card4.to], 'one contract term');
  } finally { await t.stop(); }
});

test('C1-71: a hand-set production or delivery start carries its end', () => {
  const c = { status: 'signed', signed_on: '2026-12-01', advance_pct: 0, subject_kind: 'supply_install', internal_prod_days: 5, prod_delivery_days: 8, install_days: 3, final_payment_days: 10 };
  const pinned = (field, value) => new Map([[field, { field, value, formula_value: null, kind: 'override', created_at: '2026-12-01', created_by: 1 }]]);
  const free = contractTerms(c, { today: '2026-12-01' });
  const p = contractTerms(c, { today: '2026-12-01', overrides: pinned('prod_start', '2026-12-14') });
  assert.equal(p.prod_end.value, addWorkdays('2026-12-14', 4), 'five working days from the hand-set start');
  assert.notEqual(p.prod_end.value, free.prod_end.value);
  const d = contractTerms(c, { today: '2026-12-01', overrides: pinned('delivery_start', '2027-01-04') });
  assert.equal(d.delivery_deadline.value, addWorkdays('2027-01-04', 2), 'three working days from the hand-set delivery start');
});

test('C34-80, C1-17, C1-34/C34-46, C34-83/55/56: Section А reads Word/PDF only, the subject, the signing date as evidence, the ППП date', async () => {
  const t = await start();
  try {
    const a = t.admin, { pid, cid } = await signedCase(t);
    let cal = (await a.get(`/api/projects/${pid}/calendar`)).data;
    assert.equal(lane(cal, 'contract').items.find(i => i.id === 'signed'), undefined, 'advance paid, paper not back: no „Подписан“');
    const png = await uploadFile(t, pid, 'scan.png', Buffer.from('89504e47', 'hex'), 'image/png', { title: 'Скан', category: 'contract', section: 'A', entity_type: 'contract', entity_id: cid });
    assert.equal(png.status, 400);
    assert.match(png.data.error, /Word/);
    const text = 'ДОГОВОР № 5 от 28.11.2026 г.\nI. ПРЕДМЕТ НА ДОГОВОРА\nЧл. 1. ВЪЗЛОЖИТЕЛЯТ възлага, а ИЗПЪЛНИТЕЛЯТ приема да извърши доставка и монтаж на детски съоръжения в парк Изток.\nЧл. 2. Цената е 26 410,02 евро без ДДС.';
    const up = await uploadFile(t, pid, 'dogovor.docx', await docx(text), DOCX, { title: 'Договор', category: 'contract', section: 'A', entity_type: 'contract', entity_id: cid });
    assert.equal(up.status, 200, JSON.stringify(up.data));
    const fact = f => t.db.prepare('SELECT * FROM document_facts WHERE document_id = ? AND fact = ?').get(up.data.id, f);
    const subj = fact('subject_text');
    assert.ok(subj, 'the subject is offered from Чл. 1');
    assert.match(subj.value, /доставка и монтаж на детски съоръжения в парк Изток/);
    assert.equal((await a.post(`/api/document-facts/${subj.id}/confirm`, { value: 'Доставка и монтаж на детски съоръжения — парк Изток' })).status, 200);
    assert.equal(t.db.prepare('SELECT subject_text FROM contracts WHERE id = ?').get(cid).subject_text, 'Доставка и монтаж на детски съоръжения — парк Изток');
    const sd = fact('signed_date');
    assert.equal(sd.value, '2026-11-28');
    const conf = await a.post(`/api/document-facts/${sd.id}/confirm`, {});
    assert.equal(conf.status, 200, 'a signed contract takes the file date as evidence');
    const v = (await a.get(`/api/projects/${pid}/contract`)).data;
    assert.equal(v.signed_on, '2026-11-28');
    assert.equal(v.signed_source, 'section_a');
    cal = (await a.get(`/api/projects/${pid}/calendar`)).data;
    const signed = lane(cal, 'contract').items.find(i => i.id === 'signed');
    assert.equal(signed?.date, '2026-11-28', '„Подписан“ comes with the Section А file');
    const act = await uploadFile(t, pid, 'ppp.pdf', Buffer.from('%PDF-1.4 ППП'), 'application/pdf', { title: 'ППП', category: 'act', section: 'A', entity_type: 'contract', entity_id: cid });
    assert.equal(act.status, 200, JSON.stringify(act.data));
    const ppp = await a.post(`/api/documents/${act.data.id}/facts`, { fact: 'ppp_date', value: '2027-01-04' });
    assert.equal(ppp.status, 200, JSON.stringify(ppp.data));
    cal = (await a.get(`/api/projects/${pid}/calendar`)).data;
    const dl = lane(cal, 'deliveries');
    assert.deepEqual([dl.real_delivery, dl.real_source], ['2027-01-04', 'section_a'], 'the real delivery from the ППП of Section А');
    assert.equal(dl.on_time, dl.real_delivery <= dl.deadline);
  } finally { await t.stop(); }
});

test('C34-58/60/61: one sub-row per supplier of the КС — „Не е поръчано“ until an order exists, then its Logistics status', async () => {
  const t = await start();
  try {
    const a = t.admin, { pid } = await signedCase(t);
    const sid = Number(t.db.prepare("INSERT INTO suppliers(name) VALUES ('„Хъс“ ООД')").run().lastInsertRowid);
    const line = t.db.prepare('SELECT id, description FROM project_lines WHERE project_id = ? ORDER BY sort, id LIMIT 1').get(pid);
    t.db.prepare('UPDATE project_lines SET supplier_id = ? WHERE id = ?').run(sid, line.id);
    let row = lane((await a.get(`/api/projects/${pid}/calendar`)).data, 'deliveries').items.find(i => i.label === '„Хъс“ ООД');
    assert.ok(row, 'the supplier of the КС has its row');
    assert.deepEqual([row.sub, row.state, row.what], ['Не е поръчано', 'pending', line.description]);
    const so = Number(t.db.prepare("INSERT INTO supplier_orders(code, project_id, supplier, supplier_id, total_eur, advance_eur, status, ordered_on) VALUES ('SO-P2', ?, '„Хъс“ ООД', ?, 1000, 0, 'ordered', '2026-12-02')").run(pid, sid).lastInsertRowid);
    // L1-36: the order holds the КС position (an order is made of positions) — else the position is still „Не е поръчано“
    t.db.prepare('INSERT INTO supplier_order_items(order_id, project_line_id, qty) SELECT ?, id, qty FROM project_lines WHERE id = ?').run(so, line.id);
    const dl = lane((await a.get(`/api/projects/${pid}/calendar`)).data, 'deliveries');
    row = dl.items.find(i => i.label === '„Хъс“ ООД');
    assert.deepEqual([row.sub, row.state], ['В производство', 'active']);
    assert.equal(row.link, `/logistics?tab=orders&pid=${pid}&focus=${so}`, 'a click opens the order in Logistics');
    assert.equal(dl.items.filter(i => i.label === '„Хъс“ ООД').length, 1, 'one row per supplier');
    assert.equal(dl.counter, '0/1');
  } finally { await t.stop(); }
});

test('C34-75/76, C34-15, C1-13/C34-96: payments as zone 3, the document gross, a value annex in card 2 and the % shares', async () => {
  const t = await start();
  try {
    const a = t.admin, { pid, cid } = await signedCase(t);
    let c = (await a.get(`/api/projects/${pid}/contract`)).data;
    const adv = c.payments.find(m => m.kind === 'advance'), inter = c.payments.find(m => m.kind === 'interim');
    assert.ok(adv.document?.gross > 0, 'column 5 carries the document value with VAT');
    const half = Math.round(inter.gross / 2 * 100) / 100;
    assert.equal((await a.post(`/api/projects/${pid}/payments`, { contract_payment_id: inter.id, amount: half, tx_date: '2026-12-02' })).status, 200); t.sync();
    const p = lane((await a.get(`/api/projects/${pid}/calendar`)).data, 'payments').items.find(i => i.id === `pay-${inter.id}`);
    assert.equal(p.state, 'partial', 'a part payment has zone 3’s own colour');
    assert.equal(p.remainder, Math.round((inter.gross - half) * 100) / 100, 'and shows what is left');
    // a value annex: card 2 reads the agreed value, with the annex marker; the % become the new shares
    const old = c.contract_value, next = Math.round(old * 1.1 * 100) / 100;
    const up = await uploadFile(t, pid, 'aneks.docx', await docx(`АНЕКС №1. Общата стойност на договора става ${String(next).replace('.', ',')} евро без ДДС.`), DOCX,
      { title: 'Анекс №1', category: 'annex', section: 'A', entity_type: 'contract', entity_id: cid });
    assert.equal(up.status, 200, JSON.stringify(up.data));
    assert.equal((await a.post(`/api/projects/${pid}/annexes/${up.data.id}/apply`, { rows: { total_net: next } })).status, 200);
    const am = t.db.prepare("SELECT id, code FROM amendments WHERE kind = 'annex_terms'").get();
    assert.equal((await a.post(`/api/annex-terms/${am.id}/approve`, {})).status, 200); t.sync();
    c = (await a.get(`/api/projects/${pid}/contract`)).data;
    assert.equal(c.contract_value, next, 'card 2 is the annexed value');
    assert.equal(c.value_annex?.was, old);
    assert.match(c.value_annex.text, new RegExp(am.code));
    const pcts = c.payments.map(m => m.pct);
    assert.equal(Math.round(pcts.reduce((s, x) => s + x, 0) * 100) / 100, 100, 'the shares add up to 100 %');
    const sum = c.payments.reduce((s, m) => s + m.net, 0);
    for (const m of c.payments) assert.ok(Math.abs(m.pct - m.net / sum * 100) < 0.02, `stage ${m.label}: ${m.pct} % is its share`);
  } finally { await t.stop(); }
});

test('C34-65, C34-64, C34-66: an equipment line with montage labour is an activity „Поз. N“, and the activities follow the window', async () => {
  const t = await start();
  try {
    const lines = [
      { code: 'S-001', description: 'Полагане на плочи', unit: 'м2', qty: 100, unit_price: 50, unit_cost: 30, planned_days: 5 },
      { code: 'EQ-1', description: 'Мини пчела M01', unit: 'бр.', qty: 1, unit_price: 2000, unit_cost: 1200, labour_days: 2 }];
    const a = t.admin, s = await seedOffer(t);
    lines[0].smr_type_id = s.smr.id; lines[1].product_id = s.tile.id;
    const offer = t.db.prepare('SELECT id FROM offers ORDER BY id DESC LIMIT 1').get();
    assert.equal((await a.put(`/api/offers/${offer.id}`, { discount_pct: 0, lines })).status, 200);
    await a.post(`/api/offers/${offer.id}/confirm`); t.sync();
    const pid = t.db.prepare('SELECT MAX(id) i FROM projects').get().i;
    const names = t.db.prepare('SELECT name FROM schedule_items WHERE project_id = ? ORDER BY sort, id').all(pid).map(r => r.name);
    assert.ok(names.includes('Мини пчела M01'), 'the equipment line with montage labour is an activity');
    assert.equal((await a.patch(`/api/projects/${pid}/contract`, { subject_kind: 'supply_install', prod_delivery_days: 20, internal_prod_days: 17, install_days: 19, final_payment_days: 14 })).status, 200);
    for (const x of ['submit', 'approve']) assert.equal((await a.post(`/api/projects/${pid}/contract/${x}`, { advance_pct: 0 })).status, 200, x);
    // Аванс 0 %: the term runs from the signing, so the signed paper is in Section А first
    const ev = await addSignedContractEvidence(t, pid, t.db.prepare('SELECT id FROM contracts WHERE project_id = ?').get(pid).id, '2026-11-30');
    assert.equal(ev.confirm?.status, 200, JSON.stringify(ev.confirm?.data));
    const sg = await a.post(`/api/projects/${pid}/contract/sign`, { signed_on: '2026-11-30' });
    assert.equal(sg.status, 200, JSON.stringify(sg.data)); t.sync();
    let c = (await a.get(`/api/projects/${pid}/contract`)).data;
    const first = () => t.db.prepare('SELECT start_date FROM schedule_items WHERE project_id = ? ORDER BY sort, id LIMIT 1').get(pid).start_date;
    assert.equal(first(), c.terms.install_start.value, 'dated from the montage start');
    const acts = lane((await a.get(`/api/projects/${pid}/calendar`)).data, 'activities');
    assert.equal(acts.title, 'Дейности (Приложение 1 / Оферта)');
    assert.ok(acts.items.every(i => /^Поз\. \d+ /.test(i.label)), acts.items.map(i => i.label).join(' | '));
    // the window moves (Ден 0 set by hand later): the activities nobody moved follow it
    assert.equal((await a.put(`/api/projects/${pid}/contract/terms/base_date`, { value: '2026-12-14', reason: 'тест' })).status, 200); t.sync();
    c = (await a.get(`/api/projects/${pid}/contract`)).data;
    assert.equal(first(), c.terms.install_start.value, 'the activities follow the new montage start');
  } finally { await t.stop(); }
});

test('Указания „Логистика“: a new supplier order counts production in working days; calendar days stay only on older orders', async () => {
  const t = await start();
  try {
    const { pid } = await signedCase(t);
    const a = t.admin;
    const cal = await a.post('/api/supplier-orders', { project_id: pid, supplier_id: await supplierId(a, 'S'), total_eur: 1000, advance_eur: 500, prod_days: 10, days_unit: 'calendar' });
    assert.equal(cal.status, 400, 'a new order is not counted in calendar days');
    const o = (await a.post('/api/supplier-orders', { project_id: pid, supplier_id: await supplierId(a, 'S'), total_eur: 1000, advance_eur: 500, prod_days: 10 })).data;
    assert.equal(t.db.prepare('SELECT days_unit FROM supplier_orders WHERE id = ?').get(o.id).days_unit, 'working');
    t.db.prepare("INSERT INTO supplier_orders(code, project_id, supplier, total_eur, advance_eur, status) VALUES ('SO-OLD', ?, 'S', 100, 0, 'ordered')").run(pid);
    const old = t.db.prepare("SELECT id, days_unit FROM supplier_orders WHERE code = 'SO-OLD'").get();
    assert.equal(old.days_unit, 'calendar', 'an order written before the rule keeps calendar days');
    assert.equal((await a.patch(`/api/supplier-orders/${old.id}`, { days_unit: 'calendar', prod_days: 12 })).status, 200, 'and stays editable');
  } finally { await t.stop(); }
});

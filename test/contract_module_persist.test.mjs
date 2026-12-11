// BRIEF turn 3 AC4 + ruling R-M2: nothing on the contract screen is kept only in the browser.
// Every editable field of zones 1–3 is written through an API and read back unchanged from
// GET /api/contracts/:id — the module alias, i.e. the same record the project card reads.
import test from 'node:test';
import assert from 'node:assert/strict';
import { start, seedOffer } from './helpers.mjs';

async function project(t) {
  const s = await seedOffer(t);
  await t.admin.post(`/api/offers/${s.offer.id}/confirm`);
  t.sync();
  return t.db.prepare('SELECT MAX(id) i FROM projects').get().i;
}

test('zone 1 note columns persist through their write paths with audit', async () => {
  const t = await start();
  try {
    const pid = await project(t), a = t.admin;
    const cid = t.db.prepare('SELECT id FROM contracts WHERE project_id = ?').get(pid).id;
    // СПЕЦИФИКА ПО ИЗПЪЛНЕНИЕТО НА ОБЕКТА — a project note written from the contract screen
    const notes = 'Спешно изпълнение. Ограничен достъп за камион 08:00–10:00 ч.';
    const pw = await a.patch(`/api/projects/${pid}`, { execution_notes: notes });
    assert.equal(pw.status, 200, JSON.stringify(pw.data));
    // СПЕЦИАЛНИ УСЛОВИЯ / ДОПЪЛНИТЕЛНИ ДОГОВОРКИ — the contract's own terms text
    const terms = 'Обещан безплатен монтаж на 1 бр. информационна табела.';
    const cw = await a.patch(`/api/projects/${pid}/contract`, { special_terms: terms });
    assert.equal(cw.status, 200, JSON.stringify(cw.data));
    // re-read through the module alias: the same values come back
    const c = (await a.get(`/api/contracts/${cid}`)).data;
    assert.equal(c.execution_notes, notes, 'project execution note is part of the contract view');
    assert.equal(c.special_terms, terms, 'special terms ride the contract row');
    // both writes are audited, like every write
    const au1 = t.db.prepare("SELECT * FROM audit_log WHERE entity_type = 'project' AND entity_id = ? AND action = 'update'").all(pid);
    assert.ok(au1.some(r => (r.after || '').includes('execution_notes')), 'project note write is audited');
    const au2 = t.db.prepare("SELECT * FROM audit_log WHERE entity_type = 'contract' AND entity_id = ? AND action = 'update'").all(cid);
    assert.ok(au2.some(r => (r.after || '').includes('special_terms')), 'special terms write is audited');
  } finally { await t.stop(); }
});

test('zone 2 parameter fields persist and read back through the module alias', async () => {
  const t = await start();
  try {
    const pid = await project(t), a = t.admin;
    const cid = t.db.prepare('SELECT id FROM contracts WHERE project_id = ?').get(pid).id;
    const w = await a.patch(`/api/projects/${pid}/contract`, {
      days_unit: 'working', subject_kind: 'supply_install', contract_kind: 'standard',
      prod_delivery_days: 20, internal_prod_days: 17, install_days: 19, final_payment_days: 14,
      readiness_letter_required: 1, subject_text: 'Доставка и монтаж на детски съоръжения',
    });
    assert.equal(w.status, 200, JSON.stringify(w.data));
    const c = (await a.get(`/api/contracts/${cid}`)).data;
    assert.equal(c.days_unit, 'working');
    assert.equal(c.subject_kind, 'supply_install');
    assert.equal(c.contract_kind, 'standard');
    assert.equal(c.prod_delivery_days, 20);
    assert.equal(c.internal_prod_days, 17);
    assert.equal(c.install_days, 19);
    assert.equal(c.final_payment_days, 14);
    assert.equal(c.readiness_letter_required, 1);
    assert.equal(c.subject_text, 'Доставка и монтаж на детски съоръжения', 'free-text предмет persists');
  } finally { await t.stop(); }
});

test('zone 2 overrides and facts persist with their trace; zone 3 stage notes and percents persist', async () => {
  const t = await start();
  try {
    const pid = await project(t), a = t.admin;
    const cid = t.db.prepare('SELECT id FROM contracts WHERE project_id = ?').get(pid).id;
    // a working-day contract, signed, advance booked — the state the screen normally edits
    const p = await a.patch(`/api/projects/${pid}/contract`, { days_unit: 'working', subject_kind: 'supply_install', prod_delivery_days: 20, internal_prod_days: 17, install_days: 19, final_payment_days: 14 });
    assert.equal(p.status, 200, JSON.stringify(p.data));
    // zone 3: the stage split and the free-text notes are planned before signing (post-signing a new stage needs an annex);
    // the final is the rest of the plan, so it takes a note, not a percent (дизайн „График до подписа“, 10.12.2026)
    assert.equal((await a.put(`/api/projects/${pid}/contract/payments`, { kind: 'advance', pct: 50, note: 'По банка' })).status, 200);
    assert.equal((await a.put(`/api/projects/${pid}/contract/payments`, { kind: 'interim', pct: 30, note: '2 транша' })).status, 200);
    assert.equal((await a.put(`/api/projects/${pid}/contract/payments`, { kind: 'final', note: 'След ППП монтаж' })).status, 200);
    for (const x of ['submit', 'approve']) assert.equal((await a.post(`/api/projects/${pid}/contract/${x}`, { advance_pct: 50 })).status, 200);
    assert.equal((await a.post(`/api/projects/${pid}/contract/sign`, { signed_on: '2026-11-28', install_start: '2027-01-06', install_deadline: '2027-02-01' })).status, 200);
    t.sync();
    // signed_on persists
    let c = (await a.get(`/api/contracts/${cid}`)).data;
    assert.equal(c.signed_on, '2026-11-28');
    // operational day terms stay editable after signing
    assert.equal((await a.patch(`/api/projects/${pid}/contract`, { internal_delivery_days: 3 })).status, 200);
    c = (await a.get(`/api/contracts/${cid}`)).data;
    assert.equal(c.internal_delivery_days, 3);
    // the readiness letter date, typed by hand — a confirmed fact row; a past date, the API refuses future ones
    const fr = await a.put(`/api/projects/${pid}/contract/facts/readiness_date`, { value: '2026-12-05' });
    assert.equal(fr.status, 200, JSON.stringify(fr.data));
    c = (await a.get(`/api/contracts/${cid}`)).data;
    assert.equal(c.readiness_date, '2026-12-05', 'the confirmed fact reads back on the view');
    // an override pins a computed date and keeps its trace
    const or = await a.put(`/api/projects/${pid}/contract/terms/delivery_deadline`, { value: '2027-01-08', reason: 'Договорено с клиента' });
    assert.equal(or.status, 200, JSON.stringify(or.data));
    c = (await a.get(`/api/contracts/${cid}`)).data;
    assert.equal(c.terms.delivery_deadline.value, '2027-01-08');
    assert.ok(c.terms.delivery_deadline.override, 'the trace rides the field');
    assert.equal(c.terms.delivery_deadline.override.reason, 'Договорено с клиента');
    // zone 3: the percents and notes written before signing survive it; a note stays editable after signing
    const adv = c.payments.find(m => m.kind === 'advance');
    const st1 = await a.put(`/api/projects/${pid}/contract/payments`, { id: adv.id, note: 'По банка, наредена на 28.11' });
    assert.equal(st1.status, 200, JSON.stringify(st1.data));
    c = (await a.get(`/api/contracts/${cid}`)).data;
    assert.equal(c.payments.find(m => m.kind === 'advance').note, 'По банка, наредена на 28.11');
    assert.equal(c.payments.find(m => m.kind === 'advance').pct, 50);
    assert.equal(c.payments.find(m => m.kind === 'interim').pct, 30);
    assert.equal(c.payments.find(m => m.kind === 'interim').note, '2 транша');
    assert.equal(c.payments.find(m => m.kind === 'final').pct, 20);
    assert.equal(c.payments.find(m => m.kind === 'final').note, 'След ППП монтаж');
    // a sent proforma keeps its sent date
    const pf = t.db.prepare("SELECT * FROM proformas WHERE project_id = ? AND kind = 'advance'").get(pid);
    if (pf) {
      assert.equal((await a.post(`/api/proformas/${pf.id}/sent`, { sent_at: '2026-11-28' })).status, 200);
      c = (await a.get(`/api/contracts/${cid}`)).data;
      const advM = c.payments.find(m => m.kind === 'advance');
      assert.equal(advM.sent_at, '2026-11-28', 'the sent date reads back on the schedule row');
    }
  } finally { await t.stop(); }
});

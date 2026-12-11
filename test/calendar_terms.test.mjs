// DESIGN §9 T8c: the contract calendar of a working-day contract reads the engine's terms —
// the contract lane carries the signed/advance points and the production, PAUSE, delivery and
// montage ranges with the CTR-2026-005 dates; the deliveries lane heads the engine's delivery
// deadline with one sub-row per supplier from the records and a „done/total“ counter; no payment
// stage is ever undated, because the engine computes every due date. The calendar-day path keeps
// the legacy behaviour (test/calendar.test.mjs stays green).
import test from 'node:test';
import assert from 'node:assert/strict';
import { start, seedOffer } from './helpers.mjs';

test('working-day contract lanes: signed, advance, production, pause, delivery, install with the engine dates', async () => {
  const t = await start();
  try {
    const a = t.admin, s = await seedOffer(t);
    await a.post(`/api/offers/${s.offer.id}/confirm`); t.sync();
    const pid = t.db.prepare('SELECT MAX(id) i FROM projects').get().i;
    assert.equal((await a.patch(`/api/projects/${pid}/contract`, { days_unit: 'working', subject_kind: 'supply_install', prod_delivery_days: 20, internal_prod_days: 17,
      install_days: 19, final_payment_days: 14, readiness_letter_required: 1 })).status, 200);
    for (const x of ['submit', 'approve']) assert.equal((await a.post(`/api/projects/${pid}/contract/${x}`, { advance_pct: 50 })).status, 200);
    assert.equal((await a.post(`/api/projects/${pid}/contract/sign`, { signed_on: '2026-11-28', install_start: '2027-01-06', install_deadline: '2027-02-01' })).status, 200);
    t.sync();
    let c = (await a.get(`/api/projects/${pid}/contract`)).data;
    const adv = c.payments.find(m => m.kind === 'advance'), inter = c.payments.find(m => m.kind === 'interim');
    assert.equal((await a.post(`/api/projects/${pid}/payments`, { contract_payment_id: adv.id, amount: adv.gross, tx_date: '2026-12-01' })).status, 200);
    // the CTR-2026-005 fixture: interim billed and paid before the production end, the readiness letter on 30.12.
    // The API refuses dates after today, so the later facts are written as the API writes them (payment_schedule.test.mjs pattern)
    const pf = (await a.post('/api/proformas', { project_id: pid, kind: 'interim', amount: inter.net, issued_on: '2026-12-18' })).data;
    t.db.prepare("UPDATE proformas SET sent_at = '2026-12-18' WHERE id = ?").run(pf.id);
    t.db.prepare(`INSERT INTO transactions (code, uid, project_id, direction, category, amount, status, tx_date, contract_payment_id)
      VALUES (?, ?, ?, 'in', 'Плащане по договор', ?, 'paid', ?, ?)`).run('TX-T8C-1', 't8c-1', pid, inter.gross, '2026-12-29', inter.id);
    const cid = t.db.prepare('SELECT id FROM contracts WHERE project_id = ?').get(pid).id;
    t.db.prepare(`INSERT INTO document_facts (entity_type, entity_id, fact, value, status, decided_at) VALUES ('contract', ?, 'readiness_date', '2026-12-30', 'confirmed', datetime('now'))`).run(cid);
    // the signed contract is back in Section А — „Подписан“ comes from it (C34-46)
    t.db.prepare(`INSERT INTO document_facts (entity_type, entity_id, fact, value, status, decided_at) VALUES ('contract', ?, 'signed_date', '2026-11-28', 'confirmed', datetime('now'))`).run(cid);
    t.sync();

    // three suppliers in the records, two delivered (the procurement rows the calendar reads)
    const so = t.db.prepare(`INSERT INTO supplier_orders(code, project_id, supplier, total_eur, status) VALUES (?,?,?,?,?)`);
    so.run('SO-1', pid, 'Метал Комерс', 1000, 'delivered');
    so.run('SO-2', pid, 'Дърво Строй', 800, 'delivered');
    so.run('SO-3', pid, 'Пласт ЕООД', 500, 'ordered');

    const cal = (await a.get(`/api/projects/${pid}/calendar`)).data;
    const lane = k => cal.lanes.find(l => l.key === k);
    const cLane = lane('contract');
    assert.deepEqual(cLane.items.map(i => i.id), ['signed', 'advance', 'production', 'pause', 'delivery', 'install']);
    const it = Object.fromEntries(cLane.items.map(i => [i.id, i]));
    assert.equal(it.signed.date, '2026-11-28');
    assert.equal(it.advance.date, '2026-12-01');
    assert.deepEqual([it.production.start, it.production.end], ['2026-12-02', '2026-12-29']);
    assert.deepEqual([it.pause.start, it.pause.end], ['2026-12-30', '2026-12-30'], 'the PAUSE span, closed by the 30.12 letter');
    assert.deepEqual([it.delivery.start, it.delivery.end], ['2026-12-31', '2027-01-05']);
    assert.deepEqual([it.install.start, it.install.end], ['2027-01-06', '2027-02-01']);

    // payments: every stage on an engine date — never undated
    const pay = lane('payments').items;
    assert.ok(pay.length >= 3, 'the 50/30/20 stages');
    assert.ok(pay.every(p => p.kind !== 'undated' && p.date), 'no payment is undated in a working-day contract');

    // deliveries lane: the engine deadline in the header, one sub-row per supplier, done/total counter
    const dl = lane('deliveries');
    assert.equal(dl.deadline, '2027-01-05');
    assert.equal(dl.counter, '2/3');
    assert.deepEqual(dl.items.length, 3, 'one sub-row per supplier');
    assert.ok(dl.items.every(i => i.label), 'supplier names as labels');
  } finally { await t.stop(); }
});

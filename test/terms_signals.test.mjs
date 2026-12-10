// DESIGN §9 T16: readiness, overdue and producer-delay signals fire once, never daily.
import test from 'node:test';
import assert from 'node:assert/strict';
import { start, seedOffer } from './helpers.mjs';
import { sweepReminders } from '../server/reminders.js';

test('order-term signals fire exactly once each', async () => {
  const t = await start();
  try {
    const s = await seedOffer(t);
    assert.equal((await t.admin.post(`/api/offers/${s.offer.id}/confirm`)).status, 200); t.sync();
    const project = (await t.admin.get('/api/projects')).data[0];
    const lg = await t.mkUser('logi1', 'logistics');
    const sup = (await lg.post('/api/suppliers', { name: 'Kompan' })).data;
    const lines = t.db.prepare('SELECT * FROM project_lines WHERE project_id = ? ORDER BY sort, id').all(project.id);
    for (const l of lines) t.db.prepare('UPDATE project_lines SET product_id = ?, supplier_id = ? WHERE id = ?').run(s.tile.id, sup.id, l.id);
    const today = new Date().toISOString().slice(0, 10);
    const mk = async (line, prod) => (await lg.post('/api/supplier-orders', { project_id: project.id, supplier_id: sup.id, total_eur: 100, advance_eur: 40, prod_days: prod, days_unit: 'working', items: [{ project_line_id: line.id, qty: 1 }] })).data;
    const a = await mk(lines[0], 7), b = await mk(lines[1], 1);
    assert.equal((await t.admin.post(`/api/supplier-orders/${a.id}/payments`, { stage: 'advance', amount: 40, vat_pct: 0, tx_date: today, separate: true })).status, 200);
    assert.equal((await t.admin.post(`/api/supplier-orders/${b.id}/payments`, { stage: 'advance', amount: 40, vat_pct: 0, tx_date: today, separate: true })).status, 200);
    t.db.prepare('UPDATE transactions SET tx_date = ? WHERE supplier_order_id = ?').run('2000-01-03', b.id);

    sweepReminders(t.db);
    const count = like => t.db.prepare('SELECT COUNT(*) n FROM notifications WHERE title LIKE ?').get(like).n;
    const lettersOnce = count('Изпрати писмо за междинно плащане към клиента:%'), overdueOnce = count('Просрочена поръчка към доставчик:%');
    assert.equal(lettersOnce, 4, 'two qualifying orders × accounting/logistics');
    assert.equal(overdueOnce, 1);
    sweepReminders(t.db);
    assert.equal(count('Изпрати писмо за междинно плащане към клиента:%'), lettersOnce, 'no repeat on the next sweep');
    assert.equal(count('Просрочена поръчка към доставчик:%'), overdueOnce, 'no repeat on the next sweep');
    const future = new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10);
    assert.equal((await lg.post(`/api/supplier-orders/${a.id}/delay`, { new_date: future, reason: 'забавяне в производството' })).status, 200);
    sweepReminders(t.db); sweepReminders(t.db); t.sync();
    assert.equal(count('Забавяне от производител:%'), 2, 'logistics + technical, once each');
    // second review 10.12.2026 (C16): the sweep is the delay's one notice — the event's own fan-out told them a second time
    assert.equal(count('Забавена готовност на поръчка към доставчик%'), 0, 'no second notice of the same delay');
    assert.ok(t.db.prepare("SELECT COUNT(*) n FROM reminders_log WHERE kind IN ('interim_payment_letter','supplier_order_overdue','producer_delay_notice') AND bucket = 0").get().n >= 3);
  } finally { await t.stop(); }
});

// DESIGN §5.5 / §9 T2: one store for hand-set terms. A new value supersedes the active one (history kept),
// clearing returns the field to its formula, every change leaves an audit row and an event.
import test from 'node:test';
import assert from 'node:assert/strict';
import { start, seedOffer } from './helpers.mjs';
import { setOverride, clearOverride, activeOverrides } from '../server/core.js';

test('override supersedes and keeps history', async () => {
  const t = await start();
  try {
    const s = await seedOffer(t); await t.admin.post(`/api/offers/${s.offer.id}/confirm`); t.sync();
    const pid = t.db.prepare('SELECT MAX(id) i FROM projects').get().i;
    const c = t.db.prepare('SELECT id FROM contracts WHERE project_id = ?').get(pid);
    const admin = t.db.prepare("SELECT * FROM users WHERE username = 'admin'").get();
    const key = { project_id: pid, entity_type: 'contract', entity_id: c.id, field: 'delivery_deadline' };

    const first = setOverride(t.db, admin, { ...key, value: '2027-01-08', formula_value: '2027-01-05', reason: 'Доставчикът потвърди по-късно' });
    assert.equal(first.value, '2027-01-08');
    setOverride(t.db, admin, { ...key, value: '2027-01-12', formula_value: '2027-01-05', reason: 'второ отлагане' });
    const rows = t.db.prepare('SELECT * FROM term_overrides WHERE entity_type = ? AND entity_id = ? AND field = ? ORDER BY id').all('contract', c.id, 'delivery_deadline');
    assert.equal(rows.length, 2, 'history kept');
    assert.equal(rows.filter(r => r.superseded_at == null).length, 1, 'one active');
    assert.equal(rows[0].superseded_by, admin.id);
    let act = activeOverrides(t.db, 'contract', c.id);
    assert.equal(act.get('delivery_deadline').value, '2027-01-12');
    assert.equal(act.get('delivery_deadline').formula_value, '2027-01-05');
    assert.equal(act.get('delivery_deadline').created_by, admin.id);
    assert.ok(act.get('delivery_deadline').created_at);
    assert.equal(act.get('delivery_deadline').kind, 'override');
    assert.equal(act.get('delivery_deadline').reason, 'второ отлагане');

    const other = setOverride(t.db, admin, { ...key, field: 'install_end', value: '2027-02-10', formula_value: '2027-02-04' });
    assert.equal(activeOverrides(t.db, 'contract', c.id).size, 2, 'fields are independent');
    clearOverride(t.db, admin, key);
    act = activeOverrides(t.db, 'contract', c.id);
    assert.equal(act.has('delivery_deadline'), false, 'cleared → back to the formula');
    assert.equal(act.get('install_end').id, other.id);
    assert.equal(t.db.prepare('SELECT COUNT(*) n FROM term_overrides WHERE field = ? AND superseded_at IS NULL').get('delivery_deadline').n, 0);
    assert.equal(t.db.prepare('SELECT COUNT(*) n FROM term_overrides WHERE field = ?').get('delivery_deadline').n, 2, 'clearing deletes nothing');

    const audit = t.db.prepare("SELECT * FROM audit_log WHERE entity_type = 'contract' AND entity_id = ? AND action IN ('override', 'override_cleared') ORDER BY id").all(c.id);
    assert.deepEqual(audit.map(a => a.action), ['override', 'override', 'override', 'override_cleared']);
    assert.equal(audit[0].user_id, admin.id);
    assert.deepEqual(JSON.parse(audit[1].before), { delivery_deadline: '2027-01-08' });
    assert.deepEqual(JSON.parse(audit[1].after), { delivery_deadline: '2027-01-12' });
    assert.deepEqual(JSON.parse(audit[3].after), { delivery_deadline: null });
    const ev = t.db.prepare("SELECT COUNT(*) n FROM events WHERE type = 'contract.updated' AND entity_type = 'contract' AND entity_id = ?").get(c.id).n;
    assert.ok(ev >= 4, 'every change is an event');
    assert.throws(() => setOverride(t.db, admin, { ...key, value: '' }), /стойност/);
  } finally { await t.stop(); }
});

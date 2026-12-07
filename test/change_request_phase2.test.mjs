// Phase 2 of one write path: the 8 record types without an edit screen of their own get an editor too, so an approved change
// request obeys the same rules as creating the record (measured before: attendance −8 h, proforma −10, a payment request
// raised from 500 to 50000 after approval with no new approval, a task given to a department that does not exist).
// Deletes follow each type's own way: cancel or reject where the record has one, a soft removal for a КС line.
import test from 'node:test';
import assert from 'node:assert/strict';
import { start, seedOffer } from './helpers.mjs';

async function world() {
  const t = await start();
  const a = t.admin, db = t.db, s = await seedOffer(t);
  await a.post(`/api/offers/${s.offer.id}/confirm`); t.sync();
  const pid = db.prepare('SELECT MAX(id) i FROM projects').get().i;
  const submit = (type, id, payload, kind = 'edit') => a.post('/api/change-requests', { entity_type: type, entity_id: id, kind, payload, reason: 'проверка' });
  const cr = async (type, id, payload, kind = 'edit') => {
    const sub = await submit(type, id, payload, kind);
    if (sub.status !== 200) return { stage: 'submit', status: sub.status, error: sub.data?.error };
    const d = await a.post(`/api/change-requests/${sub.data.id}/decide`, { decision: 'approve' });
    return { stage: 'apply', status: d.status, error: d.data?.error };
  };
  const count = (type, id) => db.prepare('SELECT COUNT(*) n FROM events WHERE type = ? AND entity_id = ?').get(type, id).n;
  return { t, a, db, s, pid, cr, submit, count };
}
const refused = (r, what, re) => {
  assert.equal(r.status, 400, `${what}: ${JSON.stringify(r)}`);
  assert.doesNotMatch(String(r.error), /constraint|Неуспешно прилагане/, `${what}: a rule refuses it, not the database`);
  if (re) assert.match(String(r.error), re, what);
};
const applied = (r, what) => assert.equal(r.status, 200, `${what}: ${JSON.stringify(r)}`);

test('task, attendance, document, stage, material request: the create rules hold for a change request', async () => {
  const { t, a, db, pid, cr, count } = await world();
  try {
    const task = (await a.post('/api/tasks', { title: 'Огледай', project_id: pid, assignee_dept: 'technical' })).data;
    for (const [p, what] of [[{ priority: 'bogus' }, 'priority'], [{ title: '   ' }, 'blank title'], [{ assignee_dept: 'nosuchdept' }, 'department'], [{ assignee_id: 99999 }, 'assignee']]) {
      refused(await cr('task', task.id, p), `task ${what}`);
    }
    const before = db.prepare('SELECT * FROM tasks WHERE id = ?').get(task.id);
    assert.equal(before.priority, 'normal'); assert.equal(before.assignee_dept, 'technical');
    applied(await cr('task', task.id, { assignee_dept: 'warehouse', priority: 'high' }), 'task reassigned');
    t.sync();
    assert.equal(count('task.assigned', task.id), 2, 'a new assignment is announced again');
    assert.equal(count('task.updated', task.id), 1);
    assert.ok(db.prepare("SELECT 1 FROM notifications WHERE department = 'warehouse' AND body LIKE '%Огледай%'").get(), 'the new department is told');

    await a.post('/api/attendance', { project_id: pid, worker: 'Иван', work_date: '2026-12-01', hours: 8 });
    const att2 = (await a.post('/api/attendance', { project_id: pid, worker: 'Иван', work_date: '2026-12-02', hours: 8 })).data;
    refused(await cr('attendance', att2.id, { hours: -8 }), 'attendance negative hours', /Часове/);
    refused(await cr('attendance', att2.id, { work_date: '2026-12-01' }), 'attendance onto another day of the same worker', /вече/);
    applied(await cr('attendance', att2.id, { hours: 6, team: 'Б' }), 'attendance hours');
    assert.equal(db.prepare('SELECT hours FROM attendance WHERE id = ?').get(att2.id).hours, 6);
    assert.equal(count('attendance.updated', att2.id), 1);

    const docId = Number(db.prepare("INSERT INTO documents(project_id, category, title) VALUES (?, 'photo', 'Снимка')").run(pid).lastInsertRowid);
    refused(await cr('document', docId, { category: 'nosuchcat' }), 'document category');
    refused(await cr('document', docId, { title: '  ' }), 'document blank title');
    applied(await cr('document', docId, { title: 'Снимка на фасадата', category: 'act' }), 'document renamed');
    assert.equal(count('document.updated', docId), 1);

    const stage = db.prepare("SELECT id FROM project_stages WHERE project_id = ? AND status = 'pending' ORDER BY sort LIMIT 1").get(pid);
    applied(await cr('project_stage', stage.id, { due_date: '2027-01-15', note: 'по график' }), 'stage due date');
    assert.equal(db.prepare('SELECT due_date FROM project_stages WHERE id = ?').get(stage.id).due_date, '2027-01-15');
    assert.equal(db.prepare("SELECT COUNT(*) n FROM events WHERE type = 'stage.updated' AND entity_type = 'stage' AND entity_id = ?").get(stage.id).n, 1, 'one name for the stage in the timeline');

    const s2 = db.prepare('SELECT id FROM products ORDER BY id LIMIT 1').get();
    const mr = (await a.post(`/api/projects/${pid}/material-requests`, { items: [{ product_id: s2.id, qty: 2 }] })).data;
    const mrId = mr.id ?? db.prepare('SELECT MAX(id) i FROM material_requests').get().i;
    applied(await cr('material_request', mrId, { needed_by: '2027-01-10', note: 'спешно' }), 'material request needed_by');
    assert.equal(count('material_request.updated', mrId), 1);
  } finally { await t.stop(); }
});

test('proforma: the create rules hold, a cancelled one is not edited, its status is not offered', async () => {
  const { t, a, db, pid, cr, submit, count } = await world();
  try {
    const pf = (await a.post('/api/proformas', { project_id: pid, amount: 100 })).data;
    for (const [p, what] of [[{ amount: -10 }, 'negative amount'], [{ vat_pct: -50 }, 'negative VAT'], [{ kind: 'bogus' }, 'kind']]) refused(await cr('proforma', pf.id, p), `proforma ${what}`);
    const st = await submit('proforma', pf.id, { status: 'paid' });
    assert.equal(st.status, 400, 'status is not a change-request field');
    applied(await cr('proforma', pf.id, { amount: 120, note: 'коригирана' }), 'proforma amount');
    assert.equal(db.prepare('SELECT amount FROM proformas WHERE id = ?').get(pf.id).amount, 120);
    assert.equal(count('proforma.updated', pf.id), 1);
    await a.post(`/api/proformas/${pf.id}/cancel`);
    refused(await cr('proforma', pf.id, { note: 'след отмяна' }), 'cancelled proforma', /Отменена/);
  } finally { await t.stop(); }
});

test('payment request: a change of amount, payee or category goes back for approval; the manager sees the live figure', async () => {
  const { t, a, db, pid, cr, count } = await world();
  try {
    const queue = async () => (await a.get('/api/management')).data.attention.approvals.filter(x => x.type?.startsWith('payment_request'));
    const pr = (await a.post('/api/payment-requests', { project_id: pid, category: 'Материали', amount: 500, payee: 'Доставчик' })).data;
    // still pending: the queue shows the new amount, once
    applied(await cr('payment_request', pr.id, { amount: 700 }), 'pending request amount');
    let q = await queue();
    assert.deepEqual(q.map(x => x.amount), [700], 'one entry, the live amount');
    assert.equal(db.prepare('SELECT amount FROM approvals WHERE id = ?').get(pr.approval_id ?? db.prepare('SELECT approval_id a FROM payment_requests WHERE id = ?').get(pr.id).a).amount, 700);
    // approved, then raised: back to pending, approvals row in step, exceptional by the rule
    assert.equal((await a.post(`/api/payment-requests/${pr.id}/approve`)).status, 200);
    assert.deepEqual(await queue(), []);
    applied(await cr('payment_request', pr.id, { amount: 50000 }), 'approved request raised');
    const row = db.prepare('SELECT r.status, r.amount, r.exceptional, ap.status ast, ap.amount aam, ap.title, ap.decided_by FROM payment_requests r JOIN approvals ap ON ap.id = r.approval_id WHERE r.id = ?').get(pr.id);
    assert.deepEqual({ ...row, title: undefined }, { status: 'pending', amount: 50000, exceptional: 1, ast: 'pending', aam: 50000, title: undefined, decided_by: null });
    assert.match(row.title, /50000/);
    q = await queue();
    assert.deepEqual(q.map(x => x.amount), [50000], 'the manager decides on 50000, not on 500');
    // a lower flag cannot undo the rule: 50000 is above the limit
    applied(await cr('payment_request', pr.id, { exceptional: false }), 'exceptional off');
    assert.equal(db.prepare('SELECT exceptional FROM payment_requests WHERE id = ?').get(pr.id).exceptional, 1);
    // decided again: announced again
    assert.equal((await a.post(`/api/payment-requests/${pr.id}/reject`)).status, 200);
    t.sync();
    assert.equal(count('payment_request.decided', pr.id), 2, 'the second decision is its own event');
    // a reason alone does not reopen the decision
    applied(await cr('payment_request', pr.id, { reason: 'уточнение' }), 'reason only');
    assert.equal(db.prepare('SELECT status FROM payment_requests WHERE id = ?').get(pr.id).status, 'rejected');
    refused(await cr('payment_request', pr.id, { amount: -1 }), 'negative amount');
  } finally { await t.stop(); }
});

test('КС line: the offer rules hold, the contract appendix follows once, a removed line is not edited', async () => {
  const { t, a, db, pid, cr, count } = await world();
  try {
    const line = db.prepare('SELECT * FROM project_lines WHERE project_id = ? ORDER BY id LIMIT 1').get(pid);
    refused(await cr('project_line', line.id, { qty: -5 }), 'negative qty');
    refused(await cr('project_line', line.id, { description: '' }), 'empty description');
    applied(await cr('project_line', line.id, { qty: 150 }), 'qty on a draft contract');
    assert.equal(db.prepare('SELECT qty FROM project_lines WHERE id = ?').get(line.id).qty, 150);
    assert.equal(count('project_line.updated', line.id), 1);
    const appx = db.prepare("SELECT body FROM contract_appendices WHERE contract_id = (SELECT id FROM contracts WHERE project_id = ?) AND contract_version = 0").all(pid).map(r => r.body).join(' ');
    assert.match(appx, /150/, 'the draft appendix shows the new quantity');
    applied(await cr('project_line', line.id, {}, 'delete'), 'delete a line');
    assert.equal(db.prepare('SELECT removed FROM project_lines WHERE id = ?').get(line.id).removed, 1, 'removed, not erased');
    refused(await cr('project_line', line.id, { qty: 1 }), 'a removed line', /премахнат/);
  } finally { await t.stop(); }
});

test('deletes: cancel or reject where the record has its own way; tasks and attendance are removed', async () => {
  const { t, a, db, pid, cr, submit } = await world();
  try {
    const pf = (await a.post('/api/proformas', { project_id: pid, amount: 100 })).data;
    const pr = (await a.post('/api/payment-requests', { project_id: pid, category: 'К', amount: 50, payee: 'П' })).data;
    const docId = Number(db.prepare("INSERT INTO documents(project_id, category, title) VALUES (?, 'photo', 'С')").run(pid).lastInsertRowid);
    const stage = db.prepare('SELECT id FROM project_stages WHERE project_id = ? LIMIT 1').get(pid).id;
    const s2 = db.prepare('SELECT id FROM products ORDER BY id LIMIT 1').get();
    await a.post(`/api/projects/${pid}/material-requests`, { items: [{ product_id: s2.id, qty: 1 }] });
    const mr = db.prepare('SELECT MAX(id) i FROM material_requests').get().i;
    for (const [type, id] of [['proforma', pf.id], ['payment_request', pr.id], ['document', docId], ['project_stage', stage], ['material_request', mr]]) {
      const r = await submit(type, id, null, 'delete');
      assert.equal(r.status, 400, `${type}: a delete request is refused when made`);
    }
    assert.equal(db.prepare('SELECT COUNT(*) n FROM approvals WHERE entity_type = ? AND entity_id = ?').get('payment_request', pr.id).n, 1, 'no orphan approval');
    const task = (await a.post('/api/tasks', { title: 'Т', project_id: pid })).data;
    const att = (await a.post('/api/attendance', { project_id: pid, worker: 'Петър', work_date: '2026-12-03', hours: 8 })).data;
    applied(await cr('task', task.id, {}, 'delete'), 'task delete');
    applied(await cr('attendance', att.id, {}, 'delete'), 'attendance delete');
    assert.equal(db.prepare('SELECT COUNT(*) n FROM tasks WHERE id = ?').get(task.id).n, 0);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM attendance WHERE id = ?').get(att.id).n, 0);
  } finally { await t.stop(); }
});

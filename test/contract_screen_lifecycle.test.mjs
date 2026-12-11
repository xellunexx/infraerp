// 1.1 (дизайн „Договорът в екрана“, 10.12.2026): договорът минава проект → одобрение → подпис от своя екран.
// Договор в работни дни не иска ръчни дати за монтажа при подпис — монтажът идва от изчислителя след Ден 0,
// а линейният график получава дати, когато изчислителят ги има (платен аванс). Един източник за датите.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { start, seedOffer, calendarDays } from './helpers.mjs';

async function workingContract(t, extra = {}) {
  const a = t.admin, s = await seedOffer(t); await a.post(`/api/offers/${s.offer.id}/confirm`); t.sync();
  const pid = t.db.prepare('SELECT MAX(id) i FROM projects').get().i;
  const c0 = (await a.get(`/api/projects/${pid}/contract`)).data;
  const r = await a.patch(`/api/projects/${pid}/contract`, { days_unit: 'working', prod_delivery_days: 20, internal_prod_days: 17, install_days: 19, final_payment_days: 14, advance_pct: 50, row_version: c0.row_version, ...extra });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  for (const x of ['submit', 'approve']) assert.equal((await a.post(`/api/projects/${pid}/contract/${x}`, {})).status, 200, x);
  return pid;
}

test('a working-day contract is signed without typed montage dates; the schedule waits for the engine', async () => {
  const t = await start();
  try {
    const a = t.admin, pid = await workingContract(t);
    const r = await a.post(`/api/projects/${pid}/contract/sign`, { signed_on: '2026-11-20' });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    t.sync();
    const c = t.db.prepare('SELECT status, install_start, install_deadline FROM contracts WHERE project_id = ?').get(pid);
    assert.deepEqual([c.status, c.install_start, c.install_deadline], ['signed', null, null]);
    assert.equal(t.db.prepare('SELECT COUNT(*) n FROM schedule_items WHERE project_id = ? AND start_date IS NOT NULL').get(pid).n, 0, 'no guessed dates before Ден 0');
    const events = t.db.prepare("SELECT status, last_error FROM events WHERE type = 'contract.signed'").all();
    assert.deepEqual(events.map(e => e.status), ['processed'], JSON.stringify(events));
    // the advance is paid: Ден 0 exists, the montage window comes from the engine and the schedule is dated from it
    const pf = t.db.prepare("SELECT id FROM proformas WHERE project_id = ? AND kind = 'advance'").get(pid);
    assert.equal((await a.post(`/api/proformas/${pf.id}/paid`, { paid_at: '2026-11-24' })).status, 200);
    t.sync();
    const view = (await a.get(`/api/projects/${pid}/contract`)).data;
    assert.ok(view.terms.install_start.value, 'engine gives the montage start');
    const first = t.db.prepare('SELECT start_date FROM schedule_items WHERE project_id = ? AND start_date IS NOT NULL ORDER BY start_date LIMIT 1').get(pid);
    assert.equal(first?.start_date, view.terms.install_start.value, 'the schedule starts where the engine starts the montage');
    const p = t.db.prepare('SELECT planned_start, planned_end FROM projects WHERE id = ?').get(pid);
    assert.deepEqual([p.planned_start, p.planned_end], [view.terms.install_start.value, view.terms.install_end.value]);
  } finally { await t.stop(); }
});

test('a calendar-day contract still needs the montage window at signing', async () => {
  const t = await start();
  try {
    const a = t.admin, s = await seedOffer(t); await a.post(`/api/offers/${s.offer.id}/confirm`); t.sync();
    const pid = t.db.prepare('SELECT MAX(id) i FROM projects').get().i;
    const c0 = (await a.get(`/api/projects/${pid}/contract`)).data;
    calendarDays(t);   // an older calendar-day contract (decision 1, 11.12.2026: new ones count working days)
    await a.patch(`/api/projects/${pid}/contract`, { advance_pct: 50, row_version: c0.row_version });
    for (const x of ['submit', 'approve']) await a.post(`/api/projects/${pid}/contract/${x}`, {});
    assert.equal((await a.post(`/api/projects/${pid}/contract/sign`, { signed_on: '2026-11-20' })).status, 400);
    assert.equal((await a.post(`/api/projects/${pid}/contract/sign`, { signed_on: '2026-11-20', install_start: '2026-12-01', install_deadline: '2026-12-20' })).status, 200);
  } finally { await t.stop(); }
});

test('the contract screen carries the lifecycle actions (regression guard: the branch had lost them)', () => {
  const src = fs.readFileSync(new URL('../web/src/pages/contract/ContractScreen.tsx', import.meta.url), 'utf8');
  for (const action of ['submit', 'approve', 'return', 'sign']) assert.match(src, new RegExp(`contract/\\$\\{[^}]+\\}|contract/${action}`), action);
  for (const label of ['Изпрати за одобрение', 'Одобри', 'Върни за корекция', 'Отбележи като подписан']) assert.ok(src.includes(label), label);
});

test('the contract screen ends with Section А (read, confirmed facts) and Section Б (1.2)', () => {
  const screen = fs.readFileSync(new URL('../web/src/pages/contract/ContractScreen.tsx', import.meta.url), 'utf8');
  const docs = fs.readFileSync(new URL('../web/src/pages/contract/ContractDocuments.tsx', import.meta.url), 'utf8');
  assert.match(screen, /<ContractDocuments\b/);
  for (const s of ["fd.append('section', section)", '/document-facts/${f.id}/${action}', '/documents/${doc.id}/facts', 'Секция А', 'Секция Б', 'подписан от двете страни']) assert.ok(docs.includes(s), s);
  assert.match(docs, /accept=\{ACCEPT\}/);
  assert.ok(!/image\//.test(docs.match(/const ACCEPT = [^\n]+/)[0]), 'the screen picks Word and PDF only');
});

test('the contract screen shows the version history and opens a version (1.5)', async () => {
  const screen = fs.readFileSync(new URL('../web/src/pages/contract/ContractScreen.tsx', import.meta.url), 'utf8');
  const vers = fs.readFileSync(new URL('../web/src/pages/contract/ContractVersions.tsx', import.meta.url), 'utf8');
  assert.match(screen, /<ContractVersions\b/);
  assert.ok(vers.includes('/contract-versions/${v.id}'));
  const t = await start();
  try {
    const a = t.admin, pid = await workingContract(t);
    const d = (await a.get(`/api/projects/${pid}/contract`)).data;
    assert.deepEqual(d.versions.map(v => v.version), [1], 'approval creates v1');
    const v = (await a.get(`/api/contract-versions/${d.versions[0].id}`)).data;
    assert.ok(Array.isArray(v.snapshot.lines) && v.snapshot.lines.length > 0 && v.snapshot.total > 0);
  } finally { await t.stop(); }
});

test('zone 2 chooses the unit of the terms and says „р.д.“ only for working days (2.1/2.2)', () => {
  const src = fs.readFileSync(new URL('../web/src/pages/contract/ContractScreen.tsx', import.meta.url), 'utf8');
  // decision 1 (11.12.2026): the calendar option shows only on a contract already counted in calendar days
  assert.ok(src.includes('Сроковете се броят в') && src.includes('<option value="working">Работни дни</option>')
    // decision 19 (C1-02): a signed calendar-day contract keeps its unit; an unsigned one is told to switch
    && src.includes(`{d.days_unit === 'calendar' && <option value="calendar">{d.status === 'signed' ? 'Календарни дни (сключен по стария начин)' : 'Календарни дни (стар начин — сменете на работни дни)'}</option>}`));
  assert.ok(!/label=\{?['"`][^'"`]*р\.д\./.test(src), 'no field label hard-codes р.д.');
  for (const s of ['(от осчетоводен аванс)', '(от подписване)', 'Очаква аванс']) assert.ok(src.includes(s), s);
  const sched = fs.readFileSync(new URL('../web/src/pages/contract/PaymentSchedule.tsx', import.meta.url), 'utf8');
  assert.ok(sched.includes('/proformas/${m.proforma_id}/sent'), 'Accounting records the sending day from the schedule');
});

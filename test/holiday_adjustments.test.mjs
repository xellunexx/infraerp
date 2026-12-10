// 2.4 (дизайн „Договорът в екрана“, 10.12.2026): решенията на МС за почивни и работни дни се въвеждат в Настройки и
// влизат във всеки срок в работни дни при следващото четене (изчислителят не пази изчислени дати).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { start, seedOffer } from './helpers.mjs';

test('decree days: list, add (rest on a weekday, work on a weekend), remove; the contract terms follow', async () => {
  const t = await start();
  try {
    const a = t.admin, s = await seedOffer(t); await a.post(`/api/offers/${s.offer.id}/confirm`); t.sync();
    const pid = t.db.prepare('SELECT MAX(id) i FROM projects').get().i;
    const c0 = (await a.get(`/api/projects/${pid}/contract`)).data;
    // a service contract: montage right after Ден 0, so no PAUSE (which would anchor to today) blurs the test
    await a.patch(`/api/projects/${pid}/contract`, { days_unit: 'working', subject_kind: 'service_only', advance_pct: 50, install_days: 5, final_payment_days: 10, row_version: c0.row_version });
    for (const x of ['submit', 'approve']) await a.post(`/api/projects/${pid}/contract/${x}`, {});
    await a.post(`/api/projects/${pid}/contract/sign`, { signed_on: '2026-11-20' });
    const pf = t.db.prepare("SELECT id FROM proformas WHERE project_id = ? AND kind = 'advance'").get(pid);
    await a.post(`/api/proformas/${pf.id}/paid`, { paid_at: '2026-11-24' });
    t.sync();
    const before = (await a.get(`/api/projects/${pid}/contract`)).data.terms.install_end.value;
    assert.equal(before, '2026-12-01', 'Ден 0 24.11 + 5 р.д. монтаж (25.11–01.12)');

    assert.deepEqual((await a.get('/api/holiday-adjustments')).data, []);
    assert.equal((await a.post('/api/holiday-adjustments', { day: '2026-11-28', kind: 'rest', name: 'x' })).status, 400, 'a Saturday is already a day off');
    assert.equal((await a.post('/api/holiday-adjustments', { day: '2026-11-25', kind: 'work', name: 'x' })).status, 400, 'a Wednesday is already a working day');
    assert.equal((await a.post('/api/holiday-adjustments', { day: '2026-11-25', kind: 'rest' })).status, 400, 'the decree is named');
    const r = await a.post('/api/holiday-adjustments', { day: '2026-11-25', kind: 'rest', name: 'РМС № 1/2026' });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal((await a.post('/api/holiday-adjustments', { day: '2026-11-25', kind: 'rest', name: 'пак' })).status, 400, 'one decision per day');
    const after = (await a.get(`/api/projects/${pid}/contract`)).data.terms.install_end.value;
    assert.equal(after, '2026-12-02', `a rest day inside the term moves the end (${before} → ${after})`);

    const tech = await t.mkUser('tech1', 'technical');
    assert.equal((await tech.post('/api/holiday-adjustments', { day: '2026-12-02', kind: 'rest', name: 'x' })).status, 403, 'only Settings writers');
    assert.equal((await a.del('/api/holiday-adjustments/2026-11-25')).status, 200);
    assert.equal((await a.get(`/api/projects/${pid}/contract`)).data.terms.install_end.value, before);

    const ui = fs.readFileSync(new URL('../web/src/pages/Admin.tsx', import.meta.url), 'utf8');
    assert.ok(ui.includes('/holiday-adjustments') && ui.includes('Решения на МС'), 'the Settings screen');
  } finally { await t.stop(); }
});

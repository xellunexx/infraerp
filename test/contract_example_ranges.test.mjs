import test from 'node:test';
import assert from 'node:assert/strict';
import { start } from './helpers.mjs';
import { seedExample } from './contract_example_seed.mjs';
import { contractCalendar } from '../server/calendar.js';

const TODAY = '2027-01-15';
const user = { perms: { projects: { read: true }, contracts: { read: true }, finance: { read: true }, logistics: { read: true }, technical: { read: true } } };

async function exampleCalendar(t, pid) {
  const c = (await t.admin.get(`/api/projects/${pid}/contract`)).data;
  return contractCalendar(t.db, user, pid, c, TODAY);
}
const deliveriesLane = cal => cal.lanes.find(l => l.key === 'deliveries');
const dlLabels = cal => deliveriesLane(cal).items.filter(i => i.id.startsWith('dl-')).map(i => i.label);

test('CTR-2026-005 example: supplier rows are order-to-arrival ranges', async () => {
  const t = await start();
  try {
    const { pid } = await seedExample(t);
    const lane = deliveriesLane(await exampleCalendar(t, pid));
    const names = ['„Хъс“ ООД', '„Евронастилки“ ЕООД', '„Парк Дизайн“ АД'];
    const got = Object.fromEntries(names.map(name => {
      const row = lane.items.find(i => i.id.startsWith('so-') && i.label === name);
      return [name, row && { kind: row.kind, start: row.start, end: row.end }];
    }));
    assert.deepEqual(got, {
      '„Хъс“ ООД': { kind: 'range', start: '2026-12-02', end: '2026-12-22' },
      '„Евронастилки“ ЕООД': { kind: 'range', start: '2026-12-05', end: '2026-12-23' },
      '„Парк Дизайн“ АД': { kind: 'range', start: '2026-12-10', end: '2027-01-06' },
    });
  } finally { await t.stop(); }
});

test('CTR-2026-005 example: single supplier deliveries fold into supplier rows', async () => {
  const t = await start();
  try {
    const { pid } = await seedExample(t);
    assert.deepEqual({ labels: dlLabels(await exampleCalendar(t, pid)) }, { labels: [] });

    const so = t.db.prepare("SELECT id FROM supplier_orders WHERE code = 'SO-EX-3'").get();
    const soi = t.db.prepare('SELECT id, project_line_id FROM supplier_order_items WHERE order_id = ?').get(so.id);
    const dlIns = t.db.prepare(`INSERT INTO deliveries(code, project_id, supplier_order_id, planned_date, status, delivered_on, expected_arrival, origin)
      VALUES (?,?,?,?,?,?,?,?)`);
    const did = Number(dlIns.run('DL-EX-3B', pid, so.id, '2027-01-12', 'planned', null, '2027-01-12', 'supplier_order').lastInsertRowid);
    t.db.prepare('INSERT INTO delivery_items(delivery_id, supplier_order_item_id, project_line_id, qty) VALUES (?,?,?,?)')
      .run(did, soi.id, soi.project_line_id, 1);
    dlIns.run('DL-EX-FREE', pid, null, '2027-01-13', 'planned', null, '2027-01-13', 'manual');

    const labels = dlLabels(await exampleCalendar(t, pid)).sort();
    assert.deepEqual({ labels }, { labels: ['DL-EX-3B', 'DL-EX-FREE', 'DL-SO-EX-3'] });
  } finally { await t.stop(); }
});

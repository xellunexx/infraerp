// DESIGN §5.1 / §9 T1: working-day calendar — official holidays (fixed days, Orthodox Easter, weekend transfer)
// plus decree changes kept in holiday_adjustments. Pure date math in server/calc.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { openDb } from '../server/db.js';
import { bgHolidays, addWorkdays, nextWorkday, isWorkday, workCalendar } from '../server/calc.js';

test('Bulgarian holidays with Orthodox Easter and weekend transfer', () => {
  const h26 = bgHolidays(2026), h27 = bgHolidays(2027);
  for (const d of ['2026-04-10', '2026-04-11', '2026-04-12', '2026-04-13']) assert.ok(h26.has(d), `Easter 2026: ${d}`);
  assert.ok(h26.has('2026-12-28'), '26.12.2026 is a Saturday → 28.12.2026 is the rest day');
  assert.ok(h26.has('2026-12-24') && h26.has('2026-12-25') && h26.has('2026-12-26') && h26.has('2026-01-01') && h26.has('2026-03-03'));
  assert.ok(h27.has('2027-05-02'), 'Orthodox Easter 2027');
  assert.ok(h27.has('2027-05-04'), '01.05.2027 is Holy Saturday and a Saturday → 04.05.2027 is the rest day');
  assert.equal(h27.has('2027-05-03'), true, 'Easter Monday 2027');
  assert.equal(h26.has('2026-12-29'), false);
  assert.equal(h26.has('2026-04-14'), false);
});

test('addWorkdays counts working days only', () => {
  assert.equal(addWorkdays('2026-12-01', 17), '2026-12-29');
  assert.equal(addWorkdays('2026-12-30', 3), '2027-01-05');
  assert.equal(addWorkdays('2027-01-04', -5), '2026-12-22');
  assert.equal(addWorkdays('2027-01-06', 18), '2027-02-01');
  assert.equal(addWorkdays('2026-11-28', 5), '2026-12-04', 'start on a Saturday');
  assert.equal(nextWorkday('2026-12-23'), '2026-12-29');
  assert.equal(addWorkdays('2026-12-01', 0), '2026-12-01');
  assert.equal(isWorkday('2026-12-28'), false);
  assert.equal(isWorkday('2026-12-29'), true);
  assert.equal(isWorkday('2026-12-05'), false, 'Saturday');
  assert.equal(addWorkdays(null, 3), null);
});

test('decree adjustments: an added rest day and a working Saturday change the count', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wd-')), db = openDb(path.join(dir, 't.db'));
  try {
    assert.equal(workCalendar(db).addWorkdays('2026-12-30', 3), '2027-01-05', 'no adjustment yet');
    db.prepare(`INSERT INTO holiday_adjustments (day, kind, name) VALUES ('2027-01-04', 'rest', 'Решение на МС')`).run();
    const cal = workCalendar(db);
    assert.equal(cal.isWorkday('2027-01-04'), false);
    assert.equal(cal.addWorkdays('2026-12-30', 3), '2027-01-06');
    db.prepare(`INSERT INTO holiday_adjustments (day, kind, name) VALUES ('2027-01-09', 'work', 'Отработване')`).run();
    const cal2 = workCalendar(db);
    assert.equal(cal2.isWorkday('2027-01-09'), true, 'working Saturday');
    assert.equal(cal2.addWorkdays('2027-01-07', 2), '2027-01-09');
    assert.equal(addWorkdays('2027-01-07', 2), '2027-01-11', 'the plain calendar has no decree days');
    assert.throws(() => db.prepare(`INSERT INTO holiday_adjustments (day, kind, name) VALUES ('2027-01-10', 'odd', 'x')`).run());
  } finally { db.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

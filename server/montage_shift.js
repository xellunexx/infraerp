// Решение 10 (11.12.2026, Указания „Логистика“ L1-69): забава от производител (или на пътя) мести само вътрешния план —
// монтажните дейности в линейния график на позициите от поръчката, които биха започнали преди стоката да е на обекта.
// Договорните срокове не се пипат; Техническият р-л получава предупреждение (и предложение за анекс при нужда).
// Пише се през единствения път за промяна на дейност (editors.js → editScheduleItem): одит, история, събитие.
import { editorOf } from './editors.js';
import { emit } from './core.js';
import { workCalendar, orderTermsOf } from './calc.js';

/** Moves the montage rows of an order's КС positions to start the working day after `arrival` (keeping their length in
 *  working days). Returns the rows moved. Nothing moves when there is no arrival or no row starts before it. */
export function shiftMontagePlan(db, user, order, arrival = orderTermsOf(db, order).terms.expected_arrival, cause = 'producer_delay') {
  if (!arrival) return [];
  const cal = workCalendar(db), edit = editorOf(db, 'schedule_item');
  if (!edit) return [];
  const rows = db.prepare(`SELECT s.* FROM schedule_items s WHERE s.project_id = ? AND s.start_date IS NOT NULL AND s.start_date <= ?
    AND s.project_line_id IN (SELECT project_line_id FROM supplier_order_items WHERE order_id = ?) ORDER BY s.start_date, s.id`).all(order.project_id, arrival, order.id);
  const start = cal.addWorkdays(arrival, 1);
  const moved = [];
  for (const s of rows) {
    // the row's length in working days (a one-day row stays one day)
    let len = 0;
    if (s.end_date && s.end_date > s.start_date) for (let d = s.start_date; d < s.end_date; d = cal.addWorkdays(d, 1)) len++;
    const end = len > 0 ? cal.addWorkdays(start, len) : start;
    edit.fn(user, s.id, { start_date: start, end_date: end, row_version: s.row_version });
    moved.push({ id: s.id, name: s.name, from: s.start_date, to: start, end });
  }
  if (moved.length) emit(db, user, { type: 'schedule.shifted_by_delay', origin: 'logistics', project_id: order.project_id, entity_type: 'supplier_order', entity_id: order.id,
    dedupe_key: `schedule.shifted_by_delay:${order.id}:${arrival}:${moved.map(m => m.id).join(',')}`, next: { arrival, cause, moved }, affected: ['technical'] });
  return moved;
}

// Състоянието на един курс — едно място за статуса от 7-те, датата и какво е тя. Четат го списъкът „Доставки“, картонът,
// табът „Логистика“ на обекта, календарът на договора и броячите в портфолиото (L2-71: едни и същи 7 статуса навсякъде).
import { supplierOrderPhase, ORDER_PHASE_LABELS } from './calc.js';
import { orderDeadlineOf } from './terms.js';
import { localToday } from './payments.js';

/** `d` is a deliveries row. Returns the trip's order and its phase, the one date of the trip and what it is, and the status
 *  key/label of the 7. A trip of an order is red by the order's rule (calc.js orderPhase: deadline, road delay, producer
 *  delay, arrival past the deadline) and by its own date passing; a trip typed by hand only by its own date passing. */
export function deliveryState(db, d, today = localToday()) {
  const o = d.supplier_order_id ? db.prepare('SELECT * FROM supplier_orders WHERE id = ?').get(d.supplier_order_id) : null;
  const m = o ? supplierOrderPhase(db, o, today) : null, terms = m?.terms || null;
  const deadline = o ? orderDeadlineOf(db, d.project_id) : null;
  // L2-54/91: a road delay is reported on a trip and written to its arrival — it is that trip's (review wf_406a3f68, L5): a
  // trip with its own other arrival keeps it and is not red by another trip's road
  const road = terms?.road_delay && (d.expected_arrival == null || d.expected_arrival === terms.road_delay.value) ? terms.road_delay : null;
  const live = !['delivered', 'cancelled'].includes(d.status);
  // L2-28 / L1-31: the ППП once delivered; on the road (or with a departure set) the trip's arrival; before it leaves a
  // forecast from production and readiness
  const date = d.status === 'delivered' ? d.delivered_on : d.status === 'in_transit' ? d.expected_arrival || road?.value || terms?.expected_arrival || null
    : d.expected_arrival || road?.value || terms?.expected_arrival || terms?.forecast_arrival || d.planned_date || null;
  const left = d.status === 'in_transit' || !!d.departure_date;
  const date_kind = d.status === 'delivered' ? (d.delivered_on ? 'Реална (ППП)' : null) : !date ? null
    : left || road ? 'Очаквана' : o ? 'Прогноза' : 'Планирана';
  const at_risk = !!(live && o && deadline && date && date > deadline);
  // L2-93 (review wf_406a3f68, L0): a trip of an order that has not left is judged by the order's rule — its release date or a
  // formula arrival passing is no lateness; its own date counts once it left or carries an arrival of its own
  const ownDate = !o || left || d.expected_arrival != null;
  const late = live && (!!(o && (at_risk || road || (deadline && today > deadline) || m.ph.goods_late)) || (ownDate && !!date && date < today));
  const status_key = d.status === 'cancelled' ? 'cancelled' : d.status === 'delivered' ? 'delivered' : late ? 'late' : d.status === 'in_transit' ? 'in_transit' : o ? 'seeking_transport' : 'planned';
  const status_label = status_key === 'planned' ? 'Планирана' : ORDER_PHASE_LABELS[status_key];
  return { order: o, m, terms, deadline, road, live, date, date_kind, at_risk, late, status_key, status_label };
}

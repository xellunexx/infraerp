// т.4, 5, 14: „Календар на договора" — one source for every place that shows the contract on a time line
// (Договор и приложения, Разплащателен график, Финанси). Everything is read from the records themselves:
// the contract view (signing, advance, terms in days, final deadline), the payment stages and the ledger, deliveries, the linear schedule.
// Nothing is stored here. Amounts are left out for whoever may not see money.
import { can, canSeeMoney } from './core.js';
import { scheduleStatus, supplierOrderPhase } from './calc.js';
import { recordLink } from './links.js';

const DAY = 86400000;
const plus = (iso, days) => new Date(Date.parse(iso) + Math.round(Number(days)) * DAY).toISOString().slice(0, 10);

/** @returns {{ today, lanes: { key, title, items: { id, kind:'point'|'range', date?, start?, end?, label, sub?, state, link? }[] }[] }} */
export function contractCalendar(db, user, projectId, c, today = new Date().toISOString().slice(0, 10)) {
  const money = canSeeMoney(user);
  const lanes = [];
  const contractLink = `/projects/${projectId}?tab=contract`;

  // ---- the contract: signing, advance, production + delivery, installation, final deadline
  if (c) {
    const it = [];
    const unpaid = (c.payments || []).some(p => p.gross !== 0 && !p.paid_at);
    if (c.signed_on) it.push({ id: 'signed', kind: 'point', date: c.signed_on, label: 'Подписан', state: 'done', link: contractLink });
    if (c.advance_paid_at) it.push({ id: 'advance', kind: 'point', date: c.advance_paid_at, label: 'Потвърден аванс', state: 'done', link: contractLink });
    const rangeState = (start, end) => end < today ? 'done' : today >= start ? 'active' : 'pending';
    if (c.terms) {
      // working-day contract: the engine's own terms — production, the PAUSE span, delivery, montage (т.4/T8c)
      const T = c.terms, span = (id, start, end, label, extra = {}) => {
        if (start && end) it.push({ id, kind: 'range', start, end: end < start ? start : end, label, state: rangeState(start, end), link: contractLink, ...extra });
      };
      span('production', T.prod_start?.value, T.prod_end?.value, 'Производство');
      if (T.pause?.active) {
        const reasons = (T.pause.reasons || []).map(r => ({ payment: 'Очаква междинно плащане', readiness: 'Очаква писмо за готовност' }[r] || r)).join(' / ');
        it.push({ id: 'pause', kind: 'range', start: T.pause.from, end: T.pause.lift || T.pause.from, label: 'ПАУЗА', sub: reasons, state: T.pause.open ? 'late' : 'done', link: contractLink });
      }
      span('delivery', T.delivery_start?.value, T.delivery_deadline?.value, 'Доставка');
      span('install', T.install_start?.value, T.install_end?.value, 'Монтаж');
    } else {
      if (c.deadline_start && c.prod_delivery_days != null) {
        const end = plus(c.deadline_start, c.prod_delivery_days);
        it.push({ id: 'production', kind: 'range', start: c.deadline_start, end, label: 'Производство и доставка', state: end < today ? 'done' : today >= c.deadline_start ? 'active' : 'pending', link: contractLink });
      } else if (c.delivery_due) it.push({ id: 'delivery_due', kind: 'point', date: c.delivery_due, label: 'Доставка до (прогноза)', state: 'pending', link: contractLink });
      const iStart = c.install_start, iEnd = c.install_deadline || c.final_deadline;
      if (iStart && iEnd) it.push({ id: 'install', kind: 'range', start: iStart, end: iEnd < iStart ? iStart : iEnd, label: 'Монтаж', state: iEnd < today ? 'done' : today >= iStart ? 'active' : 'pending', link: contractLink });
      if (c.final_deadline) it.push({ id: 'final', kind: 'point', date: c.final_deadline, label: 'Краен срок', state: c.final_deadline < today ? (unpaid ? 'late' : 'done') : 'pending', link: contractLink });
    }
    lanes.push({ key: 'contract', title: 'Договор', items: it });

    // ---- payments: every stage on its date — paid on the bank date, otherwise its due date; overdue when unpaid past due
    const pay = [];
    for (const p of c.payments || []) {
      if (p.gross === 0) continue;
      // working-day: the engine computes every due date, so no stage is ever undated
      const due = c.terms ? (p.due?.value || p.due_on) : p.due_on;
      const date = p.paid_at || due;
      const amount = money && p.gross != null ? p.gross : null;
      const state = p.paid_at ? 'done' : due && due < today ? 'late' : p.paid > 0 ? 'active' : 'pending';
      const sub = [p.paid_at ? 'платено' : p.paid > 0 ? 'частично' : due ? 'падеж' : null, p.due_note && !p.paid_at ? p.due_note : null].filter(Boolean).join(' · ');
      if (date) pay.push({ id: `pay-${p.id}`, kind: 'point', date, label: p.label, sub, amount, state, link: contractLink });
      else pay.push({ id: `pay-${p.id}`, kind: 'undated', label: p.label, sub: p.due_note || 'без дата', amount, state, link: contractLink });
    }
    lanes.push({ key: 'payments', title: 'Плащания', items: pay });
  }

  // ---- deliveries (Logistics' records) — on their planned date; for a working-day contract the lane
  // heads the engine's delivery deadline and carries one sub-row per supplier from the procurement records
  if (can(user, 'logistics')) {
    const items = [];
    let header = {};
    const foldedDeliveries = new Set();
    if (c?.terms) {
      const sos = db.prepare(`SELECT * FROM supplier_orders WHERE project_id = ? ORDER BY id`).all(projectId);
      const done = sos.filter(o => o.status === 'delivered').length;
      const realDelivery = db.prepare(`SELECT MAX(delivered_on) d FROM deliveries WHERE project_id = ? AND status = 'delivered' AND delivered_on IS NOT NULL`).get(projectId).d || null;
      header = { deadline: c.terms.delivery_deadline?.value ?? null, counter: `${done}/${sos.length}`, real_delivery: realDelivery };
      const deliveredOn = db.prepare(`SELECT MAX(delivered_on) d FROM deliveries WHERE supplier_order_id = ? AND status = 'delivered' AND delivered_on IS NOT NULL`);
      for (const o of sos) {
        const est = o.advance_paid_at && (o.prod_days || o.transport_days) ? plus(o.advance_paid_at, (o.prod_days || 0) + (o.transport_days || 0)) : null;
        const { ph, terms, deliveries: orderDeliveries } = supplierOrderPhase(db, o, today);
        const ppp = deliveredOn.get(o.id).d || null;
        const eta = terms?.expected_arrival || est || null;
        const transitLate = ph.phase === 'in_transit' && eta && eta < today;
        const st = ph.late || transitLate ? 'late' : { delivered: 'done', in_transit: 'active', in_production: 'active', not_ordered: 'pending', awaiting_advance: 'pending',
          ready_hold: 'pending', seeking_transport: 'pending', cancelled: 'cancelled' }[ph.phase] || 'pending';
        const start = terms?.advance_booked_at || o.ordered_on || null;
        let end = eta || ppp || null;
        if (start && end && end < start) end = start;
        const live = orderDeliveries.filter(d => d.status !== 'cancelled');
        const soleLive = live.length === 1 ? live[0] : null;
        if (soleLive) foldedDeliveries.add(soleLive.id);
        const date = ppp || eta || est || String(o.created_at || '').slice(0, 10) || today;
        const row = { id: `so-${o.id}`, kind: start && end ? 'range' : 'point', date, label: o.supplier, sub: ph.label,
          ppp, eta, state: st, link: soleLive ? recordLink('delivery', soleLive.id, projectId) : contractLink };
        if (start && end) Object.assign(row, { start, end });
        items.push(row);
      }
    }
    const rows = db.prepare(`SELECT id, code, planned_date, status, kind, supplier_order_id FROM deliveries WHERE project_id = ? AND planned_date IS NOT NULL ORDER BY planned_date`).all(projectId);
    items.push(...rows.filter(d => !foldedDeliveries.has(d.id)).map(d => ({ id: `dl-${d.id}`, kind: 'point', date: d.planned_date, label: d.code,
      sub: { planned: 'планирана', in_transit: 'на път', delivered: 'доставена', cancelled: 'отменена' }[d.status] || d.status,
      state: d.status === 'delivered' ? 'done' : d.status === 'cancelled' ? 'cancelled' : d.planned_date < today ? 'late' : d.status === 'in_transit' ? 'active' : 'pending',
      link: recordLink('delivery', d.id, projectId) })));
    lanes.push({ key: 'deliveries', title: 'Доставки', ...header, items });
  }

  // ---- activities of the linear schedule (Technical) — out-of-contract work is marked
  if (can(user, 'technical')) {
    const items = scheduleStatus(db, projectId, today).filter(s => s.start_date && s.end_date);
    lanes.push({ key: 'activities', title: 'Дейности', items: items.map(s => ({ id: `sc-${s.id}`, kind: 'range', start: s.start_date, end: s.end_date, label: s.crew && /^\d+$/.test(String(s.crew).trim()) ? `${s.name} · ${String(s.crew).trim()} души` : s.crew ? `${s.name} · ${s.crew}` : s.name,
      sub: s.amendment_id ? 'извън договора' : s.pct != null ? `${Math.round(s.pct)}%` : null,
      state: s.pct >= 100 ? 'done' : s.late_days > 0 ? 'late' : today >= s.start_date ? 'active' : 'pending', extra: !!s.amendment_id,
      link: recordLink('schedule_item', s.id, projectId) })) });
  }
  return { today, lanes };
}

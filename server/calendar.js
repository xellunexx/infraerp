// т.4, 5, 14 + заданието „Договор и Финанси“, ч.5 т.1 (Зона 4): „Календар на договора" — one source for every place that
// shows the contract on a time line (Договор и приложения, Разплащателен график, Финанси). Everything is read from the
// records themselves: the contract view (signing from Section А, advance, terms in days), the payment stages as zone 3 states
// them, Logistics' orders per supplier of the КС and the ППП of Section А, the linear schedule. Nothing is stored here.
// Amounts are left out for whoever may not see money.
import { can, canSeeMoney } from './core.js';
import { scheduleStatus, supplierOrderPhase } from './calc.js';
import { stageStatus } from './payments.js';
import { recordLink } from './links.js';

const DAY = 86400000;
const plus = (iso, days) => new Date(Date.parse(iso) + Math.round(Number(days)) * DAY).toISOString().slice(0, 10);
// C34-61/62: a supplier sub-row speaks the one Logistics status machine (DESIGN §4) in the six colours of the spec:
// grey — not ordered / waits its advance; blue — in production; yellow — ready, waits transport or the PAUSE;
// purple — on the road; green — delivered; red — late.
const SUPPLIER_STATE = { not_ordered: 'pending', ordered: 'pending', awaiting_advance: 'pending', technical: 'pending', in_production: 'active', ready_hold: 'ready',
  seeking_transport: 'ready', in_transit: 'transit', delivered: 'done', late: 'late', cancelled: 'cancelled' };
// how far an order has come: a supplier with several orders stands where its least advanced live order stands
const PHASE_RANK = ['not_ordered', 'ordered', 'technical', 'awaiting_advance', 'in_production', 'ready_hold', 'seeking_transport', 'in_transit', 'delivered'];
const rank = ph => { const i = PHASE_RANK.indexOf(ph); return i < 0 ? 0 : i; };
// C34-76: the payments speak zone 3's own state of a stage
const PAY_STATE = { paid: 'done', partial: 'partial', overdue: 'late', upcoming: 'pending' };
const NOT_ORDERED = 'Не е поръчано';

/** @returns {{ today, lanes: { key, title, items: { id, kind:'point'|'range'|'undated', date?, start?, end?, label, sub?, state, link? }[] }[] }} */
export function contractCalendar(db, user, projectId, c, today = new Date().toISOString().slice(0, 10)) {
  const money = canSeeMoney(user);
  const lanes = [];
  const contractLink = `/projects/${projectId}?tab=contract`;

  // ---- the contract: signing, advance, production + delivery, installation, final deadline
  if (c) {
    const it = [];
    const unpaid = (c.payments || []).some(p => p.gross !== 0 && !p.paid_at);
    const advancePct = Number(c.advance_pct) || 0;
    // C34-46: „Подписан“ comes from the signed contract in Section А. While the paper is not back and the advance is paid
    // (the signing typed in the system started the advance) it is not shown; a later upload adds it.
    const signed = c.section_a_signed || (c.signed_on && !(advancePct > 0 && c.advance_paid_at) ? c.signed_on : null);
    if (signed) it.push({ id: 'signed', kind: 'point', date: signed, label: 'Подписан', sub: c.section_a_signed ? 'Секция А' : null, state: 'done', link: contractLink });
    // „Потвърден аванс“ — hidden at Аванс % = 0
    if (c.advance_paid_at && advancePct > 0) it.push({ id: 'advance', kind: 'point', date: c.advance_paid_at, label: 'Потвърден аванс', state: 'done', link: contractLink });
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

    // ---- payments (C34-75/76/77): in step with zone 3 — each stage on its bank date when paid, else on its due date, in
    // zone 3's colour (paid, partly paid, overdue, upcoming), a part payment with what is left; a stage with no date yet
    // names its rule instead of a „+N без дата“ count
    const pay = [];
    for (const p of c.payments || []) {
      if (p.gross === 0) continue;
      // working-day: the engine computes every due date, so no stage is ever undated
      const due = c.terms ? (p.due?.value || p.due_on) : p.due_on;
      const date = p.paid_at || due;
      const amount = money && p.gross != null ? p.gross : null;
      const status = stageStatus(p, due, today);
      const state = PAY_STATE[status] || 'pending';
      const remainder = money && status === 'partial' && p.remainder > 0 ? p.remainder : null;
      const sub = [p.paid_at ? 'платено' : p.paid > 0 ? 'частично' : due ? 'падеж' : null, p.due_note && !p.paid_at ? p.due_note : null].filter(Boolean).join(' · ');
      if (date) pay.push({ id: `pay-${p.id}`, kind: 'point', date, label: p.label, sub, amount, remainder, state, link: contractLink });
      else pay.push({ id: `pay-${p.id}`, kind: 'undated', label: p.label, sub: p.due_note || 'падежът още не е известен', amount, remainder, state, link: contractLink });
    }
    lanes.push({ key: 'payments', title: 'Плащания', items: pay });
  }

  // ---- deliveries (Logistics' records). For a working-day contract the lane heads the engine's delivery deadline, the real
  // delivery by the signed ППП of Section А (Logistics' delivered date as fallback, green on time / red late) and
  // „Доставчици: x/y доставени“; under it one sub-row per supplier of the КС, in the Logistics status (C34-55…63)
  if (can(user, 'logistics')) {
    const items = [];
    let header = {};
    const foldedDeliveries = new Set();
    // L2-93: every contract — counted in working or in calendar days — gets its supplier rows; the deadline is the engine's
    // delivery deadline, or the one typed on a calendar-day contract
    if (c) {
      const sos = db.prepare('SELECT * FROM supplier_orders WHERE project_id = ? ORDER BY id').all(projectId);
      // C34-58: the suppliers of the КС (the confirmed offer's lines), and any other supplier an order went to
      const ks = db.prepare(`SELECT l.supplier_id, s.name AS supplier, l.description FROM project_lines l JOIN suppliers s ON s.id = l.supplier_id
        WHERE l.project_id = ? AND l.removed = 0 ORDER BY l.sort, l.id`).all(projectId);
      const groups = [];
      const norm = s => String(s || '').trim().toLowerCase();
      const groupOf = (id, name) => {
        let g = groups.find(x => (id != null && x.supplier_id === id) || (norm(x.name) && norm(x.name) === norm(name)));
        if (!g) { g = { supplier_id: id ?? null, name, lines: [], orders: [] }; groups.push(g); }
        if (g.supplier_id == null && id != null) g.supplier_id = id;
        return g;
      };
      for (const l of ks) groupOf(l.supplier_id, l.supplier).lines.push(l.description);
      for (const o of sos) groupOf(o.supplier_id, o.supplier).orders.push(o);
      const deliveredOn = db.prepare(`SELECT MAX(delivered_on) d FROM deliveries WHERE supplier_order_id = ? AND status = 'delivered' AND delivered_on IS NOT NULL`);
      const pause = !!c.terms?.pause?.active;
      const deadline = c.terms ? c.terms.delivery_deadline?.value ?? null : c.delivery_deadline ?? null;
      let done = 0;
      groups.forEach((g, gi) => {
        // what the supplier delivers, from its КС lines (MISSED-1: „Хъс“ ООД (Съоръжения))
        const what = g.lines.length ? (g.lines.length === 1 ? g.lines[0] : `${g.lines[0]} +${g.lines.length - 1}`) : null;
        const rows = g.orders.map(o => {
          const est = o.advance_paid_at && (o.prod_days || o.transport_days) ? plus(o.advance_paid_at, (o.prod_days || 0) + (o.transport_days || 0)) : null;
          const { ph, terms, deliveries: orderDeliveries } = supplierOrderPhase(db, o, today);
          const live = orderDeliveries.filter(d => d.status !== 'cancelled');
          if (live.length === 1) foldedDeliveries.add(live[0].id);
          return { o, ph, est, ppp: deliveredOn.get(o.id).d || null, eta: terms?.expected_arrival || est || null, start: terms?.advance_booked_at || o.ordered_on || null };
        }).filter(r => r.ph.phase !== 'cancelled');
        if (!rows.length) {
          // C34-61 (1): a supplier of the КС with no order yet — grey, on the contract's delivery deadline
          items.push({ id: `sup-${gi}`, kind: 'point', date: deadline || today, label: g.name, what, sub: NOT_ORDERED, phase: 'not_ordered', state: 'pending',
            link: `/logistics?tab=orders&pid=${projectId}` });
          return;
        }
        const least = rows.reduce((a, b) => rank(b.ph.phase) < rank(a.ph.phase) ? b : a);
        const phase = least.ph.phase;
        if (phase === 'delivered') done++;
        const eta = rows.map(r => r.eta).filter(Boolean).sort().at(-1) || null;
        const ppp = phase === 'delivered' ? rows.map(r => r.ppp).filter(Boolean).sort().at(-1) || null : null;
        const late = rows.some(r => r.ph.late) || (phase === 'in_transit' && eta && eta < today);
        let state = late ? 'late' : SUPPLIER_STATE[phase] || 'pending';
        // C34-63: a ready supplier says whether it waits for transport or for the contract's PAUSE (beside the status,
        // which stays the one Logistics label — client decision 09.12.2026)
        const sub = least.ph.label;
        const hint = SUPPLIER_STATE[phase] === 'ready' ? (pause ? 'чака ПАУЗА' : 'чака транспорт') : null;
        const start = rows.map(r => r.start).filter(Boolean).sort()[0] || null;
        let end = eta || ppp || null;
        if (start && end && end < start) end = start;
        const date = ppp || eta || rows.map(r => r.est).filter(Boolean).sort().at(-1) || String(least.o.created_at || '').slice(0, 10) || today;
        // C34-60: a click opens the supplier's order in Logistics
        const row = { id: `so-${least.o.id}`, kind: start && end ? 'range' : 'point', date, label: g.name, what, sub, hint, phase, ppp, eta, state,
          orders: rows.length, link: `/logistics?tab=orders&pid=${projectId}&focus=${least.o.id}` };
        if (start && end) Object.assign(row, { start, end });
        items.push(row);
      });
      // C34-55/56: the real delivery — the latest ППП date confirmed in Section А, else the delivered date Logistics recorded
      const pppA = db.prepare(`SELECT MAX(f.value) d FROM document_facts f WHERE f.entity_type = 'contract' AND f.entity_id = ? AND f.fact = 'ppp_date' AND f.status = 'confirmed'`).get(c.id).d || null;
      const logistic = db.prepare(`SELECT MAX(delivered_on) d FROM deliveries WHERE project_id = ? AND status = 'delivered' AND delivered_on IS NOT NULL`).get(projectId).d || null;
      const real = pppA || logistic;
      header = { deadline, counter: `${done}/${groups.length}`, real_delivery: real, real_source: pppA ? 'section_a' : logistic ? 'logistics' : null,
        on_time: real && deadline ? real <= deadline : null };
    }
    const rows = db.prepare(`SELECT id, code, planned_date, status, kind, supplier_order_id FROM deliveries WHERE project_id = ? AND planned_date IS NOT NULL ORDER BY planned_date`).all(projectId);
    items.push(...rows.filter(d => !foldedDeliveries.has(d.id)).map(d => ({ id: `dl-${d.id}`, kind: 'point', date: d.planned_date, label: d.code,
      sub: { planned: 'планирана', in_transit: 'на път', delivered: 'доставена', cancelled: 'отменена' }[d.status] || d.status,
      state: d.status === 'delivered' ? 'done' : d.status === 'cancelled' ? 'cancelled' : d.planned_date < today ? 'late' : d.status === 'in_transit' ? 'transit' : 'pending',
      link: recordLink('delivery', d.id, projectId) })));
    lanes.push({ key: 'deliveries', title: 'Доставки', ...header, items });
  }

  // ---- activities (C34-64/70): „Дейности (Приложение 1 / Оферта)“ — the positions of the КС with their number; red
  // („Просрочено“) after the contract's montage end while below 100 %, an activity's own delay is a hint
  if (can(user, 'technical')) {
    const items = scheduleStatus(db, projectId, today).filter(s => s.start_date && s.end_date);
    const pos = new Map(db.prepare('SELECT id FROM project_lines WHERE project_id = ? AND removed = 0 ORDER BY sort, id').all(projectId).map((l, i) => [l.id, i + 1]));
    const installEnd = c?.terms ? c.terms.install_end?.value ?? null : c?.install_deadline || c?.final_deadline || null;
    const name = s => {
      const n = s.project_line_id != null ? pos.get(s.project_line_id) : null;
      const base = n ? `Поз. ${n} ${s.name}` : s.name;
      const crew = s.crew != null ? String(s.crew).trim() : '';
      return crew ? (/^\d+$/.test(crew) ? `${base} · ${crew} души` : `${base} · ${crew}`) : base;
    };
    lanes.push({ key: 'activities', title: 'Дейности (Приложение 1 / Оферта)', items: items.map(s => {
      const pct = s.pct != null ? Math.round(s.pct) : null;
      const overdue = (pct ?? 0) < 100 && installEnd && today > installEnd;
      const sub = s.amendment_id ? 'извън договора' : pct != null ? `${pct}%` : null;
      return { id: `sc-${s.id}`, kind: 'range', start: s.start_date, end: s.end_date, label: name(s), sub,
        behind: !overdue && s.late_days > 0 ? s.late_days : null,
        state: (pct ?? 0) >= 100 ? 'done' : overdue ? 'late' : today >= s.start_date ? 'active' : 'pending', extra: !!s.amendment_id,
        link: recordLink('schedule_item', s.id, projectId) };
    }) });
  }
  return { today, lanes };
}

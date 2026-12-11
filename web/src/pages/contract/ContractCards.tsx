import React from 'react';
import { fmtDate, fmtMoney } from '../../api';
import { Progress } from '../../ui';
import { contractEnd } from './contractEnd';

// Зона 1 — the five cards of a contract. One component, one source (the contract view GET /projects/:pid/contract):
// the contract screen and the object page show the same cards (decision 20, C1-MISSED-1).

export const SUBJECT_LABEL: Record<string, string> = { supply_install: 'Доставка и монтаж', supply_only: 'Само доставка', service_only: 'Само услуга', other: 'Друго' };

/** The terms the screen reads: the engine's on a working-day contract, else the dates typed on the contract (decision 21:
 *  an annex writes them there, and the marker names it with the date before it). */
export function termsOf(d: any) {
  const ta = d.typed_annex || {};
  const t = d.terms || { base_date: { value: d.deadline_start }, delivery_deadline: { value: d.delivery_due, annex: ta.delivery_deadline }, install_start: { value: d.install_start, annex: ta.install_start },
    install_end: { value: d.install_deadline || d.final_deadline, annex: ta.install_end } };
  const endTerm = d.subject_kind === 'supply_only' ? t.delivery_deadline : t.install_end;
  const endAnnex: string | null = endTerm?.override?.kind === 'annex' ? endTerm.override.annex_text || null : endTerm?.annex?.text || null;
  return { t, endAnnex, working: d.days_unit === 'working' };
}

/** decision 5: the agreed value with the approved annexes; the gross by the VAT rate of the settings */
export function contractValue(d: any, vatPct: number) {
  const value: number | null = d.contract_value ?? d.total ?? null;
  return { value, gross: value == null ? null : Math.round(value * (1 + vatPct / 100) * 100) / 100 };
}

export function ContractCards({ d, cur, vatPct, inPlace = true, contractLink }: { d: any; cur: string; vatPct: number; inPlace?: boolean; contractLink?: React.ReactNode }) {
  const { t, endAnnex, working } = termsOf(d);
  const { value, gross } = contractValue(d, vatPct);
  const end = contractEnd(d);
  const progressPct = d.progress_pct ?? 0;
  const progressState = progressPct >= 100 ? '(изпълнен)' : progressPct > 0 ? '(в процес)' : '(предстои)';
  return <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 12, marginBottom: inPlace ? 14 : 0 }}>
    <div className="kpi"><div className="label">ИЗПЪЛНЕНИЕ</div>
      <div className="value">{progressPct}%</div>
      <div className="sub">{progressState}</div>
      <Progress pct={progressPct} />
    </div>
    <div className="kpi"><div className="label">СТОЙНОСТ НА ДОГОВОРА</div>
      <div className="value">{fmtMoney(value, cur)}</div>
      <div className="sub">без ДДС · {fmtMoney(gross, cur)} с ДДС</div>
      {/* C34-03: the payment plan's base when work is billed apart from the plan */}
      {d.plan_total != null && value != null && Math.abs(d.plan_total - value) > 0.005 && <div className="sub">график върху {fmtMoney(d.plan_total, cur)}</div>}
      {d.value_annex
        ? <div className="sub" title={d.value_annex.text}>{d.value_annex.text}{d.value_annex.was != null ? ` · било ${fmtMoney(d.value_annex.was, cur)}` : ''}</div>
        : <div className="sub">(от потвърдена оферта)</div>}
    </div>
    <div className="kpi"><div className="label">ДОГОВОР</div>
      <div className="value">{contractLink || d.code}</div>
      <div className="sub">{d.subject_text || SUBJECT_LABEL[d.subject_kind] || '—'}</div>
    </div>
    <div className="kpi"><div className="label">СРОК НА ДОГОВОРА</div>
      {working && t.card4?.from
        ? <>
          <div className="value" style={{ fontSize: 15 }}>{fmtDate(t.card4.from)} — {fmtDate(t.card4.to)}</div>
          {t.card4.shift_wd > 0 ? <div className="sub">(динамичен; изместен с +{t.card4.shift_wd} р.д. след пауза)</div> : <div className="sub">(динамичен)</div>}
        </>
        // C1-19: a calendar-day contract shows its range too — from its start to its end (the one end rule: contractEnd);
        // before the advance starts the count, the end typed on the contract
        : <div className="value" style={{ fontSize: 15 }}>{d.deadline_start && end ? `${fmtDate(d.deadline_start)} — ${fmtDate(end)}` : end ? `до ${fmtDate(end)}` : '—'}</div>}
      {/* C34-98: the end of the contract set or moved by an annex */}
      {endAnnex && <div className="sub" title={endAnnex}>{endAnnex}</div>}
    </div>
    <div className="kpi"><div className="label">ОТГОВОРНИЦИ</div>
      <div className="sub" style={{ marginTop: 4 }}><b>Р-л обект:</b> {d.technical_name || '—'}</div>
      <div className="sub"><b>Бригадир:</b> {d.brigadier_name || '—'}</div>
      <div className="sub"><b>Счетоводство:</b> {d.accountant_name || '—'}</div>
    </div>
  </div>;
}

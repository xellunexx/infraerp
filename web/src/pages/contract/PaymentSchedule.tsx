import React, { useEffect, useState } from 'react';
import { api, fmtDate, fmtDateTime, fmtMoney } from '../../api';
import { Card, Field, Modal, useAction, useCan } from '../../ui';
import { stageRows, withPct, withAmount, planError, settleFinal, previewPlan, overText, overPctText, type RowEdit } from './schedulePlan';

type Edit = RowEdit & { note: string; label: string; due_on: string; due_note: string; gross?: string };
const KIND_LABEL: Record<string, string> = { advance: 'Аванс', interim: 'Междинно плащане', final: 'Окончателно плащане' };

// T8b — zone 3: the 11-column payment schedule of the contract spec. Every value renders the
// server's milestone rows as they come (amounts, statuses, documents, remainders); edits write
// through PUT /api/projects/:pid/contract/payments and the stage-pin API. 1.3/1.4/1.6 (10.12.2026):
// the three stages show before signing, „Аванс %“ is typed only here (it is the contract's advance),
// the amount follows the percent until typed, and a calendar-day contract keeps its typed due date.
// Before signing (дизайн „График до подписа“, 10.12.2026) a row holds a decision, not an amount: the advance %, an interim's
// % or amount (whichever was typed last; the other is worked out), the final is the rest — shown while typing by the
// server's own rule (previewPlan) and written by signing. The plan rules live in schedulePlan.ts, which the node tests load.

const STAGE_STATUS: Record<string, [string, string]> = {
  paid: ['Платено', 'ok'], partial: ['Частично платено', 'warn'], upcoming: ['Предстои', ''], overdue: ['Просрочено', 'bad'],
};
const DUE_HINT: Record<string, string> = {
  advance: '5 р.д. от договор и изпратена проформа',
  interim: '5 р.д. преди крайна дата доставка',
};
const dmy2 = (iso?: string | null) => iso ? `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(2, 4)}` : '';
const dm = (iso?: string | null) => iso ? `${iso.slice(8, 10)}.${iso.slice(5, 7)}` : '—';
const documentText = (doc: any) => {
  if (!doc) return 'Очаква издаване';
  const date = doc.date ? ` от ${dmy2(doc.date)}` : '';
  if (doc.type === 'invoice') {
    const code = /^Ф(-ра|актура)/.test(doc.code || '') ? doc.code : `Ф-ра № ${doc.code}`;
    return `${code}${date}${doc.proforma ? ` (сменила Проф. № ${doc.proforma})` : ''}`;
  }
  return `Проф. № ${doc.code}${date}`;
};

/** C1-77 / decision 24: a hand-corrected net or gross — the formula value, who and when. */
function MoneyTrace({ o, cur }: { o: any; cur: string }) {
  if (!o) return null;
  return <div className="small muted">по формула {o.formula_value != null ? fmtMoney(o.formula_value, cur) : '—'} · ръчно от {o.by_name || '—'} на {fmtDateTime(o.at)}{o.reason ? ` · ${o.reason}` : ''}</div>;
}

function StageTrace({ o }: { o: any }) {
  if (!o) return null;
  if (o.kind === 'annex') return <div className="small muted">Актуализирано по Анекс №{o.amendment ?? '—'}{o.formula_value ? ` · било ${fmtDate(o.formula_value)}` : ''} · {fmtDateTime(o.at)}</div>;
  return <div className="small muted">по формула {fmtDate(o.formula_value)} · ръчно от {o.by_name || '—'} на {fmtDateTime(o.at)}{o.reason ? ` · ${o.reason}` : ''}</div>;
}

export function PaymentSchedule({ d, cur, write, pinable, reload, onDirty }: { d: any; cur: string; write: boolean; pinable: boolean; reload: () => Promise<void>; onDirty?: (dirty: boolean) => void }) {
  const { run, busy } = useAction();
  const can = useCan();
  const finance = can('finance', 'write');
  const [edit, setEdit] = useState<Record<string, Edit>>({});
  const [err, setErr] = useState<string | null>(null);
  const [pin, setPin] = useState<{ id: number; value: string; reason: string } | null>(null);
  const pid = d.project_id, signed = d.status === 'signed', calendar = !d.terms;
  // 1.3: before signing every kind has its row (a stage not written yet has no id), so the plan is planned from the start
  const rows: any[] = stageRows(d.payments || [], d);
  const interims = rows.filter(m => m.kind === 'interim' && m.id).length;
  const editable = write || finance;
  // after signing the amounts are the yardstick for „платено“: only Accounting corrects them; the advance is a clause of the contract,
  // so before signing only Договори/Управител type it (the server asks the same right as the contract form), and once sent it waits
  const advanceClause = (m: any) => m.kind === 'advance' && !signed && (!write || d.status === 'review' || d.status === 'approved');
  const moneyLocked = (m: any) => (signed && !finance) || advanceClause(m);
  const dirty = Object.keys(edit).length > 0;
  // the contract's actions wait for typed-but-unsaved stages: a plan sent, approved or signed is the one the server holds
  // (review wf_2e7be613, 10.12.2026: the preview showed a plan signing never saw)
  useEffect(() => { onDirty?.(dirty); }, [dirty]);
  useEffect(() => () => onDirty?.(false), []);
  // Q2 (operator, 10.12.2026): after signing the dates and the stage names are Договори/Управител's, the amounts Счетоводство's
  const datesEditable = signed ? write : editable;

  const keyOf = (m: any) => m.id != null ? String(m.id) : `v-${m.kind}`;
  const init = (m: any): Edit => ({ pct: m.pct == null ? '' : String(m.pct), amount: m.net == null ? '' : String(m.net), touched: false,
    by: m.typed_by === 'pct' || m.typed_by === 'amount' ? m.typed_by : null, note: m.note || '',
    label: m.custom_label || '', due_on: m.due_on || '', due_note: m.due_note || '', gross: m.gross == null ? '' : String(m.gross) });
  const rowEdit = (m: any) => edit[keyOf(m)] || init(m);
  const setRow = (m: any, e: Edit) => { setEdit({ ...edit, [keyOf(m)]: e }); setErr(null); };
  // before signing: the plan as it is being typed, worked out by the server's rule; each stage carries its row's index
  const preview = signed ? null : previewPlan(rows, m => edit[keyOf(m)], d);
  const shown = (i: number) => preview?.stages.find((s: any) => s.key === i) ?? null;
  const totalPct = Math.round((preview ? preview.stages.reduce((s: number, p: any) => s + (p.pct ?? 0), 0)
    : rows.reduce((s, m) => s + (Number(rowEdit(m).pct) || 0), 0)) * 100) / 100;

  const savePlan = () => {
    let list = rows.map(m => ({ m, e: rowEdit(m) }));
    const moneyChanged = (x: { m: any; e: Edit }) => x.e.pct !== init(x.m).pct || x.e.amount !== init(x.m).amount || (x.e.by ?? null) !== (init(x.m).by ?? null);
    if (signed && list.some(moneyChanged)) {
      const problem = planError(list.map(x => ({ pct: x.e.pct })), signed);
      if (problem) { setErr(problem); return; }
      const settled = settleFinal(list.map(x => ({ ...x.e, kind: x.m.kind })), d.plan_total);   // the value the plan adds up to
      list = list.map((x, i) => ({ m: x.m, e: { ...x.e, amount: settled[i].amount } }));
    }
    // stages over the value are a warning while planning (a note or a due date must still save when the value fell);
    // signing refuses them with the same words
    const num = (s: string) => s === '' ? null : Number(s);
    // т.5: the plan is saved in one request — every stage or none, so a refused row never leaves half a plan behind
    const stages: any[] = [];
    for (const { m, e } of list) {
        const i = init(m);
        if (!edit[keyOf(m)] && !moneyChanged({ m, e })) continue;
        const body: any = m.id != null ? { id: m.id } : { kind: m.kind };
        if (signed) {
          if (e.pct !== i.pct) body.pct = num(e.pct);
          if (e.amount !== i.amount) body.amount = num(e.amount);
          // C1-72: Accounting's hand-corrected gross (else the gross follows the net by the VAT rule) — a typed gross is
          // kept with a net changed in the same save too (review wf_406a3f68, M2); an untouched gross is not sent
          if ((e.gross ?? '') !== (i.gross ?? '')) body.gross = num(e.gross ?? '');
        } else if (m.kind === 'advance') { if (e.pct !== i.pct) body.pct = num(e.pct); }   // the contract's advance %
        // an interim sends the one decision typed last — its % or its amount; the final is the rest and sends no money
        else if (m.kind === 'interim' && e.by && (e.by !== i.by || (e.by === 'pct' ? e.pct !== i.pct : e.amount !== i.amount)))
          body[e.by] = num(e.by === 'pct' ? e.pct : e.amount);
        if (e.note !== i.note) body.note = e.note || null;
        if (m.kind === 'interim' && e.label !== i.label) body.label = e.label.trim() || null;
        // 1.6: a contract in calendar days keeps its typed due date and condition; a working-day one gets them from the terms
        if (calendar && e.due_on !== i.due_on) body.due_on = e.due_on || null;
        if (calendar && e.due_note !== i.due_note) body.due_note = e.due_note.trim() || null;
        stages.push(body);
    }
    if (!stages.length) { setEdit({}); return; }
    run(async () => {
      await api.put(`/projects/${pid}/contract/payments/plan`, { stages });
      setEdit({}); setErr(null); await reload();
    }, 'Разплащателният график е записан');
  };
  // „+ междинно“: a new stage №n; while the only interim row is the unwritten one, it is written first, so the click visibly adds a row
  const addInterim = () => run(async () => {
    await api.put(`/projects/${pid}/contract/payments/plan`, { stages: interims ? [{ kind: 'interim' }] : [{ kind: 'interim' }, { kind: 'interim' }] });
    await reload();
  }, 'Добавен е междинен етап');
  const remove = (m: any) => { if (window.confirm(`Етапът „${m.label}“ ще бъде махнат от графика. Да продължа?`))
    run(async () => { await api.del(`/contract-payments/${m.id}`); await reload(); }, 'Етапът е махнат'); };
  const removable = (m: any) => write && !signed && m.kind === 'interim' && m.id != null && !(m.paid > 0) && !(m.reported > 0);

  const dueHint = (m: any) => calendar ? null : DUE_HINT[m.kind] || (m.kind === 'final' ? `+ ${d.final_payment_days ?? '…'} р.д. след монтаж/доставка` : null);

  return <Card title="Разплащателен график" actions={dirty
    ? <span className="row"><span className="small muted">Сума %: {totalPct}</span>
      <button className="primary sm" disabled={busy} onClick={savePlan}>Запиши графика</button>
      <button className="ghost sm" disabled={busy} onClick={() => { setEdit({}); setErr(null); }}>Откажи</button></span>
    : undefined}>
    {err && <div className="alert bad">{err}</div>}
    {!err && preview && preview.over > 0 && <div className="alert bad">{overText(preview.over, cur)}</div>}
    {!err && preview && preview.overPct > 0 && <div className="alert bad">{overPctText(preview.overPct)}</div>}
    {/* C34-03: the plan splits the contract value less the work billed on its own proforma — said when they differ */}
    {d.plan_total != null && d.contract_value != null && Math.abs(d.plan_total - d.contract_value) > 0.005 && <div className="small muted" style={{ marginBottom: 6 }}>
      Графикът се разпределя върху {fmtMoney(d.plan_total, cur)} без ДДС: стойността на договора {fmtMoney(d.contract_value, cur)}
      {d.plan_billed_apart > 0 ? ` без ${fmtMoney(d.plan_billed_apart, cur)} допълнителни работи с отделна проформа` : ''}.</div>}
    {d.schedule_gap != null && Math.abs(d.schedule_gap) > 0.005 && <div className="alert warn">Графикът се разминава с договорената стойност с {fmtMoney(d.schedule_gap, cur)} — проверете етапите.</div>}
    <div className="table-wrap">
      <table className="t pay-sched">
        <thead><tr>
          <th>Условия за плащане по договор</th><th className="num">%</th><th className="num">Без ДДС, {cur}</th><th className="num">С ДДС, {cur}</th>
          <th>Документ от счетоводство (Проформа / Фактура)</th><th>Изпратена до клиента</th><th>Падеж по договор</th><th className="num">Получена сума с ДДС</th>
          <th>Дата последно плащане</th><th>Статус на плащане (Остатък)</th><th>Бележка</th>{write && !signed && <th />}
        </tr></thead>
        <tbody>
          {rows.map((m, idx) => {
            const e = rowEdit(m), st = STAGE_STATUS[m.status] || null, locked = !editable || moneyLocked(m) || busy;
            // before signing: what the row shows is the plan worked out from the decisions (p); only an interim types money
            const p = shown(idx), typesMoney = !p || m.kind === 'interim';
            const pctValue = p && m.kind === 'interim' && e.by !== 'pct' ? (p.pct == null ? '' : String(p.pct)) : e.pct;
            const amountValue = p && e.by !== 'amount' ? (p.net == null ? '' : String(p.net)) : e.amount;
            const plain = m.kind === 'interim' ? `Междинно плащане${interims > 1 || (m.seq ?? 1) > 1 ? ` №${m.seq ?? 1}` : ''}` : (m.label || KIND_LABEL[m.kind]);
            return <tr key={keyOf(m)}>
              <td>{m.kind === 'interim' && datesEditable
                ? <input className="cell-input" style={{ fontWeight: 600, minWidth: 150 }} value={e.label} placeholder={plain} disabled={busy}
                    title="Име на етапа — празно оставя името по подразбиране" onChange={ev => setRow(m, { ...e, label: ev.target.value })} />
                : <b>{m.custom_label || m.label || plain}</b>}
                {m.virtual && <div className="small muted">още не е записан</div>}
                {p?.by === 'default' && <div className="small muted">по подразбиране — въведете % или сума, за да го промените</div>}
                {p?.by === 'rest' && <div className="small muted">остатъкът до договорната стойност</div>}</td>
              <td className="num">{editable && (!p || m.kind !== 'final')
                ? <input className="cell-input" type="number" min="0" max="100" step="0.01" value={pctValue} disabled={locked}
                    title={advanceClause(m) ? (write ? 'Авансът е част от изпратения договор' : 'Авансът е договорна клауза — задава се от Договори') : undefined}
                    onChange={ev => setRow(m, p ? { ...e, pct: ev.target.value, by: m.kind === 'interim' ? 'pct' : e.by } : withPct(e, ev.target.value, d.plan_total))} />
                : ((p ? p.pct : m.pct) ?? '—')}</td>
              <td className="num">{editable && typesMoney
                ? <input className="cell-input" type="number" min="0" step="0.01" value={amountValue} disabled={locked}
                    onChange={ev => setRow(m, p ? { ...e, amount: ev.target.value, by: 'amount' } : withAmount(e, ev.target.value))} />
                : <span className={p && (p.net ?? 0) < 0 ? 'bad' : undefined}>{fmtMoney(p ? p.net : m.net, cur)}</span>}
                {!p && <MoneyTrace o={m.amount_trace} cur={cur} />}
                {/* C34-98/99: a value annex re-split the stage — its amount and % before */}
                {!p && m.annex && <div className="small muted">{m.annex.text}{m.annex.was_amount != null ? ` · било ${fmtMoney(m.annex.was_amount, cur)}` : ''}{m.annex.was_pct != null ? ` (${m.annex.was_pct} %)` : ''}</div>}</td>
              <td className="num">{signed && finance && !m.virtual
                ? <input className="cell-input" type="number" min="0" step="0.01" value={e.gross ?? ''} disabled={busy}
                    title="С ДДС по правилото; поправя се ръчно (напр. стотинка закръгляне), със следа"
                    onChange={ev => setRow(m, { ...e, gross: ev.target.value })} />
                : (p ? p.gross : m.gross) != null ? fmtMoney(p ? p.gross : m.gross, cur) : <span className="muted">—</span>}
                {!p && <MoneyTrace o={m.gross_trace} cur={cur} />}</td>
              <td>{m.virtual ? <span className="muted">—</span> : <span className={m.document ? undefined : 'muted'}>{documentText(m.document)}</span>}
                {/* C34-15: the document's own value with VAT, as Accounting issued it */}
                {!m.virtual && m.document?.gross != null && <div className="small muted">{fmtMoney(m.document.gross, cur)} с ДДС</div>}</td>
              <td>{m.virtual ? <span className="muted">—</span> : m.sent_at ? `Да (${dmy2(m.sent_at)})` : <>Не
                {/* 2.2: the day the proforma went to the client starts the advance term and the interim grace — Accounting records it once */}
                {finance && m.proforma_id && <button className="ghost sm" disabled={busy} title="Запиши деня, в който проформата е изпратена на клиента"
                  onClick={() => { const v = window.prompt('Дата на изпращане на проформата (ГГГГ-ММ-ДД):', new Date().toISOString().slice(0, 10));
                    if (v) run(async () => { await api.post(`/proformas/${m.proforma_id}/sent`, { sent_at: v }); await reload(); }, 'Записано е изпращането'); }}>Изпратена…</button>}</>}</td>
              <td>
                {calendar && datesEditable
                  ? <>
                    <input className="cell-input" type="date" value={e.due_on} disabled={busy} onChange={ev => setRow(m, { ...e, due_on: ev.target.value })} />
                    <input className="cell-input" style={{ marginTop: 4 }} value={e.due_note} disabled={busy} placeholder="или условие, напр. след основата" onChange={ev => setRow(m, { ...e, due_note: ev.target.value })} />
                  </>
                  : <>
                    <div className="row" style={{ gap: 4, flexWrap: 'nowrap' }}>
                      <b>{m.due?.value ? fmtDate(m.due.value) : '—'}</b>
                      {pinable && m.id != null && <>
                        <button className="ghost sm" title="Задай ръчно" disabled={busy} onClick={() => setPin({ id: m.id, value: m.due?.override?.value || m.due?.value || '', reason: '' })}>✎</button>
                        {m.due?.override && <button className="ghost sm" title="Върни към формулата" disabled={busy}
                          onClick={() => run(async () => { await api.del(`/contract-payments/${m.id}/terms/due_on`); await reload(); }, 'Падежът е върнат към формулата')}>✕</button>}
                      </>}
                    </div>
                    {dueHint(m) && <div className="small muted">{dueHint(m)}</div>}
                    {m.due_note && <div className="small muted">{m.due_note}</div>}
                    <StageTrace o={m.due?.override} />
                    {/* C1-60: the final due moved by an annex — the formula's date with the annex and the date before */}
                    {m.kind === 'final' && !m.due?.override && d.terms?.final_due?.annex && <div className="small muted">{d.terms.final_due.annex.text}
                      {d.terms.final_due.annex.was ? ` · било ${fmtDate(d.terms.final_due.annex.was)}` : ''}</div>}
                    {/* C34-98: the interim due date moved by an annex of days */}
                    {m.kind === 'interim' && !m.due?.override && d.terms?.interim_due?.annex && <div className="small muted">{d.terms.interim_due.annex.text}
                      {d.terms.interim_due.annex.was ? ` · било ${fmtDate(d.terms.interim_due.annex.was)}` : ''}</div>}
                  </>}
              </td>
              <td className="num">{fmtMoney(m.paid || 0, cur)}</td>
              <td>{m.last_paid_at ? fmtDate(m.last_paid_at) : <span className="muted">—</span>}</td>
              <td>
                {st ? <span className={'badge ' + st[1]}>{st[0]}</span> : <span className="muted">—</span>}
                {m.kind === 'interim' && d.terms?.pause?.active && <span> ({d.terms.pause.open ? 'в пауза' : `пауза до ${dm(d.terms.pause.lift)}`})</span>}
                {m.status === 'partial' && m.remainder > 0 && <div className="small muted">Остатък: {fmtMoney(m.remainder, cur)}</div>}
              </td>
              <td>{editable
                ? <textarea className="cell-input" rows={2} value={e.note} disabled={busy} placeholder="—" onChange={ev => setRow(m, { ...e, note: ev.target.value })} />
                : (m.note || <span className="muted">—</span>)}</td>
              {write && !signed && <td>{removable(m) && <button className="ghost sm" title="Махни етапа" aria-label={`Махни ${m.label}`} disabled={busy || dirty} onClick={() => remove(m)}>✕</button>}</td>}
            </tr>;
          })}
        </tbody>
      </table>
    </div>
    {write && !signed && <div className="row" style={{ marginTop: 8 }}>
      <button className="sm" disabled={busy || dirty} title={dirty ? 'Първо запишете промените' : undefined} onClick={addInterim}>+ Междинно плащане</button>
      <span className="muted small">„Аванс %“ се въвежда тук и е авансът по договора. Окончателното плащане е остатъкът до договорната стойност.</span></div>}
    {signed && editable && <div className="muted small" style={{ marginTop: 8 }}>Нов етап на плащане след подписване се добавя само с анекс.{finance ? '' : ' Сумите след подпис коригира Счетоводство.'}</div>}

    {pin && <Modal title="Ръчен падеж на етап" onClose={() => setPin(null)}>
      <p className="muted">Ръчната дата печели пред формулата и носи следа — кой, кога и защо я е задал.</p>
      <div className="form c2">
        <Field label="Дата"><input type="date" value={pin.value} onChange={e => setPin({ ...pin, value: e.target.value })} /></Field>
        <Field label="Причина"><input value={pin.reason} onChange={e => setPin({ ...pin, reason: e.target.value })} placeholder="напр. Договорено с клиента" /></Field>
      </div>
      <div className="row" style={{ justifyContent: 'flex-end' }}>
        <button className="primary" disabled={busy || !pin.value} onClick={() => run(async () => {
          await api.put(`/contract-payments/${pin.id}/terms/due_on`, { value: pin.value, reason: pin.reason || undefined });
          setPin(null); await reload();
        }, 'Падежът е зададен ръчно')}>Запиши</button>
      </div>
    </Modal>}
  </Card>;
}

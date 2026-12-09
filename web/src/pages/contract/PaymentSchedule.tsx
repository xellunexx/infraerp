import React, { useState } from 'react';
import { api, fmtDate, fmtDateTime, fmtMoney } from '../../api';
import { Card, Field, Modal, useAction } from '../../ui';

// T8b — zone 3: the 11-column payment schedule of the contract spec. Every value renders the
// server's milestone rows as they come (amounts, statuses, documents, remainders); edits write
// through PUT /api/projects/:pid/contract/payments and the stage-pin API. The % column is edited
// as one plan: the total must be 100, otherwise the write is refused with a Bulgarian message.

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

function StageTrace({ o }: { o: any }) {
  if (!o) return null;
  if (o.kind === 'annex') return <div className="small muted">Актуализирано по Анекс №{o.amendment ?? '—'} · {fmtDateTime(o.at)}</div>;
  return <div className="small muted">по формула {fmtDate(o.formula_value)} · ръчно от {o.by_name || '—'} на {fmtDateTime(o.at)}{o.reason ? ` · ${o.reason}` : ''}</div>;
}

export function PaymentSchedule({ d, cur, write, pinable, reload }: { d: any; cur: string; write: boolean; pinable: boolean; reload: () => Promise<void> }) {
  const { run, busy } = useAction();
  const [edit, setEdit] = useState<Record<number, { pct: string; amount: string; note: string }>>({});
  const [err, setErr] = useState<string | null>(null);
  const [pin, setPin] = useState<{ id: number; value: string; reason: string } | null>(null);
  const rows: any[] = d.payments || [];
  const pid = d.project_id;
  const dirty = Object.keys(edit).length > 0;

  const rowEdit = (m: any) => edit[m.id] || { pct: m.pct ?? '', amount: m.net ?? '', note: m.note || '' };
  const setRow = (m: any, patch: any) => { setEdit({ ...edit, [m.id]: { ...rowEdit(m), ...patch } }); setErr(null); };
  const totalPct = rows.reduce((s, m) => s + (Number(rowEdit(m).pct) || 0), 0);

  const savePlan = () => {
    if (Math.round(totalPct * 100) / 100 !== 100) { setErr(`Сумата на процентите трябва да е 100 — сега е ${Math.round(totalPct * 100) / 100}. Коригирайте етапите, за да запазите графика.`); return; }
    run(async () => {
      for (const m of rows) {
        const e = edit[m.id];
        if (!e) continue;
        const body: any = { id: m.id, note: e.note || null };
        if (String(e.pct) !== String(m.pct ?? '')) body.pct = e.pct === '' ? null : Number(e.pct);
        if (String(e.amount) !== String(m.net ?? '')) body.amount = e.amount === '' ? null : Number(e.amount);
        await api.put(`/projects/${pid}/contract/payments`, body);
      }
      setEdit({}); setErr(null); await reload();
    }, 'Разплащателният график е записан');
  };

  const dueHint = (m: any) => DUE_HINT[m.kind] || (m.kind === 'final' ? `+ ${d.final_payment_days ?? '…'} р.д. след монтаж/доставка` : null);

  return <Card title="Разплащателен график" actions={dirty
    ? <span className="row"><span className="small muted">Сума %: {Math.round(totalPct * 100) / 100}</span>
      <button className="primary sm" disabled={busy} onClick={savePlan}>Запиши графика</button>
      <button className="ghost sm" disabled={busy} onClick={() => { setEdit({}); setErr(null); }}>Откажи</button></span>
    : undefined}>
    {err && <div className="alert bad">{err}</div>}
    {d.schedule_gap != null && Math.abs(d.schedule_gap) > 0.005 && <div className="alert warn">Графикът се разминава с договорената стойност с {fmtMoney(d.schedule_gap, cur)} — проверете етапите.</div>}
    <div className="table-wrap">
      <table className="t" style={{ minWidth: 1180 }}>
        <thead><tr>
          <th>Условия за плащане по договор</th><th className="num">%</th><th className="num">Без ДДС, EUR</th><th className="num">С ДДС, EUR</th>
          <th>Документ</th><th>Изпратена до клиента</th><th>Падеж по договор</th><th className="num">Получена сума с ДДС</th>
          <th>Дата последно плащане</th><th>Статус на плащане (Остатък)</th><th>Бележка</th>
        </tr></thead>
        <tbody>
          {rows.map(m => {
            const e = rowEdit(m), st = STAGE_STATUS[m.status] || [m.status, ''];
            return <tr key={m.id}>
              <td><b>{m.custom_label || m.label}</b></td>
              <td className="num" style={{ minWidth: 64 }}>{write
                ? <input className="cell-input" type="number" min="0" max="100" step="0.01" style={{ width: 64 }} value={e.pct} disabled={busy}
                    onChange={ev => { const pct = ev.target.value; const patch: any = { pct };
                      if (pct !== '' && d.total != null && String(e.amount) === String(m.net ?? '')) patch.amount = String(Math.round(d.total * Number(pct) / 100 * 100) / 100);
                      setRow(m, patch); }} />
                : (m.pct ?? '—')}</td>
              <td className="num" style={{ minWidth: 96 }}>{write
                ? <input className="cell-input" type="number" min="0" step="0.01" style={{ width: 96 }} value={e.amount} disabled={busy} onChange={ev => setRow(m, { amount: ev.target.value })} />
                : fmtMoney(m.net, cur)}</td>
              <td className="num">{fmtMoney(m.gross, cur)}</td>
              <td><span className={m.document ? undefined : 'muted'}>{documentText(m.document)}</span></td>
              <td>{m.sent_at ? `Да (${dmy2(m.sent_at)})` : 'Не'}</td>
              <td>
                <div className="row" style={{ gap: 4, flexWrap: 'nowrap' }}>
                  <b>{m.due?.value ? fmtDate(m.due.value) : '—'}</b>
                  {pinable && <>
                    <button className="ghost sm" title="Задай ръчно" disabled={busy} onClick={() => setPin({ id: m.id, value: m.due?.override?.value || m.due?.value || '', reason: '' })}>✎</button>
                    {m.due?.override && <button className="ghost sm" title="Върни към формулата" disabled={busy}
                      onClick={() => run(async () => { await api.del(`/contract-payments/${m.id}/terms/due_on`); await reload(); }, 'Падежът е върнат към формулата')}>✕</button>}
                  </>}
                </div>
                {dueHint(m) && <div className="small muted">{dueHint(m)}</div>}
                {m.due_note && <div className="small muted">{m.due_note}</div>}
                <StageTrace o={m.due?.override} />
              </td>
              <td className="num">{fmtMoney(m.paid || 0, cur)}</td>
              <td>{m.last_paid_at ? fmtDate(m.last_paid_at) : <span className="muted">—</span>}</td>
              <td>
                <span className={'badge ' + st[1]}>{st[0]}</span>
                {m.kind === 'interim' && d.terms?.pause?.active && <span> ({d.terms.pause.open ? 'в пауза' : `пауза до ${dm(d.terms.pause.lift)}`})</span>}
                {m.status === 'partial' && m.remainder > 0 && <div className="small muted">Остатък: {fmtMoney(m.remainder, cur)}</div>}
              </td>
              <td style={{ minWidth: 130 }}>{write
                ? <input className="cell-input" style={{ width: 130 }} value={e.note} disabled={busy} placeholder="—" onChange={ev => setRow(m, { note: ev.target.value })} />
                : (m.note || <span className="muted">—</span>)}</td>
            </tr>;
          })}
        </tbody>
      </table>
    </div>
    {!rows.length && <div className="empty"><b>Няма етапи на плащане</b>Графикът се планира преди подписване на договора.</div>}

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

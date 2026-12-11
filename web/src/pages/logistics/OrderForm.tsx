// Поръчка към доставчик (Указания „Логистика“, 11.12.2026 — L1-41…82): три секции — позиции, финанси и производство,
// експедиция и документи. Числата и датите идват от сървъра (orderTermsOf): тук само се показват и се въвеждат фактите.
import React, { useEffect, useRef, useState } from 'react';
import { api, fmtDate } from '../../api';
import { Empty, Field, Loader, Modal, Table, useAction, useCan, useForm, useLoad } from '../../ui';
import { SupplierSelect } from './Suppliers';

const SECTION: React.CSSProperties = { gridColumn: '1 / -1', fontWeight: 600, fontSize: 12, letterSpacing: '.04em', color: 'var(--muted, #64748b)', borderBottom: '1px solid var(--border, #e2e8f0)', paddingBottom: 4, marginTop: 8 };
const DOC_KINDS = ['Оферта от доставчик', 'Проформа', 'Потвърдена поръчка', 'Друг документ'];
const pctOf = (adv: string, total: string) => Number(total) > 0 && adv !== '' ? String(Math.round(Number(adv) / Number(total) * 10000) / 100) : '';

type Row = { project_line_id: string; qty: string; on: boolean; extra?: boolean };

/** The one supplier-order form (Accounting and Logistics; Technical opens it for its own positions). */
export function OrderForm({ projects, pid, row, initialItems, initialSupplierId, ownerDept, onClose, onDone }: { projects: any[]; pid: string; row?: any; initialItems?: any[];
  initialSupplierId?: number | string; ownerDept?: 'technical'; onClose: () => void; onDone: () => void }) {
  const { run, busy } = useAction();
  const can = useCan();
  const edit = !!row;
  // L1-43: [Смени доставчик ⇄] — an open order's supplier is changed on purpose; its КС positions follow it
  const [swap, setSwap] = useState(false);
  const closed = edit && ['delivered', 'cancelled'].includes(row.phase || row.status);
  const f = useForm({ project_id: row ? String(row.project_id) : pid, supplier_id: row?.supplier_id ? String(row.supplier_id) : (initialSupplierId ? String(initialSupplierId) : ''),
    order_doc_no: row?.order_doc_no || '', total_eur: row?.total_eur != null ? String(row.total_eur) : '', advance_eur: row?.advance_eur != null ? String(row.advance_eur) : '',
    advance_pct: row ? pctOf(String(row.advance_eur ?? ''), String(row.total_eur ?? '')) : '',
    prod_days: row?.prod_days != null ? String(row.prod_days) : '', transport_days: row?.transport_days != null ? String(row.transport_days) : '', days_unit: row?.days_unit || 'working',
    release_condition: row?.release_condition || 'final_payment', release_note: row?.release_note || '', specifics: row?.specifics || '', status: 'auto', note: row?.note || '' });
  const proc = useLoad<any>(f.v.project_id ? `/projects/${f.v.project_id}/procurement` : null, [f.v.project_id]);
  const lines: any[] = proc.data?.lines || [];
  const posOf = new Map(lines.map((l: any, i: number) => [String(l.id), i + 1]));
  const lineOf = (id: string) => lines.find((l: any) => String(l.id) === id);
  const [rows, setRows] = useState<Row[]>(initialItems?.length ? initialItems.map((x: any) => ({ project_line_id: String(x.project_line_id), qty: String(x.qty), on: true })) : []);
  const dirty = useRef(false);
  // L1-18: a group order from ticked КС lines keeps those lines when the supplier is picked in the form
  const fromSelection = useRef(!!initialItems?.length);
  const setRow = (i: number, patch: Partial<Row>) => { dirty.current = true; setRows(rs => rs.map((r, j) => j === i ? { ...r, ...patch } : r)); };
  // L1-46/47/48: choosing the supplier loads its КС positions with a remainder, ticked, „Поръчвам“ = what remains
  const loadSupplierRows = (sid: string) => {
    const next = lines.filter((l: any) => String(l.supplier_id || '') === sid && (l.counter?.remaining || 0) > 0)
      .map((l: any) => ({ project_line_id: String(l.id), qty: String(l.counter.remaining), on: true }));
    setRows(next); dirty.current = false;
  };
  useEffect(() => { if (!edit && f.v.supplier_id && lines.length && !rows.length) loadSupplierRows(f.v.supplier_id); }, [proc.data]);
  const chooseSupplier = (sid: string) => {
    if (!edit && dirty.current && rows.length && !window.confirm('Да заредя позициите на този доставчик? Ръчно въведените количества ще се загубят.')) { f.set('supplier_id', sid); return; }
    f.set('supplier_id', sid);
    if (!edit && !fromSelection.current) loadSupplierRows(sid);
  };
  const free = lines.filter((l: any) => (l.counter?.remaining || 0) > 0 && !rows.some(r => r.project_line_id === String(l.id))
    && (!f.v.supplier_id || !l.supplier_id || String(l.supplier_id) === f.v.supplier_id));
  const prefer = [...new Set(lines.map((l: any) => l.supplier_id).filter(Boolean))];
  // L1-54: the advance as an amount and as a % of the total, bound both ways
  const setAdvance = (v: string) => f.setV(x => ({ ...x, advance_eur: v, advance_pct: pctOf(v, x.total_eur) }));
  const setPct = (v: string) => f.setV(x => ({ ...x, advance_pct: v, advance_eur: v === '' || !(Number(x.total_eur) > 0) ? x.advance_eur : String(Math.round(Number(x.total_eur) * Number(v)) / 100) }));
  const setTotal = (v: string) => f.setV(x => ({ ...x, total_eur: v, advance_pct: pctOf(x.advance_eur, v) }));
  const picked = rows.filter(r => r.on && r.project_line_id && Number(r.qty) > 0);

  const save = () => run(async () => {
    const body: any = { supplier_id: f.v.supplier_id ? Number(f.v.supplier_id) : undefined, order_doc_no: f.v.order_doc_no || undefined,
      total_eur: f.v.total_eur === '' ? undefined : Number(f.v.total_eur), advance_eur: f.v.advance_eur === '' ? undefined : Number(f.v.advance_eur),
      prod_days: f.v.prod_days === '' ? undefined : Number(f.v.prod_days), transport_days: f.v.transport_days === '' ? undefined : Number(f.v.transport_days),
      release_condition: f.v.release_condition, release_note: f.v.release_note || undefined, specifics: f.v.specifics || undefined, note: f.v.note || undefined };
    if (edit) {
      if (row.days_unit === 'calendar') body.days_unit = f.v.days_unit;
      if (f.v.status !== 'auto') body.status = f.v.status;
      if (String(row.supplier_id || '') === f.v.supplier_id) delete body.supplier_id;
      await api.patch(`/supplier-orders/${row.id}`, { ...body, row_version: row.row_version });
    } else await api.post('/supplier-orders', { ...body, project_id: Number(f.v.project_id), ...(ownerDept ? { owner_dept: ownerDept } : {}),
      items: picked.map(r => ({ project_line_id: Number(r.project_line_id), qty: Number(r.qty) })) });
    onDone(); onClose();
  }, edit ? 'Поръчката е обновена' : 'Поръчката е записана');

  const proj = projects.find(p => String(p.id) === String(f.v.project_id));
  return <Modal title={edit ? `Поръчка ${row.code} — ${row.supplier}` : 'Нова поръчка към доставчик'} onClose={onClose} wide
    footer={<><button className="ghost" onClick={onClose}>Отказ</button>
      <button className="primary" disabled={busy || !f.v.supplier_id || !f.v.project_id || (!edit && !picked.length)} onClick={save}>Запази</button></>}>
    <div className="form c2">
      {edit ? <Field label="Обект"><input value={row.project_code ? `${row.project_code} — ${row.project_name || ''}` : proj ? `${proj.code} — ${proj.name}` : ''} disabled /></Field>
        : <Field label="Обект"><select value={f.v.project_id} onChange={e => { f.set('project_id', e.target.value); setRows([]); }} required>
          <option value="">— изберете —</option>{projects.map(p => <option key={p.id} value={p.id}>{p.code} — {p.name}</option>)}</select></Field>}
      {/* L1-41/43: the supplier comes from the register; in an open order it can be changed („Смени доставчик ⇄“) */}
      <Field label="Доставчик / Производител">
        <div className="row" style={{ gap: 8, flexWrap: 'nowrap', alignItems: 'center' }}>
          <SupplierSelect value={f.v.supplier_id} onChange={chooseSupplier} prefer={prefer} disabled={edit && (closed || !swap)} />
          {edit && !closed && !swap && <button type="button" className="sm" onClick={() => setSwap(true)}>Смени доставчик ⇄</button>}
        </div>
        {swap && <div className="small muted">Позициите на поръчката минават към новия доставчик — в КС, в календара на договора и в брояча.</div>}</Field>

      <div style={SECTION}>ПОЗИЦИИ В ПОРЪЧКАТА</div>
      {edit ? <div style={{ gridColumn: '1 / -1' }}>
        {/* L1-50: the order keeps its list of positions after it is written */}
        <Table rows={row.items || []} empty={<Empty title="Поръчката няма позиции от КС" />} cols={[
          { key: 'line', title: 'Позиция от КС', render: (i: any) => <>{posOf.get(String(i.project_line_id)) ? `Поз. ${posOf.get(String(i.project_line_id))} — ` : ''}{i.description}</> },
          { key: 'qty', title: 'Поръчано', num: true, render: (i: any) => `${i.qty} ${i.unit || ''}` },
          { key: 'contracted', title: 'По договор', num: true, render: (i: any) => `${i.contracted_qty} ${i.unit || ''}` },
          { key: 'delivered', title: 'Доставено', num: true, render: (i: any) => `${i.delivered_qty || 0} ${i.unit || ''}` },
        ]} /></div>
      : <div style={{ gridColumn: '1 / -1' }}><Loader state={proc}>
        {!f.v.supplier_id && <div className="muted small">Изберете доставчик — позициите му от КС с остатък се зареждат сами.</div>}
        {rows.map((r, i) => { const l = lineOf(r.project_line_id); return <div className="row" key={i} style={{ marginBottom: 6, alignItems: 'center', flexWrap: 'nowrap' }}>
          <input type="checkbox" checked={r.on} onChange={e => setRow(i, { on: e.target.checked })} aria-label="Включи позицията" />
          {r.extra && !r.project_line_id ? <select value={r.project_line_id} onChange={e => { const v = e.target.value, ln = lineOf(v); setRow(i, { project_line_id: v, qty: ln ? String(ln.counter.remaining) : '' }); }} style={{ flex: 2 }}>
              <option value="">— позиция от КС —</option>{free.map((x: any) => <option key={x.id} value={x.id}>Поз. {posOf.get(String(x.id))} — {x.description}</option>)}</select>
            : <span style={{ flex: 2, opacity: r.on ? 1 : 0.5 }}>Поз. {posOf.get(r.project_line_id) || '?'} — {l?.description || r.project_line_id}</span>}
          {l && <span className="small muted" style={{ whiteSpace: 'nowrap' }}>Ост: {l.counter.remaining}/{l.counter.contracted} {l.unit || ''}</span>}
          <label className="small" style={{ whiteSpace: 'nowrap' }}>Поръчвам</label>
          <input type="number" min="0" step="any" value={r.qty} disabled={!r.on} onChange={e => setRow(i, { qty: e.target.value })} style={{ width: 100 }} />
          {r.extra && <button type="button" className="ghost sm" onClick={() => setRows(rs => rs.filter((_, j) => j !== i))}>×</button>}
        </div>; })}
        {f.v.supplier_id && !rows.length && <div className="muted small">Няма свободни позиции за този доставчик в КС.</div>}
        {f.v.supplier_id && free.length > 0 && <button type="button" className="sm ghost" onClick={() => setRows(rs => [...rs, { project_line_id: '', qty: '', on: true, extra: true }])}>+ Добави друга позиция от КС</button>}
      </Loader></div>}

      <div style={SECTION}>ФИНАНСИ И ПРОИЗВОДСТВО</div>
      <Field label="Поръчка / проформа №"><input {...f.bind('order_doc_no')} /></Field>
      <Field label="Обща стойност на стоката (EUR без ДДС)"><input type="number" min="0" step="any" value={f.v.total_eur} onChange={e => setTotal(e.target.value)} /></Field>
      <Field label="Аванс (EUR без ДДС)"><span className="row" style={{ flexWrap: 'nowrap', gap: 6 }}>
        <input type="number" min="0" step="any" value={f.v.advance_eur} onChange={e => setAdvance(e.target.value)} style={{ flex: 1 }} />
        <input type="number" min="0" max="100" step="any" value={f.v.advance_pct} onChange={e => setPct(e.target.value)} style={{ width: 80 }} aria-label="Аванс %" /><span>%</span></span></Field>
      <Field label={`Производство (${f.v.days_unit === 'calendar' ? 'календарни' : 'работни'} дни)`}><input type="number" min="0" {...f.bind('prod_days')} /></Field>
      <Field label={`Транспорт до БГ (${f.v.days_unit === 'calendar' ? 'календарни' : 'работни'} дни)`}><input type="number" min="0" {...f.bind('transport_days')} /></Field>
      {edit && row.days_unit === 'calendar' && <Field label="Сроковете са в"><select {...f.bind('days_unit')}><option value="calendar">Календарни дни (стара поръчка)</option><option value="working">Работни дни</option></select></Field>}
      {edit && <OrderTerms row={row} finance={can('finance', 'write')} onChanged={onDone} />}

      <div style={SECTION}>УСЛОВИЕ ЗА ЕКСПЕДИЦИЯ И ДОКУМЕНТИ</div>
      <Field label="Условие за експедиция"><select {...f.bind('release_condition')}><option value="final_payment">Изисква окончателно плащане</option><option value="deferred">Отложено плащане / разрешение</option></select></Field>
      {f.v.release_condition === 'deferred' && <Field label="Разрешение / бележка"><input {...f.bind('release_note')} placeholder="кой и как разреши отложеното плащане" /></Field>}
      <Field label="Специфика към поръчката" full><textarea {...f.bind('specifics')} placeholder="RAL цвят, товарене отстрани, сертификати в камиона…" /></Field>
      {edit && <Field label="Статус"><select {...f.bind('status')}><option value="auto">Автоматичен (по дати и ППП)</option><option value="ordered">Нулирай към автоматичен</option><option value="cancelled">Отменена</option></select></Field>}
      <Field label="Бележка" full><input {...f.bind('note')} /></Field>
      {edit ? <OrderDocuments row={row} /> : <div className="muted small" style={{ gridColumn: '1 / -1' }}>Документите (оферта, проформа, потвърдена поръчка) се качват след като поръчката е записана — отворете я с ✎.</div>}
    </div>
  </Modal>;
}

/** L1-56/57/64/66/74: what the server computed for the order — booked advance (with Finance's correction), readiness,
 *  the 7-day signal and the producer delay. */
function OrderTerms({ row, finance, onChanged }: { row: any; finance: boolean; onChanged: () => void }) {
  const { run, busy } = useAction();
  const t = row.terms || {};
  const [fix, setFix] = useState(false), [delay, setDelay] = useState(false);
  const [v, setV] = useState({ date: '', reason: '' });
  const send = (url: string, body: any, msg: string) => run(async () => { await api.post(url, body); setFix(false); setDelay(false); setV({ date: '', reason: '' }); onChanged(); }, msg);
  const box = (label: string, value: React.ReactNode, sub?: React.ReactNode) => <div><div className="small muted">{label}</div><div>{value}</div>{sub ? <div className="small muted">{sub}</div> : null}</div>;
  return <div style={{ gridColumn: '1 / -1' }}>
    <div className="grid g3" style={{ gap: 10 }}>
      {box('Дата на осчетоводен аванс', t.advance_booked_at ? fmtDate(t.advance_booked_at) : (row.advance_eur || 0) > 0 ? 'очаква аванс' : 'без аванс — от датата на поръчката',
        t.advance_correction ? `коригирана: ${t.advance_correction.reason || ''}` : 'идва от Счетоводство')}
      {box('Дата на готовност (Авто)', t.ready_date ? fmtDate(t.ready_date) : t.ready_forecast ? <>{fmtDate(t.ready_forecast)} <span className="badge warn">прогноза</span></> : '—',
        t.producer_delay ? `забава от производител: ${t.producer_delay.reason || ''}` : t.ready_forecast ? 'Днес + производство — мести се всеки ден, докато аванса чака' : 'аванс + производство')}
      {box('Очаквана доставка', t.expected_arrival ? fmtDate(t.expected_arrival) : t.forecast_arrival ? <>{fmtDate(t.forecast_arrival)} <span className="badge warn">прогноза</span></> : '—',
        t.deadline ? <>срок за доставка по договора {fmtDate(t.deadline)}{t.at_risk ? <span className="badge bad" style={{ marginLeft: 6 }}>след срока</span> : null}</> : null)}
    </div>
    {t.ready_signal_on && !row.ready_confirmed_at && <div className="alert warn" style={{ marginTop: 8 }}>[!] Сигнал 7 р.д. преди готовност ({fmtDate(t.ready_signal_on)}): Изпрати писмо за междинно плащане!</div>}
    {(t.delay_history || []).length > 0 && <div className="small muted" style={{ marginTop: 6 }}>История на забавите: {(t.delay_history as any[]).map(d => `${fmtDate(d.value)} (${d.reason || '—'})`).join(' · ')}</div>}
    <div className="row" style={{ marginTop: 8, gap: 6 }}>
      {!['delivered', 'cancelled'].includes(row.status) && !row.ready_confirmed_at && <button type="button" className="sm" onClick={() => { setDelay(!delay); setFix(false); }}>Отчети забава от производител</button>}
      {finance && <button type="button" className="sm ghost" onClick={() => { setFix(!fix); setDelay(false); }}>Коригирай датата на аванса</button>}
    </div>
    {(delay || fix) && <div className="row" style={{ marginTop: 6, gap: 6, flexWrap: 'nowrap' }}>
      <input type="date" value={v.date} onChange={e => setV(x => ({ ...x, date: e.target.value }))} aria-label={delay ? 'Нова дата на готовност' : 'Дата на осчетоводен аванс'} />
      <input placeholder="Причина" value={v.reason} onChange={e => setV(x => ({ ...x, reason: e.target.value }))} style={{ flex: 1 }} />
      <button type="button" className="sm primary" disabled={busy || !v.date || !v.reason.trim()} onClick={() => delay
        ? send(`/supplier-orders/${row.id}/delay`, { new_date: v.date, reason: v.reason }, 'Забавата е записана — готовността и доставката се преместиха')
        : send(`/supplier-orders/${row.id}/advance-date`, { value: v.date, reason: v.reason }, 'Датата на аванса е коригирана')}>{delay ? 'Нова дата на готовност' : 'Запиши корекцията'}</button>
    </div>}
  </div>;
}

/** L1-80: the order's folder — supplier offer, proforma, confirmed order; it becomes the delivery's folder at transformation. */
function OrderDocuments({ row }: { row: any }) {
  const docs = useLoad<any[]>(`/projects/${row.project_id}/documents`);
  const { run, busy } = useAction();
  const can = useCan();
  const fileRef = useRef<HTMLInputElement>(null);
  const [kind, setKind] = useState(DOC_KINDS[0]);
  const list = (docs.data || []).filter((d: any) => d.entity_type === 'supplier_order' && d.entity_id === row.id);
  const attach = (file: File) => {
    const fd = new FormData();
    fd.append('file', file); fd.append('title', `${kind} — ${file.name}`); fd.append('entity_type', 'supplier_order'); fd.append('entity_id', String(row.id)); fd.append('category', 'document');
    return run(async () => {
      const res = await fetch(`/api/projects/${row.project_id}/documents`, { method: 'POST', credentials: 'same-origin', body: fd });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error || `Грешка ${res.status}`);
      await docs.reload();
    }, 'Документът е качен към поръчката');
  };
  return <div style={{ gridColumn: '1 / -1' }}>
    <div className="row" style={{ justifyContent: 'space-between', marginBottom: 6 }}><b>Документи към поръчката</b>
      {can('documents', 'write') && <span className="row" style={{ gap: 6, flexWrap: 'nowrap' }}>
        <select value={kind} onChange={e => setKind(e.target.value)}>{DOC_KINDS.map(k => <option key={k}>{k}</option>)}</select>
        <button type="button" className="sm" disabled={busy} onClick={() => fileRef.current?.click()}>+ Качи</button></span>}</div>
    <input ref={fileRef} type="file" accept=".pdf,.doc,.docx,.xls,.xlsx,.odt,.ods,.txt,.csv,image/*" style={{ display: 'none' }} onChange={e => { const x = e.target.files?.[0]; if (x) attach(x); e.target.value = ''; }} />
    <Loader state={docs}><Table rows={list} empty={<Empty title="Няма документи">Качете офертата, проформата или потвърдената поръчка — при трансформация папката става папка на доставката.</Empty>} cols={[
      { key: 'title', title: 'Документ' },
      { key: 'version', title: 'Версия', width: 70, render: (d: any) => `v${d.current_version}` },
      { key: 'x', title: '', width: 90, render: (d: any) => { const ver = d.versions?.[d.versions.length - 1]; return ver ? <a className="btn sm" href={`/api/documents/${ver.id}/file`} target="_blank" rel="noreferrer">Отвори</a> : null; } },
    ]} /></Loader>
  </div>;
}

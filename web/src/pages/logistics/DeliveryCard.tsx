// Картон на доставка (Указания „Логистика — поръчки и доставки“, 11.12.2026, ч. Доставки): един екран за курса —
// А обект и товар, Б транспорт и срокове, В позиции, Г бланки, Д документи. Всичко се чете от /api/deliveries/:id
// (същата форма като списъка) и се пише през единствения път за промяна на доставка (PATCH /api/deliveries/:id).
import React, { useEffect, useRef, useState } from 'react';
import { api, fmtDate, fmtNum } from '../../api';
import { Card, Field, Link, Loader, Modal, useAction, useCan, useForm, useLoad } from '../../ui';

export const DELIVERY_TONE: Record<string, string> = { late: 'bad', delivered: 'ok', in_transit: 'info', seeking_transport: 'warn', planned: '', cancelled: '' };
export const StatusBadge = ({ r }: { r: any }) => <span className={'badge ' + (DELIVERY_TONE[r.status_key] ?? '')}>{r.status_label || r.status}</span>;

const FIELDS = ['address', 'access_notes', 'unloading', 'storage_notes', 'parking_notes', 'courier_office', 'unloading_contact', 'pallets', 'packaging', 'gross_kg', 'volume_m3',
  'dimensions', 'transport_by', 'carrier', 'freight_eur', 'freight_with_project', 'departure_date', 'transport_days', 'expected_arrival', 'driver_name', 'driver_contact',
  'vehicle_plate_text', 'delivery_note', 'note'] as const;
const NUMERIC = new Set(['pallets', 'gross_kg', 'volume_m3', 'freight_eur', 'transport_days', 'freight_with_project']);
export const PAUSE_REASON: Record<string, string> = { payment: 'неплатено междинно плащане', readiness: 'няма писмо за готовност на обекта' };
const str = (v: any) => v == null ? '' : String(v);

export function ProjSelect({ projects, value, onChange }: { projects: any[]; value: string; onChange: (v: string) => void }) {
  return <Field label="Обект"><select value={value} onChange={e => onChange(e.target.value)} required>
    <option value="">— изберете —</option>
    {projects.map(p => <option key={p.id} value={p.id}>{p.code} — {p.name}</option>)}
  </select></Field>;
}

export function LettersModal({ row, onClose, start = 1 }: { row: any; onClose: () => void; start?: number }) {
  const [n, setN] = useState(start);
  const [lang, setLang] = useState('bg');
  const letter = useLoad<any>(`/deliveries/${row.id}/letters/${n}${n === 1 ? '?lang=' + lang : ''}`, [n, lang]);
  return <Modal title={`Бланки — ${row.code}`} onClose={onClose} wide footer={<button onClick={onClose}>Затвори</button>}>
    <div className="row" style={{ marginBottom: 10 }}>
      {[1, 2, 3].map(x => <button key={x} className={n === x ? 'sm primary' : 'sm'} onClick={() => setN(x)}>{x === 1 ? 'Шаблон 1: Packing List (BG/EN)' : x === 2 ? 'Шаблон 2: Оферта спедитор' : 'Шаблон 3: Техн.'}</button>)}
      {n === 1 && <select value={lang} onChange={e => setLang(e.target.value)}><option value="bg">Български</option><option value="en">English</option></select>}
    </div>
    <Loader state={letter}>{letter.data && <Card title={letter.data.subject || 'Уведомление'}><pre style={{ whiteSpace: 'pre-wrap', fontFamily: 'inherit' }}>{letter.data.body}</pre></Card>}</Loader>
  </Modal>;
}

/** L2-43: unloading machinery is booked from the delivery card — the allocation names the delivery. */
export function AllocationForm({ projects, assets, pid, initial, onClose, onDone }: { projects: any[]; assets: any[]; pid: string; initial?: { delivery_id?: number; date?: string | null; note?: string }; onClose: () => void; onDone: () => void }) {
  const { run, busy } = useAction();
  const [assetId, setAssetId] = useState('');
  const f = useForm({ project_id: pid, date_from: initial?.date || '', date_to: initial?.date || '', status: 'planned', note: initial?.note || '' });
  const save = () => run(async () => {
    await api.post('/asset-allocations', { asset_id: Number(assetId), project_id: Number(f.v.project_id), date_from: f.v.date_from, date_to: f.v.date_to,
      status: f.v.status, note: f.v.note || undefined, delivery_id: initial?.delivery_id });
    onDone(); onClose();
  }, 'Техниката е разпределена');
  return <Modal title={initial?.delivery_id ? 'Разтоварваща техника за доставката' : 'Разпредели техника'} onClose={onClose} footer={<><button className="ghost" onClick={onClose}>Отказ</button>
    <button className="primary" disabled={busy || !assetId || !f.v.project_id || !f.v.date_from || !f.v.date_to} onClick={save}>Разпредели</button></>}>
    <div className="form c2">
      <Field label="Техника"><select value={assetId} onChange={e => setAssetId(e.target.value)} required>
        <option value="">— изберете —</option>
        {assets.filter((a: any) => ['available', 'in_use'].includes(a.status)).map((a: any) => <option key={a.id} value={a.id}>{a.name}{a.plate ? ' (' + a.plate + ')' : ''}{a.allocated_project ? ' — заета: ' + a.allocated_project : ''}</option>)}
      </select></Field>
      {initial?.delivery_id ? <Field label="Обект"><input value={projects.find(p => String(p.id) === String(f.v.project_id))?.code || ''} disabled /></Field>
        : <ProjSelect projects={projects} value={f.v.project_id} onChange={v => f.set('project_id', v)} />}
      <Field label="От дата"><input type="date" {...f.bind('date_from')} required /></Field>
      <Field label="До дата"><input type="date" {...f.bind('date_to')} required /></Field>
      <Field label="Статус"><select {...f.bind('status')}><option value="planned">Планирано</option><option value="active">Активно</option></select></Field>
      <Field label="Бележка" full><input {...f.bind('note')} /></Field>
    </div>
  </Modal>;
}

export function DeliveryCard({ id, onClose, onChanged, focus }: { id: number; onClose: () => void; onChanged: () => void; focus?: 'docs' }) {
  const d = useLoad<any>(`/deliveries/${id}`, [id]);
  return d.data ? <CardBody key={d.data.row_version} r={d.data} reload={async () => { await d.reload(); onChanged(); }} onClose={onClose} focus={focus} />
    : <Modal title="Картон на доставка" onClose={onClose}><Loader state={d}>{null}</Loader></Modal>;
}

function CardBody({ r, reload, onClose, focus }: { r: any; reload: () => Promise<void>; onClose: () => void; focus?: 'docs' }) {
  const can = useCan();
  const write = can('logistics', 'write');
  const live = !['delivered', 'cancelled'].includes(r.status);
  const trip = !!r.supplier_order_id;
  const { run, busy } = useAction();
  const f = useForm(Object.fromEntries(FIELDS.map(k => [k, str(r[k] ?? (k === 'transport_by' ? 'logistics' : null))])) as Record<string, string>);
  const [status, setStatus] = useState(r.status);
  const [qty, setQty] = useState<Record<number, string>>(Object.fromEntries((r.items || []).map((i: any) => [i.id, str(i.qty)])));
  const [road, setRoad] = useState<{ new_date: string; reason: string } | null>(null);
  const [ppp, setPpp] = useState<string>('');
  const [modal, setModal] = useState<null | 'letters' | 'machinery'>(null);
  const [letter, setLetter] = useState(1);
  const fileRef = useRef<HTMLInputElement>(null);
  const pppRef = useRef<HTMLInputElement>(null);
  // L2-30/34: [Документи] opens the card at its folder (Блок Д)
  const docsRef = useRef<HTMLDivElement>(null);
  useEffect(() => { if (focus === 'docs') docsRef.current?.scrollIntoView({ block: 'start' }); }, [focus]);
  const assets = useLoad<any[]>(modal === 'machinery' ? '/assets' : null, [modal]);
  const next: string[] = r.status === 'planned' ? ['in_transit', 'cancelled'] : r.status === 'in_transit' ? (trip ? ['cancelled'] : ['delivered', 'cancelled']) : [];
  const STATUS_TEXT: Record<string, string> = { planned: trip ? 'Търси се превоз / Бланки' : 'Планирана', in_transit: 'На път / В транзит', delivered: 'Доставено на обект', cancelled: 'Отменено' };

  const itemsChanged = (r.items || []).some((i: any) => Number(qty[i.id]) !== Number(i.qty));
  const save = () => run(async () => {
    const body: any = { row_version: r.row_version };
    for (const k of FIELDS) {
      const v = f.v[k], was = str(r[k] ?? (k === 'transport_by' ? 'logistics' : null));
      if (v !== was) body[k] = v === '' ? null : NUMERIC.has(k) ? Number(v) : v;
    }
    if (status !== r.status) body.status = status;
    if (itemsChanged) body.items = (r.items || []).map((i: any) => ({ supplier_order_item_id: i.supplier_order_item_id ?? undefined, product_id: i.supplier_order_item_id ? undefined : i.product_id, qty: Number(qty[i.id]) }))
      .filter((i: any) => i.qty > 0);
    try { await api.patch(`/deliveries/${r.id}`, body); }
    catch (e: any) {
      // the contract's PAUSE: the trip leaves only when Logistics confirms it (kept in the audit)
      if (e?.status !== 409 || e?.data?.needs_confirm !== 'pause' || !window.confirm(`${e.message}\n\nТръгва ли стоката въпреки паузата?`)) throw e;
      await api.patch(`/deliveries/${r.id}`, { ...body, confirm_pause: true });
    }
    await reload();
  }, 'Картонът на доставката е записан');
  // L2-57: what of the whole order has no live trip yet travels as a second trip of the same order (a position taken out of
  // this trip too)
  const rest: any[] = r.order_rest || [];
  const split = () => run(async () => {
    await api.post('/deliveries', { project_id: r.project_id, items: rest.map((i: any) => ({ supplier_order_item_id: i.supplier_order_item_id, qty: i.rest })) });
    await reload();
  }, 'Създадена е 2-ра частична доставка за остатъка');
  const reportRoad = () => run(async () => {
    await api.post(`/deliveries/${r.id}/road-delay`, road);
    setRoad(null); await reload();
  }, 'Забавата на пътя е отчетена — Техническият и линейният график са уведомени');
  const upload = (file: File, extra: Record<string, string>, done: string) => {
    const fd = new FormData();
    fd.append('file', file); fd.append('title', extra.title || file.name); fd.append('entity_type', 'delivery'); fd.append('entity_id', String(r.id));
    for (const [k, v] of Object.entries(extra)) if (k !== 'title') fd.append(k, v);
    return run(async () => {
      const res = await fetch(`/api/projects/${r.project_id}/documents`, { method: 'POST', credentials: 'same-origin', body: fd });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error || `Грешка ${res.status}`);
      await reload();
    }, done);
  };
  // where a value comes from: the object's profile (copied into this trip, changed here for this trip only), the Packing List
  // typed by hand, the contract, the order, the ППП
  const site = r.site_defaults || {};
  const srcTag = (k: string, src?: string) => {
    const t = src ?? (k in site ? (String(site[k] ?? '') === String(f.v[k] ?? '') ? 'авто · от обекта' : 'ръчно · само за този курс') : null);
    return t ? <span className="small muted" style={{ fontWeight: 400 }}> · {t}</span> : null;
  };
  const inp = (k: string, label: string, type = 'text', extra: any = {}, src?: string) => <Field label={<>{label}{srcTag(k, src)}</>}><input type={type} {...f.bind(k)} disabled={!write || !live} {...extra} /></Field>;
  const ro = (label: React.ReactNode, v: React.ReactNode) => <div><div className="small muted">{label}</div><div>{v ?? '—'}</div></div>;
  const groups: [string, any[]][] = [['От поръчката', (r.documents || []).filter((x: any) => x.source === 'order')], ['От доставката', (r.documents || []).filter((x: any) => x.source === 'delivery')]];
  const c = r.contract;

  return <Modal title={`Картон на доставка: ${r.code}${r.supplier_order_code ? ` (от Поръчка ${r.supplier_order_code})` : ''}`} onClose={onClose} wide
    footer={<><button className="ghost" onClick={onClose}>Затвори</button>{write && live && <button className="primary" disabled={busy} onClick={save}>Запази</button>}</>}>
    <div className="row" style={{ gap: 12, alignItems: 'center', flexWrap: 'wrap', marginBottom: 10 }}>
      <span><span className="muted">Обект:</span> <b>{r.project_code} — {r.project_name}</b></span>
      <span className="muted">|</span>
      <span><span className="muted">Доставчик:</span> <b>{r.supplier_order_supplier || (trip ? '—' : 'От склад / ръчна доставка')}</b></span>
      <StatusBadge r={r} />
      {write && next.length > 0 && <select value={status} onChange={e => setStatus(e.target.value)} aria-label="Статус">
        {[r.status, ...next].map(s => <option key={s} value={s}>{STATUS_TEXT[s]}</option>)}</select>}
      {trip && <Link to={`/logistics?tab=orders&focus=${r.supplier_order_id}`} onClick={onClose}>Към поръчка {r.supplier_order_code} ↗</Link>}
    </div>
    {c?.pause && live && <div className="alert bad"><b>Договор {c.code} е в ПАУЗА</b> ({(c.pause.reasons || []).map((x: string) => PAUSE_REASON[x] || x).join(', ')}{c.pause.lift ? `; вдига се на ${fmtDate(c.pause.lift)}` : ''}) — стоката не тръгва към обекта без изрично потвърждение.</div>}
    {r.supplier_order_specifics && <div className="alert warn"><b>Специфики по поръчката:</b> {r.supplier_order_specifics} <span className="small muted">· авто · от поръчката</span></div>}
    {r.road_delay && <div className="alert bad">Отчетена забава на пътя: нова дата {fmtDate(r.road_delay.value)} — {r.road_delay.reason}</div>}

    <div className="grid g2">
      <Card title="Блок А · Обект и товар">
        <div className="form c2">
          {inp('address', 'Адрес на обекта')}{inp('access_notes', 'Достъп')}
          {inp('unloading', 'Разтоварване')}{inp('unloading_contact', 'Контакт на обекта')}
          {inp('storage_notes', 'Склад / съхранение')}{inp('parking_notes', 'Паркиране')}
          {inp('courier_office', 'Куриерски офис')}
          {inp('pallets', 'Палети', 'number', { min: 0, step: 1 }, 'ръчно · от Packing List')}{inp('packaging', 'Опаковка', 'text', {}, 'ръчно · от Packing List')}
          {inp('gross_kg', 'Бруто тегло (кг)', 'number', { min: 0, step: 'any' }, 'ръчно · от Packing List')}{inp('volume_m3', 'Обем (м³)', 'number', { min: 0, step: 'any' }, 'ръчно · от Packing List')}
          {inp('dimensions', 'Размери / габарити', 'text', { placeholder: 'напр. 120×80×150 см' }, 'ръчно · от Packing List')}
        </div>
        <div className="small muted" style={{ marginTop: 4 }}>Полетата от обекта се копират в курса; промяна тук е само за този курс — профилът на обекта не се променя.</div>
        <div className="small" style={{ marginTop: 8 }}><span className="muted">Разтоварваща техника: </span>
          {(r.machinery || []).length ? r.machinery.map((m: any) => `${m.asset_name}${m.asset_plate ? ' (' + m.asset_plate + ')' : ''} ${fmtDate(m.date_from)}`).join('; ') : 'няма резервирана'}</div>
        {write && live && <button className="sm" style={{ marginTop: 6 }} onClick={() => setModal('machinery')}>Заяви / Резервирай разтоварваща техника →</button>}
      </Card>

      <Card title="Блок Б · Транспорт и срокове">
        <div className="form c2">
          <Field label="Транспорт"><select {...f.bind('transport_by')} disabled={!write || !live}>
            <option value="logistics">Организира Логистика</option><option value="supplier">От доставчика (вкл. в цената)</option></select></Field>
          {inp('carrier', 'Превозвач / Спедитор')}
          {f.v.transport_by !== 'supplier' && inp('freight_eur', 'Навло €', 'number', { min: 0, step: 'any' })}
          {f.v.transport_by !== 'supplier' && <Field label="Фактуриране"><select {...f.bind('freight_with_project')} disabled={!write || !live}>
            <option value="0">Отделна фактура от превозвача</option><option value="1">Включено в доставката</option></select></Field>}
          {inp('departure_date', 'Дата на тръгване', 'date')}
          {inp('transport_days', `Срок транспорт (${r.order_terms ? 'дни по поръчката' : 'дни'})`, 'number', { min: 0, step: 1 })}
          {inp('expected_arrival', 'Очаквано пристигане', 'date')}
          {inp('driver_name', 'Шофьор')}{inp('driver_contact', 'Контакт шофьор')}
          {inp('vehicle_plate_text', 'Камион / рег. №')}{inp('delivery_note', 'CMR / документ')}
        </div>
        <div className="small muted" style={{ margin: '4px 0 8px' }}>Пристигането се смята само: тръгване + срок транспорт. Превозвач + навло (или „от доставчика“) + настъпила дата на тръгване ⇒ „На път“.</div>
        <div className="grid g2">
          {ro(<>Срок за доставка по договор<span className="small"> · авто · от договора</span></>, c?.delivery_deadline ? fmtDate(c.delivery_deadline) : '—')}
          {ro(<>{r.date_kind || 'Дата'}<span className="small"> · {r.status === 'delivered' ? 'авто · от ППП' : 'авто · тръгване + срок транспорт'}</span></>, r.date ? <b>{fmtDate(r.date)}</b> : '—')}
          {c?.interim && ro(<>Междинно плащане<span className="small"> · авто · от договора</span></>, c.interim_paid_at ? <span className="badge ok">платено {fmtDate(c.interim_paid_at)}</span> : <span className="badge warn">не е платено</span>)}
          {c?.readiness_letter_required && ro(<>Писмо за готовност<span className="small"> · авто · от договора</span></>, c.readiness_date ? <span className="badge ok">{fmtDate(c.readiness_date)}</span> : <span className="badge warn">не е изпратено</span>)}
          {c?.pause && ro('ПАУЗА по договора', <span className="badge bad">{(c.pause.reasons || []).map((x: string) => PAUSE_REASON[x] || x).join(', ')}</span>)}
          {r.at_risk && ro('Риск', <span className="badge bad">Излиза след срока на договора</span>)}
        </div>
        {write && live && trip && (road
          ? <div className="row" style={{ gap: 8, marginTop: 8, flexWrap: 'wrap' }}>
            <input type="date" value={road.new_date} onChange={e => setRoad({ ...road, new_date: e.target.value })} aria-label="Нова очаквана дата" />
            <input value={road.reason} placeholder="Причина" onChange={e => setRoad({ ...road, reason: e.target.value })} style={{ minWidth: 200 }} />
            <button className="primary sm" disabled={busy || !road.new_date || !road.reason.trim()} onClick={reportRoad}>Запиши забавата</button>
            <button className="ghost sm" onClick={() => setRoad(null)}>Откажи</button></div>
          : <button className="sm" style={{ marginTop: 8 }} onClick={() => setRoad({ new_date: '', reason: '' })}>Отчети забава на пътя</button>)}
      </Card>
    </div>

    <Card title="Блок В · Позиции в курса (авто · от поръчката)" pad={false}>
      <div className="table-wrap"><table className="t"><thead><tr><th>Поз.</th><th>Описание</th><th className="num">Поръчано</th><th className="num">В други курсове</th><th className="num">В този курс</th><th className="num">Остава</th></tr></thead>
        <tbody>{(r.items || []).map((i: any) => <tr key={i.id}>
          <td>{i.pos ?? '—'}</td>
          <td>{i.description || i.product_name || '—'}{i.product_code ? <div className="small muted">{i.product_code}</div> : null}</td>
          <td className="num">{i.ordered_qty != null ? fmtNum(i.ordered_qty) : '—'} {i.unit || ''}</td>
          <td className="num">{fmtNum(i.other_trips_qty || 0)}</td>
          <td className="num">{write && r.status === 'planned'
            ? <input type="number" min="0" step="any" value={qty[i.id] ?? ''} onChange={e => setQty({ ...qty, [i.id]: e.target.value })} style={{ width: 90 }} />
            : fmtNum(i.qty)}</td>
          <td className="num">{i.remaining_qty != null ? fmtNum(i.remaining_qty) : '—'}</td>
        </tr>)}</tbody></table></div>
      {write && trip && <div className="row" style={{ padding: 10, gap: 8 }}>
        {rest.length > 0 && <span className="small muted">Без курс: {rest.map((i: any) => `${i.pos ? 'Поз. ' + i.pos + ' ' : ''}${i.description || ''} ×${fmtNum(i.rest)}`).join('; ')}</span>}
        <button className="sm" disabled={busy || itemsChanged || !rest.length} onClick={split} title={itemsChanged ? 'Първо запазете количествата в този курс' : !rest.length ? 'Цялата поръчка е в курсове' : ''}>Създай 2-ра частична доставка</button>
        {itemsChanged && <span className="small muted">Запазете количествата в този курс — остатъкът ще може да тръгне с 2-ра доставка.</span>}
      </div>}
    </Card>

    <div className="grid g2">
      <Card title="Блок Г · Бланки">
        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
          <button className="sm" onClick={() => { setLetter(1); setModal('letters'); }}>Packing List (BG/EN)</button>
          <button className="sm" onClick={() => { setLetter(2); setModal('letters'); }}>Запитване към спедитор</button>
          <button className="sm" onClick={() => { setLetter(3); setModal('letters'); }}>Уведомление към Технически</button>
        </div>
      </Card>
      <div ref={docsRef}><Card title="Блок Д · Документи (папка на доставката)">
        {groups.map(([title, rows]) => <div key={title} style={{ marginBottom: 8 }}>
          <div className="small muted">{title}</div>
          {rows.length ? rows.map((x: any) => <div key={x.id} className="small">
            {x.version_id ? <a href={`/api/documents/${x.version_id}/file`} target="_blank" rel="noreferrer">{x.title}</a> : x.title}
            <span className="muted"> · {x.category === 'act' ? 'ППП' : 'документ'} · v{x.current_version}</span></div>) : <div className="small muted">—</div>}
        </div>)}
        {can('documents', 'write') && <>
          <input ref={fileRef} type="file" style={{ display: 'none' }} onChange={e => { const fl = e.target.files?.[0]; if (fl) upload(fl, { category: 'document' }, 'Документът е качен в папката на доставката'); e.target.value = ''; }} />
          <input ref={pppRef} type="file" style={{ display: 'none' }} onChange={e => { const fl = e.target.files?.[0]; if (fl) upload(fl, { category: 'act', title: `ППП ${r.code}`, ppp_date: ppp }, 'ППП е качен — доставката е приключена с датата му'); e.target.value = ''; }} />
          <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
            <button className="sm" disabled={busy} onClick={() => fileRef.current?.click()}>+ Транспортен документ</button>
            {write && r.status === 'in_transit' && <>
              <input type="date" value={ppp} onChange={e => setPpp(e.target.value)} aria-label="Дата на ППП" />
              <button className="sm primary" disabled={busy || !ppp} onClick={() => pppRef.current?.click()}>+ Качи подписан ППП</button></>}
          </div>
          {r.status === 'in_transit' && trip && <div className="small muted" style={{ marginTop: 4 }}>Доставката по поръчка се приключва с ППП и датата му (или от ППП в Раздел А на договора).</div>}
        </>}
      </Card></div>
    </div>

    {modal === 'letters' && <LettersModal row={r} start={letter} onClose={() => setModal(null)} />}
    {modal === 'machinery' && <AllocationForm projects={[{ id: r.project_id, code: r.project_code, name: r.project_name }]} assets={assets.data || []} pid={String(r.project_id)}
      initial={{ delivery_id: r.id, date: r.date, note: `Разтоварване ${r.code}` }} onClose={() => setModal(null)} onDone={reload} />}
  </Modal>;
}

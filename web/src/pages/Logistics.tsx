// Логистика: портфолио по обекти, доставки с артикели и статуси, техника и разпределението й.
import React, { useState } from 'react';
import { api, fmtDate, fmtNum, today } from '../api';
import { PaymentForm, orderChoices } from './PaymentForm';
import { OrderForm } from './logistics/OrderForm';
import { SupplierSelect, SuppliersTab } from './logistics/Suppliers';
import { Card, Empty, Field, Loader, Modal, Status, Table, Tabs, useAction, useCan, useForm, useLoad, usePath, useLinkTab } from '../ui';

const KIND: Record<string, string> = { to_site: 'До обект', return: 'Връщане', other: 'Друго' };
const NEXT: Record<string, [string, string]> = { planned: ['in_transit', 'На път'], in_transit: ['delivered', 'Доставена'] };
export const ASSET_KIND: Record<string, string> = { vehicle: 'Превозно средство', crane: 'Кран', manlift: 'Повдигач', generator: 'Генератор', other: 'Друго' };

/** The columns of a delivery, the same wherever deliveries are listed (here and in the project card). One item per line. */
export function deliveryCols(withProject: boolean): any[] {
  const canonical = (r: any) => r.status === 'planned' && r.origin === 'transform' ? ['Търси се превоз / Бланки', 'warn']
    : r.status === 'in_transit' ? ['На път / В транзит', 'info']
    : r.status === 'delivered' ? ['Доставено на обект', 'ok']
    : r.status === 'cancelled' ? ['Отменена', ''] : ['Планирана', ''];
  return [
    { key: 'code', title: '№', width: 110, render: (r: any) => <>{r.code}{r.supplier_order_code ? <div className="small muted">от {r.supplier_order_code}</div> : null}</> },
    ...(withProject ? [{ key: 'pj', title: 'Обект', render: (r: any) => <>{r.project_code} — {r.project_name}<div className="small muted">{r.customer_name}</div></> }] : []),
    { key: 'supplier', title: 'Доставчик', render: (r: any) => r.supplier_order_supplier || '—' },
    { key: 'kind', title: 'Вид', render: (r: any) => KIND[r.kind] || r.kind },
    { key: 'items_summary', title: 'Позиции', render: (r: any) => <span className="small" style={{ whiteSpace: 'pre-line' }}>{r.items_summary || '—'}</span> },
    { key: 'carrier', title: 'Превозвач / навло', render: (r: any) => <>{r.carrier || 'Търси се превоз'}{r.freight_eur != null ? <div className="small muted">{r.freight_eur} €{r.freight_with_project ? ' (с проекта)' : ''}</div> : null}</> },
    { key: 'departure_date', title: 'Тръгване', render: (r: any) => fmtDate(r.departure_date || r.planned_date) },
    { key: 'dates', title: 'Очаквана / реална', render: (r: any) => <>{fmtDate(r.expected_arrival)}{r.delivered_on ? <div className="small muted">ППП: {fmtDate(r.delivered_on)}</div> : null}</> },
    { key: 'note', title: 'Бележка', render: (r: any) => <span className="small" style={{ whiteSpace: 'pre-line' }}>{[r.supplier_order_specifics && `Специфика: ${r.supplier_order_specifics}`, r.note, r.courier_office && `Офис: ${r.courier_office}`, r.access_notes && `Достъп: ${r.access_notes}`].filter(Boolean).join('\n') || '—'}</span> },
    { key: 'status', title: 'Статус', render: (r: any) => { const s = canonical(r); return <span className={'badge ' + s[1]}>{s[0]}</span>; } },
  ];
}

export function Logistics() {
  const path = usePath();
  const [pid, setPid] = useState(new URLSearchParams(path.split('?')[1] || '').get('pid') || '');
  const [tab, setTab, focus] = useLinkTab('deliveries');
  React.useEffect(() => { const p = new URLSearchParams(path.split('?')[1] || '').get('pid'); if (p) setPid(p); }, [path]);
  const port = useLoad<any>('/logistics');
  const q = pid ? `?project_id=${pid}` : '';
  const deliveries = useLoad<any[]>(`/deliveries${q}`);
  const assets = useLoad<any[]>('/assets');
  const allocations = useLoad<any[]>(`/asset-allocations${q}`);
  const products = useLoad<any[]>('/products');
  const orders = useLoad<any[]>(`/supplier-orders${q}`);
  const proc = useLoad<any>(tab === 'consumption' && pid ? `/projects/${pid}/procurement` : null, [tab, pid]);
  const cons = useLoad<any>(tab === 'consumption' && pid ? `/projects/${pid}/consumption` : null, [tab, pid]);
  const [selLines, setSelLines] = useState<Record<number, boolean>>({});
  React.useEffect(() => setSelLines({}), [pid]);
  const reloadAll = () => { port.reload(); deliveries.reload(); assets.reload(); allocations.reload(); orders.reload(); proc.reload(); cons.reload(); };
  const can = useCan();
  const write = can('logistics', 'write');
  const projects: any[] = port.data?.projects || [];
  const totals = port.data?.totals;

  const [modal, setModal] = useState<null | { kind: string; row?: any; initialItems?: any[]; initialSupplierId?: number | string }>(null);
  const close = () => setModal(null);
  const { run, busy } = useAction();

  const deliveryAction = (r: any, status: string, label: string) => {
    if (!window.confirm(`${label} ${r.code}?`)) return;
    run(async () => { await api.patch(`/deliveries/${r.id}`, { status, row_version: r.row_version }); reloadAll(); }, `${r.code}: ${label.toLowerCase()}`);
  };
  const patchLine = (line: any, body: any) => run(async () => {
    await api.patch(`/project-lines/${line.id}`, { ...body, row_version: line.row_version });
    await proc.reload();
  }, 'Редът от количествената сметка е записан');
  const selectedLines = (proc.data?.lines || []).filter((l: any) => selLines[l.id] && (l.counter?.remaining || 0) > 0);
  // L1-18: one supplier per group order — ticked lines without a supplier yet take the one chosen in the order
  const selSuppliers = [...new Set(selectedLines.map((l: any) => l.supplier_id).filter(Boolean))];
  const selectedSupplier = selSuppliers.length === 1 ? selSuppliers[0] : null;
  const sameSupplier = selectedLines.length > 0 && selSuppliers.length <= 1;

  return <>
    <div className="page-head"><h1>Логистика</h1><span className="spacer" />
      <select value={pid} onChange={e => setPid(e.target.value)} aria-label="Обект" style={{ minWidth: 220 }}>
        <option value="">Всички обекти</option>
        {projects.map(p => <option key={p.id} value={p.id}>{p.code} — {p.name}</option>)}
      </select></div>

    <Loader state={port}>
      {totals && <div className="grid g4" style={{ marginBottom: 14 }}>
        <div className="kpi"><div className="label">Доставки общо</div><div className="value">{totals.deliveries}</div></div>
        <div className="kpi warn"><div className="label">В транзит</div><div className="value">{totals.in_transit}</div></div>
        <div className="kpi"><div className="label">Разпределена техника</div><div className="value">{totals.active_allocations}</div></div>
        <div className="kpi"><div className="label">Свободна техника</div><div className="value">{port.data?.fleet?.available || 0}</div><div className="sub">от общо {Object.values(port.data?.fleet || {}).reduce((s: number, n: any) => s + n, 0)}</div></div>
      </div>}
      <Card title="Обекти — логистичен преглед" pad={false}>
        <Table rows={projects} empty={<Empty title="Няма обекти">Обектите се появяват при потвърдена оферта.</Empty>} cols={[
          { key: 'code', title: '№ / Обект', render: (r: any) => `${r.code} — ${r.name}` },
          { key: 'customer_name', title: 'Клиент' },
          { key: 'planned', title: 'Планирани', num: true, render: (r: any) => r.deliveries.planned },
          { key: 'in_transit', title: 'В транзит', num: true, render: (r: any) => r.deliveries.in_transit ? <span className="badge info">{r.deliveries.in_transit}</span> : 0 },
          { key: 'delivered', title: 'Доставени', num: true, render: (r: any) => r.deliveries.delivered },
          { key: 'cancelled', title: 'Отменени', num: true, render: (r: any) => r.deliveries.cancelled },
          { key: 'active_allocations', title: 'Техника', num: true, render: (r: any) => r.active_allocations || '—' },
        ]} />
      </Card>
    </Loader>

    <Tabs value={tab} onChange={setTab} tabs={[['deliveries', 'Доставки'], ['orders', 'Поръчки'], ['consumption', 'Количествена сметка'], ['suppliers', 'Доставчици'], ['assets', 'Техника']]} />
    {tab === 'suppliers' && <SuppliersTab write={write} />}

    {tab === 'deliveries' && <>
      {write && <div className="row" style={{ marginBottom: 10 }}><button className="primary sm" onClick={() => setModal({ kind: 'delivery' })}>+ Нова доставка</button></div>}
      <Card pad={false}><Loader state={deliveries}><Table focus={tab === 'deliveries' ? focus : null} rows={deliveries.data || []} empty={<Empty title="Няма доставки">Планирайте доставка на материали до обект.</Empty>} cols={[
        ...deliveryCols(true),
        { key: 'x', title: '', width: 310, render: (r: any) => <span className="row" style={{ flexWrap: 'nowrap' }}>
          <button className="sm" onClick={() => setModal({ kind: 'delivery_card', row: r })}>Отвори</button>
          <button className="sm" onClick={() => setModal({ kind: 'letters', row: r })}>Бланки</button>
          <button className="sm" onClick={() => setModal({ kind: 'documents', row: r })}>Документи</button>
          {write && !['delivered', 'cancelled'].includes(r.status) && NEXT[r.status] && <button className="sm primary" disabled={busy} onClick={() => deliveryAction(r, NEXT[r.status][0], NEXT[r.status][1])}>{NEXT[r.status][1]}</button>}
          {write && !['delivered', 'cancelled'].includes(r.status) && <button className="sm ghost" disabled={busy} onClick={() => deliveryAction(r, 'cancelled', 'Отмяна')}>Отказ</button>}
          {write && <button className="ghost sm" onClick={() => setModal({ kind: 'delivery', row: r })}>✎</button>}</span> },
      ]} /></Loader></Card>
    </>}

    {tab === 'orders' && <>
      {write && <div className="row" style={{ marginBottom: 10 }}><button className="primary sm" onClick={() => setModal({ kind: 'order' })}>+ Нова поръчка към доставчик</button></div>}
      <Card pad={false}><Loader state={orders}><Table focus={tab === 'orders' ? focus : null} rows={orders.data || []} empty={<Empty title="Няма поръчки">Поръчките към доставчици следят плащания, производство и доставка.</Empty>} cols={[
        { key: 'code', title: '№', width: 90 },
        { key: 'pj', title: 'Обект', render: (r: any) => <>{r.project_code} — {r.project_name}<div className="small muted">{r.line_description || ''}</div></> },
        { key: 'supplier', title: 'Доставчик' },
        // L1-50: the positions stay visible after the order is written
        { key: 'items', title: 'Позиции от КС', render: (r: any) => (r.items || []).length ? <span className="small">{(r.items as any[]).map(i => `${i.line_code || i.description} ×${i.qty}`).join(', ')}</span> : <span className="muted small">—</span> },
        { key: 'total_eur', title: 'Стойност €', num: true },
        { key: 'advance', title: 'Аванс', render: (r: any) => r.advance_paid_at ? <>{fmtDate(r.advance_paid_at)}<div className="small muted">{r.advance_eur ?? '—'} €</div></> : <span className="muted">неплатен</span> },
        { key: 'final', title: 'Доплащане', render: (r: any) => r.final_paid_at ? <>{fmtDate(r.final_paid_at)}<div className="small muted">{r.final_eur ?? '—'} €</div></> : <span className="muted">очаква</span> },
        // L1-60/64/67: the order terms — readiness after a producer delay, and a rolling forecast while the advance waits
        { key: 'ready', title: 'Готовност', render: (r: any) => r.ready_date ? <>{fmtDate(r.ready_date)}{r.terms?.producer_delay ? <div className="small muted">забава от производител</div> : r.days_left != null && r.days_left >= 0 ? <div className="small muted">след {r.days_left} дн.</div> : null}</>
          : r.terms?.ready_forecast ? <>{fmtDate(r.terms.ready_forecast)}<div className="small muted">прогноза — чака аванс</div></> : '—' },
        { key: 'expected', title: 'Очаквана доставка', render: (r: any) => r.expected_delivery ? <>{fmtDate(r.expected_delivery)}{r.delivery_forecast ? <div className="small muted">прогноза</div> : null}</> : '—' },
        { key: 'computed_status', title: 'Статус', render: (r: any) => <>{r.awaiting_invoice ? <span className="badge warn" title="Платено, но няма фактура от доставчика: разходът идва от фактурата">чака фактура</span> : null}<span className={r.late ? 'badge bad' : 'badge info'}>{r.phase_label || r.computed_status}</span></> },
        { key: 'x', title: '', width: 235, render: (r: any) => write && !['delivered', 'cancelled'].includes(r.status) ? <span className="row" style={{ flexWrap: 'nowrap' }}>
          <button className="sm primary" disabled={busy} onClick={() => run(async () => { await api.post(`/supplier-orders/${r.id}/ready`, {}); reloadAll(); }, 'Готовността е потвърдена')}>Готово</button>
          <button className="sm" onClick={() => setModal({ kind: 'pay_order', row: r })}>{can('finance', 'write') ? 'Плащане' : 'Докладвай плащане'}</button>
          <button className="ghost sm" onClick={() => setModal({ kind: 'order', row: r })}>✎</button></span> : null },
      ]} /></Loader></Card>
    </>}

    {tab === 'consumption' && <>
      {!pid && <Empty title="Изберете обект">Количествената сметка е по обект — филтрирайте от горния селектор. Поръчките и доставките остават общи за всички обекти.</Empty>}
      {pid && <>
        {write && <div className="row" style={{ marginBottom: 10 }}>
          <button className="primary sm" disabled={!sameSupplier} title={sameSupplier ? '' : 'Отметнете свободни позиции към един и същи доставчик'}
            onClick={() => setModal({ kind: 'order', initialSupplierId: selectedSupplier, initialItems: selectedLines.map((l: any) => ({ project_line_id: l.id, qty: l.counter.remaining })) } as any)}>+ Създай групова поръчка</button>
          {selectedLines.length > 0 && !sameSupplier && <span className="small muted">Груповата поръчка е към един доставчик.</span>}
        </div>}
        <Card title={`Количествена сметка — ${proc.data?.project?.code || ''}`} pad={false}><Loader state={proc}><Table rows={proc.data?.lines || []} empty={<Empty title="Няма позиции" />} cols={[
          { key: 'sel', title: '', width: 36, render: (l: any) => <input type="checkbox" checked={!!selLines[l.id]} disabled={!write || !(l.counter?.remaining > 0)} onChange={e => setSelLines(s => ({ ...s, [l.id]: e.target.checked }))} /> },
          { key: 'line', title: 'Позиция от КС', render: (l: any) => <>{l.code || l.id} — {l.description}<div className="small muted">{l.qty} {l.unit}</div></> },
          // L1-10: [Смени доставчик] from the register, „+ Нов доставчик“ in place; a position ordered in full changes it on its order
          { key: 'supplier', title: 'Производител / Доставчик', render: (l: any) => <SupplierSelect value={l.supplier_id || ''} empty="— не е избран —" disabled={!write || (l.counter?.remaining || 0) <= 0} options={proc.data?.suppliers || []} onAdded={() => proc.reload()}
            onChange={v => patchLine(l, { supplier_id: v ? Number(v) : null })} /> },
          { key: 'owner', title: 'Отговорник', render: (l: any) => <select value={l.order_owner || 'logistics'} disabled={!write} onChange={e => patchLine(l, { order_owner: e.target.value })}>
            <option value="logistics">Логистика</option><option value="technical">Технически р-л</option></select> },
          { key: 'transport', title: 'Транспорт от Логистика', render: (l: any) => <input type="checkbox" checked={!!l.transport_by_logistics} disabled={!write} onChange={e => patchLine(l, { transport_by_logistics: e.target.checked })} /> },
          { key: 'counter', title: 'Договорено - поръчано - остава', render: (l: any) => <b>{l.counter.contracted} - {l.counter.ordered} - {l.counter.remaining}</b> },
          { key: 'status', title: 'Статус', render: (l: any) => <span className={l.counter.remaining > 0 ? 'badge warn' : 'badge ok'}>{l.status_label}</span> },
        ]} /></Loader></Card>
        <Card title="Материали по норма и заредено на обекта" pad={false}><Loader state={cons}><Table rows={cons.data?.rows || []} empty={<Empty title="Няма данни" />} cols={[
          { key: 'code', title: 'Код', width: 90 }, { key: 'name', title: 'Продукт' }, { key: 'unit', title: 'Мярка', width: 60 },
          { key: 'required', title: 'Необходимо по КС', num: true },
          { key: 'expected', title: 'По рецепта (извършено)', num: true },
          { key: 'issued', title: 'Заредено на обект', num: true },
          { key: 'consumed', title: 'Вградено', num: true, render: (r: any) => <>{r.consumed}{r.basis === 'norm' && r.consumed ? <div className="small muted">по норма</div> : null}</> },
          { key: 'on_site', title: 'На обект (ост.)', num: true, render: (r: any) => r.on_site < 0 ? <span className="badge warn" title="Отчетено е вложено повече, отколкото е заредено на обекта">не е заредено {fmtNum(-r.on_site)}</span> : fmtNum(r.on_site) },
          { key: 'variance', title: 'Отклонение', num: true, render: (r: any) => r.over ? <span className="badge bad">{r.variance}</span> : r.variance },
        ]} /></Loader></Card>
      </>}
    </>}

    {tab === 'assets' && <>
      {write && <div className="row" style={{ marginBottom: 10, gap: 8 }}>
        <button className="primary sm" onClick={() => setModal({ kind: 'asset' })}>+ Техника</button>
        <button className="sm" onClick={() => setModal({ kind: 'allocation' })}>+ Разпредели</button></div>}
      <Card title="Автопарк и техника" pad={false}><Loader state={assets}><Table rows={assets.data || []} empty={<Empty title="Няма техника">Регистрирайте превозни средства и механизация.</Empty>} cols={[
        { key: 'code', title: '№', width: 80 }, { key: 'name', title: 'Име' },
        { key: 'kind', title: 'Вид', render: (r: any) => ASSET_KIND[r.kind] || r.kind },
        { key: 'plate', title: 'Рег. №' }, { key: 'location', title: 'Местоположение' },
        { key: 'status', title: 'Статус', render: (r: any) => <Status value={r.status} /> },
        { key: 'allocated_project', title: 'Разпределена за', render: (r: any) => r.allocated_project || <span className="muted">свободна</span> },
        { key: 'x', title: '', width: 40, render: (r: any) => write ? <button className="ghost sm" onClick={() => setModal({ kind: 'asset', row: r })}>✎</button> : null },
      ]} /></Loader></Card>
      <Card title="Разпределение по обекти" pad={false}><Loader state={allocations}><Table focus={tab === 'assets' ? focus : null} rows={allocations.data || []} empty={<Empty title="Няма разпределения">Техниката се разпределя към обекти за период.</Empty>} cols={[
        { key: 'pj', title: 'Обект', render: (r: any) => <>{r.project_code} — {r.project_name}</> },
        { key: 'asset', title: 'Техника', render: (r: any) => `${r.asset_name}${r.asset_plate ? ' (' + r.asset_plate + ')' : ''}` },
        { key: 'date_from', title: 'От', render: (r: any) => fmtDate(r.date_from) },
        { key: 'date_to', title: 'До', render: (r: any) => fmtDate(r.date_to) },
        { key: 'status', title: 'Статус', render: (r: any) => <Status value={r.status} /> },
        { key: 'note', title: 'Бележка' },
        { key: 'x', title: '', width: 150, render: (r: any) => write && !['completed', 'cancelled'].includes(r.status) ? <span className="row" style={{ flexWrap: 'nowrap' }}>
          {r.status === 'planned' && <button className="sm primary" disabled={busy} onClick={() => run(async () => { await api.patch(`/asset-allocations/${r.id}`, { status: 'active', row_version: r.row_version }); reloadAll(); }, 'Техниката е активна')}>Активирай</button>}
          <button className="sm ghost" disabled={busy} onClick={() => run(async () => { await api.patch(`/asset-allocations/${r.id}`, { status: 'completed', row_version: r.row_version }); reloadAll(); }, 'Разпределението е приключено')}>Приключи</button>
          <button className="sm ghost" disabled={busy} onClick={() => run(async () => { await api.patch(`/asset-allocations/${r.id}`, { status: 'cancelled', row_version: r.row_version }); reloadAll(); }, 'Разпределението е отменено')}>Отказ</button></span> : null },
      ]} /></Loader></Card>
    </>}

    {modal?.kind === 'pay_order' && <PaymentForm title={`Плащане по ${modal.row.code} — ${modal.row.supplier}`} url={`/supplier-orders/${modal.row.id}/payments`} report={!can('finance', 'write')} choices={orderChoices(modal.row)} vat={{ last: modal.row.last_vat_pct ?? null }} onClose={() => setModal(null)} onDone={reloadAll} />}
    {modal?.kind === 'order' && <OrderForm projects={projects} pid={pid} row={modal.row} initialItems={modal.initialItems} initialSupplierId={modal.initialSupplierId} onClose={close} onDone={reloadAll} />}
    {modal?.kind === 'delivery' && <DeliveryForm projects={projects} assets={assets.data || []} pid={pid} row={modal.row} onClose={close} onDone={reloadAll} />}
    {modal?.kind === 'delivery_card' && <DeliveryCard row={modal.row} onClose={close} />}
    {modal?.kind === 'letters' && <LettersModal row={modal.row} onClose={close} />}
    {modal?.kind === 'documents' && <DeliveryDocuments row={modal.row} onClose={close} />}
    {modal?.kind === 'asset' && <AssetForm row={modal.row} onClose={close} onDone={reloadAll} />}
    {modal?.kind === 'allocation' && <AllocationForm projects={projects} assets={assets.data || []} pid={pid} onClose={close} onDone={reloadAll} />}
  </>;
}

// ---------------------------------------------------------------- форми

function DeliveryDocuments({ row, onClose }: { row: any; onClose: () => void }) {
  const docs = useLoad<any[]>(`/projects/${row.project_id}/documents`);
  const { run, busy } = useAction();
  const can = useCan();
  const fileRef = React.useRef<HTMLInputElement>(null);
  const rows = (docs.data || []).filter((d: any) => (d.entity_type === 'delivery' && d.entity_id === row.id) || (row.supplier_order_id && d.entity_type === 'supplier_order' && d.entity_id === row.supplier_order_id));
  const attach = (file: File) => {
    const fd = new FormData();
    fd.append('file', file); fd.append('title', file.name); fd.append('entity_type', 'delivery'); fd.append('entity_id', String(row.id)); fd.append('category', 'document');
    return run(async () => {
      const res = await fetch(`/api/projects/${row.project_id}/documents`, { method: 'POST', credentials: 'same-origin', body: fd });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error || `Грешка ${res.status}`);
      await docs.reload();
    }, 'Документът е качен в папката на доставката');
  };
  return <Modal title={`Документи — ${row.code}`} onClose={onClose} wide footer={<><button onClick={onClose}>Затвори</button>
    {can('documents', 'write') && <button className="primary" disabled={busy} onClick={() => fileRef.current?.click()}>+ Качи ППП / транспортен документ</button>}</>}>
    <input ref={fileRef} type="file" accept=".pdf,.doc,.docx,.xls,.xlsx,.odt,.ods,.txt,.csv,image/*" style={{ display: 'none' }} onChange={e => { const f = e.target.files?.[0]; if (f) attach(f); e.target.value = ''; }} />
    <Loader state={docs}><Table rows={rows} empty={<Empty title="Папката е празна">Документите от поръчката се прехвърлят при трансформация; транспортните документи и ППП се качват тук.</Empty>} cols={[
      { key: 'title', title: 'Документ', render: (d: any) => { const v = d.versions?.[d.versions.length - 1]; return <>{d.title}<div className="small muted">{d.entity_type === 'supplier_order' ? 'от поръчката' : 'доставка'} · {v?.filename} · {v?.created_at?.slice(0, 10)}</div></>; } },
      { key: 'version', title: 'Версия', width: 70, render: (d: any) => `v${d.current_version}` },
      { key: 'x', title: '', width: 90, render: (d: any) => { const v = d.versions?.[d.versions.length - 1]; return v ? <a className="btn sm" href={`/api/documents/${v.id}/file`} target="_blank" rel="noreferrer">Отвори</a> : null; } },
    ]} /></Loader>
  </Modal>;
}

function DeliveryCard({ row, onClose }: { row: any; onClose: () => void }) {
  const cell = (k: string, v: any) => <div><div className="small muted">{k}</div><div>{v || '—'}</div></div>;
  return <Modal title={`Доставка ${row.code} — ${row.project_code}`} onClose={onClose} wide footer={<button onClick={onClose}>Затвори</button>}>
    <div className="grid g2">
      <Card title="А. Товарене и съдържание"><div className="grid g2">
        {cell('Съдържание', row.items_summary)}{cell('Палети', row.pallets)}{cell('Опаковка', row.packaging)}{cell('Поръчка', row.origin_note)}
      </div></Card>
      <Card title="Б. Превоз"><div className="grid g2">
        {cell('Превозвач / Спедитор', row.carrier)}{cell('Навло', row.freight_eur != null ? `${row.freight_eur} €` : '—')}
        {cell('Камион / CMR', [row.vehicle_plate_text, row.delivery_note].filter(Boolean).join(' / '))}{cell('Шофьор', [row.driver_name, row.driver_contact].filter(Boolean).join(' — '))}
        {cell('Тръгване', fmtDate(row.departure_date))}{cell('Очаквано пристигане', fmtDate(row.expected_arrival))}
      </div></Card>
      <Card title="В. Обект и разтоварване"><div className="grid g2">
        {cell('Обект', `${row.project_code} — ${row.project_name}`)}{cell('Адрес', row.address)}
        {cell('Разтоварване', row.unloading)}{cell('Контакт на обекта', row.unloading_contact)}{cell('Достъп', row.access_notes)}
      </div></Card>
      <Card title="Г. Документи и статус"><div className="grid g2">
        {cell('Статус', <Status value={row.status} />)}{cell('ППП дата', fmtDate(row.delivered_on))}{cell('Бележка', row.note)}{cell('Документи', row.delivery_note)}
      </div></Card>
    </div>
  </Modal>;
}

function LettersModal({ row, onClose }: { row: any; onClose: () => void }) {
  const [n, setN] = useState(1);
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

function ProjSelect({ projects, value, onChange }: { projects: any[]; value: string; onChange: (v: string) => void }) {
  return <Field label="Обект"><select value={value} onChange={e => onChange(e.target.value)} required>
    <option value="">— изберете —</option>
    {projects.map(p => <option key={p.id} value={p.id}>{p.code} — {p.name}</option>)}
  </select></Field>;
}

function DeliveryForm({ projects, assets, pid, row, onClose, onDone }: { projects: any[]; assets: any[]; pid: string; row?: any; onClose: () => void; onDone: () => void }) {
  const { run, busy } = useAction();
  const edit = !!row;
  const [items, setItems] = useState<any[]>([{ product_id: '', qty: '' }]);
  const f = useForm({ project_id: row ? String(row.project_id) : pid, kind: row?.kind || 'to_site', planned_date: row?.planned_date || '', carrier: row?.carrier || '',
    courier_office: row?.courier_office || '', pallets: row?.pallets != null ? String(row.pallets) : '', palletized: row ? String(row.palletized) : '1',
    vehicle_asset_id: row?.vehicle_asset_id ? String(row.vehicle_asset_id) : '', unloading: row?.unloading || '', address: row?.address || '',
    access_notes: row?.access_notes || '', note: row?.note || '', freight_eur: row?.freight_eur != null ? String(row.freight_eur) : '', departure_date: row?.departure_date || '',
    expected_arrival: row?.expected_arrival || '', delivered_on: row?.delivered_on || '', unloading_contact: row?.unloading_contact || '', driver_name: row?.driver_name || '',
    driver_contact: row?.driver_contact || '', vehicle_plate_text: row?.vehicle_plate_text || '', packaging: row?.packaging || '', delivery_note: row?.delivery_note || '' });
  const products = useLoad<any[]>('/products');
  const setItem = (i: number, k: string, v: string) => setItems(rows => rows.map((r, j) => j === i ? { ...r, [k]: v } : r));
  const save = () => run(async () => {
    const body: any = { kind: f.v.kind, planned_date: f.v.planned_date || undefined, carrier: f.v.carrier || undefined, courier_office: f.v.courier_office || undefined,
      pallets: f.v.pallets === '' ? undefined : Number(f.v.pallets), palletized: f.v.palletized === '1',
      vehicle_asset_id: f.v.vehicle_asset_id ? Number(f.v.vehicle_asset_id) : undefined, unloading: f.v.unloading || undefined,
      address: f.v.address || undefined, access_notes: f.v.access_notes || undefined, note: f.v.note || undefined,
      freight_eur: f.v.freight_eur === '' ? undefined : Number(f.v.freight_eur), departure_date: f.v.departure_date || undefined, expected_arrival: f.v.expected_arrival || undefined,
      delivered_on: f.v.delivered_on || undefined, unloading_contact: f.v.unloading_contact || undefined, driver_name: f.v.driver_name || undefined, driver_contact: f.v.driver_contact || undefined,
      vehicle_plate_text: f.v.vehicle_plate_text || undefined, packaging: f.v.packaging || undefined, delivery_note: f.v.delivery_note || undefined };
    if (edit) await api.patch(`/deliveries/${row.id}`, { ...body, row_version: row.row_version });
    else await api.post('/deliveries', { ...body, project_id: Number(f.v.project_id), items: items.filter(i => i.product_id && Number(i.qty) > 0).map(i => ({ product_id: Number(i.product_id), qty: Number(i.qty) })) });
    onDone(); onClose();
  }, edit ? 'Доставката е обновена' : 'Доставката е планирана');
  return <Modal title={edit ? `Доставка ${row.code}` : 'Нова доставка'} onClose={onClose} wide footer={<><button className="ghost" onClick={onClose}>Отказ</button>
    <button className="primary" disabled={busy || !f.v.project_id || (!edit && !items.some(i => i.product_id && Number(i.qty) > 0))} onClick={save}>Запази</button></>}>
    <div className="form c2">
      <ProjSelect projects={projects} value={f.v.project_id} onChange={v => f.set('project_id', v)} />
      <Field label="Вид"><select {...f.bind('kind')}><option value="to_site">До обект</option><option value="return">Връщане</option><option value="other">Друго</option></select></Field>
      <Field label="Планирана дата"><input type="date" {...f.bind('planned_date')} /></Field>
      <Field label="Превозвач"><input {...f.bind('carrier')} placeholder="Econt, Speedy…" /></Field>
      <Field label="Куриерски офис"><input {...f.bind('courier_office')} /></Field>
      <Field label="Палети"><input type="number" min="0" step="1" {...f.bind('pallets')} /></Field>
      <Field label="Палетирано"><select {...f.bind('palletized')}><option value="1">Да</option><option value="0">Не</option></select></Field>
      <Field label="Техника"><select {...f.bind('vehicle_asset_id')}><option value="">— без техника —</option>
        {assets.map((a: any) => <option key={a.id} value={a.id}>{a.name}{a.plate ? ' (' + a.plate + ')' : ''}</option>)}</select></Field>
      <Field label="Разтоварване"><input {...f.bind('unloading')} placeholder="кран, ръчно…" /></Field>
      <Field label="Адрес"><input {...f.bind('address')} /></Field>
      <Field label="Достъп до обекта"><input {...f.bind('access_notes')} /></Field>
      <Field label="Навло €"><input type="number" min="0" step="any" {...f.bind('freight_eur')} /></Field>
      <Field label="Дата на тръгване"><input type="date" {...f.bind('departure_date')} /></Field>
      <Field label="Очаквано пристигане"><input type="date" {...f.bind('expected_arrival')} /></Field>
      <Field label="ППП дата"><input type="date" {...f.bind('delivered_on')} /></Field>
      <Field label="Контакт за разтоварване"><input {...f.bind('unloading_contact')} /></Field>
      <Field label="Шофьор"><input {...f.bind('driver_name')} /></Field>
      <Field label="Контакт шофьор"><input {...f.bind('driver_contact')} /></Field>
      <Field label="Камион / рег. №"><input {...f.bind('vehicle_plate_text')} /></Field>
      <Field label="Опаковка"><input {...f.bind('packaging')} /></Field>
      <Field label="CMR / документ"><input {...f.bind('delivery_note')} /></Field>
      <Field label="Бележка" full><input {...f.bind('note')} /></Field>
      {!edit && <div className="full" style={{ gridColumn: '1 / -1' }}>
        <div className="row" style={{ justifyContent: 'space-between', marginBottom: 6 }}><b>Артикули</b>
          <button type="button" className="sm ghost" onClick={() => setItems(rows => [...rows, { product_id: '', qty: '' }])}>+ ред</button></div>
        {items.map((it, i) => <div className="row" key={i} style={{ marginBottom: 6 }}>
          <select value={it.product_id} onChange={e => setItem(i, 'product_id', e.target.value)} style={{ flex: 2 }}>
            <option value="">— продукт —</option>
            {(products.data || []).map((p: any) => <option key={p.id} value={p.id}>{p.code} — {p.name} ({p.unit})</option>)}
          </select>
          <input type="number" min="0" step="any" placeholder="кол." value={it.qty} onChange={e => setItem(i, 'qty', e.target.value)} style={{ width: 110 }} />
          <button type="button" className="ghost sm" onClick={() => setItems(rows => rows.filter((_, j) => j !== i))}>×</button>
        </div>)}
      </div>}
    </div>
  </Modal>;
}

function AssetForm({ row, onClose, onDone }: { row?: any; onClose: () => void; onDone: () => void }) {
  const { run, busy } = useAction();
  const edit = !!row;
  const f = useForm({ name: row?.name || '', kind: row?.kind || 'vehicle', plate: row?.plate || '', status: row?.status || 'available', location: row?.location || '', notes: row?.notes || '' });
  const save = () => run(async () => {
    const body = { name: f.v.name, kind: f.v.kind, plate: f.v.plate || undefined, status: f.v.status, location: f.v.location || undefined, notes: f.v.notes || undefined };
    if (edit) await api.patch(`/assets/${row.id}`, { ...body, row_version: row.row_version });
    else await api.post('/assets', body);
    onDone(); onClose();
  }, edit ? 'Техниката е обновена' : 'Техниката е регистрирана');
  return <Modal title={edit ? `Техника ${row.code}` : 'Нова техника'} onClose={onClose} footer={<><button className="ghost" onClick={onClose}>Отказ</button>
    <button className="primary" disabled={busy || !f.v.name || !f.v.kind} onClick={save}>Запази</button></>}>
    <div className="form c2">
      <Field label="Име"><input {...f.bind('name')} required placeholder="Фургон, кран, повдигач…" /></Field>
      <Field label="Вид"><select {...f.bind('kind')}>{Object.entries(ASSET_KIND).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
      <Field label="Рег. №"><input {...f.bind('plate')} /></Field>
      <Field label="Статус"><select {...f.bind('status')}><option value="available">Налична</option><option value="in_use">В употреба</option><option value="maintenance">В ремонт</option><option value="retired">Извадена</option></select></Field>
      <Field label="Местоположение"><input {...f.bind('location')} /></Field>
      <Field label="Бележка" full><input {...f.bind('notes')} /></Field>
    </div>
  </Modal>;
}

function AllocationForm({ projects, assets, pid, onClose, onDone }: { projects: any[]; assets: any[]; pid: string; onClose: () => void; onDone: () => void }) {
  const { run, busy } = useAction();
  const [assetId, setAssetId] = useState('');
  const f = useForm({ project_id: pid, date_from: '', date_to: '', status: 'planned', note: '' });
  const save = () => run(async () => {
    await api.post('/asset-allocations', { asset_id: Number(assetId), project_id: Number(f.v.project_id), date_from: f.v.date_from, date_to: f.v.date_to,
      status: f.v.status, note: f.v.note || undefined });
    onDone(); onClose();
  }, 'Техниката е разпределена');
  return <Modal title="Разпредели техника" onClose={onClose} footer={<><button className="ghost" onClick={onClose}>Отказ</button>
    <button className="primary" disabled={busy || !assetId || !f.v.project_id || !f.v.date_from || !f.v.date_to} onClick={save}>Разпредели</button></>}>
    <div className="form c2">
      <Field label="Техника"><select value={assetId} onChange={e => setAssetId(e.target.value)} required>
        <option value="">— изберете —</option>
        {assets.filter((a: any) => ['available', 'in_use'].includes(a.status)).map((a: any) => <option key={a.id} value={a.id}>{a.name}{a.plate ? ' (' + a.plate + ')' : ''}{a.allocated_project ? ' — заета: ' + a.allocated_project : ''}</option>)}
      </select></Field>
      <ProjSelect projects={projects} value={f.v.project_id} onChange={v => f.set('project_id', v)} />
      <Field label="От дата"><input type="date" {...f.bind('date_from')} required /></Field>
      <Field label="До дата"><input type="date" {...f.bind('date_to')} required /></Field>
      <Field label="Статус"><select {...f.bind('status')}><option value="planned">Планирано</option><option value="active">Активно</option></select></Field>
      <Field label="Бележка" full><input {...f.bind('note')} /></Field>
    </div>
  </Modal>;
}

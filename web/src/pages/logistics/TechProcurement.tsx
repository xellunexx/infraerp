// Технически → КС и доставчици (Указания „Логистика“, 11.12.2026 — L1-11/13): кой доставя всяка позиция (смяната на
// доставчик в Логистика се вижда тук веднага — един запис) и позициите, които Техническият поръчва сам.
import React, { useState } from 'react';
import { Card, Empty, Loader, Table, useCan, useLoad } from '../../ui';
import { OrderForm } from './OrderForm';

export function TechProcurementTab({ pid, project }: { pid: number; project: any }) {
  const proc = useLoad<any>(`/projects/${pid}/procurement`);
  const prog = useLoad<any>(`/projects/${pid}/logistics-progress`);
  const can = useCan();
  const write = can('logistics', 'write');
  const [sel, setSel] = useState<Record<number, boolean>>({});
  const [order, setOrder] = useState<null | { items: any[]; supplier: number | null }>(null);
  const lines: any[] = proc.data?.lines || [];
  const posOf = new Map(lines.map((l: any, i: number) => [l.id, i + 1]));
  const statusOf = new Map<number, any>();
  for (const r of prog.data?.rows || []) for (const id of r.project_line_ids || [r.project_line_id]) statusOf.set(id, r);
  const mine = lines.filter((l: any) => l.order_owner === 'technical');
  const picked = mine.filter((l: any) => sel[l.id] && (l.counter?.remaining || 0) > 0);
  const suppliers = [...new Set(picked.map((l: any) => l.supplier_id).filter(Boolean))];
  const status = (l: any) => { const r = statusOf.get(l.id); return r ? <span className={r.late ? 'badge bad' : 'badge info'}>{r.status}</span> : <span className="badge warn">{l.status_label}</span>; };
  return <Loader state={proc}>
    <Card title="Позиции на Технически р-л (поръчва ги сам)" pad={false} actions={write && mine.length ? <button className="primary sm" disabled={!picked.length || suppliers.length > 1}
      title={suppliers.length > 1 ? 'Една поръчка е към един доставчик' : ''}
      onClick={() => setOrder({ items: picked.map((l: any) => ({ project_line_id: l.id, qty: l.counter.remaining })), supplier: (suppliers[0] as number) ?? null })}>Поръчай</button> : null}>
      <Table rows={mine} empty={<Empty title="Няма позиции на Технически">Логистика определя в КС кои позиции поръчва Техническият р-л.</Empty>} cols={[
        { key: 'sel', title: '', width: 36, render: (l: any) => <input type="checkbox" checked={!!sel[l.id]} disabled={!write || !(l.counter?.remaining > 0)} onChange={e => setSel(s => ({ ...s, [l.id]: e.target.checked }))} /> },
        { key: 'line', title: 'Позиция от КС', render: (l: any) => <>Поз. {posOf.get(l.id)} — {l.description}<div className="small muted">{l.qty} {l.unit}</div></> },
        { key: 'supplier', title: 'Доставчик', render: (l: any) => l.supplier_name || <span className="muted">не е избран</span> },
        { key: 'counter', title: 'Договорено - поръчано - остава', render: (l: any) => `${l.counter.contracted} - ${l.counter.ordered} - ${l.counter.remaining}` },
        { key: 'status', title: 'Статус', render: status },
      ]} />
    </Card>
    <Card title="Количествена сметка — доставчици" pad={false}>
      <Table rows={lines} empty={<Empty title="Няма позиции" />} cols={[
        { key: 'line', title: 'Позиция от КС', render: (l: any) => <>Поз. {posOf.get(l.id)} — {l.description}</> },
        { key: 'supplier', title: 'Производител / Доставчик', render: (l: any) => l.supplier_name || <span className="muted">не е избран</span> },
        { key: 'owner', title: 'Поръчва', render: (l: any) => l.order_owner_label },
        { key: 'transport', title: 'Транспорт от Логистика', render: (l: any) => l.transport_by_logistics ? 'Да' : 'Не' },
        { key: 'status', title: 'Статус', render: status },
      ]} />
    </Card>
    {order && <OrderForm projects={[{ id: pid, code: project?.code, name: project?.name }]} pid={String(pid)} initialItems={order.items} initialSupplierId={order.supplier ?? undefined}
      ownerDept="technical" onClose={() => setOrder(null)} onDone={() => { setSel({}); proc.reload(); prog.reload(); }} />}
  </Loader>;
}

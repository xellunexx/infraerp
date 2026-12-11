// Регистърът на доставчиците (Указания „Логистика“, 11.12.2026 — L1-08/10/41/42, решения 14 и 15): един списък, от който
// избират КС, поръчката към доставчик и продуктът в каталога. Нов доставчик се добавя на място с „+ Нов доставчик“.
import React, { useState } from 'react';
import { api } from '../../api';
import { Card, Empty, Field, Loader, Modal, Table, useAction, useCan, useForm, useLoad } from '../../ui';

/** Add or edit one supplier of the register. `onDone` gets the saved row. */
export function SupplierForm({ row, onClose, onDone }: { row?: any; onClose: () => void; onDone: (s: any) => void }) {
  const { run, busy } = useAction();
  const edit = !!row;
  const f = useForm({ name: row?.name || '', country: row?.country || '', city: row?.city || '', address: row?.address || '', contact: row?.contact || '',
    email: row?.email || '', phone: row?.phone || '', lang: row?.lang || 'bg', active: row ? (row.active ? '1' : '0') : '1' });
  const save = () => run(async () => {
    const body: any = { name: f.v.name, country: f.v.country, city: f.v.city, address: f.v.address, contact: f.v.contact, email: f.v.email, phone: f.v.phone, lang: f.v.lang };
    const saved = edit ? await api.patch(`/suppliers/${row.id}`, { ...body, active: f.v.active === '1', row_version: row.row_version }) : await api.post('/suppliers', body);
    onDone(saved); onClose();
  }, edit ? 'Доставчикът е записан' : 'Доставчикът е добавен в регистъра');
  return <Modal title={edit ? `Доставчик — ${row.name}` : 'Нов доставчик'} onClose={onClose}
    footer={<><button className="ghost" onClick={onClose}>Отказ</button><button className="primary" disabled={busy || !f.v.name.trim()} onClick={save}>Запази</button></>}>
    <div className="form c2">
      <Field label="Име (производител / доставчик)" full><input {...f.bind('name')} autoFocus /></Field>
      <Field label="Държава"><input {...f.bind('country')} /></Field>
      <Field label="Град"><input {...f.bind('city')} /></Field>
      <Field label="Адрес за товарене" full><input {...f.bind('address')} /></Field>
      <Field label="Лице за контакт"><input {...f.bind('contact')} /></Field>
      <Field label="Телефон"><input {...f.bind('phone')} /></Field>
      <Field label="Имейл"><input {...f.bind('email')} /></Field>
      <Field label="Език на писмата"><select {...f.bind('lang')}><option value="bg">Български</option><option value="en">English</option></select></Field>
      {edit && <Field label="Състояние"><select {...f.bind('active')}><option value="1">Активен</option><option value="0">Неактивен (не се предлага)</option></select></Field>}
    </div>
  </Modal>;
}

/** The supplier dropdown of the register (no free text, decision 15). `prefer` lists first the suppliers of the project's КС
 *  (L1-41); „+ Нов доставчик“ adds one in place and selects it. */
export function SupplierSelect({ value, onChange, prefer = [], disabled, empty = '— изберете доставчик —', options, onAdded }:
  { value: string | number | null | undefined; onChange: (id: string) => void; prefer?: (number | null | undefined)[]; disabled?: boolean; empty?: string;
    options?: any[]; onAdded?: () => Promise<unknown> | void }) {
  // a table of many rows passes the register it already has (`options`) instead of each row loading it
  const list = useLoad<any[]>(options ? null : '/suppliers');
  const can = useCan();
  const [adding, setAdding] = useState(false);
  const first = new Set(prefer.filter(Boolean).map(Number));
  const rows = options || list.data || [];
  const top = rows.filter(s => first.has(s.id)), rest = rows.filter(s => !first.has(s.id));
  return <span className="row" style={{ flexWrap: 'nowrap', gap: 6, width: '100%' }}>
    <select value={value == null ? '' : String(value)} disabled={disabled} onChange={e => onChange(e.target.value)} style={{ flex: 1, minWidth: 0 }}>
      <option value="">{empty}</option>
      {top.length > 0 && <optgroup label="От количествената сметка">{top.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</optgroup>}
      {top.length > 0 ? <optgroup label="Всички от регистъра">{rest.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</optgroup>
        : rest.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
    </select>
    {can('logistics', 'write') && !disabled && <button type="button" className="sm ghost" style={{ whiteSpace: 'nowrap' }} onClick={() => setAdding(true)}>+ Нов доставчик</button>}
    {adding && <SupplierForm onClose={() => setAdding(false)} onDone={async (s: any) => { await (onAdded ? onAdded() : list.reload()); onChange(String(s.id)); }} />}
  </span>;
}

/** Логистика → Доставчици: the register itself. */
export function SuppliersTab({ write }: { write: boolean }) {
  const list = useLoad<any[]>('/suppliers?all=1');
  const [modal, setModal] = useState<null | { row?: any }>(null);
  return <>
    {write && <div className="row" style={{ marginBottom: 10 }}><button className="primary sm" onClick={() => setModal({})}>+ Нов доставчик</button></div>}
    <Card title="Регистър на доставчиците" pad={false}><Loader state={list}><Table rows={list.data || []}
      empty={<Empty title="Няма доставчици">Добавете производителите и доставчиците — от тук избират КС, поръчките и каталогът.</Empty>} cols={[
        { key: 'name', title: 'Доставчик / производител', render: (s: any) => <>{s.name}{!s.active ? <span className="badge" style={{ marginLeft: 6 }}>неактивен</span> : null}</> },
        { key: 'place', title: 'Товарене', render: (s: any) => [s.city, s.country].filter(Boolean).join(', ') || '—' },
        { key: 'contact', title: 'Контакт', render: (s: any) => <>{s.contact || '—'}<div className="small muted">{[s.phone, s.email].filter(Boolean).join(' · ')}</div></> },
        { key: 'lang', title: 'Език', width: 70, render: (s: any) => s.lang === 'en' ? 'EN' : 'BG' },
        { key: 'x', title: '', width: 40, render: (s: any) => write ? <button className="ghost sm" onClick={() => setModal({ row: s })}>✎</button> : null },
      ]} /></Loader></Card>
    {modal && <SupplierForm row={modal.row} onClose={() => setModal(null)} onDone={() => list.reload()} />}
  </>;
}

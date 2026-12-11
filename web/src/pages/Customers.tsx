import React, { useState } from 'react';
import { api } from '../api';
import { Card, Empty, Field, Loader, Modal, Table, useAction, useCan, useFilter, useForm, useLoad } from '../ui';

// ТЪмния 7 т.9: a client is a company, a person, a municipality or other; it has several contacts, each with a position
export const CUSTOMER_KIND: Record<string, string> = { company: 'Фирма', person: 'Физическо лице', municipality: 'Община', other: 'Друго' };
export type Contact = { name: string; position: string; phone: string; email: string };
const EMPTY_CONTACT: Contact = { name: '', position: '', phone: '', email: '' };
export const contactRows = (c: any): Contact[] => (c?.contacts?.length ? c.contacts : c?.contact_person || c?.phone || c?.email ? [{ name: c.contact_person || '', phone: c.phone || '', email: c.email || '' }] : [])
  .map((x: any) => ({ name: x.name || '', position: x.position || '', phone: x.phone || '', email: x.email || '' }));
/** What the server takes: rows with a name (an empty row the form left behind is dropped). */
export const cleanRows = (rows: Contact[]) => rows.filter(r => r.name.trim() || r.position.trim() || r.phone.trim() || r.email.trim());

/** The contact list as rows of inputs: name, position, phone, e-mail; „+ Лице“ adds one, ✕ removes it. The first one is the main contact. */
export function ContactsEditor({ rows, onChange, disabled }: { rows: Contact[]; onChange: (rows: Contact[]) => void; disabled?: boolean }) {
  const set = (i: number, k: keyof Contact, v: string) => onChange(rows.map((r, j) => j === i ? { ...r, [k]: v } : r));
  return <div className="contacts-edit">
    {rows.length === 0 && <div className="muted small">Няма лица за контакт.</div>}
    {rows.map((r, i) => <div key={i} className="row" style={{ flexWrap: 'nowrap', gap: 6, marginBottom: 6 }}>
      <input aria-label={`Лице ${i + 1}: име`} placeholder={i === 0 ? 'Име (основно лице)' : 'Име'} value={r.name} disabled={disabled} onChange={e => set(i, 'name', e.target.value)} />
      <input aria-label={`Лице ${i + 1}: длъжност`} placeholder="Длъжност, напр. Кмет" value={r.position} disabled={disabled} onChange={e => set(i, 'position', e.target.value)} />
      <input aria-label={`Лице ${i + 1}: телефон`} placeholder="Телефон" inputMode="tel" value={r.phone} disabled={disabled} onChange={e => set(i, 'phone', e.target.value)} />
      <input aria-label={`Лице ${i + 1}: имейл`} placeholder="Имейл" type="email" value={r.email} disabled={disabled} onChange={e => set(i, 'email', e.target.value)} />
      {!disabled && <button type="button" className="ghost sm" title="Махни лицето" aria-label={`Махни лице ${i + 1}`} onClick={() => onChange(rows.filter((_, j) => j !== i))}>✕</button>}
    </div>)}
    {!disabled && <button type="button" className="sm" onClick={() => onChange([...rows, { ...EMPTY_CONTACT }])}>+ Лице за контакт</button>}
  </div>;
}

const BLANK = { name: '', kind: 'company', vat_no: '', address: '', notes: '' };

export function CustomerForm({ initial, onClose, onSaved }: { initial?: any; onClose: () => void; onSaved: (c: any) => void }) {
  const f = useForm({ ...BLANK, ...(initial ? { name: initial.name || '', kind: initial.kind || 'company', vat_no: initial.vat_no || '', address: initial.address || '', notes: initial.notes || '' } : {}) });
  const [contacts, setContacts] = useState<Contact[]>(() => { const r = contactRows(initial); return r.length ? r : [{ ...EMPTY_CONTACT }]; });
  const { run, busy } = useAction();
  const save = () => run(async () => {
    const body = { ...f.v, contacts: cleanRows(contacts), ...(initial?.id ? { row_version: initial.row_version } : {}) };
    const saved = initial?.id ? await api.patch(`/customers/${initial.id}`, body) : await api.post('/customers', body);
    onSaved(saved); onClose();
  }, 'Клиентът е записан');
  return <Modal title={initial?.id ? `Клиент ${initial.code}` : 'Нов клиент'} onClose={onClose} wide
    footer={<><button onClick={onClose}>Отказ</button><button className="primary" disabled={busy || !String(f.v.name).trim()} onClick={save}>Запис</button></>}>
    <div className="form c2">
      <Field label={f.v.kind === 'municipality' ? 'Община' : 'Фирма / лице'} full><input {...f.bind('name')} autoFocus placeholder={f.v.kind === 'municipality' ? 'напр. Община Пловдив' : ''} /></Field>
      <Field label="Вид"><select {...f.bind('kind')}>{Object.entries(CUSTOMER_KIND).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
      <Field label={f.v.kind === 'municipality' ? 'БУЛСТАТ' : 'ЕИК / ДДС №'}><input {...f.bind('vat_no')} /></Field>
      <Field label="Адрес" full><input {...f.bind('address')} /></Field>
      <Field label="Лица за контакт" full><ContactsEditor rows={contacts} onChange={setContacts} /></Field>
      <Field label="Бележки" full><textarea {...f.bind('notes')} /></Field>
    </div>
  </Modal>;
}

export function Customers() {
  const list = useLoad<any[]>('/customers');
  const can = useCan();
  const [q, setQ] = useState('');
  const [edit, setEdit] = useState<any | null>(null);
  const rows = useFilter(list.data, q, r => [r.code, r.name, CUSTOMER_KIND[r.kind], ...(r.contacts || []).flatMap((c: any) => [c.name, c.position, c.phone, c.email]), r.contact_person, r.phone, r.email, r.address].join(' '));
  return <>
    <div className="page-head"><h1>Клиенти</h1><span className="spacer" />
      <input style={{ maxWidth: 260 }} placeholder="Филтър" value={q} onChange={e => setQ(e.target.value)} />
      {can('customers', 'write') && <button className="primary" onClick={() => setEdit({})}>Нов клиент</button>}</div>
    <Card pad={false}><Loader state={list}>
      <Table rows={rows} onRow={can('customers', 'write') ? setEdit : undefined} empty={<Empty title="Няма клиенти">Добавете първия клиент, за да създадете запитване или оферта.</Empty>} cols={[
        { key: 'code', title: 'Код', width: 90 }, { key: 'name', title: 'Име' }, { key: 'kind', title: 'Вид', width: 110, render: (r: any) => CUSTOMER_KIND[r.kind] || r.kind },
        { key: 'contact_person', title: 'Лица за контакт', render: (r: any) => (r.contacts || []).length ? <>{r.contacts.map((c: any) => <div key={c.id}>{c.name}{c.position ? <span className="muted"> · {c.position}</span> : null}</div>)}</> : r.contact_person || '' },
        { key: 'phone', title: 'Телефон' }, { key: 'email', title: 'Имейл' }, { key: 'address', title: 'Адрес' }]} />
    </Loader></Card>
    {edit && <CustomerForm initial={edit.id ? edit : undefined} onClose={() => setEdit(null)} onSaved={() => list.reload()} />}
  </>;
}

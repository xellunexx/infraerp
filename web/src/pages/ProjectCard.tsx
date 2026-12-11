// Картон на обекта: the single project workspace. Every tab reads the shared project records; nothing is copied.
import React, { useEffect, useRef, useState } from 'react';
import { api, fmtDate, fmtDateTime, fmtMoney, fmtNum } from '../api';
import { docKindLabel } from '../docKinds';
import { contractEnd } from './contract/contractEnd';
import { ANNEX_FIELD_LABEL, reviewRows, reviewChanges, nowOf, menuOf, unitButton, toggleUnit, type ReviewRow } from './contract/annexReview';
import { WeatherCard } from './Weather';
import { MILESTONE, PaymentForm, milestoneChoices } from './PaymentForm';
import { deliveryCols } from './Logistics';
import { Gantt } from '../Gantt';
import { ContractCalendar } from '../Calendar';
import { MaterialsEditor, cleanMats, type Mat } from './Materials';
import { ContactsEditor, contactRows, cleanRows, CUSTOMER_KIND, type Contact } from './Customers';
import { Card, DeptBadge, Empty, Field, Kpi, Link, Loader, Modal, NewVersionButton, Progress, Status, Table, Tabs, navigate, useAction, useCan, useCurrency, useForm, useLoad, useMessages, usePath, VersionLinks, useFocus } from '../ui';

const PLANNED = ['Технически спецификации', 'Склад'];

// Етапите на договора са огледало на домейн факти — сървърът отказва ръчни отметки по тях.
const DOMAIN_STAGES = new Set(['project_card', 'contract_generation', 'contract_approval']);

// R-M3: the object page stays light. The contract's home is the „Договори" module — this tab is a short read-only
// summary (number, value, period, payment status) with a link into it; the annex regions of the project stay here.
// Nothing is deleted on the server — the same endpoints simply have their editing screens in the module now.
function ContractTab({ pid, onChange }: { pid: number; onChange: () => void }) {
  const c = useLoad<any>(`/projects/${pid}/contract`);
  const can = useCan();
  const cur = useCurrency();
  const docs = useLoad<any[]>(`/projects/${pid}/documents`);
  const d = c.data;
  if (!d) return <Loader state={c}><Empty title="Няма договор за този обект" /></Loader>;
  const write = can('contracts', 'write');
  const agreed = d.versions?.find((v: any) => v.version === d.active_version)?.total_value ?? d.total ?? null;
  const planned = (d.payments || []).reduce((s: number, p: any) => s + (p.gross || 0), 0);
  const paid = (d.payments || []).reduce((s: number, p: any) => s + (p.paid || 0), 0);
  const overdue = (d.payments || []).filter((p: any) => p.status === 'overdue').length;
  const endDate = contractEnd(d);   // the end the contract screen shows (one rule: contract/contractEnd.ts)
  return <>
    <Card title={<span>Договор {d.code} <Status value={d.status} /></span>}
      actions={<Link className="btn sm primary" to={`/contracts/${d.id}`}>Отвори в Договори</Link>}>
      <div className="row" style={{ gap: 24, flexWrap: 'wrap' }}>
        <div><div className="muted small">Стойност без ДДС</div><b>{agreed != null ? `${fmtMoney(agreed)} ${cur}` : '—'}</b></div>
        <div><div className="muted small">Период</div><b>{d.signed_on ? `${fmtDate(d.signed_on)} — ${endDate ? fmtDate(endDate) : '…'}` : 'неподписан'}</b></div>
        <div style={{ minWidth: 220 }}><div className="muted small">Плащания — {fmtMoney(paid)} от {fmtMoney(planned)} {cur} с ДДС{overdue ? ` · ${overdue} просрочени` : ''}</div>
          <Progress pct={planned ? Math.min(100, Math.round(paid / planned * 100)) : 0} /></div>
      </div>
    </Card>
    <AnnexTermsCard pid={pid} d={d} docs={docs} write={write} onChange={() => { c.reload(); onChange(); }} />
    <AmendmentsCard pid={pid} onChange={() => { c.reload(); onChange(); }} />
  </>;
}

// Прикачени файлове към договора/приложенията: всяка версия се пази, новата не презаписва старата.
function ContractFiles({ pid, contract, docs, write }: { pid: number; contract: any; docs: any; write: boolean }) {
  const { run, busy } = useAction();
  const fileRef = useRef<HTMLInputElement>(null);
  const [target, setTarget] = useState('contract');
  const rows: any[] = (docs.data || []).filter((r: any) => r.entity_type === 'contract' || r.entity_type === 'appendix');
  const attach = (file: File) => {
    const fd = new FormData();
    fd.append('file', file); fd.append('title', file.name);
    if (target === 'contract') { fd.append('entity_type', 'contract'); fd.append('entity_id', String(contract.id)); fd.append('category', 'contract'); }
    else { fd.append('entity_type', 'appendix'); fd.append('entity_id', target); fd.append('category', 'appendix'); }
    return run(async () => {
      const res = await fetch(`/api/projects/${pid}/documents`, { method: 'POST', credentials: 'same-origin', body: fd });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error || `Грешка ${res.status}`);
      await docs.reload();
    }, 'Файлът е прикачен');
  };
  return <Card title="Прикачени файлове" actions={write && <>
    <select value={target} onChange={e => setTarget(e.target.value)}>
      <option value="contract">Договор</option>
      {(contract.appendices || []).map((a: any) => <option key={a.id} value={a.id}>{a.title}</option>)}
    </select>
    <input ref={fileRef} type="file" accept=".pdf,.doc,.docx,.xls,.xlsx,.odt,.ods,.txt,.csv,image/*" style={{ display: 'none' }} onChange={e => { const f = e.target.files?.[0]; if (f) attach(f); e.target.value = ''; }} />
    <button disabled={busy} onClick={() => fileRef.current?.click()}>Прикачи файл</button></>}>
    <Loader state={docs}><Table rows={rows} empty={<Empty title="Няма прикачени файлове">Договорът и приложенията приемат файлове — всяка нова версия се пази отделно.</Empty>} cols={[
      { key: 'title', title: 'Файл', render: (r: any) => { const v = r.versions?.[r.versions.length - 1]; return <>{r.title}<div className="small muted">{v?.filename} · {fmtDateTime(v?.created_at)} · {r.uploaded_by_name || ''}</div></> } },
      { key: 'entity', title: 'Към', render: (r: any) => r.entity_type === 'appendix' ? `Приложение #${r.entity_id}` : 'Договор' },
      { key: 'versions', title: 'Версии', render: (r: any) => <VersionLinks doc={r} /> },
      { key: 'x', title: '', width: 140, render: (r: any) => { const v = r.versions?.[r.versions.length - 1]; return <span style={{ display: 'inline-flex', gap: 4 }}>{v ? <a className="btn sm" href={`/api/documents/${v.id}/file`} target="_blank" rel="noreferrer">Отвори</a> : null}{write && <NewVersionButton doc={r} onDone={() => docs.reload()} />}</span>; } },
    ]} /></Loader>
  </Card>;
}

const KIND_ORDER: Record<string, number> = { advance: 1, interim: 2, final: 3 };
const byStage = (a: any, b: any) => KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || (a.seq ?? 1) - (b.seq ?? 1);
// т.7: one row per stage of the contract (аванс, междинно №1…№n, окончателно); a kind with no stage yet keeps an empty row,
// so a plan can still be filled in (also on a contract signed before schedules existed — Accounting)
const stageRows = (payments: any[]) => {
  const rows = [...payments];
  for (const k of Object.keys(KIND_ORDER)) if (!rows.some(p => p.kind === k)) rows.push({ kind: k, label: MILESTONE[k], pct: null, amount: null, gross: null, paid: 0, paid_at: null, reported: 0, note: null });
  return rows.sort(byStage);
};
// Планът (%, сума без ДДС, падеж) се редактира тук; полученото и датата се четат от книгата.
function PaymentsCard({ pid, d, cur, write, busy, onSaved }: { pid: number; d: any; cur: string; write: boolean; busy: boolean; onSaved: () => Promise<void> }) {
  const { run, busy: saving } = useAction();
  const can = useCan();
  const [pay, setPay] = useState(false);
  const direct = can('finance', 'write'), choices = milestoneChoices(d.payments || []), signed = d.status === 'signed';
  const rows = stageRows(d.payments || []), interims = rows.filter(p => p.kind === 'interim' && p.id).length, off = busy || saving;
  const url = `/projects/${pid}/contract/payments`, num = (v: any) => v === '' ? null : Number(v);
  const save = (p: any, f: any) => run(async () => {
    await api.put(url, { id: p.id, kind: p.kind, pct: num(f.pct), amount: num(f.amount), note: f.note || null, due_on: f.due_on || null, due_note: f.due_note.trim() || null,
      ...(p.kind === 'interim' ? { label: f.label.trim() || null } : {}) });
    await onSaved();
  }, 'Планът е записан');
  const add = () => run(async () => { await api.put(url, { kind: 'interim' }); await onSaved(); }, 'Добавен е междинен етап');
  const remove = (p: any) => { if (window.confirm(`Етапът „${p.label}“ ще бъде махнат от графика. Да продължа?`)) run(async () => { await api.del(`/contract-payments/${p.id}`); await onSaved(); }, 'Етапът е махнат'); };
  return <Card title="Разплащателен график" actions={<>
    {(direct || write) && choices.length > 0 && <button className="primary sm" onClick={() => setPay(true)}>{direct ? 'Запиши плащане' : 'Докладвай плащане'}</button>}
    {d.final_deadline ? <span className="badge warn">Краен срок по договора: {fmtDate(d.final_deadline)}</span> : <span className="muted small">крайният срок се изчислява след платен аванс + срокове</span>}</>}>
    {(d.unmatched_paid_at || []).map((u: any) => <div key={`${u.label || u.kind}|${u.date}`} className="alert warn">Непотвърдена дата: {u.label || MILESTONE[u.kind] || u.kind} — {fmtDate(u.date)}. Няма записано плащане, затова срокът не тече. Счетоводство записва плащането или изчиства датата.</div>)}
    {d.schedule_gap ? <div className="alert warn">Графикът се различава от договорната стойност с {fmtMoney(d.schedule_gap, cur)} без ДДС.</div> : null}
    {/* т.5: the same calendar, following the dates of advance, interim and final payments */}
    <div style={{ marginBottom: 14 }}><ContractCalendar pid={pid} lanes={['contract', 'payments']} bare reload={d} /></div>
    <div className="table-wrap"><table className="t"><thead><tr>
      <th>Плащане</th><th className="num">%</th><th className="num">Без ДДС, {cur}</th><th className="num">С ДДС, {cur}</th><th>Падеж</th><th className="num">Получено с ДДС</th><th>Дата</th><th>Състояние</th><th>Бележка</th>{(write || direct) && <th style={{ width: 90 }} />}</tr></thead>
      <tbody>{rows.map(p => <MilestoneRow key={[p.id ?? `new-${p.kind}`, p.pct, p.amount, p.note, p.custom_label, p.due_on, p.due_note].join('|')} p={p} interims={interims}
        view={!(write || direct)} disabled={!(write || direct) || off} locked={signed && !direct}
        removable={write && !signed && p.kind === 'interim' && p.id && !(p.paid > 0) && !(p.reported > 0)} onSave={save} onRemove={remove} />)}</tbody></table></div>
    {write && !signed && <div className="row" style={{ marginTop: 8 }}><button className="sm" disabled={off} onClick={add}>+ Междинно плащане</button>
      <span className="muted small">Окончателното плащане е остатъкът до договорната стойност.</span></div>}
    {signed && (write || direct) && <div className="muted small" style={{ marginTop: 8 }}>Нов етап на плащане след подписване се добавя само с анекс.</div>}
    {d.deadline_start && <div className="muted small" style={{ marginTop: 8 }}>{d.advance_paid_at ? `Аванс платен ${fmtDate(d.advance_paid_at)}` : `Без аванс — от подписването ${fmtDate(d.deadline_start)}`}{d.prod_delivery_days != null ? ` + ${d.prod_delivery_days} дн. производство/доставка` : ''}{d.install_days != null ? ` + ${d.install_days} дн. монтаж` : ''}{d.final_deadline ? ` → ${fmtDate(d.final_deadline)}` : ' — въведете двата срока за изчисление'}</div>}
    {pay && <PaymentForm title={direct ? 'Ново плащане от клиента' : 'Докладване на плащане'} url={`/projects/${pid}/payments`} report={!direct} choices={choices} onClose={() => setPay(false)} onDone={onSaved} />}
  </Card>;
}
function MilestoneRow({ p, interims, view, disabled, locked, removable, onSave, onRemove }: any) {
  const init = { pct: p.pct ?? '', amount: p.amount ?? '', note: p.note || '', label: p.custom_label || '', due_on: p.due_on || '', due_note: p.due_note || '' };
  const f = useForm(init);
  const dirty = (Object.keys(init) as (keyof typeof init)[]).some(k => String(f.v[k]) !== String(init[k]));
  // the name the stage has when none is typed (same rule as the server's stageLabel)
  const plain = p.kind === 'interim' ? `Междинно плащане${interims > 1 || (p.seq ?? 1) > 1 ? ` №${p.seq ?? 1}` : ''}` : p.label;
  return <tr><td style={{ minWidth: 170 }}>{p.kind === 'interim' && !view
      ? <input style={{ width: '100%', fontWeight: 600 }} {...f.bind('label')} placeholder={plain} disabled={disabled} title="Име на етапа — празно оставя името по подразбиране" />
      : <b>{p.label}</b>}</td>
    <td className="num"><input type="number" min="0" max="100" style={{ width: 64, textAlign: 'right' }} {...f.bind('pct')} disabled={disabled || locked} /></td>
    <td className="num"><input type="number" min="0" step="any" style={{ width: 110, textAlign: 'right' }} {...f.bind('amount')} disabled={disabled || locked} /></td>
    <td className="num">{fmtMoney(p.gross)}</td>
    <td style={{ minWidth: 150 }}>{view
      ? <>{p.due_on ? fmtDate(p.due_on) : null}{p.due_note ? <div className="small">{p.due_note}</div> : null}{!p.due_on && !p.due_note ? <span className="muted">—</span> : null}</>
      : <><input type="date" style={{ width: '100%' }} {...f.bind('due_on')} disabled={disabled} />
        <input style={{ width: '100%', marginTop: 4 }} {...f.bind('due_note')} disabled={disabled} placeholder="или условие, напр. след основата" /></>}</td>
    <td className="num">{fmtMoney(p.paid)}{p.over > 0 ? <div className="small muted">надплатено {fmtMoney(p.over)}</div> : null}</td>
    <td>{fmtDate(p.paid_at)}</td>
    <td>{p.gross === 0 ? <span className="badge">няма</span> : p.paid_at ? <span className="badge ok">платено</span> : p.paid > 0 ? <span className="badge warn">частично</span> : <span className="badge">неплатено</span>}
      {p.reported > 0 ? <div className="small muted">докладвано {fmtMoney(p.reported)} — чака потвърждение</div> : null}</td>
    <td style={{ minWidth: 220 }}><textarea className="grow" rows={1} style={{ width: '100%', fieldSizing: 'content', minHeight: 30, resize: 'vertical' } as any} {...f.bind('note')} disabled={disabled} placeholder="Бележка към етапа" />
      {(p.payment_notes || []).map((n: any, i: number) => <div key={i} className="small" style={{ marginTop: 4, whiteSpace: 'pre-wrap' }}><span className="muted">{fmtDate(n.date)} · {fmtMoney(n.amount)}:</span> {n.note}</div>)}</td>
    {!disabled && <td><span className="row" style={{ flexWrap: 'nowrap' }}>{dirty && <button className="primary sm" onClick={() => onSave(p, f.v)}>Запис</button>}
      {removable && <button className="sm ghost" title="Махни етапа" aria-label={`Махни ${p.label}`} onClick={() => onRemove(p)}>✕</button>}</span></td>}</tr>;
}

export function ProjectCard({ id }: { id: number }) {
  const p = useLoad<any>(`/projects/${id}`);
  const can = useCan();
  const cur = useCurrency();
  const path = usePath();
  const users = useLoad<any[]>('/users');
  const [tab, setTab] = useState(new URLSearchParams(path.split('?')[1] || '').get('tab') || 'overview');
  useEffect(() => { const t = new URLSearchParams(path.split('?')[1] || '').get('tab'); if (t) setTab(t); }, [path]);
  const timeline = useLoad<any[]>(tab === 'timeline' || tab === 'overview' ? `/projects/${id}/timeline` : null, [p.data?.row_version]);
  const audit = useLoad<any[]>(tab === 'audit' ? `/projects/${id}/audit` : null);
  const sched = useLoad<any>(tab === 'schedule' ? `/projects/${id}/schedule` : null);
  const prog = useLoad<any>(tab === 'progress' ? `/projects/${id}/progress` : null);
  const logi = useLoad<any>(tab === 'logistics' ? `/projects/${id}/logistics` : null);
  const tasks = useLoad<any>(tab === 'tasks' ? `/projects/${id}/tasks` : null);
  const docs = useLoad<any[]>(tab === 'docs' ? `/projects/${id}/documents` : null);
  const msgs = useLoad<any[]>(tab === 'messages' ? `/projects/${id}/messages` : null);
  const { run, busy } = useAction();
  const d = p.data;
  if (!d) return <Loader state={p}><div /></Loader>;
  const write = can('projects', 'write'), money = !!d.finance;
  const patch = (body: any, ok?: string) => run(async () => { await api.patch(`/projects/${id}`, { ...body, row_version: d.row_version }); await p.reload(); }, ok);
  const stage = (code: string, status: string) => run(async () => { await api.post(`/projects/${id}/stages`, { code, status }); await p.reload(); });
  const pending = (timeline.data || []).filter(e => e.status === 'pending' || e.status === 'processing').length, failed = (timeline.data || []).filter(e => e.status === 'failed').length;
  const tabs: [string, string][] = [['overview', 'Преглед'], ['customer', 'Клиент и обект'], ...(can('contracts') ? [['contract', 'Договор и приложения'] as [string, string]] : []), ['lines', 'КС и рецепти'],
    ...(can('finance') ? [['finance', 'Финанси'] as [string, string]] : []),
    ...(can('technical') ? [['schedule', 'График'] as [string, string]] : []),
    ...(can('progress') ? [['progress', 'Изпълнение'] as [string, string]] : []),
    ...(can('logistics') ? [['logistics', 'Логистика'] as [string, string]] : []),
    ...(can('tasks') ? [['tasks', 'Задачи'] as [string, string]] : []),
    ...(can('documents') ? [['docs', 'Документи'] as [string, string]] : []),
    ...(can('messages') ? [['messages', 'Съобщения'] as [string, string]] : []),
    ['timeline', 'Хронология'], ['audit', 'Одит'], ['planned', 'Предстоящи']];
  return <>
    <div className="page-head">
      <div><div className="muted small"><Link to="/projects">Обекти</Link> / {d.customer.name}</div><h1>{d.code} · {d.name} <Status value={d.status} /></h1><div className="muted">{d.site_address || 'няма въведен адрес'}</div></div>
      <span className="spacer" />{d.offer && can('offers') && <button onClick={() => navigate(`/offers/${d.offer.id}`)}>Оферта {d.offer.code} v{d.offer.confirmed_version}</button>}
      {can('technical', 'write') && d.status !== 'closed' && <button onClick={() => navigate(`/technical/${id}?tab=materials&focus=request`)} title="Заявка за материали към склада — по КС или извън КС">Заяви материали</button>}
      {write && d.status !== 'closed' && (d.status === 'on_hold'
        ? <button className="sm" disabled={busy} onClick={() => patch({ status: 'resume' }, 'Обектът е възобновен')}>Възобнови</button>
        : <button className="sm ghost" disabled={busy} onClick={() => patch({ status: 'on_hold' }, 'Обектът е поставен на пауза')}>Пауза</button>)}
      {write && (d.archived
        ? <button className="sm" disabled={busy} onClick={() => run(async () => { await api.post(`/projects/${id}/archive`, { archived: false }); await p.reload(); }, 'Обектът е възстановен от архив')}>Възстанови от архив</button>
        : <button className="sm ghost" disabled={busy} onClick={() => { if (window.confirm('Архивиране затваря обекта (статус „Закрит“). Да продължа?')) run(async () => { await api.post(`/projects/${id}/archive`, { archived: true }); await p.reload(); }, 'Обектът е архивиран'); }}>Архивирай</button>)}
      {d.status === 'completed' && write && !d.reopen_request &&
        <button className="sm" disabled={busy} onClick={() => { const reason = window.prompt('Причина за връщане на обекта (задължителна):'); if (reason?.trim()) run(async () => { await api.post(`/projects/${id}/reopen-request`, { reason }); await p.reload(); }, 'Заявката е изпратена за решение от Управител'); }}>Заяви връщане</button>}
    </div>
    {d.reopen_request && <div className="alert warn">Заявено връщане на обекта от {d.reopen_request.requested_by_name || '—'}: „{d.reopen_request.decision_note}“ — чака решение на Управител.
      {can('approvals', 'approve') && <span className="row" style={{ flexWrap: 'nowrap', marginLeft: 10 }}>
        <button className="sm primary" disabled={busy} onClick={() => run(async () => { await api.post(`/projects/${id}/reopen-decide`, { action: 'approve' }); await p.reload(); }, 'Обектът е върнат в изпълнение')}>Върни в изпълнение</button>
        <button className="sm ghost" disabled={busy} onClick={() => { const note = window.prompt('Причина за отказ:'); if (note != null) run(async () => { await api.post(`/projects/${id}/reopen-decide`, { action: 'reject', note }); await p.reload(); }, 'Заявката е отхвърлена'); }}>Откажи</button></span>}
    </div>}
    {d.archived ? <div className="alert bad">Обектът е архивиран — показан е архивният запис, не активна работа.{write ? ' „Възстанови от архив“ го връща в списъка.' : ''}</div> : null}
    <div className="grid g4 kpis-m" style={{ marginBottom: 14 }}>
      <Kpi label="Изпълнение" value={d.progress_pct + '%'} sub={<Progress pct={d.progress_pct} />} />
      {d.contract_value_card ? <Kpi label={`Договорна стойност без ДДС, ${cur}`} value={fmtMoney(d.contract_value_card.value)} sub={d.contract_value_card.cost_price != null ? `себестойност ${fmtMoney(d.contract_value_card.cost_price)}` : undefined} /> : <Kpi label="Договор" value={d.contract ? d.contract.code : '—'} sub={d.contract && <Status value={d.contract.status} />} />}
      <Kpi label="Срок на договора" value={d.planned_start ? `${fmtDate(d.planned_start)} – ${fmtDate(d.planned_end)}` : 'няма срокове'} sub={d.contract?.delivery_deadline ? `доставка до ${fmtDate(d.contract.delivery_deadline)}` : 'сроковете се активират при подписан договор'} />
      <Kpi label="Отговорници" value={<span style={{ fontSize: 14 }}>{d.technical_name || 'няма Техник'} / {d.brigadier_name || 'няма Бригадир'}</span>} tone={!d.technical_id || !d.brigadier_id ? 'warn' : undefined} sub="Техник / Бригадир" />
    </div>
    {d.urgency && <UrgencyCard pid={id} u={d.urgency} onSaved={() => p.reload()} />}
    {failed > 0 && <div className="alert bad">Има {failed} неуспешно обработени събития по този обект. Виж „Настройки → Синхронизация“.</div>}
    {pending > 0 && <div className="alert">Синхронизацията обработва {pending} събития… <a onClick={() => { p.reload(); timeline.reload(); }}>Обнови</a></div>}
    <Tabs tabs={tabs} value={tab} onChange={setTab} />

    {tab === 'overview' && <div className="grid g2">
      <Card title="Жизнен цикъл на обекта"><div className="stages">{d.stages.map((s: any) => <div key={s.code} className={'stage ' + s.status}><i /><div><b>{s.name}</b> <DeptBadge code={s.department} />
        {s.reverted ? <span className="badge">върнат</span> : null}
        {s.done_at && <span className="muted small"> · {fmtDate(s.done_at)}{s.done_by_name ? ', ' + s.done_by_name : ''}</span>}</div>
        {write && !DOMAIN_STAGES.has(s.code) && <span className="row" style={{ flexWrap: 'nowrap' }}>{s.status !== 'done' && <button className="sm" disabled={busy} onClick={() => stage(s.code, 'done')}>Готово</button>}
          {s.status === 'pending' && <button className="sm ghost" disabled={busy} onClick={() => stage(s.code, 'skipped')}>Пропусни</button>}
          {(s.status === 'done' || s.status === 'skipped') && <button className="sm ghost" disabled={busy} onClick={() => stage(s.code, 'pending')}>Върни</button>}</span>}</div>)}</div>
        {write && <button className="sm" style={{ marginTop: 10 }} onClick={() => { const name = window.prompt('Име на допълнителния етап:'); if (name) run(async () => { await api.post(`/projects/${id}/stages`, { add: name }); await p.reload(); }); }}>+ Допълнителен етап</button>}</Card>
      <div>
        <WeatherCard project={d} onLocationSaved={() => p.reload()} />
        <Card title="Отговорници"><div className="form c2">
          <Field label="Техник"><select disabled={!write || busy} value={d.technical_id || ''} onChange={e => patch({ technical_id: e.target.value ? Number(e.target.value) : null }, 'Записано')}><option value="">— не е определен —</option>
            {(users.data || []).filter(u => u.active && ['technical', 'admin', 'manager'].includes(u.role)).map(u => <option key={u.id} value={u.id}>{u.full_name}</option>)}</select></Field>
          <Field label="Бригадир"><select disabled={!write || busy} value={d.brigadier_id || ''} onChange={e => patch({ brigadier_id: e.target.value ? Number(e.target.value) : null }, 'Записано')}><option value="">— не е определен —</option>
            {(users.data || []).filter(u => u.active && u.role === 'brigadier').map(u => <option key={u.id} value={u.id}>{u.full_name}</option>)}</select></Field></div></Card>
        <Card title="Последни събития" pad={false} actions={<a onClick={() => setTab('timeline')}>Цялата хронология</a>}><Table rows={(timeline.data || []).slice(0, 6)} empty={<Empty title="Няма събития" />} cols={[
          { key: 'ts', title: 'Кога', render: r => fmtDateTime(r.ts), width: 120 }, { key: 'type', title: 'Събитие', render: r => r.label || r.type }, { key: 'status', title: '', render: r => <Status value={r.status} /> }]} /></Card>
      </div></div>}

    {/* Тъмния 3 т.7: the client is one horizontal strip; the space below goes to the site's own fields, full width */}
    {tab === 'customer' && <div className="grid">
      <ClientCard d={d} write={write} busy={busy} onSave={b => run(async () => { await api.patch(`/projects/${id}/customer-contact`, { ...b, row_version: d.customer.row_version }); await p.reload(); }, 'Лицата за контакт са записани')} />
      <NotesCard pid={id} write={write || can('progress', 'write')} />
      <StaysCard pid={id} />
      <SiteForm d={d} write={write} busy={busy} onSave={b => patch(b, 'Данните за обекта са записани')} />
    </div>}

    {tab === 'contract' && <ContractTab pid={id} onChange={() => { p.reload(); timeline.reload(); }} />}

    {tab === 'finance' && <FinanceTab pid={id} />}

    {tab === 'lines' && <LinesTab d={d} onSaved={() => p.reload()} />}

    {tab === 'timeline' && <Card title="Хронология на обекта"><Loader state={timeline}>{(timeline.data || []).length === 0 ? <Empty title="Няма събития" /> : <ul className="timeline">{(timeline.data || []).map(e => <li key={e.id}>
      <div className="muted small">{fmtDateTime(e.ts)}</div>
      <div><b>{e.sentence}</b> <DeptBadge code={e.origin_module} />{e.approval_status === 'pending' && <span className="badge warn">чака одобрение</span>}{e.status === 'failed' && <span className="badge bad">не е обработено</span>}
        {(e.changes || []).length ? <ul className="small changes">{e.changes.map((c: string, i: number) => <li key={i}>{c}</li>)}</ul> : null}</div></li>)}</ul>}</Loader></Card>}
    {tab === 'audit' && <Card title="Одитна следа" pad={false}><Loader state={audit}><Table rows={audit.data || []} empty={<Empty title="Няма записи" />} cols={[
      { key: 'ts', title: 'Кога', render: r => fmtDateTime(r.ts), width: 130 },
      { key: 'sentence', title: 'Какво', render: r => <><b>{r.sentence}</b>{(r.changes || []).length ? <ul className="small changes">{r.changes.map((c: string, i: number) => <li key={i}>{c}</li>)}</ul> : null}</> }]} /></Loader></Card>}

    {tab === 'schedule' && <ScheduleTab sched={sched} pid={id} />}
    {tab === 'progress' && <ProgressTab prog={prog} pid={id} d={d} onSaved={() => p.reload()} />}
    {tab === 'logistics' && <LogisticsTab logi={logi} pid={id} />}
    {tab === 'tasks' && <TasksTab tasks={tasks} pid={id} />}
    {tab === 'docs' && <DocsTab docs={docs} pid={id} write={can('documents', 'write')} />}
    {tab === 'messages' && <MessagesTab msgs={msgs} pid={id} write={can('messages', 'write')} onSent={() => msgs.reload()} />}

    {tab === 'planned' && <Card title="Раздели, които още не са изградени"><p className="muted">Тези раздели на Картона са в плана, но още не работят. Ще се появят тук, когато операциите, записът и правата им са тествани.</p>
      <div className="row">{PLANNED.map(x => <span key={x} className="badge">{x}</span>)}</div></Card>}
  </>;
}

// Тъмния 3 т.3 и т.7: the client as one horizontal strip; whoever keeps the site card corrects the contact details here
function ClientCard({ d, write, busy, onSave }: { d: any; write: boolean; busy: boolean; onSave: (b: any) => void }) {
  const c = d.customer;
  const [edit, setEdit] = useState(false);
  const [rows, setRows] = useState<Contact[]>(() => contactRows(c));
  useEffect(() => { setRows(contactRows(c)); setEdit(false); }, [c.row_version, JSON.stringify(c.contacts || [])]);
  const list = contactRows(c);
  return <Card title={`Клиент ${c.code}`} actions={write && (edit
    ? <><button className="ghost sm" disabled={busy} onClick={() => { setRows(contactRows(c)); setEdit(false); }}>Отказ</button><button className="primary sm" disabled={busy} onClick={() => onSave({ contacts: cleanRows(rows) })}>Запис</button></>
    : <button className="sm" onClick={() => { if (!rows.length) setRows([{ name: '', position: '', phone: '', email: '' }]); setEdit(true); }}>✎ Лица за контакт</button>)}>
    <div className="kv-strip">
      <div><div className="k">{CUSTOMER_KIND[c.kind] || 'Клиент'}</div><div className="v">{c.name}</div></div>
      <div><div className="k">{c.kind === 'municipality' ? 'БУЛСТАТ' : 'ЕИК / ДДС №'}</div><div className="v">{c.vat_no || '—'}</div></div>
      <div><div className="k">Адрес</div><div className="v">{c.address || '—'}</div></div>
      {!edit && (list.length ? list.map((x, i) => <div key={i}><div className="k">{x.position || (i === 0 ? 'Лице за контакт' : 'Друго лице')}</div>
        <div className="v">{x.name}{x.phone ? <> · <a href={`tel:${x.phone}`}>{x.phone}</a></> : null}{x.email ? <> · <a href={`mailto:${x.email}`}>{x.email}</a></> : null}</div></div>)
        : <div><div className="k">Лице за контакт</div><div className="v">—</div></div>)}
    </div>
    {edit && <div style={{ marginTop: 10 }}><ContactsEditor rows={rows} onChange={setRows} disabled={busy} /></div>}
    <p className="muted small" style={{ marginBottom: 0 }}>{edit ? 'Промяната важи за всички обекти на този клиент и се записва в историята. Първото лице е основното. Име, ЕИК и адрес се променят в „Клиенти“.' : 'Данните се поддържат в „Клиенти“ и се виждат еднакво във всички модули.'}</p>
  </Card>;
}

// ТЪмния 7 т.1/7: free notes on the project, kept as their history (never edited or deleted), filtered by category
function NotesCard({ pid, write }: { pid: number; write: boolean }) {
  const n = useLoad<any>(`/projects/${pid}/notes`);
  const { run, busy } = useAction();
  const [cat, setCat] = useState('');
  const [draft, setDraft] = useState({ category: '', body: '' });
  const cats: string[] = n.data?.categories || [];
  const all: any[] = n.data?.notes || [];
  const shown = all.filter(x => !cat || x.category === cat);
  const used = [...new Set([...cats, ...all.map(x => x.category)])];
  const add = () => run(async () => { await api.post(`/projects/${pid}/notes`, { category: draft.category || cats[0], body: draft.body }); setDraft(x => ({ ...x, body: '' })); await n.reload(); }, 'Бележката е записана');
  return <Card title="Бележки" actions={<span className="muted small">историята не се трие — всяка бележка остава с дата и автор</span>}>
    <Loader state={n}><>
      {write && <div className="row" style={{ alignItems: 'flex-start', flexWrap: 'nowrap', gap: 8, marginBottom: 10 }}>
        <select aria-label="Категория на бележката" value={draft.category || cats[0] || ''} onChange={e => setDraft(x => ({ ...x, category: e.target.value }))} style={{ maxWidth: 180 }}>
          {cats.map(c => <option key={c} value={c}>{c}</option>)}</select>
        <textarea aria-label="Текст на бележката" placeholder="Свободна бележка за обекта…" value={draft.body} onChange={e => setDraft(x => ({ ...x, body: e.target.value }))} style={{ minHeight: 38 }} />
        <button className="primary" disabled={busy || !draft.body.trim()} onClick={add}>Добави</button></div>}
      <div className="row" style={{ gap: 6, marginBottom: 8 }} role="group" aria-label="Филтър по категория">
        <button className={'sm' + (cat ? ' ghost' : '')} aria-pressed={!cat} onClick={() => setCat('')}>Всички ({all.length})</button>
        {used.map(c => <button key={c} className={'sm' + (cat === c ? '' : ' ghost')} aria-pressed={cat === c} onClick={() => setCat(c)}>{c} ({all.filter(x => x.category === c).length})</button>)}
      </div>
      {shown.length === 0 ? <Empty title="Няма бележки">{write ? 'Напишете първата бележка по-горе.' : ''}</Empty> : <ul className="timeline">{shown.map(x => <li key={x.id}>
        <div className="muted small">{fmtDateTime(x.created_at)} · {x.created_by_name || '—'}</div>
        <div><span className="badge">{x.category}</span>{x.line_description ? <span className="muted small"> към ред „{x.line_description}“</span> : null}
          <div style={{ whiteSpace: 'pre-wrap', marginTop: 2 }}>{x.body}</div></div></li>)}</ul>}
    </></Loader>
  </Card>;
}

// ТЪмния 7 т.2/4: the stays Accounting keeps, on the site card — hotel, address, location, phone (the price only for finance)
function StaysCard({ pid }: { pid: number }) {
  const a = useLoad<any[]>(`/projects/${pid}/accommodations`);
  const can = useCan();
  const cur = useCurrency();
  const rows = a.data || [];
  const money = rows.some(r => r.cost_per_night != null);
  return <Card title="Нощувки" pad={false} actions={can('finance', 'write') && <a onClick={() => navigate(`/accounting?tab=accommodations&pid=${pid}`)}>Въвежда се в „Счетоводство“ →</a>}>
    <Loader state={a}><Table rows={rows} empty={<Empty title="Няма нощувки">Счетоводството въвежда настаняването по обекта.</Empty>} cols={[
      { key: 'place', title: 'Хотел', render: (r: any) => <b>{r.place}</b> }, { key: 'address', title: 'Адрес' },
      { key: 'location', title: 'Локация', render: (r: any) => r.location ? (/^https?:/i.test(r.location) ? <a href={r.location} target="_blank" rel="noreferrer">карта ↗</a> : r.location) : '—' },
      { key: 'phone', title: 'Телефон', render: (r: any) => r.phone ? <a href={`tel:${r.phone}`}>{r.phone}</a> : '—' },
      { key: 'date_from', title: 'От – до', render: (r: any) => `${fmtDate(r.date_from)} – ${fmtDate(r.date_to)}` },
      { key: 'beds', title: 'Легла', num: true }, { key: 'workers', title: 'Работници' }, { key: 'parking', title: 'Паркиране' },
      ...(money ? [{ key: 'cost_per_night', title: `Цена/нощ, ${cur}`, num: true, render: (r: any) => fmtMoney(r.cost_per_night) }] : []),
    ]} /></Loader>
  </Card>;
}

function SiteForm({ d, write, busy, onSave }: { d: any; write: boolean; busy: boolean; onSave: (b: any) => void }) {
  const q = d.site_questionnaire || {};
  const f = useForm({ site_address: d.site_address || '', access_notes: d.access_notes || '', unloading_notes: d.unloading_notes || '', storage_notes: d.storage_notes || '', parking_notes: d.parking_notes || '',
    courier_office: d.courier_office || '', courier_pallets: d.courier_pallets ? 1 : 0,
    q_gps: q.gps_link || '', q_phones: q.phones || '', q_machinery: q.machinery || '', q_electricity: q.electricity || '', q_el_distance: q.electricity_distance || '', q_el_verified: q.electricity_verified ? 1 : 0,
    q_water: q.water || '', q_water_distance: q.water_distance || '', q_waste: q.waste_container || '', q_pallet_addr: q.pallet_office_address || '', q_pallet_loc: q.pallet_office_location || '',
    alt_address: d.alt_address || '', alt_address_kind: d.alt_address_kind || '', alt_latitude: d.alt_latitude ?? '', alt_longitude: d.alt_longitude ?? '' });
  const altMap = f.v.alt_latitude !== '' && f.v.alt_longitude !== '' ? `https://www.google.com/maps?q=${f.v.alt_latitude},${f.v.alt_longitude}` : '';
  const save = () => onSave({ site_address: f.v.site_address, access_notes: f.v.access_notes, unloading_notes: f.v.unloading_notes, storage_notes: f.v.storage_notes,
    parking_notes: f.v.parking_notes, courier_office: f.v.courier_office, courier_pallets: Number(f.v.courier_pallets),
    alt_address: f.v.alt_address, alt_address_kind: f.v.alt_address_kind, alt_latitude: f.v.alt_latitude, alt_longitude: f.v.alt_longitude,
    site_questionnaire: { ...q, gps_link: f.v.q_gps || null, phones: f.v.q_phones || null, machinery: f.v.q_machinery || null,
      electricity: f.v.q_electricity || null, electricity_distance: f.v.q_el_distance || null, electricity_verified: Number(f.v.q_el_verified) === 1 || null,
      water: f.v.q_water || null, water_distance: f.v.q_water_distance || null, waste_container: f.v.q_waste || null,
      pallet_office_address: f.v.q_pallet_addr || null, pallet_office_location: f.v.q_pallet_loc || null } });
  return <Card title="Обект и логистични ограничения" actions={write && <button className="primary" disabled={busy} onClick={save}>Запис</button>}><div className="form c3">
    <Field label="Адрес на обекта" full><input {...f.bind('site_address')} disabled={!write} /></Field>
    <Field label="GPS локация (линк)"><input {...f.bind('q_gps')} disabled={!write} placeholder="https://maps…" /></Field>
    <Field label="Телефони на обекта"><input {...f.bind('q_phones')} disabled={!write} placeholder="няколко, със запетая" /></Field>
    <Field label="Втори адрес" full><input {...f.bind('alt_address')} disabled={!write} placeholder="втори обект, склад или друго място" /></Field>
    <Field label="Какво е вторият адрес"><select {...f.bind('alt_address_kind')} disabled={!write}><option value="">— изберете —</option><option value="site">Обект</option><option value="warehouse">Склад</option><option value="other">Друго</option></select></Field>
    <Field label="Втори адрес — ширина"><input {...f.bind('alt_latitude')} disabled={!write} inputMode="decimal" placeholder="напр. 42.6977" /></Field>
    <Field label="Втори адрес — дължина"><input {...f.bind('alt_longitude')} disabled={!write} inputMode="decimal" placeholder="напр. 23.3219" />
      {altMap && <a className="small" href={altMap} target="_blank" rel="noreferrer">отвори на картата ↗</a>}</Field>
    <Field label="Достъп до обекта" full><textarea {...f.bind('access_notes')} disabled={!write} /></Field>
    <Field label="Разтоварване"><textarea {...f.bind('unloading_notes')} disabled={!write} /></Field>
    <Field label="Съхранение на материали"><textarea {...f.bind('storage_notes')} disabled={!write} /></Field>
    <Field label="Необходима механизация"><input {...f.bind('q_machinery')} disabled={!write} placeholder="напр. кран 12т, камион" /></Field>
    <Field label="Паркиране"><input {...f.bind('parking_notes')} disabled={!write} /></Field>
    <Field label="Електричество"><select {...f.bind('q_electricity')} disabled={!write}><option value="">— няма данни —</option><option value="mono">Монофазно</option><option value="tri">Трифазно</option><option value="none">Няма ток</option></select></Field>
    <Field label="Разстояние до тока"><input {...f.bind('q_el_distance')} disabled={!write} placeholder="напр. 30 м" /></Field>
    <Field label="Токът е проверен"><select {...f.bind('q_el_verified')} disabled={!write}><option value={0}>Не</option><option value={1}>Да</option></select></Field>
    <Field label="Вода"><select {...f.bind('q_water')} disabled={!write}><option value="">— няма данни —</option><option value="yes">Има</option><option value="no">Няма</option></select></Field>
    <Field label="Разстояние до водата"><input {...f.bind('q_water_distance')} disabled={!write} /></Field>
    <Field label="Контейнер за отпадъци"><input {...f.bind('q_waste')} disabled={!write} placeholder="има / нужен / адрес" /></Field>
    <Field label="Куриерски офис (палети)"><input {...f.bind('courier_office')} disabled={!write} /></Field>
    <Field label="Адрес на палет-офис"><input {...f.bind('q_pallet_addr')} disabled={!write} /></Field>
    <Field label="Локация на палет-офис"><input {...f.bind('q_pallet_loc')} disabled={!write} /></Field>
    <Field label="Офисът приема палети"><select {...f.bind('courier_pallets')} disabled={!write}><option value={0}>Не / неизвестно</option><option value={1}>Да</option></select></Field>
  </div></Card>;
}

// ---------------------------------------------------------------- Финанси (четене; въвеждането е в „Счетоводство“)
const PF_KIND: Record<string, string> = { advance: 'Аванс', interim: 'Междинна', final: 'Окончателна', other: 'Друга' };
const TX_DIR: Record<string, string> = { in: 'Приход', out: 'Разход' };

function FinanceTab({ pid }: { pid: number }) {
  const fin = useLoad<any>(`/projects/${pid}/finance`);
  const cur = useCurrency();
  const d = fin.data;
  if (!d) return <Loader state={fin}><div /></Loader>;
  const m = (n: any) => fmtMoney(n, cur), r = d.result;
  return <>
    {/* т.14: the same contract and payment calendars as in „Договор и приложения" */}
    <ContractCalendar pid={pid} lanes={['contract', 'payments']} title="Договорен и разплащателен календар" />
    {r && <Card title="Резултат по обекта (както в таблицата)" pad={false}><Table rows={[
      { k: 'ПРИХОД без ДДС', v: r.income_net },
      { k: 'РАЗХОДИ /МАТЕРИАЛИ И УСЛУГИ/ без ДДС', v: r.materials_net },
      { k: 'ОБЩО ЗА ТРУД', v: r.labour },
      { k: 'общо РАЗХОДИ + ТРУД', v: r.total_cost },
      { k: 'РЕЗУЛТАТ преди непреки разходи', v: r.result_before, b: true },
      { k: `непреки разходи ${fmtNum(r.man_days, 2)} надника × ${fmtMoney(r.indirect_rate)}`, v: r.indirect },
      { k: 'РЕЗУЛТАТ след непреки разходи', v: r.result_after, b: true },
    ]} cols={[{ key: 'k', title: 'Показател', render: (x: any) => x.b ? <b>{x.k}</b> : x.k },
      { key: 'v', title: `Стойност, ${cur}`, num: true, render: (x: any) => <span className={x.b && x.v < 0 ? 'badge bad' : ''}>{x.b ? <b>{m(x.v)}</b> : m(x.v)}</span> }]} />
      {r.unknown_days > 0 && <div className="alert warn" style={{ margin: 10 }}>{r.unknown_days} записа за труд нямат брой дни, затова непреките разходи не ги включват. Попълнете дните в „Счетоводство → Книга“.</div>}
    </Card>}
    <div className="grid g4 kpis-m" style={{ marginBottom: 14 }}>
      <Kpi label={`Договорна стойност без ДДС, ${cur}`} value={m(d.contract_value)} sub={`оферта: ${m(d.offer_value)}`} />
      <Kpi label={`Издадени документи с ДДС, ${cur}`} value={m(d.invoiced)} sub={`остава да получим: ${m(d.receivables)}`} tone={d.receivables > 0 ? 'warn' : undefined} />
      <Kpi label={`Получени / платени с ДДС, ${cur}`} value={m(d.payments_received)} sub={`изплатени: ${m(d.payments_made)}`} />
      <Kpi label={`Резултат до момента без ДДС, ${cur}`} value={m(d.result_to_date)} sub={`прогноза: ${m(d.forecast_result)}`} tone={d.result_to_date < 0 ? 'bad' : undefined} />
      <Kpi label={`Оставащ бюджет без ДДС, ${cur}`} value={m(d.remaining_budget)} sub={`планирани разходи: ${m(d.planned_expenses)}`} />
      <Kpi label={`Планиран резултат без ДДС, ${cur}`} value={m(d.planned_result)} sub={`себестойност: ${m(d.cost_price)}`} />
    </div>
    <Card title="Сверка с изпълнението (без ДДС)" pad={false}>
      <Table rows={[
        { k: 'Извършена работа (КС × изпълнено)', v: d.earned_value },
        { k: 'Не издадена за фактуриране', v: d.work_not_invoiced, warn: d.work_not_invoiced > 0 },
        { k: 'Изпълнена себестойност', v: d.earned_cost },
        { k: 'Фактически разходи (всеки документ веднъж)', v: d.actual_expenses },
        { k: 'Отклонение на разходите', v: d.cost_variance, warn: d.cost_variance > 0 },
        { k: 'Планирани разходи по КС', v: d.planned_out },
        { k: 'Не фактурирано от договора', v: d.not_invoiced },
      ]} cols={[
        { key: 'k', title: 'Показател' },
        { key: 'v', title: `Стойност, ${cur}`, num: true, render: (r: any) => <span className={r.warn ? 'badge warn' : ''}>{m(r.v)}</span> },
      ]} />
    </Card>
    <div className="grid g2">
      <Card title="Проформи" pad={false}><Table rows={d.proformas} empty={<Empty title="Няма проформи" />} cols={[
        { key: 'code', title: '№' }, { key: 'kind', title: 'Вид', render: (r: any) => PF_KIND[r.kind] || r.kind },
        { key: 'amount', title: 'Сума', num: true, render: (r: any) => m(r.amount) },
        { key: 'issued_on', title: 'Издадена', render: (r: any) => fmtDate(r.issued_on) }, { key: 'status', title: '', render: (r: any) => <Status value={r.status} /> }]} /></Card>
      <Card title="Транзакции" pad={false}><Table rows={d.transactions} empty={<Empty title="Няма транзакции" />} cols={[
        { key: 'tx_date', title: 'Дата', render: (r: any) => fmtDate(r.tx_date) }, { key: 'category', title: 'Категория' },
        { key: 'dir', title: 'Вид', render: (r: any) => TX_DIR[r.direction] || r.direction },
        { key: 'amount', title: 'Сума', num: true, render: (r: any) => m(r.amount) }, { key: 'status', title: '', render: (r: any) => <Status value={r.status} /> }]} /></Card>
      <Card title="Заявки за плащане" pad={false}><Table rows={d.payment_requests} empty={<Empty title="Няма заявки" />} cols={[
        { key: 'code', title: '№' }, { key: 'payee', title: 'Получател' }, { key: 'category', title: 'Категория' },
        { key: 'amount', title: 'Сума', num: true, render: (r: any) => m(r.amount) }, { key: 'status', title: '', render: (r: any) => <Status value={r.status} /> }]} /></Card>
      <Card title="Настаняване" pad={false}><Table rows={d.accommodations} empty={<Empty title="Няма записи" />} cols={[
        { key: 'place', title: 'Хотел' }, { key: 'date_from', title: 'От–до', render: (r: any) => `${fmtDate(r.date_from)} – ${fmtDate(r.date_to)}` },
        { key: 'beds', title: 'Легла', num: true }, { key: 'cost_per_night', title: 'Цена/нощ', num: true, render: (r: any) => m(r.cost_per_night) }]} /></Card>
    </div>
    <div className="row" style={{ marginTop: 14 }}><Link to={`/accounting?pid=${pid}`}>Отвори в Счетоводство →</Link></div>
  </>;
}
// ---------------------------------------------------------------- раздели, захранени от съществуващите модули
const IST: Record<string, [string, string]> = { open: ['Отворен', 'warn'], in_progress: ['В работа', 'info'], resolved: ['Решен', 'ok'], cancelled: ['Отменен', ''] };
const SEV: Record<string, [string, string]> = { low: ['нисък', ''], medium: ['среден', 'warn'], high: ['висок', 'bad'], critical: ['критичен', 'bad'] };
const TSK_ST: Record<string, string> = { open: 'Отворена', done: 'Завършена' };
const PRI: Record<string, string> = { low: 'нисък', normal: 'нормален', high: 'висок', urgent: 'спешен' };
const ISSUE_KIND: Record<string, string> = { problem: 'Проблем', delay: 'Закъснение', material_shortage: 'Липса на материал', damage: 'Повреда', additional_work: 'Допълнителна работа', other: 'Друго' };

function ScheduleTab({ sched, pid }: { sched: any; pid: number }) {
  const items: any[] = sched.data?.items || [];
  return <Loader state={sched}>
    <Card title={`Линеен график${sched.data?.deadline ? ` · краен срок ${fmtDate(sched.data.deadline)}` : ''}`} pad={false} actions={<Link to={`/technical/${pid}`}>Редактирай в Технически →</Link>}>
      {items.length ? <Gantt items={items} deadline={sched.data?.deadline} /> : <Empty title="Няма график">Линейният график се поддържа в Техническия модул.</Empty>}
    </Card></Loader>;
}

function ProgressTab({ prog, pid, d, onSaved }: { prog: any; pid: number; d: any; onSaved: () => void }) {
  const entries: any[] = prog.data?.entries || [];
  return <Loader state={prog}>
    <LinesTab d={d} onSaved={onSaved} progress />
    <Card title="Дневни отчети" pad={false} actions={<Link to={`/technical/${pid}`}>Въведи отчет →</Link>}><Table rows={entries} onRow={(r: any) => navigate(`/technical/${pid}?tab=progress&focus=${r.id}`)} empty={<Empty title="Няма отчети" />} cols={[
      { key: 'work_date', title: 'Дата', render: (r: any) => fmtDate(r.work_date) }, { key: 'line_description', title: 'Ред' },
      { key: 'qty', title: 'Кол-во', num: true, render: (r: any) => <span className={r.voided ? 'muted' : ''} style={r.voided ? { textDecoration: 'line-through' } : {}}>{fmtNum(r.qty)} {r.unit}</span> },
      { key: 'note', title: 'Бележка' }, { key: 'reported_by_name', title: 'От' },
    ]} /></Card></Loader>;
}

function LogisticsTab({ logi, pid }: { logi: any; pid: number }) {
  const d = logi.data;
  const prog = useLoad<any>(`/projects/${pid}/logistics-progress`);
  const lf: any = d?.logistics_fields || {};
  const notes = [['Достъп', lf.access_notes], ['Разтоварване', lf.unloading_notes], ['Съхранение', lf.storage_notes], ['Паркиране', lf.parking_notes], ['Куриерски офис', lf.courier_office]].filter(([, v]) => v);
  return <Loader state={logi}>
    {notes.length ? <Card title="Логистика на обекта" pad={false}><Table rows={notes.map(([k, v]) => ({ k, v }))} cols={[{ key: 'k', title: '', width: 170 }, { key: 'v', title: 'Бележка' }]} /></Card> : null}
    <Card title="Напредък по доставчици (без цени)" pad={false} actions={<Link to={`/logistics?pid=${pid}`}>Управлявай в Логистика →</Link>}><Loader state={prog}><Table rows={prog.data?.rows || []} empty={<Empty title="Няма позиции" />} cols={[
      { key: 'supplier', title: 'Доставчик' }, { key: 'line_code', title: 'КС позиция', render: (r: any) => <>{r.line_code || r.project_line_id}<div className="small muted">{r.description}</div></> },
      { key: 'owner', title: 'Отговорник', render: (r: any) => r.owner === 'technical' ? 'Технически р-л' : 'Логистика' },
      { key: 'status', title: 'Статус', render: (r: any) => <><span className={r.late ? 'badge bad' : 'badge info'}>{r.status}</span>{r.carrier ? <div className="small muted">Превозвач: {r.carrier}</div> : null}</> },
      { key: 'expected_date', title: 'Очаквана', render: (r: any) => fmtDate(r.expected_date) }, { key: 'real_date', title: 'Реална', render: (r: any) => fmtDate(r.real_date) },
    ]} /></Loader></Card>
    <Card title="Доставки"><div className="row" style={{ justifyContent: 'space-between', alignItems: 'center' }}><span className="muted">Превозвачи, навла, транспортни документи и ППП се управляват централно в модула Логистика, без да се показват тук като финансови и спедиторски детайли.</span><Link to={`/logistics?tab=deliveries&pid=${pid}`} className="btn sm">Отвори доставките →</Link></div></Card>
    <Card title="Механизация на обекта" pad={false}><Table rows={d?.allocations || []} empty={<Empty title="Няма разпределена техника" />} cols={[
      { key: 'asset', title: 'Техника', render: (r: any) => `${r.asset_code} — ${r.asset_name}${r.asset_plate ? ' (' + r.asset_plate + ')' : ''}` },
      { key: 'period', title: 'Период', render: (r: any) => `${fmtDate(r.date_from)} → ${fmtDate(r.date_to)}` },
      { key: 'status', title: 'Статус', render: (r: any) => <Status value={r.status} /> },
    ]} /></Card></Loader>;
}

function TasksTab({ tasks, pid }: { tasks: any; pid: number }) {
  const d = tasks.data;
  return <Loader state={tasks}>
    <Card title="Задачи" pad={false} actions={<Link to={`/technical/${pid}`}>В Технически →</Link>}><Table focus={useFocus()} rows={d?.tasks || []} empty={<Empty title="Няма задачи" />} cols={[
      { key: 'code', title: '№', width: 90 }, { key: 'title', title: 'Задача' },
      { key: 'assignee_name', title: 'Отговорник', render: (r: any) => r.assignee_name || r.assignee_dept || '—' },
      { key: 'due_date', title: 'Срок', render: (r: any) => fmtDate(r.due_date) },
      { key: 'priority', title: 'Приоритет', render: (r: any) => PRI[r.priority] || r.priority },
      { key: 'status', title: 'Статус', render: (r: any) => <Status value={r.status} /> },
    ]} /></Card>
    <Card title="Проблеми" pad={false} actions={<Link to={`/brigade/${pid}`}>В Бригадир →</Link>}><Table rows={d?.issues || []} onRow={(r: any) => navigate(`/brigade/${pid}?tab=issues&focus=${r.id}`)} empty={<Empty title="Няма проблеми" />} cols={[
      { key: 'code', title: '№', width: 90 },
      { key: 'title', title: 'Проблем', render: (r: any) => <>{r.title}<div className="small muted">{ISSUE_KIND[r.kind] || r.kind}</div></> },
      { key: 'severity', title: 'Приоритет', render: (r: any) => { const s = SEV[r.severity] || [r.severity, '']; return <span className={'badge ' + s[1]}>{s[0]}</span>; } },
      { key: 'assigned_dept_name', title: 'Към', render: (r: any) => r.assigned_dept_name || '—' },
      { key: 'status', title: 'Статус', render: (r: any) => <Status value={r.status} /> },
    ]} /></Card></Loader>;
}

function DocsTab({ docs, pid, write: docsWrite }: { docs: any; pid: number; write?: boolean }) {
  const rows: any[] = docs.data || [];
  const latest = (d: any) => d.versions?.[d.versions.length - 1];
  const [sel, setSel] = useState<Record<number, boolean>>({});
  const { run, busy } = useAction();
  const ids = Object.keys(sel).filter(k => sel[Number(k)]).map(Number);
  const send = (share: boolean) => run(async () => { await api.post(`/projects/${pid}/documents/brigade`, { ids, share }); setSel({}); docs.reload(); },
    share ? 'Файловете са изпратени на бригадира' : 'Файловете вече не са отбелязани за бригадира');
  return <Loader state={docs}>
    <Card title="Файлове на обекта" pad={false} actions={docsWrite ? <span className="row">
      <button className="primary sm" disabled={busy || !ids.length} onClick={() => send(true)}>Изпрати на бригадира{ids.length ? ` (${ids.length})` : ''}</button>
      <button className="ghost sm" disabled={busy || !ids.length} onClick={() => send(false)}>Спри за бригадира</button></span> : undefined}><Table rows={rows} empty={<Empty title="Няма файлове" />} cols={[
      ...(docsWrite ? [{ key: 'sel', title: '', width: 32, render: (r: any) => <input type="checkbox" checked={!!sel[r.id]} onChange={e => setSel(x => ({ ...x, [r.id]: e.target.checked }))} /> }] : []),
      { key: 'shared_with_brigade', title: 'Бригадир', width: 90, render: (r: any) => r.shared_with_brigade ? <span className="badge ok" title={r.shared_at ? `от ${fmtDateTime(r.shared_at)}` : ''}>изпратен</span> : <span className="muted small">—</span> },
      { key: 'title', title: 'Файл', render: (r: any) => { const v = latest(r); return <>{r.title}<div className="small muted">{v?.filename} · {v ? Math.round(v.size / 1024) + ' KB' : ''} · {fmtDateTime(v?.created_at)}{r.entity_type ? ` · към ${r.entity_type} #${r.entity_id}` : ''}</div></> } },
      { key: 'category', title: 'Вид', render: (r: any) => docKindLabel(r.category) },
      { key: 'versions', title: 'Версии', render: (r: any) => <VersionLinks doc={r} /> },
      { key: 'uploaded_by_name', title: 'Качил' },
      { key: 'x', title: '', width: 140, render: (r: any) => { const v = latest(r); return <span style={{ display: 'inline-flex', gap: 4 }}>{v ? <a className="btn sm" href={`/api/documents/${v.id}/file`} target="_blank" rel="noreferrer">Отвори</a> : null}{docsWrite && <NewVersionButton doc={r} onDone={() => docs.reload()} />}</span>; } },
    ]} /></Card>
    <div className="grid g3">{rows.flatMap(r => (r.versions || []).filter((v: any) => (v.mime || '').startsWith('image/')).map((v: any) =>
      <a key={v.id} href={`/api/documents/${v.id}/file`} target="_blank" rel="noreferrer"><img src={`/api/documents/${v.id}/file`} alt={r.title} style={{ width: '100%', borderRadius: 8, border: '1px solid var(--line)' }} /></a>))}
    </div></Loader>;
}

function MessagesTab({ msgs, pid, write, onSent }: { msgs: any; pid: number; write: boolean; onSent: () => void }) {
  const { run } = useAction();
  const f = useForm({ body: '' });
  const { rows, older } = useMessages(pid, msgs.data);
  const send = () => run(async () => {
    await api.post('/messages', { project_id: pid, body: f.v.body });
    f.setV({ ...f.v, body: '' }); onSent();
  }, 'Съобщението е изпратено');
  return <Loader state={msgs}>
    <Card title="Разговор по обекта" actions={<Link to={`/brigade/${pid}`}>Пълен изглед →</Link>}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 12, maxHeight: 420, overflowY: 'auto' }}>
        {older}{rows.map(m => <div key={m.id} style={{ background: 'var(--panel2)', borderRadius: 8, padding: '8px 12px' }}>
          <div className="small muted">{m.author_name || 'системата'} · {fmtDateTime(m.created_at)}{m.entity_type ? ` · към ${m.entity_type} #${m.entity_id}` : ''}</div>
          <div style={{ whiteSpace: 'pre-wrap' }}>{m.body}</div>
        </div>)}
        {!rows.length && <Empty title="Няма съобщения" />}
      </div>
      {write && <div className="row"><input {...f.bind('body')} placeholder="Съобщение…" style={{ flex: 1 }} onKeyDown={e => { if (e.key === 'Enter') send(); }} />
        <button className="primary" disabled={!f.v.body.trim()} onClick={send}>Изпрати</button></div>}
    </Card></Loader>;
}

// т.45: „Спешност" — calculated from deadline, schedule, overdue payments and critical issues (with the reasons);
// the Manager may set a level by hand with a reason, until he clears it (operator, 26.11)
const URG: Record<string, [string, 'ok' | 'warn' | 'bad']> = { normal: ['Нормално', 'ok'], urgent: ['Спешно', 'warn'], very_urgent: ['Много спешно', 'bad'] };
function UrgencyCard({ pid, u, onSaved }: { pid: number; u: any; onSaved: () => void }) {
  const can = useCan();
  const { run, busy } = useAction();
  const [edit, setEdit] = useState(false);
  const [level, setLevel] = useState(u.manual?.level || 'urgent');
  const [reason, setReason] = useState('');
  const manager = can('approvals', 'approve');
  const [label, tone] = URG[u.level] || URG.normal;
  const save = (lv: string | null) => run(async () => { await api.put(`/projects/${pid}/urgency`, { level: lv, reason }); setEdit(false); setReason(''); onSaved(); }, lv ? 'Спешността е зададена' : 'Спешността е отново изчислена');
  return <Card title="Спешност" actions={<>
    <span className={`badge ${tone}`} style={{ fontSize: 13 }}>{label}</span>
    {manager && !edit && <button className="sm" onClick={() => setEdit(true)}>{u.manual ? 'Промени' : 'Задай ръчно'}</button>}
    {manager && u.manual && !edit && <button className="sm ghost" disabled={busy} onClick={() => save(null)}>Върни изчислената</button>}</>}>
    {u.manual
      ? <div className="small">Зададена ръчно от {u.manual.by || 'Управител'}{u.manual.at ? ` на ${fmtDate(u.manual.at)}` : ''}: <b>{u.manual.reason}</b>. Изчислената е „{(URG[u.calculated] || URG.normal)[0]}".</div>
      : <div className="small muted">Изчислена от сроковете, графика, плащанията и проблемите.</div>}
    {u.reasons.length ? <ul className="small" style={{ margin: '6px 0 0', paddingLeft: 18 }}>{u.reasons.map((r: any, i: number) => <li key={i}><span className={`badge ${(URG[r.level] || URG.normal)[1]}`}>{(URG[r.level] || URG.normal)[0]}</span> {r.text}</li>)}</ul>
      : <div className="small muted" style={{ marginTop: 4 }}>Няма причини за спешност в момента.</div>}
    {edit && <div className="row" style={{ marginTop: 8, flexWrap: 'wrap' }}>
      <select value={level} onChange={e => setLevel(e.target.value)}>{Object.entries(URG).map(([k, [l]]) => <option key={k} value={k}>{l}</option>)}</select>
      <input style={{ flex: 1, minWidth: 220 }} value={reason} onChange={e => setReason(e.target.value)} placeholder="Причина (задължителна)" />
      <button className="primary sm" disabled={busy || !reason.trim()} onClick={() => save(level)}>Запази</button>
      <button className="sm ghost" onClick={() => setEdit(false)}>Отказ</button></div>}
  </Card>;
}

/** КС: every line as in the offer (picture, description, instruction), its quantities and the materials it needs (т.21, 23). */
function LinesTab({ d, onSaved, progress = false }: { d: any; onSaved: () => void; progress?: boolean }) {
  const can = useCan();
  const write = can('technical', 'write') || can('contracts', 'write');
  const noteWrite = can('projects', 'write') || can('progress', 'write');
  const [edit, setEdit] = useState<any>(null);
  const [noteFor, setNoteFor] = useState<any>(null);
  const notes = useLoad<any>(progress ? `/projects/${d.id}/notes` : null);
  const lineNotes = (id: number): any[] => notes.data?.line_notes?.[id] || [];
  const noteCol = progress ? [{ key: 'notes', title: 'Бележки по изпълнение', render: (r: any) => <>{lineNotes(r.id).length ? <ul className="small" style={{ margin: 0, paddingLeft: 16 }}>{lineNotes(r.id).map((n: any) =>
    <li key={n.id} style={{ whiteSpace: 'pre-wrap' }}>{n.body} <span className="muted">— {fmtDate(n.created_at)}{n.created_by_name ? ', ' + n.created_by_name : ''}{n.here ? '' : ` · от ${n.project_code}`}</span></li>)}</ul>
    : <span className="muted small">няма</span>}{noteWrite && <div><button className="ghost sm" onClick={e => { e.stopPropagation(); setNoteFor(r); }}>+ бележка</button></div>}</> }] : [];
  return <Card title={progress ? 'Изпълнение по КС — договорни количества, извършено и бележки' : 'Количествено-стойностна сметка (КС) — договорни количества и материали'} pad={false}
    actions={progress ? <Link to={`/technical/${d.id}?tab=progress`}>Въведи отчет →</Link> : <a onClick={() => navigate(`/projects/${d.id}?tab=schedule`)}>Линеен график →</a>}>
    <Table rows={d.lines} empty={<Empty title="Няма редове" />} cols={[{ key: 'sort', title: '№', width: 40 },
      { key: 'img', title: '', width: 56, render: (r: any) => r.image_version_id ? <a href={`/api/documents/${r.image_version_id}/file`} target="_blank" rel="noreferrer" title="Снимка / спецификация от офертата"><img src={`/api/documents/${r.image_version_id}/file`} alt="" style={{ width: 44, height: 44, objectFit: 'cover', borderRadius: 6, display: 'block' }} /></a> : null },
      { key: 'description', title: 'Ред от офертата', render: (r: any) => {
        // т.21: where the line comes from — offer №, version, line №, section; a link to the offer for who may read offers
        const section = (r.offer_section || '').replace(/^Equipment:\s*/i, '').trim();
        const origin = r.offer_id ? `Оферта № ${r.offer_code} v${r.offer_version} · ред ${r.offer_line_no}${section && section !== r.description ? ' · ' + section : ''}` : r.amendment_id ? 'Извън договора (анекс)' : null;
        return <><b>{r.code ? r.code + ' · ' : ''}{r.description}</b>{r.tech_note ? <div className="small muted" style={{ whiteSpace: 'pre-wrap' }}>{r.tech_note}</div> : null}
          {origin && <div className="small" style={{ marginTop: 2 }}>{r.offer_id && can('offers') ? <a onClick={e => { e.stopPropagation(); navigate(`/offers/${r.offer_id}`); }}>{origin} ↗</a> : <span className="muted">{origin}</span>}</div>}</>;
      } },
      { key: 'qty', title: 'Договорено', num: true, render: (r: any) => <>{fmtNum(r.qty, 3)} {r.unit}</> },
      { key: 'done_qty', title: 'Изпълнено', num: true, render: (r: any) => <>{fmtNum(r.done_qty, 3)}{r.qty > 0 && r.done_qty > r.qty ? <div><span className="badge bad">над договора +{fmtNum(r.done_qty - r.qty, 3)}</span></div> : null}</> },
      { key: 'pct', title: '%', num: true, render: (r: any) => r.qty ? fmtNum(Math.min(100, r.done_qty / r.qty * 100), 0) + '%' : '—' },
      { key: 'materials', title: 'Нужни материали и консумативи', render: (r: any) => <>{(r.materials || []).length ? <ul className="small" style={{ margin: 0, paddingLeft: 16 }}>{r.materials.map((m: any) =>
        <li key={m.product_id}>{m.name}: <b>{fmtNum(r.qty * m.norm_per_unit * (1 + (m.waste_pct || 0) / 100), 3)} {m.unit}</b> <span className="muted">({fmtNum(m.norm_per_unit, 3)}/{r.unit}{m.waste_pct ? ` + ${fmtNum(m.waste_pct)}%` : ''}{m.note ? ` · ${m.note}` : ''})</span></li>)}</ul>
        : <span className="muted small">не са зададени</span>}
        {write && <div><button className="ghost sm" onClick={() => setEdit(r)}>✎ материали</button></div>}</> },
      ...noteCol,
    ]} />
    {edit && <LineMaterialsModal line={edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); onSaved(); }} />}
    {noteFor && <LineNoteModal pid={d.id} line={noteFor} onClose={() => setNoteFor(null)} onSaved={() => { setNoteFor(null); notes.reload(); }} />}
  </Card>;
}

// ТЪмния 7 т.6: a note on a КС line stays with its element — every later project with the same СМР / product shows it
function LineNoteModal({ pid, line, onClose, onSaved }: { pid: number; line: any; onClose: () => void; onSaved: () => void }) {
  const { run, busy } = useAction();
  const [body, setBody] = useState('');
  const save = () => run(async () => { await api.post(`/projects/${pid}/notes`, { project_line_id: line.id, body }); onSaved(); }, 'Бележката е записана към елемента');
  return <Modal title={`Бележка по изпълнение — ${line.description}`} onClose={onClose}
    footer={<><button className="ghost" onClick={onClose}>Отказ</button><button className="primary" disabled={busy || !body.trim()} onClick={save}>Запази</button></>}>
    <p className="muted small" style={{ marginTop: 0 }}>Бележката остава към този елемент (вид СМР / продукт) и ще се вижда и на бъдещите обекти със същия елемент.</p>
    <textarea autoFocus aria-label="Текст на бележката" value={body} onChange={e => setBody(e.target.value)} style={{ width: '100%', minHeight: 90 }} />
  </Modal>;
}
function LineMaterialsModal({ line, onClose, onSaved }: { line: any; onClose: () => void; onSaved: () => void }) {
  const products = useLoad<any[]>('/products');
  const [items, setItems] = useState<Mat[]>(line.materials || []);
  const [reason, setReason] = useState('');
  const { run, busy } = useAction();
  return <Modal wide title={`Материали — ${line.description}`} onClose={onClose} footer={<><button onClick={onClose}>Отказ</button>
    <button className="primary" disabled={busy || !reason.trim()} onClick={() => run(async () => { await api.put(`/project-lines/${line.id}/materials`, { items: cleanMats(items), reason }); onSaved(); }, 'Материалите са записани')}>Запази</button></>}>
    <div className="muted small" style={{ marginBottom: 8 }}>Договорено {fmtNum(line.qty, 3)} {line.unit}. Промяната се вижда веднага в склада, заявките, количествената сметка и при бригадира.</div>
    <MaterialsEditor items={items} onChange={setItems} products={products.data || []} qty={Number(line.qty) || 0} unit={line.unit} editable smrTypeId={line.smr_type_id} />
    <div className="form" style={{ marginTop: 10 }}><Field label="Причина за промяната (задължително)" full><input value={reason} onChange={e => setReason(e.target.value)} placeholder="напр. замерване на място, друга дебелина" /></Field></div>
  </Modal>;
}

/** §8.3 / T19: the annex review. The uploaded file only proposes; this window shows field | now | by the annex | the words it
 * was read from, „Потвърди и приложи" writes the pending amendment, and the manager's approval applies it with the trace
 * „Актуализирано по Анекс №…". Nothing applies by itself. Дизайн 10.12.2026 (част 2) and решение 11.12.2026 „Само отворени
 * числа“: every row comes with „кой срок“ empty — a person picks the field of every row, adds a row („+ ред“) or removes
 * one (✕); the rules live in contract/annexReview.ts. */
function AnnexTermsCard({ pid, d, docs, write, onChange }: { pid: number; d: any; docs: any; write: boolean; onChange: () => void }) {
  const can = useCan(), cur = useCurrency();
  const { run, busy } = useAction();
  const list = useLoad<any[]>(`/projects/${pid}/amendments`);
  const [rev, setRev] = useState<{ doc: any; fact: any; rows: ReviewRow[]; err: string | null; now: any } | null>(null);
  const proposed = (docs.data || []).filter((r: any) => r.annex_terms_pending > 0);
  const rows = (list.data || []).filter((a: any) => a.kind === 'annex_terms');
  const mayApprove = can('approvals', 'approve');
  const reloadAll = async () => { await Promise.all([list.reload(), docs.reload()]); onChange(); };
  const totalOf = (x: any) => x.versions?.find((v: any) => v.version === x.active_version)?.total_value ?? null;
  // the reading of the version the annex is applied from — the newest version of the file that was read (the server's
  // annexVersion), asked now, never a list loaded earlier; the apply names it and the server refuses another (review
  // wf_2e7be613, 10.12.2026: a page not reloaded confirmed version 1's rows under version 2)
  const openReview = (doc: any) => run(async () => {
    const annex = ((await api.get(`/documents/${doc.id}/facts`)) || []).filter((x: any) => x.fact === 'annex_terms');
    const version = Math.max(...annex.map((x: any) => x.version));
    const f = annex.find((x: any) => x.version === version && x.status === 'proposed');
    if (!f) throw new Error('последната версия на файла няма прочетено предложение — презаредете страницата');
    // „Сега“ is the contract as it is now, not as the page loaded it (review wf_13b28655) — only shown: the server judges
    const now = await api.get(`/projects/${pid}/contract`);
    setRev({ doc, fact: f, rows: reviewRows(f.value), err: null, now });
  });
  const setRows = (rows: ReviewRow[]) => rev && setRev({ ...rev, rows, err: null });
  const setRow = (r: ReviewRow, patch: Partial<ReviewRow>) => rev && setRows(rev.rows.map(x => x.id === r.id ? { ...x, ...patch } : x));
  const apply = () => {
    if (!rev) return;
    const res = reviewChanges(rev.rows);
    if ('error' in res) { setRev({ ...rev, err: res.error }); return; }
    run(async () => {
      await api.post(`/projects/${pid}/annexes/${rev.doc.id}/apply`, { rows: res.out, version: rev.fact.version });
      setRev(null); await reloadAll();
    }, 'Анексът чака одобрение от Управител');
  };
  if (!proposed.length && !rows.length) return null;
  return <Card title="Анекси — уточнени срокове и стойност" pad={false}>
    {proposed.length ? <div style={{ padding: '8px 12px' }}>
      {proposed.map((doc: any) => <div key={doc.id} className="row" style={{ justifyContent: 'space-between' }}>
        <span>📄 {doc.title} <span className="badge warn">предлага промени</span></span>
        {write && <button className="sm primary" disabled={busy} onClick={() => openReview(doc)}>Преглед</button>}
      </div>)}
    </div> : null}
    {rows.length ? <Table rows={rows} cols={[
      { key: 'code', title: '№', width: 90 },
      { key: 'title', title: 'Анекс', render: (a: any) => <><b>{a.title}</b><div className="small muted">{Object.entries(a.changes || {}).filter(([k]) => !k.startsWith('_')).map(([k, v]: any) => `${ANNEX_FIELD_LABEL[k] || k}: ${v.old ?? '—'} → ${v.new}`).join(' · ')}</div></> },
      { key: 'status', title: 'Статус', render: (a: any) => a.status === 'pending' ? <span className="badge warn">чака одобрение</span> : a.status === 'approved' ? <span className="badge ok">приложен</span> : <span className="badge bad">отказан</span> },
      { key: 'x', title: '', width: 150, render: (a: any) => a.status === 'pending' && mayApprove ?
        <button className="sm primary" disabled={busy} onClick={() => run(async () => { await api.post(`/annex-terms/${a.id}/approve`, {}); await reloadAll(); }, 'Анексът е приложен — сроковете и стойността са актуализирани')}>Одобри и приложи</button> : null },
    ]} /> : null}
    {rev && <Modal wide title={`Преглед на анекс — ${rev.doc.title}`} onClose={() => setRev(null)}
      footer={<><button onClick={() => setRev(null)}>Отказ</button>
        <button className="primary" disabled={busy} onClick={apply}>Потвърди и приложи</button></>}>
      <p className="muted small">Файлът само предлага — промените влизат едва след потвърждение тук и одобрение от Управител. Всеки ред е число от анекса
        с думите около него: изберете кое „Поле“ променя или махнете реда с ✕ (старо число, удължение, неустойка). Пропуснато число добавете с „+ ред“.
        Менюто предлага полетата с мярката, с която числото е прочетено (дни или сума); ако мярката е сгрешена, натиснете „друга мярка“ до менюто.</p>
      {rev.err && <div className="alert bad">{rev.err}</div>}
      <Table rows={rev.rows} empty={<Empty title="Няма прочетени редове">Добавете ред с „+ ред“.</Empty>} cols={[
        { key: 'field', title: 'Поле', render: (r: ReviewRow) => { const b = unitButton(r);
          return <div className="row" style={{ gap: 6, flexWrap: 'nowrap' }}>
            <select value={r.field} aria-label="Поле" onChange={e => setRow(r, { field: e.target.value })}>
              {menuOf(r).map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
            {b && <button type="button" className="ghost sm" aria-pressed={b.pressed} title={b.title} onClick={() => setRow(r, toggleUnit(r))}>{b.label}</button>}
          </div>; } },
        { key: 'now', title: 'Сега', num: true, render: (r: ReviewRow) => { const v = nowOf(r.field, rev.now, totalOf(rev.now));
          return r.field === 'total_net' ? `${fmtMoney(v)} ${cur}` : (v ?? '—'); } },
        { key: 'value', title: 'По анекс', num: true, render: (r: ReviewRow) => <input type="number" step="any" style={{ width: 110 }} value={r.value}
          aria-label="По анекс" onChange={e => setRow(r, { value: e.target.value })} /> },
        { key: 'text', title: 'От текста', render: (r: ReviewRow) => r.text ? <span className="small muted">„{r.text}“</span> : <span className="muted">—</span> },
        { key: 'x', title: '', width: 40, render: (r: ReviewRow) => <button className="ghost sm" title="Махни реда" aria-label="Махни реда"
          onClick={() => setRows(rev.rows.filter(x => x.id !== r.id))}>✕</button> },
      ]} />
      <div className="row" style={{ marginTop: 8 }}>
        <button className="ghost sm" onClick={() => setRows([...rev.rows, { id: Math.max(0, ...rev.rows.map(x => x.id)) + 1, field: '', value: '', text: null, read: false }])}>+ ред</button>
      </div>
      {rev.fact.snippet && !rev.rows.some(r => r.text) && <div className="small muted" style={{ marginTop: 8 }}>От текста: „{rev.fact.snippet}“</div>}
    </Modal>}
  </Card>;
}

/** т.26: annexes for work outside the contract — who asked, the value, the approvals, and the decision buttons for whoever may decide. */
function AmendmentsCard({ pid, onChange }: { pid: number; onChange: () => void }) {
  const list = useLoad<any[]>(`/projects/${pid}/amendments`);
  const can = useCan(), cur = useCurrency();
  const { run, busy } = useAction();
  const focus = useFocus();
  const mayDecide = can('approvals', 'approve') || can('contracts', 'write') || can('offers', 'write');
  const act = (a: any, action: string) => { const note = action === 'reject' ? window.prompt('Причина за отказа:') : null; if (action === 'reject' && note == null) return;
    run(async () => { const r = await api.post(`/amendments/${a.id}/${action}`, { note }); await list.reload(); onChange(); return r; },
      action === 'reject' ? 'Анексът е отказан' : 'Подписът е записан'); };
  const rows = (list.data || []).filter((a: any) => a.kind !== 'annex_terms');
  if (!rows.length) return null;
  return <Card title="Анекси — работа извън договора" pad={false}><Table focus={focus} rows={rows} cols={[
    { key: 'code', title: '№', width: 90 },
    { key: 'title', title: 'Дейност', render: (a: any) => <><b>{a.title}</b><div className="small muted">{fmtNum(a.changes.qty, 3)} {a.changes.unit} × {fmtMoney(a.unit_price)} · заявил {a.created_by_name}</div>{a.description ? <div className="small">{a.description}</div> : null}</> },
    { key: 'amount', title: `Стойност, ${cur}`, num: true, render: (a: any) => fmtMoney(a.amount) },
    { key: 'who', title: 'Одобрява', render: (a: any) => <span className="small">{a.amount > a.limit ? 'Управител' : 'двама от Оферти/Договори'}{a.first_approved_by_name ? <div className="muted">1-ви подпис: {a.first_approved_by_name}</div> : null}</span> },
    { key: 'status', title: 'Статус', render: (a: any) => <>{a.status === 'pending' ? <span className="badge warn">чака</span> : a.status === 'approved' ? <span className="badge ok">одобрен</span> : <span className="badge bad">отказан</span>}
      {a.decided_by_name ? <div className="small muted">{a.decided_by_name}{a.decision_note ? `: ${a.decision_note}` : ''}</div> : null}</> },
    { key: 'x', title: '', width: 170, render: (a: any) => a.status === 'pending' && mayDecide ? <span className="row" style={{ flexWrap: 'nowrap' }}>
      <button className="sm primary" disabled={busy} onClick={() => act(a, 'approve')}>Одобри</button><button className="sm ghost" disabled={busy} onClick={() => act(a, 'reject')}>Откажи</button></span> : null },
  ]} /></Card>;
}

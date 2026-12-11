import React, { useRef, useState } from 'react';
import { api, fmtDate, fmtDateTime } from '../../api';
import { Card, Empty, Link, Loader, VersionLinks, useAction, useCan, useLoad } from '../../ui';
import { SECTION_A_KINDS, SECTION_A_OPTION, docKindLabel } from '../../docKinds';
import { readingRows } from './docReading';

// 1.2 (дизайн „Договорът в екрана“): най-долу в екрана на договора — Секция А (двустранно подписани: договор, приложения,
// ППП, писма за готовност, анекси) и Секция Б (работни файлове). Само Word и PDF. Файл в Секция А се прочита на сървъра:
// намерената дата идва като ПРЕДЛОЖЕНИЕ с откъса, от който е взета; човек я потвърждава (или поправя) и едва тогава
// тя става факт. Секция Б никога не се чете и не мени дати. Нищо тук не пресмята — показва и пише през съществуващите API.

const FACT_LABEL: Record<string, string> = { signed_date: 'Дата на сключване', readiness_date: 'Писмо за готовност — дата', ppp_date: 'ППП — дата на доставка', annex_terms: 'Анекс — нови условия', bilateral_signed: 'Подписан от двете страни',
  subject_text: 'Предмет на договора' };
// C1-17: the subject is a text fact (from Чл. 1), every other fact here is a date
const isText = (fact: string) => fact === 'subject_text';
const ACCEPT = '.pdf,.doc,.docx,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document';

function upload(pid: number, fd: FormData) {
  return fetch(`/api/projects/${pid}/documents`, { method: 'POST', credentials: 'same-origin', body: fd })
    .then(async res => { const data = await res.json().catch(() => null); if (!res.ok) throw new Error(data?.error || `Грешка ${res.status}`); return data; });
}

/** Decision 9 (11.12.2026): a contract ППП names the deliveries it closes — the trips on the road of this object; nothing closes by guess. */
function DeliveryPick({ pid, value, onChange }: { pid: number; value: number[]; onChange: (v: number[]) => void }) {
  const open = useLoad<any[]>(`/projects/${pid}/open-deliveries`);
  const rows = open.data || [];
  if (!rows.length) return <span className="small muted">{open.loading ? '…' : 'няма доставки на път за този обект'}</span>;
  return <div className="small" style={{ flexBasis: '100%', paddingLeft: 178 }}>
    <div className="muted">ППП приключва доставките (изберете):</div>
    {rows.map((d: any) => <label key={d.id} style={{ display: 'block' }}>
      <input type="checkbox" checked={value.includes(d.id)} onChange={e => onChange(e.target.checked ? [...value, d.id] : value.filter(x => x !== d.id))} />
      {' '}{d.code}{d.supplier_order_code ? ` (от ${d.supplier_order_code})` : ''} — {d.supplier || '—'}{d.items_summary ? ` · ${String(d.items_summary).split('\n').join(', ')}` : ''}{d.expected_arrival ? ` · очаквана ${fmtDate(d.expected_arrival)}` : ''}
    </label>)}
  </div>;
}

/** Facts read from one Section А file: proposed ones wait for a person; confirmed/rejected ones stay as history. */
function DocFacts({ doc, pid, write, signed, onChange }: { doc: any; pid: number; write: boolean; signed: boolean; onChange: () => void }) {
  const facts = useLoad<any[]>(`/documents/${doc.id}/facts`, [doc.current_version, doc.annex_version]);
  const { run, busy } = useAction();
  const [edit, setEdit] = useState<Record<number, { value: string; bilateral: boolean }>>({});
  const [manual, setManual] = useState<{ value: string; bilateral: boolean } | null>(null);
  const [ppp, setPpp] = useState<string | null>(null);
  const [pick, setPick] = useState<number[]>([]);
  const rows = readingRows(facts.data, doc);   // the version each fact is read from: one rule with the server (docReading.ts)
  const hasSigned = rows.some((f: any) => f.fact === 'signed_date' && f.status !== 'rejected');
  // т.8: until the contract is signed, the confirmed evidence of a contract file stays correctable — the date, and the mark
  const confirmedDate = rows.find((f: any) => f.fact === 'signed_date' && f.status === 'confirmed');
  const marked = rows.some((f: any) => f.fact === 'bilateral_signed' && f.status === 'confirmed');
  // C34-46: a contract file is the signing evidence — before signing it dates the contract; after (the advance started it)
  // it is the paper coming back, which puts „Подписан“ on the calendar without moving the signing date
  const contractFile = doc.category === 'contract';
  // C1-34 / decision 18: the contract file's date stays correctable after signing too — it corrects the signing date with a trace
  const evidence = contractFile;
  const correctable = write && evidence && !!confirmedDate;
  // C34-83/55: the date of a ППП in Section А is the real delivery (typed by hand when the file has no readable date)
  const hasPpp = rows.some((f: any) => f.fact === 'ppp_date' && f.status !== 'rejected');
  const [fix, setFix] = useState<string | null>(null);
  const decide = (f: any, action: 'confirm' | 'reject') => run(async () => {
    const e = edit[f.id];
    await api.post(`/document-facts/${f.id}/${action}`, action === 'confirm' ? { value: e?.value ?? f.value, bilateral: f.fact === 'signed_date' ? !!e?.bilateral : undefined,
      delivery_ids: f.fact === 'ppp_date' && pick.length ? pick : undefined } : {});
    setPick([]);
    await facts.reload(); onChange();
  }, action === 'confirm' ? 'Датата е потвърдена' : 'Предложението е отхвърлено');
  return <div className="doc-facts">
    {rows.map((f: any) => <div key={f.id} className="row" style={{ gap: 8, alignItems: 'baseline', flexWrap: 'wrap' }}>
      <span className="small muted" style={{ minWidth: 170 }}>{FACT_LABEL[f.fact] || f.fact}</span>
      {f.fact === 'annex_terms'
        ? <span className="small">{f.status === 'proposed' ? <>Анексът е прочетен — <a href="#annexes">прегледай и приложи</a></> : f.status === 'confirmed' ? <>потвърден — <a href="#annexes">виж анекса</a></> : 'отхвърлен'}</span>
        : f.status === 'proposed' && write && f.fact === 'signed_date' && !contractFile
          ? <><b>{fmtDate(f.value)}</b> <span className="small muted">датата на сключване се взема само от файл „Договор“</span>
            <button className="ghost sm" disabled={busy} onClick={() => decide(f, 'reject')}>Отхвърли</button></>
        : f.status === 'proposed' && write
          ? <>
            <input type={isText(f.fact) ? 'text' : 'date'} style={isText(f.fact) ? { minWidth: 360 } : undefined} maxLength={isText(f.fact) ? 500 : undefined}
              value={edit[f.id]?.value ?? f.value ?? ''} disabled={busy} onChange={e => setEdit({ ...edit, [f.id]: { value: e.target.value, bilateral: edit[f.id]?.bilateral ?? false } })} />
            {f.fact === 'signed_date' && signed && <span className="small muted">договорът е подписан — потвърдената дата поправя датата на сключване (старата остава в следата)</span>}
            {f.fact === 'signed_date' && <label className="small"><input type="checkbox" checked={!!edit[f.id]?.bilateral} disabled={busy}
              onChange={e => setEdit({ ...edit, [f.id]: { value: edit[f.id]?.value ?? f.value, bilateral: e.target.checked } })} /> подписан от двете страни</label>}
            <button className="primary sm" disabled={busy} onClick={() => decide(f, 'confirm')}>Потвърди</button>
            <button className="ghost sm" disabled={busy} onClick={() => decide(f, 'reject')}>Отхвърли</button>
            {f.fact === 'ppp_date' && <DeliveryPick pid={pid} value={pick} onChange={setPick} />}
          </>
          : <span><b>{f.fact === 'bilateral_signed' ? 'да' : isText(f.fact) ? f.value : fmtDate(f.value)}</b> <span className={'badge ' + (f.status === 'confirmed' ? 'ok' : f.status === 'rejected' ? 'bad' : 'warn')}>{f.status === 'confirmed' ? 'потвърдено' : f.status === 'rejected' ? 'отхвърлено' : 'предложено'}</span></span>}
      {f.snippet && <div className="small muted" style={{ flexBasis: '100%' }} title="Откъсът, от който е прочетена датата">„{f.snippet}“</div>}
    </div>)}
    {!rows.length && <div className="small muted">{facts.loading ? '…' : 'Не е прочетена дата от файла.'}</div>}
    {write && contractFile && !hasSigned && (manual
      ? <div className="row" style={{ gap: 8, alignItems: 'baseline' }}>
        <span className="small muted" style={{ minWidth: 170 }}>Дата на сключване (ръчно)</span>
        <input type="date" value={manual.value} onChange={e => setManual({ ...manual, value: e.target.value })} />
        <label className="small"><input type="checkbox" checked={manual.bilateral} onChange={e => setManual({ ...manual, bilateral: e.target.checked })} /> подписан от двете страни</label>
        <button className="primary sm" disabled={busy || !manual.value} onClick={() => run(async () => {
          await api.post(`/documents/${doc.id}/facts`, { fact: 'signed_date', value: manual.value, bilateral: manual.bilateral }); setManual(null); await facts.reload(); onChange();
        }, 'Датата е записана')}>Запиши</button>
        <button className="ghost sm" onClick={() => setManual(null)}>Откажи</button>
      </div>
      : <button className="ghost sm" onClick={() => setManual({ value: '', bilateral: false })}>Въведи датата на сключване ръчно</button>)}
    {write && doc.category === 'act' && !hasPpp && (ppp != null
      ? <div className="row" style={{ gap: 8, alignItems: 'baseline' }}>
        <span className="small muted" style={{ minWidth: 170 }}>ППП — дата на доставка (ръчно)</span>
        <input type="date" value={ppp} onChange={e => setPpp(e.target.value)} />
        <button className="primary sm" disabled={busy || !ppp} onClick={() => run(async () => {
          await api.post(`/documents/${doc.id}/facts`, { fact: 'ppp_date', value: ppp, delivery_ids: pick.length ? pick : undefined }); setPpp(null); setPick([]); await facts.reload(); onChange();
        }, 'Датата на ППП е записана — тя е реалната доставка в календара')}>Запиши</button>
        <button className="ghost sm" onClick={() => setPpp(null)}>Откажи</button>
        <DeliveryPick pid={pid} value={pick} onChange={setPick} />
      </div>
      : <button className="ghost sm" onClick={() => setPpp('')}>Въведи датата на ППП ръчно</button>)}
    {correctable && <div className="row" style={{ gap: 8, alignItems: 'baseline', flexWrap: 'wrap' }}>
      {!marked && <button className="primary sm" disabled={busy} onClick={() => run(async () => {
        await api.post(`/documents/${doc.id}/facts`, { fact: 'bilateral_signed' }); await facts.reload(); onChange();
      }, 'Подписите на двете страни са отбелязани')}>Потвърди подписите на двете страни</button>}
      {fix == null
        ? <button className="ghost sm" disabled={busy} onClick={() => setFix(confirmedDate.value)}>Поправи датата</button>
        : <>
          <input type="date" value={fix} disabled={busy} onChange={e => setFix(e.target.value)} />
          <button className="primary sm" disabled={busy || !fix || fix === confirmedDate.value} onClick={() => run(async () => {
            await api.post(`/documents/${doc.id}/facts`, { fact: 'signed_date', value: fix }); setFix(null); await facts.reload(); onChange();
          }, 'Датата е поправена')}>Запиши</button>
          <button className="ghost sm" onClick={() => setFix(null)}>Откажи</button>
        </>}
    </div>}
  </div>;
}

export function ContractDocuments({ d, onChange }: { d: any; onChange: () => void }) {
  const pid = d.project_id;
  const can = useCan();
  const docs = useLoad<any[]>(`/projects/${pid}/documents`);
  const { run, busy } = useAction();
  const writeDocs = can('documents', 'write');
  const writeFacts = can('contracts', 'write');
  const fileA = useRef<HTMLInputElement>(null), fileB = useRef<HTMLInputElement>(null);
  const [kindA, setKindA] = useState('contract');
  const [reading, setReading] = useState<string | null>(null);
  const mine = (docs.data || []).filter((r: any) => (r.entity_type === 'contract' && r.entity_id === d.id) || (r.entity_type === 'appendix' && (d.appendices || []).some((a: any) => a.id === r.entity_id)));
  const A = mine.filter((r: any) => r.section === 'A'), B = mine.filter((r: any) => r.section === 'B'), older = mine.filter((r: any) => !r.section);

  const send = (file: File, section: 'A' | 'B') => run(async () => {
    const fd = new FormData();
    fd.append('file', file); fd.append('title', file.name); fd.append('section', section);
    fd.append('entity_type', 'contract'); fd.append('entity_id', String(d.id));
    fd.append('category', section === 'A' ? kindA : 'document');
    const res = await upload(pid, fd);
    // the message promises only what the screen offers: manual entry exists for a contract file and the contracts right
    setReading(section === 'A' ? (res?.reading === 'proposed' ? 'Файлът е прочетен — потвърдете предложението по-долу.'
      : kindA === 'contract' && writeFacts ? 'От файла не е прочетена дата — въведете я ръчно по-долу.'
      : kindA === 'annex' ? 'От файла не са прочетени условия на анекс.' : 'От файла не е прочетена дата.') : null);
    await docs.reload(); onChange();
  }, section === 'A' ? 'Файлът е качен в Секция А' : 'Файлът е качен в Секция Б');

  const list = (rows: any[], section: 'A' | 'B' | null) => rows.length
    ? <div className="doc-list">{rows.map((r: any) => { const v = r.versions?.[r.versions.length - 1]; return <div key={r.id} className="doc-item">
      <div className="row" style={{ gap: 8, alignItems: 'baseline', flexWrap: 'wrap' }}>
        <b>{r.title}</b><span className="badge">{docKindLabel(r.category)}</span>
        <span className="small muted">{v?.filename} · v{r.current_version} · {fmtDateTime(v?.created_at)} · {r.uploaded_by_name || ''}</span>
        <span className="spacer" />
        <VersionLinks doc={r} />
        {v && <a className="btn sm" href={`/api/documents/${v.id}/file`} target="_blank" rel="noreferrer">Отвори</a>}
      </div>
      {section === 'A' && <DocFacts doc={r} pid={pid} write={writeFacts} signed={d.status === 'signed'} onChange={() => { docs.reload(); onChange(); }} />}
    </div>; })}</div>
    : <Empty title={section === 'A' ? 'Няма подписани документи' : section === 'B' ? 'Няма работни файлове' : 'Няма'} />;

  // UNCOV (zone 4): Секция А | Секция Б side by side, as zone 1 row 2 uses two columns
  return <Loader state={docs}>
    <div className="grid g2">
    <Card title="Секция А — двустранно подписани договор и приложения" actions={writeDocs && <>
      <select value={kindA} disabled={busy} onChange={e => setKindA(e.target.value)}>{SECTION_A_KINDS.map(v => <option key={v} value={v}>{SECTION_A_OPTION[v] || docKindLabel(v)}</option>)}</select>
      <input ref={fileA} type="file" accept={ACCEPT} style={{ display: 'none' }} onChange={e => { const f = e.target.files?.[0]; if (f) send(f, 'A'); e.target.value = ''; }} />
      <button className="primary" disabled={busy} onClick={() => fileA.current?.click()}>Качи в Секция А</button></>}>
      <div className="small muted" style={{ marginBottom: 8 }}>Само финални, двустранно подписани документи (Word или PDF). Датата в тях се прочита и чака потвърждение — едва потвърдената влиза в сроковете.</div>
      {reading && <div className="alert">{reading}</div>}
      {list(A, 'A')}
    </Card>
    <Card title="Секция Б — работни файлове" actions={writeDocs && <>
      <input ref={fileB} type="file" accept={ACCEPT} style={{ display: 'none' }} onChange={e => { const f = e.target.files?.[0]; if (f) send(f, 'B'); e.target.value = ''; }} />
      <button disabled={busy} onClick={() => fileB.current?.click()}>Качи в Секция Б</button></>}>
      <div className="small muted" style={{ marginBottom: 8 }}>Чернови, оферти, скици и кореспонденция (Word или PDF). Не се четат и не променят датите в календара.</div>
      {list(B, 'B')}
    </Card>
    </div>
    {older.length > 0 && <Card title="По-стари файлове към договора (без секция)">{list(older, null)}</Card>}
  </Loader>;
}

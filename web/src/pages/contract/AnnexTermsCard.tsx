import React, { useState } from 'react';
import { api, fmtDate, fmtMoney } from '../../api';
import { Card, Empty, Modal, Table, useAction, useCan, useCurrency, useLoad } from '../../ui';
import { ANNEX_FIELD_LABEL, reviewRows, reviewChanges, nowOf, menuOf, unitButton, toggleUnit, isDateField, type ReviewRow } from './annexReview';

// Заданието „Договор и Финанси“ (11.12.2026): the annex review lives on the contract screen (zone 2), next to the terms it
// changes; the project card keeps its short read-only summary.
/** §8.3 / T19: the annex review. The uploaded file only proposes; this window shows field | now | by the annex | the words it
 * was read from, „Потвърди и приложи" writes the pending amendment, and the manager's approval applies it with the trace
 * „Актуализирано по Анекс №…". Nothing applies by itself. Дизайн 10.12.2026 (част 2) and решение 11.12.2026 „Само отворени
 * числа“: every row comes with „кой срок“ empty — a person picks the field of every row, adds a row („+ ред“) or removes
 * one (✕); the rules live in contract/annexReview.ts. */
/** The annex card with the project's files it reads — for the contract screen, which has the contract, not the files. */
export function ContractAnnexes({ pid, d, write, onChange }: { pid: number; d: any; write: boolean; onChange: () => void }) {
  // the contract view is reloaded whenever Section А|Б changes (an upload, a confirmed reading): its files are read again
  // with it, so a new annex shows here at once (review wf_406a3f68, U1)
  const docs = useLoad<any[]>(`/projects/${pid}/documents`, [d]);
  return <AnnexTermsCard pid={pid} d={d} docs={docs} write={write} onChange={onChange} />;
}

export function AnnexTermsCard({ pid, d, docs, write, onChange }: { pid: number; d: any; docs: any; write: boolean; onChange: () => void }) {
  const can = useCan(), cur = useCurrency();
  const { run, busy } = useAction();
  const list = useLoad<any[]>(`/projects/${pid}/amendments`, [d]);
  const [rev, setRev] = useState<{ doc: any; fact: any; rows: ReviewRow[]; err: string | null; now: any } | null>(null);
  const proposed = (docs.data || []).filter((r: any) => r.annex_terms_pending > 0);
  const rows = (list.data || []).filter((a: any) => a.kind === 'annex_terms');
  // C34-90: an annex file in Section А whose text gave no reading (a scan, a table) — its terms are typed by hand in the
  // same window (empty, „+ ред“) and go through the same approval
  const manual = d.status === 'signed' ? (docs.data || []).filter((r: any) => r.section === 'A' && r.category === 'annex' && !(r.annex_terms_pending > 0)
    && !rows.some((a: any) => a.changes?._document === r.id)) : [];
  const openManual = (doc: any) => run(async () => {
    const now = await api.get(`/projects/${pid}/contract`);
    setRev({ doc, fact: null, rows: reviewRows('{}'), err: null, now });
  });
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
      await api.post(`/projects/${pid}/annexes/${rev.doc.id}/apply`, { rows: res.out, ...(rev.fact ? { version: rev.fact.version } : {}) });
      setRev(null); await reloadAll();
    }, 'Анексът чака одобрение от Управител');
  };
  // the anchor stays when there is nothing to show, so a link „#annexes“ from Section А never points nowhere
  if (!proposed.length && !rows.length && !manual.length) return <div id="annexes" />;
  return <div id="annexes"><Card title="Анекси — уточнени срокове и стойност" pad={false}>
    {proposed.length ? <div style={{ padding: '8px 12px' }}>
      {proposed.map((doc: any) => <div key={doc.id} className="row" style={{ justifyContent: 'space-between' }}>
        <span>📄 {doc.title} <span className="badge warn">предлага промени</span></span>
        {write && <button className="sm primary" disabled={busy} onClick={() => openReview(doc)}>Преглед</button>}
      </div>)}
    </div> : null}
    {manual.length ? <div style={{ padding: '8px 12px' }}>
      {manual.map((doc: any) => <div key={doc.id} className="row" style={{ justifyContent: 'space-between' }}>
        <span>📄 {doc.title} <span className="badge">без прочетени условия</span></span>
        {write && <button className="sm" disabled={busy} onClick={() => openManual(doc)}>Въведи условията ръчно</button>}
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
          return r.field === 'total_net' ? `${fmtMoney(v)} ${cur}` : isDateField(r.field) ? (v ? fmtDate(v) : '—') : (v ?? '—'); } },
        { key: 'value', title: 'По анекс', num: true, render: (r: ReviewRow) => isDateField(r.field)
          ? <input type="date" style={{ width: 140 }} value={r.value} aria-label="По анекс" onChange={e => setRow(r, { value: e.target.value })} />
          : <input type="number" step="any" style={{ width: 110 }} value={r.value}
          aria-label="По анекс" onChange={e => setRow(r, { value: e.target.value })} /> },
        { key: 'text', title: 'От текста', render: (r: ReviewRow) => r.text ? <span className="small muted">„{r.text}“</span> : <span className="muted">—</span> },
        { key: 'x', title: '', width: 40, render: (r: ReviewRow) => <button className="ghost sm" title="Махни реда" aria-label="Махни реда"
          onClick={() => setRows(rev.rows.filter(x => x.id !== r.id))}>✕</button> },
      ]} />
      <div className="row" style={{ marginTop: 8 }}>
        <button className="ghost sm" onClick={() => setRows([...rev.rows, { id: Math.max(0, ...rev.rows.map(x => x.id)) + 1, field: '', value: '', text: null, read: false }])}>+ ред</button>
      </div>
      {rev.fact?.snippet && !rev.rows.some(r => r.text) && <div className="small muted" style={{ marginTop: 8 }}>От текста: „{rev.fact.snippet}“</div>}
    </Modal>}
  </Card></div>;
}

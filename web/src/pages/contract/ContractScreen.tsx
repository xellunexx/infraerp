import React, { useEffect, useRef, useState } from 'react';
import { api, fmtDate, fmtDateTime, fmtMoney } from '../../api';
import { Card, Empty, Field, Kpi, Link, Loader, Modal, Progress, Status, useAction, useAuth, useCan, useCurrency, useLoad } from '../../ui';
import { PaymentSchedule } from './PaymentSchedule';
import { ContractDocuments } from './ContractDocuments';
import { ContractVersions } from './ContractVersions';
import { ContractCalendar } from '../../Calendar';
import { ContractAnnexes } from './AnnexTermsCard';

// R-M1/R-M2: one screen per contract in the „Договори“ module. Every value comes from
// GET /api/contracts/:id (the same view the project card reads) and every edit writes to the
// database through the existing APIs — nothing is kept only in the browser. Computed dates and
// sums render the engine's answer (contractTerms, milestones) as-is; they are never recomputed here.
// T8a — zones 1 and 2. Zones 3 (T8b) and 4 (T8c) land in their own slices.

const KIND_LABEL: Record<string, string> = { standard: 'Образец Инфра Концепт', client_template: 'Образец клиент/Обществена поръчка' };
const SUBJECT_LABEL: Record<string, string> = { supply_install: 'Доставка и монтаж', supply_only: 'Само доставка', service_only: 'Само услуга', other: 'Друго' };
const dm = (iso?: string | null) => iso ? `${iso.slice(8, 10)}.${iso.slice(5, 7)}` : '—';

function Trace({ o }: { o: any }) {
  if (!o) return null;
  if (o.kind === 'annex') return <div className="trace small muted">{o.annex_text || `Актуализирано по Анекс №${o.amendment ?? '—'}`} · {fmtDateTime(o.at)}{o.reason ? ` · ${o.reason}` : ''}</div>;
  return <div className="trace small muted">по формула {fmtDate(o.formula_value)} · ръчно от {o.by_name || '—'} на {fmtDateTime(o.at)}{o.reason ? ` · ${o.reason}` : ''}</div>;
}

// An engine date with its trace and — for a contracts writer on a working-day contract — the pin editor.
function TermDate({ label, term, field, editable, onPin, onClear, busy, note }: {
  label: string; term: any; field: string; editable: boolean; busy: boolean; note?: React.ReactNode;
  onPin: (field: string, term: any) => void; onClear: (field: string) => void;
}) {
  return <div className="term">
    <div className="row" style={{ gap: 6, alignItems: 'baseline' }}>
      <span className="muted small" style={{ minWidth: 170 }}>{label}</span>
      <b>{term?.value ? fmtDate(term.value) : '—'}</b>
      {note}
      {editable && <>
        <button className="ghost sm" title="Задай ръчно (следи се кой, кога и защо)" disabled={busy} onClick={() => onPin(field, term)}>✎</button>
        {term?.override && <button className="ghost sm" title="Върни към формулата" disabled={busy} onClick={() => onClear(field)}>✕</button>}
      </>}
    </div>
    <Trace o={term?.override} />
    {term?.annex && !term?.override && <div className="trace small muted">{term.annex.text}{term.annex.was ? ` · било ${fmtDate(term.annex.was)}` : ''}</div>}
  </div>;
}

export function ContractScreen({ id }: { id: number }) {
  const c = useLoad<any>(`/contracts/${id}`);
  const cur = useCurrency();
  const can = useCan();
  const { state } = useAuth();
  const { run, busy } = useAction();
  const [pin, setPin] = useState<{ field: string; value: string; reason: string } | null>(null);
  const [signF, setSignF] = useState<any | null>(null);
  const [planDirty, setPlanDirty] = useState(false);   // the payment plan has typed stages not saved yet
  // C1-05: zone 1 stays in sight while the screen scrolls. The document scrolls while <main> (overflow: auto) is the sticky
  // container, so position: sticky never engages here — once the cards leave the top, the same cards show in a bar fixed
  // over the content column
  const zoneRef = useRef<HTMLDivElement>(null);
  const [pinned, setPinned] = useState<{ left: number; width: number } | null>(null);
  const d = c.data;
  useEffect(() => {
    const el = zoneRef.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => {
      const r = e.boundingClientRect;
      setPinned(!e.isIntersecting && r.top < 0 ? { left: r.left, width: r.width } : null);
    });
    io.observe(el);
    return () => io.disconnect();
  }, [!!d]);
  if (!d) return <>
    <div className="page-head"><h1>Договор</h1><span className="spacer" /><Link to="/contracts" className="muted">← Всички договори</Link></div>
    <Loader state={c}><Empty title="Няма такъв договор" /></Loader>
  </>;

  const pid = d.project_id;
  const write = can('contracts', 'write');
  const writeProject = can('projects', 'write');
  const draft = d.status === 'draft' && write;
  const working = d.days_unit === 'working';
  const unit = working ? 'р.д.' : 'дни';   // 2.1: „р.д.“ only where the days really are working days
  // a calendar-day contract shows the dates typed on it (no engine, no pins) instead of empty engine fields
  const t = d.terms || { base_date: { value: d.deadline_start }, delivery_deadline: { value: d.delivery_due }, install_start: { value: d.install_start },
    install_end: { value: d.install_deadline || d.final_deadline } };
  // 2.2: where Ден 0 comes from, or what it waits for
  const day0Note = working ? (t.base_date?.value
    ? <span className="small muted">{t.base_date.override ? '(ръчно)' : Number(d.advance_pct) > 0 ? '(от осчетоводен аванс)' : '(от подписване)'}</span>
    : <span className="badge warn">{t.status === 'awaiting_advance' ? 'Очаква аванс' : 'Очаква подпис'}</span>) : null;
  const unitLocked = !draft || busy;
  const vatPct = Number(state.settings.vat_pct ?? 20);
  const value = d.contract_value ?? d.total ?? null;   // decision 5: the agreed value with the approved annexes
  const gross = value == null ? null : Math.round(value * (1 + vatPct / 100) * 100) / 100;

  const patchContract = (body: any, ok = 'Записано') => run(async () => {
    await api.patch(`/projects/${pid}/contract`, { ...body, row_version: d.row_version }); await c.reload();
  }, ok);
  const patchProject = (body: any, ok = 'Записано') => run(async () => {
    await api.patch(`/projects/${pid}`, { ...body, row_version: undefined }); await c.reload();
  }, ok);
  const num = (v: string) => v === '' ? null : Number(v);
  const dayInput = (field: string, label: string, editable: boolean, placeholder?: string) => (
    <Field label={label}>
      <input type="number" min="0" step="1" disabled={!editable || busy} defaultValue={d[field] ?? ''} key={field + String(d[field]) + String(d.row_version)} placeholder={placeholder}
        onBlur={e => { const v = e.target.value; if (String(v) !== String(d[field] ?? '')) patchContract({ [field]: v === '' ? null : num(v) }); }} />
    </Field>
  );
  const pinable = working && write;
  const openPin = (field: string, term: any) => setPin({ field, value: term?.override?.value || term?.value || '', reason: '' });
  const clearPin = (field: string) => run(async () => { await api.del(`/projects/${pid}/contract/terms/${field}`); await c.reload(); }, 'Срокът е върнат към формулата');

  // 1.1: the contract's own lifecycle — the same server actions and rights as before the screen moved here
  const act = (name: string, body: any = {}, ok?: string) => run(async () => { await api.post(`/projects/${pid}/contract/${name}`, body); await c.reload(); }, ok);
  const openSign = () => setSignF({ signed_on: new Date().toISOString().slice(0, 10), install_start: d.install_start || '', install_deadline: d.install_deadline || '', ...(d.advance_set ? {} : { advance_pct: '' }) });
  const signReady = signF && signF.signed_on && (working || (signF.install_start && signF.install_deadline)) && signF.advance_pct !== '';

  const supplyOnly = d.subject_kind === 'supply_only';
  const serviceOnly = d.subject_kind === 'service_only';
  const progressPct = d.progress_pct ?? 0;
  const progressState = progressPct >= 100 ? '(изпълнен)' : progressPct > 0 ? '(в процес)' : '(предстои)';

  // the five cards of zone 1 — in place, and again in the fixed bar
  const zone1 = (inPlace: boolean) => <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 12, marginBottom: inPlace ? 14 : 0 }}>
    <div className="kpi"><div className="label">ИЗПЪЛНЕНИЕ</div>
      <div className="value">{progressPct}%</div>
      <div className="sub">{progressState}</div>
      <Progress pct={progressPct} />
    </div>
    <div className="kpi"><div className="label">СТОЙНОСТ НА ДОГОВОРА</div>
      <div className="value">{fmtMoney(value, cur)}</div>
      <div className="sub">без ДДС · {fmtMoney(gross, cur)} с ДДС</div>
      {d.value_annex
        ? <div className="sub" title={d.value_annex.text}>{d.value_annex.text}{d.value_annex.was != null ? ` · било ${fmtMoney(d.value_annex.was, cur)}` : ''}</div>
        : <div className="sub">(от потвърдена оферта)</div>}
    </div>
    <div className="kpi"><div className="label">ДОГОВОР</div>
      <div className="value">{d.code}</div>
      <div className="sub">{d.subject_text || SUBJECT_LABEL[d.subject_kind] || '—'}</div>
    </div>
    <div className="kpi"><div className="label">СРОК НА ДОГОВОРА</div>
      {working && t.card4?.from
        ? <>
          <div className="value" style={{ fontSize: 15 }}>{fmtDate(t.card4.from)} — {fmtDate(t.card4.to)}</div>
          {t.card4.shift_wd > 0 ? <div className="sub">(динамичен; изместен с +{t.card4.shift_wd} р.д. след пауза)</div> : <div className="sub">(динамичен)</div>}
        </>
        : <div className="value" style={{ fontSize: 15 }}>{d.final_deadline ? `до ${fmtDate(d.final_deadline)}` : '—'}</div>}
    </div>
    <div className="kpi"><div className="label">ОТГОВОРНИЦИ</div>
      <div className="sub" style={{ marginTop: 4 }}><b>Р-л обект:</b> {d.technical_name || '—'}</div>
      <div className="sub"><b>Бригадир:</b> {d.brigadier_name || '—'}</div>
      <div className="sub"><b>Счетоводство:</b> {d.accountant_name || '—'}</div>
    </div>
  </div>;

  return <>
    <div className="page-head">
      <h1>Договор {d.code}</h1>
      <span className="spacer" />
      {draft && <button className="primary" disabled={busy || planDirty} onClick={() => act('submit', {}, 'Договорът е изпратен за одобрение')}>Изпрати за одобрение</button>}
      {d.status === 'review' && write && <button disabled={busy || planDirty} onClick={() => { const note = window.prompt('Причина за връщане:'); if (note != null) act('return', { note }, 'Договорът е върнат за корекция'); }}>Върни за корекция</button>}
      {d.status === 'review' && can('approvals', 'approve') && <button className="primary" disabled={busy || planDirty} onClick={() => act('approve', {}, 'Договорът е одобрен. Създадена е версия 1.')}>Одобри</button>}
      {d.status === 'approved' && write && <button className="primary" disabled={busy || planDirty} onClick={openSign}>Отбележи като подписан</button>}
      <Link to="/contracts" className="muted">← Всички договори</Link>
    </div>
    {planDirty && d.status !== 'signed' && <div className="alert warn">В разплащателния график има незаписани промени — запишете ги или ги откажете, преди да продължите с договора.</div>}
    {d.status === 'review' && <div className="alert warn">Чака одобрение от Управител.{can('approvals', 'approve') ? '' : ' Управителят е уведомен.'}</div>}
    <div className="row" style={{ gap: 16, flexWrap: 'wrap', marginBottom: 8 }}>
      <span><b>Обект:</b> <Link to={`/projects/${pid}`}>{d.project_code} — {d.project_name}</Link></span>
      <span><b>Клиент:</b> {d.customer_name}</span>
      <span><b>Статус:</b> <Status value={d.status} /></span>
    </div>

    {/* Зона 1 — петте карти и двете бележки, в размера и с имената от заданието */}
    {pinned && <div className="zone1-pinned" style={{ position: 'fixed', top: 0, left: pinned.left, width: pinned.width, zIndex: 40, background: 'var(--bg)',
      padding: '6px 0', boxShadow: '0 2px 6px rgba(0,0,0,.12)' }}>{zone1(false)}</div>}
    <div ref={zoneRef}>{zone1(true)}</div>

    <div className="grid g2" style={{ marginBottom: 14 }}>
      <Card title="СПЕЦИФИКА ПО ИЗПЪЛНЕНИЕТО НА ОБЕКТА">
        <textarea rows={4} style={{ width: '100%' }} disabled={!writeProject || busy} defaultValue={d.execution_notes || ''} key={'ex' + String(d.row_version) + String(d.execution_notes)}
          placeholder="Уточнения по изпълнението на обекта — спешност, достъп, последователност…"
          onBlur={e => { if ((e.target.value || '') !== (d.execution_notes || '')) patchProject({ execution_notes: e.target.value || null }, 'Спецификата е записана'); }} />
        {!writeProject && <div className="small muted">Само за четене — нямате право на запис по обекта.</div>}
      </Card>
      <Card title="СПЕЦИАЛНИ УСЛОВИЯ / ДОПЪЛНИТЕЛНИ ДОГОВОРКИ">
        <textarea rows={4} style={{ width: '100%' }} disabled={!write || busy} defaultValue={d.special_terms || ''} key={'st' + String(d.row_version)}
          placeholder="Специални условия и допълнителни договорки към договора…"
          onBlur={e => { if ((e.target.value || '') !== (d.special_terms || '')) patchContract({ special_terms: e.target.value || null }, 'Условията са записани'); }} />
      </Card>
    </div>

    {/* Зона 2 — уточнението на договора: ред 1 образец/предмет/дата, ред 2 базова дата/окончателно плащане/писмо, ред 3 срокове */}
    <Card title="ПАРАМЕТРИ И СРОКОВЕ НА ДОГОВОРА">
      {d.status !== 'draft' && <div className="alert">Договорените клаузи са заключени — промени се правят с анекс. Дневните срокове се уточняват и след подпис, а всяка ръчна дата носи следа кой, кога и защо я е задал.</div>}
      <div className="form c3">
        <Field label="Източник на образец">
          <select disabled={!draft || busy} value={d.contract_kind || 'standard'} onChange={e => patchContract({ contract_kind: e.target.value })}>
            {Object.entries(KIND_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
        </Field>
        <Field label="Предмет">
          <select disabled={!draft || busy} value={d.subject_kind || 'supply_install'} onChange={e => patchContract({ subject_kind: e.target.value })}>
            {Object.entries(SUBJECT_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
        </Field>
        <Field label="Дата на сключване">
          <input type="date" value={d.signed_on || ''} disabled title="Записва се при подписване или при потвърден документ в Секция А" readOnly />
          {d.signed_on && <div className="small muted">{d.signed_source === 'section_a' ? 'от подписания договор в Секция А' : 'въведена при подписване — потвърждава се с договора в Секция А'}</div>}
        </Field>
        <Field label="Сроковете се броят в">
          <select disabled={unitLocked} value={d.days_unit || 'calendar'} title={unitLocked && d.status !== 'signed' ? 'Променя се в проект на договора (след връщане за корекция)' : undefined}
            onChange={e => patchContract({ days_unit: e.target.value }, e.target.value === 'working' ? 'Сроковете се броят в работни дни' : 'Сроковете се броят в календарни дни')}>
            <option value="working">Работни дни</option>
            {d.days_unit === 'calendar' && <option value="calendar">Календарни дни (сключен по стария начин)</option>}
          </select>
        </Field>
        <Field label="Предмет – кратко описание" full>
          <input disabled={!write || busy} defaultValue={d.subject_text || ''} key={'subj' + String(d.row_version)} maxLength={500}
            placeholder="напр. Доставка и монтаж на детски съоръжения — парк „Изток“ (предлага се от чл. 1 на договора в Секция А)"
            onBlur={e => { if ((e.target.value || '') !== (d.subject_text || '')) patchContract({ subject_text: e.target.value || null }); }} />
        </Field>
      </div>

      <div className="form c3" style={{ marginTop: 8 }}>
        <div className="term-block">
          <TermDate label="Базова дата (Ден 0)" term={t.base_date} field="base_date" editable={pinable} busy={busy} onPin={openPin} onClear={clearPin} note={day0Note} />
        </div>
        <Field label={`Срок за окончателно плащане, ${unit}`}>
          <input type="number" min="0" step="1" disabled={!draft || busy} defaultValue={d.final_payment_days ?? ''} key={'fp' + String(d.row_version)}
            onBlur={e => { const v = e.target.value; if (String(v) !== String(d.final_payment_days ?? '')) patchContract({ final_payment_days: v === '' ? null : num(v) }); }} />
        </Field>
        <div className="term-block">
          <Field label="Изисква писмо за готовност">
            <select disabled={!draft || busy} value={d.readiness_letter_required ? '1' : '0'} onChange={e => patchContract({ readiness_letter_required: e.target.value === '1' ? 1 : 0 })}>
              <option value="0">Не</option><option value="1">Да</option>
            </select>
          </Field>
          {!!d.readiness_letter_required && <div className="row" style={{ gap: 6, alignItems: 'baseline' }}>
            <span className="muted small">Дата на писмото:</span>
            <b>{d.readiness_date ? fmtDate(d.readiness_date) : '—'}</b>
            {write && <button className="ghost sm" disabled={busy} title="Въведи датата на полученото писмо"
              onClick={() => { const v = window.prompt('Дата на писмото за готовност (ГГГГ-ММ-ДД):', d.readiness_date || ''); if (v) run(async () => { await api.put(`/projects/${pid}/contract/facts/readiness_date`, { value: v }); await c.reload(); }, 'Датата на писмото е записана'); }}>✎</button>}
          </div>}
        </div>
      </div>

      <div className="grid g2" style={{ marginTop: 6, alignItems: 'start' }}>
      {!serviceOnly && <div>
      <h4 style={{ margin: '14px 0 4px' }}>А. Производство и доставка</h4>
      <div className="form c2">
        {dayInput('prod_delivery_days', `Договорен срок към клиент: производство и доставка, ${unit}`, write)}
        {dayInput('internal_prod_days', `Вътрешен срок за производство, ${unit}`, write)}
        {dayInput('internal_delivery_days', `Вътрешен срок за доставка, ${unit}`, write,
          t.internal_delivery_days != null && d.internal_delivery_days == null ? `авт. ${t.internal_delivery_days} (договорен − вътрешно производство)` : undefined)}
        <div className="term-block"><TermDate label="Начало на производството" term={t.prod_start} field="prod_start" editable={pinable} busy={busy} onPin={openPin} onClear={clearPin} /></div>
        <div className="term-block"><TermDate label="Крайна дата за производство" term={t.prod_end} field="prod_end" editable={pinable} busy={busy} onPin={openPin} onClear={clearPin} /></div>
        <div className="term-block">
          <div className="row" style={{ gap: 6, alignItems: 'baseline' }}>
            <span className="muted small" style={{ minWidth: 170 }}>ПАУЗА</span>
            {t.pause?.active
              ? t.pause.open
                ? <span className="badge bad">ПАУЗА от {fmtDate(t.pause.from)}</span>
                : <span>паузирано от {dm(t.pause.from)} до {dm(t.pause.lift || t.pause.from)}</span>
              : <span>—</span>}
          </div>
          {t.pause?.active && <div className="small muted">ПАУЗА: {(t.pause.reasons || []).map((r: string) => ({ payment: 'Очаква междинно плащане', readiness: 'Очаква писмо за готовност' } as Record<string, string>)[r] || r).join(' / ')}</div>}
        </div>
        <div className="term-block"><TermDate label="Начало на доставката" term={t.delivery_start} field="delivery_start" editable={pinable} busy={busy} onPin={openPin} onClear={clearPin} /></div>
        <div className="term-block"><TermDate label="Краен срок за доставка" term={t.delivery_deadline} field="delivery_deadline" editable={pinable} busy={busy} onPin={openPin} onClear={clearPin} /></div>
      </div>
      </div>}

      {!supplyOnly && <div>
      <h4 style={{ margin: '14px 0 4px' }}>Б. Монтаж</h4>
      <div className="form c2">
        {dayInput('install_days', `Срок за монтаж, ${unit}`, write)}
        <div className="term-block"><TermDate label="Начало на монтажа" term={t.install_start} field="install_start" editable={pinable} busy={busy} onPin={openPin} onClear={clearPin} /></div>
        <div className="term-block"><TermDate label="Краен срок за монтаж" term={t.install_end} field="install_end" editable={pinable} busy={busy} onPin={openPin} onClear={clearPin} /></div>
      </div>
      </div>}
      </div>
      {!working && <div className="small muted" style={{ marginTop: 8 }}>Договорът се брои в календарни дни: датите са въведените в договора. Изчисленията в работни дни (Ден 0, ПАУЗА, ръчни корекции със следа) важат за договорите в работни дни.</div>}
    </Card>

    <ContractAnnexes pid={pid} d={d} write={write} onChange={c.reload} />

    {/* a status change from anywhere starts the table over from the server's plan: typed edits belonged to the plan before it */}
    <PaymentSchedule key={d.status} d={d} cur={cur} write={write} pinable={pinable} reload={c.reload} onDirty={setPlanDirty} />

    <ContractCalendar pid={d.project_id} reload={d} />

    {/* 1.2: the signed files (Section А, read and confirmed) and the working files (Section Б) close the screen */}
    {/* 1.5: appendices and the version history v1, v2… */}
    <ContractVersions d={d} />
    <ContractDocuments d={d} onChange={c.reload} />

    {signF && <Modal title={`Подписване на ${d.code}`} onClose={() => setSignF(null)}>
      {working
        ? <p className="muted">Сроковете се смятат в работни дни от Ден 0 ({Number(d.advance_pct) > 0 ? 'датата на осчетоводения аванс' : 'датата на подписване'}). Монтажът не се въвежда тук — изчислява се, щом има Ден 0.</p>
        : <p className="muted">Договорът се брои в календарни дни: монтажният прозорец се уточнява при подписване и се записва в договора.</p>}
      {Number(d.advance_pct) === 0 && d.advance_set ? <div className="alert">Без аванс сроковете текат от датата на подписване: качете двустранно подписания договор в Секция А и потвърдете датата и подписите на двете страни.</div> : null}
      <div className="form c3">
        <Field label="Дата на подписване"><input type="date" value={signF.signed_on} onChange={e => setSignF({ ...signF, signed_on: e.target.value })} /></Field>
        {!working && <Field label="Начало на монтажа"><input type="date" value={signF.install_start} onChange={e => setSignF({ ...signF, install_start: e.target.value })} /></Field>}
        {!working && <Field label="Краен срок за монтаж"><input type="date" value={signF.install_deadline} onChange={e => setSignF({ ...signF, install_deadline: e.target.value })} /></Field>}
        {signF.advance_pct !== undefined && <Field label="Аванс % (0 = без аванс)"><input type="number" min="0" max="100" value={signF.advance_pct} onChange={e => setSignF({ ...signF, advance_pct: e.target.value })} /></Field>}
      </div>
      <div className="row" style={{ justifyContent: 'flex-end' }}>
        <button className="primary" disabled={busy || !signReady} onClick={() => run(async () => {
          const body: any = { signed_on: signF.signed_on, ...(working ? {} : { install_start: signF.install_start, install_deadline: signF.install_deadline }), ...(signF.advance_pct !== undefined ? { advance_pct: Number(signF.advance_pct) } : {}) };
          await api.post(`/projects/${pid}/contract/sign`, body); setSignF(null); await c.reload();
        }, 'Договорът е подписан. Сроковете са активни.')}>Подпиши</button>
      </div>
    </Modal>}

    {pin && <Modal title="Ръчен срок" onClose={() => setPin(null)}>
      <p className="muted">Ръчната дата печели пред формулата и носи следа — кой, кога и защо я е задал. Зависимите срокове се пресмятат наново, освен ако и те не са заключени ръчно.</p>
      <div className="form c2">
        <Field label="Дата"><input type="date" value={pin.value} onChange={e => setPin({ ...pin, value: e.target.value })} /></Field>
        <Field label="Причина"><input value={pin.reason} onChange={e => setPin({ ...pin, reason: e.target.value })} placeholder="напр. Договорено с клиента" /></Field>
      </div>
      <div className="row" style={{ justifyContent: 'flex-end' }}>
        <button className="primary" disabled={busy || !pin.value} onClick={() => run(async () => {
          await api.put(`/projects/${pid}/contract/terms/${pin.field}`, { value: pin.value, reason: pin.reason || undefined });
          setPin(null); await c.reload();
        }, 'Срокът е зададен ръчно')}>Запиши</button>
      </div>
    </Modal>}
  </>;
}

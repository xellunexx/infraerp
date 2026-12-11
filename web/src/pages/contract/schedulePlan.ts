// The rules of the payment-plan editor (дизайн „Договорът в екрана“ 1.3 / 1.4), kept apart from the table so the node
// tests check the same code the screen runs. Pure: no React, no API. Plain TypeScript a node test can load (types only).

export type Kind = 'advance' | 'interim' | 'final';
export type RowEdit = { pct: string; amount: string; touched: boolean; by?: 'pct' | 'amount' | null; [k: string]: any };

const ORDER: Record<string, number> = { advance: 1, interim: 2, final: 3 };
// the server's rounding (server/payments.js stageNet): the amount shown while typing is the amount the plan signs with
const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const str = (n: number) => String(r2(n));

/** One row per stage, in contract order. Before signing a kind with no stage yet still gets its row (no id), worked out by
 *  the server (plan_virtual), so the plan is visible and filled in from the start; a contract signed before plans existed
 *  shows its missing kind empty. */
export function stageRows(payments: any[], d: { advance_set?: number | boolean; advance_pct?: number | null; plan_total?: number | null; plan_virtual?: any[] }): any[] {
  const rows = [...payments, ...(d.plan_virtual || [])];
  for (const kind of Object.keys(ORDER)) if (!rows.some(p => p.kind === kind)) {
    const pct = kind === 'advance' && d.advance_set ? Number(d.advance_pct) : null;
    rows.push({ kind, seq: 1, pct, net: pct != null && d.plan_total != null ? r2(d.plan_total * pct / 100) : null, gross: null, paid: 0, virtual: true });
  }
  return rows.sort((a, b) => ORDER[a.kind] - ORDER[b.kind] || (a.seq ?? 1) - (b.seq ?? 1));
}

// the float noise of a sum or a difference goes (100 − 75.55 = 24.450000000000003 → 24.45), a real decimal stays: an
// advance stored before the hundredths rule (70.004 %) keeps its exact default 29.996 (fifth check wf_ff7855bd)
const noFloat = (n: number) => Math.round(n * 1e9) / 1e9;
/** The percents of the stages their money decides (an interim typed by amount, the final as the rest), worked out so that
 *  with the decided percents they add up to exactly `target`: each rounded down to the hundredth, the hundredths left given
 *  to the largest remainders, none taken below 0 (third check wf_1fdb3f77, 10.12.2026: each rounded on its own, 3 × 26.67
 *  left the final −0.01 %, which an annex turned into a negative amount). With no target, or over the value, each is its
 *  own share, rounded. */
function sharePcts(list: any[], t: number, target: number | null) {
  const exact = list.map(r => (r.net ?? 0) / t * 100);
  list.forEach((r, i) => { r.pct = r2(exact[i]); });
  // only a plan inside 100 % is apportioned: a decided percent out of range (a negative typed on the screen, past 100)
  // leaves each its own share — the hundredths to hand out are then never more than the 10 000 of 100 % (fourth check
  // wf_f6f757a2: −7e33 typed made the loop below endless and froze the screen)
  if (target == null || !(target >= 0 && target <= 100) || !list.length || !exact.every(e => Number.isFinite(e) && e >= 0)) return;
  const pct = exact.map(e => Math.floor(e * 100 + 1e-7));   // in hundredths
  const rem = exact.map((e, i) => Math.round((e * 100 - pct[i]) * 1e6));
  let left = Math.round(target * 100) - pct.reduce((s, x) => s + x, 0);
  if (Math.abs(left) > 10000) return;
  const desc = list.map((_, i) => i).sort((a, b) => rem[b] - rem[a] || a - b);
  for (let k = 0; left > 0; k++, left--) pct[desc[k % desc.length]]++;
  for (let k = 0, skipped = 0; left < 0 && skipped < desc.length; k++) {
    const i = desc[desc.length - 1 - (k % desc.length)];
    if (pct[i] > 0) { pct[i]--; left++; skipped = 0; } else skipped++;
  }
  list.forEach((r, i) => { r.pct = pct[i] / 100; });
}
/** The payment plan before signing — the server's rule (server/payments.js planOf), line for line, so the amounts the screen
 *  shows while a person types are the ones the server reads and signing writes (test/plan_rule_mirror.test.mjs compares them).
 *  Only decisions go in: the advance %, each interim's typed % or amount; the final is the rest. */
export function planOf(rows: any[], { total, advancePct = null, vat = 20 }: { total: number | null | undefined; advancePct?: number | null; vat?: number }) {
  const t = total ? r2(total) : 0, adv = advancePct == null ? null : Number(advancePct);
  const stageNet = (tot: number, pct: number) => r2(tot * pct / 100), grossOf = (net: number) => r2(net * (1 + vat / 100));
  const list: any[] = rows.map(r => ({ ...r }));
  for (const kind of Object.keys(ORDER)) if (!list.some(r => r.kind === kind)) list.push({ id: null, kind, seq: 1, pct: null, amount: null, virtual: true });
  list.sort((a, b) => ORDER[a.kind] - ORDER[b.kind] || (a.seq ?? 1) - (b.seq ?? 1) || (a.id ?? 0) - (b.id ?? 0));
  const set = (r: any, pct: number | null, net: number | null, by: string | null) => Object.assign(r, { pct, amount: net, net, by, vat_pct: vat });
  for (const r of list.filter(r => r.kind === 'advance')) set(r, adv, adv == null || !t ? null : stageNet(t, adv), 'clause');
  const ints = list.filter(r => r.kind === 'interim'), typed = ints.filter(r => r.amount != null || r.pct != null);
  for (const r of ints) {
    if (r.amount != null) set(r, t ? r2(r.amount / t * 100) : null, r2(r.amount), 'amount');
    else if (r.pct != null) set(r, Number(r.pct), t ? stageNet(t, Number(r.pct)) : null, 'pct');
    else if (!typed.length && r === ints[0]) { const pct = adv == null ? null : Math.min(30, Math.max(0, noFloat(100 - adv))); set(r, pct, pct == null || !t ? null : stageNet(t, pct), 'default'); }
    else set(r, null, null, null);
  }
  const others = list.filter(r => r.kind !== 'final'), finals = list.filter(r => r.kind === 'final');
  const rest = adv != null && t ? r2(t - others.reduce((s, r) => s + (r.net ?? 0), 0)) : null;
  // the percents a person decided: the advance, an interim by %, the default interim
  const decided = r2(others.filter(r => r.by !== 'amount').reduce((s, r) => s + (r.pct ?? 0), 0));
  finals.forEach((r, i) => set(r, null, i ? null : rest, i ? null : 'rest'));
  if (!t) { if (adv != null && finals[0]) finals[0].pct = r2(100 - decided); }   // a value of 0: there are only percents
  else sharePcts([...ints.filter(r => r.by === 'amount'), ...(rest != null && finals[0] ? [finals[0]] : [])], t, rest == null ? null : r2(100 - decided));
  for (const r of list) r.gross = r.net == null ? null : grossOf(r.net);
  if (finals[0] && rest != null) finals[0].gross = r2(grossOf(t) - others.reduce((s, r) => s + (r.gross ?? 0), 0));
  // with no rest to count (no advance decided, or a value of 0) the stages are over by whatever money they carry: 500
  // typed on a contract worth 0 signed as owed (review wf_2e7be613, 10.12.2026)
  const owed = others.reduce((s, r) => s + (r.net ?? 0), 0);
  const over = rest != null ? (rest < 0 ? r2(-rest) : 0) : Math.max(0, r2(owed - t));
  // percents decided past 100 are over where the money does not show it: on a value of 0 a percent is no money, on a value
  // of 1 the cents round it away (reviews wf_13b28655, wf_1fdb3f77: 80 % + 30 % signed a final of −10 %)
  const overPct = !over && decided > 100 ? r2(decided - 100) : 0;
  return { stages: list, total: t, over, overPct };
}

/** The plan as a person types it before signing: the decisions in the rows (what each stage stands on, `typed_by`), the
 *  edits over them — the advance %, an interim's % or amount, whichever was typed last — worked out by planOf. Each stage
 *  of the result carries `key`, the index of its row. */
export function previewPlan(rows: any[], editOf: (m: any) => RowEdit | undefined,
  d: { plan_total?: number | null; advance_set?: number | boolean; advance_pct?: number | null; plan_vat?: number | null }) {
  const num = (s: string) => s === '' || s == null || !Number.isFinite(Number(s)) ? null : Number(s);
  let advancePct: number | null = d.advance_set ? Number(d.advance_pct) : null;
  const decisions = rows.map((m, key) => {
    const e = editOf(m), base = { kind: m.kind, seq: m.seq ?? 1, id: m.id ?? null, key };
    if (m.kind === 'advance') { if (e) advancePct = num(e.pct); return base; }
    if (m.kind !== 'interim') return base;
    const by = e ? e.by : m.typed_by;
    return { ...base, pct: by === 'pct' ? (e ? num(e.pct) : m.pct) : null, amount: by === 'amount' ? (e ? num(e.amount) : m.net) : null };
  });
  return planOf(decisions, { total: d.plan_total, advancePct, vat: d.plan_vat ?? 20 });
}
/** Before signing the stages may not exceed the value: the final would be negative. The same words as the signing refusal
 *  (server/payments.js overText), in the currency of the settings. */
// an empty currency setting reads as EUR, as on the server
export const overText = (over: number, cur?: string | null) => `Авансът и междинните плащания надхвърлят договорната стойност с ${new Intl.NumberFormat('bg-BG', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(over)} ${cur || 'EUR'} без ДДС — намалете междинните плащания.`;
export const overPctText = (pct: number) => `Авансът и междинните плащания надхвърлят 100 % от договорната стойност с ${new Intl.NumberFormat('bg-BG', { maximumFractionDigits: 2 }).format(pct)} % — намалете междинните плащания.`;

/** 1.4: the amount follows the percent — every keystroke recomputes from the whole value typed so far — until the amount
 *  was typed by hand in this row; from then on the percent no longer moves it. */
export function withPct<T extends RowEdit>(e: T, pct: string, total: number | null | undefined): T {
  const follow = !e.touched && total != null;
  return { ...e, pct, amount: follow ? (pct === '' || !Number.isFinite(Number(pct)) ? '' : str(total * Number(pct) / 100)) : e.amount };
}
export function withAmount<T extends RowEdit>(e: T, amount: string): T { return { ...e, amount, touched: true }; }

/** The plan check, in words the user reads. Before signing the final stage may stay empty — signing makes it the rest;
 *  a filled plan, and every plan after signing, adds up to exactly 100%. */
export function planError(rows: { pct: string }[], signed: boolean): string | null {
  const filled = rows.filter(r => r.pct !== '' && r.pct != null);
  const sum = r2(filled.reduce((s, r) => s + (Number(r.pct) || 0), 0));
  if (sum > 100) return `Сумата на процентите е ${sum} — не може да е над 100.`;
  if ((signed || filled.length === rows.length) && sum !== 100) return `Сумата на процентите трябва да е 100 — сега е ${sum}. Коригирайте етапите, за да запазите графика.`;
  return null;
}

/** A complete plan: the final stage, when its amount was not typed by hand, takes exactly what the others leave, so the
 *  cents lost by rounding each percent never make the plan differ from the contract value. */
export function settleFinal<T extends RowEdit & { kind: string }>(rows: T[], total: number | null | undefined): T[] {
  const sum = r2(rows.reduce((s, r) => s + (Number(r.pct) || 0), 0));
  const fi = rows.findIndex(r => r.kind === 'final');
  if (total == null || sum !== 100 || fi < 0 || rows[fi].touched) return rows;
  const others = rows.reduce((s, r, i) => i === fi ? s : s + (Number(r.amount) || 0), 0);
  return rows.map((r, i) => i === fi ? { ...r, amount: str(total - others) } : r);
}

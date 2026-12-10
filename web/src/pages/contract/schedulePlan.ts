// The rules of the payment-plan editor (дизайн „Договорът в екрана“ 1.3 / 1.4), kept apart from the table so the node
// tests check the same code the screen runs. Pure: no React, no API. Plain TypeScript a node test can load (types only).

export type Kind = 'advance' | 'interim' | 'final';
export type RowEdit = { pct: string; amount: string; touched: boolean; [k: string]: any };

const ORDER: Record<string, number> = { advance: 1, interim: 2, final: 3 };
// the server's rounding (server/payments.js stageNet): the amount shown while typing is the amount the plan signs with
const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const str = (n: number) => String(r2(n));

/** One row per stage, in contract order. Before signing a kind with no stage yet still gets its row (no id), so the plan
 *  is visible and filled in from the start; the advance row shows the contract's advance when it is already decided. */
export function stageRows(payments: any[], d: { advance_set?: number | boolean; advance_pct?: number | null; plan_total?: number | null }): any[] {
  const rows = [...payments];
  for (const kind of Object.keys(ORDER)) if (!rows.some(p => p.kind === kind)) {
    const pct = kind === 'advance' && d.advance_set ? Number(d.advance_pct) : null;
    rows.push({ kind, seq: 1, pct, net: pct != null && d.plan_total != null ? r2(d.plan_total * pct / 100) : null, gross: null, paid: 0, virtual: true });
  }
  return rows.sort((a, b) => ORDER[a.kind] - ORDER[b.kind] || (a.seq ?? 1) - (b.seq ?? 1));
}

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

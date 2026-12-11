// The value the payment plan adds up to — one source for the plan before signing (payments.js planOf), for signing, for
// the annex check and for the screen. Reads only.
import { progressSummary, round2 } from './calc.js';   // calc.js imports payments.js, which imports this file: used only at call time

// annex work billed with its own proforma: part of the contract's value, never part of its payment plan
const BILLED_APART_SQL = "SELECT l.id, l.removed, l.qty * l.unit_price v FROM project_lines l WHERE l.project_id = ? AND l.amendment_id IS NOT NULL AND EXISTS (SELECT 1 FROM proformas f WHERE f.amendment_id = l.amendment_id AND f.status != 'cancelled')";
/** The work billed apart that a value holds. A version holds the lines it was counted from (its snapshot): a held line
 *  stays held after it is removed from the КС, because the version's value still counts it and its proforma still bills
 *  it (third review 10.12.2026, #1: the removal took it back into the plan and signing billed it twice). Without a version
 *  the value is the КС lines as they are now, so only the lines still on the КС count. */
function annexedIn(apart, held) {
  return round2(Array.isArray(held)
    ? held.filter(l => apart.some(x => x.id === l.id)).reduce((s, l) => s + l.qty * l.unit_price, 0)
    : apart.filter(x => !x.removed).reduce((s, x) => s + x.v, 0));
}
/** The value the payment plan adds up to (добавка т.9, review 10.12.2026): the agreed value of the active version (before
 *  the first version, the КС lines), without the annex work billed on its own proforma that this value holds. Work comes
 *  off only the value that holds it: extra work approved after the approval and before signing writes no version, so the
 *  version never held it (second review 10.12.2026, C1). */
export function planValue(db, projectId) {
  const c = db.prepare('SELECT id, active_version FROM contracts WHERE project_id = ?').get(projectId);
  const lines = progressSummary(db, projectId).contract_value;
  const ver = c?.active_version ? db.prepare('SELECT total_value, snapshot FROM contract_versions WHERE contract_id = ? AND version = ?').get(c.id, c.active_version) : null;
  const agreed = ver?.total_value ?? null;
  const held = ver ? JSON.parse(ver.snapshot || '{}').lines : null;   // the lines the version's value was counted from
  const annexed = annexedIn(db.prepare(BILLED_APART_SQL).all(projectId), held);
  return { lines, agreed, annexed, plan_total: round2((agreed ?? lines) - annexed) };
}
/** The plan value a new contract version agreed at `agreed` will have: the new version holds the КС lines as they are now
 *  (domain.js snapshotContract). The annex check at „Потвърди и приложи“ splits on it, so it refuses exactly what the
 *  approval would (third review 10.12.2026, #4: the check took the old version's work, the approval the new one's). */
export function nextPlanTotal(db, projectId, agreed) {
  return round2(agreed - annexedIn(db.prepare(BILLED_APART_SQL).all(projectId), null));
}

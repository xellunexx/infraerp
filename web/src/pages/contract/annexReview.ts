// Дизайн „Четецът предлага срок само когато е сигурен“ (10.12.2026, част 2): the annex review window. Here a person picks the
// term of every row, adds a row the reader missed and removes a wrong one; „Потвърди и приложи“ sends each term once, by name
// — the server's apply route takes the fields by name as before. Решение 11.12.2026 „Само отворени числа“
// (ДИЗАЙН-ЧЕТЕЦ-САМО-ОТВОРЕНИ-2026-12-11.md): the reader never chooses the field — ten rounds of review found some twenty new
// wrong choices each. Every row starts with „Поле“ empty, whatever the reading holds. Решение 11.12.2026 „Пази мярката“: the
// reader is sure whether a number is a count of days or an amount, so a read row keeps that unit — the menu offers only the
// fields of its unit and „Потвърди и приложи“ refuses another (an amount was sent as a term in days, check wf_d0be9cdd-83a).
// Решение 11.12.2026 „Друга мярка — бутон до менюто“: in a table the reader can take a unit from a neighbouring cell (check
// wf_896a744d-f8f), so a button next to the menu frees the row („друга мярка“: every field) and binds it back („мярката от
// текста“); the row keeps its words. Not an entry of the menu: on Windows a closed select changes its value on every arrow
// key, so an entry freed the row while the person only stepped through (check wf_a5536888-682). The node tests load this file directly (test/annex_review.test.mjs, test/annex_open_only.test.mjs, test/annex_unit.test.mjs).

// Заданието „Договор и Финанси“ C34-91 (11.12.2026): the window also takes a date the annex names (a new delivery deadline,
// montage start or end); approved, it is pinned with the annex as its source. A person adds such a row — the reader proposes
// numbers only.
export const ANNEX_FIELD_LABEL: Record<string, string> = {
  install_days: 'Срок за монтаж, раб. дни', prod_delivery_days: 'Производство и доставка, раб. дни',
  internal_prod_days: 'Вътрешно производство, раб. дни', internal_delivery_days: 'Вътрешна доставка, раб. дни', total_net: 'Стойност без ДДС',
  delivery_deadline: 'Краен срок за доставка (дата)', install_start: 'Начало на монтажа (дата)', install_end: 'Краен срок за монтаж (дата)',
};

/** What a value is: a count of days, an amount, or a date. */
export type Unit = 'days' | 'money' | 'date';
/** The unit of every field — the terms are days, the value is an amount, the named dates are dates. */
const FIELD_UNIT: Record<string, Unit> = { install_days: 'days', prod_delivery_days: 'days', internal_prod_days: 'days', internal_delivery_days: 'days', total_net: 'money',
  delivery_deadline: 'date', install_start: 'date', install_end: 'date' };
const UNIT_WORD: Record<Unit, string> = { days: 'брой дни', money: 'сума', date: 'дата' };
/** A field whose value is a date (the window shows a date input for it). */
export const isDateField = (field: string) => FIELD_UNIT[field] === 'date';

/** The fields a row may take: those of its unit; a row with no unit (one a person added) may take any. */
export const fieldsFor = (unit: Unit | null | undefined) => Object.keys(ANNEX_FIELD_LABEL).filter(k => !unit || FIELD_UNIT[k] === unit);

/** One row of the window: the field (empty while the term is not chosen), the value by the annex, the words it was read
 *  from, the unit it was read with (none on a row a person added), `free` while the person has the button „друга мярка“
 *  on; `read` marks a row the reading proposed — it is decided (a field chosen) or removed, never skipped. */
export type ReviewRow = { id: number; field: string; value: string; text: string | null; read: boolean; unit?: Unit | null; free?: boolean };

const bound = (r: ReviewRow) => !!r.unit && !r.free;

/** A row's menu — only fields: the empty choice, then the fields of its unit while the row is bound to the unit it was read
 *  with; a freed row or one a person added offers every field. */
export function menuOf(r: ReviewRow): { value: string; label: string }[] {
  return [{ value: '', label: '— кой срок? —' }, ...fieldsFor(bound(r) ? r.unit : null).map(k => ({ value: k, label: ANNEX_FIELD_LABEL[k] }))];
}

/** The button next to a read row's menu: „друга мярка“ frees the row, „мярката от текста“ binds it back; none on a row a
 *  person added (it has no unit). */
export function unitButton(r: ReviewRow): { label: string; pressed: boolean; title: string } | null {
  if (!r.unit) return null;
  const other: Unit = r.unit === 'days' ? 'money' : 'days';   // a read row is days or money — dates are added by a person
  return r.free
    ? { label: 'мярката от текста', pressed: true, title: `Всички полета са отворени. Натиснете, за да предлагате пак само полетата за ${UNIT_WORD[r.unit]}.` }
    : { label: 'друга мярка', pressed: false, title: `Числото е прочетено като ${UNIT_WORD[r.unit]}. Натиснете, ако е ${UNIT_WORD[other]} — ще се предложат всички полета.` };
}

/** What the button changes: frees the row (a field already chosen stays), or binds it back (a field of another unit is
 *  cleared, so the person chooses again). */
export function toggleUnit(r: ReviewRow): Partial<ReviewRow> {
  if (!r.free) return { free: true };
  return r.field && r.unit && !fieldsFor(r.unit).includes(r.field) ? { free: false, field: '' } : { free: false };
}

/** The rows of a stored reading: the numbers of its known forms with their source words, then the open numbers — every row
 *  with no field chosen (решение 11.12.2026: a person chooses each). The value of a known form is filled in; a reading stored
 *  before 10.12.2026 (no `_src`/`_open`) gives a row per number the same way. An open amount („увеличава с 2 500,00 евро“) is
 *  a change, not the new value: its row starts with no value and its words say what was read. Every row keeps the unit it
 *  was read with: a known form's by its key, an open number's by `days`/`money`. */
export function reviewRows(value: string | null | undefined): ReviewRow[] {
  const terms = JSON.parse(value || '{}'), rows: ReviewRow[] = [];
  for (const k of Object.keys(ANNEX_FIELD_LABEL)) if (terms[k] != null)
    rows.push({ id: rows.length + 1, field: '', value: String(terms[k]), text: terms._src?.[k] ?? null, read: true, unit: FIELD_UNIT[k] });
  for (const o of terms._open || [])
    rows.push({ id: rows.length + 1, field: '', value: o.days != null ? String(o.days) : '', text: o.text ?? null, read: true,
      unit: o.days != null ? 'days' : o.money != null ? 'money' : null });
  return rows;
}

/** The typed date a calendar-day contract's annex writes (decision 21; the server's TYPED_COL), and the date the screen
 *  shows when none is typed. */
const TYPED_NOW: Record<string, [string, string]> = { delivery_deadline: ['delivery_deadline', 'delivery_due'], install_start: ['install_start', 'install_start'],
  install_end: ['install_deadline', 'final_deadline'] };
/** „Сега“ of a field: the contract's term (a calendar-day contract: its typed date — review wf_406a3f68, U4), or the value
 *  of the active version. */
export const nowOf = (field: string, d: any, curTotal: number | null) => !field ? null : field === 'total_net' ? curTotal
  : isDateField(field) ? (d.terms ? d.terms[field]?.value ?? null : TYPED_NOW[field] ? d[TYPED_NOW[field][0]] ?? d[TYPED_NOW[field][1]] ?? null : null)
  : (d[field] ?? null);

/** What „Потвърди и приложи“ sends — or the reason it is refused: a row with no field, a field of another unit than the
 *  row was read with, one field on two rows, a field with no value. An empty row a person added and left is dropped. Every
 *  decided row is sent: the server compares it with the
 *  contract as it is and keeps what changes — a „Сега“ loaded with the page may be old (review wf_13b28655, 10.12.2026: a
 *  colleague's edit since made the window drop a term the annex sets back). */
export function reviewChanges(rows: ReviewRow[]): { out: Record<string, number | string> } | { error: string } {
  const out: Record<string, number | string> = {}, seen = new Set<string>();
  for (const [i, r] of rows.entries()) {
    const v = String(r.value ?? '').trim();
    if (!r.field) {
      if (!v && !r.read) continue;
      return { error: `Ред ${i + 1}: изберете кой срок е${v ? ` ${v}` : ''}${r.text ? ` („${r.text}“)` : ''} — или махнете реда с ✕.` };
    }
    const label = ANNEX_FIELD_LABEL[r.field] || r.field;
    if (r.unit && bound(r) && !fieldsFor(r.unit).includes(r.field))
      return { error: `Ред ${i + 1}: ${v || 'числото'} е ${UNIT_WORD[r.unit]} — не може да е „${label}“. Изберете друго поле, натиснете бутона „друга мярка“, ако числото е прочетено с грешна мярка, или махнете реда с ✕.` };
    if (seen.has(r.field)) return { error: `„${label}“ е избрано на два реда — оставете един.` };
    seen.add(r.field);
    if (isDateField(r.field)) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return { error: `Въведете датата по анекса за „${label}“.` };
      out[r.field] = v;
      continue;
    }
    const n = Number(v.replace(',', '.'));
    if (!v || !Number.isFinite(n) || n <= 0) return { error: `Въведете стойността по анекса за „${label}“.` };
    out[r.field] = n;
  }
  if (!Object.keys(out).length) return { error: 'Няма промяна за прилагане.' };
  return { out };
}

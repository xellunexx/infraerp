// One write path per record: each record type's own edit route registers the function that does its edit (rules, write,
// events), and an approved change request edits through that same function — never around it.
// Kept per database: tests run many apps (one database each) in the same process.
const byDb = new WeakMap();

/** fields: every body key the editor takes; fn(user, id, body, { guard }) edits the record, guard(row) checks access. */
export function registerEditor(db, type, fields, fn) {
  if (!byDb.has(db)) byDb.set(db, new Map());
  byDb.get(db).set(type, { fields: [...fields], fn });
}

export const editorOf = (db, type) => byDb.get(db)?.get(type) ?? null;

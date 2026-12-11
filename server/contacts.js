// ТЪмния 7 т.9: a client is a company, a person, a municipality or other, and has several contacts, each with a position.
// One write path for the contact list (Клиенти and the site card). customers.contact_person/phone/email stay equal to the
// first contact, so every older reader of the flat fields (offers, letters, search) keeps working unchanged.
import { bad } from './core.js';

export const CUSTOMER_KINDS = ['company', 'person', 'municipality', 'other'];
const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const str = v => { const s = String(v ?? '').trim(); return s || null; };

/** A clean contact list, or a 400 that names the row. */
export function cleanContacts(list) {
  if (!Array.isArray(list)) throw bad('Лицата за контакт трябва да са списък');
  return list.map((c, i) => {
    const x = { name: str(c?.name), position: str(c?.position), phone: str(c?.phone), email: str(c?.email) };
    if (!x.name) {
      if (!x.position && !x.phone && !x.email) return null;   // an empty row the form left behind
      throw bad(`Лице за контакт ${i + 1}: липсва име`);
    }
    if (x.email && !EMAIL.test(x.email)) throw bad(`Лице за контакт ${i + 1}: невалиден имейл`);
    return x;
  }).filter(Boolean);
}

/** The flat fields that mirror the first contact. */
export const mirrorOf = list => ({ contact_person: list[0]?.name ?? null, phone: list[0]?.phone ?? null, email: list[0]?.email ?? null });

export function saveContacts(db, customerId, list) {
  db.prepare('DELETE FROM customer_contacts WHERE customer_id = ?').run(customerId);
  const ins = db.prepare('INSERT INTO customer_contacts(customer_id, sort, name, position, phone, email) VALUES (?,?,?,?,?,?)');
  list.forEach((c, i) => ins.run(customerId, i + 1, c.name, c.position, c.phone, c.email));
}

export const contactsOf = (db, customerId) =>
  db.prepare('SELECT id, name, position, phone, email FROM customer_contacts WHERE customer_id = ? ORDER BY sort, id').all(customerId).map(r => ({ ...r }));

/** Customer rows with their contacts (one query for the whole list). */
export function withContacts(db, rows) {
  if (!rows.length) return rows;
  const by = new Map();
  for (const r of db.prepare(`SELECT customer_id, id, name, position, phone, email FROM customer_contacts WHERE customer_id IN (${rows.map(() => '?').join(',')}) ORDER BY sort, id`).all(...rows.map(r => r.id))) {
    const { customer_id, ...c } = r;
    if (!by.has(customer_id)) by.set(customer_id, []);
    by.get(customer_id).push(c);
  }
  return rows.map(r => ({ ...r, contacts: by.get(r.id) || [] }));
}

/** Clients saved before the contact list: their one flat contact becomes the first contact, once (a client with any contact row is left alone). */
export function backfillContacts(db) {
  db.prepare(`INSERT INTO customer_contacts(customer_id, sort, name, position, phone, email)
    SELECT c.id, 1, COALESCE(NULLIF(TRIM(c.contact_person), ''), c.name), NULL, NULLIF(TRIM(c.phone), ''), NULLIF(TRIM(c.email), '') FROM customers c
    WHERE NOT EXISTS (SELECT 1 FROM customer_contacts x WHERE x.customer_id = c.id)
      AND (NULLIF(TRIM(c.contact_person), '') IS NOT NULL OR NULLIF(TRIM(c.phone), '') IS NOT NULL OR NULLIF(TRIM(c.email), '') IS NOT NULL)`).run();
}

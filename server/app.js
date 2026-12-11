// HTTP application: session auth, permission checks, shared helpers. Route groups live in routes_*.js.
import express from 'express';
import path from 'node:path';
import fs from 'node:fs';
const parseCookie = header => Object.fromEntries(String(header).split(';').map(p => p.trim().split('=')).filter(p => p[0] && p.length > 1).map(([k, ...v]) => [k, decodeURIComponent(v.join('='))]));
import { tx, nextCode } from './db.js';
import { bootstrap, HttpError, bad, hashPassword, verifyPassword, createSession, userFromToken, need, needAdmin, audit, record, updateRow, reindex, ROLES, RESOURCES } from './core.js';
import { ensureWorkingDaysUnsigned } from './domain.js';
import { calendarDay, isWorkday as calendarWorkday } from './calc.js';
import { registerEditor } from './editors.js';
import { CUSTOMER_KINDS, cleanContacts, mirrorOf, saveContacts, contactsOf, withContacts } from './contacts.js';

export const pick = (o, keys) => Object.fromEntries(keys.filter(k => o[k] !== undefined).map(k => [k, o[k] === '' ? null : o[k]]));
export const reqStr = (v, label) => { if (typeof v !== 'string' || !v.trim()) throw bad(`Полето „${label}“ е задължително`); return v.trim(); };
/** The one date gate for request input: YYYY-MM-DD that exists in the calendar (calc.js calendarDay — 2026-02-31 does not,
 *  although Date.parse accepts it). Empty: null when optional. Every route takes its dates through here. */
export const reqDate = (v, label, { required = true } = {}) => {
  if (v == null || v === '') { if (required) throw bad(`Полето „${label}“ е задължително`); return null; }
  const s = String(v);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) throw bad(`Невалидна дата за „${label}“`);
  if (!calendarDay(s)) throw bad(`Такава дата няма в календара: „${label}“`);
  return s;
};
export const num = (v, label, { min = 0 } = {}) => { const n = Number(v); if (v === null || v === '' || !Number.isFinite(n) || n < min) throw bad(`Невалидна стойност за „${label}“`); return n; };
// ---- the one type gate for request input: a number field takes a number, a yes/no field yes or no, a link an id that exists.
// A wrong value is refused with a 400 naming the field — never stored as text, never swapped for a default, never left to a 500.
/** Yes/no: true/false, 1/0, '1'/'0' — nothing else (a text "0" is no, never yes). */
export const bool = (v, label) => {
  if (v === true || v === 1 || v === '1') return 1;
  if (v === false || v === 0 || v === '0') return 0;
  throw bad(`Невалидна стойност за „${label}“ (да или не)`);
};
const blank = v => v == null || (typeof v === 'string' && !v.trim());
/** A number typed as a number or as digits; true/false, objects and blanks are not numbers. */
const strictNum = (v, label, opts) => { if (typeof v !== 'number' && typeof v !== 'string') throw bad(`Невалидна стойност за „${label}“`); return num(typeof v === 'string' ? v.trim() : v, label, opts); };
/** A whole number in [min, max]. */
export const int = (v, label, { min = 0, max = Infinity } = {}) => {
  const n = strictNum(v, label, { min });
  if (!Number.isInteger(n)) throw bad(`„${label}“ е цяло число`);
  if (n > max) throw bad(`„${label}“ е най-много ${max}`);
  return n;
};
/** A link to another record: a whole positive id (a number or digits) of a row that exists, optionally narrowed by `where`. Empty: null. */
export const refId = (db, table, v, label, { where = '', args = [] } = {}) => {
  if (blank(v)) return null;
  const n = typeof v === 'number' ? v : typeof v === 'string' && /^\s*\d+\s*$/.test(v) ? Number(v) : NaN;
  if (!Number.isInteger(n) || n < 1 || !db.prepare(`SELECT 1 FROM ${table} WHERE id = ?${where ? ` AND ${where}` : ''}`).get(n, ...args)) throw bad(`Няма такъв запис за „${label}“`);
  return n;
};
/** Typed fields of a picked body, checked in place: [key, label, kind, opts]. kind: num | int | bool, with '?' when empty is allowed (stored as null).
 *  Only keys present are checked; a required field sent empty is refused, not left to the NOT NULL constraint. */
export const typed = (f, spec) => {
  for (const [k, label, kind, opts = {}] of spec) {
    if (f[k] === undefined) continue;
    const optional = kind.endsWith('?'), base = optional ? kind.slice(0, -1) : kind;
    if (blank(f[k])) { if (optional) { f[k] = null; continue; } throw bad(`Полето „${label}“ е задължително`); }
    f[k] = base === 'bool' ? bool(f[k], label) : base === 'int' ? int(f[k], label, opts) : strictNum(f[k], label, opts);
  }
  return f;
};
/** Settings that hold a number: a cleared or non-numeric value is refused (a cleared VAT used to read as 0%). */
export const NUM_SETTINGS = { vat_pct: 'ДДС %', overhead_pct: 'Режийни % (оферти)', profit_pct: 'Печалба % (оферти)', corporate_tax_pct: 'Корпоративен данък %',
  exceptional_expense_limit: 'Праг за извънреден разход', extra_work_limit: 'Праг за допълнителни работи', overconsumption_tolerance_pct: 'Допуск за преразход на материали %',
  indirect_per_manday: 'Непреки разходи на човекоден', weather_rain_mm: 'Време: валеж (мм)', weather_wind_ms: 'Време: вятър (м/с)', weather_min_temp: 'Време: минимум (°C)',
  weather_refresh_hours: 'Време: обновяване (часа)' };
/** Wrap a synchronous handler: returned value becomes JSON, thrown errors go to the error middleware. */
/** Letter put after the offer number to show who prepared it (G, S, P, T ...). */
export const offerLetter = v => { const s = String(v ?? '').trim().toUpperCase(); if (!s) return null; if (!/^[A-ZА-Я]{1,3}$/u.test(s)) throw bad('Буквата за оферти е от 1 до 3 букви'); return s; };
export const h = fn => (req, res, next) => { try { const r = fn(req, res); if (r !== undefined && !res.headersSent) res.json(r); } catch (e) { next(e); } };

/** The proxy header is believed only when the connection comes from this machine (the tunnel); anyone else is who they connect as. */
export const resolveClientIp = (headers, remote) => (/^(::1|(::ffff:)?127\.)/.test(remote || '') && headers['cf-connecting-ip']) ? String(headers['cf-connecting-ip']) : String(remote || 'unknown');

export function createApp(db, routeModules = []) {
  bootstrap(db);
  ensureWorkingDaysUnsigned(db);   // decision 19: once, with the contract text re-stated (domain.js)
  const app = express();
  app.disable('x-powered-by');
  // ---- internet exposure hardening
  const viaPublicTunnel = req => !!(req.headers['cf-connecting-ip'] || req.headers['cdn-loop'] || req.headers['cf-ray']);
  const clientIp = req => resolveClientIp(req.headers, req.socket.remoteAddress);
  app.use((req, res, next) => { res.setHeader('X-Content-Type-Options', 'nosniff'); res.setHeader('Referrer-Policy', 'same-origin');
    if (viaPublicTunnel(req)) { res.setHeader('Strict-Transport-Security', 'max-age=31536000'); res.setHeader('X-Robots-Tag', 'noindex, nofollow'); } next(); });
  // password guessing: 5 wrong attempts per user+address, 20 per address, 20 per user from any address within 15 minutes lock that key for 15 minutes
  const WINDOW = 15 * 60 * 1000, fails = new Map();
  const failKeys = (req, username) => [[`u:${String(username).toLowerCase()}|${clientIp(req)}`, 5], [`ip:${clientIp(req)}`, 20], [`any:${String(username).toLowerCase()}`, 20]];
  const lockedFor = (req, username) => { const now = Date.now(); let wait = 0;
    for (const [k, max] of failKeys(req, username)) { const f = fails.get(k); if (f && now - f.first > WINDOW) fails.delete(k); else if (f && f.count >= max) wait = Math.max(wait, f.first + WINDOW - now); }
    return wait; };
  const noteFail = (req, username) => { const now = Date.now(); for (const [k] of failKeys(req, username)) { const f = fails.get(k); if (!f || now - f.first > WINDOW) fails.set(k, { first: now, count: 1 }); else f.count++; }
    if (fails.size > 5000) for (const [k, f] of fails) if (now - f.first > WINDOW) fails.delete(k); };
  app.locals.loginFails = fails;
  app.use(express.json({ limit: '2mb' }));
  app.locals.db = db;

  app.use('/api', (req, _res, next) => { req.user = userFromToken(db, parseCookie(req.headers.cookie || '').synchro_sid); next(); });
  const setCookie = (res, token) => res.setHeader('Set-Cookie', `synchro_sid=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${token ? 14 * 86400 : 0}${res.req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : ''}`);

  app.get('/api/auth/state', h(req => ({ needs_setup: !db.prepare('SELECT 1 FROM users LIMIT 1').get(), user: req.user,
    departments: db.prepare('SELECT * FROM departments').all(), // before login only what the sign-in page shows; rates and numbering are business data
    settings: req.user ? { ...Object.fromEntries(db.prepare('SELECT key, value FROM settings').all().map(s => [s.key, s.value])),
      offer_last_number: String(db.prepare("SELECT value FROM counters WHERE name = 'OFFER'").get()?.value ?? 0) }
      : { company_name: db.prepare("SELECT value FROM settings WHERE key = 'company_name'").get()?.value ?? '' } })));
  app.post('/api/auth/setup', h((req, res) => tx(db, () => {
    if (db.prepare('SELECT 1 FROM users LIMIT 1').get()) throw new HttpError(403, 'Системата вече е настроена');
    // the first administrator can only be created from the private address, never through the public internet link
    if (viaPublicTunnel(req)) throw new HttpError(403, 'Първоначалната настройка не е достъпна през публичния адрес.');
    const b = req.body || {};
    if (String(b.password || '').length < 8) throw bad('Паролата трябва да е поне 8 символа');
    const id = Number(db.prepare("INSERT INTO users(username, full_name, department, role, pass_hash) VALUES (?,?, 'management', 'admin', ?)")
      .run(reqStr(b.username, 'Потребителско име'), reqStr(b.full_name, 'Име'), hashPassword(b.password)).lastInsertRowid);
    if (b.company_name) db.prepare("UPDATE settings SET value = ? WHERE key = 'company_name'").run(String(b.company_name));
    audit(db, { id }, { entity_type: 'user', entity_id: id, action: 'setup_admin', module: 'settings' });
    setCookie(res, createSession(db, id));
    return { ok: true };
  })));
  app.post('/api/auth/login', h((req, res) => {
    const username = String(req.body?.username || '');
    const wait = lockedFor(req, username);
    if (wait > 0) throw new HttpError(429, `Твърде много неуспешни опити. Опитайте отново след ${Math.ceil(wait / 60000)} мин.`);
    const u = db.prepare('SELECT * FROM users WHERE username = ? AND active = 1').get(username);
    if (!u || !verifyPassword(String(req.body?.password || ''), u.pass_hash)) {
      noteFail(req, username);
      audit(db, null, { entity_type: 'login', action: 'failed', after: { username, ip: clientIp(req) }, module: 'auth' });
      throw new HttpError(401, 'Грешно потребителско име или парола');
    }
    fails.delete(`u:${username.toLowerCase()}|${clientIp(req)}`); fails.delete(`any:${username.toLowerCase()}`);
    setCookie(res, createSession(db, u.id));
    return { ok: true };
  }));
  app.post('/api/auth/logout', h((req, res) => { db.prepare('DELETE FROM sessions WHERE token = ?').run(parseCookie(req.headers.cookie || '').synchro_sid || ''); setCookie(res, ''); return { ok: true }; }));
  app.use('/api', (req, _res, next) => req.user ? next() : next(new HttpError(401, 'Необходим е вход')));

  // ---- users, permissions, settings
  app.get('/api/users', h(() => db.prepare('SELECT id, username, full_name, department, role, phone, email, offer_letter, office, active, row_version FROM users ORDER BY full_name').all()));
  app.post('/api/users', h(req => tx(db, () => {
    needAdmin(req.user);
    const b = req.body || {};
    if (!ROLES[b.role]) throw bad('Невалидна роля');
    if (String(b.password || '').length < 8) throw bad('Паролата трябва да е поне 8 символа');
    if (db.prepare('SELECT 1 FROM users WHERE username = ?').get(reqStr(b.username, 'Потребителско име'))) throw bad('Потребителското име е заето');
    const id = Number(db.prepare('INSERT INTO users(username, full_name, department, role, phone, email, offer_letter, office, pass_hash) VALUES (?,?,?,?,?,?,?,?,?)')
      .run(b.username.trim(), reqStr(b.full_name, 'Име'), ROLES[b.role], b.role, b.phone || null, b.email || null, offerLetter(b.offer_letter), b.office || null, hashPassword(b.password)).lastInsertRowid);
    record(db, req.user, { type: 'user.created', entity_type: 'user', entity_id: id, action: 'create', after: { username: b.username, role: b.role }, module: 'settings' });
    return { id };
  })));
  app.patch('/api/users/:id', h(req => tx(db, () => {
    needAdmin(req.user);
    const b = req.body || {}, id = Number(req.params.id);
    const before = db.prepare('SELECT username, full_name, role, department, active, phone, email FROM users WHERE id = ?').get(id);
    if (!before) throw new HttpError(404, 'Няма такъв потребител');
    const f = pick(b, ['full_name', 'phone', 'email', 'office']);
    if (b.offer_letter !== undefined) f.offer_letter = offerLetter(b.offer_letter);
    if (b.role !== undefined) { if (!ROLES[b.role]) throw bad('Невалидна роля'); f.role = b.role; f.department = ROLES[b.role]; }
    const lastAdmin = before.role === 'admin' && before.active && db.prepare("SELECT COUNT(*) n FROM users WHERE role = 'admin' AND active = 1").get().n <= 1;
    if (lastAdmin && ((b.role !== undefined && b.role !== 'admin') || b.active === false || b.active === 0)) throw bad('Не може да премахнете последния администратор');
    if (b.active !== undefined) { f.active = b.active ? 1 : 0; if (!f.active) db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id); }
    if (b.password) { if (String(b.password).length < 8) throw bad('Паролата трябва да е поне 8 символа'); f.pass_hash = hashPassword(b.password);
      // a changed password ends every other session of that user; the device making the change stays in
      db.prepare('DELETE FROM sessions WHERE user_id = ? AND token != ?').run(id, parseCookie(req.headers.cookie || '').synchro_sid || ''); }
    updateRow(db, 'users', id, f, b.row_version);
    record(db, req.user, { type: 'user.updated', entity_type: 'user', entity_id: id, action: 'update', before, after: { ...f, pass_hash: f.pass_hash ? '(changed)' : undefined }, module: 'settings' });
    return { ok: true };
  })));
  // per-user module visibility: admin sets explicit allow/deny per resource; NULL inherits the role
  app.get('/api/users/:id/overrides', h(req => { needAdmin(req.user); return db.prepare('SELECT * FROM user_overrides WHERE user_id = ?').all(Number(req.params.id)); }));
  app.put('/api/users/:id/overrides', h(req => tx(db, () => {
    needAdmin(req.user);
    const id = Number(req.params.id);
    const target = db.prepare('SELECT role FROM users WHERE id = ?').get(id);
    if (!target) throw new HttpError(404, 'Няма такъв потребител');
    if (target.role === 'admin') throw bad('Ограничения не могат да се задават на администратор');
    db.prepare('DELETE FROM user_overrides WHERE user_id = ?').run(id);
    const ins = db.prepare('INSERT INTO user_overrides(user_id, resource, can_read, can_write, can_approve) VALUES (?,?,?,?,?)');
    for (const r of req.body?.rows || []) {
      if (!RESOURCES.includes(String(r.resource))) throw bad(`Невалиден модул: ${r.resource}`);
      ins.run(id, String(r.resource), r.can_read == null ? null : +!!r.can_read, r.can_write == null ? null : +!!r.can_write, r.can_approve == null ? null : +!!r.can_approve);
    }
    record(db, req.user, { type: 'user.overrides_changed', entity_type: 'user', entity_id: id, action: 'overrides', after: req.body?.rows, module: 'settings' });
    return { ok: true };
  })));
  app.get('/api/permissions', h(req => { needAdmin(req.user); return { roles: Object.keys(ROLES), resources: RESOURCES, rows: db.prepare('SELECT * FROM role_permissions').all() }; }));
  app.put('/api/permissions', h(req => tx(db, () => {
    needAdmin(req.user);
    const up = db.prepare('UPDATE role_permissions SET can_read = ?, can_write = ?, can_approve = ? WHERE role = ? AND resource = ?');
    for (const r of req.body?.rows || []) { if (r.role === 'admin') continue; up.run(+!!r.can_read, +!!r.can_write, +!!r.can_approve, String(r.role), String(r.resource)); }
    record(db, req.user, { type: 'permissions.changed', entity_type: 'permissions', action: 'update', after: req.body?.rows, module: 'settings' });
    return { ok: true };
  })));
  // 2.4: decree days (Решения на МС) — a day off added on a weekday, or a weekend made a working day. The engine reads this
  // table on every term (calc.workCalendar), so a decision moves every working-day term at once; nothing stored is rewritten.
  app.get('/api/holiday-adjustments', h(req => { need(req.user, 'settings');
    return db.prepare('SELECT h.*, u.full_name AS created_by_name FROM holiday_adjustments h LEFT JOIN users u ON u.id = h.created_by ORDER BY h.day').all(); }));
  app.post('/api/holiday-adjustments', h(req => tx(db, () => {
    need(req.user, 'settings', 'write');
    const b = req.body || {}, day = reqDate(b.day, 'Ден'), name = String(b.name || '').trim();
    if (!['rest', 'work'].includes(b.kind)) throw bad('Видът е почивен или работен ден');
    if (!name) throw bad('Въведете решението (напр. РМС № …/година)');
    const plain = calendarWorkday(day);
    if (b.kind === 'rest' && !plain) throw bad('Денят и без това е почивен');
    if (b.kind === 'work' && plain) throw bad('Денят и без това е работен');
    if (db.prepare('SELECT 1 FROM holiday_adjustments WHERE day = ?').get(day)) throw bad('За този ден вече има решение — махнете го и въведете новото');
    db.prepare('INSERT INTO holiday_adjustments(day, kind, name, created_by) VALUES (?,?,?,?)').run(day, b.kind, name, req.user.id);
    record(db, req.user, { type: 'holiday.changed', entity_type: 'holiday', action: 'create', after: { day, kind: b.kind, name }, module: 'settings' });
    return db.prepare('SELECT * FROM holiday_adjustments WHERE day = ?').get(day);
  })));
  app.delete('/api/holiday-adjustments/:day', h(req => tx(db, () => {
    need(req.user, 'settings', 'write');
    const row = db.prepare('SELECT * FROM holiday_adjustments WHERE day = ?').get(String(req.params.day));
    if (!row) throw new HttpError(404, 'Няма решение за този ден');
    db.prepare('DELETE FROM holiday_adjustments WHERE day = ?').run(row.day);
    record(db, req.user, { type: 'holiday.changed', entity_type: 'holiday', action: 'delete', before: row, module: 'settings' });
    return { ok: true };
  })));
  app.put('/api/settings', h(req => tx(db, () => {
    needAdmin(req.user);
    const up = db.prepare('INSERT INTO settings(key, value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
    const body = { ...(req.body || {}) };
    if (body.offer_next_number !== undefined && body.offer_next_number !== '') {
      const n = Math.round(num(body.offer_next_number, 'Следващ номер на оферта', { min: 1 }));
      const cur = db.prepare("SELECT value FROM counters WHERE name = 'OFFER'").get()?.value ?? 0;
      if (n <= cur) throw bad(`Следващият номер трябва да е по-голям от последния издаден (${cur})`);
      db.prepare("INSERT INTO counters(name, value) VALUES ('OFFER', ?) ON CONFLICT(name) DO UPDATE SET value = excluded.value").run(n - 1);
    }
    delete body.offer_next_number;
    for (const [k, label] of Object.entries(NUM_SETTINGS)) if (body[k] !== undefined) body[k] = String(strictNum(blank(body[k]) ? '' : body[k], `${label}` + ` (${k})`, { min: -Infinity }));
    for (const [k, v] of Object.entries(body)) up.run(k, String(v));
    record(db, req.user, { type: 'settings.changed', entity_type: 'settings', action: 'update', after: req.body, module: 'settings' });
    return { ok: true };
  })));

  // ---- generic catalogue CRUD (customers, products, СМР types)
  // `prepare(f, body)` checks and completes the fields before a write; `after(id, body)` writes what lives in other tables;
  // `view(rows)` adds what the screens read with the row (customers: their contacts)
  function crud(route, table, resource, kind, cols, required, codePrefix, { codeEditable = false, types = [], prepare = () => {}, after: afterWrite = () => ({}), view = rows => rows } = {}) {
    const text = r => [r.contact_person, r.address, r.description, r.email, r.phone, r.vat_no].filter(Boolean).join(' ');
    const one = id => view([db.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(id)])[0];
    app.get(`/api/${route}`, h(req => { need(req.user, resource); return view(db.prepare(`SELECT * FROM ${table} ORDER BY id DESC`).all()); }));
    app.post(`/api/${route}`, h(req => tx(db, () => {
      need(req.user, resource, 'write');
      const f = typed(pick(req.body || {}, cols), types);
      prepare(f, req.body || {});
      for (const [k, label] of required) reqStr(String(f[k] ?? ''), label);
      if (codePrefix) f.code = nextCode(db, codePrefix);
      else if (db.prepare(`SELECT 1 FROM ${table} WHERE code = ?`).get(f.code)) throw bad(`Код ${f.code} вече съществува`);
      if (table === 'customers') f.created_by = req.user.id;
      const keys = Object.keys(f);
      const id = Number(db.prepare(`INSERT INTO ${table}(${keys.join(',')}) VALUES (${keys.map(() => '?').join(',')})`).run(...keys.map(k => f[k])).lastInsertRowid);
      reindex(db, kind, id, f.code, f.name, text(f));
      record(db, req.user, { type: `${kind}.created`, entity_type: kind, entity_id: id, action: 'create', after: { ...f, ...afterWrite(id, req.body || {}) }, module: resource });
      return one(id);
    })));
    // one write path (server/editors.js): this route and an approved change request both edit the record through edit()
    const edit = (user, rawId, body) => {
      const id = Number(rawId), before = db.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(id);
      if (!before) throw new HttpError(404, 'Записът не е намерен');
      const f = typed(pick(body || {}, cols.filter(c => c !== 'code')), types);
      prepare(f, body || {});
      // Тъмния 3 т.12: the code is a label — every link is by id, so a new code shows everywhere; documents keep their own copy
      if (codeEditable && body?.code !== undefined && String(body.code).trim() !== before.code) {
        f.code = reqStr(String(body.code), 'Код');
        if (db.prepare(`SELECT 1 FROM ${table} WHERE code = ? AND id != ?`).get(f.code, id)) throw bad(`Код ${f.code} вече съществува`);
      }
      const beforeExtra = afterWrite.before?.(id) || {};
      updateRow(db, table, id, f, body?.row_version);
      const extra = afterWrite(id, body || {});
      const after = db.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(id);
      reindex(db, kind, id, after.code, after.name, text(after));
      record(db, user, { type: `${kind}.updated`, entity_type: kind, entity_id: id, action: 'update', before: { ...before, ...beforeExtra }, after: { ...after, ...extra }, module: resource });
      return one(id);
    };
    registerEditor(db, kind, codeEditable ? cols : cols.filter(c => c !== 'code'), edit);
    app.patch(`/api/${route}/:id`, h(req => tx(db, () => {
      need(req.user, resource, 'write');
      return edit(req.user, req.params.id, req.body);
    })));
  }
  // ТЪмния 7 т.9: four kinds of client; a list of contacts with positions, the first one mirrored into the flat fields
  const contactText = list => list.map(c => [c.name, c.position, c.phone, c.email].filter(Boolean).join(', ')).join('; ') || null;
  const customerContacts = Object.assign((id, body) => {
    if (!Array.isArray(body.contacts)) return {};
    const list = cleanContacts(body.contacts);
    saveContacts(db, id, list);
    return { contacts: contactText(list) };
  }, { before: id => ({ contacts: contactText(contactsOf(db, id)) }) });
  crud('customers', 'customers', 'customers', 'customer', ['name', 'kind', 'vat_no', 'contact_person', 'phone', 'email', 'address', 'notes'], [['name', 'Име']], 'CUS', {
    prepare: (f, body) => {
      if (f.kind !== undefined && !CUSTOMER_KINDS.includes(f.kind)) throw bad('Невалиден вид клиент — фирма, физическо лице, община или друго');
      if (Array.isArray(body.contacts)) Object.assign(f, mirrorOf(cleanContacts(body.contacts)));
    },
    after: customerContacts, view: rows => withContacts(db, rows) });
  crud('products', 'products', 'catalog', 'product', ['code', 'name', 'kind', 'unit', 'unit_cost', 'unit_price', 'description', 'min_stock', 'pallet_qty', 'active',
    'supplier', 'supplier_id', 'origin_city', 'origin_country', 'origin_address'], [['code', 'Код'], ['name', 'Име'], ['unit', 'Мярка']], undefined, { codeEditable: true,
    // decision 14/15 (11.12.2026): the producer is a row of the supplier register; its name is written from the register,
    // so a product, its КС lines and the orders name the same supplier (a name that is not in the register is refused)
    prepare: (f, body) => {
      const pickSupplier = s => { if (!s) throw bad('Няма такъв доставчик в регистъра — добавете го с „+ Нов доставчик“'); f.supplier_id = s.id; f.supplier = s.name; };
      const id = body.supplier_id, text = typeof body.supplier === 'string' ? body.supplier.trim() : '';
      if (id != null && id !== '') pickSupplier(db.prepare('SELECT * FROM suppliers WHERE id = ? AND active = 1').get(Number(id)));
      else if (text) pickSupplier(db.prepare('SELECT * FROM suppliers WHERE name = ? COLLATE NOCASE AND active = 1').get(text));
      else if (id !== undefined || body.supplier !== undefined) { f.supplier_id = null; f.supplier = null; }
    },
    types: [['unit_cost', 'Себестойност', 'num'], ['unit_price', 'Цена', 'num'], ['min_stock', 'Мин. наличност', 'num'], ['pallet_qty', 'Количество на палет', 'num?'], ['active', 'Активен', 'bool']] });
  crud('smr-types', 'smr_types', 'catalog', 'smr', ['code', 'name', 'unit', 'labour_norm_h', 'description', 'active'], [['code', 'Код'], ['name', 'Име'], ['unit', 'Мярка']], undefined,
    { types: [['labour_norm_h', 'Труд, ч./ед.', 'num'], ['active', 'Активен', 'bool']] });
  app.get('/api/smr-types/:id/recipe', h(req => { need(req.user, 'catalog');
    return db.prepare('SELECT r.*, p.code, p.name, p.unit, p.unit_cost FROM recipe_items r JOIN products p ON p.id = r.product_id WHERE r.smr_type_id = ?').all(req.params.id); }));
  app.put('/api/smr-types/:id/recipe', h(req => tx(db, () => {
    need(req.user, 'catalog', 'write');
    const id = Number(req.params.id), before = db.prepare('SELECT product_id, norm_per_unit, waste_pct FROM recipe_items WHERE smr_type_id = ?').all(id);
    db.prepare('DELETE FROM recipe_items WHERE smr_type_id = ?').run(id);
    const ins = db.prepare('INSERT INTO recipe_items(smr_type_id, product_id, norm_per_unit, waste_pct) VALUES (?,?,?,?)');
    for (const r of req.body?.items || []) ins.run(id, num(r.product_id, 'Материал', { min: 1 }), num(r.norm_per_unit, 'Норма', { min: 0.000001 }), num(r.waste_pct ?? 0, 'Фира'));
    record(db, req.user, { type: 'smr.recipe_changed', entity_type: 'recipe', entity_id: id, action: 'replace', before, after: req.body?.items, module: 'catalog' });
    return { ok: true };
  })));

  for (const mount of routeModules) mount(app, db);

  const dist = path.resolve(process.cwd(), 'web', 'dist');
  app.use('/api', (_req, _res, next) => next(new HttpError(404, 'Няма такъв адрес')));
  if (fs.existsSync(dist)) {
    app.use(express.static(dist, { index: false, maxAge: '1h' }));
    app.get('*', (_req, res) => res.sendFile(path.join(dist, 'index.html')));
  }
  app.use((err, _req, res, _next) => {
    if (err.code === 'LIMIT_FILE_SIZE') err = new HttpError(413, 'Файлът е твърде голям — максимумът е 25 MB');
    const status = err.status || (err.type === 'entity.parse.failed' ? 400 : 500);
    if (status === 500) console.error(err);
    res.status(status).json({ error: status === 500 ? 'Вътрешна грешка. Опитайте отново.' : err.message, ...(err.extra || {}) });
  });
  return app;
}
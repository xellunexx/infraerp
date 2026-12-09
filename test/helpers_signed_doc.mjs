import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { start, seedOffer } from './helpers.mjs';

export { start };
export const FIXTURE_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'signdoc');
export const fixture = name => fs.readFileSync(path.join(FIXTURE_DIR, name));

export async function contractCase(t, { advancePct = 0 } = {}) {
  const a = t.admin, s = await seedOffer(t);
  await a.post(`/api/offers/${s.offer.id}/confirm`); t.sync();
  const pid = t.db.prepare('SELECT MAX(id) i FROM projects').get().i;
  await a.patch(`/api/projects/${pid}/contract`, { days_unit: 'working', subject_kind: 'supply_install', prod_delivery_days: 20, internal_prod_days: 17, install_days: 19, final_payment_days: 14 });
  await a.post(`/api/projects/${pid}/contract/submit`, { advance_pct: advancePct });
  await a.post(`/api/projects/${pid}/contract/approve`);
  const cid = t.db.prepare('SELECT id FROM contracts WHERE project_id = ?').get(pid).id;
  return { pid, cid };
}

export async function uploadFile(t, pid, name, buf, mime, fields = {}) {
  const fd = new FormData();
  fd.append('file', new Blob([buf], { type: mime }), name);
  for (const [k, v] of Object.entries(fields)) fd.append(k, String(v));
  const login = await fetch(t.base + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: 'password123' }) });
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const r = await fetch(t.base + `/api/projects/${pid}/documents`, { method: 'POST', headers: { cookie }, body: fd });
  return { status: r.status, data: await r.json() };
}

export async function uploadVersion(t, docId, name, buf, mime) {
  const fd = new FormData();
  fd.append('file', new Blob([buf], { type: mime }), name);
  const login = await fetch(t.base + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: 'password123' }) });
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const r = await fetch(t.base + `/api/documents/${docId}/versions`, { method: 'POST', headers: { cookie }, body: fd });
  return { status: r.status, data: await r.json() };
}

export async function uploadContract(t, pid, cid, fixtureName, mime = 'application/pdf', extra = {}) {
  return uploadFile(t, pid, fixtureName, fixture(fixtureName), mime, { title: 'Договор', category: 'contract', section: 'A', entity_type: 'contract', entity_id: cid, ...extra });
}

export async function addSignedContractEvidence(t, pid, cid, date = '2026-11-28') {
  const up = await uploadContract(t, pid, cid, 'contract-text.pdf', 'application/pdf');
  const fact = t.db.prepare("SELECT * FROM document_facts WHERE fact = 'signed_date' ORDER BY id DESC").get();
  const confirm = fact ? await t.admin.post(`/api/document-facts/${fact.id}/confirm`, { bilateral: true, value: date }) : null;
  return { up, fact, confirm };
}

export const signBody = { signed_on: '2026-12-05', install_start: '2026-12-10', install_deadline: '2026-12-30' };
export const GATE_TEXT = 'Срокът по този договор тече от датата на подписване: качете двустранно подписания договор в Секция А и потвърдете датата и подписите на двете страни.';

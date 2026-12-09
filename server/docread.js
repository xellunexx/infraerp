// Server-side reading of signed documents. Every parser is best-effort: an unreadable file is manual work for a person, never an upload failure.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { createRequire } from 'node:module';
import WordExtractor from 'word-extractor';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { createWorker } from 'tesseract.js';
import sharp from 'sharp';

const require = createRequire(import.meta.url);
const XML_ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
function zipEntry(buf, want) {
  if (!Buffer.isBuffer(buf) || buf.length < 22) return null;
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65558); i--) if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) return null;
  const count = buf.readUInt16LE(eocd + 10), cdOff = buf.readUInt32LE(eocd + 16);
  let p = cdOff;
  for (let n = 0; n < count && p + 46 <= buf.length; n++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) break;
    const method = buf.readUInt16LE(p + 10), compSize = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28), extraLen = buf.readUInt16LE(p + 30), commLen = buf.readUInt16LE(p + 32);
    const localOff = buf.readUInt32LE(p + 42), name = buf.toString('utf8', p + 46, p + 46 + nameLen);
    p += 46 + nameLen + extraLen + commLen;
    if (name !== want) continue;
    if (buf.readUInt32LE(localOff) !== 0x04034b50) return null;
    const lNameLen = buf.readUInt16LE(localOff + 26), lExtraLen = buf.readUInt16LE(localOff + 28);
    const dataStart = localOff + 30 + lNameLen + lExtraLen, raw = buf.subarray(dataStart, dataStart + compSize);
    if (method === 0) return Buffer.from(raw);
    if (method === 8) { try { return zlib.inflateRawSync(raw); } catch { return null; } }
    return null;
  }
  return null;
}
function docxText(buf) {
  const xmlBuf = zipEntry(buf, 'word/document.xml');
  if (!xmlBuf) return null;
  return xmlBuf.toString('utf8')
    .replace(/<w:tab\b[^>]*>/g, ' ').replace(/<\/w:p>/g, '\n').replace(/<[^>]+>/g, '')
    .replace(/&(amp|lt|gt|quot|apos);/g, (m, e) => XML_ENT[e]).replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim() || null;
}
const letters = s => (s.match(/\p{L}/gu) || []).length;
async function pdfText(buf, ctl) {
  const loadingTask = getDocument({ data: new Uint8Array(buf), useSystemFonts: true });
  ctl.cleanup = async () => loadingTask.destroy().catch(() => {});
  const pdf = await loadingTask.promise;
  try {
    const parts = [];
    for (let n = 1; n <= Math.min(30, pdf.numPages); n++) {
      const page = await pdf.getPage(n);
      const tc = await page.getTextContent();
      parts.push(tc.items.map(x => x.str).join(' '));
    }
    return { text: parts.join('\n').trim(), pdf, loadingTask };
  } catch { return { text: '', pdf, loadingTask }; }
}
async function normalImage(buf) {
  const img = sharp(buf).rotate().grayscale();
  const meta = await img.metadata();
  if ((meta.width || 0) > 2000) img.resize({ width: 2000 });
  return img.png().toBuffer();
}
function prepareLangDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'synchro-ocr-'));
  for (const code of ['bul', 'eng']) {
    fs.copyFileSync(require.resolve(`@tesseract.js-data/${code}/4.0.0_best_int/${code}.traineddata.gz`), path.join(dir, `${code}.traineddata.gz`));
  }
  return dir;
}
async function cleanupWorkerBox(workerBox) {
  const worker = workerBox.worker;
  workerBox.worker = null;
  if (worker) await worker.terminate().catch(() => {});
  if (workerBox.langDir) {
    const dir = workerBox.langDir;
    workerBox.langDir = null;
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
async function ocr(buf, workerBox) {
  const img = await normalImage(buf);
  if (!workerBox.worker) {
    workerBox.langDir = prepareLangDir();
    workerBox.worker = await createWorker(['bul', 'eng'], 1, { langPath: workerBox.langDir, cacheMethod: 'none', gzip: true, errorHandler: () => {} });
  }
  const r = await workerBox.worker.recognize(img);
  return r.data.text.trim();
}
async function renderOcr(pdf, workerBox) {
  const parts = [];
  for (let n = 1; n <= Math.min(2, pdf.numPages); n++) {
    const page = await pdf.getPage(n);
    const viewport = page.getViewport({ scale: 2.5 });
    const { createCanvas } = require('@napi-rs/canvas');
    const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
    await page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise;
    parts.push(await ocr(canvas.toBuffer('image/png'), workerBox));
  }
  return parts.join('\n').trim();
}
async function readInner(buf, filename, mime, ctl) {
  const lower = String(filename || '').toLowerCase(), type = String(mime || '').toLowerCase();
  if (/\.docx$/.test(lower)) { const text = docxText(buf); return text ? { text, method: 'docx' } : null; }
  if (/\.doc$/.test(lower) || type === 'application/msword') {
    const doc = await new WordExtractor().extract(buf);
    const text = doc.getBody().trim();
    return text ? { text, method: 'doc' } : null;
  }
  if (/\.(jpe?g|png)$/.test(lower) || /^image\/(jpeg|png)$/.test(type)) {
    const box = { worker: null, langDir: null };
    const cleanup = () => cleanupWorkerBox(box);
    ctl.cleanup = cleanup;
    try { const text = await ocr(buf, box); return text ? { text, method: 'ocr' } : null; }
    finally { await cleanup(); }
  }
  if (/\.pdf$/.test(lower) || type === 'application/pdf') {
    const got = await pdfText(buf, ctl), pdf = got.pdf, box = { worker: null, langDir: null };
    ctl.cleanup = async () => {
      await cleanupWorkerBox(box);
      await got.loadingTask.destroy().catch(() => {});
    };
    try {
      if (letters(got.text) >= 40) return { text: got.text, method: 'pdf-text' };
      const text = await renderOcr(pdf, box);
      return text ? { text, method: 'ocr' } : null;
    } finally {
      await ctl.cleanup();
    }
  }
  return null;
}
export async function readDocumentText(buf, filename, mime) {
  const ctl = { cleanup: null, timedOut: false };
  let timer = null;
  const work = readInner(buf, filename, mime, ctl).catch(() => null);
  const timeout = new Promise(resolve => {
    timer = setTimeout(() => {
      ctl.timedOut = true;
      Promise.resolve(ctl.cleanup ? ctl.cleanup() : null).finally(() => resolve(null));
    }, 45000);
  });
  const r = await Promise.race([work, timeout]);
  if (timer) clearTimeout(timer);
  return ctl.timedOut ? null : r;
}

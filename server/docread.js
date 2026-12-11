// Server-side reading of signed documents. Every parser is best-effort: an unreadable file is manual work for a person, never an upload failure.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import { createRequire } from 'node:module';
import WordExtractor from 'word-extractor';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { createWorker } from 'tesseract.js';
import sharp from 'sharp';
export { SOFT_BREAK, ANCHOR } from './docx.js';

const require = createRequire(import.meta.url);
// A .docx is read in a worker thread of its own (server/docx.js), with a cap on its heap and a limit on its time: reading is
// synchronous work, and on the server's own thread nothing stops it — no request is answered while it runs (seventh review
// wf_5f362733, 11.12.2026: nested text boxes held the server for seconds; a run of unclosed tags or a deflate bomb filled its
// heap and killed it). Over the cap or the limit the worker is stopped and the file is read by a person.
// A fixed few workers read at once (DOCX_WORKERS); the reads over them wait in a queue of DOCX_QUEUE, their wait counted in
// their time limit, and a read that finds the queue full is a person's (eighth review wf_3c220bf8: every upload started a
// worker of its own — 20 at once took 5.8 GB and held the server's own thread for 3 s). A worker's place is given back
// only when its thread has ended, so the threads alive never pass DOCX_WORKERS.
const DOCX_HEAP_MB = 256, DOCX_MS = 20000;
const DOCX_WORKERS = Math.max(1, Math.min(4, Math.floor(os.availableParallelism() / 2))), DOCX_QUEUE = 16;
let docxRunning = 0;
const docxWaiting = [];
/** The .docx workers now: running, waiting, and the limits. */
export const docxLoad = () => ({ running: docxRunning, waiting: docxWaiting.length, max: DOCX_WORKERS, queue: DOCX_QUEUE });
function docxRelease() {
  docxRunning--;
  const next = docxWaiting.shift();
  if (next) { docxRunning++; next(); }
}
function docxInWorker(buf, ctl) {
  return new Promise(resolve => {
    let worker = null, timer = null, settled = false;
    const done = text => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      ctl.cleanup = null;
      const k = docxWaiting.indexOf(run);
      if (k >= 0) docxWaiting.splice(k, 1);
      worker?.terminate().catch(() => {});
      resolve(typeof text === 'string' && text ? { text, method: 'docx' } : null);
    };
    function run() {
      if (settled) { docxRelease(); return; }
      try {
        worker = new Worker(new URL('./docx_worker.js', import.meta.url), { workerData: buf,
          resourceLimits: { maxOldGenerationSizeMb: DOCX_HEAP_MB, maxYoungGenerationSizeMb: 32, stackSizeMb: 4 } });
      } catch { docxRelease(); done(null); return; }
      worker.once('exit', docxRelease);   // the place is free when the thread is gone
      worker.once('message', done);
      worker.once('error', () => done(null));
      worker.once('exit', () => done(null));
    }
    timer = setTimeout(() => done(null), DOCX_MS);
    ctl.cleanup = async () => done(null);
    if (docxRunning < DOCX_WORKERS) { docxRunning++; run(); }
    else if (docxWaiting.length < DOCX_QUEUE) docxWaiting.push(run);
    else done(null);
  });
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
  if (/\.docx$/.test(lower)) return docxInWorker(buf, ctl);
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

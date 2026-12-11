// A worker thread that reads one .docx (docread.js starts it, with a cap on its heap and a limit on its time).
import { parentPort, workerData } from 'node:worker_threads';
import { docxText } from './docx.js';

parentPort.postMessage(docxText(Buffer.from(workerData.buffer, workerData.byteOffset, workerData.byteLength)));

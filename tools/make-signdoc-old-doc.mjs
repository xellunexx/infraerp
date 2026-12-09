// Builds test/fixtures/signdoc/contract-old.doc from word-text.txt without Microsoft Word.
// It is a minimal Word 97-2003 binary: an OLE compound file holding a WordDocument stream (FIB + UTF-16 text)
// and a 1Table stream (one-piece text table). Enough for a .doc text reader; not a full Word-authored file.
// Run: node tools/make-signdoc-old-doc.mjs            (optional: <source.txt> <out.doc>)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'test', 'fixtures', 'signdoc');
const src = process.argv[2] || path.join(dir, 'word-text.txt');
const out = process.argv[3] || path.join(dir, 'contract-old.doc');
const text = fs.readFileSync(src, 'utf8').replace(/^﻿/, '').replace(/\r?\n/g, '\r').replace(/\r*$/, '\r');

const SEC = 512, STREAM = 4096, TEXT_AT = 0x400, END = 0xFFFFFFFE, FREE = 0xFFFFFFFF, FATSECT = 0xFFFFFFFD;
const textBuf = Buffer.from(text, 'utf16le');
if (TEXT_AT + textBuf.length > STREAM) throw new Error('text too long for the single-page layout');

// WordDocument stream: File Information Block (nFib 0x00C1, Word 97) and the text at 0x400.
const wd = Buffer.alloc(STREAM);
wd.writeUInt16LE(0xA5EC, 0x00);                    // wIdent
wd.writeUInt16LE(0x00C1, 0x02);                    // nFib
wd.writeUInt16LE(0x0402, 0x06);                    // lid: Bulgarian
wd.writeUInt16LE(0x1200, 0x0A);                    // fExtChar | fWhichTblStm (table stream is 1Table)
wd.writeUInt16LE(0x00BF, 0x0C);                    // nFibBack
wd.writeUInt32LE(TEXT_AT, 0x18);                   // fcMin
wd.writeUInt32LE(TEXT_AT + textBuf.length, 0x1C);  // fcMac
wd.writeUInt16LE(0x000E, 0x20);                    // csw
wd.writeUInt16LE(0x0016, 0x3E);                    // cslw
wd.writeUInt32LE(STREAM, 0x40);                    // cbMac
wd.writeUInt32LE(text.length, 0x4C);               // ccpText (characters, final paragraph mark included)
wd.writeUInt16LE(0x005D, 0x98);                    // cbRgFcLcb
wd.writeUInt32LE(0, 0x01A2);                       // fcClx: offset in 1Table
wd.writeUInt32LE(21, 0x01A6);                      // lcbClx
textBuf.copy(wd, TEXT_AT);

// 1Table stream: Clx with one piece covering the whole text, stored as 16-bit characters.
const tb = Buffer.alloc(STREAM);
tb.writeUInt8(0x02, 0);                            // Pcdt marker
tb.writeUInt32LE(16, 1);                           // PlcPcd size: two CPs + one 8-byte piece descriptor
tb.writeUInt32LE(0, 5);                            // CP start
tb.writeUInt32LE(text.length, 9);                  // CP end
tb.writeUInt16LE(0, 13);                           // piece flags
tb.writeUInt32LE(TEXT_AT, 15);                     // fc: bit 30 clear = 16-bit text at this WordDocument offset
tb.writeUInt16LE(0, 19);                           // prm

// OLE compound file: header, sector 0 = FAT, sector 1 = directory, sectors 2-9 WordDocument, 10-17 1Table.
const head = Buffer.alloc(SEC);
Buffer.from('D0CF11E0A1B11AE1', 'hex').copy(head, 0);
head.writeUInt16LE(0x003E, 0x18); head.writeUInt16LE(0x0003, 0x1A); head.writeUInt16LE(0xFFFE, 0x1C);
head.writeUInt16LE(9, 0x1E); head.writeUInt16LE(6, 0x20);
head.writeUInt32LE(1, 0x2C);                       // FAT sectors
head.writeUInt32LE(1, 0x30);                       // first directory sector
head.writeUInt32LE(4096, 0x38);                    // mini stream cutoff: both streams are regular
head.writeUInt32LE(END, 0x3C); head.writeUInt32LE(0, 0x40);   // no mini FAT
head.writeUInt32LE(END, 0x44); head.writeUInt32LE(0, 0x48);   // no extra DIFAT
for (let i = 0; i < 109; i++) head.writeUInt32LE(i === 0 ? 0 : FREE, 0x4C + i * 4);

const fat = Buffer.alloc(SEC, 0xFF);
fat.writeUInt32LE(FATSECT, 0);
fat.writeUInt32LE(END, 4);
const chain = (first, count) => { for (let i = 0; i < count; i++) fat.writeUInt32LE(i === count - 1 ? END : first + i + 1, (first + i) * 4); };
chain(2, STREAM / SEC); chain(2 + STREAM / SEC, STREAM / SEC);

function entry(name, type, { left = FREE, right = FREE, child = FREE, start = 0, size = 0, clsid = null } = {}) {
  const e = Buffer.alloc(128);
  if (name) { Buffer.from(name, 'utf16le').copy(e, 0); e.writeUInt16LE(name.length * 2 + 2, 64); }
  e.writeUInt8(type, 66); e.writeUInt8(1, 67);
  e.writeUInt32LE(left, 68); e.writeUInt32LE(right, 72); e.writeUInt32LE(child, 76);
  if (clsid) Buffer.from(clsid, 'hex').copy(e, 80);
  e.writeUInt32LE(start, 116); e.writeUInt32LE(size, 120);
  return e;
}
const dirSec = Buffer.concat([
  entry('Root Entry', 5, { child: 1, start: END, clsid: '0609020000000000C000000000000046' }), // Word.Document.8
  entry('WordDocument', 2, { left: 2, start: 2, size: STREAM }),
  entry('1Table', 2, { start: 2 + STREAM / SEC, size: STREAM }),
  entry('', 0),
]);

fs.writeFileSync(out, Buffer.concat([head, fat, dirSec, wd, tb]));
console.log(`wrote ${out} bytes=${fs.statSync(out).size} chars=${text.length}`);

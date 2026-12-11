// The text a .docx shows. Read in a worker thread (docx_worker.js, started by docread.js) — never on the server's own thread.
import zlib from 'node:zlib';

/** A break inside a line that ends no paragraph: a tab in a paragraph, a paragraph or a line break inside a table cell, a
 *  cell or a row of a table inside a cell, a symbol no font of ours names. U+2028 (LINE SEPARATOR) — a space to every reading
 *  of words (\s), never a thousands separator (the annex reader's amounts take spaces only), so the numbers either side of it
 *  stay two. */
export const SOFT_BREAK = String.fromCharCode(0x2028);
/** Where a floating text box with text is anchored: U+2029 (PARAGRAPH SEPARATOR) in the paragraph that holds it — a space to
 *  every reading of words (\s), never a thousands separator. The box's text is read after the body (it floats; its place in
 *  the sentence is unknown), so the annex reader proposes nothing from a line that holds this mark: the box may qualify it
 *  (eighth review wf_3c220bf8: a condition in a box anchored in the term's own paragraph was moved away and the term was
 *  proposed). */
export const ANCHOR = String.fromCharCode(0x2029);
// The most a zip entry may unpack to, and the deepest the elements of a file may nest. Over either the file is no document
// this reader reads — a person reads it (seventh review wf_5f362733, 11.12.2026: a 40 KB file unpacked to gigabytes, a run of
// unclosed tags filled the heap, nested text boxes held the server for seconds). Word's own files stay far below: a 300-page
// document.xml is a few MB, its elements nest a few dozen deep.
export const DOCUMENT_MAX = 32 * 1024 * 1024, STYLES_MAX = 4 * 1024 * 1024, DEPTH_MAX = 512;
const XML_ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
function zipEntry(buf, want, max) {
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
    if (localOff + 30 > buf.length || buf.readUInt32LE(localOff) !== 0x04034b50) return null;
    const lNameLen = buf.readUInt16LE(localOff + 26), lExtraLen = buf.readUInt16LE(localOff + 28);
    const dataStart = localOff + 30 + lNameLen + lExtraLen, raw = buf.subarray(dataStart, dataStart + compSize);
    if (method === 0) return raw.length <= max ? Buffer.from(raw) : null;
    if (method === 8) { try { return zlib.inflateRawSync(raw, { maxOutputLength: max }); } catch { return null; } }   // over the cap: none
    return null;
  }
  return null;
}
// The text of a .docx is the text the document shows (fifth review wf_33b7c541, 10.12.2026: every character between tags was
// read — a tracked deletion „20“ glued to the inserted „25“ as 2025, a hidden digit, a field's code „# ##0,00 €“, a picture's
// position „-12700“ glued to „25 работни дни“, a text box twice). Only a run's text (<w:t>) is text, and not inside a tracked
// deletion or a moved-away text (<w:del>, <w:moveFrom>), not in a hidden run, not in the old copy of a drawing (<mc:Fallback>);
// a paragraph whose mark is deleted, moved away or hidden runs on into the next, as the document reads — that paragraph's own
// mark only (sixth review wf_7e15bec2: a text box inside took the outer paragraph's deleted mark and glued „Позиция 3“ to
// „120,00 евро“) — and never into a table: a table starts a line (seventh review: „Срокове за изпълнение“ glued to „Монтаж“).
// A run is hidden by its own <w:vanish/> or by its styles (sixth review: a style's „Hidden“ was read and proposed): the
// paragraph's style and the run's character style, each through the styles it is based on (word/styles.xml); direct
// formatting wins, and two style levels that both hide cancel — vanish is a toggle property (ECMA-376 §17.7.3). Styles that
// cannot be read hide nothing. A symbol (<w:sym>) is its character (below).
// Every Word element that stands between two pieces of text stays a boundary — none glues them (fourth review wf_f6f757a2):
// a paragraph, a line break and a table row end a line; a table cell is „\t“ — so the annex reader (routes_brigade.js) sees
// a row „Монтаж | 25 работни дни“ as a row; a tab in a paragraph, the paragraphs and line breaks inside a cell and a table
// inside a cell are a SOFT_BREAK — no row, no glue (fifth review: a tab made a paragraph a table row; a space between a
// cell's paragraphs glued „Позиция 3“ to „120,00 евро“). The text's columns are the table's grid: a cell merged over N
// columns (<w:gridSpan>) stands in N, an empty last cell is a cell (eighth review wf_3c220bf8: a title over „№“ and
// „Дейност“ moved every column after it, and the extension column was read as the term's).
// A floating text box is a story of its own, as Word keeps it: each box's text is read after the body, a line of its own —
// never between a sentence and the words that go on from it (seventh review: a box anchored in a paragraph stood between
// „Срокът за монтаж се удължава до 40 работни дни“ and „– при неблагоприятни … условия“, and the term was proposed with no
// condition) — and the paragraph it is anchored in carries the ANCHOR mark. No blank line is put between the stories (eighth
// review: boxes laid out one under the other were set off by a gap no reader sees, and a condition in the next box no longer
// ran on) — but a table in one story is never more rows of a table in the story before it (ninth check). An inline box (<wp:inline>) is part of its line, as Word shows it: its text is read in place, a SOFT_BREAK either
// side (eighth review: „на [25] работни дни“ lost its count). Read in one pass, linear in the file: a tag's name never gives its letters back to
// its attributes, a closing tag that was never opened costs nothing (sixth review: a 1 KB file held the server for 12–100 s),
// an element closed only by its parent or by the file's end is ended as if closed (seventh review: a box closed by its
// <v:textbox> took the rest of the document with it), and each box's text is joined once (seventh review: nested boxes copied
// their text at every level).
const SKIP_XML = new Set(['w:del', 'w:moveFrom', 'mc:Fallback', 'w:tabs']);   // a paragraph's tab stops (<w:tabs>) are no character
const XML_TAG = /<(\/?)([\w:.-]*)(?![\w:.-])[^<>]*>|[^<]+|</g;
const XML_REF = /&(?:(amp|lt|gt|quot|apos)|#(\d{1,7})|#[xX]([0-9a-fA-F]{1,6}));/g;
const codePoint = (m, cp) => cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff) ? m : String.fromCodePoint(cp);
const decodeXml = s => s.replace(XML_REF, (m, e, d, x) => e ? XML_ENT[e] : codePoint(m, d ? Number(d) : parseInt(x, 16)));
const LINE_SPACE = new RegExp(`[ \\t${SOFT_BREAK}]+`, 'g');
const VAL = /\sw:val="([^"]*)"/, OFF = /\sw:val="(?:0|false|off)"/, STYLE_ID = /\sw:styleId="([^"]*)"/;
const PARA_STYLE = /\sw:type="paragraph"/, DEFAULT = /\sw:default="(?:1|true|on)"/, FONT = /\sw:font="([^"]*)"/, CHAR = /\sw:char="([0-9a-fA-F]{1,6})"/;
// One pass over XML. `open` sees each element as it opens (with the elements around it), `end` each element as it ends —
// by its own closing tag, by a closing tag of an element round it, by the end of the file, or at once when it is written
// empty (<w:p/>, <w:tc/> — eighth review wf_3c220bf8: an empty paragraph after a deleted mark ended nothing and glued
// „позиция 3“ to „120,00 евро“ as 3 120). A closing tag that was never
// opened is ignored, in constant time; elements nested deeper than DEPTH_MAX make the file unreadable (a RangeError).
function walkXml(xml, on) {
  const stack = [], open = new Map();
  const end = () => { const x = stack.pop(); open.set(x.name, open.get(x.name) - 1); on.end?.(x, stack); return x.name; };
  for (const m of xml.matchAll(XML_TAG)) {
    if (m[2] === undefined) { on.text?.(m[0], stack); continue; }
    const name = m[2];
    if (!name) continue;                       // <?xml …?>, <!-- … -->: no element
    if (m[1] === '/') {
      if (open.get(name)) while (end() !== name);
      continue;
    }
    const empty = m[0].endsWith('/>'), el = { name, tag: m[0] };
    on.open?.(el, stack, empty);
    if (empty) { on.end?.(el, stack); continue; }   // <x/> opens and ends like <x></x> (eighth review: <w:p/> ended nothing)
    if (stack.length >= DEPTH_MAX) throw new RangeError('elements nested too deep');
    stack.push(el);
    open.set(name, (open.get(name) || 0) + 1);
  }
  while (stack.length) end();
}
// Which styles hide their text (word/styles.xml): a style's own <w:vanish/> in its run properties, else the one it is based on.
function styleHiding(xmlBuf) {
  const styles = new Map(), memo = new Map();
  let defaultPara = null, cur = null;
  try {
    if (xmlBuf) walkXml(xmlBuf.toString('utf8'), {
      open(el, stack) {
        const up = stack.at(-1)?.name;
        if (el.name === 'w:style') {
          styles.set(STYLE_ID.exec(el.tag)?.[1], cur = { based: null, vanish: undefined });
          if (PARA_STYLE.test(el.tag) && DEFAULT.test(el.tag)) defaultPara = STYLE_ID.exec(el.tag)?.[1];
        } else if (cur && up === 'w:style' && el.name === 'w:basedOn') cur.based = VAL.exec(el.tag)?.[1];
        else if (cur && up === 'w:rPr' && stack.at(-2)?.name === 'w:style' && el.name === 'w:vanish') cur.vanish = !OFF.test(el.tag);
      },
      end(x) { if (x.name === 'w:style') cur = null; },
    });
  } catch { styles.clear(); defaultPara = null; }
  const hides = id => {
    if (id == null) return false;
    if (!memo.has(id)) {
      let v = false;
      for (let s = styles.get(id), k = 0; s && k < 64; s = styles.get(s.based), k++) if (s.vanish !== undefined) { v = s.vanish; break; }
      memo.set(id, v);
    }
    return memo.get(id);
  };
  return { para: id => hides(id ?? defaultPara), char: hides };
}
// <w:sym>: a symbol font's character by its code (Word writes them as F0xx) — the Symbol font's (sixth review: its € was
// dropped and the amount lost with it) and the marks a form takes from Wingdings: boxes, ticks, bullets (seventh review: a
// ticked box „☑ EUR“ came as U+FFFD, no letter, no space, no currency, and the amount before it was lost). Any other symbol,
// and a private-use character, is a SOFT_BREAK: a break between the words either side — never a character that joins them,
// never nothing that glues two numbers.
const SYMBOL_FONT = { 0x22: '∀', 0x24: '∃', 0x27: '∋', 0x2a: '∗', 0x2d: '−', 0xa0: '€', 0xa2: '′', 0xa3: '≤', 0xa5: '∞', 0xb0: '°',
  0xb1: '±', 0xb2: '″', 0xb3: '≥', 0xb4: '×', 0xb7: '•', 0xb8: '÷', 0xb9: '≠', 0xbb: '≈', 0xbc: '…' };
const WINGDINGS = { 0x6c: '●', 0x6e: '■', 0x6f: '□', 0x71: '❑', 0xa7: '▪', 0xa8: '☐', 0xd8: '➢', 0xfb: '✗', 0xfc: '✓', 0xfd: '☒', 0xfe: '☑' };
function symbolOf(tag) {
  const code = parseInt(CHAR.exec(tag)?.[1] ?? '', 16);
  if (!(code >= 0x20)) return SOFT_BREAK;
  const font = (FONT.exec(tag)?.[1] ?? '').trim().toLowerCase();
  const low = (code & 0xff00) === 0xf000 || code < 0x100 ? code & 0xff : null;
  if (low != null && font === 'symbol') return SYMBOL_FONT[low] ?? (low >= 0x20 && low < 0x40 ? String.fromCharCode(low) : SOFT_BREAK);
  if (low != null && font === 'wingdings') return WINGDINGS[low] ?? SOFT_BREAK;
  if (code >= 0xe000 && code <= 0xf8ff) return SOFT_BREAK;
  return codePoint(SOFT_BREAK, code);
}
/** The text a .docx shows — the body, then each text box — or null when it is no readable document. Throws nothing. */
export function docxText(buf) {
  try { return readDocx(buf); } catch { return null; }
}
function readDocx(buf) {
  const xmlBuf = zipEntry(buf, 'word/document.xml', DOCUMENT_MAX);
  if (!xmlBuf) return null;
  const hides = styleHiding(zipEntry(buf, 'word/styles.xml', STYLES_MAX));
  const paras = [], runs = [], stories = [{ out: [] }], outer = [], rows = [], drawings = [];
  let story = stories[0], skip = 0, tables = 0, runOn = false;
  const put = s => { story.out.push(s); };
  const brk = () => { if (!skip) put(tables ? SOFT_BREAK : '\n'); };   // a paragraph's end: inside a table, a break in the cell
  const hidden = () => {   // the run being read: its own vanish, else its paragraph's style against its character style
    const R = runs.at(-1);
    return !!R && (R.vanish ?? hides.para(paras.at(-1)?.style) !== hides.char(R.style));
  };
  const shown = () => !skip && !hidden();
  walkXml(xmlBuf.toString('utf8'), {
    text(s, stack) {   // only a run's own, shown text
      const up = stack.at(-1)?.name;
      if ((up === 'w:t' || up === 'm:t') && shown()) put(decodeXml(s).replace(/\t/g, SOFT_BREAK).replace(/[\r\n]/g, ' '));
    },
    open(el, stack, empty) {
      // a property belongs to the element it stands in, and to no other: a paragraph's mark to its paragraph, a run's
      // properties to its run (seventh review: a paragraph's properties outside any paragraph lost the whole text)
      const n = el.name, up = stack.at(-1), up2 = stack.at(-2), up3 = stack.at(-3);
      if (n === 'w:p') paras.push(el.p = { style: null, vanish: undefined, del: false });
      else if (n === 'w:r') runs.push(el.r = { style: null, vanish: undefined });
      else if (n === 'w:tr') rows.push(0);
      else if (n === 'w:tc') {   // the cells of a row are split by a tab, the first one by nothing
        el.span = 1;
        if (rows.length && rows[rows.length - 1]++ > 0 && !skip) put(tables === 1 ? '\t' : SOFT_BREAK);
      } else if (n === 'w:gridSpan' && up?.name === 'w:tcPr' && up2?.name === 'w:tc') up2.span = Math.min(63, Math.max(1, parseInt(VAL.exec(el.tag)?.[1], 10) || 1));
      else if (n === 'wp:inline' || n === 'wp:anchor') drawings.push(n);
      else if (n === 'w:pStyle' && up?.name === 'w:pPr' && up2?.name === 'w:p') up2.p.style = VAL.exec(el.tag)?.[1] ?? null;
      else if (up?.name === 'w:rPr' && up2?.name === 'w:r') {
        if (n === 'w:rStyle') up2.r.style = VAL.exec(el.tag)?.[1] ?? null;
        else if (n === 'w:vanish') up2.r.vanish = !OFF.test(el.tag);
      } else if (up?.name === 'w:rPr' && up2?.name === 'w:pPr' && up3?.name === 'w:p') {   // the paragraph mark
        if (n === 'w:vanish') up3.p.vanish = !OFF.test(el.tag);
        else if (n === 'w:del' || n === 'w:moveFrom') up3.p.del = true;
      } else if (n === 'w:tab' || n === 'w:ptab') { if (shown()) put(SOFT_BREAK); }
      else if (n === 'w:br' || n === 'w:cr') { if (shown()) brk(); }
      else if (n === 'w:noBreakHyphen') { if (shown()) put('-'); }
      else if (n === 'w:sym') { if (up?.name === 'w:r' && shown()) put(symbolOf(el.tag)); }
      else if (n === 'w:tbl') { if (runOn) brk(); runOn = false; }   // a paragraph that runs on ends before a table
      else if (n === 'w:txbxContent') {
        outer.push({ story, tables, runOn });
        if (drawings.at(-1) === 'wp:inline') {   // in its line: its paragraphs, cells and breaks are breaks in the line
          el.box = 'inline';
          if (!skip) put(SOFT_BREAK);
          tables = 1;
        } else {
          el.box = 'story';
          stories.push(story = { out: [] });
          tables = 0;
        }
        runOn = false;
      }
      if (SKIP_XML.has(n)) skip++; else if (n === 'w:tbl') tables++;
    },
    end(x) {
      const n = x.name;
      if (SKIP_XML.has(n)) skip--;
      else if (n === 'w:r') runs.pop();
      else if (n === 'w:p') {
        paras.pop();
        if (x.p.del || (x.p.vanish ?? hides.para(x.p.style))) runOn = true;   // the paragraph runs on into the next
        else { brk(); runOn = false; }
      } else if (n === 'w:tc') { runOn = false; if (x.span > 1 && tables === 1 && !skip) put('\t'.repeat(x.span - 1)); }
      else if (n === 'w:tr') { rows.pop(); runOn = false; if (!skip) put(tables === 1 ? '\n' : SOFT_BREAK); }
      else if (n === 'w:tbl') { tables--; runOn = false; if (tables && !skip) put(SOFT_BREAK); }       // a table inside a cell ended
      else if (n === 'wp:inline' || n === 'wp:anchor') drawings.pop();
      else if (x.box === 'inline') { if (!skip) put(SOFT_BREAK); ({ tables, runOn } = outer.pop()); }
      else if (x.box === 'story') {
        const text = story.out.some(s => /\S/.test(s));
        ({ story, tables, runOn } = outer.pop());
        if (text && !skip) put(ANCHOR);   // the paragraph that holds a box with text is marked
      }
    },
  });
  // a line ends at its text — its cells stay, an empty last one too; the spaces round a cell's tab are none; a break that
  // starts or ends a line, or stands by a tab, is none; runs of breaks are one, and of anchor marks; no blank line is
  // invented between the stories — one pass, linear
  const clean = s => s.replace(LINE_SPACE, (sp, at, all) => {
    const next = all[at + sp.length], tabs = sp.split('\t').length - 1;
    if (next === undefined || next === '\n') return '\t'.repeat(tabs);
    if (tabs) return '\t'.repeat(tabs);
    if (sp.includes(SOFT_BREAK)) return at === 0 || all[at - 1] === '\n' ? '' : SOFT_BREAK;
    return sp;
  }).replace(ANCHORS, ANCHOR).replace(/\n{3,}/g, '\n\n');
  const texts = stories.map(s => trimEdges(clean(s.out.join('')))).filter(Boolean);
  if (!texts.length) return null;
  // a table never runs on into another story's table: between a story that ends with a table row and one that starts with one
  // a blank line stands (ninth check wf_91008e5a-12b: a box's table „Вх. № | 123“ was read as more rows of the body's last
  // table, under its „Срок (работни дни)“); text runs on across stories as before
  const firstLine = t => { const k = t.indexOf('\n'); return k < 0 ? t : t.slice(0, k); };
  const out = [texts[0]];
  for (let k = 1; k < texts.length; k++) {
    const prev = texts[k - 1], last = prev.slice(prev.lastIndexOf('\n') + 1);
    out.push(last.includes('\t') && firstLine(texts[k]).includes('\t') ? '\n\n' : '\n', texts[k]);
  }
  return out.join('');
}
const ANCHORS = new RegExp(`${ANCHOR}+`, 'g');
// the spaces and line ends round a story are none — its cells' tabs and its anchor marks stay (a loop: a regex anchored at
// the end tries every space of a long run again)
const edgeSpace = c => c !== '\t' && c !== ANCHOR && /\s/.test(c);
function trimEdges(s) {
  let a = 0, b = s.length;
  while (a < b && edgeSpace(s[a])) a++;
  while (b > a && edgeSpace(s[b - 1])) b--;
  return s.slice(a, b);
}

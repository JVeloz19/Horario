// Download the program (syllabus) of every course the page shows: those of data.json and those of the other semesters
// listed in terms.json next to it, each asked for in the newest semester that offered it. Banner's getSyllabus first,
// catalogo.uc.cl as fallback. Writes <outDir>/<SUBJECT><first digit>.json (IIC1.json, IIC2.json…) = { CODE: { src, text } } plus <outDir>/index.json.
// Usage: node addProgramas.mjs <data.json> <outDir> [limit|CODE,CODE]
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { createAnonymousUcSession, searchCourse } from '../../backend/ucClient.js';
const BASE = 'https://registration9.uc.cl/StudentRegistrationSsb/ssb';
const [path, outDir, only] = process.argv.slice(2);
const data = JSON.parse(readFileSync(path, 'utf8'));
mkdirSync(outDir, { recursive: true });

const ENT = { nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", ntilde: 'ñ', Ntilde: 'Ñ', aacute: 'á', eacute: 'é', iacute: 'í', oacute: 'ó', uacute: 'ú', Aacute: 'Á', Eacute: 'É', Iacute: 'Í', Oacute: 'Ó', Uacute: 'Ú', uuml: 'ü', Uuml: 'Ü', iquest: '¿', iexcl: '¡', ordf: 'ª', ordm: 'º', laquo: '«', raquo: '»', ldquo: '“', rdquo: '”', lsquo: '‘', rsquo: '’', ndash: '–', mdash: '—', hellip: '…', deg: '°', middot: '·', bull: '•' };
const decode = (s) => s.replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16))).replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&([A-Za-z])(acute|grave|uml|tilde|circ);/g, (_, l, m) => (l + { acute: '\u0301', grave: '\u0300', uml: '\u0308', tilde: '\u0303', circ: '\u0302' }[m]).normalize('NFC')).replace(/&([a-z]+);/gi, (m, n) => ENT[n] ?? m);
// Text from HTML, keeping line structure. Banner/catalog lose ñ and ¿ as "?": guess them back
// (between letters → ñ, opening a word or sentence → ¿).
function clean(html) {
  let t = html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, '').replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|div|li|tr|h\d)>/gi, '\n').replace(/<[^>]+>/g, '');
  t = decode(decode(t)).replace(/\r/g, '').replace(/\t/g, ' ').replace(/ /g, ' ');
  t = t.replace(/(?:https?:\/\/|www\.)\S+|([a-záéíóú])\?([a-záéíóú])/gi, (m, a, b) => (a ? `${a}ñ${b}` : m)).replace(/(^|[\s("])\?(?=[A-Za-zÁÉÍÓÚáéíóú])/g, '$1¿');
  t = t.split('\n').map((l) => l.replace(/ +/g, ' ').trim()).join('\n').replace(/\n{3,}/g, '\n\n').trim();
  return t;
}
const looksLikeProgram = (t) => /(CURSO|NOMBRE)\s*:/.test(t) && t.length > 300;

// { SIGLA: { term, crn } }: data.json wins, then the other semesters from newest to oldest.
const first = new Map();
const add = (term, sections) => { for (const s of sections) if (!first.has(s.c)) first.set(s.c, { term: String(term), crn: s.n }); };
add(data.term, data.sections);
const termsF = join(dirname(path), 'terms.json');
const others = existsSync(termsF) ? JSON.parse(readFileSync(termsF, 'utf8')) : [];
for (const t of others.sort((a, b) => String(b.code).localeCompare(String(a.code)))) {
  const f = join(dirname(path), t.file);
  if (existsSync(f)) add(t.code, JSON.parse(readFileSync(f, 'utf8')).sections);
}
let todo = [...first.entries()];
if (only && /^\d+$/.test(only)) todo = todo.slice(0, Number(only));
else if (only) { const want = new Set(only.split(',')); todo = todo.filter(([c]) => want.has(c)); }

async function retry(fn) {
  for (let i = 0; i < 3; i++) { try { const r = await fn(); if (r !== undefined) return r; } catch { /* retry */ } await new Promise((r) => setTimeout(r, 1500 * (i + 1))); }
  return null;
}
// Banner answers for the semester selected in the session, so there is one session per semester. If one cannot be
// opened, its courses go to the catalog.
const cookies = {};
for (const [code, { term }] of todo) {
  if (term in cookies) continue;
  cookies[term] = await retry(async () => {
    const session = await createAnonymousUcSession();
    await searchCourse({ subjectCourse: code, term, session });
    return Object.entries(session.cookies).map(([k, v]) => `${k}=${v}`).join('; ');
  });
}

const banner = ({ term, crn }) => !cookies[term] ? null : retry(async () => {
  const cookie = cookies[term];
  const res = await fetch(`${BASE}/searchResults/getSyllabus`, { method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8', 'X-Requested-With': 'XMLHttpRequest' }, body: new URLSearchParams({ term, courseReferenceNumber: crn }).toString() });
  return res.ok ? clean(await res.text()) : undefined;
});
// The catalog pads short course numbers (AST111 → AST0111).
const catalogCodes = (c) => { const m = c.match(/^([A-Z]+)(\d+)([A-Z]?)$/); return m && m[2].length === 3 ? [c, `${m[1]}0${m[2]}${m[3]}`] : [c]; };
let lastCat = 0;
async function catalog(code) {
  for (const sigla of catalogCodes(code)) {
    const wait = lastCat + 375 - Date.now(); if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    lastCat = Date.now();
    const t = await retry(async () => {
      const res = await fetch(`https://catalogo.uc.cl/index.php?tmpl=component&option=com_catalogo&view=programa&sigla=${encodeURIComponent(sigla)}`, { headers: { 'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64; rv:128.0) Gecko/20100101 Firefox/128.0' } });
      return res.ok ? clean(await res.text()) : undefined;
    });
    if (t && looksLikeProgram(t)) return t.replace(/^[\s\S]*?(?=CURSO\s*:)/, '');
  }
  return null;
}

const out = {}; let done = 0, fromB = 0, fromC = 0, none = 0;
const queue = [...todo];
const misses = [];
async function worker() {
  for (;;) {
    const job = queue.shift(); if (!job) return;
    const [code, section] = job;
    const t = await banner(section);
    if (t && looksLikeProgram(t)) { out[code] = { src: 'banner', text: t.replace(/^[\s\S]*?(?=CURSO\s*:)/, '') }; fromB++; }
    else { misses.push(code); if (process.env.DBG) console.error(code, JSON.stringify(String(t).slice(0, 160))); }
    if (++done % 200 === 0) console.error(`${done}/${todo.length} · banner ${fromB}`);
  }
}
await Promise.all(Array.from({ length: 24 }, worker));
for (const code of misses) { const t = await catalog(code); if (t) { out[code] = { src: 'catalogo', text: t }; fromC++; } else none++; }

// One file per subject and first digit (IIC1, IIC2…); merge into files that already exist (re-runs on a subset keep the rest).
const byPrefix = {};
for (const [code, p] of Object.entries(out)) (byPrefix[code.match(/^[A-Z]+\d?/)[0]] ??= {})[code] = p;
for (const [pre, progs] of Object.entries(byPrefix)) {
  const f = `${outDir}/${pre}.json`;
  const old = existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : {};
  writeFileSync(f, JSON.stringify({ ...old, ...progs }));
}
const idxF = `${outDir}/index.json`;
const idx = existsSync(idxF) ? JSON.parse(readFileSync(idxF, 'utf8')) : { snapshot: null, codes: [] };
idx.codes = [...new Set([...idx.codes, ...Object.keys(out)])].sort();
idx.snapshot = new Date().toISOString();
writeFileSync(idxF, JSON.stringify(idx));
console.error(`listo: banner ${fromB}, catálogo ${fromC}, sin programa ${none}`);

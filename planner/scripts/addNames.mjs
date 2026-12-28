// One-off: add full Spanish course names from Banner's syllabus ("CURSO: ...") to planner/data.json.
// Usage: node addNames.mjs <data.json> [limit]   (with limit: dry run, prints samples, writes nothing)
import { readFileSync, writeFileSync } from 'node:fs';
import { createAnonymousUcSession, searchCourse } from '../../backend/ucClient.js';

const BASE = 'https://registration9.uc.cl/StudentRegistrationSsb/ssb';
const [path, limitArg] = process.argv.slice(2);
const data = JSON.parse(readFileSync(path, 'utf8'));
const CONCURRENCY = 4;

const ENT = { aacute: 'á', eacute: 'é', iacute: 'í', oacute: 'ó', uacute: 'ú', Aacute: 'Á', Eacute: 'É', Iacute: 'Í', Oacute: 'Ó', Uacute: 'Ú', ntilde: 'ñ', Ntilde: 'Ñ', uuml: 'ü', Uuml: 'Ü', amp: '&', quot: '"', nbsp: ' ', ordm: 'º', ordf: 'ª', ndash: '–', mdash: '—', ldquo: '“', rdquo: '”', laquo: '«', raquo: '»', Yacute: 'Ý', yacute: 'ý' };
const decode = (s) => s.replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&([a-zA-Z]+);/g, (m, n) => ENT[n] ?? m);
const norm = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

const SMALL = new Set(['a', 'al', 'con', 'de', 'del', 'e', 'el', 'en', 'entre', 'la', 'las', 'lo', 'los', 'o', 'para', 'por', 'sin', 'sobre', 'u', 'un', 'una', 'y', 'ante', 'bajo', 'desde', 'hacia', 'hasta', 'según', 'tras', 'and', 'of', 'the', 'for', 'in', 'to']);
const ROMAN = /^(i{1,3}|iv|v|vi{0,3}|ix|x{1,3}|xi{0,3})$/i;
SMALL.add('como');
function titleCase(upper) {
  const s = upper.toLowerCase().replace(/\s*([:,;])\s*/g, '$1 ').replace(/\s+/g, ' ').trim();
  let afterColon = true;
  return s.split(/([\s\-\/(),:;.]+)/).map((w) => {
    if (!/\p{L}/u.test(w)) { if (/:/.test(w)) afterColon = true; return w; }
    const start = afterColon; afterColon = false;
    if (ROMAN.test(w)) return w.toUpperCase();
    if (!start && SMALL.has(w)) return w;
    return w.charAt(0).toUpperCase() + w.slice(1);
  }).join('');
}

// Syllabus text starts with "CURSO: <NAME>" (colon spacing varies); some put it on one line with spaces.
function parse(html) {
  const text = decode(html.replace(/<[^>]+>/g, '\n'));
  const m = text.match(/CURSO\s*:\s*([^\n]+)/);
  if (!m) return null;
  const name = m[1].replace(/\s+(TRADUCCI|SIGLA|CR[EÉ]DITOS)\b.*$/i, '').replace(/\s+/g, ' ').trim();
  return name.length >= 3 ? name : null;
}

// Accept the syllabus name only if it plausibly is the same course as Banner's (abbreviated) title:
// the first three letters of their first words must agree.
// Same course if, ignoring articles/prepositions, the first significant words share their first 3 letters,
// or at least half of the short title's significant words start (4 letters) like a word of the full name.
function sameCourse(full, short) {
  const words = (x) => norm(x).replace(/[^a-z0-9 ]/g, ' ').trim().split(/\s+/).filter((w) => w && !SMALL.has(w));
  const a = words(full), b = words(short);
  if (!a.length || !b.length) return false;
  if (a[0].slice(0, 3) === b[0].slice(0, 3)) return true;
  const sig = b.filter((w) => w.length >= 4);
  const hits = sig.filter((w) => a.some((x) => x.startsWith(w.slice(0, 4))));
  return sig.length > 0 && hits.length * 2 >= sig.length;
}

const session = await createAnonymousUcSession();
await searchCourse({ subjectCourse: 'AST111', term: data.term, session });
const cookie = Object.entries(session.cookies).map(([k, v]) => `${k}=${v}`).join('; ');

const first = new Map();
for (const s of data.sections) if (!first.has(s.c)) first.set(s.c, s);
// data.faltan.full (courses Banner has not answered for yet, set by syncTerms) limits the run to those; without it, all.
const answered = new Set();
let todo = [...first.values()].filter((s) => !data.faltan?.full || data.faltan.full.includes(s.c));
if (limitArg) todo = todo.slice(0, Number(limitArg));
const full = {};
const rejected = [];

async function fetchOne(crn) {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(`${BASE}/searchResults/getSyllabus`, {
        method: 'POST',
        headers: { Cookie: cookie, 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8', 'X-Requested-With': 'XMLHttpRequest' },
        body: new URLSearchParams({ term: data.term, courseReferenceNumber: crn }).toString(),
      });
      if (res.ok) return await res.text();
    } catch { /* retry */ }
    await new Promise((r) => setTimeout(r, 1000 * (attempt + 1)));
  }
  return null;
}

let done = 0, failed = 0, none = 0;
async function worker() {
  while (todo.length) {
    const s = todo.shift();
    const html = await fetchOne(s.n);
    if (html == null) { failed++; continue; }
    answered.add(s.c);
    const name = parse(html);
    if (!name) none++;
    else if (!sameCourse(name, s.t)) rejected.push(`${s.c}: "${s.t}" vs "${name}"`);
    else full[s.c] = titleCase(name);
    if (++done % 500 === 0) console.error(`${done} listos`);
  }
}
await Promise.all(Array.from({ length: CONCURRENCY }, worker));

if (limitArg) {
  for (const [c, n] of Object.entries(full)) console.log(`${c}  ${first.get(c).t}  ->  ${n}`);
  console.log('rechazados:', rejected);
} else {
  data.full = data.faltan ? { ...data.full, ...full } : full;
  if (data.faltan?.full) data.faltan.full = data.faltan.full.filter((c) => !answered.has(c));
  writeFileSync(path, JSON.stringify(data));
  writeFileSync('names-rejected.txt', rejected.join('\n'));
}
console.error(`fin: ${done} ramos, ${Object.keys(full).length} con nombre completo, ${none} sin programa, ${rejected.length} rechazados, ${failed} fallidos`);

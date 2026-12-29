// One-off: add Banner course descriptions (and English title) to planner/data.json, one request per course.
// Usage: node addDesc.mjs <data.json> [limit]
import { readFileSync, writeFileSync } from 'node:fs';
import { createAnonymousUcSession, searchCourse } from '../../backend/ucClient.js';

const BASE = 'https://registration9.uc.cl/StudentRegistrationSsb/ssb';
const [path, limitArg] = process.argv.slice(2);
const data = JSON.parse(readFileSync(path, 'utf8'));
const CONCURRENCY = 4;

const ENT = { aacute: 'á', eacute: 'é', iacute: 'í', oacute: 'ó', uacute: 'ú', Aacute: 'Á', Eacute: 'É', Iacute: 'Í', Oacute: 'Ó', Uacute: 'Ú', ntilde: 'ñ', Ntilde: 'Ñ', uuml: 'ü', Uuml: 'Ü', amp: '&', quot: '"', nbsp: ' ', ordm: 'º', ordf: 'ª', iquest: '¿', iexcl: '¡', laquo: '«', raquo: '»', ldquo: '“', rdquo: '”', lsquo: '‘', rsquo: '’', ndash: '–', mdash: '—', hellip: '…', deg: '°', ccedil: 'ç', Ccedil: 'Ç', agrave: 'à', egrave: 'è', ograve: 'ò', acirc: 'â', ecirc: 'ê', ocirc: 'ô', atilde: 'ã', otilde: 'õ', yacute: 'ý', Yacute: 'Ý' };
const decode = (s) => s
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
  .replace(/&([a-zA-Z]+);/g, (m, n) => ENT[n] ?? m);

// Banner returns an HTML fragment: the description text (with escaped </BR> tags), then a hidden block
// repeating term/CRN/subject. Keep only the description; its first line is often the English title.
function parse(html) {
  const main = html.split(/<input|<span[^>]*hidden|class="?hidden/i)[0];
  const text = decode(main.replace(/<script[\s\S]*?<\/script>/gi, '').replace(/<[^>]+>/g, ' '));
  const parts = decode(text).split(/<\/?br\s*\/?>/i).map((x) => x.replace(/\s+/g, ' ').trim()).filter(Boolean);
  let en = null;
  // A short first line with no sentence punctuation is the English title (upper or mixed case).
  const looksTitle = (x) => x.length <= 90 && !/[.;]\s*$/.test(x) && /[A-Za-z]/.test(x) && x.split(' ').length <= 12;
  if (parts.length > 1 && looksTitle(parts[0])) en = parts.shift();
  else if (parts.length === 1 && looksTitle(parts[0]) && parts[0] === parts[0].toUpperCase()) { en = parts.shift(); }
  const desc = parts.join('\n').replace(/\s*\b\d{6}\s+\d{4,6}\s+[A-Z]{2,4}\s.*$/s, '').trim();
  return { en, desc };
}

const session = await createAnonymousUcSession();
await searchCourse({ subjectCourse: 'AST111', term: data.term, session });
const cookie = Object.entries(session.cookies).map(([k, v]) => `${k}=${v}`).join('; ');

const firstSec = new Map();
for (const s of data.sections) if (!firstSec.has(s.c)) firstSec.set(s.c, s.n);
// data.faltan.desc (courses Banner has not answered for yet, set by syncTerms) limits the run to those; without it, all.
const answered = new Set();
let todo = [...firstSec.entries()].filter(([c]) => !data.faltan?.desc || data.faltan.desc.includes(c));
if (limitArg) todo = todo.slice(0, Number(limitArg));
data.desc = data.desc || {};

async function fetchOne(crn) {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(`${BASE}/searchResults/getCourseDescription`, {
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

let done = 0, failed = 0, empty = 0;
async function worker() {
  while (todo.length) {
    const [course, crn] = todo.shift();
    const html = await fetchOne(crn);
    if (html == null) { failed++; continue; }
    answered.add(course);
    const { en, desc } = parse(html);
    const hasDesc = desc && !/no course description/i.test(desc);
    if (!hasDesc) empty++;
    if (hasDesc || en) data.desc[course] = en ? [hasDesc ? desc : '', en] : [desc];
    if (++done % 250 === 0) console.error(`${done} listos (${failed} fallidos, ${empty} sin descripción)`);
  }
}
await Promise.all(Array.from({ length: CONCURRENCY }, worker));
if (limitArg) {
  for (const [c, v] of Object.entries(data.desc).slice(0, Number(limitArg))) console.log(c, JSON.stringify(v).slice(0, 300));
} else {
  if (data.faltan?.desc) data.faltan.desc = data.faltan.desc.filter((c) => !answered.has(c));
  writeFileSync(path, JSON.stringify(data));
}
console.error(`fin: ${done} ramos, ${Object.keys(data.desc).length} con descripción, ${empty} sin descripción, ${failed} fallidos`);

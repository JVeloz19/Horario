// One-off: add full Spanish course names from Banner's syllabus ("CURSO: ...") to planner/data.json.
// Usage: node addNames.mjs <data.json> [limit]   (with limit: dry run, prints samples, writes nothing)
import { readFileSync, writeFileSync } from 'node:fs';
import { createAnonymousUcSession, searchCourse } from '../../backend/ucClient.js';
import { parse, sameCourse, titleCase } from './nameFromSyllabus.mjs';

const BASE = 'https://registration9.uc.cl/StudentRegistrationSsb/ssb';
const [path, limitArg] = process.argv.slice(2);
const data = JSON.parse(readFileSync(path, 'utf8'));
const CONCURRENCY = 4;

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

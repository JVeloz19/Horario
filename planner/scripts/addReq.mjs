// One-off: add each course's prerequisites (from Banner's getSectionPrerequisites) to planner/data.json as data.req[code],
// an expression like "(IIC2412 o IIC2413) y (IIC2132 o IIC2133)". Courses with correquisitos are stored already clean, as
// addCoreq.mjs would leave them (["IIC2233~"]), from the same request; fixReq.mjs cleans the rest.
// Usage: node addReq.mjs <data.json> [limit]
import { readFileSync, writeFileSync } from 'node:fs';
import { createAnonymousUcSession, searchCourse } from '../../backend/ucClient.js';
import { parseCoreq } from './requisitos.mjs';
const BASE = 'https://registration9.uc.cl/StudentRegistrationSsb/ssb';
const [path, limitArg] = process.argv.slice(2);
const data = JSON.parse(readFileSync(path, 'utf8'));
const decode = (s) => s.replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&amp;/g, '&').replace(/&nbsp;/g, ' ');
const tidy = (expr) => {
  let e = expr.replace(/\s+/g, ' ').replace(/\( /g, '(').replace(/ \)/g, ')').trim();
  for (let k = 0; k < 5; k++) e = e.replace(/\(([^()]+?)\)/g, (m, inner) => (/ (y|o) /.test(inner) ? m : inner));
  // Drop a single pair of parentheses wrapping the whole thing.
  if (/^\(.*\)$/.test(e)) { let depth = 0, wraps = true; for (let i = 0; i < e.length - 1; i++) { if (e[i] === '(') depth++; if (e[i] === ')') depth--; if (depth === 0) { wraps = false; break; } } if (wraps) e = e.slice(1, -1); }
  return e;
};
function parse(html) {
  if (/cappPreqTable/.test(html)) {
    const text = decode([...html.matchAll(/<pre>([\s\S]*?)<\/pre>/g)].map((m) => m[1]).join('\n')).replace(/^Prerequisites:.*$/m, '');
    const out = [];
    for (const line of text.split('\n').map((l) => l.trim()).filter(Boolean)) {
      if (line === '(' || line === ')') out.push(line);
      else if (/^and$/i.test(line)) out.push('y');
      else if (/^or$/i.test(line)) out.push('o');
      else if (/^Course or Test:/i.test(line)) { const m = line.match(/Course or Test:\s*([A-Z]{2,4})\b.*?\s(\d{3,4}[A-Z]?)\s*$/); if (m) out.push(m[1] + m[2]); }
      else if (/^Student Attributes:/i.test(line)) out.push(`[${line.replace(/^Student Attributes:\s*/i, '').trim()}]`);
      else if (/^Test:/i.test(line)) out.push(`[${line.replace(/^Test:\s*/i, 'Test ').trim()}]`);
    }
    return out.length ? tidy(out.join(' ')) : null;
  }
  if (/basePreqTable/.test(html)) {
    const body = html.split(/<tbody>/)[1] || '';
    const out = [];
    for (const row of body.split(/<tr>/).slice(1)) {
      const td = [...row.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((m) => decode(m[1].replace(/<[^>]+>/g, '')).trim());
      const [andor, lp, test, score, subj, num, , , rp] = td;
      if (/^and$/i.test(andor)) out.push('y'); else if (/^or$/i.test(andor)) out.push('o');
      if (lp) out.push(lp);
      if (subj && num) out.push(subj.split(/\s+/)[0] + num);
      else if (test) out.push(`[Test ${test}${score ? ' ' + score : ''}]`);
      if (rp) out.push(rp);
    }
    return out.length ? tidy(out.join(' ')) : null;
  }
  return null;
}

const session = await createAnonymousUcSession();
await searchCourse({ subjectCourse: 'IIC2133', term: data.term, session });
const cookie = Object.entries(session.cookies).map(([k, v]) => `${k}=${v}`).join('; ');
const first = new Map();
for (const s of data.sections) if (!first.has(s.c)) first.set(s.c, s.n);
// data.faltan.req (courses Banner has not answered for yet, set by syncTerms) limits the run to those; without it, all.
const answered = new Set();
let todo = [...first.entries()].filter(([c]) => !data.faltan?.req || data.faltan.req.includes(c));
if (limitArg) todo = todo.slice(0, Number(limitArg));
const req = {};
async function fetchOne(crn) {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(`${BASE}/searchResults/getSectionPrerequisites`, { method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8', 'X-Requested-With': 'XMLHttpRequest' }, body: new URLSearchParams({ term: data.term, courseReferenceNumber: crn }).toString() });
      // A whole page instead of a fragment is Banner's error or login page, not an answer.
      const html = res.ok ? await res.text() : null;
      if (html != null && !/<html|<!doctype/i.test(html)) return html;
    } catch { /* retry */ }
    await new Promise((r) => setTimeout(r, 1000 * (attempt + 1)));
  }
  return null;
}
let done = 0, failed = 0, unknown = 0;
async function worker() {
  while (todo.length) {
    const [course, crn] = todo.shift();
    const html = await fetchOne(crn);
    if (html == null) { failed++; continue; }
    answered.add(course);
    const co = parseCoreq(html);
    const r = co?.[0].includes('~') ? co : parse(html);
    if (r) req[course] = r;
    else if (!/No prerequisite/i.test(html) && /Preq/i.test(html)) unknown++;
    if (++done % 500 === 0) console.error(`${done} listos`);
  }
}
await Promise.all(Array.from({ length: 4 }, worker));
if (limitArg) { for (const [c, r] of Object.entries(req)) console.log(c.padEnd(9), r); }
else {
  if (data.faltan?.req) {
    // An answered course without prerequisites loses the ones it had.
    data.req = { ...Object.fromEntries(Object.entries(data.req ?? {}).filter(([c]) => !answered.has(c))), ...req };
    data.faltan.req = data.faltan.req.filter((c) => !answered.has(c));
  } else data.req = req;
  writeFileSync(path, JSON.stringify(data));
}
console.error(`fin: ${done} ramos, ${Object.keys(req).length} con requisitos, ${unknown} sin parsear, ${failed} fallidos`);

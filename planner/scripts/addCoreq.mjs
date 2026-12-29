// One-off: re-read every course's prerequisites from Banner keeping which ones "may be taken concurrently"
// (correquisitos), marked with "~" after the code: "IIC2233~". Usage: node addCoreq.mjs <data.json>
import { readFileSync, writeFileSync } from 'node:fs';
import { createAnonymousUcSession, searchCourse } from '../../backend/ucClient.js';
import { parseCoreq } from './requisitos.mjs';
const BASE = 'https://registration9.uc.cl/StudentRegistrationSsb/ssb';
const [path] = process.argv.slice(2);
const data = JSON.parse(readFileSync(path, 'utf8'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const session = await createAnonymousUcSession();
let sessionTerm = null;
async function fetchReq(term, crn) {
  if (sessionTerm !== term) { await searchCourse({ subjectCourse: 'IIC2133', term, session }).catch(() => {}); sessionTerm = term; }
  const cookie = Object.entries(session.cookies).map(([k, v]) => `${k}=${v}`).join('; ');
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(`${BASE}/searchResults/getSectionPrerequisites`, { method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8', 'X-Requested-With': 'XMLHttpRequest' }, body: new URLSearchParams({ term, courseReferenceNumber: crn }).toString() });
      if (res.ok) return { html: await res.text() };
    } catch { /* retry */ }
    await sleep(1000 * (attempt + 1));
  }
  return null;
}
const first = new Map();
for (const s of data.sections) if (!first.has(s.c)) first.set(s.c, s.n);
const codes = Object.keys(data.req);
const jobs = [];
for (const c of codes) {
  if (first.has(c)) jobs.push({ c, term: String(data.term), crn: first.get(c) });
  else if (data.hist?.[c]) jobs.push({ c, term: data.hist[c], crn: null });
}
jobs.sort((a, b) => (a.term < b.term ? 1 : a.term > b.term ? -1 : 0));
let done = 0, changed = 0, co = 0, failed = 0;
for (const j of jobs) {
  if (!j.crn) {
    sessionTerm = null;
    const r = await searchCourse({ subjectCourse: j.c, term: j.term, session }).catch(() => null);
    sessionTerm = j.term;
    j.crn = r?.sections?.[0]?.nrc;
    if (!j.crn) { failed++; continue; }
  }
  const got = await fetchReq(j.term, j.crn);
  if (!got) { failed++; continue; }
  const r = parseCoreq(got.html);
  if (r && r[0].includes('~')) {
    co++;
    if (JSON.stringify(r) !== JSON.stringify(data.req[j.c])) { data.req[j.c] = r; changed++; }
  }
  if (++done % 250 === 0) { console.error(`${done}/${jobs.length} · ${co} con correquisitos`); writeFileSync(path, JSON.stringify(data)); }
  await sleep(150);
}
writeFileSync(path, JSON.stringify(data));
console.error(`fin: ${done} revisados, ${co} con correquisitos, ${changed} actualizados, ${failed} fallidos`);

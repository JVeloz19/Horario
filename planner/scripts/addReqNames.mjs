// One-off: names for prerequisite courses not offered in 2027-1, from earlier terms (Banner's 30-char titles).
// Writes data.reqNames[code] = title.  Usage: node addReqNames.mjs <data.json>
import { readFileSync, writeFileSync } from 'node:fs';
import { createAnonymousUcSession, searchCourse, listTerms } from '../../backend/ucClient.js';
const [path] = process.argv.slice(2);
const data = JSON.parse(readFileSync(path, 'utf8'));
const offered = new Set(data.sections.map((s) => s.c));
const wanted = new Set(Object.values(data.req).flatMap((r) => (Array.isArray(r) ? r[0] : r).match(/\b[A-Z]{2,4}\d{3,4}[A-Z]?\b/g) || []).filter((c) => !offered.has(c)));
console.error('faltan', wanted.size);
const terms = (await listTerms({ max: 14 })).map((t) => t.code).filter((t) => t < data.term);
console.error('periodos', terms.join(' '));
const session = await createAnonymousUcSession();
const names = {};
for (const term of terms) {
  const subjects = [...new Set([...wanted].filter((c) => !names[c]).map((c) => c.match(/^[A-Z]+/)[0]))];
  if (!subjects.length) break;
  let got = 0;
  for (const subject of subjects) {
    for (let offset = 0; offset < 5000; offset += 500) {
      let r;
      try { r = await searchCourse({ term, pageOffset: offset, pageMaxSize: 500, session, filters: { subject } }); }
      catch (e) { console.error('error', term, subject, e.message); break; }
      for (const s of r.sections) {
        const code = s.subjectCourse || `${s.subject}${s.courseNumber}`;
        if (wanted.has(code) && !names[code] && s.title) { names[code] = s.title; got++; }
      }
      if (r.sections.length < 500) break;
    }
  }
  console.error(term, '+', got, 'total', Object.keys(names).length);
}
data.reqNames = names;
writeFileSync(path, JSON.stringify(data));
console.error('fin: nombres', Object.keys(names).length, 'de', wanted.size);

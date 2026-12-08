import { readFileSync } from 'node:fs';
import { createAnonymousUcSession, searchCourse } from '../../backend/ucClient.js';
const data = JSON.parse(readFileSync('planner/data.json', 'utf8'));
const codes = process.argv.slice(2);
const session = await createAnonymousUcSession();
await searchCourse({ subjectCourse: 'IIC2133', term: data.term, session });
const cookie = Object.entries(session.cookies).map(([k, v]) => `${k}=${v}`).join('; ');
for (const c of codes) {
  const s = data.sections.find((x) => x.c === c); if (!s) { console.log(c, 'no ofrecido'); continue; }
  const res = await fetch('https://registration9.uc.cl/StudentRegistrationSsb/ssb/searchResults/getSectionPrerequisites', { method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8', 'X-Requested-With': 'XMLHttpRequest' }, body: new URLSearchParams({ term: data.term, courseReferenceNumber: s.n }) });
  const t = await res.text();
  console.log('=====', c, JSON.stringify(data.req[c]));
  console.log(t.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').slice(0, 900));
  await new Promise((r) => setTimeout(r, 400));
}

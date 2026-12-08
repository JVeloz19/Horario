// Look at how evaluations (INT/EXAM meetings) come in past terms: do they carry dates?
import { createAnonymousUcSession, getFilterOptions } from '../../backend/ucClient.js';
const BASE = 'https://registration9.uc.cl/StudentRegistrationSsb/ssb';
const [term, ...codes] = process.argv.slice(2);
const session = await createAnonymousUcSession();
await getFilterOptions(term, session).catch(() => {});
const cookie = () => Object.entries(session.cookies).map(([k, v]) => `${k}=${v}`).join('; ');
const H = () => ({ Cookie: cookie(), 'X-Requested-With': 'XMLHttpRequest', Accept: 'application/json' });
await fetch(`${BASE}/term/search?mode=search`, { method: 'POST', headers: { ...H(), 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ term }) });
for (const c of codes) {
  await fetch(`${BASE}/classSearch/resetDataForm`, { headers: H() });
  const p = new URLSearchParams({ txt_subjectcoursecombo: c, txt_term: term, pageOffset: '0', pageMaxSize: '5', sortColumn: 'subjectDescription', sortDirection: 'asc' });
  const j = await (await fetch(`${BASE}/searchResults/searchResults?${p}`, { headers: H() })).json();
  const s = (j.data || [])[0];
  if (!s) { console.log(term, c, 'sin secciones'); continue; }
  console.log('=====', term, c, 'NRC', s.courseReferenceNumber);
  for (const m of s.meetingsFaculty || []) {
    const t = m.meetingTime;
    console.log(t.meetingType, t.meetingTypeDescription, t.startDate, '→', t.endDate, t.beginTime, t.endTime, ['monday','tuesday','wednesday','thursday','friday','saturday','sunday'].filter(d => t[d]).join(','), t.room || '');
  }
}

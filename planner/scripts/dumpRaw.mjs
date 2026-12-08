// One-off: dump a whole term with the fields normalizeSection drops (reserved seats, schedule type),
// written as a compact JSON for the artifact.
import { writeFileSync } from 'node:fs';
import { createAnonymousUcSession, getFilterOptions, searchCourse } from '../../backend/ucClient.js';

const BASE = 'https://registration9.uc.cl/StudentRegistrationSsb/ssb';
const [term, out] = process.argv.slice(2);
const session = await createAnonymousUcSession();
const opts = await getFilterOptions(term, session);
await searchCourse({ subjectCourse: 'AST111', term, session });
const cookie = () => Object.entries(session.cookies).map(([k, v]) => `${k}=${v}`).join('; ');
const H = () => ({ Cookie: cookie(), 'X-Requested-With': 'XMLHttpRequest', Accept: 'application/json' });

const ent = (s) => (typeof s === 'string' ? s
  .replace(/&([aeiouAEIOU])acute;/g, (_, c) => ({ a: 'á', e: 'é', i: 'í', o: 'ó', u: 'ú', A: 'Á', E: 'É', I: 'Í', O: 'Ó', U: 'Ú' }[c]))
  .replace(/&ntilde;/g, 'ñ').replace(/&Ntilde;/g, 'Ñ').replace(/&uuml;/g, 'ü').replace(/&amp;/g, '&').trim() : s);
const hm = (t) => (t && t.length === 4 ? `${t.slice(0, 2)}:${t.slice(2)}` : null);
const DAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];
const prof = (d) => {
  if (!d) return null;
  const [l, f] = d.split(',').map((x) => x.trim());
  return ent(f ? `${f} ${l.replace(/\|/g, ' ')}` : l);
};

const rows = [];
for (const { code } of opts.subject) {
  await fetch(`${BASE}/classSearch/resetDataForm`, { headers: H() });
  let offset = 0, total = Infinity;
  while (offset < total) {
    const p = new URLSearchParams({ txt_subject: code, txt_term: term, pageOffset: String(offset), pageMaxSize: '500', sortColumn: 'subjectDescription', sortDirection: 'asc' });
    const json = await (await fetch(`${BASE}/searchResults/searchResults?${p}`, { headers: H() })).json();
    total = json.totalCount ?? 0;
    const data = json.data ?? [];
    if (!data.length) break;
    offset += data.length;
    for (const s of data) {
      const r = s.reservedSeatSummary;
      rows.push({
        n: s.courseReferenceNumber, c: s.subjectCourse, s: s.sequenceNumber, t: ent(s.courseTitle),
        cr: s.creditHours ?? s.creditHourLow, ca: ent(s.campusDescription), f: ent(s.instructionalMethodDescription),
        max: s.maximumEnrollment, en: s.enrollment, av: s.seatsAvailable,
        rs: r ? [r.maximumEnrollmentReserved, r.seatsAvailableReserved, r.maximumEnrollmentUnreserved, r.seatsAvailableUnreserved] : null,
        p: [...new Set((s.faculty ?? []).map((f) => prof(f.displayName)).filter(Boolean))],
        m: (s.meetingsFaculty ?? []).map((x) => x.meetingTime).filter(Boolean).map((mt) => [
          mt.meetingType, DAYS.filter((d) => mt[d]).map((d) => DAYS.indexOf(d)), hm(mt.beginTime), hm(mt.endTime),
          mt.room && mt.room !== 'SIN SALA' ? mt.room : null,
        ]),
      });
    }
  }
}
const subjects = Object.fromEntries(opts.subject.map((s) => [s.code, s.description.replace(/^\S+\s/, '')]));
writeFileSync(out, JSON.stringify({ term, termName: '2027 Primer Semestre', snapshot: new Date().toISOString(), subjects, sections: rows }));
console.error(`${rows.length} secciones -> ${out}`);

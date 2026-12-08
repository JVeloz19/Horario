// One-off: dump a whole term with the fields normalizeSection drops (reserved seats, schedule type),
// written as a compact JSON for the artifact.
import { writeFileSync } from 'node:fs';
import { createAnonymousUcSession, getFilterOptions, searchCourse, listTerms } from '../../backend/ucClient.js';

const BASE = 'https://registration9.uc.cl/StudentRegistrationSsb/ssb';
const [term, out, nameArg] = process.argv.slice(2);
let session = await createAnonymousUcSession();
const opts = await getFilterOptions(term, session);
await searchCourse({ subjectCourse: 'AST111', term, session });
const cookie = () => Object.entries(session.cookies).map(([k, v]) => `${k}=${v}`).join('; ');
const H = () => ({ Cookie: cookie(), 'X-Requested-With': 'XMLHttpRequest', Accept: 'application/json' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const REQ_TIMEOUT_MS = 30000, MAX_RETRIES = 3, PAGE_SIZE = 500;

// New anonymous session with the term selected (searchCourse selects it server-side).
let needsReset = true;
const reinitSession = async () => {
  session = await createAnonymousUcSession();
  await searchCourse({ subjectCourse: 'AST111', term, session });
  needsReset = true;
};
const resetForm = async () => {
  const r = await fetch(`${BASE}/classSearch/resetDataForm`, { headers: H(), signal: AbortSignal.timeout(REQ_TIMEOUT_MS) });
  await r.arrayBuffer();
  needsReset = false;
};
// GET JSON with timeout; up to MAX_RETRIES retries with backoff on network error / non-OK / non-JSON.
// Non-OK, non-JSON or success:false look like an expired session, so the session is re-created.
const getJson = async (url) => {
  let lastErr;
  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    if (attempt > 0) {
      await sleep(1000 * 2 ** (attempt - 1));
      console.error(`reintento ${attempt}/${MAX_RETRIES}: ${lastErr?.message ?? lastErr}`);
    }
    let expired = false;
    try {
      if (needsReset) await resetForm();
      const res = await fetch(url, { headers: H(), signal: AbortSignal.timeout(REQ_TIMEOUT_MS) });
      if (!res.ok) { expired = true; await res.arrayBuffer(); throw new Error(`HTTP ${res.status}`); }
      let json;
      try { json = await res.json(); } catch { expired = true; throw new Error('respuesta no JSON'); }
      if (!json || typeof json !== 'object') { expired = true; throw new Error('respuesta JSON inválida'); }
      if (json.success === false) { expired = true; throw new Error('success:false'); }
      return json;
    } catch (e) {
      lastErr = e;
      if (expired) { try { await reinitSession(); } catch (e2) { lastErr = e2; } }
    }
  }
  throw new Error(`fallo tras ${MAX_RETRIES} reintentos: ${lastErr?.message ?? lastErr}`);
};

// All raw rows of one subject, paginated with a stable sort (NRC) and deduped by NRC.
const fetchSubject = async (code) => {
  const byNrc = new Map();
  let offset = 0, total = Infinity;
  needsReset = true;
  while (offset < total) {
    const p = new URLSearchParams({ txt_subject: code, txt_term: term, pageOffset: String(offset), pageMaxSize: String(PAGE_SIZE), sortColumn: 'courseReferenceNumber', sortDirection: 'asc' });
    const json = await getJson(`${BASE}/searchResults/searchResults?${p}`);
    total = json.totalCount ?? 0;
    const data = json.data ?? [];
    if (!data.length) break;
    offset += data.length;
    for (const s of data) byNrc.set(s.courseReferenceNumber, s);
  }
  return { byNrc, total: total === Infinity ? 0 : total };
};

const ent = (s) => (typeof s === 'string' ? s
  .replace(/&([aeiouAEIOU])acute;/g, (_, c) => ({ a: 'á', e: 'é', i: 'í', o: 'ó', u: 'ú', A: 'Á', E: 'É', I: 'Í', O: 'Ó', U: 'Ú' }[c]))
  .replace(/&ntilde;/g, 'ñ').replace(/&Ntilde;/g, 'Ñ').replace(/&uuml;/g, 'ü').replace(/&amp;/g, '&').trim() : s);
// Banner dates come as MM/DD/YYYY.
const isoDate = (d) => { const r = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(d || ''); return r ? `${r[3]}-${r[1]}-${r[2]}` : null; };
const hm = (t) => (t && t.length === 4 ? `${t.slice(0, 2)}:${t.slice(2)}` : null);
const DAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];
const prof = (d) => {
  if (!d) return null;
  const [l, f] = d.split(',').map((x) => x.trim());
  return ent(f ? `${f} ${l.replace(/\|/g, ' ')}` : l);
};

const rows = [];
const startDates = new Map(), endDates = new Map();
const bump = (m, k) => { if (k) m.set(k, (m.get(k) || 0) + 1); };
for (const { code } of opts.subject) {
  let res = await fetchSubject(code);
  if (res.byNrc.size !== res.total) {
    console.error(`${code}: ${res.byNrc.size} secciones de ${res.total}; reintentando la materia`);
    res = await fetchSubject(code);
    if (res.byNrc.size !== res.total) {
      console.error(`${code}: descarga incompleta (${res.byNrc.size} de ${res.total}); abortando sin escribir ${out}`);
      process.exit(1);
    }
  }
  for (const s of res.byNrc.values()) {
    const r = s.reservedSeatSummary;
    rows.push({
      n: s.courseReferenceNumber, c: s.subjectCourse, s: s.sequenceNumber, t: ent(s.courseTitle) ?? null,
      cr: s.creditHours ?? s.creditHourLow ?? null, ca: ent(s.campusDescription) ?? null, f: ent(s.instructionalMethodDescription) ?? null,
      max: s.maximumEnrollment ?? null, en: s.enrollment ?? null, av: s.seatsAvailable ?? null,
      rs: r ? [r.maximumEnrollmentReserved, r.seatsAvailableReserved, r.maximumEnrollmentUnreserved, r.seatsAvailableUnreserved] : null,
      fac: (s.faculty ?? []).map((f) => [prof(f.displayName), !!f.primaryIndicator]).filter(([n]) => n),
      m: (s.meetingsFaculty ?? []).map((x) => x.meetingTime).filter(Boolean).map((mt) => (bump(startDates, mt.startDate), bump(endDates, mt.endDate), [
        mt.meetingType, DAYS.filter((d) => mt[d]).map((d) => DAYS.indexOf(d)), hm(mt.beginTime), hm(mt.endTime),
        mt.room && mt.room !== 'SIN SALA' ? mt.room : null,
        // 6th field only for single-day meetings (evaluations with a published date): ISO date.
        ...(mt.startDate && mt.startDate === mt.endDate && isoDate(mt.startDate) ? [isoDate(mt.startDate)] : []),
      ])),
    });
  }
  await sleep(200);
}
// Professors: all names Banner attaches to the section, primary instructors first; p1 = how many are primary.
// In past terms Banner also attaches TAs (non-primary); fixProfsBuscacursos.mjs cleans those up.
for (const r of rows) {
  const prim = [...new Set(r.fac.filter(([, pr]) => pr).map(([n]) => n))];
  const rest = [...new Set(r.fac.filter(([n, pr]) => !pr && !prim.includes(n)).map(([n]) => n))];
  r.p = [...prim, ...rest]; r.p1 = prim.length;
  delete r.fac;
}
const subjects = Object.fromEntries(opts.subject.map((s) => [s.code, s.description.replace(/^\S+\s/, '')]));
// Term name: argument, else Banner's term list, else null (mergeDaily keeps the previous one).
let termName = nameArg || null;
if (!termName) {
  try { termName = (await listTerms({ max: 40 })).find((t) => t.code === term)?.description?.replace(/\s*\(View Only\)\s*$/i, '') || null; } catch { /* keep null */ }
}
// Class period: most common meeting start/end date (Banner sends MM/DD/YYYY).
const mode = (m) => [...m.entries()].sort((x, y) => y[1] - x[1])[0]?.[0];
const iso = (d) => { const r = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(d || ''); return r ? `${r[3]}-${r[1]}-${r[2]}` : null; };
const dates = [iso(mode(startDates)), iso(mode(endDates))];
writeFileSync(out, JSON.stringify({ term, termName, snapshot: new Date().toISOString(), dates: dates[0] && dates[1] ? dates : null, subjects, sections: rows }));
console.error(`fechas de clases: ${mode(startDates)} -> ${mode(endDates)}`);
console.error(`${rows.length} secciones -> ${out}`);

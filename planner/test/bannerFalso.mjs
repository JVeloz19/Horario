// A fake Banner, UC catalog and Buscacursos for the tests, so the real scripts run unchanged and without network.
//
// Loaded before each script with NODE_OPTIONS=--import=<this file>. It replaces fetch and shortens the scripts' pauses.
// What it answers comes from the JSON file in BANNER_FALSO:
//   terms   { code: { subjects: { SIGLA: name }, start, end, sections: [section as in data.json] } }  (absent = not published)
//   req     { SIGLA: "SIGLA" }  one prerequisite per course
//   sinRespuesta  [SIGLA]  courses whose names, descriptions and requisites fail with HTTP 500
//   fallas  what fails with HTTP 500: "detalles" (names, descriptions, requisites), "periodos" (list of terms),
//           "buscacursos"
// addCatalogNames.mjs uses curl instead of fetch; the tests put a fake curl first in PATH.
import { appendFileSync, existsSync, readFileSync } from 'node:fs';

const world = JSON.parse(readFileSync(process.env.BANNER_FALSO, 'utf8'));
const fails = new Set(world.fallas ?? []);
const DAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];

// Pauses and retry backoffs become immediate; request timeouts (15 s and up) stay.
const realSetTimeout = globalThis.setTimeout;
globalThis.setTimeout = (fn, ms, ...rest) => realSetTimeout(fn, ms >= 15000 ? ms : 0, ...rest);

const reply = (body, type, status = 200) => new Response(body, { status, headers: { 'content-type': type, 'set-cookie': 'JSESSIONID=prueba' } });
const json = (value) => reply(JSON.stringify(value), 'application/json');
const html = (text) => reply(text, 'text/html');
const broken = () => reply('error', 'text/html', 500);
const usDate = (iso) => `${iso.slice(5, 7)}/${iso.slice(8, 10)}/${iso.slice(0, 4)}`;

function bannerRow(s, term) {
  return {
    courseReferenceNumber: s.n, subjectCourse: s.c, sequenceNumber: s.s, courseTitle: s.t, creditHours: s.cr,
    campusDescription: s.ca, instructionalMethodDescription: s.f,
    maximumEnrollment: s.max, enrollment: s.en, seatsAvailable: s.av,
    reservedSeatSummary: s.rs ? { maximumEnrollmentReserved: s.rs[0], seatsAvailableReserved: s.rs[1], maximumEnrollmentUnreserved: s.rs[2], seatsAvailableUnreserved: s.rs[3] } : null,
    faculty: s.p.map((displayName, i) => ({ displayName, primaryIndicator: i === 0 })),
    meetingsFaculty: s.m.map(([meetingType, days, begin, end]) => ({
      meetingTime: {
        meetingType, ...Object.fromEntries(days.map((d) => [DAYS[d], true])),
        beginTime: begin.replace(':', ''), endTime: end.replace(':', ''), startDate: usDate(term.start), endDate: usDate(term.end),
      },
    })),
  };
}

function buscacursos(url) {
  if (fails.has('buscacursos')) return broken();
  const [year, period] = url.searchParams.get('cxml_semestre').split('-');
  const term = world.terms[`${year}${{ 1: 20, 2: 22, 3: 24 }[period]}`];
  const rows = (term?.sections ?? []).filter((s) => s.c.startsWith(url.searchParams.get('cxml_sigla')))
    .map((s) => `<tr class="resultadosRowPar"><td>${s.n}</td><td>${s.c}</td><td>${s.p[0]}</td></tr>`);
  return html(`<table><tr><th>NRC</th><th>Sigla</th><th>Profesor</th></tr>${rows.join('')}</table>`);
}

function details(endpoint, form) {
  if (fails.has('detalles')) return broken();
  const code = world.terms[form.get('term')]?.sections.find((s) => s.n === form.get('courseReferenceNumber'))?.c;
  if (world.sinRespuesta?.includes(code)) return broken();
  // The scripts only accept a name whose first word matches the section's title ("Curso …").
  if (endpoint === 'getSyllabus') return html(`<p>CURSO: CURSO COMPLETO ${code}</p><p>${'Contenidos del programa. '.repeat(15)}</p>`);
  if (endpoint === 'getCourseDescription') return html(`Descripción del curso ${code}, con sus contenidos principales.`);
  const req = world.req?.[code]?.match(/^([A-Z]+)(\w+)$/);
  if (!req) return html('No prerequisite information available.');
  return html(`<table class="basePreqTable"><tbody><tr>${['', '', '', '', req[1], req[2], '', '', ''].map((x) => `<td>${x}</td>`).join('')}</tr></tbody></table>`);
}

globalThis.fetch = async (input, options = {}) => {
  const url = new URL(input), q = url.searchParams, endpoint = url.pathname.split('/').pop();
  // Telegram: each call goes to the file in TELEGRAM_FALSO, one JSON per line; a sent message gets the next number.
  if (url.hostname === 'api.telegram.org') {
    const file = process.env.TELEGRAM_FALSO, id = existsSync(file) ? readFileSync(file, 'utf8').split('\n').length : 1;
    appendFileSync(file, `${JSON.stringify({ method: endpoint, id, ...JSON.parse(options.body) })}\n`);
    return json({ ok: true, result: { message_id: id } });
  }
  if (url.hostname === 'buscacursos.uc.cl') return buscacursos(url);
  if (url.hostname === 'catalogo.uc.cl') return html('sin ficha');
  if (url.hostname !== 'registration9.uc.cl') throw new Error(`Pedido no previsto en las pruebas: ${url}`);
  switch (endpoint) {
    case 'termSelection': case 'classSearch': return html('<html></html>');
    case 'resetDataForm': case 'search': return json({});
    case 'getTerms':
      if (fails.has('periodos')) return broken();
      return json(Object.keys(world.terms).sort().reverse().map((code) => ({ code, description: `Semestre ${code}` })));
    case 'get_subject':
      return json(Object.entries(world.terms[q.get('term')]?.subjects ?? {}).map(([code, name]) => ({ code, description: `${code} ${name}` })));
    case 'searchResults': {
      const term = world.terms[q.get('txt_term')];
      const subject = q.get('txt_subject'), course = q.get('txt_subjectcoursecombo'), area = q.get('txt_attribute');
      const found = (term?.sections ?? []).filter((s) => (!subject || /^[A-Z]+/.exec(s.c)[0] === subject)
        && (!course || s.c === course) && (!area || s.a?.includes(area)));
      const offset = Number(q.get('pageOffset')), size = Number(q.get('pageMaxSize'));
      return json({ success: true, totalCount: found.length, data: found.slice(offset, offset + size).map((s) => bannerRow(s, term)) });
    }
    case 'getSyllabus': case 'getCourseDescription': case 'getSectionPrerequisites':
      return details(endpoint, new URLSearchParams(options.body));
    default:
      if (endpoint.startsWith('get_')) return json([]);
      throw new Error(`Pedido no previsto en las pruebas: ${url}`);
  }
};

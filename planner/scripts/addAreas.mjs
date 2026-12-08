// One-off: tag each section in planner/data.json with its formación general area(s) from Banner's attribute filter.
import { readFileSync, writeFileSync } from 'node:fs';
import { createAnonymousUcSession, searchCourse } from '../../backend/ucClient.js';
const path = process.argv[2];
const data = JSON.parse(readFileSync(path, 'utf8'));
const AREAS = { ARTS: 'Artes', CTEC: 'Ciencia y Tecnología', CSOC: 'Ciencias Sociales', EISU: 'Ecología Integral y Sustentabilidad', FFIL: 'Formación Filosófica', FTEO: 'Formación Teológica', HUMS: 'Humanidades', PMAT: 'Pensamiento Matemático', SBIE: 'Salud y Bienestar' };
const session = await createAnonymousUcSession();
const tag = new Map();
for (const code of Object.keys(AREAS)) {
  let offset = 0, total = Infinity, got = 0;
  while (offset < total) {
    const r = await searchCourse({ term: data.term, session, pageOffset: offset, pageMaxSize: 500, filters: { attribute: code } });
    total = r.totalCount;
    if (!r.sections.length) break;
    offset += r.sections.length;
    for (const s of r.sections) { if (!tag.has(s.nrc)) tag.set(s.nrc, []); tag.get(s.nrc).push(code); got++; }
  }
  console.error(code, got);
}
let n = 0;
for (const s of data.sections) { if (tag.has(s.n)) { s.a = tag.get(s.n); n++; } }
data.areas = AREAS;
writeFileSync(path, JSON.stringify(data));
console.error(`etiquetadas ${n} secciones; ${[...tag.values()].filter((v) => v.length > 1).length} con más de un área; sin match en la foto: ${[...tag.keys()].filter((k) => !data.sections.some((s) => s.n === k)).length}`);

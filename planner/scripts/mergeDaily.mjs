// Daily refresh: take a fresh dumpRaw output and keep the slow-changing fields
// (areas, desc, full, req, reqNames, hist, ...) from the existing data.json.
// Usage: node mergeDaily.mjs <data.json> <data.new.json>
// Writes the merged result into <data.json>, unless sections/subjects are unchanged.
import { readFileSync, writeFileSync } from 'node:fs';

const [oldPath, newPath] = process.argv.slice(2);
const old = JSON.parse(readFileSync(oldPath, 'utf8'));
const fresh = JSON.parse(readFileSync(newPath, 'utf8'));

if (!Array.isArray(fresh.sections) || !fresh.sections.length) {
  console.error('Descartado: el archivo nuevo no tiene secciones.');
  process.exit(1);
}
if (fresh.term !== old.term) {
  console.error(`El semestre cambió (${old.term} -> ${fresh.term}); usa la actualización completa.`);
  process.exit(1);
}
// A TAV (AAAA24) is small and really loses many sections to cancellations before classes start, sometimes whole
// subjects. With the regular limits it would be rejected every day from then on, so it gets a lower floor and lost
// subjects are only reported. dumpRaw already aborts if a subject comes back incomplete.
const tav = String(old.term).endsWith('24');
const ratio = Number(process.env.MIN_SECTION_RATIO ?? (tav ? 0.6 : 0.9));
const accept = process.env.ACEPTAR_BAJA === '1'; // syncTerms: the same drop was seen several days in a row
if (!accept && fresh.sections.length < old.sections.length * ratio) {
  console.error(`Descartado: ${fresh.sections.length} secciones nuevas vs ${old.sections.length} actuales (< ${(ratio * 100).toFixed(0)}%, MIN_SECTION_RATIO=${ratio}).`);
  process.exit(1);
}
const subjCount = (secs) => { const m = new Map(); for (const s of secs) { const k = /^[A-Za-z]+/.exec(s.c || '')?.[0]; if (k) m.set(k, (m.get(k) || 0) + 1); } return m; };
const oldSubj = subjCount(old.sections), newSubj = subjCount(fresh.sections);
const lost = [...oldSubj].filter(([k, n]) => n >= 5 && !newSubj.get(k)).map(([k, n]) => `${k} (${n})`);
if (lost.length && (tav || accept)) console.log(`Aviso: materias con >=5 secciones antes y 0 ahora: ${lost.join(', ')}.`);
else if (lost.length) {
  console.error(`Descartado: materias con >=5 secciones antes y 0 ahora: ${lost.join(', ')}.`);
  process.exit(1);
}

// Per-section fields that dumpRaw does not produce (e.g. "a" = formación general areas from addAreas)
// are carried over from the previous section with the same NRC.
const oldByNrc = new Map(old.sections.map((s) => [s.n, s]));
let carried = 0;
for (const s of fresh.sections) {
  const prev = oldByNrc.get(s.n);
  if (!prev) continue;
  for (const k of Object.keys(prev)) if (!(k in s)) { s[k] = prev[k]; carried++; }
}
console.log(`Campos por sección conservados: ${carried}`);

// Key-order-insensitive comparison (carried fields land after the fresh ones).
const canon = (v) => JSON.stringify(v, (_, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, x[k]])) : x));
if (canon(fresh.sections) === canon(old.sections) && canon(fresh.subjects) === canon(old.subjects)
  && (!fresh.termName || fresh.termName === old.termName) && (!fresh.dates || canon(fresh.dates) === canon(old.dates))) {
  console.log('Sin cambios en secciones; data.json no se toca.');
  process.exit(0);
}

// Courses that appear now but were not in the previous data (no cached requisites/descriptions for them).
const known = new Set(old.sections.map((s) => s.c));
const missing = [...new Set(fresh.sections.map((s) => s.c))].filter((c) => !known.has(c));
if (missing.length) console.log(`Aviso: ${missing.length} ramos nuevos sin requisitos/descripción guardados: ${missing.slice(0, 15).join(', ')}`);

const merged = { ...old, term: fresh.term, termName: fresh.termName || old.termName, snapshot: fresh.snapshot, dates: fresh.dates || old.dates, subjects: fresh.subjects, sections: fresh.sections };
writeFileSync(oldPath, JSON.stringify(merged));
console.log(`Secciones: ${old.sections.length} -> ${fresh.sections.length}`);

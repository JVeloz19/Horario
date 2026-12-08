// Daily refresh: take a fresh dumpRaw output and keep the slow-changing fields
// (areas, desc, full, req, reqNames, hist, ...) from the existing data.json.
// Usage: node mergeDaily.mjs <data.json> <data.new.json>
// Writes the merged result into <data.json>, unless sections/subjects are unchanged.
import { readFileSync, writeFileSync } from 'node:fs';

const [oldPath, newPath] = process.argv.slice(2);
const old = JSON.parse(readFileSync(oldPath, 'utf8'));
const fresh = JSON.parse(readFileSync(newPath, 'utf8'));

if (!Array.isArray(fresh.sections) || fresh.sections.length < old.sections.length * 0.5) {
  console.error(`Descartado: ${fresh.sections?.length ?? 0} secciones nuevas vs ${old.sections.length} actuales.`);
  process.exit(1);
}
if (fresh.term !== old.term) {
  console.error(`El semestre cambió (${old.term} -> ${fresh.term}); usa la actualización completa.`);
  process.exit(1);
}

if (JSON.stringify(fresh.sections) === JSON.stringify(old.sections) && JSON.stringify(fresh.subjects) === JSON.stringify(old.subjects)) {
  console.log('Sin cambios en secciones; data.json no se toca.');
  process.exit(0);
}

// Courses that appear now but were not in the previous data (no cached requisites/descriptions for them).
const known = new Set(old.sections.map((s) => s.c));
const missing = [...new Set(fresh.sections.map((s) => s.c))].filter((c) => !known.has(c));
if (missing.length) console.log(`Aviso: ${missing.length} ramos nuevos sin requisitos/descripción guardados (corre la actualización completa): ${missing.slice(0, 15).join(', ')}`);

const merged = { ...old, term: fresh.term, termName: fresh.termName, snapshot: fresh.snapshot, subjects: fresh.subjects, sections: fresh.sections };
writeFileSync(oldPath, JSON.stringify(merged));
console.log(`Secciones: ${old.sections.length} -> ${fresh.sections.length}`);

// Rebuild planner/terms.json from data.json (latest term) and every planner/terms/<code>.json, newest first.
// Only term files cleaned by fixProfsBuscacursos (profsFrom === 'buscacursos') are listed.
// Usage (from planner/): node scripts/buildTerms.mjs
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';

const LABEL = { 20: 'Primer Semestre', 22: 'Segundo Semestre', 24: 'TAV' };
const nameOf = (d) => d.termName || `${String(d.term).slice(0, 4)} ${LABEL[String(d.term).slice(4)] ?? ''}`.trim();

const latest = JSON.parse(readFileSync('data.json', 'utf8'));
const out = [{ code: String(latest.term), name: nameOf(latest), file: 'data.json' }];
const skipped = [];
for (const f of readdirSync('terms').filter((x) => /^\d{6}\.json$/.test(x))) {
  const d = JSON.parse(readFileSync(`terms/${f}`, 'utf8'));
  if (String(d.term) >= String(latest.term)) { skipped.push(`${f} (no es anterior a ${latest.term})`); continue; }
  if (d.profsFrom !== 'buscacursos') { skipped.push(`${f} (sin limpiar profesores)`); continue; }
  out.push({ code: String(d.term), name: nameOf(d), file: `terms/${f}` });
}
out.sort((a, b) => b.code.localeCompare(a.code));
writeFileSync('terms.json', JSON.stringify(out, null, 1));
console.log(`terms.json: ${out.length} semestres (${out.at(-1).code} … ${out[0].code})`);
if (skipped.length) console.log(`Omitidos: ${skipped.join(', ')}`);

// Rebuild planner/terms.json from data.json (latest term) and every planner/terms/<code>.json, newest first.
// Lists every terms/<code>.json: frozen ones (profsFrom set by syncTerms) and live ones (still refreshed daily).
// Usage (from planner/): node scripts/buildTerms.mjs
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';

const LABEL = { 20: 'Primer Semestre', 22: 'Segundo Semestre', 24: 'TAV' };
const nameOf = (d) => d.termName || `${String(d.term).slice(0, 4)} ${LABEL[String(d.term).slice(4)] ?? ''}`.trim();

const latest = JSON.parse(readFileSync('data.json', 'utf8'));
// added: day syncTerms added the term (the page announces it for a week).
const entry = (d, file) => ({ code: String(d.term), name: nameOf(d), file, ...(d.added ? { added: d.added } : {}) });
const out = [entry(latest, 'data.json')];
const skipped = [];
for (const f of readdirSync('terms').filter((x) => /^\d{6}\.json$/.test(x))) {
  const d = JSON.parse(readFileSync(`terms/${f}`, 'utf8'));
  // A TAV (AAAA24) can sort after data.json's semester and still be a separate term; only the same code is skipped.
  if (String(d.term) === String(latest.term)) { skipped.push(`${f} (es el mismo semestre que data.json)`); continue; }
  if (!Array.isArray(d.sections) || !d.sections.length) { skipped.push(`${f} (sin secciones)`); continue; }
  out.push(entry(d, `terms/${f}`));
}
out.sort((a, b) => b.code.localeCompare(a.code));
writeFileSync('terms.json', JSON.stringify(out, null, 1));
console.log(`terms.json: ${out.length} semestres (${out.at(-1).code} … ${out[0].code})`);
if (skipped.length) console.log(`Omitidos: ${skipped.join(', ')}`);

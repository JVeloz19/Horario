// Monthly refresh of the course programs, with a record of which ones changed.
//
// Downloads every program again (addProgramas.mjs, into an empty temp folder so nothing old is carried over),
// hashes each course's text and compares it with the previous download:
//   planner/programas-hist/hashes.json   { SIGLA: { h: sha256, desde: first seen, cambio: last change } }
//   planner/programas-hist/cambios.json  [ { fecha, nuevos: [], cambiados: [], quitados: [] }, … ]  (newest last)
// If anything changed, planner/programas/ is replaced by the new download. The hash is of the text with
// whitespace collapsed, so a change in spacing or line breaks alone does not count.
// The history lives outside planner/programas/ so it is not published with the site.
//
// Usage (from the repo root): node planner/scripts/syncProgramas.mjs [--no-download <folder>]
//   --no-download <folder>  compare against an existing download instead of downloading (for testing)
// SYNC_SUMMARY=<file> writes a one-line summary there (commit message), and GITHUB_STEP_SUMMARY gets the report.
import { readFileSync, writeFileSync, readdirSync, mkdirSync, mkdtempSync, rmSync, existsSync, copyFileSync, appendFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';

const PLANNER = join(dirname(fileURLToPath(import.meta.url)), '..');
const PROG = join(PLANNER, 'programas');
const HIST = join(PLANNER, 'programas-hist');
const MIN_RATIO = 0.8; // a download with fewer than 80% of the previous programs is treated as broken
const today = new Date().toISOString().slice(0, 10);
const readJson = (p) => JSON.parse(readFileSync(p, 'utf8'));
const hashOf = (text) => createHash('sha256').update(String(text).replace(/\s+/g, ' ').trim()).digest('hex');

// { SIGLA: text } from a programas folder (every <PREFIX>.json except index.json).
function load(dir) {
  const out = {};
  if (!existsSync(dir)) return out;
  for (const f of readdirSync(dir).filter((x) => x.endsWith('.json') && x !== 'index.json')) {
    for (const [code, p] of Object.entries(readJson(join(dir, f)))) out[code] = p.text;
  }
  return out;
}

const args = process.argv.slice(2);
let fresh = args[0] === '--no-download' ? args[1] : null;
const tmp = mkdtempSync(join(tmpdir(), 'programas-'));
process.on('exit', () => rmSync(tmp, { recursive: true, force: true }));
if (!fresh) {
  fresh = join(tmp, 'programas');
  execFileSync(process.execPath, [join(PLANNER, 'scripts', 'addProgramas.mjs'), join(PLANNER, 'data.json'), fresh], { stdio: 'inherit' });
}

const before = load(PROG), after = load(fresh);
const nBefore = Object.keys(before).length, nAfter = Object.keys(after).length;
console.log(`Programas: ${nBefore} antes, ${nAfter} ahora`);
if (nAfter < nBefore * MIN_RATIO) {
  console.log(`::error::La descarga trajo ${nAfter} programas, menos del ${MIN_RATIO * 100} % de los ${nBefore} actuales; no se reemplaza nada.`);
  process.exit(1);
}

// First run: the hashes of the programs already in the repo are the baseline, dated by their download.
mkdirSync(HIST, { recursive: true });
const hashesPath = join(HIST, 'hashes.json'), cambiosPath = join(HIST, 'cambios.json');
let hashes = existsSync(hashesPath) ? readJson(hashesPath) : null;
if (!hashes) {
  const since = (existsSync(join(PROG, 'index.json')) && readJson(join(PROG, 'index.json')).snapshot?.slice(0, 10)) || today;
  hashes = Object.fromEntries(Object.entries(before).map(([c, t]) => [c, { h: hashOf(t), desde: since, cambio: since }]));
  console.log(`Línea base: ${Object.keys(hashes).length} hashes de la descarga del ${since}`);
}
const cambios = existsSync(cambiosPath) ? readJson(cambiosPath) : [];

const nuevos = [], cambiados = [], quitados = [];
for (const [code, text] of Object.entries(after)) {
  const h = hashOf(text), prev = hashes[code];
  if (!prev) { nuevos.push(code); hashes[code] = { h, desde: today, cambio: today }; }
  else if (prev.h !== h) { cambiados.push(code); hashes[code] = { ...prev, h, cambio: today }; }
}
for (const code of Object.keys(hashes)) if (!(code in after)) { quitados.push(code); delete hashes[code]; }
const sortObj = (o) => Object.fromEntries(Object.keys(o).sort().map((k) => [k, o[k]]));

const changed = nuevos.length + cambiados.length + quitados.length > 0;
if (changed) {
  cambios.push({ fecha: today, nuevos: nuevos.sort(), cambiados: cambiados.sort(), quitados: quitados.sort() });
  // Replace the published programs with the new download.
  for (const f of readdirSync(PROG).filter((x) => x.endsWith('.json'))) rmSync(join(PROG, f));
  for (const f of readdirSync(fresh).filter((x) => x.endsWith('.json'))) copyFileSync(join(fresh, f), join(PROG, f));
}
writeFileSync(hashesPath, JSON.stringify(sortObj(hashes), null, 0).replace(/},"/g, '},\n"'));
writeFileSync(cambiosPath, JSON.stringify(cambios, null, 1));

const line = changed
  ? `Programas: ${cambiados.length} cambiados, ${nuevos.length} nuevos, ${quitados.length} quitados`
  : '';
const list = (name, xs) => (xs.length ? `- ${name} (${xs.length}): ${xs.slice(0, 60).join(', ')}${xs.length > 60 ? ', …' : ''}` : '');
const report = [`Programas: ${nAfter} (antes ${nBefore})`, list('Cambiados', cambiados), list('Nuevos', nuevos), list('Quitados', quitados)].filter(Boolean);
console.log(report.join('\n') || 'Sin cambios');
if (process.env.SYNC_SUMMARY) writeFileSync(process.env.SYNC_SUMMARY, line);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `## Programas\n\n${report.join('\n')}\n${changed ? '' : '\nSin cambios desde la descarga anterior.\n'}`);

// Monthly refresh of the course programs, with a record of which ones changed.
//
// Downloads the programs of the courses in data.json again (addProgramas.mjs, into an empty temp folder), hashes each
// course's text and compares it with the previous download:
//   planner/programas-hist/hashes.json   { SIGLA: { h: sha256, desde: first seen, cambio: last change } }
//   planner/programas-hist/cambios.json  [ { fecha, nuevos: [], cambiados: [] }, … ]  (newest last)
// If anything changed, the new and changed programs are written over planner/programas/. Nothing is ever removed: a
// program that was not downloaded (failed request, or the course is not offered in data.json's semester, which other
// semesters on the page still show) keeps its last version. The hash is of the text with
// whitespace collapsed, so a change in spacing or line breaks alone does not count.
// The history lives outside planner/programas/ so it is not published with the site.
//
// Usage (from the repo root): node planner/scripts/syncProgramas.mjs [--no-download <folder>]
//   --no-download <folder>  compare against an existing download instead of downloading (for testing)
// SYNC_SUMMARY=<file> writes a one-line summary there (commit message), and GITHUB_STEP_SUMMARY gets the report.
// SYNC_RESULT=<file> writes what happened as JSON, for the Telegram notices (avisos.mjs).
import { readFileSync, writeFileSync, readdirSync, mkdirSync, mkdtempSync, rmSync, existsSync, appendFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';

const PLANNER = join(dirname(fileURLToPath(import.meta.url)), '..');
const PROG = join(PLANNER, 'programas');
const HIST = join(PLANNER, 'programas-hist');
const MIN_RATIO = 0.8; // fewer than 80% of the offered courses that had a program: broken download
const today = new Date().toISOString().slice(0, 10);
const readJson = (p) => JSON.parse(readFileSync(p, 'utf8'));
const hashOf = (text) => createHash('sha256').update(String(text).replace(/\s+/g, ' ').trim()).digest('hex');

// { SIGLA: { src, text } } from a programas folder (every <PREFIX>.json except index.json).
function load(dir) {
  const out = {};
  if (!existsSync(dir)) return out;
  for (const f of readdirSync(dir).filter((x) => x.endsWith('.json') && x !== 'index.json')) {
    Object.assign(out, readJson(join(dir, f)));
  }
  return out;
}

// ok: false until the end, so a failure anywhere is recorded.
const saveResult = (r) => { if (process.env.SYNC_RESULT) writeFileSync(process.env.SYNC_RESULT, JSON.stringify({ tipo: 'programas', ...r })); };
saveResult({ ok: false });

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
console.log(`Programas: ${nBefore} guardados, ${nAfter} descargados`);
// Only the courses of data.json are downloaded, so the floor is measured against those, not against everything kept.
const offered = new Set(readJson(join(PLANNER, 'data.json')).sections.map((s) => s.c));
const expected = Object.keys(before).filter((c) => offered.has(c));
const got = expected.filter((c) => c in after).length;
if (!nAfter || got < expected.length * MIN_RATIO) {
  console.log(`::error::La descarga trajo ${got} de los ${expected.length} programas que ya había para este semestre (menos del ${MIN_RATIO * 100} %); no se cambia nada.`);
  process.exit(1);
}

// First run: the hashes of the programs already in the repo are the baseline, dated by their download.
mkdirSync(HIST, { recursive: true });
const hashesPath = join(HIST, 'hashes.json'), cambiosPath = join(HIST, 'cambios.json');
let hashes = existsSync(hashesPath) ? readJson(hashesPath) : null;
if (!hashes) {
  const since = (existsSync(join(PROG, 'index.json')) && readJson(join(PROG, 'index.json')).snapshot?.slice(0, 10)) || today;
  hashes = Object.fromEntries(Object.entries(before).map(([c, p]) => [c, { h: hashOf(p.text), desde: since, cambio: since }]));
  console.log(`Línea base: ${Object.keys(hashes).length} hashes de la descarga del ${since}`);
}
const cambios = existsSync(cambiosPath) ? readJson(cambiosPath) : [];

const nuevos = [], cambiados = [];
for (const [code, p] of Object.entries(after)) {
  const h = hashOf(p.text), prev = hashes[code];
  if (!prev) { nuevos.push(code); hashes[code] = { h, desde: today, cambio: today }; }
  else if (prev.h !== h) { cambiados.push(code); hashes[code] = { ...prev, h, cambio: today }; }
}
const sortObj = (o) => Object.fromEntries(Object.keys(o).sort().map((k) => [k, o[k]]));

const changed = nuevos.length + cambiados.length > 0;
if (changed) {
  cambios.push({ fecha: today, nuevos: nuevos.sort(), cambiados: cambiados.sort() });
  // Write the new and changed programs over the published ones, one file per subject and first digit.
  const byPrefix = {};
  for (const code of [...nuevos, ...cambiados]) (byPrefix[code.match(/^[A-Z]+\d?/)[0]] ??= {})[code] = after[code];
  mkdirSync(PROG, { recursive: true });
  for (const [pre, progs] of Object.entries(byPrefix)) {
    const f = join(PROG, `${pre}.json`);
    writeFileSync(f, JSON.stringify({ ...(existsSync(f) ? readJson(f) : {}), ...progs }));
  }
  const codes = [...new Set([...Object.keys(before), ...Object.keys(after)])].sort();
  writeFileSync(join(PROG, 'index.json'), JSON.stringify({ snapshot: new Date().toISOString(), codes }));
}
writeFileSync(hashesPath, JSON.stringify(sortObj(hashes), null, 0).replace(/},"/g, '},\n"'));
writeFileSync(cambiosPath, JSON.stringify(cambios, null, 1));

const line = changed
  ? `Programas: ${cambiados.length} cambiados, ${nuevos.length} nuevos`
  : '';
const list = (name, xs) => (xs.length ? `- ${name} (${xs.length}): ${xs.slice(0, 60).join(', ')}${xs.length > 60 ? ', …' : ''}` : '');
const missed = expected.filter((c) => !(c in after)).sort();
const report = [`Programas: ${nAfter} descargados (antes había ${nBefore})`, list('Cambiados', cambiados), list('Nuevos', nuevos), list('No se pudieron bajar; se conserva la versión anterior', missed)].filter(Boolean);
console.log(report.join('\n') || 'Sin cambios');
if (process.env.SYNC_SUMMARY) writeFileSync(process.env.SYNC_SUMMARY, line);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `## Programas\n\n${report.join('\n')}\n${changed ? '' : '\nSin cambios desde la descarga anterior.\n'}`);
saveResult({ ok: true, nuevos: nuevos.length, cambiados: cambiados.length });

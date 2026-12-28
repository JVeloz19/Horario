// Keeps every semester the planner shows in sync, with no manual steps (the workflow runs --detect every 8 hours
// and --refresh once a day):
//
//   1. Detects new terms in Banner: the next regular semester after data.json's, and the TAV (summer) terms of
//      data.json's year and the year before. A term counts as published when Banner returns sections for it.
//   2. New regular semester (≥ NEW_MIN_RATIO of data.json's sections): it gets the full download and enrichment
//      (names, descriptions, requisites…) and becomes data.json. The previous data.json moves to
//      terms/<code>.json without the enrichment (the page borrows it from data.json) and stays live.
//   3. New TAV: downloaded with its FG areas into terms/<code>.json, live. It never replaces data.json, even
//      though TAV codes (AAAA24) can sort after the next semester's.
//   4. Every live term (data.json and the terms/ files without profsFrom) gets the daily refresh: sections and
//      seats from Banner, FG areas, merged with mergeDaily (which keeps the slow fields and rejects partial dumps).
//   5. A live term in terms/ whose classes ended FREEZE_AFTER_DAYS ago is frozen: professors from Buscacursos
//      (Banner adds TAs to past terms), profsFrom set, and never touched again. If Buscacursos keeps failing,
//      after FREEZE_FALLBACK_DAYS it is frozen with Banner's primary instructors.
//   6. terms.json is rebuilt.
//
// A step that fails is reported and the rest still runs; the exit code is 1 if anything failed, so the workflow
// can publish what did work and still flag the run. Files are only written once a step has fully succeeded.
//
// Usage (from the repo root): node planner/scripts/syncTerms.mjs [--detect | --refresh] [--full] [--dry-run]
//   --detect   steps 1-3 and 6 only: look for new terms (cheap when there is none; the workflow runs it every 8 hours)
//   --refresh  steps 4-6 only: daily refresh of the live terms, and freezing the ones whose classes ended
//   (neither)  everything
//   --full     with the refresh, also re-run the slow enrichment of data.json (names, descriptions, requisites);
//              ignored with --detect
//   --dry-run  only detect and report; writes nothing
// SYNC_SUMMARY=<file> writes a one-line summary there (commit message), and GITHUB_STEP_SUMMARY gets the report.
// SYNC_RESULT=<file> writes what happened as JSON, for the Telegram notices (avisos.mjs).
import { readFileSync, writeFileSync, readdirSync, mkdtempSync, rmSync, copyFileSync, appendFileSync, renameSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { createAnonymousUcSession, searchCourse } from '../../backend/ucClient.js';

const PLANNER = join(dirname(fileURLToPath(import.meta.url)), '..');
const SCRIPTS = join(PLANNER, 'scripts');
const DATA = join(PLANNER, 'data.json');
const TERMS_DIR = join(PLANNER, 'terms');
const args = new Set(process.argv.slice(2));
const FULL = args.has('--full'), DRY = args.has('--dry-run');
const DETECT = !args.has('--refresh'), REFRESH = !args.has('--detect');

const NEW_MIN_RATIO = 0.3;        // a new semester replaces data.json once it has 30% of its sections
const FREEZE_AFTER_DAYS = 21;     // classes end → exams → freeze
const FREEZE_FALLBACK_DAYS = 45;  // Buscacursos still failing by then → freeze with Banner's primaries
const ENRICH = ['addAreas', 'addNames', 'addDesc', 'addReq', 'fixReq', 'addCoreq', 'addHistory', 'addReqNames', 'addCatalogNames'];
const ENRICH_KEYS = ['desc', 'full', 'req', 'reqNames', 'hist'];

const LABEL = { 20: 'Primer Semestre', 22: 'Segundo Semestre', 24: 'TAV' };
const year = (code) => Number(code.slice(0, 4));
const kind = (code) => code.slice(4);
const isRegular = (code) => kind(code) === '20' || kind(code) === '22';
const defaultName = (code) => `${code.slice(0, 4)} ${LABEL[kind(code)] ?? ''}`.trim();
const nextRegular = (code) => (kind(code) === '20' ? `${year(code)}22` : `${year(code) + 1}20`);

const readJson = (p) => JSON.parse(readFileSync(p, 'utf8'));
// Write to a temp file and rename, so a killed run never leaves a half-written JSON behind.
const writeJson = (p, v) => { if (DRY) return; writeFileSync(`${p}.tmp`, JSON.stringify(v)); renameSync(`${p}.tmp`, p); };
const copyJson = (from, to) => writeJson(to, readJson(from));
const todayIso = new Date().toISOString().slice(0, 10);
const daysSince = (iso) => Math.floor((Date.parse(todayIso) - Date.parse(iso)) / 86400000);
// End of classes: dates[1] from dumpRaw (ISO), else a conservative guess from the term code.
const GUESS_END = { 20: (y) => `${y}-07-15`, 22: (y) => `${y}-12-15`, 24: (y) => `${y + 1}-02-15` };
function classesEnd(d) {
  const iso = d.dates?.[1];
  if (/^\d{4}-\d{2}-\d{2}$/.test(iso || '') && Number.isFinite(Date.parse(iso))) return { end: iso, guessed: false };
  const g = GUESS_END[kind(String(d.term))];
  return g ? { end: g(year(String(d.term))), guessed: true } : null;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const report = [];   // lines for the summary
const changes = [];  // short phrases for the commit message
let failed = false;
// What happened, for avisos.mjs. Written at the start too, so a run that dies halfway is told apart (terminado: false).
const result = { tipo: 'semestres', terminado: false, detectar: DETECT, actualizar: REFRESH, sinRespuesta: [], incompletos: [], nuevos: [], semestres: [], congelar: [] };
const saveResult = () => { if (process.env.SYNC_RESULT) writeFileSync(process.env.SYNC_RESULT, JSON.stringify(result)); };
saveResult();
const note = (msg) => { console.log(msg); report.push(msg); };
const fail = (msg) => { failed = true; console.log(`::error::${msg}`); report.push(`ERROR: ${msg}`); };
const warn = (msg) => { console.log(`::warning::${msg}`); report.push(`Aviso: ${msg}`); };
const run = (script, ...a) => execFileSync(process.execPath, [join(SCRIPTS, `${script}.mjs`), ...a], { stdio: 'inherit' });
async function step(title, fn) {
  console.log(`::group::${title}`);
  try { return await fn(); } catch (e) { fail(`${title}: ${e.message?.split('\n')[0] ?? e}`); return undefined; } finally { console.log('::endgroup::'); }
}

const tmp = mkdtempSync(join(tmpdir(), 'planner-sync-'));
process.on('exit', () => rmSync(tmp, { recursive: true, force: true }));

// Sections Banner has for a term (0 = not published). A new anonymous session per term: the term is selected
// server-side.
async function probe(term) {
  let last;
  for (let i = 0; i < 3; i++) {
    try {
      const session = await createAnonymousUcSession();
      const r = await searchCourse({ term, session, pageMaxSize: 1 });
      return r.totalCount ?? 0;
    } catch (e) { last = e; await sleep(2000 * (i + 1)); }
  }
  throw new Error(`no se pudo consultar ${term} en Banner: ${last?.message ?? last}`);
}
// Fresh dump of a term (+ FG areas) into the temp folder. areasOk = false if addAreas failed.
function dump(term, { areas = true } = {}) {
  const out = join(tmp, `${term}.json`);
  run('dumpRaw', term, out);
  let areasOk = !areas;
  if (areas) {
    try { run('addAreas', out); areasOk = true; } catch { warn(`${term}: no se pudieron bajar las áreas FG; se conservan las anteriores`); }
  }
  return { out, areasOk };
}

const principal = readJson(DATA);
principal.term = String(principal.term);
const files = new Map(); // code -> { path, data }
for (const f of readdirSync(TERMS_DIR).filter((x) => /^\d{6}\.json$/.test(x))) {
  const code = f.slice(0, 6);
  // A leftover copy of data.json's own term (e.g. a run killed mid-switch) is ignored; step 2 rewrites it.
  if (code === principal.term) { warn(`terms/${f} es el mismo semestre que data.json; se ignora`); continue; }
  files.set(code, { path: join(TERMS_DIR, f), data: readJson(join(TERMS_DIR, f)) });
}
const isLive = (code) => code === principal.term || (files.has(code) && !files.get(code).data.profsFrom);
note(`Semestre principal (data.json): ${principal.term}, ${principal.sections.length} secciones`);
note(`En vivo: ${[principal.term, ...[...files.keys()].filter((c) => isLive(c))].join(', ')} · congelados: ${[...files.keys()].filter((c) => !isLive(c)).join(', ') || 'ninguno'}`);

// ---- 1. Detect --------------------------------------------------------------------------------------------
const known = new Set([principal.term, ...files.keys()]);
const candidates = [nextRegular(principal.term), `${year(principal.term) - 1}24`, `${year(principal.term)}24`]
  .filter((c) => !known.has(c));
const found = new Map();
if (DETECT) await step('Detectar semestres nuevos en Banner', async () => {
  for (const c of candidates) {
    try {
      const n = await probe(c);
      note(`  ${c} (${defaultName(c)}): ${n} secciones en Banner`);
      if (n > 0) found.set(c, n);
    } catch (e) { fail(e.message); result.sinRespuesta.push(c); }
  }
});
const newPrincipal = [...found].find(([c, n]) => isRegular(c) && n >= principal.sections.length * NEW_MIN_RATIO)?.[0];
for (const [c, n] of found) {
  if (isRegular(c) && c !== newPrincipal) result.incompletos.push({ code: c, secciones: n, minimo: Math.ceil(principal.sections.length * NEW_MIN_RATIO) });
  if (isRegular(c) && c !== newPrincipal) note(`  ${c} todavía está incompleto (${n} secciones); se espera a que tenga al menos ${Math.ceil(principal.sections.length * NEW_MIN_RATIO)}`);
}
const newTavs = [...found.keys()].filter((c) => !isRegular(c));
if (DRY) {
  note(`Prueba (--dry-run): ${newPrincipal ? `${newPrincipal} pasaría a ser el principal. ` : ''}${newTavs.length ? `Se agregaría ${newTavs.join(', ')}.` : ''}`);
  process.exit(failed ? 1 : 0);
}

// ---- 2. New regular semester -> data.json -----------------------------------------------------------------
let replaced = false;
if (newPrincipal) {
  const res = { code: newPrincipal, ok: false };
  result.nuevos.push(res);
  await step(`Semestre nuevo ${newPrincipal}: descarga y datos completos`, async () => {
    const { out } = dump(newPrincipal, { areas: false });
    for (const s of ENRICH) { console.log(`--- ${s}`); run(s, out); }
    const nw = readJson(out);
    nw.term = String(nw.term);
    if (nw.term !== newPrincipal) throw new Error(`el archivo dice ${nw.term}`);
    if (nw.sections.length < principal.sections.length * NEW_MIN_RATIO) throw new Error(`solo ${nw.sections.length} secciones`);
    nw.termName ||= defaultName(newPrincipal);
    nw.added = todayIso; // the page announces it for a week
    // The old principal keeps its own sections and stays live in terms/ until its classes end.
    const old = Object.fromEntries(Object.entries(principal).filter(([k]) => !ENRICH_KEYS.includes(k)));
    const oldPath = join(TERMS_DIR, `${principal.term}.json`);
    writeJson(oldPath, old);
    writeJson(DATA, nw);
    files.set(principal.term, { path: oldPath, data: old });
    note(`${newPrincipal} es ahora el semestre principal (${nw.sections.length} secciones); ${principal.term} pasa a terms/`);
    changes.push(`nuevo ${newPrincipal}`);
    replaced = true;
    Object.assign(res, { ok: true, secciones: nw.sections.length });
  });
}

// ---- 3. New TAV ----------------------------------------------------------------------------------------------
for (const c of newTavs) {
  const res = { code: c, ok: false };
  result.nuevos.push(res);
  await step(`TAV nuevo ${c}: descarga`, async () => {
    const d = readJson(dump(c).out);
    d.term = String(d.term);
    if (d.term !== c || !d.sections.length) throw new Error('descarga vacía');
    d.termName ||= defaultName(c);
    d.added = todayIso; // the page announces it for a week
    const p = join(TERMS_DIR, `${c}.json`);
    writeJson(p, d);
    files.set(c, { path: p, data: d, fresh: true });
    note(`${c} agregado (${d.sections.length} secciones)`);
    changes.push(`nuevo ${c}`);
    Object.assign(res, { ok: true, secciones: d.sections.length });
  });
}

// ---- 4. Daily refresh of every live term ------------------------------------------------------------------
if (REFRESH) {
  const targets = [];
  if (!replaced) targets.push({ code: principal.term, path: DATA });
  for (const [code, f] of files) if (isLive(code) && !f.fresh && !(replaced && code === principal.term)) targets.push({ code, path: f.path });
  for (const { code, path } of targets) {
    const res = { code, ok: false };
    result.semestres.push(res);
    await step(`Actualizar ${code}${path === DATA ? ' (data.json)' : ''}`, async () => {
      const before = readFileSync(path, 'utf8');
      const prev = JSON.parse(before);
      Object.assign(res, { antes: prev.sections.length, fecha: prev.snapshot });
      const { out, areasOk } = dump(code);
      res.secciones = readJson(out).sections.length;
      if (path === DATA && FULL) {
        for (const s of ENRICH.filter((x) => x !== 'addAreas')) { console.log(`--- ${s}`); run(s, out); }
        const nw = readJson(out), old = JSON.parse(before);
        if (String(nw.term) !== String(old.term)) throw new Error(`el archivo nuevo es de ${nw.term}`);
        if (nw.sections.length < old.sections.length * 0.5) throw new Error(`muy pocas secciones (${nw.sections.length} de ${old.sections.length}); no se reemplaza`);
        nw.termName ||= old.termName;
        nw.areas ||= old.areas;
        if (!areasOk) { const prev = new Map(old.sections.map((x) => [x.n, x])); for (const x of nw.sections) if (!x.a && prev.get(x.n)?.a) x.a = prev.get(x.n).a; }
        writeJson(path, nw);
      } else {
        // mergeDaily writes in place: it works on a temp copy, which then replaces the real file atomically.
        const work = join(tmp, `merge-${code}.json`);
        writeFileSync(work, before);
        run('mergeDaily', work, out);
        if (readFileSync(work, 'utf8') !== before) copyJson(work, path);
      }
      if (readFileSync(path, 'utf8') !== before) changes.push(`${code}${path === DATA && FULL ? ' completo' : ''}`);
      if (path !== DATA) files.get(code).data = readJson(path);
      res.ok = true;
    });
  }
}

// ---- 5. Freeze live terms whose classes ended -------------------------------------------------------------
for (const [code, f] of REFRESH ? files : []) {
  if (!isLive(code) || f.fresh) continue;
  const ce = classesEnd(f.data);
  if (!ce) { warn(`${code}: no se sabe cuándo terminan sus clases; no se congela`); continue; }
  const { end } = ce;
  if (ce.guessed) note(`${code} no tiene fechas de clases; se estima el fin el ${end}`);
  const age = daysSince(end);
  if (age < FREEZE_AFTER_DAYS) continue;
  const res = { code, ok: false };
  result.congelar.push(res);
  await step(`Congelar ${code} (clases terminaron el ${end})`, async () => {
    const work = join(tmp, `freeze-${code}.json`);
    copyFileSync(f.path, work);
    try {
      run('fixProfsBuscacursos', work);
    } catch (e) {
      // Reported as an error (red run) so it is noticed before the fallback kicks in.
      if (age < FREEZE_FALLBACK_DAYS) { fail(`${code}: Buscacursos falló al congelar (${e.message.split('\n')[0]}); se reintenta mañana, y desde el día ${FREEZE_FALLBACK_DAYS} tras el fin de clases se congela con los profesores principales de Banner`); return; }
      const d = readJson(work);
      for (const s of d.sections) { if (s.p1 > 0) s.p = s.p.slice(0, s.p1); delete s.p1; }
      d.profsFrom = 'banner';
      writeFileSync(work, JSON.stringify(d));
      warn(`${code}: Buscacursos sigue fallando; se congela con los profesores principales de Banner`);
    }
    const d = readJson(work);
    if (!d.profsFrom) throw new Error('no quedó marcado como congelado');
    copyJson(work, f.path);
    f.data = d;
    note(`${code} congelado (profesores: ${d.profsFrom})`);
    changes.push(`congelado ${code}`);
    res.ok = true;
  });
}

// ---- 6. terms.json ----------------------------------------------------------------------------------------
await step('Reconstruir terms.json', async () => {
  execFileSync(process.execPath, [join(SCRIPTS, 'buildTerms.mjs')], { stdio: 'inherit', cwd: PLANNER });
});

result.terminado = true;
saveResult();
const summary = changes.length ? `Actualizar semestres: ${changes.join(', ')}` : '';
if (process.env.SYNC_SUMMARY) writeFileSync(process.env.SYNC_SUMMARY, summary);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `## Semestres\n\n${report.map((l) => `- ${l.trim()}`).join('\n')}\n`);
console.log(summary || 'Sin cambios');
process.exit(failed ? 1 : 0);

// Keeps every semester the planner shows in sync, with no manual steps (the workflow runs --detect every 8 hours
// and --refresh once a day):
//
//   1. Detects new terms in Banner: the next regular semester after data.json's, and the TAV (summer) terms of
//      data.json's year and the year before. A term counts as published when Banner returns sections for it.
//   2. New regular semester (≥ NEW_MIN_RATIO of data.json's sections): sections, names, descriptions and requisites
//      are downloaded (about 20 minutes) and it becomes data.json. If Banner fails for more than MAX_MISSING of the
//      courses, it is tried again on the next detection, but after PUBLISH_ANYWAY_HOURS it is published with what
//      there is: during enrolment an incomplete semester is better than none. The previous data.json moves to
//      terms/<code>.json, keeping the details of the courses the new one does not have (the page borrows the rest
//      from data.json), and stays live.
//   3. New TAV: downloaded with its FG areas into terms/<code>.json, live. It never replaces data.json, even
//      though TAV codes (AAAA24) can sort after the next semester's.
//   4. Every live term (data.json and the terms/ files without profsFrom) gets the daily refresh: sections and
//      seats from Banner, FG areas, merged with mergeDaily (which keeps the slow fields and rejects partial dumps).
//      A rejected drop that repeats DROP_DAYS days in a row is real, and accepted.
//   5. Whatever data.json lacks is completed, in every run: names, descriptions and requisites of the courses in
//      data.faltan (the ones that failed, and the ones that appeared later), the programs of a new semester, and the
//      slow extras (history of the requisites no longer offered, and their names in the UC catalog). Nothing here
//      blocks the rest: what fails or runs out of time continues in the next run.
//   6. A live term in terms/ whose classes ended FREEZE_AFTER_DAYS ago is frozen: professors from Buscacursos
//      (Banner adds TAs to past terms), or Banner's primary instructors if Buscacursos does not answer (it blocks
//      GitHub), profsFrom set, and never touched again.
//   7. terms.json is rebuilt.
// planner/estado.json remembers between runs when a semester was first seen and which drops were rejected.
//
// A step that fails is reported and the rest still runs; the exit code is 1 if anything failed, so the workflow
// can publish what did work and still flag the run. Files are only written once a step has fully succeeded.
//
// Usage (from the repo root): node planner/scripts/syncTerms.mjs [--detect | --refresh | --complete] [--full] [--dry-run]
//   --detect   steps 1-3, 5 and 7: look for new terms (cheap when there is none; the workflow runs it every 8 hours)
//   --refresh  steps 4-7: daily refresh of the live terms, and freezing the ones whose classes ended
//   --complete steps 5 and 7 only (the rehearsal, ensayo.mjs, uses it)
//   (none)     everything
//   --full     with the refresh, ask again for the names, descriptions, requisites and extras of every course of data.json
//              (what Banner does not answer keeps its value); ignored with --detect
//   --dry-run  only detect and report; writes nothing
// SYNC_SUMMARY=<file> writes a one-line summary there (commit message), and GITHUB_STEP_SUMMARY gets the report.
// SYNC_RESULT=<file> writes what happened as JSON, for the Telegram notices (avisos.mjs).
import { existsSync, readFileSync, writeFileSync, readdirSync, mkdtempSync, rmSync, copyFileSync, appendFileSync, renameSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { createAnonymousUcSession, searchCourse } from '../../backend/ucClient.js';

const PLANNER = join(dirname(fileURLToPath(import.meta.url)), '..');
const SCRIPTS = join(PLANNER, 'scripts');
const DATA = join(PLANNER, 'data.json');
const TERMS_DIR = join(PLANNER, 'terms');
const STATE = join(PLANNER, 'estado.json');
const args = new Set(process.argv.slice(2));
const FULL = args.has('--full'), DRY = args.has('--dry-run');
const COMPLETE = args.has('--complete');
const DETECT = !COMPLETE && !args.has('--refresh'), REFRESH = !COMPLETE && !args.has('--detect');

const NEW_MIN_RATIO = 0.3;        // a new semester replaces data.json once it has 30% of its sections
const FREEZE_AFTER_DAYS = 21;     // classes end → exams → freeze
const MAX_MISSING = 0.05;         // a new semester with more courses unanswered than this waits…
const PUBLISH_ANYWAY_HOURS = 48;  // …but not longer than this
const DROP_DAYS = 3;              // a rejected drop in sections seen this many days is accepted…
const DROP_FLOOR = 0.5;           // …unless less than half is left
const DETAILS = { full: 'addNames', desc: 'addDesc', req: 'addReq' }; // field of data.json -> script that fills it
const PER_COURSE = ['desc', 'full', 'req'];
const ENRICH_KEYS = [...PER_COURSE, 'reqNames', 'hist', 'sinHist', 'sinFicha', 'faltan'];
const MINUTES = 60000;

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
const run = (script, ...a) => runWith({}, script, ...a);
const runWith = (options, script, ...a) => execFileSync(process.execPath, [join(SCRIPTS, `${script}.mjs`), ...a], { stdio: 'inherit', ...options });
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
// Fresh dump of a term, with its FG areas, into the temp folder.
function dump(term) {
  const out = join(tmp, `${term}.json`);
  run('dumpRaw', term, out);
  try { run('addAreas', out); } catch { warn(`${term}: no se pudieron bajar las áreas FG; se conservan las anteriores`); }
  return out;
}

// ---- Details per course ------------------------------------------------------------------------------------
const CODE = /\b[A-Z]{2,4}\d{3,4}[A-Z]?\b/g;
const coursesOf = (d) => [...new Set(d.sections.map((s) => s.c))];
// Courses named in the requisites that the semester does not offer.
function pastCourses(d) {
  const offered = new Set(coursesOf(d));
  return [...new Set(Object.values(d.req ?? {}).flatMap((r) => (Array.isArray(r) ? r[0] : r).match(CODE) ?? []))].filter((c) => !offered.has(c));
}
const withoutHistory = (d) => { const known = new Set([...Object.keys(d.hist ?? {}), ...(d.sinHist ?? [])]); return pastCourses(d).filter((c) => !known.has(c)); };
const withoutName = (d) => { const known = new Set(d.sinFicha ?? []); return pastCourses(d).filter((c) => !d.reqNames?.[c] && !known.has(c)); };
// data.json from before these lists existed: its extras were complete, and the courses without a value are asked once.
function addMissingLists(d) {
  if (d.faltan) return;
  d.faltan = Object.fromEntries(Object.keys(DETAILS).map((k) => [k, coursesOf(d).filter((c) => !d[k]?.[c])]));
  if (d.hist) { d.sinHist ??= withoutHistory(d); d.sinFicha ??= withoutName(d); }
}
// Runs the scripts that fill names, descriptions and requisites, for the courses in data.faltan.
function runDetails(file) {
  for (const [key, script] of Object.entries(DETAILS)) {
    if (!readJson(file).faltan[key].length) continue;
    console.log(`--- ${script}`);
    try { run(script, file); if (key === 'req') run('fixReq', file); } catch (e) { warn(`${script}: ${e.message.split('\n')[0]}`); }
  }
}
// What the new semester can take from the previous one: details as a fallback until Banner answers, and the history of
// the requisites it no longer offers.
function inheritDetails(nw, prev) {
  const courses = coursesOf(nw);
  for (const k of PER_COURSE) nw[k] = Object.fromEntries(courses.filter((c) => prev[k]?.[c]).map((c) => [c, prev[k][c]]));
  nw.faltan = Object.fromEntries(Object.keys(DETAILS).map((k) => [k, courses]));
}
function inheritHistory(nw, prev) {
  const titles = new Map(prev.sections.map((s) => [s.c, s.t]));
  const notFound = new Set(prev.sinHist ?? []), noPage = new Set(prev.sinFicha ?? []);
  // Without an answer about its requisites, a course is left for addHistory, which asks for them.
  for (const c of prev.faltan?.req ?? []) if (!prev.req?.[c]) titles.delete(c);
  nw.hist = {}; nw.sinHist = []; nw.reqNames = {}; nw.sinFicha = [];
  for (let pending; (pending = withoutHistory(nw).filter((c) => titles.has(c) || prev.hist?.[c] || notFound.has(c))).length;) {
    for (const c of pending) {
      if (titles.has(c)) nw.hist[c] = prev.term;
      else if (prev.hist?.[c]) nw.hist[c] = prev.hist[c];
      else nw.sinHist.push(c);
      const name = titles.get(c) || prev.reqNames?.[c];
      if (name) nw.reqNames[c] = name;
      else if (noPage.has(c)) nw.sinFicha.push(c);
      if (prev.req?.[c]) nw.req[c] = prev.req[c];
    }
  }
}

const state = { primeraVez: {}, bajas: {}, ...(existsSync(STATE) ? readJson(STATE) : {}) };
const saveState = () => writeJson(STATE, state);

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
    state.primeraVez[newPrincipal] ??= new Date().toISOString();
    saveState();
    const out = dump(newPrincipal);
    const fresh = readJson(out);
    addMissingLists(principal);
    inheritDetails(fresh, principal);
    writeFileSync(out, JSON.stringify(fresh));
    runDetails(out);
    const nw = readJson(out);
    nw.term = String(nw.term);
    if (nw.term !== newPrincipal) throw new Error(`el archivo dice ${nw.term}`);
    if (nw.sections.length < principal.sections.length * NEW_MIN_RATIO) throw new Error(`solo ${nw.sections.length} secciones`);
    const total = coursesOf(nw).length;
    const missing = Object.entries(nw.faltan).filter(([, list]) => list.length).map(([k, list]) => `${k} ${list.length}`).join(', ');
    const hours = (Date.now() - Date.parse(state.primeraVez[newPrincipal])) / 3600000;
    if (Object.values(nw.faltan).some((list) => list.length > total * MAX_MISSING)) {
      const msg = `Banner no respondió por muchos de los ${total} ramos (${missing})`;
      if (hours < PUBLISH_ANYWAY_HOURS) throw new Error(`${msg}; se reintenta en la próxima búsqueda`);
      warn(`${msg}; se publica igual, ${Math.floor(hours)} horas después de aparecer, y se sigue completando`);
    }
    inheritHistory(nw, principal);
    nw.faltan.programas = true; // downloaded in the next run, so they do not delay the semester
    nw.termName ||= defaultName(newPrincipal);
    nw.added = todayIso; // the page announces it for a week
    // The old principal keeps its own sections, and the details of the courses that are not in the new one, and stays
    // live in terms/ until its classes end.
    const old = Object.fromEntries(Object.entries(principal).filter(([k]) => !ENRICH_KEYS.includes(k)));
    const inNew = new Set(coursesOf(nw));
    for (const k of PER_COURSE) old[k] = Object.fromEntries(coursesOf(principal).filter((c) => !inNew.has(c) && principal[k]?.[c]).map((c) => [c, principal[k][c]]));
    const oldPath = join(TERMS_DIR, `${principal.term}.json`);
    writeJson(oldPath, old);
    writeJson(DATA, nw);
    delete state.primeraVez[newPrincipal];
    saveState();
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
    const d = readJson(dump(c));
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
      const out = dump(code);
      res.secciones = readJson(out).sections.length;
      // mergeDaily writes in place: it works on a temp copy, which then replaces the real file atomically.
      const work = join(tmp, `merge-${code}.json`);
      writeFileSync(work, before);
      // The same drop, day after day, is real: sections were cancelled.
      const drop = state.bajas[code];
      const same = drop && Math.abs(res.secciones - drop.secciones) <= drop.secciones * 0.02;
      const days = [...new Set([...(same ? drop.dias : []), todayIso])];
      const accept = same && days.length >= DROP_DAYS && res.secciones >= res.antes * DROP_FLOOR;
      if (accept) warn(`${code}: Banner muestra ${res.secciones} secciones hace ${days.length} días (había ${res.antes}); se acepta la baja`);
      try {
        runWith(accept ? { env: { ...process.env, ACEPTAR_BAJA: '1' } } : {}, 'mergeDaily', work, out);
      } catch (e) {
        state.bajas[code] = { secciones: same ? drop.secciones : res.secciones, dias: days };
        saveState();
        throw e;
      }
      if (drop) { delete state.bajas[code]; saveState(); }
      if (path === DATA) {
        // Courses that were not there yesterday have no details; with --full, all of them are asked for again.
        const d = readJson(work), had = new Set(coursesOf(prev)), now = coursesOf(d);
        addMissingLists(d);
        for (const k of Object.keys(DETAILS)) d.faltan[k] = now.filter((c) => FULL || !had.has(c) || d.faltan[k].includes(c));
        if (FULL) { d.sinHist = []; d.sinFicha = []; }
        writeFileSync(work, JSON.stringify(d));
      }
      if (readFileSync(work, 'utf8') !== before) copyJson(work, path);
      if (readFileSync(path, 'utf8') !== before) changes.push(code);
      if (path !== DATA) files.get(code).data = readJson(path);
      res.ok = true;
    });
  }
}

// ---- 5. Complete data.json ----------------------------------------------------------------------------------
// Not right after a change of semester: the new one is published first, and the next run does this.
if (!replaced) await step('Completar datos', async () => {
  const before = readFileSync(DATA, 'utf8');
  const work = join(tmp, 'completar.json');
  const start = readJson(DATA);
  addMissingLists(start);
  writeFileSync(work, JSON.stringify(start));
  // A slow extra, with a time limit. If it is cut, what it had saved is kept.
  const extra = (script, minutes) => {
    console.log(`--- ${script}`);
    const saved = readFileSync(work, 'utf8');
    try { runWith({ timeout: minutes * MINUTES }, script, work); } catch (e) {
      warn(`${script}: ${e.code === 'ETIMEDOUT' ? `no alcanzó en ${minutes} minutos` : e.message.split('\n')[0]}; sigue en la próxima ejecución`);
      try { readJson(work); } catch { writeFileSync(work, saved); }
    }
  };
  runDetails(work);
  if (start.faltan.programas) {
    console.log('--- syncProgramas');
    const { SYNC_RESULT, SYNC_SUMMARY, ...env } = process.env; // those are this script's
    try {
      runWith({ env, timeout: 150 * MINUTES }, 'syncProgramas');
      const d = readJson(work);
      delete d.faltan.programas;
      writeFileSync(work, JSON.stringify(d));
    } catch (e) { warn(`programas: ${e.message.split('\n')[0]}; se reintenta en la próxima ejecución`); }
  }
  if (withoutHistory(readJson(work)).length) extra('addHistory', 100);
  if (withoutName(readJson(work)).length) extra('addCatalogNames', 60);
  const end = readJson(work);
  const missing = Object.keys(DETAILS).filter((k) => end.faltan[k].length).map((k) => `${k} ${end.faltan[k].length}`);
  if (missing.length) warn(`${end.term}: quedan ramos sin respuesta de Banner (${missing.join(', ')}); se piden de nuevo en la próxima ejecución`);
  if (readFileSync(work, 'utf8') !== before) { copyJson(work, DATA); changes.push(`datos de ${end.term}`); }
});

// ---- 6. Freeze live terms whose classes ended -------------------------------------------------------------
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
      const d = readJson(work);
      for (const s of d.sections) { if (s.p1 > 0) s.p = s.p.slice(0, s.p1); delete s.p1; }
      d.profsFrom = 'banner';
      writeFileSync(work, JSON.stringify(d));
      warn(`${code}: Buscacursos no respondió (${e.message.split('\n')[0]}); se congela con los profesores principales de Banner`);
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

// ---- 7. terms.json ----------------------------------------------------------------------------------------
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

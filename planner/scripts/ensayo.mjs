// Rehearsal of the automatic semester change, without touching the planner's data.
//
// Copies the planner to a temp folder and goes back in time: the regular semester before <code> becomes data.json and
// <code> is removed, so syncTerms.mjs --detect finds it in Banner as if it had just been published and changes to it
// (sections, names, descriptions, requisites). Then --complete does what the next run would: the rest (programs,
// history, catalog). At last it tries the step that needs Buscacursos (professors of a finished term).
//
// Reports how long each step took and what is missing. Exit code 1 if the change would not have worked; Buscacursos is
// only reported, because syncTerms has a fallback for it.
//
// Usage (from the repo root): node planner/scripts/ensayo.mjs [code]     (default 202622; the workflow is ensayo.yml)
import { appendFileSync, cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const MAX_FAILED = 0.05; // more failed requests than this in names, descriptions or requisites: not acceptable
const code = process.argv[2] || '202622';
if (!/^\d{4}(20|22)$/.test(code)) { console.error(`"${code}" no es un semestre regular (por ejemplo 202622)`); process.exit(1); }
const previous = code.endsWith('22') ? `${code.slice(0, 4)}20` : `${Number(code.slice(0, 4)) - 1}22`;
const readJson = (p) => JSON.parse(readFileSync(p, 'utf8'));

const tmp = mkdtempSync(join(tmpdir(), 'ensayo-'));
process.on('exit', () => rmSync(tmp, { recursive: true, force: true }));
const planner = join(tmp, 'planner'), terms = join(planner, 'terms'), data = join(planner, 'data.json');
for (const f of ['planner/scripts', 'planner/terms', 'backend/package.json', 'backend/ucClient.js']) cpSync(join(REPO, f), join(tmp, f), { recursive: true });
if (!existsSync(join(terms, `${previous}.json`))) { console.error(`No está planner/terms/${previous}.json, el semestre anterior a ${code}`); process.exit(1); }
cpSync(join(terms, `${previous}.json`), data);
for (const f of readdirSync(terms)) if (f.slice(0, 6) === previous || f.slice(0, 6) === code) rmSync(join(terms, f));

const steps = []; // { name, start, end }
const closeStep = () => { if (steps.length) steps.at(-1).end ??= Date.now(); };
// Runs a script showing its output, and times each step it announces ("::group::title" or "--- script").
function run(script, args) {
  const { GITHUB_STEP_SUMMARY, SYNC_SUMMARY, SYNC_RESULT, ...env } = process.env; // the rehearsal writes its own summary
  const child = spawn(process.execPath, [join(planner, 'scripts', script), ...args], { cwd: tmp, env, stdio: ['ignore', 'pipe', 'pipe'] });
  const lines = [];
  for (const stream of [child.stdout, child.stderr]) {
    createInterface({ input: stream }).on('line', (line) => {
      console.log(line);
      lines.push(line);
      const name = /^(?:::group::|--- )(.+)/.exec(line)?.[1];
      if (name) { closeStep(); steps.push({ name, start: Date.now() }); }
      if (line === '::endgroup::') closeStep();
    });
  }
  return new Promise((resolve) => child.on('close', (status) => { closeStep(); resolve({ status, lines }); }));
}

const problems = [], notes = [];
const started = Date.now();
const sync = await run('syncTerms.mjs', ['--detect']);
const changeMs = Date.now() - started;
const changed = String(readJson(data).term) === code;
const completing = Date.now();
const rest = changed ? await run('syncTerms.mjs', ['--complete']) : null;
const restMs = Date.now() - completing;
const result = readJson(data);
if (!changed) problems.push(`El semestre no cambió: sigue ${result.term}`);
if (sync.status !== 0 || rest?.status) problems.push('syncTerms terminó con errores; el detalle está en el registro');

const count = (key) => Object.keys(result[key] ?? {}).length;
const all = new Set(result.sections.map((s) => s.c));
if (changed) {
  notes.push(`${result.sections.length} secciones de ${all.size} ramos`);
  notes.push(`Con descripción: ${count('desc')} · nombre completo: ${count('full')} · requisitos: ${count('req')} (${Object.values(result.req ?? {}).filter((r) => r[0].includes('~')).length} con correquisitos) · historial: ${count('hist')}`);
  // Last line of addNames, addDesc and addReq, in that order: "fin: N ramos, …, N fallidos".
  const ends = sync.lines.map((l) => /^fin: (\d+) ramos, .*?(\d+) fallidos$/.exec(l)).filter(Boolean);
  for (const [i, label] of ['Nombres', 'Descripciones', 'Requisitos'].entries()) {
    if (!ends[i]) { problems.push(`${label}: no se encontró el resultado`); continue; }
    const failed = Number(ends[i][2]);
    notes.push(`${label}: ${failed} pedidos fallidos`);
    if (failed > all.size * MAX_FAILED) problems.push(`${label}: fallaron ${failed} de ${all.size} ramos`);
  }
  if (!count('desc')) problems.push('Ningún ramo quedó con descripción');
  if (!count('req')) problems.push('Ningún ramo quedó con requisitos');
  const catalog = rest.lines.find((l) => /^bloqueado en /.test(l)) ?? rest.lines.find((l) => /^fin: \d+ nombres nuevos/.test(l));
  notes.push(`Programas: ${rest.lines.find((l) => /^Programas: \d+ descargados/.test(l)) ?? 'sin resultado'}`);
  notes.push(`Catálogo UC: ${catalog ?? 'sin resultado'}`);
}

// Buscacursos: a finished TAV, which is small. It runs on a copy, so its professors can be replaced again.
const tav = readdirSync(terms).filter((f) => /^\d{4}24\.json$/.test(f)).sort().find((f) => readJson(join(terms, f)).profsFrom);
if (tav) {
  steps.push({ name: `Buscacursos (${tav.slice(0, 6)})`, start: Date.now() });
  const r = await run('fixProfsBuscacursos.mjs', [join(terms, tav)]);
  notes.push(r.status === 0 ? 'Buscacursos responde' : 'Buscacursos NO sirvió desde aquí; al terminar un semestre se usarían los profesores de Banner');
} else notes.push('Buscacursos: no hay un TAV terminado para probarlo');

const minutes = (ms) => `${(ms / 60000).toFixed(1)} min`;
const report = [
  `## Ensayo del cambio a ${code}`, '',
  problems.length ? '**El cambio NO habría funcionado bien:**' : '**El cambio habría funcionado.**', '',
  ...problems.map((x) => `- ${x}`), ...(problems.length ? [''] : []),
  ...notes.map((x) => `- ${x}`), `- Duración del cambio: ${minutes(changeMs)}`, ...(rest ? [`- Duración de lo que se completa después: ${minutes(restMs)}`] : []), '',
  '| Paso | Duración |', '| --- | --- |', ...steps.map((s) => `| ${s.name} | ${minutes(s.end - s.start)} |`), '',
].join('\n');
console.log(report);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, report);
for (const x of problems) console.log(`::error::${x}`);
process.exitCode = problems.length ? 1 : 0;

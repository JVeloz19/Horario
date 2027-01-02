// Telegram notices about the planner's updates. Runs from .github/workflows/avisos.yml after every planner.yml run and
// once a day on its own.
//
// Reads the planner.yml runs it has not seen yet (their job results, and the JSON that syncTerms.mjs and
// syncProgramas.mjs leave in SYNC_RESULT), checks that the site answers, and compares with what it remembers:
//   - a problem is told once, repeated every REMIND_HOURS while it lasts, and closed with a message when it is fixed;
//   - news (new semester, frozen semester, programs) are told once;
//   - on Mondays, a summary of the week.
// It never touches the planner's data.
//
// The memory is a JSON file (AVISOS_ESTADO), which the workflow keeps in the Actions cache. Messages that Telegram did
// not accept stay there and go first the next time. The first run only takes note of the existing runs.
//
// Usage: node planner/scripts/avisos.mjs [revisar | prueba | ejemplos]
//   revisar   the normal check (default)
//   prueba    sends one message, to check the bot is connected
//   ejemplos  sends an example of every message
// Env: TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID, GITHUB_TOKEN, GITHUB_REPOSITORY, AVISOS_ESTADO=<file>
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const HOUR = 3600000;
const REMIND_HOURS = 72;
const STALE_HOURS = 48;       // the daily update usually starts 5 to 9 hours late, so 24 would give false alarms
const BANNER_FAILS = 3;       // detections in a row without an answer (they run every 8 hours: about a day)
const SUMMARY_FROM_HOUR = 8;  // Monday's summary is not sent before this time in Chile
const SITE = process.env.SITIO_URL || 'https://horario.jveloz.me';
const TZ = 'America/Santiago';

// ---- Texts ------------------------------------------------------------------------------------------------
const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
// 202720 -> 2027-1, 202722 -> 2027-2, 202724 -> TAV 2027
export const nameOf = (code) => (code.endsWith('24') ? `TAV ${code.slice(0, 4)}` : `${code.slice(0, 4)}-${code.endsWith('20') ? 1 : 2}`);
const num = (n) => String(n).replace(/\B(?=(\d{3})+$)/g, '.');
const count = (n, one, many) => `${num(n)} ${n === 1 ? one : many}`;
export const localDay = (t) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date(t)); // AAAA-MM-DD
const localHour = (t) => Number(new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', hourCycle: 'h23' }).format(new Date(t)));
const addDays = (day, n) => new Date(Date.parse(day) + n * 24 * HOUR).toISOString().slice(0, 10);
const monday = (day) => addDays(day, -((new Date(day).getUTCDay() + 6) % 7));
const dayText = (t) => { const [, m, d] = localDay(t).split('-'); return `${Number(d)} de ${MONTHS[m - 1]}`; };
const lasted = (from, to) => {
  const h = Math.max(1, Math.round((to - from) / HOUR));
  return h < 48 ? count(h, 'hora', 'horas') : `${Math.round(h / 24)} días`;
};

export const TEXT = {
  termFailed: ({ code, antes, secciones, fecha }) => {
    const why = secciones === undefined ? 'falló la descarga desde Banner'
      : secciones < antes ? `Banner trajo ${num(secciones)} secciones y había ${num(antes)}`
        : 'los datos que trajo Banner no pasaron la revisión';
    return `🔴 ${nameOf(code)} no se actualizó: ${why}.${fecha ? ` La página sigue con los datos del ${dayText(fecha)}.` : ''}`;
  },
  termFixed: (code, time) => `✅ ${nameOf(code)} volvió a actualizarse, tras ${time} con falla.`,
  frozen: (code) => `🔵 ${nameOf(code)} terminó y quedó archivado.`,
  freezeFailed: (code) => `🟠 No pude archivar ${nameOf(code)}: Buscacursos no responde. Se reintenta mañana.`,
  partial: ({ code, secciones, minimo }) => `🔵 Banner ya muestra ${nameOf(code)}, pero incompleto: ${count(secciones, 'sección', 'secciones')}. Se publica al llegar a ${num(minimo)}.`,
  newTerm: ({ code, secciones }) => `🟢 ${nameOf(code)} ya está en tu página, con ${count(secciones, 'sección', 'secciones')}.`,
  newTermFailed: (code) => `🔴 Apareció ${nameOf(code)}, pero falló la descarga. Se reintenta en la próxima búsqueda.`,
  bannerDown: (time) => `🟠 Banner lleva ${time} sin responder al buscar semestres.`,
  bannerUp: () => '✅ Banner volvió a responder al buscar semestres.',
  programs: (t, { nuevos, cambiados }) => `🔵 Programas de ${MONTHS[Number(localDay(t).slice(5, 7)) - 1]}: ${nuevos + cambiados ? `${count(nuevos, 'nuevo', 'nuevos')}, ${count(cambiados, 'cambiado', 'cambiados')}` : 'sin cambios'}.`,
  programsFailed: () => '🔴 Falló la descarga de programas. Se mantienen los anteriores.',
  publishFailed: () => '🔴 Los datos se bajaron, pero no se pudieron publicar.',
  published: () => '✅ La página volvió a publicarse.',
  crashed: () => '🔴 Una actualización se cortó antes de terminar.',
  crashFixed: () => '✅ Las actualizaciones volvieron a terminar bien.',
  stale: () => `🟠 La actualización diaria no corre hace más de ${STALE_HOURS} horas.`,
  staleFixed: () => '✅ La actualización diaria volvió a correr.',
  siteDown: () => `🔴 ${new URL(SITE).host} no responde.`,
  siteUp: () => `✅ ${new URL(SITE).host} volvió a responder.`,
  reminder: (p) => `🔁 Sigue pendiente desde el ${dayText(p.desde)}:\n${p.texto}`,
  week: (ok, days, terms, problems) => {
    const list = terms.length ? `, ${terms.map(nameOf).join(' y ')} al día` : '';
    if (!problems.length && ok >= days) return `✅ Todo bien. ${ok} de ${days} actualizaciones${list}.`;
    const open = problems.length ? `\nPendiente:\n${problems.map((p) => p.texto).join('\n')}` : ' Ahora no hay nada pendiente.';
    return `🟠 Resumen de la semana: ${ok} de ${days} actualizaciones.${open}`;
  },
  test: () => '👋 El bot de Horario está conectado. Te escribo solo si algo falla o cambia, y los lunes con un resumen.',
};

export function examples(now = Date.now()) {
  const old = now - 48 * HOUR;
  return [
    TEXT.termFailed({ code: '202720', antes: 7956, secciones: 6900, fecha: old }), TEXT.termFixed('202720', '2 días'),
    TEXT.frozen('202624'), TEXT.freezeFailed('202624'),
    TEXT.partial({ code: '202722', secciones: 1200, minimo: 2387 }), TEXT.newTerm({ code: '202722', secciones: 7800 }),
    TEXT.newTermFailed('202722'), TEXT.bannerDown('24 horas'),
    TEXT.programs(now, { nuevos: 12, cambiados: 30 }), TEXT.programsFailed(),
    TEXT.publishFailed(), TEXT.stale(), TEXT.siteDown(), TEXT.week(7, 7, ['202720', '202624'], []),
  ];
}

// ---- Decide what to say -----------------------------------------------------------------------------------
export const runKey = (r) => `${r.id}:${r.attempt}`;

// state: what is remembered (null the first time). runs: finished planner.yml runs, in any order:
//   { id, attempt, at (ms), url, event, result (SYNC_RESULT or null), crashed, commit, deploy ('success' | 'failure' | …) }
// siteOk: whether the site answered. Returns the new state, with the messages to send in state.pendientes.
export function evaluate(state, { now, runs, siteOk }) {
  const today = localDay(now);
  if (!state) {
    state = { vistos: runs.map(runKey), problemas: {}, informados: [], pendientes: [], dias: [], alDia: [], inicio: today, semana: monday(today), ultimaDiaria: now, banner: { fallas: 0 } };
    runs = [];
  }
  state = structuredClone(state);
  const say = (text) => state.pendientes.push(text);
  const open = (key, text, at, url) => {
    const p = state.problemas[key];
    const full = url ? `${text}\n${url}` : text;
    if (p) { p.texto = full; return; }
    state.problemas[key] = { desde: at, avisado: now, texto: full };
    say(full);
  };
  // `text` receives how long it lasted; without it the problem is closed silently (another message already says so).
  const close = (key, at, text) => {
    const p = state.problemas[key];
    if (!p) return;
    delete state.problemas[key];
    if (text) say(text(lasted(p.desde, at)));
  };

  const seen = new Set(state.vistos);
  for (const run of runs.filter((r) => !seen.has(runKey(r))).sort((a, b) => a.at - b.at || a.id - b.id)) {
    const { result: r, at, url } = run;
    if (run.crashed || r?.terminado === false) open('corte', TEXT.crashed(), at, url);
    else if (r) close('corte', at, TEXT.crashFixed);

    if (r?.tipo === 'semestres') {
      if (r.actualizar) {
        state.ultimaDiaria = Math.max(state.ultimaDiaria, at);
        close('atraso', at, TEXT.staleFixed);
      }
      for (const s of r.semestres) {
        if (s.ok) close(`semestre:${s.code}`, at, (time) => TEXT.termFixed(s.code, time));
        else open(`semestre:${s.code}`, TEXT.termFailed(s), at, url);
      }
      for (const s of r.congelar) {
        if (s.ok) { close(`congelar:${s.code}`, at); close(`semestre:${s.code}`, at); say(TEXT.frozen(s.code)); }
        else open(`congelar:${s.code}`, TEXT.freezeFailed(s.code), at, url);
      }
      for (const s of r.incompletos) {
        const key = `incompleto:${s.code}`;
        if (!state.informados.includes(key)) { state.informados.push(key); say(TEXT.partial(s)); }
      }
      for (const s of r.nuevos) {
        if (s.ok) { close(`nuevo:${s.code}`, at); say(TEXT.newTerm(s)); }
        else open(`nuevo:${s.code}`, TEXT.newTermFailed(s.code), at, url);
      }
      if (r.detectar && r.sinRespuesta.length) {
        if (!state.banner.fallas++) state.banner.desde = at;
        if (state.banner.fallas >= BANNER_FAILS) open('banner', TEXT.bannerDown(lasted(state.banner.desde, at)), at, url);
      } else if (r.detectar && r.terminado) {
        state.banner = { fallas: 0 };
        close('banner', at, TEXT.bannerUp);
      }
      if (r.actualizar && r.terminado) {
        const day = localDay(at), ok = r.semestres.every((s) => s.ok);
        const prev = state.dias.find((d) => d.dia === day);
        if (prev) prev.ok ||= ok; else state.dias.push({ dia: day, ok });
        const done = new Set(r.congelar.filter((s) => s.ok).map((s) => s.code));
        state.alDia = r.semestres.filter((s) => s.ok && !done.has(s.code)).map((s) => s.code);
      }
    }
    if (r?.tipo === 'programas') {
      if (r.ok) { close('programas', at); say(TEXT.programs(at, r)); }
      else open('programas', TEXT.programsFailed(), at, url);
    }

    // The site is behind after a failed commit until another commit step works, and after a failed deploy until
    // another deploy does (a run without changes skips it).
    if (run.commit === 'failure') state.sinGuardar = true;
    else if (run.commit === 'success') state.sinGuardar = false;
    if (run.deploy === 'failure') state.sinPublicar = true;
    else if (run.deploy === 'success') state.sinPublicar = false;
    if (state.sinGuardar || state.sinPublicar) open('publicar', TEXT.publishFailed(), at, url);
    else close('publicar', at, TEXT.published);
    state.vistos.push(runKey(run));
  }
  state.vistos = state.vistos.slice(-300);

  if (now - state.ultimaDiaria > STALE_HOURS * HOUR) open('atraso', TEXT.stale(), state.ultimaDiaria);
  if (siteOk) close('sitio', now, TEXT.siteUp); else open('sitio', TEXT.siteDown(), now);

  for (const p of Object.values(state.problemas)) {
    if (now - p.avisado >= REMIND_HOURS * HOUR) { p.avisado = now; say(TEXT.reminder(p)); }
  }

  // Last week's summary, in the first check from Monday morning on (even if GitHub skipped Monday).
  const week = monday(today);
  if (week > state.semana && (today > week || localHour(now) >= SUMMARY_FROM_HOUR)) {
    const from = [addDays(week, -7), state.inicio].sort()[1];
    const days = Math.round((Date.parse(week) - Date.parse(from)) / (24 * HOUR));
    const ok = state.dias.filter((d) => d.ok && d.dia >= from && d.dia < week).length;
    say(TEXT.week(ok, days, state.alDia, Object.values(state.problemas)));
    state.semana = week;
    state.dias = state.dias.filter((d) => d.dia >= week);
  }
  return state;
}

// ---- Outside world ----------------------------------------------------------------------------------------
const { TELEGRAM_BOT_TOKEN: TOKEN, TELEGRAM_CHAT_ID: CHAT, GITHUB_TOKEN, GITHUB_REPOSITORY } = process.env;
const GITHUB_API = process.env.GITHUB_API_URL || 'https://api.github.com';
const TELEGRAM_API = process.env.TELEGRAM_API_URL || 'https://api.telegram.org';
const RETRY_MS = Number(process.env.AVISOS_ESPERA_MS ?? 20000);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function github(path) {
  const r = await fetch(`${GITHUB_API}/repos/${GITHUB_REPOSITORY}/${path}`, { headers: { authorization: `Bearer ${GITHUB_TOKEN}`, accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(30000) });
  if (!r.ok) throw new Error(`GitHub respondió ${r.status} en ${path}`);
  return r;
}

async function readResult(run) {
  const { artifacts } = await (await github(`actions/runs/${run.id}/artifacts?per_page=100`)).json();
  const a = artifacts.find((x) => x.name === `resultado-${run.run_attempt}` && !x.expired);
  if (!a) return null;
  const dir = mkdtempSync(join(tmpdir(), 'avisos-'));
  try {
    const zip = join(dir, 'r.zip');
    writeFileSync(zip, Buffer.from(await (await github(`actions/artifacts/${a.id}/zip`)).arrayBuffer()));
    return JSON.parse(execFileSync('unzip', ['-p', zip, 'resultado.json'], { encoding: 'utf8' }));
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

async function readRuns(known) {
  const { workflow_runs: list } = await (await github('actions/workflows/planner.yml/runs?branch=main&status=completed&per_page=100')).json();
  const runs = [];
  for (const run of list) {
    const base = { id: run.id, attempt: run.run_attempt, at: Date.parse(run.run_started_at || run.created_at), url: run.html_url, event: run.event };
    if (!known || known.has(runKey(base))) { runs.push(base); continue; }
    const { jobs } = await (await github(`actions/runs/${run.id}/jobs?per_page=100`)).json();
    const job = (name) => jobs.find((j) => j.name === name);
    const update = job('update'), result = await readResult(run);
    runs.push({
      ...base, result,
      // Without a result, a job that broke before syncTerms started. (The sync step itself never fails the job.)
      crashed: !result && update?.run_attempt === run.run_attempt && (['failure', 'timed_out'].includes(update.conclusion) || job('avisar')?.conclusion === 'failure'),
      commit: update?.steps?.find((s) => s.name === 'Commit si hubo cambios')?.conclusion,
      deploy: job('deploy')?.conclusion,
    });
  }
  return runs;
}

async function siteAnswers() {
  for (let i = 0; i < 3; i++) {
    if (i) await sleep(RETRY_MS);
    try {
      const all = await Promise.all(['/', '/terms.json'].map((p) => fetch(SITE + p, { signal: AbortSignal.timeout(20000) })));
      if (all.every((r) => r.ok) && Array.isArray(await all[1].json())) return true;
    } catch { /* try again */ }
  }
  return false;
}

// Errors never include the URL, because it carries the bot's token. The connection to Telegram fails now and then,
// so each message gets 3 tries.
async function send(text) {
  for (let i = 1; ; i++) {
    try {
      let r;
      try {
        r = await fetch(`${TELEGRAM_API}/bot${TOKEN}/sendMessage`, {
          method: 'POST', headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(20000),
          body: JSON.stringify({ chat_id: CHAT, text, link_preview_options: { is_disabled: true } }),
        });
      } catch { throw new Error('no se pudo conectar con Telegram'); }
      if (!r.ok) throw new Error(`Telegram respondió ${r.status}: ${(await r.json().catch(() => ({}))).description ?? 'sin detalle'}`);
      return;
    } catch (e) {
      if (i === 3) throw e;
      await sleep(RETRY_MS);
    }
  }
}

async function main() {
  const mode = process.argv[2] || 'revisar';
  if (!TOKEN || !CHAT) {
    console.log('::notice::Faltan los secrets TELEGRAM_BOT_TOKEN y TELEGRAM_CHAT_ID; no se envía nada. Los pasos están en planner/README.md.');
    if (mode !== 'revisar') process.exitCode = 1;
    return;
  }
  if (mode === 'prueba') return send(TEXT.test());
  if (mode === 'ejemplos') { for (const text of examples()) await send(`Ejemplo: ${text}`); return; }
  if (mode !== 'revisar') throw new Error(`modo desconocido: ${mode}`);

  const file = process.env.AVISOS_ESTADO;
  const before = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null;
  const runs = await readRuns(before && new Set(before.vistos));
  const state = evaluate(before, { now: Date.now(), runs, siteOk: await siteAnswers() });
  const save = () => writeFileSync(file, JSON.stringify(state));
  save();
  console.log(`${state.pendientes.length} mensajes por enviar; ${Object.keys(state.problemas).length} problemas abiertos`);
  while (state.pendientes.length) {
    await send(state.pendientes[0]);
    console.log(`Enviado: ${state.pendientes.shift().split('\n')[0]}`);
    save();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => { console.log(`::error::${e.message}`); process.exitCode = 1; });
}

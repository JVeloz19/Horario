// Watches the seats of a few sections in Banner and reports them by Telegram. Run by cupos.yml.
//
// The sections to watch are private: they come from the CUPOS_RAMOS secret and are never printed. The repository and its
// workflow logs are public, so nothing this script writes to the console may name a course, an NRC or a seat count.
//
// Every check sends a silent message with the free seats of every watched section and deletes the one before, so the chat
// keeps only the latest. A second message, with sound and never deleted, is sent when a section
//   - starts to have free seats (not reserved for any program),
//   - starts to have reserved seats left, if some of its reservations are for Engineering or Computer Science, or
//   - gets more seats, or more reserved seats, with some left.
// Banner only gives how many seats are reserved, not for which program: who they are for comes from
// planner/reservas/<term>.json, a manual download, so a new reservation shows up only as more seats.
//
// Env: CUPOS_RAMOS      "SIGLA-SECCION" or "SIGLA" (every section), separated by commas, spaces or lines
//      CUPOS_SEMESTRE   Banner term, e.g. 202720 (default: the one in data.json)
//      CUPOS_INGRESO    your admission period, e.g. 202520; without it, reservations by admission period never count
//      CUPOS_MINUTOS    how long to keep checking (0 = once)
//      CUPOS_ESTADO     file that remembers what was seen and the id of the last report
//      TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID
// Usage: node planner/scripts/cupos.mjs
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createHmac } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { createAnonymousUcSession, searchCourse } from '../../backend/ucClient.js';
import { nameOf, send, telegram } from './avisos.mjs';

const EVERY_MS = 5 * 60000;
const FAILS_TO_WARN = 12;   // checks in a row without an answer: about an hour
const PROGRAMS = /ciencia de (la )?computaci[oó]n|ingenier[ií]a civil - licenciatura/i;
const SCHOOL = /^04 - Ingenier[ií]a$/i;
const NOT_UNDERGRAD = /mag[ií]ster|doctorado|post[ií]tulo/i;

const { CUPOS_RAMOS = '', CUPOS_ESTADO, TELEGRAM_BOT_TOKEN: TOKEN, TELEGRAM_CHAT_ID: CHAT } = process.env;
const read = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
const clock = (t) => new Intl.DateTimeFormat('es-CL', { timeZone: 'America/Santiago', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(t);

export function parseList(text) {
  const wanted = [], bad = [];
  for (const item of text.toUpperCase().split(/[\s,;]+/).filter(Boolean)) {
    const m = /^([A-Z]{2,4}\d{3,4}[A-Z]?)(?:-(\d{1,3}))?$/.exec(item);
    if (m) wanted.push({ name: item, code: m[1], section: m[2] ? String(Number(m[2])) : null });
    else bad.push(item);
  }
  return { wanted, bad };
}

// Whether some seats of this section are reserved in a way an Engineering or Computer Science undergraduate can take.
// Row: [school, program, concentration, cohort, admission, offered, level]; all but offered and admission index into l.
// A row with an admission period is only for those who entered then (most of 202720's are for new students), so it
// counts only if it is the CUPOS_INGRESO given. A school row counts only if it names no program or major.
function reservedForUs(reservas, nrc, ingreso) {
  return (reservas?.s?.[nrc] ?? []).some((row) => {
    const [school, program, concentration, cohort] = row.slice(0, 4).map((i) => reservas.l[i] ?? '');
    const admission = row[4] ?? '', level = reservas.l[row[6]] ?? '';
    if ((level && level !== 'Pregrado') || NOT_UNDERGRAD.test(program)) return false;
    if (admission && admission !== ingreso) return false;
    if (program) return PROGRAMS.test(program);
    return PROGRAMS.test(cohort) || (!concentration && SCHOOL.test(school));
  });
}

export function seats(section, reservas, ingreso = '') {
  const r = section.reservedSeatSummary;
  const max = section.maximumEnrollment ?? 0;
  // Without the split there is no telling whether a seat is reserved: any seat counts.
  if (!r) return { free: Math.max(0, section.seatsAvailable ?? 0), reserved: 0, mine: false, max, rmax: 0, unknown: true };
  return {
    free: Math.max(0, r.seatsAvailableUnreserved ?? 0),
    reserved: Math.max(0, r.seatsAvailableReserved ?? 0),
    mine: reservedForUs(reservas, section.nrc, ingreso),
    max, rmax: r.maximumEnrollmentReserved ?? 0, unknown: false,
  };
}

const label = (s) => `${s.subjectCourse}-${s.section}`;
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

// The number is what can be taken for sure: the free seats. Reserved ones are only pointed out when the section has
// reservations for Engineering or Computer Science.
function line(s, now) {
  const icon = now.free ? '🟢' : now.mine && now.reserved ? '🟡' : '⚪';
  const note = now.unknown && now.free ? ' (Banner no dice si son reservadas)'
    : now.mine && now.reserved ? ` (+${plural(now.reserved, 'reservada', 'reservadas')}, quizá para ti)` : '';
  return `${icon} ${label(s)} · ${now.free}${note}`;
}

// The special message for what changed since the last check, or null.
export function news(s, now, before) {
  const tail = `${s.title} · NRC ${s.nrc}`;
  const change = (a, b) => (a === undefined || a === b ? `${b}` : `${a} → ${b}`);
  if (now.free && !before?.free) {
    return `🚨 ¡Cupo en ${label(s)}!\n${tail}\n${now.unknown ? 'Vacantes' : 'Libres'}: ${change(before?.free, now.free)}${now.unknown ? '\nBanner no dice si son reservadas.' : ''}`;
  }
  if (now.mine && now.reserved && !before?.reserved) {
    return `🚨 Vacante reservada en ${label(s)}\n${tail}\nReservadas sin tomar: ${change(before?.reserved, now.reserved)}\nHay reservas para Ingeniería o Computación, pero Banner no dice de qué carrera son las que quedan.`;
  }
  if (before && (now.max > before.max || now.rmax > before.rmax) && (now.free || now.reserved)) {
    return `🔔 Agregaron cupos a ${label(s)}\n${tail}\nTotal: ${change(before.max, now.max)}\nReservados: ${change(before.rmax, now.rmax)}\nRevisa si son para Computación o Ingeniería.`;
  }
  return null;
}

// Buscacursos' reserved seats of one section, which opens in the phone's browser (the same link the page uses).
function button(term, s) {
  const termcode = `${term.slice(0, 4)}-${{ 20: 1, 22: 2 }[term.slice(4)] ?? 3}`;
  const url = `https://buscacursos.uc.cl/informacionVacReserva.ajax.php?${new URLSearchParams({ nrc: s.nrc, termcode, cantidad_dis: 0, cantidad_min: 0, cantidad_ocu: 0, nombre: s.title, sigla: s.subjectCourse, seccion: s.section })}`;
  return { inline_keyboard: [[{ text: 'Ver en Buscacursos', url }]] };
}

// The secret must not be readable from the state either: sections are kept as keyed hashes.
const key = (term, s) => createHmac('sha256', TOKEN).update(`${term}:${s.nrc}`).digest('hex').slice(0, 24);

async function fetchSections(term, wanted) {
  const session = await createAnonymousUcSession();
  const found = new Map(), missing = [];
  for (const code of new Set(wanted.map((w) => w.code))) {
    const { success, sections } = await searchCourse({ subjectCourse: code, term, session, pageMaxSize: 500 });
    if (!success) throw new Error('Banner rechazó la búsqueda');
    for (const w of wanted.filter((x) => x.code === code)) {
      const match = sections.filter((s) => s.subjectCourse === code && (!w.section || String(Number(s.section)) === w.section));
      if (!match.length) missing.push(w.name);
      for (const s of match) found.set(s.nrc, s);
    }
  }
  return { sections: [...found.values()], missing };
}

const loadState = () => (CUPOS_ESTADO && existsSync(CUPOS_ESTADO) ? JSON.parse(readFileSync(CUPOS_ESTADO, 'utf8')) : {});
const saveState = (state) => { if (CUPOS_ESTADO) writeFileSync(CUPOS_ESTADO, JSON.stringify(state)); };

// Telegram rejects messages over 4096 characters.
function chunks(lines) {
  const out = [''];
  for (const l of lines) {
    if (out.at(-1) && out.at(-1).length + l.length > 3500) out.push('');
    out[out.length - 1] += `${out.at(-1) ? '\n' : ''}${l}`;
  }
  return out;
}

// Sends the new report first and then deletes the previous one, so there is always one in the chat.
async function report(lines, state) {
  const old = state.report ?? [];
  state.report = [];
  try {
    for (const text of chunks(lines)) state.report.push(await send(text, { disable_notification: true }));
  } catch (e) {
    state.report.push(...old);
    throw e;
  }
  for (const id of old) {
    // Already deleted by hand, or older than what a bot may delete: nothing to do.
    try { await telegram('deleteMessage', { message_id: id }); } catch { /* leave it */ }
  }
}

async function check(term, wanted, bad, reservas, state, looping) {
  const { sections, missing } = await fetchSections(term, wanted);
  const at = Date.now();
  if (state.warned) { await send('✅ Volví a poder revisar las vacantes.'); state.warned = false; }
  state.fails = 0;
  state.seen ??= {};
  const lines = [`📋 Cupos para ti · ${clock(at)}`];
  for (const s of sections) {
    const now = seats(s, reservas, process.env.CUPOS_INGRESO?.trim()), k = key(term, s);
    const text = news(s, now, state.seen[k]);
    if (text) await send(`${text}\nVisto a las ${clock(at)}`, { reply_markup: button(term, s) });
    state.seen[k] = { free: now.free, reserved: now.reserved, max: now.max, rmax: now.rmax };
    lines.push(line(s, now));
  }
  lines.push(...missing.map((name) => `🟠 ${name}: no existe en ${nameOf(term)}`));
  if (bad.length) lines.push(`🟠 No entiendo en CUPOS_RAMOS: ${bad.join(' ')}`);
  if (looping) lines.push(`Próxima revisión: ${clock(at + EVERY_MS)}`);
  await report(lines, state);
}

async function main() {
  const { wanted, bad } = parseList(CUPOS_RAMOS);
  if (!TOKEN || !CHAT || !CUPOS_RAMOS.trim()) {
    console.log('::notice::Faltan los secrets CUPOS_RAMOS, TELEGRAM_BOT_TOKEN o TELEGRAM_CHAT_ID; no se revisa nada.');
    return;
  }

  const term = process.env.CUPOS_SEMESTRE || String(read('../data.json').term);
  const file = `../reservas/${term}.json`;
  const reservas = existsSync(new URL(file, import.meta.url)) ? read(file) : null;

  const state = loadState();
  const minutes = Number(process.env.CUPOS_MINUTOS || 0);
  const end = Date.now() + minutes * 60000;
  for (let n = 1; ; n++) {
    const next = Date.now() + EVERY_MS;
    try {
      await check(term, wanted, bad, reservas, state, minutes > 0);
      console.log(`Revisión ${n}: lista`);
    } catch (e) {
      // Only the kind of error: the message could name what was being asked for.
      console.log(`::warning::Revisión ${n}: falló (${e.name})`);
      state.fails = (state.fails ?? 0) + 1;
      if (state.fails >= FAILS_TO_WARN && !state.warned) {
        try { await send('🟠 Llevo una hora sin poder revisar las vacantes.'); state.warned = true; } catch { /* next check */ }
      }
    }
    saveState(state);
    if (next >= end) break;
    await new Promise((r) => setTimeout(r, next - Date.now()));
  }
  // Tells the workflow to start the next run.
  if (minutes > 0 && process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, 'seguir=true\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => { console.log(`::error::Se cortó la revisión (${e.name})`); process.exitCode = 1; });
}

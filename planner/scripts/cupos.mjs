// Watches the seats of a few sections in Banner and sends a Telegram message when one opens. Run by cupos.yml.
//
// The sections to watch are private: they come from the CUPOS_RAMOS secret and are never printed. The repository and its
// workflow logs are public, so nothing this script writes to the console may name a course, an NRC or a seat count.
//
// A message is sent when a section starts to have
//   - free seats (not reserved for any program), or
//   - reserved seats left, if some of its reservations are for Engineering or Computer Science. Banner only gives the
//     total of reserved seats left, not for which program; who they are for comes from planner/reservas/<term>.json.
// and again only after it has run out and opened again.
//
// Env: CUPOS_RAMOS      "SIGLA-SECCION" or "SIGLA" (every section), separated by commas, spaces or lines
//      CUPOS_SEMESTRE   Banner term, e.g. 202720 (default: the one in data.json)
//      CUPOS_MINUTOS    how long to keep checking (0 = once)
//      CUPOS_ESTADO     file that remembers what was already sent
//      TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID
// Usage: node planner/scripts/cupos.mjs [vigilar | estado]     estado = send how every watched section is now
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createHmac } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { createAnonymousUcSession, searchCourse } from '../../backend/ucClient.js';
import { nameOf, send } from './avisos.mjs';

const EVERY_MS = 5 * 60000;
const FAILS_TO_WARN = 12;   // checks in a row without an answer: about an hour
const PROGRAMS = /ciencia de (la )?computaci[oó]n|ingenier[ií]a civil - licenciatura/i;
const SCHOOL = /^04 - Ingenier[ií]a$/i;

const { CUPOS_RAMOS = '', CUPOS_ESTADO, TELEGRAM_BOT_TOKEN: TOKEN, TELEGRAM_CHAT_ID: CHAT } = process.env;
const read = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));

export function parseList(text) {
  const wanted = [], bad = [];
  for (const item of text.toUpperCase().split(/[\s,;]+/).filter(Boolean)) {
    const m = /^([A-Z]{2,4}\d{3,4}[A-Z]?)(?:-(\d{1,3}))?$/.exec(item);
    if (m) wanted.push({ name: item, code: m[1], section: m[2] ? String(Number(m[2])) : null });
    else bad.push(item);
  }
  return { wanted, bad };
}

// Whether some seats of this section are reserved for Engineering or Computer Science students.
function reservedForUs(reservas, nrc) {
  return (reservas?.s?.[nrc] ?? []).some(([school, program]) => SCHOOL.test(reservas.l[school]) || PROGRAMS.test(reservas.l[program]));
}

export function seats(section, reservas) {
  const r = section.reservedSeatSummary;
  // Without the split there is no telling whether a seat is reserved: any seat counts.
  if (!r) return { free: Math.max(0, section.seatsAvailable ?? 0), reserved: 0, unknown: true };
  return {
    free: Math.max(0, r.seatsAvailableUnreserved ?? 0),
    reserved: reservedForUs(reservas, section.nrc) ? Math.max(0, r.seatsAvailableReserved ?? 0) : 0,
    unknown: false,
  };
}

const plural = (n) => (n === 1 ? '1 vacante' : `${n} vacantes`);
function describe(s, { free, reserved, unknown }, reservas) {
  const head = `${s.subjectCourse}-${s.section} ${s.title} (NRC ${s.nrc})`;
  const lines = [];
  if (free) lines.push(`🟢 ${head}: ${plural(free)}${unknown ? '. Banner no dice si son reservadas.' : free === 1 ? ' libre.' : ' libres.'}`);
  if (reserved) lines.push(`🟡 ${head}: ${plural(reserved)} reservada${reserved === 1 ? '' : 's'} sin tomar. Hay reservas para Ingeniería o Computación (Buscacursos, ${reservas.fecha}), pero Banner no dice de qué carrera son las que quedan.`);
  return lines.join('\n') || `⚪ ${head}: sin vacantes para ti.`;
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

async function check(term, wanted, reservas, state) {
  const { sections, missing } = await fetchSections(term, wanted);
  if (state.warned) { await send('✅ Volví a poder revisar las vacantes.'); state.warned = false; }
  state.fails = 0;
  state.open ??= {};
  state.missing ??= [];
  for (const name of missing) {
    const k = key(term, { nrc: name });
    if (state.missing.includes(k)) continue;
    await send(`🟠 No encuentro ${name} en ${nameOf(term)}. Revisa el secret CUPOS_RAMOS.`);
    state.missing.push(k);
  }
  for (const s of sections) {
    const now = seats(s, reservas), k = key(term, s), before = state.open[k] ?? {};
    if ((now.free && !before.free) || (now.reserved && !before.reserved)) await send(describe(s, now, reservas));
    state.open[k] = { free: now.free > 0, reserved: now.reserved > 0 };
  }
}

async function main() {
  const mode = process.argv[2] || 'vigilar';
  const { wanted, bad } = parseList(CUPOS_RAMOS);
  if (!TOKEN || !CHAT || !CUPOS_RAMOS.trim()) {
    console.log('::notice::Faltan los secrets CUPOS_RAMOS, TELEGRAM_BOT_TOKEN o TELEGRAM_CHAT_ID; no se revisa nada.');
    return;
  }
  if (bad.length) await send(`🟠 No entiendo esto de CUPOS_RAMOS: ${bad.join(' ')}. Se escribe SIGLA-SECCION, separados por comas.`);
  if (!wanted.length) return;

  const term = process.env.CUPOS_SEMESTRE || String(read('../data.json').term);
  const file = `../reservas/${term}.json`;
  const reservas = existsSync(new URL(file, import.meta.url)) ? read(file) : null;

  if (mode === 'estado') {
    const { sections, missing } = await fetchSections(term, wanted);
    const lines = sections.map((s) => describe(s, seats(s, reservas), reservas));
    lines.push(...missing.map((name) => `🟠 ${name}: no existe en ${nameOf(term)}.`));
    // Telegram rejects messages over 4096 characters.
    for (let i = 0; i < lines.length; i += 15) await send(lines.slice(i, i + 15).join('\n'));
    return;
  }

  const state = loadState();
  const end = Date.now() + Number(process.env.CUPOS_MINUTOS || 0) * 60000;
  for (let n = 1; ; n++) {
    const next = Date.now() + EVERY_MS;
    try {
      await check(term, wanted, reservas, state);
      console.log(`Revisión ${n}: lista`);
    } catch (e) {
      // Only the kind of error: the message could name what was being asked for.
      console.log(`::warning::Revisión ${n}: falló (${e.name})`);
      state.fails = (state.fails ?? 0) + 1;
      if (state.fails >= FAILS_TO_WARN && !state.warned) {
        try { await send('🟠 Llevo una hora sin poder revisar las vacantes: Banner no responde.'); state.warned = true; } catch { /* next check */ }
      }
    }
    saveState(state);
    if (next >= end) break;
    await new Promise((r) => setTimeout(r, next - Date.now()));
  }
  // Tells the workflow to start the next run.
  if (Number(process.env.CUPOS_MINUTOS) > 0 && process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, 'seguir=true\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => { console.log(`::error::Se cortó la revisión (${e.name})`); process.exitCode = 1; });
}

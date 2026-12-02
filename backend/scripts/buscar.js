#!/usr/bin/env node
// Busca secciones de un ramo directamente contra Banner UC desde la terminal,
// sin backend, sin CAS y sin credenciales. Reutiliza el mismo flujo anónimo
// que usa el servidor (ver ../ucClient.js):
//
//   1. GET  term/termSelection?mode=search   -> Banner entrega JSESSIONID
//   2. GET  classSearch/classSearch          -> inicializa la pantalla pública
//   3. GET  classSearch/resetDataForm        -> limpia filtros pegados en la sesión
//   4. POST term/search?mode=search          -> fija el período en la sesión
//   5. GET  searchResults/searchResults      -> JSON con las secciones
//
// Uso:
//   node scripts/buscar.js IIC2133
//   node scripts/buscar.js IIC2133 --term 202622 --abiertos
//   node scripts/buscar.js IIC3 (sigla parcial -> sugerencias)
//   node scripts/buscar.js --profesor "perez" --term 202622
//   node scripts/buscar.js IIC2133 --json > secciones.json
//   node scripts/buscar.js --periodos
//   node scripts/buscar.js --opciones --term 202622

import { parseArgs } from 'node:util';
import {
  createAnonymousUcSession,
  getFilterOptions,
  listTerms,
  searchCourse,
  searchInstructors,
  searchSubjectCourseCombos,
} from '../ucClient.js';

const DEFAULT_TERM = '202622';
const PAGE_SIZE = 50;

const HELP = `Uso: node scripts/buscar.js [SIGLA] [opciones]

Busca ramos en Banner UC sin iniciar sesión en nada.

Opciones:
  -t, --term <código>      Período (default ${DEFAULT_TERM}, ej. 202621 = 2026-1)
  -p, --profesor <texto>   Filtra por profesor (usa el primer match de Banner)
  -c, --campus <código>    Código de campus (ver --opciones)
  -a, --abiertos           Solo secciones con vacantes
      --max <n>            Máximo de secciones a traer (default: todas)
      --json               Imprime JSON en vez de tabla
      --periodos           Lista los períodos disponibles y sale
      --opciones           Lista códigos de campus, escuela, formato, etc. y sale
  -h, --help               Muestra esta ayuda`;

function parseCli() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      term: { type: 'string', short: 't', default: DEFAULT_TERM },
      profesor: { type: 'string', short: 'p' },
      campus: { type: 'string', short: 'c' },
      abiertos: { type: 'boolean', short: 'a', default: false },
      max: { type: 'string' },
      json: { type: 'boolean', default: false },
      periodos: { type: 'boolean', default: false },
      opciones: { type: 'boolean', default: false },
      help: { type: 'boolean', short: 'h', default: false },
    },
  });

  if (!/^\d{6}$/.test(values.term)) {
    throw new UsageError(`--term debe tener 6 dígitos (recibido "${values.term}")`);
  }
  const max = values.max == null ? Infinity : Number(values.max);
  if (!(max > 0)) throw new UsageError('--max debe ser un número positivo');

  return { ...values, max, sigla: positionals[0]?.toUpperCase() };
}

class UsageError extends Error {}

const DAY_ABBR = {
  monday: 'L', tuesday: 'M', wednesday: 'W', thursday: 'J', friday: 'V', saturday: 'S', sunday: 'D',
};

function formatMeeting(m) {
  const days = m.days.map((d) => DAY_ABBR[d]).join('') || '--';
  const time = m.beginTime ? `${m.beginTime}-${m.endTime}` : 'sin hora';
  const place = [m.building, m.room].filter(Boolean).join(' ');
  return `${m.type ?? '?'} ${days} ${time}${place ? ` @ ${place}` : ''}`;
}

function printTable(sections, totalCount) {
  if (sections.length === 0) {
    console.log('Sin resultados.');
    return;
  }
  for (const s of sections) {
    const profes = s.instructors.map((i) => i.name).filter(Boolean).join(', ') || 'Sin profesor';
    console.log(
      `\n${s.subjectCourse}-${s.section}  NRC ${s.nrc}  ${s.title}` +
        `\n  ${profes} | ${s.campus ?? '?'} | ${s.credits ?? '?'} cr` +
        ` | vacantes ${s.seatsAvailable}/${s.maximumEnrollment}`
    );
    for (const m of s.meetings) console.log(`    ${formatMeeting(m)}`);
  }
  console.log(`\n${sections.length} de ${totalCount} secciones.`);
}

async function fetchAllSections({ sigla, term, filters, max, session }) {
  const sections = [];
  let totalCount = 0;
  do {
    const pageMaxSize = Math.min(PAGE_SIZE, max - sections.length);
    const page = await searchCourse({
      subjectCourse: sigla,
      term,
      pageOffset: sections.length,
      pageMaxSize,
      session,
      filters,
    });
    totalCount = page.totalCount;
    sections.push(...page.sections);
    if (page.sections.length === 0) break;
  } while (sections.length < Math.min(totalCount, max));
  return { sections, totalCount };
}

async function main() {
  const opts = parseCli();
  if (opts.help) {
    console.log(HELP);
    return;
  }

  if (opts.periodos) {
    const terms = await listTerms();
    if (opts.json) console.log(JSON.stringify(terms, null, 2));
    else for (const t of terms) console.log(`${t.code}  ${t.description}`);
    return;
  }

  if (opts.opciones) {
    const options = await getFilterOptions(opts.term, await createAnonymousUcSession());
    if (opts.json) {
      console.log(JSON.stringify(options, null, 2));
    } else {
      for (const [key, items] of Object.entries(options)) {
        console.log(`\n[${key}]`);
        for (const i of items) console.log(`  ${i.code}  ${i.description}`);
      }
    }
    return;
  }

  if (!opts.sigla && !opts.profesor && !opts.campus) {
    throw new UsageError('Indica una SIGLA o algún filtro (--profesor, --campus).');
  }

  const session = await createAnonymousUcSession();
  const filters = { openOnly: opts.abiertos, campus: opts.campus };

  if (opts.profesor) {
    const matches = await searchInstructors(opts.profesor, opts.term, session);
    if (matches.length === 0) {
      throw new UsageError(`No hay profesores que coincidan con "${opts.profesor}".`);
    }
    filters.instructor = matches[0].code;
    if (!opts.json) {
      console.error(`Profesor: ${matches[0].description}`);
      if (matches.length > 1) console.error(`  (${matches.length - 1} coincidencias más, sé más específico si no es este)`);
    }
  }

  const { sections, totalCount } = await fetchAllSections({
    sigla: opts.sigla,
    term: opts.term,
    filters,
    max: opts.max,
    session,
  });

  // searchResults solo acepta siglas completas: si no hubo nada, sugiere
  // siglas usando el autocompletado de Banner (que sí hace prefijo).
  if (sections.length === 0 && opts.sigla) {
    const combos = await searchSubjectCourseCombos(opts.sigla, opts.term, session);
    if (combos.length > 0) {
      if (opts.json) {
        console.log(JSON.stringify({ totalCount: 0, sections: [], suggestions: combos }, null, 2));
      } else {
        console.log(`Sin resultados exactos para ${opts.sigla}. ¿Quisiste decir?`);
        for (const c of combos) console.log(`  ${c.code}  ${c.description}`);
      }
      return;
    }
  }

  if (opts.json) console.log(JSON.stringify({ totalCount, sections }, null, 2));
  else printTable(sections, totalCount);
}

main().catch((err) => {
  if (err instanceof UsageError || err?.code === 'ERR_PARSE_ARGS_UNKNOWN_OPTION') {
    console.error(`Error: ${err.message}\n\n${HELP}`);
    process.exit(2);
  }
  console.error(`Error: ${err.message}`);
  if (err?.cause) console.error(`  causa: ${err.cause.message ?? err.cause}`);
  process.exit(1);
});

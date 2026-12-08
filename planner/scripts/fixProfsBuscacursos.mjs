// Replace each section's professors with the ones Buscacursos lists for that NRC.
// Banner, for past terms, also attaches TAs (ayudantes) to sections; Buscacursos only lists the professors.
// Names keep Banner's full form when they match ("Baier Jorge" -> "Jorge Andrés Baier Aranda").
// Sections Buscacursos does not have (or lists without professors) keep Banner's primary instructors (the first `p1` names from dumpRaw).
// Usage: node fixProfsBuscacursos.mjs <term-file.json>
import { readFileSync, writeFileSync } from 'node:fs';

const [path] = process.argv.slice(2);
const data = JSON.parse(readFileSync(path, 'utf8'));
const term = String(data.term);
const period = { 20: '1', 22: '2', 24: '3' }[term.slice(4)];
if (!period) { console.error(`Semestre ${term} sin equivalente en Buscacursos`); process.exit(1); }
const semestre = `${term.slice(0, 4)}-${period}`;

const NAMED = { nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", ntilde: 'ñ', Ntilde: 'Ñ', uuml: 'ü', Uuml: 'Ü' };
const decode = (s) => s
  .replace(/&([aeiouAEIOU])(acute|grave|uml);/g, (_, c, k) => c.normalize('NFD') + { acute: '́', grave: '̀', uml: '̈' }[k])
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
  .replace(/&([a-zA-Z]+);/g, (m, k) => NAMED[k] ?? m).normalize('NFC');
const text = (cell) => decode(cell.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
const norm = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const tokens = (s) => norm(s).split(/[^a-z]+/).filter(Boolean);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function fetchSubject(prefix) {
  const url = `https://buscacursos.uc.cl/?cxml_semestre=${semestre}&cxml_sigla=${encodeURIComponent(prefix)}`;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 (horario-planner)' } });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.text();
    } catch (err) {
      if (attempt === 3) throw err;
      await sleep(3000 * attempt);
    }
  }
}

// Column indexes of the results table, found by the header row (the one with "NRC" and "Profesor").
// Logical columns: a header cell with colspan counts as that many columns. null if no such header.
function findColumns(html) {
  for (const row of html.match(/<tr\b[^>]*>[\s\S]*?<\/tr>/g) ?? []) {
    const labels = [];
    for (const m of row.matchAll(/<t[hd]\b([^>]*)>([\s\S]*?)<\/t[hd]>/g)) {
      const span = Number(/colspan\s*=\s*"?(\d+)/i.exec(m[1])?.[1] ?? 1);
      const label = norm(text(m[2]));
      for (let i = 0; i < span; i++) labels.push(label);
    }
    const nrc = labels.indexOf('nrc');
    const prof = labels.findIndex((l) => l.startsWith('profesor'));
    if (nrc >= 0 && prof >= 0) return { nrc, sigla: labels.indexOf('sigla'), prof };
  }
  return null;
}

// Best Banner name for one Buscacursos name: every Buscacursos token must be in the Banner name.
// Among those, most shared tokens wins; ties go to the higher Jaccard overlap (fewer extra tokens).
function bestMatch(name, candidates) {
  const want = [...new Set(tokens(name))];
  let best = null, bestScore = [-1, -1];
  for (const full of candidates) {
    const have = new Set(tokens(full));
    if (!want.every((t) => have.has(t))) continue;
    const shared = want.filter((t) => have.has(t)).length;
    const union = new Set([...want, ...have]).size;
    const score = [shared, shared / union];
    if (score[0] > bestScore[0] || (score[0] === bestScore[0] && score[1] > bestScore[1])) { best = full; bestScore = score; }
  }
  return best;
}

// NRC -> professor names (Buscacursos format "Apellido Nombre").
const byNrc = new Map();
const prefixes = [...new Set(data.sections.map((s) => /^[A-Z]+/.exec(s.c)?.[0]).filter(Boolean))].sort();
for (const prefix of prefixes) {
  const html = await fetchSubject(prefix);
  const found = findColumns(html);
  if (!found) console.error(`[${prefix}] sin encabezado NRC/Profesor; uso columnas NRC=0, Sigla=1, Profesor=10`);
  const cols = found ? { nrc: found.nrc, sigla: found.sigla >= 0 ? found.sigla : 1, prof: found.prof }
    : { nrc: 0, sigla: 1, prof: 10 };
  if (found && found.sigla < 0) console.error(`[${prefix}] columna Sigla no encontrada en el encabezado; uso 1`);
  for (const row of html.match(/<tr class="resultadosRow(?:Par|Impar)">[\s\S]*?<\/tr>/g) ?? []) {
    const cells = [...row.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((m) => text(m[1]));
    const nrc = cells[cols.nrc], sigla = cells[cols.sigla];
    if (!/^\d+$/.test(nrc || '') || !/^[A-Z]+\d/.test(sigla || '')) continue;
    byNrc.set(nrc, (cells[cols.prof] || '').split(',').map((x) => x.trim()).filter((x) => x && !/por fijar/i.test(x)));
  }
  await sleep(700);
}

// Safety: a maintenance page with HTTP 200 would leave almost no NRCs in the map. Do not write the file then.
const covered = data.sections.filter((s) => byNrc.has(s.n)).length;
if (covered < data.sections.length / 2) {
  console.error(`${semestre}: solo ${covered} de ${data.sections.length} secciones tienen NRC en Buscacursos (<50%); abortado, no se escribió ${path}`);
  process.exit(1);
}

let fixed = 0, fallback = 0, matchedNames = 0, rawNames = 0, before = 0, after = 0;
for (const s of data.sections) {
  before += s.p.length;
  const bc = byNrc.get(s.n) ?? [];
  if (bc.length) {
    const used = new Set();
    const names = bc.map((name) => {
      const full = bestMatch(name, s.p.filter((x) => !used.has(x)));
      if (full) { used.add(full); matchedNames++; return full; }
      rawNames++; return name;
    });
    s.p = [...new Set(names)];
    fixed++;
  } else {
    s.p = s.p1 > 0 ? s.p.slice(0, s.p1) : s.p;
    fallback++;
  }
  delete s.p1;
  after += s.p.length;
}
data.profsFrom = 'buscacursos';
writeFileSync(path, JSON.stringify(data));
console.error(`${semestre}: ${fixed} secciones desde Buscacursos, ${fallback} con el principal de Banner; nombres completos ${matchedNames}, sin calce ${rawNames}; profesores ${before} -> ${after}`);

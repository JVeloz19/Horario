// One-off: fill remaining prerequisite names from catalogo.uc.cl ("CURSO : <name>"), one request at a time
// with a pause between them. Saves progress every 50 courses. Courses without a catalog page go to data.sinFicha and are
// not asked for again. Usage: node addCatalogNames.mjs <data.json>
import { readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
const [path] = process.argv.slice(2);
const data = JSON.parse(readFileSync(path, 'utf8'));
data.reqNames = data.reqNames || {};
data.sinFicha = data.sinFicha || [];
const before = data.sinFicha.length;
const offered = new Set(data.sections.map((s) => s.c));
const missing = [...new Set(Object.values(data.req).flatMap((r) => r[0].match(/\b[A-Z]{2,4}\d{3,4}[A-Z]?\b/g) || []))]
  .filter((c) => !offered.has(c) && !data.reqNames[c] && !data.sinFicha.includes(c));
console.error('faltan', missing.length);
const UA = 'Mozilla/5.0 (X11; Linux x86_64; rv:128.0) Gecko/20100101 Firefox/128.0';
const ENT = { aacute: 'á', eacute: 'é', iacute: 'í', oacute: 'ó', uacute: 'ú', Aacute: 'Á', Eacute: 'É', Iacute: 'Í', Oacute: 'Ó', Uacute: 'Ú', ntilde: 'ñ', Ntilde: 'Ñ', uuml: 'ü', amp: '&', quot: '"', nbsp: ' ' };
const decode = (s) => s.replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&([a-zA-Z]+);/g, (m, n) => ENT[n] ?? m);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let found = 0, none = 0, errors = 0;
for (const [i, code] of missing.entries()) {
  let html = '';
  try {
    html = execFileSync('curl', ['-s', '--max-time', '25', '-A', UA, `https://catalogo.uc.cl/index.php?tmpl=component&option=com_catalogo&view=programa&sigla=${code}`], { encoding: 'utf8', maxBuffer: 8 << 20 });
  } catch { errors++; await sleep(1500); continue; }
  if (/Access Forbidden/.test(html)) { console.error('bloqueado en', code, '- me detengo'); break; }
  const m = decode(html.replace(/<[^>]+>/g, ' ')).match(/CURSO\s*:\s*([^\n]+?)\s+SIGLA\s*:/) || decode(html.replace(/<[^>]+>/g, '\n')).match(/CURSO\s*:\s*([^\n]+)/);
  const name = m && m[1].replace(/\s+/g, ' ').trim();
  if (name && name.length < 120) { data.reqNames[code] = name; found++; } else { data.sinFicha.push(code); none++; }
  if ((i + 1) % 50 === 0) { writeFileSync(path, JSON.stringify(data)); console.error(`${i + 1}/${missing.length} · ${found} con nombre`); }
  await sleep(1500);
}
// Not a single name: more likely the catalog is down than all those courses missing. Ask again next time.
if (!found && none > 20) data.sinFicha.length = before;
writeFileSync(path, JSON.stringify(data));
console.error(`fin: ${found} nombres nuevos, ${none} sin ficha, ${errors} errores`);

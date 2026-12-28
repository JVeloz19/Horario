// One-off: clean data.req into [courseExpr, programs[]]: decode entities, fix stray parentheses,
// and move program-only alternatives ("[Ing Civil Computac]") out of the expression.
import { readFileSync, writeFileSync } from 'node:fs';
const [path] = process.argv.slice(2);
const data = JSON.parse(readFileSync(path, 'utf8'));
const ENT = { aacute: 'á', eacute: 'é', iacute: 'í', oacute: 'ó', uacute: 'ú', Aacute: 'Á', Eacute: 'É', Iacute: 'Í', Oacute: 'Ó', Uacute: 'Ú', ntilde: 'ñ', Ntilde: 'Ñ', uuml: 'ü', amp: '&', quot: '"', nbsp: ' ' };
const decode = (s) => s.replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&([a-zA-Z]+);/g, (m, n) => ENT[n] ?? m);
const balanced = (e) => { let d = 0; for (const ch of e) { if (ch === '(') d++; if (ch === ')' && --d < 0) return false; } return d === 0; };
function unwrap(e) {
  e = e.trim();
  for (let k = 0; k < 6; k++) e = e.replace(/\(([^()]+?)\)/g, (m, inner) => (/ (y|o) /.test(inner) ? m : inner));
  while (/^\(.*\)$/.test(e)) { let d = 0, wraps = true; for (let i = 0; i < e.length - 1; i++) { if (e[i] === '(') d++; if (e[i] === ')') d--; if (d === 0) { wraps = false; break; } } if (!wraps) break; e = e.slice(1, -1).trim(); }
  return e;
}
function splitTop(e, sep) { const out = []; let d = 0, start = 0; for (let i = 0; i < e.length; i++) { if (e[i] === '(') d++; else if (e[i] === ')') d--; else if (d === 0 && e.startsWith(sep, i)) { out.push(e.slice(start, i)); start = i + sep.length; i += sep.length - 1; } } out.push(e.slice(start)); return out.map((x) => x.trim()).filter(Boolean); }
let moved = 0, fixed = 0;
for (const [code, raw] of Object.entries(data.req)) {
  if (Array.isArray(raw)) continue; // already clean
  let e = decode(raw).replace(/\s+/g, ' ');
  if (!balanced(e)) { e = e.replace(/[()]/g, ''); fixed++; }
  e = unwrap(e);
  const terms = splitTop(e, ' o ');
  const programs = [], keep = [];
  for (const t of terms) { const u = unwrap(t); if (/^\[[^\]]+\]$/.test(u)) programs.push(u.slice(1, -1)); else keep.push(t); }
  if (programs.length) moved++;
  const expr = keep.length ? unwrap(keep.join(' o ')) : '';
  data.req[code] = programs.length ? [expr, programs] : [expr];
}
for (const k of Object.keys(data.req)) if (!data.req[k][0] && !data.req[k][1]) delete data.req[k];
writeFileSync(path, JSON.stringify(data));
console.log('limpios', Object.keys(data.req).length, 'con programas separados', moved, 'paréntesis arreglados', fixed);
for (const c of ['IIC2133', 'IIC3413', 'AST211', 'IIC2440']) console.log(c, JSON.stringify(data.req[c]));
console.log(Object.entries(data.req).filter(([, v]) => /\[/.test(v[0])).slice(0, 4).map(([k, v]) => k + ' ' + JSON.stringify(v)).join('\n'));

// Prerequisites from Banner's getSectionPrerequisites, keeping which ones "may be taken concurrently" (correquisitos),
// marked with "~" after the code. Returns [expression, programs?] as in data.req, or null. Used by addReq and addCoreq.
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
function clean(raw) {
  let e = decode(raw).replace(/\s+/g, ' ');
  if (!balanced(e)) e = e.replace(/[()]/g, '');
  e = unwrap(e).replace(/(\s+(o|y))+\s*$/, '').replace(/^\s*((o|y)\s+)+/, '');
  const programs = [], keep = [];
  for (const t of splitTop(e, ' o ')) { const u = unwrap(t); if (/^\[[^\]]+\]$/.test(u)) programs.push(u.slice(1, -1)); else keep.push(t); }
  const expr = keep.length ? unwrap(keep.join(' o ')) : '';
  return expr || programs.length ? (programs.length ? [expr, programs] : [expr]) : null;
}
export function parseCoreq(html) {
  const out = [];
  if (/cappPreqTable/.test(html)) {
    const text = decode([...html.matchAll(/<pre>([\s\S]*?)<\/pre>/g)].map((m) => m[1]).join('\n')).replace(/^Prerequisites:.*$/m, '');
    for (const line of text.split('\n').map((l) => l.trim()).filter(Boolean)) {
      if (line === '(' || line === ')') out.push(line);
      else if (/^and$/i.test(line)) out.push('y');
      else if (/^or$/i.test(line)) out.push('o');
      else if (/^Course or Test:/i.test(line)) { const m = line.match(/Course or Test:\s*([A-Z]{2,4})\b.*?\s(\d{3,4}[A-Z]?)\b(.*)$/); if (m) out.push(m[1] + m[2] + (/May be taken concurrently/i.test(m[3]) ? '~' : '')); }
      else if (/^May be taken concurrently/i.test(line)) { const k = out.length - 1; if (k >= 0 && /^[A-Z]{2,4}\d/.test(out[k]) && !out[k].endsWith('~')) out[k] += '~'; }
      else if (/^Student Attributes:/i.test(line)) out.push(`[${line.replace(/^Student Attributes:\s*/i, '').trim()}]`);
    }
  } else if (/basePreqTable/.test(html)) {
    for (const row of (html.split(/<tbody>/)[1] || '').split(/<tr>/).slice(1)) {
      const td = [...row.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((m) => decode(m[1].replace(/<[^>]+>/g, '')).trim());
      const [andor, lp, test, score, subj, num, , , rp] = td;
      if (/^and$/i.test(andor)) out.push('y'); else if (/^or$/i.test(andor)) out.push('o');
      if (lp) out.push(lp);
      if (subj && num) out.push(subj.split(/\s+/)[0] + num);
      if (rp) out.push(rp);
    }
  }
  return out.length ? clean(out.join(' ')) : null;
}

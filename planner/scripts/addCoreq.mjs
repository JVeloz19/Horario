// One-off: re-read every course's prerequisites from Banner keeping which ones "may be taken concurrently"
// (correquisitos), marked with "~" after the code: "IIC2233~". Usage: node addCoreq.mjs <data.json>
import { readFileSync, writeFileSync } from 'node:fs';
import { createAnonymousUcSession, searchCourse } from '../../backend/ucClient.js';
const BASE = 'https://registration9.uc.cl/StudentRegistrationSsb/ssb';
const [path] = process.argv.slice(2);
const data = JSON.parse(readFileSync(path, 'utf8'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const session = await createAnonymousUcSession();
// --- parse, copied from addReq.mjs + fixReq.mjs ---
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
function parse(html) {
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

let sessionTerm = null;
async function fetchReq(term, crn) {
  if (sessionTerm !== term) { await searchCourse({ subjectCourse: 'IIC2133', term, session }).catch(() => {}); sessionTerm = term; }
  const cookie = Object.entries(session.cookies).map(([k, v]) => `${k}=${v}`).join('; ');
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(`${BASE}/searchResults/getSectionPrerequisites`, { method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8', 'X-Requested-With': 'XMLHttpRequest' }, body: new URLSearchParams({ term, courseReferenceNumber: crn }).toString() });
      if (res.ok) return { html: await res.text() };
    } catch { /* retry */ }
    await sleep(1000 * (attempt + 1));
  }
  return null;
}
const first = new Map();
for (const s of data.sections) if (!first.has(s.c)) first.set(s.c, s.n);
const codes = Object.keys(data.req);
const jobs = [];
for (const c of codes) {
  if (first.has(c)) jobs.push({ c, term: String(data.term), crn: first.get(c) });
  else if (data.hist?.[c]) jobs.push({ c, term: data.hist[c], crn: null });
}
jobs.sort((a, b) => (a.term < b.term ? 1 : a.term > b.term ? -1 : 0));
let done = 0, changed = 0, co = 0, failed = 0;
for (const j of jobs) {
  if (!j.crn) {
    sessionTerm = null;
    const r = await searchCourse({ subjectCourse: j.c, term: j.term, session }).catch(() => null);
    sessionTerm = j.term;
    j.crn = r?.sections?.[0]?.nrc;
    if (!j.crn) { failed++; continue; }
  }
  const got = await fetchReq(j.term, j.crn);
  if (!got) { failed++; continue; }
  const r = parse(got.html);
  if (r && r[0].includes('~')) {
    co++;
    if (JSON.stringify(r) !== JSON.stringify(data.req[j.c])) { data.req[j.c] = r; changed++; }
  }
  if (++done % 250 === 0) { console.error(`${done}/${jobs.length} · ${co} con correquisitos`); writeFileSync(path, JSON.stringify(data)); }
  await sleep(150);
}
writeFileSync(path, JSON.stringify(data));
console.error(`fin: ${done} revisados, ${co} con correquisitos, ${changed} actualizados, ${failed} fallidos`);

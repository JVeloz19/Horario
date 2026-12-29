// One-off: for every course a prerequisite chain reaches that is not offered in data.term, find the last
// term Banner shows it (data.hist[code] = term), its title (data.reqNames) and, from that term's section,
// its own prerequisites (data.req), repeating until the chain closes. Courses already in data.hist, or in data.sinHist
// (looked for and not found in any term), are not looked for again, so a run that was cut continues where it was.
// Usage: node addHistory.mjs <data.json>
import { readFileSync, writeFileSync } from 'node:fs';
import { createAnonymousUcSession, searchCourse, listTerms } from '../../backend/ucClient.js';
const BASE = 'https://registration9.uc.cl/StudentRegistrationSsb/ssb';
const [path] = process.argv.slice(2);
const data = JSON.parse(readFileSync(path, 'utf8'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const CODE = /\b[A-Z]{2,4}\d{3,4}[A-Z]?\b/g;
const codesIn = (r) => (r?.[0] || '').match(CODE) || [];
const offered = new Set(data.sections.map((s) => s.c));
data.reqNames ||= {};
const hist = { ...data.hist }; // code -> last term seen
const seenAt = {};    // code -> nrc in that term
const terms = (await listTerms({ max: 14 })).map((t) => t.code).filter((t) => t < data.term);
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
      else if (/^Course or Test:/i.test(line)) { const m = line.match(/Course or Test:\s*([A-Z]{2,4})\b.*?\s(\d{3,4}[A-Z]?)\s*$/); if (m) out.push(m[1] + m[2]); }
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
async function prereqs(term, crn) {
  if (sessionTerm !== term) { await searchCourse({ subjectCourse: 'IIC2133', term, session }).catch(() => {}); sessionTerm = term; }
  const cookie = Object.entries(session.cookies).map(([k, v]) => `${k}=${v}`).join('; ');
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(`${BASE}/searchResults/getSectionPrerequisites`, { method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8', 'X-Requested-With': 'XMLHttpRequest' }, body: new URLSearchParams({ term, courseReferenceNumber: crn }).toString() });
      if (res.ok) return parse(await res.text());
    } catch { /* retry */ }
    await sleep(1000 * (attempt + 1));
  }
  return undefined;
}

const looked = new Set([...Object.keys(hist), ...(data.sinHist ?? [])]);
const unsure = new Set(); // not found, but some search of their subject failed: looked for again next time
for (let round = 1; round <= 8; round++) {
  const wanted = new Set(Object.values(data.req).flatMap(codesIn).filter((c) => !offered.has(c) && !looked.has(c)));
  if (!wanted.size) break;
  console.error(`ronda ${round}: ${wanted.size} siglas`);
  for (const term of terms) {
    const subjects = [...new Set([...wanted].filter((c) => !hist[c]).map((c) => c.match(/^[A-Z]+/)[0]))];
    if (!subjects.length) break;
    for (const subject of subjects) {
      for (let offset = 0; offset < 5000; offset += 500) {
        let r;
        sessionTerm = null;
        try { r = await searchCourse({ term, pageOffset: offset, pageMaxSize: 500, session, filters: { subject } }); }
        catch (e) {
          console.error('error', term, subject, e.message);
          for (const c of wanted) if (c.match(/^[A-Z]+/)[0] === subject) unsure.add(c);
          break;
        }
        for (const s of r.sections) {
          const code = s.subjectCourse || `${s.subject}${s.courseNumber}`;
          if (wanted.has(code) && !hist[code]) { hist[code] = term; seenAt[code] = s.nrc; if (s.title && !data.reqNames[code]) data.reqNames[code] = s.title; }
        }
        if (r.sections.length < 500) break;
        await sleep(300);
      }
      await sleep(300);
    }
  }
  // Prerequisites of the ones found, grouped by term (the session is tied to one term at a time).
  const found = [...wanted].filter((c) => hist[c] && !data.req[c]);
  let got = 0;
  for (const c of found.sort((a, b) => hist[a] - hist[b])) {
    const r = await prereqs(hist[c], seenAt[c]);
    if (r) { data.req[c] = r; got++; }
    await sleep(250);
  }
  for (const c of wanted) looked.add(c);
  console.error(`ronda ${round}: ${[...wanted].filter((c) => hist[c]).length} vistos, ${got} con requisitos propios`);
  data.hist = hist;
  data.sinHist = [...looked].filter((c) => !hist[c] && !unsure.has(c)).sort();
  writeFileSync(path, JSON.stringify(data));
}
data.hist = hist;
writeFileSync(path, JSON.stringify(data));
const never = [...looked].filter((c) => !hist[c]).length;
const byTerm = {}; for (const t of Object.values(hist)) byTerm[t] = (byTerm[t] || 0) + 1;
console.error('fin. último periodo visto:', JSON.stringify(byTerm), 'sin registro en', terms.length, 'periodos:', never);

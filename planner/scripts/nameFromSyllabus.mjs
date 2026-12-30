// The course name inside a Banner syllabus, for addNames.mjs.
const ENT = { aacute: 'á', eacute: 'é', iacute: 'í', oacute: 'ó', uacute: 'ú', Aacute: 'Á', Eacute: 'É', Iacute: 'Í', Oacute: 'Ó', Uacute: 'Ú', ntilde: 'ñ', Ntilde: 'Ñ', uuml: 'ü', Uuml: 'Ü', amp: '&', quot: '"', nbsp: ' ', ordm: 'º', ordf: 'ª', ndash: '–', mdash: '—', ldquo: '“', rdquo: '”', laquo: '«', raquo: '»', Yacute: 'Ý', yacute: 'ý' };
const decode = (s) => s.replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&([a-zA-Z]+);/g, (m, n) => ENT[n] ?? m);
const norm = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

const SMALL = new Set(['a', 'al', 'con', 'de', 'del', 'e', 'el', 'en', 'entre', 'la', 'las', 'lo', 'los', 'o', 'para', 'por', 'sin', 'sobre', 'u', 'un', 'una', 'y', 'ante', 'bajo', 'desde', 'hacia', 'hasta', 'según', 'tras', 'and', 'of', 'the', 'for', 'in', 'to']);
const ROMAN = /^(i{1,3}|iv|v|vi{0,3}|ix|x{1,3}|xi{0,3})$/i;
SMALL.add('como');
export function titleCase(upper) {
  const s = upper.toLowerCase().replace(/\s*([:,;])\s*/g, '$1 ').replace(/\s+/g, ' ').trim();
  let afterColon = true;
  return s.split(/([\s\-\/(),:;.]+)/).map((w) => {
    if (!/\p{L}/u.test(w)) { if (/:/.test(w)) afterColon = true; return w; }
    const start = afterColon; afterColon = false;
    if (ROMAN.test(w)) return w.toUpperCase();
    if (!start && SMALL.has(w)) return w;
    return w.charAt(0).toUpperCase() + w.slice(1);
  }).join('');
}

// Syllabus text starts with "CURSO: <NAME>" (colon spacing varies). Some put every header on one line, even glued to
// the name ("...comunicaciones INOMBRE EN INGLES : ..."); others have no name, and the description follows "CURSO:".
const NEXT_HEADER = /\s*(NOMBRE\s+EN\s+INGL[EÉ]S|TRADUCCI[OÓ]N(\s*\([^)]*\))?|SIGLA|CR[EÉ]DITOS)\s*:.*$/i;
// A "TRADUCCIÓN" header left without its colon, unless it is part of the name ("teoría de la traducción").
const BARE_HEADER = /(?<!\s(de|la|en|y|e))\s+TRADUCCI[OÓ]N$/i;
const DESCRIPTION = /^(este|esta|el presente|la presente)\s/i;
const MAX_NAME = 150; // the longest real names are about 120 characters

export function parse(html) {
  const text = decode(html.replace(/<[^>]+>/g, '\n'));
  const m = text.match(/CURSO\s*:\s*([^\n]+)/);
  if (!m) return null;
  const name = m[1].replace(NEXT_HEADER, '').replace(/\s+/g, ' ').trim().replace(BARE_HEADER, '');
  return name.length >= 3 && name.length <= MAX_NAME && !DESCRIPTION.test(name) ? name : null;
}

// Accept the syllabus name only if it plausibly is the same course as Banner's (abbreviated) title:
// the first three letters of their first words must agree.
// Same course if, ignoring articles/prepositions, the first significant words share their first 3 letters,
// or at least half of the short title's significant words start (4 letters) like a word of the full name.
export function sameCourse(full, short) {
  const words = (x) => norm(x).replace(/[^a-z0-9 ]/g, ' ').trim().split(/\s+/).filter((w) => w && !SMALL.has(w));
  const a = words(full), b = words(short);
  if (!a.length || !b.length) return false;
  if (a[0].slice(0, 3) === b[0].slice(0, 3)) return true;
  const sig = b.filter((w) => w.length >= 4);
  const hits = sig.filter((w) => a.some((x) => x.startsWith(w.slice(0, 4))));
  return sig.length > 0 && hits.length * 2 >= sig.length;
}


// Two self-contained HTMLs from a page folder: "liviano" (no programs) and "completo" (programs inline,
// one gzip+base64 block per subject prefix, decompressed only when opened).
// Usage: node planner/scripts/buildPortable.cjs  (writes planner/horario-uc-2027-1-liviano.html and -completo.html)
const fs = require('fs'), path = require('path'), zlib = require('zlib');
const dir = path.join(__dirname, '..'), outPrefix = path.join(dir, 'horario-uc-2027-1');
let page = fs.readFileSync(path.join(dir, 'index.html'), 'utf8');
const data = fs.readFileSync(path.join(dir, 'data.json'), 'utf8').replace(/</g, '\\u003c');
const before = "const res = await fetch('data.json');";
if (!page.includes(before)) throw new Error('load() anchor not found');
page = page.replace(before, "const inline = document.getElementById('uc-data');\n    if (inline) return JSON.parse(inline.textContent);\n    " + before);
page = page.replace('<meta name="claude:viewport-fit-sides" content="cover">\n', '');
const wrap = (extra) => `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<style>:root{color-scheme:light}body{margin:0}img{max-width:100%}[hidden]{display:none!important}</style>
</head>
<body>
<script type="application/json" id="uc-data">${data}</script>
${extra}
${page}
</body>
</html>
`;
const gz = (s) => zlib.gzipSync(Buffer.from(s), { level: 9 }).toString('base64');
const progDir = path.join(dir, 'programas');
let blocks = '';
for (const f of fs.readdirSync(progDir).filter((f) => f.endsWith('.json')).sort()) {
  const id = f === 'index.json' ? 'uc-prog-index' : 'uc-prog-' + f.slice(0, -5);
  blocks += `<script type="application/octet-stream" id="${id}">${gz(fs.readFileSync(path.join(progDir, f), 'utf8'))}</script>\n`;
}
const lite = wrap('<script type="application/json" id="uc-noprog">{}</script>');
const full = wrap(blocks);
fs.writeFileSync(`${outPrefix}-liviano.html`, lite);
fs.writeFileSync(`${outPrefix}-completo.html`, full);
console.log('liviano', (Buffer.byteLength(lite) / 1e6).toFixed(1), 'MB · completo', (Buffer.byteLength(full) / 1e6).toFixed(1), 'MB');

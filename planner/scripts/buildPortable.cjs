// Build a single self-contained HTML (data inlined) from the artifact page.
const fs = require('fs');
let page = fs.readFileSync(require('path').join(__dirname, '../index.html'), 'utf8');
const data = fs.readFileSync(require('path').join(__dirname, '../data.json'), 'utf8').replace(/</g, '\\u003c');
const before = "const res = await fetch('data.json');";
if (!page.includes(before)) throw new Error('load() anchor not found');
page = page.replace(before,
  "const inline = document.getElementById('uc-data');\n    if (inline) return JSON.parse(inline.textContent);\n    " + before);
page = page.replace('<meta name="claude:viewport-fit-sides" content="cover">\n', '');
const out = `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<style>:root{color-scheme:light}body{margin:0}img{max-width:100%}[hidden]{display:none!important}</style>
</head>
<body>
<script type="application/json" id="uc-data">${data}</script>
${page}
</body>
</html>
`;
fs.writeFileSync(require('path').join(__dirname, '../horario-uc-2027-1.html'), out);
console.log('bytes', Buffer.byteLength(out));

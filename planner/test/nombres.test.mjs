import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parse } from '../scripts/nameFromSyllabus.mjs';

test('nombre desde el programa: corta en el encabezado siguiente, aunque venga pegado', () => {
  assert.equal(parse('<p>CURSO : Metodología avanzada para las comunicaciones INOMBRE EN INGLES : Advanced Seminar ISIGLA : COM8000 CRÉDITOS : 10</p>'),
    'Metodología avanzada para las comunicaciones I');
  assert.equal(parse('<p>CURSO:PRÁCTICA DE TRADUCCIÓN</p><p>TRADUCCIÓN:TRANSLATION PRACTICE</p>'), 'PRÁCTICA DE TRADUCCIÓN');
  assert.equal(parse('<p>CURSO: TEORÍA DE LA TRADUCCIÓN SIGLA: LET0000</p>'), 'TEORÍA DE LA TRADUCCIÓN');
  assert.equal(parse('<p>CURSO:TESIS DOCTORAL ITRADUCCIÓN (INGLÉS): DOCTORAL THESIS I</p>'), 'TESIS DOCTORAL I');
  assert.equal(parse('<p>CURSO: ASPECTOS MÉDICOS DEL CÁNCER TRADUCCIÓN</p>'), 'ASPECTOS MÉDICOS DEL CÁNCER');
});

test('nombre desde el programa: un programa sin nombre no convierte la descripción en nombre', () => {
  assert.equal(parse('<p>CURSO:</p><p>Este seminario es un curso de nivel avanzado.</p>'), null);
  assert.equal(parse(`<p>CURSO: ${'muy largo '.repeat(30)}</p>`), null);
});

test('ningún nombre publicado es un programa entero', () => {
  const { full } = JSON.parse(readFileSync(new URL('../data.json', import.meta.url), 'utf8'));
  const bad = Object.entries(full).filter(([, n]) => n.length > 150 || /(sigla|cr[eé]ditos|nombre en ingl[eé]s)\s*:/i.test(n));
  assert.deepEqual(bad.map(([c]) => c), []);
});

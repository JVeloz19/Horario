// The rehearsal script (scripts/ensayo.mjs), against the fake Banner.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Planner, enriched, semester, stored } from './entorno.mjs';

const terms = { 202524: semester('202524', { to: 2 }), 202620: semester('202620'), 202622: semester('202622', { from: 5, to: 15 }), 202720: semester('202720') };
const frozen = (code) => stored(code, terms[code], { profsFrom: 'buscacursos' });
const req = { IIC1006: 'IIC1005' };

function rehearse(t, fallas = []) {
  const p = new Planner({ data: enriched('202720', terms[202720]), terms: { 202524: frozen('202524'), 202620: frozen('202620'), 202622: frozen('202622') } });
  t.after(() => p.close());
  const files = ['data.json', 'terms/202524.json', 'terms/202620.json', 'terms/202622.json'];
  const before = files.map((f) => p.text(f));
  const r = p.run('ensayo.mjs', ['202622'], { terms, req, fallas });
  assert.deepEqual(files.map((f) => p.text(f)), before, 'el ensayo no debe tocar los datos');
  return r;
}

test('el ensayo hace el cambio completo sin tocar los datos', (t) => {
  const r = rehearse(t);
  assert.equal(r.code, 0, r.output);
  assert.match(r.output, /El cambio habría funcionado/);
  assert.match(r.output, /Buscacursos responde/);
  assert.match(r.output, /Programas: \d+ descargados/);
  assert.match(r.output, /\| addDesc \| [\d.]+ min \|/);
});

test('el ensayo queda en rojo si no llegan descripciones ni requisitos', (t) => {
  const r = rehearse(t, ['detalles']);
  assert.equal(r.code, 1, r.output);
  assert.match(r.output, /El semestre no cambió: sigue 202620/);
});

test('el ensayo solo informa si Buscacursos falla', (t) => {
  const r = rehearse(t, ['buscacursos']);
  assert.equal(r.code, 0, r.output);
  assert.match(r.output, /Buscacursos NO sirvió/);
});

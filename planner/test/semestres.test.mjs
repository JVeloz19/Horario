// The semester change and the daily refresh, run with the real scripts against a fake Banner.
// Run from the repo root: node --test planner/test/*.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Planner, courses, enriched, semester, stored } from './entorno.mjs';

const OLD = '202720', NEW = '202722';
const oldSem = semester(OLD, { from: 0, to: 10, start: '2027-03-03', end: '2027-06-25' });
// Half of the new semester's courses were not offered in the old one.
const newSem = semester(NEW, { from: 5, to: 15, start: '2027-08-04', end: '2027-11-26' });
const req = { IIC1006: 'IIC1005', MAT1012: 'MAT1001' };
const first = (sem, share) => ({ ...sem, sections: sem.sections.filter((_, i) => i % 20 < share * 20) });

function withPlanner(t, setup = { data: enriched(OLD, oldSem) }) {
  const p = new Planner(setup);
  t.after(() => p.close());
  return p;
}
const missing = (d, key) => courses(d).filter((c) => !d[key]?.[c]);

test('sin semestres nuevos no cambia nada', (t) => {
  const p = withPlanner(t);
  const before = p.text('data.json');
  const r = p.sync(['--detect'], { terms: { [OLD]: oldSem } });
  assert.equal(r.code, 0, r.output);
  assert.equal(p.text('data.json'), before);
  assert.deepEqual(p.read('terms.json').map((x) => x.code), [OLD]);
});

test('un semestre nuevo con menos del 30 % de las secciones espera', (t) => {
  const p = withPlanner(t);
  const r = p.sync(['--detect'], { terms: { [OLD]: oldSem, [NEW]: first(newSem, 0.2) } });
  assert.equal(r.code, 0, r.output);
  assert.equal(p.read('data.json').term, OLD);
});

test('un semestre nuevo completo pasa a ser el principal, con todos sus datos', (t) => {
  const p = withPlanner(t);
  const r = p.sync(['--detect'], { terms: { [OLD]: oldSem, [NEW]: newSem }, req });
  assert.equal(r.code, 0, r.output);
  const d = p.read('data.json');
  assert.equal(d.term, NEW);
  assert.equal(d.sections.length, newSem.sections.length);
  assert.deepEqual(d.dates, ['2027-08-04', '2027-11-26']);
  assert.match(d.added, /^\d{4}-\d{2}-\d{2}$/);
  assert.deepEqual(missing(d, 'desc'), []);
  assert.deepEqual(missing(d, 'full'), []);
  assert.deepEqual(d.req, { IIC1006: ['IIC1005'], MAT1012: ['MAT1001'] });
  assert.equal(d.hist.MAT1001, OLD, 'un requisito que ya no se dicta recuerda su último semestre');
  assert.equal(d.sections.filter((s) => s.a?.includes('ARTS')).length, 8);
  // The old one stays available and live (not frozen).
  const old = p.read(`terms/${OLD}.json`);
  assert.equal(old.sections.length, oldSem.sections.length);
  assert.equal(old.profsFrom, undefined);
  assert.deepEqual(p.read('terms.json').map((x) => [x.code, x.file]), [[NEW, 'data.json'], [OLD, `terms/${OLD}.json`]]);
});

test('un TAV nuevo se agrega sin reemplazar al principal', (t) => {
  const p = withPlanner(t);
  const tav = semester('202724', { to: 1, start: '2028-01-03', end: '2028-01-28' });
  const r = p.sync(['--detect'], { terms: { [OLD]: oldSem, 202724: tav } });
  assert.equal(r.code, 0, r.output);
  assert.equal(p.read('data.json').term, OLD);
  assert.equal(p.read('terms/202724.json').sections.length, tav.sections.length);
});

test('la actualización diaria cambia cupos y conserva descripciones y semestres congelados', (t) => {
  const frozenSem = semester('202622');
  const p = withPlanner(t, { data: enriched(OLD, oldSem), terms: { 202622: stored('202622', frozenSem, { profsFrom: 'buscacursos' }) } });
  const frozen = p.text('terms/202622.json');
  const today = structuredClone(oldSem);
  today.sections[0].av = 3;
  const r = p.sync(['--refresh'], { terms: { [OLD]: today, 202622: semester('202622', { to: 9 }) } });
  assert.equal(r.code, 0, r.output);
  const d = p.read('data.json');
  assert.equal(d.sections.find((s) => s.n === today.sections[0].n).av, 3);
  assert.deepEqual(missing(d, 'desc'), []);
  assert.equal(p.text('terms/202622.json'), frozen);
});

test('una descarga con muchas menos secciones se rechaza y queda en rojo', (t) => {
  const p = withPlanner(t);
  const before = p.text('data.json');
  const r = p.sync(['--refresh'], { terms: { [OLD]: first(oldSem, 0.5) } });
  assert.equal(r.code, 1, r.output);
  assert.equal(p.text('data.json'), before);
});

test('un semestre terminado se congela con los profesores de Buscacursos', (t) => {
  const done = semester('202622', { start: '2025-08-04', end: '2025-11-28' });
  const p = withPlanner(t, { data: enriched(OLD, oldSem), terms: { 202622: stored('202622', done) } });
  const r = p.sync(['--refresh'], { terms: { [OLD]: oldSem, 202622: done } });
  assert.equal(r.code, 0, r.output);
  const d = p.read('terms/202622.json');
  assert.equal(d.profsFrom, 'buscacursos');
  assert.ok(d.sections.every((s) => s.p.length === 1 && s.p[0] === 'Ana Soto'));
});

// Known problems of the semester change. "todo" tests run and are reported, but do not fail the suite; the PR that
// fixes them removes the mark.
const PENDING = { todo: 'se arregla en el PR del cambio de semestre' };

test('un semestre que aparece incompleto y crece termina con todos sus datos', PENDING, (t) => {
  const p = withPlanner(t);
  p.sync(['--detect'], { terms: { [OLD]: oldSem, [NEW]: first(newSem, 0.5) }, req });
  assert.equal(p.read('data.json').term, NEW);
  p.sync(['--refresh'], { terms: { [OLD]: oldSem, [NEW]: newSem }, req });
  const d = p.read('data.json');
  assert.equal(d.sections.length, newSem.sections.length);
  assert.deepEqual(missing(d, 'desc'), []);
  assert.deepEqual(d.req, { IIC1006: ['IIC1005'], MAT1012: ['MAT1001'] });
});

test('si fallan las descripciones y requisitos, no se publica vacío a la primera', PENDING, (t) => {
  const p = withPlanner(t);
  p.sync(['--detect'], { terms: { [OLD]: oldSem, [NEW]: newSem }, fallas: ['detalles'] });
  assert.equal(p.read('data.json').term, OLD);
});

test('un paso secundario que falla no bloquea el semestre nuevo', PENDING, (t) => {
  const p = withPlanner(t);
  p.sync(['--detect'], { terms: { [OLD]: oldSem, [NEW]: newSem }, fallas: ['periodos'] });
  assert.equal(p.read('data.json').term, NEW);
});

test('el semestre anterior conserva las descripciones de los ramos que no siguen', PENDING, (t) => {
  const p = withPlanner(t);
  p.sync(['--detect'], { terms: { [OLD]: oldSem, [NEW]: newSem } });
  const d = p.read('data.json'), old = p.read(`terms/${OLD}.json`);
  assert.deepEqual(courses(old).filter((c) => !d.desc[c] && !old.desc?.[c]), []);
});

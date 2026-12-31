// The semester change and the daily refresh, run with the real scripts against a fake Banner.
// Run from the repo root: node --test planner/test/*.test.mjs
import { join } from 'node:path';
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

test('un semestre que aparece incompleto y crece termina con todos sus datos', (t) => {
  const p = withPlanner(t);
  p.sync(['--detect'], { terms: { [OLD]: oldSem, [NEW]: first(newSem, 0.5) }, req });
  assert.equal(p.read('data.json').term, NEW);
  const r = p.sync(['--refresh'], { terms: { [OLD]: oldSem, [NEW]: newSem }, req });
  assert.equal(r.code, 0, r.output);
  const d = p.read('data.json');
  assert.equal(d.sections.length, newSem.sections.length);
  assert.deepEqual(missing(d, 'desc'), []);
  assert.deepEqual(missing(d, 'full'), []);
  assert.deepEqual(d.req, { IIC1006: ['IIC1005'], MAT1012: ['MAT1001'] });
  assert.deepEqual([d.faltan.full, d.faltan.desc, d.faltan.req], [[], [], []]);
  assert.equal(d.hist.MAT1001, OLD);
});

test('si fallan las descripciones y requisitos espera, pero no más de 48 horas', (t) => {
  const p = withPlanner(t);
  const down = { terms: { [OLD]: oldSem, [NEW]: newSem }, req, fallas: ['detalles'] };
  const r = p.sync(['--detect'], down);
  assert.equal(r.code, 1, r.output);
  assert.equal(p.read('data.json').term, OLD);
  const seen = p.read('estado.json').primeraVez[NEW];
  p.sync(['--detect'], down);
  assert.equal(p.read('estado.json').primeraVez[NEW], seen, 'el plazo cuenta desde la primera vez');

  p.write('estado.json', { primeraVez: { [NEW]: new Date(Date.now() - 49 * 3600000).toISOString() } });
  assert.equal(p.sync(['--detect'], down).code, 0);
  const d = p.read('data.json');
  assert.equal(d.term, NEW);
  assert.equal(d.desc.IIC1006[0], 'Descripción guardada de IIC1006', 'mientras tanto sirve la del semestre anterior');
  assert.equal(d.faltan.req.length, courses(d).length);
  assert.deepEqual(p.read('estado.json').primeraVez, {});

  p.sync(['--detect'], { ...down, fallas: [] });
  const done = p.read('data.json');
  assert.deepEqual(missing(done, 'desc'), []);
  assert.deepEqual(done.req, { IIC1006: ['IIC1005'], MAT1012: ['MAT1001'] });
});

test('unos pocos ramos sin respuesta no demoran el semestre, y se piden de nuevo', (t) => {
  const p = withPlanner(t);
  const terms = { [OLD]: oldSem, [NEW]: newSem };
  assert.equal(p.sync(['--detect'], { terms, req, sinRespuesta: ['MAT1012'] }).code, 0);
  assert.deepEqual(p.read('data.json').faltan.req, ['MAT1012']);
  p.sync(['--detect'], { terms, req });
  const d = p.read('data.json');
  assert.deepEqual(d.faltan.req, []);
  assert.deepEqual(d.req.MAT1012, ['MAT1001']);
});

test('un paso secundario que falla no bloquea el semestre nuevo y se retoma', (t) => {
  // MAT0500 is a requisite nobody had looked for, last offered in 202622.
  const past = semester('202622', { from: 0, to: 1 });
  past.sections.push({ ...past.sections[0], n: '99999', c: 'MAT0500', t: 'Curso antiguo' });
  const terms = { 202622: past, [OLD]: oldSem, [NEW]: newSem }, reqs = { ...req, ART1012: 'MAT0500' };
  const p = withPlanner(t);
  assert.equal(p.sync(['--detect'], { terms, req: reqs, fallas: ['periodos'] }).code, 0);
  assert.equal(p.read('data.json').term, NEW);
  const r = p.sync(['--detect'], { terms, req: reqs, fallas: ['periodos'] });
  assert.equal(r.code, 0, r.output);
  assert.equal(p.read('data.json').hist.MAT0500, undefined);
  p.sync(['--detect'], { terms, req: reqs });
  const d = p.read('data.json');
  assert.equal(d.hist.MAT0500, '202622');
  assert.equal(d.reqNames.MAT0500, 'Curso antiguo');
});

test('un requisito que no se encuentra en ningún semestre no se busca de nuevo', (t) => {
  const p = withPlanner(t);
  const banner = { terms: { [OLD]: oldSem, [NEW]: newSem }, req: { ART1012: 'MAT0001' } };
  p.sync(['--detect'], banner);
  p.sync(['--detect'], banner);
  assert.deepEqual(p.read('data.json').sinHist, ['MAT0001']);
  assert.deepEqual(p.read('data.json').sinFicha, ['MAT0001']);
  const before = p.text('data.json');
  const r = p.sync(['--detect'], banner);
  assert.doesNotMatch(r.output, /--- /);
  assert.equal(p.text('data.json'), before);
});

test('el semestre anterior conserva los datos de los ramos que no siguen', (t) => {
  const p = withPlanner(t);
  p.sync(['--detect'], { terms: { [OLD]: oldSem, [NEW]: newSem } });
  const d = p.read('data.json'), old = p.read(`terms/${OLD}.json`);
  for (const k of ['desc', 'full']) assert.deepEqual(courses(old).filter((c) => !d[k][c] && !old[k]?.[c]), []);
  assert.equal(old.desc.IIC1006, undefined, 'no se repiten los que ya están en data.json');
});

test('los programas del semestre nuevo se bajan en la ejecución siguiente', (t) => {
  const p = withPlanner(t);
  const banner = { terms: { [OLD]: oldSem, [NEW]: newSem } };
  p.sync(['--detect'], banner);
  assert.equal(p.read('data.json').faltan.programas, true);
  const r = p.sync(['--detect'], banner);
  assert.equal(r.code, 0, r.output);
  assert.equal(p.read('data.json').faltan.programas, undefined);
  assert.ok(p.read('programas/IIC1.json').IIC1012);
});

test('una baja grande que se repite tres días se acepta', (t) => {
  const p = withPlanner(t);
  const banner = { terms: { [OLD]: first(oldSem, 0.7) } };
  assert.equal(p.sync(['--refresh'], banner).code, 1);
  assert.equal(p.sync(['--refresh'], banner).code, 1, 'dos veces el mismo día cuentan una');
  const drop = p.read('estado.json').bajas[OLD];
  assert.equal(drop.dias.length, 1);
  p.write('estado.json', { bajas: { [OLD]: { ...drop, dias: ['2027-01-01', '2027-01-02'] } } });
  const r = p.sync(['--refresh'], banner);
  assert.equal(r.code, 0, r.output);
  assert.equal(p.read('data.json').sections.length, banner.terms[OLD].sections.length);
  assert.deepEqual(p.read('estado.json').bajas, {});
});

test('si Buscacursos no responde, un semestre terminado se congela con los profesores de Banner', (t) => {
  const done = semester('202622', { start: '2025-08-04', end: '2025-11-28' });
  const p = withPlanner(t, { data: enriched(OLD, oldSem), terms: { 202622: stored('202622', done) } });
  const r = p.sync(['--refresh'], { terms: { [OLD]: oldSem, 202622: done }, fallas: ['buscacursos'] });
  assert.equal(r.code, 0, r.output);
  const d = p.read('terms/202622.json');
  assert.equal(d.profsFrom, 'banner');
  assert.ok(d.sections.every((s) => s.p.length === 1 && s.p[0] === 'Ana Soto'));
});

test('data.json sin listas de pendientes: pide lo que no tiene y no rehace el historial', (t) => {
  const { faltan, sinHist, sinFicha, ...legacy } = enriched(OLD, oldSem);
  delete legacy.desc.IIC1003;
  legacy.req = { IIC1006: ['MAT0001'] };
  const p = withPlanner(t, { data: legacy });
  const r = p.sync(['--detect'], { terms: { [OLD]: oldSem }, req: { IIC1006: 'MAT0001' } });
  assert.equal(r.code, 0, r.output);
  const d = p.read('data.json');
  assert.deepEqual(missing(d, 'desc'), []);
  assert.deepEqual(d.sinHist, ['MAT0001']);
  assert.doesNotMatch(r.output, /--- addHistory/);
});

test('un ramo del semestre anterior cuyos requisitos no se conocían se pregunta de nuevo', (t) => {
  const data = enriched(OLD, oldSem);
  data.faltan.req = ['MAT1001'];
  const p = withPlanner(t, { data });
  const banner = { terms: { [OLD]: oldSem, [NEW]: newSem }, req: { MAT1012: 'MAT1001', MAT1001: 'MAT1002' } };
  assert.equal(p.sync(['--detect'], banner).code, 0);
  const r = p.sync(['--complete'], banner);
  assert.equal(r.code, 0, r.output);
  const d = p.read('data.json');
  assert.deepEqual(d.req.MAT1001, ['MAT1002']);
  assert.equal(d.hist.MAT1001, OLD);
});

test('los programas incluyen los ramos que solo se dictaron en semestres anteriores', (t) => {
  const p = withPlanner(t);
  p.write(`terms/${OLD}.json`, stored(OLD, semester(OLD, { to: 12 })));
  p.write('terms.json', [{ code: NEW, file: 'data.json' }, { code: OLD, file: `terms/${OLD}.json` }]);
  p.write('data.json', stored(NEW, newSem));
  const old = semester(OLD, { to: 12 });
  const only = courses(old).find((c) => !courses(newSem).includes(c) && c.startsWith('IIC'));
  assert.ok(only);
  const r = p.run('addProgramas.mjs', [join(p.dir, 'data.json'), join(p.dir, 'programas')], { terms: { [OLD]: old, [NEW]: newSem } });
  assert.equal(r.code, 0, r.output);
  const got = p.read('programas/IIC1.json')[only];
  assert.match(got.text, new RegExp(`CURSO COMPLETO ${only}`));
});

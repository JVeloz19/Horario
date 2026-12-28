// The Telegram notices: what is said for each run, what syncTerms/syncProgramas leave for them, and the whole script
// against a fake GitHub, Telegram and site.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { evaluate, examples } from '../scripts/avisos.mjs';
import { Planner, REPO, enriched, semester, stored } from './entorno.mjs';

const HOUR = 3600000;
const at = (iso) => Date.parse(iso);
const START = at('2027-01-05T15:00:00Z'); // a Tuesday, noon in Chile
const OK = { code: '202720', ok: true, antes: 100, secciones: 100, fecha: '2027-01-04T15:00:00Z' };
const BAD = { ...OK, ok: false, secciones: 69 };
const sync = (extra) => ({ tipo: 'semestres', terminado: true, detectar: false, actualizar: false, sinRespuesta: [], incompletos: [], nuevos: [], semestres: [], congelar: [], ...extra });
const daily = (...semestres) => sync({ actualizar: true, semestres });
const detect = (extra) => sync({ detectar: true, ...extra });

// A conversation: each step returns only the messages it sent.
class Bot {
  constructor(now = START) { this.now = now; this.id = 0; this.state = evaluate(null, { now, runs: [], siteOk: true }); }
  check({ hours = 0, runs = [], siteOk = true } = {}) {
    this.now += hours * HOUR;
    const full = runs.map((r) => ({ id: ++this.id, attempt: 1, at: this.now, url: `https://x/${this.id}`, commit: 'success', deploy: 'skipped', ...r }));
    this.state = evaluate(JSON.parse(JSON.stringify(this.state)), { now: this.now, runs: full, siteOk });
    return this.state.pendientes.splice(0);
  }
  run(result, hours = 24, extra = {}) { return this.check({ hours, runs: [{ result, ...extra }] }); }
}

test('la primera vez solo toma nota de lo que ya había', () => {
  const s = evaluate(null, { now: START, runs: [{ id: 1, attempt: 1, at: START, result: daily(BAD), commit: 'failure' }], siteOk: true });
  assert.deepEqual([s.pendientes, s.problemas, s.vistos], [[], {}, ['1:1']]);
});

test('1 y 2: una falla se avisa una vez, se recuerda a los 3 días y se cierra', () => {
  const b = new Bot();
  assert.deepEqual(b.run(daily(BAD)), ['🔴 2027-1 no se actualizó: Banner trajo 69 secciones y había 100. La página sigue con los datos del 4 de enero.\nhttps://x/1']);
  assert.deepEqual(b.run(daily(BAD)), []);
  assert.deepEqual(b.run(daily(BAD)), []);
  assert.match(b.run(daily(BAD)).join(), /^🔁 Sigue pendiente desde el 6 de enero:\n🔴 2027-1 no se actualizó/);
  assert.deepEqual(b.run(daily(OK)), ['✅ 2027-1 volvió a actualizarse, tras 4 días con falla.']);
  assert.deepEqual(b.check(), []);
});

test('1: distingue por qué falló', () => {
  assert.match(new Bot().run(daily({ code: '202624', ok: false, antes: 9 })).join(), /^🔴 TAV 2026 no se actualizó: falló la descarga desde Banner\./);
  assert.match(new Bot().run(daily({ ...BAD, secciones: 100 })).join(), /no pasaron la revisión/);
});

test('3 y 4: archivar un semestre', () => {
  const b = new Bot();
  const freeze = (ok) => sync({ actualizar: true, semestres: [OK], congelar: [{ code: '202624', ok }] });
  assert.match(b.run(freeze(false)).join(), /^🟠 No pude archivar TAV 2026: Buscacursos no responde\. Se reintenta mañana\./);
  assert.deepEqual(b.run(freeze(false)), []);
  assert.deepEqual(b.run(freeze(true)), ['🔵 TAV 2026 terminó y quedó archivado.']);
  assert.deepEqual(b.state.problemas, {});
});

test('5, 6 y 7: un semestre nuevo', () => {
  const b = new Bot();
  const partial = detect({ incompletos: [{ code: '202722', secciones: 1200, minimo: 2387 }] });
  assert.deepEqual(b.run(partial, 8), ['🔵 Banner ya muestra 2027-2, pero incompleto: 1.200 secciones. Se publica al llegar a 2.387.']);
  assert.deepEqual(b.run(partial, 8), []);
  assert.match(b.run(detect({ nuevos: [{ code: '202722', ok: false }] }), 8).join(), /^🔴 Apareció 2027-2, pero falló la descarga\./);
  assert.deepEqual(b.run(detect({ nuevos: [{ code: '202722', ok: true, secciones: 7800 }] }), 8), ['🟢 2027-2 ya está en tu página, con 7.800 secciones.']);
  assert.deepEqual(b.state.problemas, {});
});

test('8: Banner sin responder se avisa a la tercera búsqueda seguida', () => {
  const b = new Bot(), down = detect({ sinRespuesta: ['202722'] });
  assert.deepEqual([...b.run(down, 8), ...b.run(down, 8)], []);
  assert.match(b.run(down, 8).join(), /^🟠 Banner lleva 16 horas sin responder al buscar semestres\./);
  assert.deepEqual(b.run(detect(), 8), ['✅ Banner volvió a responder al buscar semestres.']);
  assert.deepEqual([...b.run(down, 1), ...b.run(detect(), 1), ...b.run(down, 1), ...b.run(down, 1)], [], 'una respuesta reinicia la cuenta');
});

test('9 y 10: programas del mes', () => {
  const b = new Bot();
  assert.match(b.run({ tipo: 'programas', ok: false }, 1).join(), /^🔴 Falló la descarga de programas\. Se mantienen los anteriores\./);
  assert.deepEqual(b.run({ tipo: 'programas', ok: true, nuevos: 1, cambiados: 30 }, 1), ['🔵 Programas de enero: 1 nuevo, 30 cambiados.']);
  assert.deepEqual(b.run({ tipo: 'programas', ok: true, nuevos: 0, cambiados: 0 }, 1), ['🔵 Programas de enero: sin cambios.']);
});

test('11: lo bajado que no se publica sigue pendiente hasta que se publica', () => {
  const b = new Bot();
  assert.match(b.run(daily(OK), 1, { deploy: 'failure' }).join(), /^🔴 Los datos se bajaron, pero no se pudieron publicar\./);
  assert.deepEqual(b.run(detect(), 1), [], 'una búsqueda sin cambios no publica');
  assert.deepEqual(b.run(daily(OK), 1, { deploy: 'success' }), ['✅ La página volvió a publicarse.']);
  assert.match(b.run(daily(OK), 1, { commit: 'failure' }).join(), /no se pudieron publicar/);
  assert.deepEqual(b.run(daily(OK), 1), ['✅ La página volvió a publicarse.']);
});

test('12: 48 horas sin actualización diaria', () => {
  const b = new Bot();
  assert.deepEqual(b.run(detect(), 47), []);
  assert.deepEqual(b.run(detect(), 2), ['🟠 La actualización diaria no corre hace más de 48 horas.']);
  assert.deepEqual(b.run(daily(OK), 2), ['✅ La actualización diaria volvió a correr.']);
});

test('13: el sitio no responde', () => {
  const b = new Bot();
  assert.deepEqual(b.check({ siteOk: false }), ['🔴 horario.jveloz.me no responde.']);
  assert.deepEqual(b.check({ hours: 5, siteOk: false }), []);
  assert.deepEqual(b.check({ hours: 5 }), ['✅ horario.jveloz.me volvió a responder.']);
});

test('14: el resumen llega una vez, el lunes desde las 8 en Chile', () => {
  const b = new Bot(at('2027-01-04T15:00:00Z')); // a Monday
  const tav = { ...OK, code: '202624' };
  assert.deepEqual(b.run(daily(OK, tav), 1), []);
  for (let i = 0; i < 6; i++) assert.deepEqual(b.run(daily(OK, tav)), []);
  assert.deepEqual(b.check({ hours: 18 }), [], 'lunes 07:00');
  assert.deepEqual(b.check({ hours: 1 }), ['✅ Todo bien. 7 de 7 actualizaciones, 2027-1 y TAV 2026 al día.']);
  assert.deepEqual(b.check({ hours: 5 }), []);
});

test('14: el resumen cuenta las fallas y lo que sigue pendiente', () => {
  const b = new Bot(at('2027-01-04T15:00:00Z'));
  for (let i = 0; i < 5; i++) b.run(daily(OK), i ? 24 : 1);
  for (let i = 0; i < 2; i++) b.run(daily(BAD));
  assert.match(b.check({ hours: 20 }).join(), /^🟠 Resumen de la semana: 5 de 7 actualizaciones\.\nPendiente:\n🔴 2027-1 no se actualizó/);
});

test('una semana normal solo trae el resumen del lunes', () => {
  const b = new Bot(at('2027-01-04T15:00:00Z')), said = [];
  for (let i = 0; i < 21; i++) said.push(...b.run(i % 3 ? detect() : daily(OK), 8));
  assert.deepEqual(said.map((x) => x.slice(0, 11)), ['✅ Todo bien']);
});

test('una ejecución cortada se avisa y se cierra con la siguiente', () => {
  const b = new Bot();
  assert.match(b.run(null, 1, { crashed: true }).join(), /^🔴 Una actualización se cortó antes de terminar\./);
  assert.deepEqual(b.run(detect(), 1), ['✅ Las actualizaciones volvieron a terminar bien.']);
});

test('los ejemplos son los 14 mensajes', () => assert.equal(new Set(examples()).size, 14));

// ---- What the sync scripts leave ----------------------------------------------------------------------------
const oldSem = semester('202720', { start: '2027-03-03', end: '2027-06-25' });
function withPlanner(t, setup = { data: enriched('202720', oldSem) }) {
  const p = new Planner(setup);
  t.after(() => p.close());
  return p;
}

test('syncTerms anota la actualización diaria, buena y mala', (t) => {
  const p = withPlanner(t);
  p.sync(['--refresh'], { terms: { 202720: oldSem } });
  const good = { code: '202720', ok: true, antes: 80, fecha: '2026-01-01T00:00:00.000Z', secciones: 80 };
  assert.deepEqual(p.result, daily(good));
  p.write('data.json', enriched('202720', oldSem));
  p.sync(['--refresh'], { terms: { 202720: { ...oldSem, sections: oldSem.sections.slice(0, 40) } } });
  assert.deepEqual(p.result, daily({ ...good, ok: false, secciones: 40 }));
});

test('syncTerms anota semestres incompletos, nuevos y archivados', (t) => {
  const next = semester('202722', { from: 5, to: 15, start: '2027-08-04', end: '2027-11-26' });
  const p = withPlanner(t);
  p.sync(['--detect'], { terms: { 202720: oldSem, 202722: { ...next, sections: next.sections.slice(0, 10) } } });
  assert.deepEqual(p.result, detect({ incompletos: [{ code: '202722', secciones: 10, minimo: 24 }] }));
  p.sync(['--detect'], { terms: { 202720: oldSem, 202722: next } });
  assert.deepEqual(p.result, detect({ nuevos: [{ code: '202722', ok: true, secciones: 80 }] }));

  const done = semester('202622', { start: '2025-08-04', end: '2025-11-28' });
  const q = withPlanner(t, { data: enriched('202720', oldSem), terms: { 202622: stored('202622', done) } });
  q.sync(['--refresh'], { terms: { 202720: oldSem, 202622: done } });
  assert.deepEqual(q.result.congelar, [{ code: '202622', ok: true }]);
});

test('syncProgramas anota la descarga, buena y mala', (t) => {
  const p = withPlanner(t);
  const code = oldSem.sections[0].c;
  mkdirSync(join(p.dir, 'programas'));
  p.write('programas/IIC1.json', { [code]: { src: 'b', text: 'antes' } });
  mkdirSync(join(p.dir, 'nueva'));
  const go = () => p.run('syncProgramas.mjs', ['--no-download', join(p.dir, 'nueva')], { terms: {} });
  assert.equal(go().code, 1);
  assert.deepEqual(p.result, { tipo: 'programas', ok: false });
  p.write('nueva/IIC1.json', { [code]: { src: 'b', text: 'ahora' } });
  const r = go();
  assert.equal(r.code, 0, r.output);
  assert.deepEqual(p.result, { tipo: 'programas', ok: true, nuevos: 0, cambiados: 1 });
});

// ---- The whole script ---------------------------------------------------------------------------------------
const TOKEN = '123:secreto';
async function fakeWorld(t) {
  const dir = mkdtempSync(join(tmpdir(), 'avisos-prueba-'));
  const w = { runs: [], jobs: {}, results: {}, sent: [], telegramOk: true, file: join(dir, 'estado.json') };
  const server = createServer((req, res) => {
    const json = (v, status = 200) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(v)); };
    const path = req.url.split('?')[0].replace('/repos/a/b/actions/', '');
    let m;
    if (path === '/' || path === '/terms.json') return json([]);
    if (path === 'workflows/planner.yml/runs') return json({ workflow_runs: w.runs });
    if ((m = /^runs\/(\d+)\/jobs$/.exec(path))) return json({ jobs: w.jobs[m[1]] });
    if ((m = /^runs\/(\d+)\/artifacts$/.exec(path))) return json({ artifacts: w.results[m[1]] ? [{ id: m[1], name: 'resultado-1', expired: false }] : [] });
    if ((m = /^artifacts\/(\d+)\/zip$/.exec(path))) {
      writeFileSync(join(dir, 'resultado.json'), JSON.stringify(w.results[m[1]]));
      rmSync(join(dir, 'r.zip'), { force: true });
      execFileSync('python3', ['-m', 'zipfile', '-c', 'r.zip', 'resultado.json'], { cwd: dir });
      return res.end(readFileSync(join(dir, 'r.zip')));
    }
    if (path === `/bot${TOKEN}/sendMessage`) {
      let body = '';
      req.on('data', (c) => { body += c; }).on('end', () => {
        if (!w.telegramOk) return json({ ok: false, description: 'Bad Request: chat not found' }, 400);
        w.sent.push(JSON.parse(body));
        return json({ ok: true });
      });
      return undefined;
    }
    return json({}, 404);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => { server.close(); rmSync(dir, { recursive: true, force: true }); });
  const url = `http://127.0.0.1:${server.address().port}`;
  w.add = (id, result, { sync: syncJob = 'success', update = 'success', deploy = 'skipped' } = {}) => {
    w.runs.unshift({ id, run_attempt: 1, run_started_at: new Date().toISOString(), html_url: `https://x/${id}`, event: 'schedule' });
    w.jobs[id] = [{ name: 'update', conclusion: update, run_attempt: 1, steps: [{ name: 'Commit si hubo cambios', conclusion: 'success' }] }, { name: 'deploy', conclusion: deploy }, { name: 'avisar', conclusion: syncJob === 'success' ? 'skipped' : 'failure' }];
    w.results[id] = result;
  };
  w.exec = (mode = 'revisar', env = {}) => new Promise((resolve) => {
    const child = spawn(process.execPath, [join(REPO, 'planner/scripts/avisos.mjs'), mode], {
      env: { PATH: process.env.PATH, GITHUB_API_URL: url, TELEGRAM_API_URL: url, SITIO_URL: url, GITHUB_REPOSITORY: 'a/b', GITHUB_TOKEN: 'x', TELEGRAM_BOT_TOKEN: TOKEN, TELEGRAM_CHAT_ID: '7', AVISOS_ESTADO: w.file, AVISOS_ESPERA_MS: '0', ...env },
    });
    let output = '';
    for (const s of [child.stdout, child.stderr]) s.on('data', (c) => { output += c; });
    child.on('close', (code) => { assert.ok(!output.includes(TOKEN), 'el token no se muestra'); resolve({ code, output }); });
  });
  return w;
}

test('de punta a punta: lee las ejecuciones, avisa una vez y no pierde mensajes si Telegram falla', async (t) => {
  const w = await fakeWorld(t);
  w.add(1, daily(BAD), { sync: 'failure' });
  assert.equal((await w.exec()).code, 0);
  assert.equal(w.sent.length, 0, 'la primera vez no avisa lo viejo');

  w.add(2, daily(BAD), { sync: 'failure' });
  w.add(3, detect({ nuevos: [{ code: '202722', ok: true, secciones: 9 }] }), { deploy: 'success' });
  w.telegramOk = false;
  const r = await w.exec();
  assert.equal(r.code, 1);
  assert.match(r.output, /Telegram respondió 400: Bad Request: chat not found/);

  w.telegramOk = true;
  assert.equal((await w.exec()).code, 0);
  assert.equal((await w.exec()).code, 0);
  assert.deepEqual(w.sent.map((m) => [m.chat_id, m.text.split(':')[0].split(',')[0]]), [['7', '🔴 2027-1 no se actualizó'], ['7', '🟢 2027-2 ya está en tu página']]);
});

test('una ejecución que se rompe sin dejar resultado también se avisa', async (t) => {
  const w = await fakeWorld(t);
  await w.exec();
  w.add(1, null, { update: 'failure' });
  await w.exec();
  assert.match(w.sent[0].text, /se cortó antes de terminar/);
});

test('sin secrets no hace nada; prueba y ejemplos envían', async (t) => {
  const w = await fakeWorld(t);
  const none = { TELEGRAM_BOT_TOKEN: '' };
  assert.equal((await w.exec('revisar', none)).code, 0);
  assert.equal(existsSync(w.file), false);
  assert.equal((await w.exec('prueba', none)).code, 1);
  await w.exec('prueba');
  assert.equal(w.sent.length, 1);
  await w.exec('ejemplos');
  assert.equal(w.sent.length, 15);
});

test('los workflows y el script usan los mismos nombres', () => {
  const read = (f) => readFileSync(join(REPO, '.github', 'workflows', f), 'utf8');
  const planner = read('planner.yml'), avisos = read('avisos.yml');
  assert.ok(avisos.includes(`workflows: ["${/^name: (.+)$/m.exec(planner)[1]}"]`));
  for (const x of ['  update:', '  deploy:', '  avisar:', '- name: Commit si hubo cambios', 'name: resultado-${{ github.run_attempt }}', 'SYNC_RESULT: ${{ runner.temp }}/resultado.json']) assert.ok(planner.includes(x), x);
  assert.ok(!/: write/.test(avisos), 'solo lectura');
});

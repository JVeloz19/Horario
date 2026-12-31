// The seat watcher (scripts/cupos.mjs), run against the fake Banner and a fake Telegram. The courses are made up.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = (p) => fileURLToPath(new URL(p, import.meta.url));
const section = (n, s, rs) => ({ n, c: 'ZZZ1234', s, t: 'Ramo inventado', cr: 10, ca: 'X', f: 'X', max: 50, en: 0, av: rs[1] + rs[3], rs, p: ['A B'], m: [] });

function watcher(t) {
  const dir = mkdtempSync(join(tmpdir(), 'cupos-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const sent = join(dir, 'telegram'), state = join(dir, 'estado.json');
  return (sections, { mode = 'vigilar', list = 'zzz1234-1' } = {}) => {
    writeFileSync(join(dir, 'banner.json'), JSON.stringify({ terms: { 209920: { subjects: {}, start: '2099-03-01', end: '2099-07-01', sections } } }));
    writeFileSync(sent, '');
    const r = spawnSync(process.execPath, ['--import', here('./bannerFalso.mjs'), here('../scripts/cupos.mjs'), mode], {
      encoding: 'utf8',
      env: { ...process.env, BANNER_FALSO: join(dir, 'banner.json'), TELEGRAM_FALSO: sent, CUPOS_ESTADO: state, CUPOS_SEMESTRE: '209920', CUPOS_RAMOS: list, TELEGRAM_BOT_TOKEN: 'x', TELEGRAM_CHAT_ID: '1' },
    });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    // Public logs: nothing about what is watched, on the console or in the state.
    assert.doesNotMatch(r.stdout + r.stderr + (existsSync(state) ? readFileSync(state, 'utf8') : ''), /ZZZ|zzz|10001|inventado/);
    return readFileSync(sent, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  };
}

test('avisa cuando se abre una vacante libre, una sola vez, y otra vez si vuelve a abrirse', (t) => {
  const run = watcher(t);
  const full = [section('10001', '1', [10, 3, 40, 0]), section('10002', '2', [0, 0, 50, 9])];
  const open = [section('10001', '1', [10, 3, 40, 2]), full[1]];
  assert.deepEqual(run(full), []);
  assert.deepEqual(run(open), ['🟢 ZZZ1234-1 Ramo inventado (NRC 10001): 2 vacantes libres.']);
  assert.deepEqual(run(open), []);
  assert.deepEqual(run(full), []);
  assert.equal(run(open).length, 1);
});

test('estado manda cada sección vigilada, y avisa de la que no existe', (t) => {
  const run = watcher(t);
  const [text] = run([section('10001', '1', [0, 0, 50, 0])], { mode: 'estado', list: 'ZZZ1234, ZZZ1234-7' });
  assert.match(text, /⚪ ZZZ1234-1 .*sin vacantes para ti/);
  assert.match(text, /ZZZ1234-7: no existe en 2099-1/);
});

test('las reservadas solo cuentan si hay reservas para Ingeniería o Computación', async () => {
  const { seats } = await import('../scripts/cupos.mjs?unit');
  const s = { nrc: '1', reservedSeatSummary: { seatsAvailableReserved: 4, seatsAvailableUnreserved: 0 } };
  const rows = (school, program) => ({ l: ['', school, program], s: { 1: [[school ? 1 : 0, program ? 2 : 0]] } });
  assert.equal(seats(s, rows('04 - Ingeniería', '')).reserved, 4);
  assert.equal(seats(s, rows('', '042001-Licenciatura en Ingeniería en Ciencia de la Computación')).reserved, 4);
  assert.equal(seats(s, rows('03 - Física', '050014-Ingeniería Comercial')).reserved, 0);
  assert.equal(seats(s, null).reserved, 0);
});

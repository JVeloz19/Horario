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
  const calls = join(dir, 'telegram'), state = join(dir, 'estado.json');
  writeFileSync(calls, '');
  let seen = 0;
  // One check. Returns what it asked of Telegram.
  return (sections, list = 'zzz1234-1') => {
    writeFileSync(join(dir, 'banner.json'), JSON.stringify({ terms: { 209920: { subjects: {}, start: '2099-03-01', end: '2099-07-01', sections } } }));
    const r = spawnSync(process.execPath, ['--import', here('./bannerFalso.mjs'), here('../scripts/cupos.mjs')], {
      encoding: 'utf8',
      env: { ...process.env, BANNER_FALSO: join(dir, 'banner.json'), TELEGRAM_FALSO: calls, CUPOS_ESTADO: state, CUPOS_SEMESTRE: '209920', CUPOS_RAMOS: list, CUPOS_MINUTOS: '0', GITHUB_OUTPUT: '', TELEGRAM_BOT_TOKEN: 'x', TELEGRAM_CHAT_ID: '1' },
    });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    // Public logs: nothing about what is watched, on the console or in the state.
    assert.doesNotMatch(r.stdout + r.stderr + (existsSync(state) ? readFileSync(state, 'utf8') : ''), /ZZZ|zzz|10001|inventado/);
    const all = readFileSync(calls, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
    const fresh = all.slice(seen);
    seen = all.length;
    return {
      report: fresh.find((c) => c.disable_notification),
      alerts: fresh.filter((c) => c.method === 'sendMessage' && !c.disable_notification).map((c) => c.text.replace(/\nVisto a las \d\d:\d\d$/, '')),
      deleted: fresh.filter((c) => c.method === 'deleteMessage').map((c) => c.message_id),
    };
  };
}

test('cada revisión manda los cupos sin sonido y borra el mensaje anterior', (t) => {
  const run = watcher(t);
  const full = [section('10001', '1', [10, 3, 40, 0])];
  const first = run(full);
  assert.match(first.report.text, /^📋 Cupos para ti · \d\d:\d\d\n⚪ ZZZ1234-1 · 0$/);
  assert.deepEqual([first.alerts, first.deleted], [[], []]);
  const second = run(full);
  assert.deepEqual(second.deleted, [first.report.id]);
});

test('el aviso especial llega al abrirse una vacante libre, una vez, y otra vez si vuelve a abrirse', (t) => {
  const run = watcher(t);
  const full = [section('10001', '1', [10, 3, 40, 0])], open = [section('10001', '1', [10, 3, 40, 2])];
  run(full);
  assert.deepEqual(run(open).alerts, ['🚨 ¡Cupo en ZZZ1234-1!\nRamo inventado · NRC 10001\nLibres: 0 → 2']);
  assert.deepEqual(run(open).alerts, []);
  assert.deepEqual(run(full).alerts, []);
  assert.equal(run(open).alerts.length, 1);
});

test('cupos agregados en una sección sin reservas conocidas también se avisan', (t) => {
  const run = watcher(t);
  run([section('10001', '1', [10, 0, 40, 0])]);
  const { alerts } = run([{ ...section('10001', '1', [15, 5, 40, 0]), max: 55 }]);
  assert.deepEqual(alerts, ['🔔 Agregaron cupos a ZZZ1234-1\nRamo inventado · NRC 10001\nTotal: 50 → 55\nReservados: 10 → 15\nRevisa si son para Computación o Ingeniería.']);
});

test('el mensaje dice qué sección no existe', (t) => {
  const run = watcher(t);
  assert.match(run([section('10001', '1', [0, 0, 50, 0])], 'ZZZ1234, ZZZ1234-7').report.text, /🟠 ZZZ1234-7: no existe en 2099-1/);
});

test('las reservadas solo sirven si hay reservas para Ingeniería o Computación', async () => {
  const { seats } = await import('../scripts/cupos.mjs?unit');
  const s = { nrc: '1', reservedSeatSummary: { seatsAvailableReserved: 4, seatsAvailableUnreserved: 0 } };
  const rows = (school, program) => ({ l: ['', school, program], s: { 1: [[school ? 1 : 0, program ? 2 : 0]] } });
  assert.equal(seats(s, rows('04 - Ingeniería', '')).mine, true);
  assert.equal(seats(s, rows('', '042001-Licenciatura en Ingeniería en Ciencia de la Computación')).mine, true);
  assert.equal(seats(s, rows('03 - Física', '050014-Ingeniería Comercial')).mine, false);
  assert.equal(seats(s, null).mine, false);
  const doctorate = { l: ['', '04 - Ingeniería', 'Doctorado'], s: { 1: [[1, 0, 0, 0, '', 5, 2]] } };
  assert.equal(seats(s, doctorate).mine, false);
  const newStudents = { l: ['', '04 - Ingeniería', 'Per 209920 Ingeniería Civil - Licenciatura'], s: { 1: [[1, 0, 0, 2, '209920', 105, 0]] } };
  assert.equal(seats(s, newStudents).mine, false);
  assert.equal(seats(s, newStudents, '209720').mine, false);
  assert.equal(seats(s, newStudents, '209920').mine, true);
});

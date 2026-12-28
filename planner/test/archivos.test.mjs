// Syntax of every script and of the page, and consistency of the published data files.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { Script } from 'node:vm';
import { REPO } from './entorno.mjs';

const PLANNER = join(REPO, 'planner');
const readJson = (p) => JSON.parse(readFileSync(p, 'utf8'));

const scripts = [
  ...readdirSync(join(PLANNER, 'scripts')).map((f) => join(PLANNER, 'scripts', f)),
  join(REPO, 'backend', 'ucClient.js'),
].filter((f) => /\.(mjs|cjs|js)$/.test(f));
for (const f of scripts) {
  test(`sintaxis de ${f.slice(REPO.length + 1)}`, () => {
    const r = spawnSync(process.execPath, ['--check', f], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
  });
}

test('sintaxis del código de index.html', () => {
  const page = readFileSync(join(PLANNER, 'index.html'), 'utf8');
  const blocks = [...page.matchAll(/<script(\s[^>]*)?>([\s\S]*?)<\/script>/g)].filter(([, attrs = '', code]) => code.trim() && !/\bsrc=|type="(?!text\/javascript)/.test(attrs));
  assert.ok(blocks.length > 0, 'no se encontró código en la página');
  for (const [, , code] of blocks) new Script(code, { filename: 'index.html' });
});

test('terms.json apunta a semestres que existen', () => {
  const terms = readJson(join(PLANNER, 'terms.json'));
  assert.equal(terms.filter((t) => t.file === 'data.json').length, 1);
  for (const t of terms) {
    assert.ok(existsSync(join(PLANNER, t.file)), `falta ${t.file}`);
    const d = readJson(join(PLANNER, t.file));
    assert.equal(String(d.term), t.code, t.file);
    assert.ok(d.sections.length > 0, `${t.file} no tiene secciones`);
  }
});

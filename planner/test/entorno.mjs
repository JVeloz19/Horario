// Test helpers: a temporary copy of the planner with small semesters, run against the fake Banner.
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
export const REPO = join(HERE, '..', '..');

const SUBJECTS = { IIC: 'Computación', MAT: 'Matemática', ART: 'Arte', LET: 'Letras' };
// Courses `from`..`to` of every subject, two sections each. NRCs differ between semesters, as in Banner.
export function semester(code, { from = 0, to = 10, start = '2026-03-04', end = '2026-06-26' } = {}) {
  const sections = [];
  for (const subject of Object.keys(SUBJECTS)) {
    for (let i = from; i < to; i++) {
      for (const s of ['1', '2']) {
        sections.push({
          n: `${Number(code.slice(2)) % 90 + 10}${String(sections.length).padStart(3, '0')}`, c: `${subject}${1000 + i}`, s, t: `Curso ${subject} ${i}`,
          cr: 10, ca: 'San Joaquín', f: 'Presencial', max: 50, en: 10, av: 40, rs: null,
          m: [['CLAS', [0, 2], '09:40', '10:50', null]], p: ['Ana Soto', 'Ayudante Uno'], p1: 1,
          ...(i === from ? { a: ['ARTS'] } : {}),
        });
      }
    }
  }
  return { subjects: SUBJECTS, start, end, sections };
}
export const courses = (d) => [...new Set(d.sections.map((s) => s.c))];

// data.json / terms/<code>.json as the scripts would have written them.
export function stored(code, sem, extra = {}) {
  return { term: code, termName: `Semestre ${code}`, snapshot: '2026-01-01T00:00:00.000Z', dates: [sem.start, sem.end], subjects: sem.subjects, sections: structuredClone(sem.sections), areas: { ARTS: 'Artes' }, ...extra };
}
export function enriched(code, sem) {
  const all = courses(sem);
  const each = (fn) => Object.fromEntries(all.map((c) => [c, fn(c)]));
  return stored(code, sem, { desc: each((c) => [`Descripción guardada de ${c}`]), full: each((c) => `Nombre guardado ${c}`), req: {}, reqNames: {}, hist: {}, sinHist: [], sinFicha: [], faltan: { full: [], desc: [], req: [] } });
}

export class Planner {
  constructor({ data, terms = {} }) {
    this.root = mkdtempSync(join(tmpdir(), 'planner-prueba-'));
    this.dir = join(this.root, 'planner');
    mkdirSync(join(this.dir, 'terms'), { recursive: true });
    cpSync(join(REPO, 'planner', 'scripts'), join(this.dir, 'scripts'), { recursive: true });
    mkdirSync(join(this.root, 'backend'));
    for (const f of ['package.json', 'ucClient.js']) cpSync(join(REPO, 'backend', f), join(this.root, 'backend', f));
    this.write('data.json', data);
    for (const [code, d] of Object.entries(terms)) this.write(`terms/${code}.json`, d);
    // The catalog has no page for any course.
    mkdirSync(join(this.root, 'bin'));
    writeFileSync(join(this.root, 'bin', 'curl'), '#!/bin/sh\necho "sin ficha"\n', { mode: 0o755 });
  }

  write(file, value) { writeFileSync(join(this.dir, file), JSON.stringify(value)); }
  // What the last run left for avisos.mjs.
  get result() { return JSON.parse(readFileSync(join(this.root, 'resultado.json'), 'utf8')); }
  text(file) { return readFileSync(join(this.dir, file), 'utf8'); }
  read(file) { return JSON.parse(this.text(file)); }
  close() { rmSync(this.root, { recursive: true, force: true }); }

  // Runs planner/scripts/<script> with `banner` as the state of Banner. Returns { code, output }.
  run(script, args, banner) {
    const world = join(this.root, 'banner.json');
    writeFileSync(world, JSON.stringify(banner));
    const { GITHUB_STEP_SUMMARY, SYNC_SUMMARY, SYNC_RESULT, ...env } = process.env;
    const r = spawnSync(process.execPath, [join(this.dir, 'scripts', script), ...args], {
      cwd: this.root, encoding: 'utf8', timeout: 120_000,
      env: { ...env, BANNER_FALSO: world, SYNC_RESULT: join(this.root, 'resultado.json'), NODE_OPTIONS: `--import=${pathToFileURL(join(HERE, 'bannerFalso.mjs'))}`, PATH: `${join(this.root, 'bin')}:${process.env.PATH}` },
    });
    return { code: r.status, output: `${r.stdout}${r.stderr}` };
  }
  sync(args, banner) { return this.run('syncTerms.mjs', args, banner); }
}

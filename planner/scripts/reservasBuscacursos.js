// Descarga única de las vacantes reservadas ofrecidas por programa, desde Buscacursos.
//
// No es un script de Node: se pega en la consola del navegador con una pestaña de https://buscacursos.uc.cl abierta
// (por ejemplo la página de un informacionVacReserva). Así los pedidos salen del navegador de una persona que ya pasó
// la verificación de Cloudflare. Si Cloudflare vuelve a pedirla, el script se detiene: recarga la página, pasa la
// verificación a mano, vuelve a pegar el script y llama a reservas.start(). Lo ya descargado se conserva.
//
// Uso:
//   reservas.start()      empieza o retoma
//   reservas.status()     avance
//   reservas.stop()       pausa al terminar el pedido en curso
//   reservas.download()   baja reservas-<periodo>.json; va a planner/reservas/<periodo>.json
//   reservas.reset()      borra lo guardado de este periodo
//
// Formato de salida: {term, fecha, l: [etiquetas], s: {nrc: [[escuela, programa, concentración, cohorte, periodo de
// admisión, ofrecidas, nivel]]}}. Escuela, programa, concentración, cohorte y nivel son índices en l (0 = vacío). La
// fila "Vacantes libres" no se guarda (ya está en rs de data.json). Una regla puede definirse solo por nivel.

(() => {
  const CFG = {
    // De dónde salen las secciones (necesita CORS; GitHub Pages lo permite).
    dataUrl: 'https://horario.jveloz.me/data.json',
    // Periodo en formato Banner. null = el de dataUrl. Si es otro, dataUrl debe ser el archivo de ese periodo
    // (por ejemplo https://horario.jveloz.me/terms/202622.json).
    term: null,
    // Espera entre pedidos: min + azar(0..jitter) ms. No bajar de ~1000: a más velocidad, más desafíos de
    // Cloudflare y más carga para el servidor de la UC.
    minDelay: 2000,
    jitter: 1000,
    // Filtros opcionales. Prefijos de sigla (['IIC', 'AST']) o NRC sueltos (['10760']). Vacío = todo.
    siglas: [],
    nrcs: [],
    // Solo secciones con cupos reservados según Banner (rs[0] > 0). Las demás no tienen reparto.
    soloConReservas: true,
    // Tope de pedidos por corrida (Infinity = sin tope).
    maxPedidos: Infinity,
    // Fecha que se muestra en la app ("Según Buscacursos al …").
    fecha: new Date().toLocaleDateString('es-CL', { day: 'numeric', month: 'long', year: 'numeric' }),
  };

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const txt = (el) => el.textContent.trim().replace(/\s+/g, ' ');
  // 202720 → 2027-1, 202722 → 2027-2, 202724 → 2027-3 (TAV).
  const termcode = (t) => `${t.slice(0, 4)}-${{ 20: 1, 22: 2, 24: 3, 21: 3 }[t.slice(4)] || 1}`;
  const S = { state: 'idle', term: null, total: 0, done: 0, run: 0, errs: 0, last: null, stop: false, started: 0 };
  const key = (nrc) => `rv:${S.term}:${nrc}`;

  async function sections() {
    const d = await (await fetch(CFG.dataUrl, { cache: 'no-store' })).json();
    S.term = CFG.term || d.term;
    if (d.term !== S.term) throw new Error(`dataUrl es del periodo ${d.term}, no ${S.term}`);
    return d.sections.filter((s) =>
      (!CFG.soloConReservas || (s.rs && s.rs[0])) &&
      (!CFG.siglas.length || CFG.siglas.some((p) => s.c.startsWith(p))) &&
      (!CFG.nrcs.length || CFG.nrcs.includes(s.n)));
  }

  function parse(html) {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const trs = [...doc.querySelectorAll('tr')].map((tr) => [...tr.children].map(txt));
    const head = trs.find((x) => x.length === 4 && /^\d+$/.test(x[1]));
    // Nivel, Escuela, Programa, Concentración, Cohorte, Prdo Admisión, Ofrecidas, Ocupadas, Disponibles.
    const rows = trs.filter((x) => x.length === 9 && /^\d+$/.test(x[6])).map((x) => [x[0], x[1], x[2], x[3], x[4], x[5], +x[6]]);
    return { h: head ? [head[1], head[2], head[3]] : null, r: rows };
  }

  async function start() {
    if (S.state === 'running' || S.state === 'loading') return status();
    S.state = 'loading'; // antes del await, para que dos start() seguidos no lancen dos loops
    if (window.__crawl) window.__crawl.stop = true; // la primera versión, sin parámetros, si sigue corriendo
    let list;
    try { list = await sections(); } catch (e) { S.state = 'error'; S.last = String(e); throw e; }
    // Esa versión guardaba como rv:<nrc>; se pasan al formato con periodo.
    // Solo si el periodo es el de esa corrida (2027-1) y sin pisar claves nuevas.
    if (S.term === '202720') for (const k of Object.keys(localStorage).filter((k) => /^rv:\d+$/.test(k))) {
      if (localStorage.getItem(key(k.slice(3))) === null) localStorage.setItem(key(k.slice(3)), localStorage.getItem(k));
      localStorage.removeItem(k);
    }
    const todo = list.filter((s) => localStorage.getItem(key(s.n)) === null);
    Object.assign(S, { state: 'running', total: list.length, done: list.length - todo.length, run: 0, errs: 0, stop: false, started: Date.now() });
    console.log(`reservas ${S.term}: ${todo.length} por bajar de ${list.length}`);
    (async () => {
      let fails = 0;
      try {
      for (const s of todo) {
        if (S.stop) { S.state = 'stopped'; return; }
        if (S.run >= CFG.maxPedidos) { S.state = 'tope'; return; }
        const url = '/informacionVacReserva.ajax.php?' + new URLSearchParams({
          nrc: s.n, termcode: termcode(S.term), cantidad_dis: 0, cantidad_min: 0, cantidad_ocu: 0, nombre: '', sigla: s.c, seccion: s.s });
        let r, html;
        try { r = await fetch(url); html = await r.text(); } catch (e) { r = null; S.last = String(e); }
        S.run++;
        if (r && (r.status === 403 || /Verificaci[oó]n de Seguridad|Just a moment|challenge-platform|cf-chl/i.test(html))) {
          S.state = 'desafio'; S.last = s.n;
          console.warn('reservas: Cloudflare pidió verificación. Recarga, pásala a mano y vuelve a llamar reservas.start().');
          return;
        }
        // Solo se guarda una respuesta cuya cabecera trae el NRC pedido; lo demás cuenta como error y se reintenta otra vez.
        const v = r && r.ok ? parse(html) : null;
        if (!v || !v.h || v.h[0] !== s.n) {
          S.errs++; fails++; S.last = `${s.n}: ${!r ? S.last : !r.ok ? r.status : v.h ? `llegó ${v.h[0]}` : 'sin tabla'}`;
          if (fails >= 3) { S.state = 'error'; console.warn('reservas: 3 errores seguidos, detenido.', S.last); return; }
          await sleep(r && r.status === 429 ? 60000 : 10000); continue;
        }
        fails = 0;
        localStorage.setItem(key(s.n), JSON.stringify(v));
        S.done++; S.last = s.n;
        await sleep(CFG.minDelay + Math.random() * CFG.jitter);
      }
      const missing = S.total - S.done;
      S.state = 'listo';
      console.log(`reservas ${S.term}: listo, ${S.done} de ${S.total} secciones${missing ? ` (faltan ${missing}: vuelve a llamar reservas.start())` : ''}. Llama a reservas.download().`);
      } catch (e) {
        // Por ejemplo QuotaExceededError al guardar: sin esto el estado quedaría en 'running' para siempre.
        S.state = 'error'; S.last = String(e); console.error('reservas: detenido por un error.', e);
      }
    })();
    return status();
  }

  function status() {
    const min = S.started ? (Date.now() - S.started) / 60000 : 0;
    const rate = min ? S.run / min : 0;
    const left = S.total - S.done;
    return { ...S, porMinuto: +rate.toFixed(1), faltan: left, horasRestantes: rate ? +(left / rate / 60).toFixed(1) : null };
  }

  function pack() {
    // Sin start() previo (script recién pegado), el periodo sale de las claves guardadas.
    const stored = [...new Set(Object.keys(localStorage).map((k) => /^rv:(\d{6}):/.exec(k)?.[1]).filter(Boolean))];
    const term = S.term || CFG.term || (stored.length === 1 ? stored[0] : null);
    if (!term) throw new Error(`Fija reservas.CFG.term (periodos guardados: ${stored.join(', ') || 'ninguno'}).`);
    const pre = `rv:${term}:`;
    const l = [''], ix = new Map([['', 0]]);
    const id = (x) => { if (!ix.has(x)) { ix.set(x, l.length); l.push(x); } return ix.get(x); };
    const s = {};
    for (const k of Object.keys(localStorage).filter((k) => k.startsWith(pre)).sort()) {
      const v = JSON.parse(localStorage.getItem(k));
      s[k.slice(pre.length)] = v.r.filter((r) => r[1] !== 'Vacantes libres').map((r) => [id(r[1]), id(r[2]), id(r[3]), id(r[4]), r[5], r[6], id(r[0])]);
    }
    return { term, fecha: CFG.fecha, l, s };
  }

  function download() {
    const out = pack();
    const missing = S.total ? S.total - Object.keys(out.s).length : 0;
    S.term = out.term;
    if (missing > 0) console.warn(`reservas: el archivo queda incompleto, faltan ${missing} secciones.`);
    const blob = new Blob([JSON.stringify(out)], { type: 'application/json' });
    const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: `reservas-${out.term}.json` });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    return { secciones: Object.keys(out.s).length, faltan: Math.max(0, missing), etiquetas: out.l.length, kb: Math.round(blob.size / 1024) };
  }

  function reset() {
    const pre = `rv:${S.term || CFG.term}:`;
    const ks = Object.keys(localStorage).filter((k) => k.startsWith(pre));
    ks.forEach((k) => localStorage.removeItem(k));
    return `${ks.length} borradas`;
  }

  window.reservas = { CFG, start, stop: () => { S.stop = true; return 'se detiene tras el pedido en curso'; }, status, download, pack, reset };
  console.log('reservas listo. Ajusta reservas.CFG si hace falta y llama a reservas.start().');
})();

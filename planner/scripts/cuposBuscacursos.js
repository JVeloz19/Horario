// Vigila las vacantes por carrera de algunas secciones en Buscacursos y las manda por Telegram.
//
// No es un script de Node: se pega en la consola del navegador con una pestaña de https://buscacursos.uc.cl abierta,
// igual que reservasBuscacursos.js. Buscacursos está detrás de la verificación de Cloudflare, así que solo se puede
// consultar desde el navegador de una persona que ya la pasó (GitHub Actions recibe 403). Si Cloudflare la vuelve a
// pedir, se detiene y avisa: recarga, pásala a mano, pega el script y vuelve a empezar.
//
// Uso (la pestaña y el computador tienen que seguir abiertos):
//   cupos.start({ ramos: 'SIGLA-SECCION, SIGLA-SECCION', token: 'TOKEN_DEL_BOT', chat: 'CHAT_ID' })
//   cupos.stop()
// Agrega ingreso: 'AAAAPP' (tu período de admisión, por ejemplo '202520' o '202522') para contar las reservas de tu
// generación. Sin él, ninguna reserva con período de admisión cuenta.
// El token queda solo en la memoria de la pestaña. No lo escribas en ningún archivo.
//
// Cada 5 minutos manda un mensaje sin sonido con los cupos que puedes tomar (Computación + Ingeniería + libres) y
// borra el anterior. Manda otro, con sonido, cuando uno de esos pasa de 0 a tener cupo o le agregan vacantes.

(() => {
  const CFG = {
    dataUrl: 'https://horario.jveloz.me/data.json', // de aquí salen los NRC
    cadaMinutos: 5,
    pausaMs: 2000, // entre pedidos a Buscacursos; no bajarla
  };
  const COMPUTACION = /licenciatura en ingenier[ií]a en ciencia de (la )?computaci/i;
  const ING_CIVIL = /ingenier[ií]a civil - licenciatura/i;
  const INGENIERIA = /^04 - Ingenier[ií]a$/i;
  const NOMBRES = { comp: 'Computación', ing: 'Ingeniería', libres: 'Libres' };

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const hora = (t) => new Date(t).toLocaleTimeString('es-CL', { timeZone: 'America/Santiago', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  const S = { running: false, timer: null, opts: null, secciones: [], antes: {}, reporte: null };

  async function telegram(method, params) {
    // Cuerpo de formulario: así el navegador no necesita un preflight.
    const r = await fetch(`https://api.telegram.org/bot${S.opts.token}/${method}`, {
      method: 'POST', body: new URLSearchParams({ chat_id: S.opts.chat, ...params }) });
    const body = await r.json();
    if (!body.ok) throw new Error(`Telegram: ${body.description}`);
    return body.result;
  }

  const termcode = (t) => `${t.slice(0, 4)}-${{ 20: 1, 22: 2 }[t.slice(4)] || 3}`;
  const url = (s) => 'https://buscacursos.uc.cl/informacionVacReserva.ajax.php?' + new URLSearchParams({
    nrc: s.n, termcode: termcode(S.term), cantidad_dis: 0, cantidad_min: 0, cantidad_ocu: 0, nombre: s.t, sigla: s.c, seccion: s.s });

  // Grupo de una fila [nivel, escuela, programa, concentración, cohorte, admisión] o null si no te sirve.
  function grupo([nivel, escuela, programa, concentracion, cohorte, admision]) {
    if (escuela === 'Vacantes libres') return 'libres';
    // Solo pregrado: hay reservas de la Escuela de Ingeniería para Doctorado, sin programa.
    if ((nivel && nivel !== 'Pregrado') || /mag[ií]ster|doctorado|post[ií]tulo/i.test(programa)) return null;
    // Con período de admisión, es solo para quienes entraron entonces (en 2027-1 suele ser para los alumnos nuevos).
    if (admision && admision !== S.opts.ingreso) return null;
    const carrera = programa || cohorte;
    if (COMPUTACION.test(carrera)) return 'comp';
    if (ING_CIVIL.test(carrera)) return 'ing';
    if (programa || concentracion) return null;
    if (INGENIERIA.test(escuela)) return 'ing';
    // Sin escuela ni carrera, reservada solo por nivel o por tu período de admisión.
    return !escuela && !cohorte && (nivel === 'Pregrado' || admision) ? 'libres' : null;
  }

  function parse(html, nrc) {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const trs = [...doc.querySelectorAll('tr')].map((tr) => [...tr.children].map((c) => c.textContent.trim().replace(/\s+/g, ' ')));
    // Solo vale una respuesta cuya cabecera trae el NRC pedido.
    if (!trs.some((x) => x.length === 4 && x[1] === nrc)) return null;
    const out = { comp: [0, 0], ing: [0, 0], libres: [0, 0] }; // [disponibles, ofrecidas]
    // Nivel, Escuela, Programa, Concentración, Cohorte, Prdo Admisión, Ofrecidas, Ocupadas, Disponibles.
    for (const x of trs.filter((r) => r.length === 9 && /^\d+$/.test(r[6]))) {
      const g = grupo(x);
      if (!g) continue;
      out[g][0] += Math.max(0, Number(x[8]) || 0);
      out[g][1] += Number(x[6]);
    }
    return out;
  }

  async function buscar(s) {
    const r = await fetch(url(s));
    const html = await r.text();
    if (r.status === 403 || /Verificaci[oó]n de Seguridad|Just a moment|challenge-platform|cf-chl/i.test(html)) throw Object.assign(new Error('desafio'), { desafio: true });
    const v = r.ok ? parse(html, s.n) : null;
    if (!v) throw new Error(`respuesta inesperada (${r.status})`);
    return v;
  }

  // Los avisos especiales de una sección desde la revisión anterior.
  function novedades(s, v, antes) {
    const lineas = [];
    for (const g of Object.keys(NOMBRES)) {
      const [hay, total] = v[g], [habia, era] = antes?.[g] ?? [0, total];
      if (hay && !habia) lineas.push(`🚨 ${NOMBRES[g]}: ${habia} → ${hay}`);
      else if (total > era) lineas.push(`🔔 Agregaron vacantes de ${NOMBRES[g]}: ${era} → ${total} (disponibles: ${hay})`);
    }
    return lineas.length ? `Cupo en ${s.c}-${s.s}\n${s.t} · NRC ${s.n}\n${lineas.join('\n')}` : null;
  }

  async function revisar() {
    const lineas = [`📋 Cupos por carrera · ${hora(Date.now())}`];
    for (const s of S.secciones) {
      const v = await buscar(s);
      const texto = novedades(s, v, S.antes[s.n]);
      if (texto) await telegram('sendMessage', { text: `${texto}\nVisto a las ${hora(Date.now())}`, reply_markup: JSON.stringify({ inline_keyboard: [[{ text: 'Ver en Buscacursos', url: url(s) }]] }) });
      S.antes[s.n] = v;
      const n = v.comp[0] + v.ing[0] + v.libres[0];
      lineas.push(`${n ? '🟢' : '⚪'} ${s.c}-${s.s} · ${n}`);
      if (n) lineas.push(`    Computación ${v.comp[0]} · Ingeniería ${v.ing[0]} · Libres ${v.libres[0]}`);
      await sleep(CFG.pausaMs);
    }
    lineas.push(`Próxima revisión: ${hora(Date.now() + CFG.cadaMinutos * 60000)}`);
    const anterior = S.reporte;
    S.reporte = (await telegram('sendMessage', { text: lineas.join('\n'), disable_notification: true })).message_id;
    if (anterior) await telegram('deleteMessage', { message_id: anterior }).catch(() => {});
  }

  async function ciclo(fallas = 0) {
    if (!S.running) return;
    try {
      await revisar();
      fallas = 0;
      console.log(`cupos: revisado a las ${hora(Date.now())}`);
    } catch (e) {
      console.warn('cupos:', e.message);
      fallas++;
      if (e.desafio || fallas === 3) {
        S.running = false;
        const motivo = e.desafio ? 'Buscacursos pide verificación' : 'Falló tres veces seguidas';
        await telegram('sendMessage', { text: `🟠 ${motivo}: dejé de revisar. Recarga la pestaña, pega el script y empieza de nuevo.` }).catch(() => {});
        return;
      }
    }
    if (S.running) S.timer = setTimeout(() => ciclo(fallas), CFG.cadaMinutos * 60000);
  }

  async function start({ ramos, token, chat, ingreso = '' } = {}) {
    if (!ramos || !token || !chat) return "Uso: cupos.start({ ramos: 'SIGLA-SECCION, …', token: '…', chat: '…' })";
    if (S.running) return 'Ya está corriendo; usa cupos.stop() primero.';
    const d = await (await fetch(CFG.dataUrl, { cache: 'no-store' })).json();
    const pedidos = ramos.toUpperCase().split(/[\s,;]+/).filter(Boolean);
    const secciones = [], faltan = [];
    for (const p of pedidos) {
      const [c, s] = p.split('-');
      const hay = d.sections.filter((x) => x.c === c && (!s || Number(x.s) === Number(s)));
      if (hay.length) secciones.push(...hay); else faltan.push(p);
    }
    if (faltan.length) return `No existen en ${d.termName || d.term}: ${faltan.join(', ')}`;
    Object.assign(S, { running: true, opts: { token, chat, ingreso: String(ingreso) }, secciones, term: String(d.term), antes: {} });
    ciclo();
    return `Vigilando ${secciones.length} secciones. Deja esta pestaña abierta.`;
  }

  window.cupos = { CFG, start, stop: () => { S.running = false; clearTimeout(S.timer); return 'detenido'; } };
  console.log("cupos listo: cupos.start({ ramos: 'SIGLA-SECCION, …', token: '…', chat: '…' })");
})();

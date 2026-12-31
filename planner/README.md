# Planificador de horario UC (2027-1)

Página única (`index.html` + `data.json`) para armar tu horario sin iniciar sesión en Banner.

- Búsqueda de ramos con filtros (campus, formato, área FG, días, módulos, choques, vacantes).
- Mi horario: grilla semanal, choques (también topes solo de ayudantía), horas bloqueadas, varios planes (A, B, …).
- Cambiar de sección: las alternativas se ven punteadas en la grilla; en el celular, en una hoja inferior con mini grilla.
- Programa de cada ramo (de Banner o del catálogo UC), en un panel con pestañas, búsqueda dentro del programa y comparación entre dos ramos. Siempre con la advertencia de que puede no estar actualizado.
- Cadena de requisitos: grafo hacia atrás desde un ramo, con correquisitos al mismo nivel y ramos que ya no se dictan.
- Exportar: copiar NRCs, .ics, .png, enlace para compartir, HTML portable.

## Uso

Sirve la carpeta con cualquier servidor estático (la página hace `fetch('data.json')`):

```sh
cd planner && python3 -m http.server 8000
```

O genera los HTML portables (un solo archivo, se abren sin servidor):

```sh
node planner/scripts/buildPortable.cjs
# planner/horario-uc-2027-1-liviano.html   sin programas (~5 MB)
# planner/horario-uc-2027-1-completo.html  con los programas comprimidos adentro
```

Los programas están en `planner/programas/<PREFIJO>.json` y la página baja solo el del ramo que abres.

## Actualizar los datos

Lo hace solo el workflow `.github/workflows/planner.yml` con `planner/scripts/syncTerms.mjs`; no hay que tocar nada al cambiar de semestre:

- **Cada 8 horas** (07:00, 15:00 y 23:00 UTC) busca semestres nuevos en Banner: el semestre siguiente al de `data.json` y los TAV.
  - Un semestre regular nuevo, cuando ya tiene al menos el 30 % de las secciones del actual, se descarga con nombres, descripciones y requisitos (unos 20 minutos) y pasa a ser `data.json`. Si Banner no responde por más del 5 % de los ramos, se reintenta en la próxima búsqueda; a las 48 horas se publica igual, con lo que haya. El anterior se mueve a `terms/<código>.json`, con los datos de los ramos que ya no siguen, y sigue en vivo.
  - Un TAV nuevo se agrega como `terms/<código>.json`, en vivo. Nunca reemplaza a `data.json`.
- **Una vez al día** (09:00 UTC) actualiza secciones, cupos y áreas FG de todos los semestres en vivo: `data.json` y los `terms/*.json` sin `profsFrom`. Si Banner devuelve menos del 90 % de las secciones (60 % en un TAV), o una materia entera desaparece (salvo en TAV), no se reemplaza y la ejecución queda en rojo. Si la misma baja se repite 3 días, se acepta (salvo que quede menos de la mitad).
- **En cada ejecución** completa lo que falte en `data.json`: nombres, descripciones y requisitos de los ramos en `faltan` (los que fallaron y los que aparecieron después), los programas de un semestre nuevo, y el historial y los nombres de los requisitos que ya no se dictan. Si algo falla o no alcanza el tiempo, sigue en la ejecución siguiente, sin bloquear lo demás. `estado.json` recuerda entre ejecuciones cuándo apareció un semestre y qué bajas se rechazaron.
- **Al terminar un semestre** (21 días después del fin de clases) lo congela: profesores desde Buscacursos (Banner agrega ayudantes en semestres pasados), marca `profsFrom` y no se vuelve a tocar.
- **El día 1 de cada mes** vuelve a bajar los programas de curso (`syncProgramas.mjs`, que usa `addProgramas.mjs`) y los compara por hash con la descarga anterior. Cada sigla guarda su hash, cuándo apareció y cuándo cambió por última vez en `planner/programas-hist/hashes.json`; cada mes con cambios queda en `planner/programas-hist/cambios.json` (nuevos y cambiados). Un cambio solo de espacios no cuenta. Nunca se borra un programa: el que no se pudo bajar, o el de un ramo que no se dicta este semestre, conserva su última versión. Si la descarga trae menos del 80 % de los programas que ya había para los ramos del semestre, no se cambia nada.
- Las ejecuciones automáticas solo publican en Pages si algo cambió (el botón publica siempre). Si un paso falla, se publica lo que sí funcionó y la ejecución queda en rojo.
- Buscacursos bloquea a GitHub Actions (HTTP 403 en el ensayo del 28 de diciembre de 2026), así que al congelar desde ahí quedan los profesores principales de Banner (`profsFrom: "banner"`).

A mano: el botón *Run workflow* (modos `todo`, `detectar`, `actualizar`, `programas`, `publicar`; `full` vuelve a pedir también nombres, requisitos y descripciones de todos los ramos), o desde la raíz del repo `node planner/scripts/syncTerms.mjs [--detect | --refresh] [--full] [--dry-run]`.

Las vacantes reservadas por programa (`reservas/<código>.json`) siguen siendo manuales: Buscacursos las protege con Cloudflare y hay que bajarlas desde el navegador con `reservasBuscacursos.js`.

### Pruebas y ensayo

- `node --test planner/test/*.test.mjs` revisa la sintaxis de los scripts y de la página, y simula el cambio de semestre con un Banner falso, sin usar la red. Corre solo en cada PR (`.github/workflows/pruebas.yml`).
- El workflow *Ensayo de semestre nuevo* (`ensayo.yml`, botón manual) hace el cambio completo con Banner de verdad, en una copia: trata un semestre ya guardado como si acabara de aparecer. No guarda ni publica nada; en el resumen quedan la duración de cada paso y lo que faltó. También se puede correr con `node planner/scripts/ensayo.mjs 202622`.

### Avisos por Telegram

`.github/workflows/avisos.yml` corre después de cada ejecución de `planner.yml` y una vez al día por su cuenta. Avisa por Telegram si una actualización falla, si aparece o se archiva un semestre, si se actualizan los programas, si no se pudo publicar, si la actualización diaria no corre hace 48 horas o si el sitio no responde. Cada problema se avisa una vez, se recuerda cada 3 días y se cierra con un mensaje; los lunes llega un resumen. Si un lunes no llega, los workflows dejaron de correr. Solo lee: no toca los datos.

Para conectarlo (una vez):

1. En Telegram, habla con [@BotFather](https://t.me/BotFather), envía `/newbot` y sigue los pasos. Te da el token del bot.
2. Abre el chat de tu bot nuevo y envíale cualquier mensaje: un bot no puede escribirte antes.
3. Habla con [@userinfobot](https://t.me/userinfobot): te responde con tu `Id`, que es el chat id.
4. En GitHub, *Settings → Secrets and variables → Actions → New repository secret*, crea `TELEGRAM_BOT_TOKEN` y `TELEGRAM_CHAT_ID`. El token no va en ningún archivo ni chat.
5. En *Actions → Avisos por Telegram → Run workflow*, elige `prueba`. Con `ejemplos` llega uno de cada mensaje.

Mientras falten los secrets no envía nada y no falla.

### Aviso de cupos

`.github/workflows/cupos.yml` revisa cada 5 minutos en Banner las secciones que le digas y escribe al mismo bot:

- En cada revisión, un mensaje sin sonido con las vacantes libres de cada una. Borra el anterior, así que queda solo el último.
- Un aviso aparte, con sonido y que no se borra, cuando una pasa a tener vacantes libres, cuando quedan reservadas en un ramo con reservas para Ingeniería o Computación, o cuando le agregan cupos.

- Los ramos van en el secret `CUPOS_RAMOS` (*Settings → Secrets and variables → Actions*), así: `SIGLA-SECCION, SIGLA-SECCION`. Sin la sección, mira todas. El repo es público, pero el secret no se ve y el registro no nombra ramos.
- Después de crear o cambiar el secret: *Actions → Cupos de ramos → Run workflow*, con `reiniciar`.
- El secret `CUPOS_INGRESO` (opcional) es tu período de admisión, como `202520`. Las reservas para otra admisión, como las de alumnos nuevos, no cuentan.
- Para apagarlo, borra el secret y usa `reiniciar`.
- El semestre es el de `data.json`; la variable `CUPOS_SEMESTRE` (por ejemplo `202720`) lo cambia.
- Banner no dice para qué carrera son las vacantes reservadas que quedan; eso sale de `reservas/<semestre>.json`, que se baja a mano.

Para saber además si quedan vacantes de Computación o Ingeniería hay que mirar Buscacursos, que bloquea a GitHub: `scripts/cuposBuscacursos.js` se pega en la consola del navegador con Buscacursos abierto (las instrucciones están al inicio del archivo).

### Scripts sueltos

Los scripts usan la sesión anónima de `backend/ucClient.js` (Node 18+). Desde la raíz del repo:

```sh
node planner/scripts/dumpRaw.mjs 202720 planner/data.json      # secciones del semestre
node planner/scripts/addAreas.mjs planner/data.json            # áreas de formación general
node planner/scripts/addNames.mjs planner/data.json            # nombres completos
node planner/scripts/addDesc.mjs planner/data.json             # descripciones
node planner/scripts/addReq.mjs planner/data.json              # requisitos
node planner/scripts/fixReq.mjs planner/data.json
node planner/scripts/addCoreq.mjs planner/data.json            # correquisitos (marca "~"; addReq ya los trae)
node planner/scripts/addHistory.mjs planner/data.json          # último semestre dictado de cada requisito
node planner/scripts/addReqNames.mjs planner/data.json
node planner/scripts/addCatalogNames.mjs planner/data.json     # nombres desde catalogo.uc.cl (lento, con pausa)
node planner/scripts/addProgramas.mjs planner/data.json planner/programas   # programas: Banner, y el catálogo si falta
```

`rawreq.mjs` y `evals.mjs` son herramientas de inspección (requisitos en bruto y fechas de evaluaciones).

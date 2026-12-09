# Buscacursos UC (buscacursos.uc.cl)

Explorado el 8 de diciembre de 2026. Buscacursos **no es Banner**: es una aplicación PHP aparte, creada originalmente
por Felipe Brahm (crédito en el pie de página), que la UC mantiene con su propia copia de los datos de cursos.
No tiene API JSON: todo es HTML. Compárese con [banner-api.md](banner-api.md).

## Arquitectura

- PHP (cookie `PHPSESSID`) detrás de **Cloudflare** (`server: cloudflare`, `cf-ray` con sufijo `SCL`, Santiago).
- jQuery 1.4.2 y 1.6 cargados a la vez, plugins de 2010 (cluetip, colorbox, hoverIntent), Google Analytics
  Universal (`UA-18838542-3`, ya discontinuado por Google) y Google Tag Manager.
- Cloudflare Rocket Loader reescribe los `<script>` (`type="…-text/javascript"`) y añade
  `if (!window.__cfRLUnblockHandlers) return false;` a cada `onclick`.
- Carga el script del **reCAPTCHA v1** de Google (`recaptcha/api/js/recaptcha_ajax.js`), retirado por Google en 2018.
  No se encontró ningún formulario que lo use.
- **Desafío de Cloudflare en todo lo que no es la página principal**: los endpoints auxiliares responden HTTP 403
  con una página propia, "Verificación de Seguridad - Pontificia Universidad Católica de Chile"
  ("Enable JavaScript and cookies to continue"). Solo `/` (la búsqueda) responde a un cliente sin JavaScript.
  Ver la sección de endpoints auxiliares.

## Búsqueda: `GET /?cxml_semestre=…&…`

Devuelve la página completa con la tabla de resultados. Formulario en `formularioBusqueda.inc.php`.

| Parámetro | Valores | Comportamiento observado |
|---|---|---|
| `cxml_semestre` | `2026-2`, `2026-1`, `2025-3`, `2025-2`, `2025-1` | Solo 5 semestres (`AAAA-1`, `-2`, `-3` = TAV). Nada anterior a 2025-1 |
| `cxml_sigla` | `IIC2233`, `IIC`, `I` | **Prefijo**: `IIC` → 116 filas; `I` → todas las siglas que empiezan con I |
| `cxml_nrc` | `12431` | NRC exacto |
| `cxml_nombre` | `programacion` | **Texto contenido en el nombre**, sin tildes ni mayúsculas (30 filas). Banner no tiene esto |
| `cxml_profesor` | `lobel` | Texto contenido en el nombre del profesor |
| `cxml_categoria` | `TODOS`, `AS` | `AS` = Aprendizaje Servicio (no existe en Banner) |
| `cxml_area_fg` | `TODOS`, `ARTS`, `CSOC`, `CTEC`, `EISU`, `HUMS`, `PMAT`, `SBIE`, … | Área de Formación General |
| `cxml_formato_cur` | `TODOS`, `PR`, `HIB`, `OL`, `OA`, `OC`, `OS`, `PROA`, … | 10 formatos; Banner solo tiene 4 (PR, HIB, OL, REPR) |
| `cxml_campus` | `TODOS`, `Casa Central`, `San Joaquín`, `Oriente`, `Lo Contador`, `Villarrica`, `Campus Externo` | Por **nombre**, no por código. Incluye "Campus Externo" |
| `cxml_unidad_academica` | `TODOS`, `04`, `68`, … (53) | Unidad académica por código; más que las 39 escuelas de Banner |
| `cxml_horario_tipo_busqueda` | `si_tenga` | Fijo en el formulario ("Al menos este horario") |
| `cxml_horario_tipo_busqueda_actividad` | `TODOS`, `CLAS`, `LAB`, `LIB`, `TES`, `SUP`, `TAL`, `TER`, `AYU`, `PRA` | Tipo de actividad del módulo |
| `cxml_modulo_<D><N>` | `cxml_modulo_L1=L1` | Módulos: día `L M W J V S`, módulo 1 a 9. Con `L1` e IIC → 7 filas |
| `cxml_periodo`, `cxml_escuela`, `cxml_nivel` | `TODOS`, `202420`, `Ingeniería`, `Pregrado`, … | Filtros de **vacantes reservadas** (periodo de admisión, escuela y nivel del alumno). Se activan con casillas en el formulario |

**Tope de 500 filas**, con el aviso "La búsqueda produjo demasiados resultados. Sólo se muestran los primeros 500
resultados." Tarda ~1,5 s por búsqueda.

Módulos UC: 1 = 08:20, 2 = 09:40, 3 = 11:00, 4 = 12:20, almuerzo 13:30, 5 = 14:50, 6 = 16:10, 7 = 17:30,
8 = 18:50, 9 = 20:10.

### Columnas de la tabla (`<tr class="resultadosRowPar|Impar">`)

| # | Columna | Ejemplo | ¿Está en Banner? |
|---|---|---|---|
| 0 | NRC | `12431` | Sí |
| 1 | Sigla (con ficha emergente) | `IIC2233` | Sí |
| 2 | Permite Retiro | `SI` | Sí (`partOfTerm`) |
| 3 | **¿Se dicta en inglés?** | `NO` | **No** |
| 4 | Sec. | `1` | Sí |
| 5 | **¿Requiere Aprob. Especial?** | `NO` | **No** (como columna) |
| 6 | Área de FG | — | Sí (`get_attribute`) |
| 7 | Formato Curso | `Presencial` | Parcial (más formatos aquí) |
| 8 | **Categoría** | — | **No** (Aprendizaje Servicio) |
| 9 | Nombre | `Programación Avanzada` | Sí, pero **con tildes** aquí (Banner: "Programacion Avanzada") |
| 10 | Profesor | `Middleton Jaime` | Sí; aquí "Apellido Nombre", enlazado a sus otros cursos |
| 11 | Campus | `San Joaquín` | Sí |
| 12 | Créditos | `10` | Sí |
| 13–15 | Vacantes Total / Disponibles / Reservadas | `100`, `35`, enlace | Sí (`reservedSeatSummary`) |
| 16 | Horario | `M:4 AYU AE102`, `J:5,6 CLAS BC24` | Sí, aquí en **módulos** en vez de horas |
| 17 | Agregar al horario | enlace | — |

Las filas de encabezado agrupan los resultados por unidad académica ("Ingeniería").

## Endpoints auxiliares (detrás del desafío de Cloudflare)

Vistos en el HTML y el JS. A un cliente sin JavaScript todos responden 403. En un navegador real el desafío pasa
solo, sin que la persona vea nada (Cloudflare lo resuelve en segundo plano), y los pedidos que hace la página al
pasar el mouse o hacer clic responden 200. En cambio, unos pocos pedidos `fetch` hechos desde la consola, sin
interacción, recibieron 403 al poco rato: Cloudflare también se fija en el comportamiento. No se insistió.

| Endpoint | Para qué | Estado |
|---|---|---|
| `informacionCurso.ajax.php?semestre=2026-2&sigla=IIC2233&seccion=1&nrc=12431` | Ficha emergente del curso (al pasar el mouse por la sigla) | Visto (200) |
| `informacionVacReserva.ajax.php?nrc=…&termcode=2026-2&cantidad_dis=35&cantidad_min=100&cantidad_ocu=65&nombre=…&sigla=…&seccion=…` | Detalle de vacantes reservadas | Visto (200) |
| `getFotoProfe.db.php?nombre=…&semestre=…&sigla=…&seccion=…` | Foto del profesor dentro de la ficha | 403; dato personal, no se exploró |
| `miHorario.inc.php?accion=add&sigla=…&seccion=…` | "Mi horario": arma un horario guardado en la sesión PHP | No visto |
| `quicksearch/horario.quicksearch.php?q=…&rand=…` | Búsqueda rápida mientras se escribe (mín. 3 letras) | 403 |
| `formularioBusqueda.inc.php` | Formulario de búsqueda (se recarga por AJAX) | 403 |

### `informacionCurso.ajax.php`

Fragmento HTML (~2 KB) con:

- la **descripción del curso**, con tildes (la misma de Banner `getCourseDescription`, sin el título en inglés);
- un botón "AGREGAR A MI HORARIO";
- enlaces a **Requisitos** (`catalogo.uc.cl/…view=requisitos&sigla=IIC2233` y
  `www2.puc.cl/ControlPrerrequisitos/requisitos?tipo=3&sigla2=`) y a **Programa**
  (`catalogo.uc.cl/…view=programa&sigla=iic2233`), y un enlace "Web";
- el nombre del profesor y su foto (`getFotoProfe.db.php`).

Hay enlaces rotos con la sigla vacía: `sigla2=` en ControlPrerrequisitos, `cursos.puc.cl/catalogo/programas/.pdf`
(sin nombre de archivo) y `secciones.cgi?sigla=`. Restos de sistemas antiguos (`cursos.puc.cl`, `www2.puc.cl`) que
se arman con una variable que ya no se llena.

### `informacionVacReserva.ajax.php`

Página HTML completa (~10 KB) "Detalle de Vacantes Disponibles". Cabecera: curso, NRC, periodo **en formato Banner**
(`202622`, aunque se pidió `2026-2`) y sigla-sección. Luego una tabla con una fila por cupo reservado:

| Columnas | Nivel · Escuela · Programa · Concentración (Ca-Maj-Min) · Cohorte · Periodo de admisión · Ofrecidas · Ocupadas · Disponibles |
|---|---|

Ejemplo IIC2233-1 (2026-2): vacantes libres 2/0/2; 04 - Ingeniería 53/38/15; 06 - Matemáticas 10/7/3;
09 - College 14/9/5; 23 - Ing Matemática y Computacional 16/11/5; 97 - Actividades Universitarias 1/0/1;
A153 - Certificado Académico en Computación e Informática 4/0/4. Al final, "TOTAL DISPONIBLES : 35".

Es el mismo dato que el `reservedSeatSummary` de Banner, pero desglosado por programa. Las cuentas cuadran exactamente
para IIC2233-1: los cupos reservados ofrecidos suman 53+10+14+16+1+4 = 98 (`maximumEnrollmentReserved`), los
reservados disponibles suman 15+3+5+5+1+4 = 33 (`seatsAvailableReserved`), y los libres son 2 ofrecidos y 2
disponibles (`…Unreserved`). Las dos fuentes leen las mismas reglas de cupos reservados de Banner. En Banner
estándar (según la documentación de Ellucian; no se puede ver desde fuera) esas reglas se editan en el formulario
SSARRES y se guardan en la tabla SSRRSVR, con una fila por regla: nivel, escuela, programa, concentración, cohorte,
periodo de admisión, máximo, inscritos y disponibles. Son justo las columnas de Buscacursos. Banner Autoservicio solo
expone la suma (`reservedSeatSummary`, clase `SectionReservedSeatSummaryDecorator`): sus bundles JS no tienen ningún
endpoint para las filas.

Los parámetros `cantidad_dis`, `cantidad_min` y `cantidad_ocu` viajan en la URL, pero **el servidor no los usa
para el detalle**: con `cantidad_dis=0` la página mostró igual "TOTAL DISPONIBLES : 104", que es la suma de las filas
que calcula el servidor. Tampoco depende del menú de semestres: `termcode` acepta un periodo que Buscacursos todavía
no lista (ver más abajo).

## Cupos reservados de un periodo que todavía no aparece

Probado el 8 de diciembre de 2026 con 2027-1 (202720), que aún no estaba en el menú de Buscacursos ni en `getTerms`
de Banner. Hacen falta dos pasos: Banner da los NRC y Buscacursos da el desglose.

**1. Sacar los NRC del periodo en Banner** (ver [banner-api.md](banner-api.md)):

1. Una persona abre `term/termSelection?mode=search`, elige cualquier periodo listado y resuelve el captcha.
2. En esa misma sesión: `POST term/search?mode=search` con `term=202720` y el `uniqueSessionId` de la página
   (`sessionStorage['xe.unique.session.storage.id']`). Responde `{"fwdURL": …/classSearch/classSearch}`.
3. `POST classSearch/resetDataForm` y luego
   `GET searchResults/searchResults?txt_subject=AST&txt_term=202720&uniqueSessionId=…&pageOffset=0&pageMaxSize=100`.
   Cada sección trae `courseReferenceNumber` (el NRC, que **cambia de un periodo a otro**: el 12431 era IIC2233-1 en
   2026-2 y es DPT5502-6 en 2027-1) y el total de reservados y libres en `reservedSeatSummary`.

El periodo elegido queda guardado en la sesión del servidor (cookie `JSESSIONID`), no en la pestaña: otra pestaña
nueva de Banner, con otro `uniqueSessionId`, siguió buscando en 202720.

**Atajo sin Banner: el NRC del mismo semestre del año anterior.** Los NRC se reutilizan entre el mismo semestre de
años seguidos. De 13 secciones de 2027-1 revisadas, 12 tenían el mismo NRC en 2026-1 (`planner/terms/202620.json`):
IIC2233-1 = 10760, AST111-1 = 28345, etc. La que no coincidía, IIC104G-1 (34590), es una sección nueva.
Con 2026-2 no coincide ninguna, y con 2025-1, 11 de 13. O sea, para un primer semestre se puede tomar el NRC del primer
semestre anterior. En la práctica no hace falta: la app ya baja 2027-1 en `planner/data.json`, con NRC y
`rs` (`reservedSeatSummary`), y el planner enlaza a este detalle desde cada sección. Si la tabla sale vacía o con otro curso en la cabecera, la sección cambió
de NRC y hay que buscarlo en Banner.

**2. Abrir el detalle en Buscacursos**, a mano en un navegador (Cloudflare bloquea los pedidos automáticos):

```
https://buscacursos.uc.cl/informacionVacReserva.ajax.php?nrc=10760&termcode=2027-1&cantidad_dis=0&cantidad_min=0&cantidad_ocu=0&nombre=&sigla=IIC2233&seccion=1
```

- `nrc`: el NRC del periodo, sacado de Banner.
- `termcode`: el periodo en formato `AAAA-N` (`2027-1`). La página lo muestra convertido a Banner (`202720`).
- `sigla` y `seccion`: solo se usan en la cabecera. `nombre` puede ir vacío. Los `cantidad_*` pueden ir en 0.

Resultado para IIC2233-1 de 2027-1 (NRC 10760): Física 5, Ingeniería 63, College con periodo de admisión 202620 5,
College 6, Ciencias Biológicas 2, Ing. Matemática y Computacional 22, Movilidad e Intercambio 1, vacantes libres 0.
Total 104, igual al `maximumEnrollmentReserved` de Banner.

Si el NRC no existe en ese periodo, o es de otro periodo, la tabla sale vacía. Así se explica la primera prueba
fallida con el 12431.

### Descarga única para el planner

`planner/scripts/reservasBuscacursos.js` se pega en la consola de una pestaña de Buscacursos (abierta por una persona,
con la verificación de Cloudflare pasada) y pide `informacionVacReserva` sección por sección, con 2 a 3 s de pausa;
se detiene si Cloudflare vuelve a pedir verificación. El resultado va a `planner/reservas/<periodo>.json` y el modal de
vacantes del planner lo muestra.

Corrida del 8 al 9 de diciembre de 2026 para 2027-1: 6465 secciones con cupos reservados, sin faltantes. En las 6465
la suma de ofrecidas por programa es igual al `maximumEnrollmentReserved` de Banner. 454 etiquetas distintas
(escuelas, majors, minors, certificados, cohortes). Archivo de 282 KB. La consola de Firefox muestra avisos de una
política CSP en modo de solo informe (`connect-src 'none'`) que no bloquean nada.

## Buscacursos frente a Banner

| | Buscacursos | Banner (`searchResults`) |
|---|---|---|
| Acceso a la búsqueda | Público, sin sesión | Sesión con periodo elegido, protegido por captcha |
| Formato | HTML | JSON |
| Semestres | 2025-1 a 2026-2 | 62 periodos, desde 2000-2 (búsqueda solo del periodo de la sesión) |
| Búsqueda por nombre | Texto contenido | Solo título exacto |
| Sigla | Prefijo | Exacta (`txt_subjectcoursecombo`) o autocompletar |
| Tope | 500 filas | 500 por página, con paginación |
| Horario | Módulos (`J:5,6`) | Horas (`1450`–`1720`) y fechas |
| Datos extra | Inglés, aprobación especial, Aprendizaje Servicio, formatos online, tildes | Fechas de evaluaciones, lista de espera, crossList, correo del profesor |
| Profesores | Solo los de cátedra | Banner adjunta también ayudantes en semestres antiguos |

**Conclusión práctica:** para el planner, Buscacursos sirve para la lista de secciones y profesores sin pasar por
el captcha de Banner, y aporta columnas que Banner no tiene (inglés, aprobación especial, categoría, nombres con
tildes). Banner sigue siendo necesario para fechas de evaluaciones, requisitos, descripciones y semestres antiguos.

## Pendiente

`miHorario.inc.php`, `quicksearch` y `formularioBusqueda.inc.php` no se vieron por dentro: Cloudflare los bloquea
para pedidos sin interacción. Se podrían ver usando la página a mano (escribir en la búsqueda rápida, agregar un
curso a "Mi horario") y leyendo el tráfico de red, no con pedidos automáticos.

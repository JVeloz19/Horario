# API de Banner 9 en la UC (registration9.uc.cl)

Referencia de los endpoints de **Banner 9 Student Registration SSB** (Ellucian) que usa la UC para la búsqueda de
cursos, explorados el 8 de diciembre de 2026. Banner no publica esta API: es la que llama su propia interfaz web.

- Base: `https://registration9.uc.cl/StudentRegistrationSsb/ssb/`
- Todo lo de aquí es de acceso anónimo (sin iniciar sesión). Lo que requiere login aparece al final, solo por nombre.
- Ejemplos de respuestas: [`banner-samples/`](banner-samples/). Esquema formal: [`banner-openapi.yaml`](banner-openapi.yaml).

## Resumen

| Endpoint | Método | ¿Sesión? | Respuesta | Para qué |
|---|---|---|---|---|
| `classSearch/getTerms` | GET | No | JSON | Lista de periodos |
| `classSearch/get_subject`, `get_campus`, `get_college`, `get_instructionalMethod`, `get_attribute`, `get_partOfTerm`, `get_level`, `get_scheduleType` | GET | No | JSON | Valores de cada filtro |
| `classSearch/get_subjectcoursecombo` | GET | No | JSON | Autocompletar sigla (prefijo) |
| `classSearch/get_instructor` | GET | No | JSON | Autocompletar profesor |
| `term/search?mode=search` | POST | Crea estado | JSON | Elegir el periodo de la sesión (**protegido por captcha**) |
| `classSearch/resetDataForm` | GET | Sí | `true` | Limpiar el formulario guardado en el servidor |
| `searchResults/searchResults` | GET | **Sí, con periodo elegido** | JSON | Buscar secciones |
| `searchResults/getClassDetails` | GET/POST | No | HTML | Pestaña "Detalles de Clase" |
| `searchResults/getCourseDescription` | GET/POST | No | Texto | Pestaña "Descripción del Curso" |
| `searchResults/getSyllabus` | GET/POST | No | HTML | Pestaña "Programa" |
| `searchResults/getRestrictions` | GET/POST | No | HTML | Pestaña "Restricciones" |
| `searchResults/getSectionPrerequisites` | GET/POST | No | HTML | Pestaña "Prerrequisitos" |
| `searchResults/getFacultyMeetingTimes` | GET | No | JSON | Pestaña "Horario" (profesores y reuniones) |
| `searchResults/getSectionCatalogDetails` | GET/POST | No | HTML | Ficha de catálogo (niveles, atributos, tipos de horario) |
| `searchResults/fetchLinkedSections` | POST | No* | JSON | Secciones vinculadas |
| `term/getParamRC`, `getParamP`, `getParamG`, `getGoCa` | GET | No | JSON | Configuración del captcha (propio de la UC) |
| `contactCard/retrieveData` | GET/POST | Sí | JSON | Tarjeta del profesor (nombre, correo, escuela) |
| `keepAlive/data` | GET | Sí | Texto | Mantener viva la sesión |
| `selfServiceMenu/data`, `menu?type=Personal` | GET | Sí | XML | Menú de autoservicio |

\* Solo se probó con sesión; no se encontró ninguna sección vinculada en la UC (siempre `linkedData: []`).

## Hallazgos principales

1. **Solo la búsqueda de secciones necesita sesión.** Las pestañas de detalle, los autocompletados y la lista de
   periodos funcionan sin ninguna cookie, para cualquier periodo (probado con 2024-1 y 2027-1), por GET o POST.
2. **La búsqueda está atada al periodo elegido en la sesión, y elegirlo tiene captcha.** La UC añadió un reCAPTCHA
   a la página de selección de periodo. Su propio endpoint `term/getParamRC` responde `"reCapt": "Y"` (activado).
   `searchResults` con un `txt_term` distinto al de la sesión devuelve 0 resultados, y sin sesión devuelve
   `totalCount: 0, data: null`. Es decir, **listar todas las secciones de un periodo requiere pasar el captcha.**
3. **Sin `resetDataForm`, la búsqueda ignora los parámetros nuevos.** El servidor guarda el formulario anterior y lo
   repite: buscar `IIC` y luego `MAT` sin reiniciar devuelve otra vez las 115 secciones de IIC.
4. **El tamaño de página máximo es 500.** Con `pageMaxSize=1000` llegan 500.
5. **La búsqueda por texto casi no funciona en la UC.** `txt_keywordlike` y `txt_keywordany` devuelven 0 siempre
   (incluso con un NRC o una palabra del título). `txt_courseTitle` solo encuentra el **título exacto completo**.
   Para buscar por sigla se usa `txt_subjectcoursecombo` (sigla completa) o `get_subjectcoursecombo` (prefijo).
6. **El formato de fechas depende del idioma de la sesión.** Con sesión en español, `startDate`/`endDate` vienen
   como `DD/MM/YYYY` (`05/08/2026`). Sin sesión o en inglés, como `MM/DD/YYYY`. Las etiquetas de los fragmentos
   HTML también cambian ("Periodo asociado" / "Associated Term").
7. **Las respuestas traen datos personales de profesores**: `emailAddress` y `bannerId` en `faculty[]`. No hace
   falta guardarlos para un planificador.
8. **`getTerms` lista 62 periodos, desde 2000-2**, los antiguos marcados "(View Only)". El 8 de diciembre de 2026 el
   más nuevo listado era 2026-2 (202622), aunque los detalles de 2027-1 (202720) ya respondían.
   **Un periodo que no está en la lista igual se puede elegir.** Después de pasar el captcha con un periodo listado,
   un `POST term/search?mode=search` con `term=202720` en la misma sesión respondió `fwdURL` normal, y
   `searchResults` con `txt_term=202720` devolvió las secciones de 2027-1: 122 secciones IIC, con
   `reservedSeatSummary` ya cargado en 106 (94 con todos los cupos reservados, 12 mixtas, por ejemplo IIC2552-1 con
   40 reservados y 10 libres, o IIC100G-1 con 12 y 108) y 0 inscritos. El servidor no valida que el periodo esté
   abierto para búsqueda. Visto el 8 de diciembre de 2026.

## Sesión y periodo

### Cookies y encabezados
- `JSESSIONID` (sesión Java) y `RbdI6CHvhzrLAA1Q6g__` (balanceador) llegan en la primera respuesta.
  Las cookies `dt*`/`rx*` son de Dynatrace (monitoreo) y no influyen.
- La página entrega un `synchronizerToken` en `<meta name="synchronizerToken">` y lo manda como
  `X-Synchronizer-Token`. **No es obligatorio** para las lecturas: `resetDataForm` y `searchResults` funcionaron sin
  él y sin `X-Requested-With`.
- `uniqueSessionId` (de `sessionStorage['xe.unique.session.storage.id']`, 5 letras + marca de tiempo) tampoco es
  obligatorio en `searchResults`.
- Inactividad máxima: 1800 s (`<meta name="maxInactiveInterval">`). La página llama `keepAlive/data` para evitarla.
- Idioma: la sesión de la interfaz usa `es_419`. Una sesión anónima sin interfaz responde en inglés.

### `term/search?mode=search` (POST) — elegir periodo
Form `application/x-www-form-urlencoded`: `term=202622&studyPath=&studyPathText=&startDatepicker=&endDatepicker=`.
Deja el periodo guardado en la sesión. La interfaz solo muestra el botón "Continuar" después de resolver el reCAPTCHA
cuando `term/getParamRC` responde `reCapt: "Y"`. **No se probó llamarlo sin captcha.**

Variantes de la página de periodo: `term/termSelection?mode=search|plan|preReg|registration`. Solo `search` es
anónima.

### Configuración del captcha (propia de la UC, no estándar de Banner)
| Endpoint | Respuesta observada | Uso en `termView-mf.js` |
|---|---|---|
| `term/getParamRC` | `{"reCapt":"Y","reCap":""}` | `Y` muestra el captcha y oculta "Continuar" hasta resolverlo |
| `term/getParamP` | `{"reCapt":"N","reCap":""}` | Con `N` no hace nada; con cualquier otro valor muestra "Continuar" |
| `term/getParamG?term=202622` | HTTP 500 | Excepción por grupo (`group:"Y"` saltaría el captcha) |
| `term/getGoCa` | `{"msg":"Here getGoCa","api":"apiR"}` | Informativo |

Sitekey pública del reCAPTCHA: `6LcbohAqAAAAALGBM539GEJycNlUOAidTqpQXniu`.

**El token del captcha no llega al servidor.** En `termView-mf.js` el captcha solo muestra u oculta el botón
"Continuar". El POST a `term/search` no incluye el token, y la función `verifyServer()`, que lo mandaría a
`term/getGoCa`, está definida pero nunca se llama. Hoy es una barrera de interfaz, no una verificación del servidor;
la UC puede empezar a verificarlo en cualquier momento.

## Búsqueda de secciones

### `classSearch/resetDataForm` (GET)
Sin parámetros. Responde `true` (`text/html`). Llamarlo **antes de cada búsqueda nueva** (ver hallazgo 3).

### `searchResults/searchResults` (GET)
Requiere la sesión con periodo elegido.

| Parámetro | Ejemplo | Efecto observado |
|---|---|---|
| `txt_term` | `202622` | Debe ser el periodo de la sesión; otro da 0 resultados |
| `txt_subject` | `IIC` | Materia (código de `get_subject`). IIC → 115 |
| `txt_courseNumber` | `2233` | Número del curso. Solo: todas las materias con ese número (ICT2233, IIC2233…) |
| `txt_subjectcoursecombo` | `IIC2233` | Sigla completa exacta (no prefijo) |
| `txt_instructor` | `61772` | Código de `get_instructor` |
| `txt_campus` | `002` | Código de `get_campus` |
| `txt_college` | `04` | Escuela, de `get_college`. Ingeniería → 700 |
| `txt_attribute` | `ARTS` | Área de Formación General, de `get_attribute` |
| `txt_partOfTerm` | `NR` | `NR` = no retirable, `1` = retirable |
| `txt_instructionalMethod` | `HIB` | `PR`, `HIB`, `OL`, `REPR` |
| `chk_open_only` | `true` | Solo con vacantes (en 2026-2 no cambió el total de IIC) |
| `txt_credithourlow`, `txt_credithourhigh` | `5`, `5` | Rango de créditos |
| `chk_include_0`…`chk_include_6` | `true` | Días: 0 = domingo, 1 = lunes … 6 = sábado |
| `select_start_hour`, `select_start_min`, `select_start_ampm` | `08`, `00`, `AM` | Hora de inicio mínima (12 h) |
| `select_end_hour`, `select_end_min`, `select_end_ampm` | `11`, `00`, `AM` | Hora de término máxima |
| `txt_keywordlike`, `txt_keywordany` | — | Siempre 0 resultados en la UC |
| `txt_courseTitle` | `Programacion Avanzada` | Solo título exacto completo |
| `startDatepicker`, `endDatepicker` | vacío | Rango de fechas (vacío en la interfaz) |
| `uniqueSessionId` | — | Opcional |
| `pageOffset` | `0` | Índice del primer resultado (0, 5, 10…) |
| `pageMaxSize` | `500` | Máximo efectivo 500 |
| `sortColumn` | `subjectDescription` | Una columna desconocida se ignora sin error |
| `sortDirection` | `asc` / `desc` | |

Los filtros de hora usan los módulos reales: entre 08:30 y 10:00 no apareció ninguna sección de IIC (sus módulos
parten 08:20), entre 08:00 y 11:00 aparecieron 57.

**Respuesta** (`application/json`, ver [`searchResults.json`](banner-samples/searchResults.json)):
`success`, `totalCount`, `pageOffset`, `pageMaxSize`, `sectionsFetchedCount`, `pathMode`, `searchResultsConfigs`
(columnas que muestra la tabla) y `data[]` con una sección por elemento:

| Campo | Tipo | Notas |
|---|---|---|
| `courseReferenceNumber` | string | NRC |
| `subject`, `courseNumber`, `subjectCourse`, `sequenceNumber` | string | `IIC`, `2233`, `IIC2233`, `1` |
| `courseTitle`, `subjectDescription`, `termDesc` | string | Con entidades HTML |
| `campusDescription`, `scheduleTypeDescription`, `instructionalMethod`(`Description`) | string | |
| `creditHours`, `creditHourLow`, `creditHourHigh` | number/null | |
| `maximumEnrollment`, `enrollment`, `seatsAvailable` | number | Cupos |
| `waitCapacity`, `waitCount`, `waitAvailable` | number | Lista de espera (0 en la UC) |
| `crossList`, `crossListCapacity`, `crossListCount`, `crossListAvailable` | string/number/null | Secciones con cupo compartido; p. ej. ICC2105 con `crossList: "P1"`, 160 cupos. 88 de 615 secciones revisadas |
| `openSection`, `isSectionLinked`, `linkIdentifier` | bool/null | |
| `partOfTerm` | string | `1` o `NR` |
| `faculty[]` | array | `displayName` ("Apellido1\|Apellido2, Nombre"), `primaryIndicator`, `emailAddress`, `bannerId` |
| `meetingsFaculty[].meetingTime` | object | Ver abajo |
| `reservedSeatSummary` | object | Vacantes reservadas y libres (`maximumEnrollmentReserved`, `seatsAvailableUnreserved`…) |
| `sectionAttributes` | null | Siempre null en la UC; los atributos están en `getSectionCatalogDetails` |

`meetingTime`: `beginTime`/`endTime` (`"1220"`), `monday`…`sunday` (bool), `startDate`/`endDate` (formato según
idioma), `building`(`Description`), `room`, `campus`(`Description`), `meetingType` + `meetingTypeDescription`,
`meetingScheduleType`, `hoursWeek`. Tipos de reunión vistos: `CLAS` Cátedra, `AYU` Ayudantía, `LAB` Laboratorio,
`TAL` Taller, `TER` Terreno, `EXAM` Examen, `INT1`/`INT2` Interrogaciones. Una evaluación con fecha tiene
`startDate == endDate`.

## Valores de filtros (autocompletados)

`GET classSearch/<nombre>?searchTerm=&term=202622&offset=1&max=500` — públicos, devuelven `[{code, description}]`.
`offset` es el **número de página** (base 1), no un índice: `offset=2&max=5` da los elementos 6 a 10.
`searchTerm` filtra por texto contenido (`mat` → EPG, EYP, MAT y MPG Matemática).

| Endpoint | En 2026-2 | Notas |
|---|---|---|
| `get_subject` | 245 materias | `ACO Teatro`… |
| `get_campus` | 5 | 001 Casa Central, 002 San Joaquín, 003 Oriente, 004 Lo Contador, 008 Villarrica |
| `get_college` | 39 escuelas | 04 Ingeniería… |
| `get_instructionalMethod` | 4 | PR, HIB, OL, REPR |
| `get_attribute` | 9 áreas de FG | ARTS, CTEC, CSOC, EISU, FFIL, FTEO, HUMS, PMAT, SBIE |
| `get_partOfTerm` | 2 | NR, 1 |
| `get_level` | 5 | DT, MG, PT, PR, PV (no está en el formulario) |
| `get_scheduleType` | 9 | AYU, CAT, LAB, LIB, PRA, SUP, TAL, TER, TES (no está en el formulario) |
| `get_session`, `get_department`, `get_building` | `[]` | Existen pero vacíos |
| `get_division` | 404 | No existe |
| `get_subjectcoursecombo` | — | Prefijo de sigla: `IIC22` → IIC2213, IIC2214… |
| `get_instructor` | — | `searchTerm=baier` → `{"code":"61772","description":"Baier\|Aranda, Jorge  Andres"}` |

Valores completos en [`lookups.json`](banner-samples/lookups.json).

## Lista de periodos

`GET classSearch/getTerms?searchTerm=&offset=1&max=200` — pública. `[{code, description}]`, del más nuevo al más
antiguo. 62 periodos, desde `200022` ("2000 Segundo semestre (View Only)"). `searchTerm=2019` filtra por texto.
Códigos: `AAAA20` primer semestre, `AAAA22` segundo, `AAAA24` TAV.

## Detalle de una sección

Todos públicos. Parámetros `term` y `courseReferenceNumber`, por GET (query) o POST (form). Un NRC inexistente o
sin `courseReferenceNumber` responde **HTTP 500** con la página de error de Banner en HTML. Ejemplos en
[`section-details.html`](banner-samples/section-details.html).

| Endpoint | Contenido |
|---|---|
| `getClassDetails` | Periodo, NRC, campus, tipo de horario, método, sección, materia, número, título, créditos, modo de calificar. Los valores clave tienen `id` (`courseReferenceNumber`, `sectionNumber`, `subject`, `courseNumber`, `courseTitle`) |
| `getCourseDescription` | Texto con entidades. Empieza con el título en inglés y un `&lt;/BR&gt;` escapado |
| `getSyllabus` | Programa completo (objetivos, contenidos, evaluación, bibliografía) en un solo bloque |
| `getRestrictions` | Restricciones de inscripción o "No hay información disponible…" |
| `getSectionPrerequisites` | Tabla `cappPreqTable` con los requisitos en `<pre>`: "Curso o examen: IIC Ingenieria 1103", conectores `y`/`o`, paréntesis y "No pueden tomarse concurrentemente" / correquisitos |
| `getSectionCatalogDetails` | Escuela, departamento, créditos, niveles, modos de calificar, tipos de horario y **atributos** (mallas en que cuenta el curso, nivel, Formación General) |
| `getFacultyMeetingTimes` | JSON `{"fmt":[…]}`: lo mismo que `meetingsFaculty` de la búsqueda, pero con los profesores dentro de cada reunión |
| `fetchLinkedSections` | JSON `{"linkedData":[…]}`; vacío en todo lo revisado |
| `getEnrollmentInfo` | Siempre "No Enrollment Information Available", incluso en 2026-2 con secciones llenas: la UC lo tiene apagado. Los cupos solo salen en `searchResults` (`seatsAvailable`, `reservedSeatSummary`) |
| `getExtras` | 404 en la UC |

## Tarjeta del profesor

### `contactCard/retrieveData` (GET o POST)
Lo que abre la interfaz al hacer clic en el nombre de un profesor. Parámetros: `bannerId` (el de `faculty[]` en
`searchResults`, también igual al `code` de `get_instructor`) y `termCode`. **Requiere sesión**: sin cookies responde
HTTP 500. Solo se probó con la sesión anónima con periodo elegido, no hace falta login.

```json
{
  "data": {
    "facultyCardPopupConfig": [
      { "config": "facultyName", "display": "Nombre del docente", "required": true },
      { "config": "facultyPhoto", "display": "Foto del docente", "required": false },
      { "config": "facultyEmail", "display": "Dirección de correo electrónico del docente", "required": false }
    ],
    "personData": {
      "bannerId": "<id>",
      "displayName": "Apellido1|Apellido2, Nombre(s)",
      "email": "<usuario>@uc.cl",
      "telephone": null,
      "address": null,
      "title": null,
      "scheduleIndicator": "Y",
      "advisorIndicator": "Y",
      "deptAndCollegeInformation": [
        { "college": { "code": "04", "description": "Ingenier&iacute;a", "…": "…" }, "department": null, "homeIndicator": false, "term": { "code": "000000", "description": "Principio de los Tiempos", "…": "…" } }
      ]
    },
    "message": ""
  }
}
```

En la UC solo trae nombre, correo y escuela: teléfono, dirección y cargo vienen en `null`. `deptAndCollegeInformation`
arrastra objetos internos de Hibernate completos, sin valor práctico. Cada elemento es una fila de la tabla de
asignación de escuela y departamento del profesor (SIRDPCL), con su periodo de vigencia. Ese periodo es el código
`000000`, "Principio de los Tiempos": el periodo reservado de Banner que significa "vigente desde siempre". Banner
guarda la historia por periodo de vigencia, y `000000` es el inicio de esa línea de tiempo, así como `999999` es el
fin. En la UC tiene fechas ficticias: del 31/12/1899 al 29/12/1900.

## Endpoints que no se exploraron

- **Datos personales**: `registrationPicture/picture` (foto del profesor). Está en la página de búsqueda pero no se
  llamó.
- **Requieren login** (vistos en el HTML/JS, no llamados): `classRegistration/addRegistrationItem`,
  `classRegistration/addAllLinkedSections`, `classRegistration/getRegistrationEvents`,
  `registration/registerPostSignIn`, `registrationHistory/registrationHistory`, `personaSelection/selectPersona`,
  `term/saveTerm`, y los modos `plan`, `preReg` y `registration` de la selección de periodo.

## Consecuencias para este proyecto

- `addReq`, `addDesc`, `addNames`, `addCoreq` y `addHistory` usan endpoints de detalle públicos: **no dependen del
  captcha**.
- `dumpRaw.mjs` y el workflow diario usan `searchResults`, y para eso eligen el periodo con un POST directo a
  `term/search`, sin pasar por el captcha que la UC tiene activado. Si la UC empieza a verificarlo en el servidor,
  la actualización diaria dejará de funcionar. Además, conviene decidir si se quiere seguir saltando ese paso.
- `dumpRaw.mjs` interpreta las fechas como `MM/DD/YYYY`: correcto para su sesión sin idioma, pero se rompería si la
  sesión pasara a español.
- Datos que el planner todavía no usa y están disponibles: `crossList` (cupo compartido entre secciones),
  `reservedSeatSummary` completo, `waitCapacity`, `getRestrictions`, atributos de malla en
  `getSectionCatalogDetails`, y `get_level` / `get_scheduleType` como filtros.

## Cómo se exploró

Unas 110 peticiones de lectura, a menos de una por segundo:
1. HTML y JavaScript de las páginas públicas (`termView-mf.js`, `registrationView-mf.js`, `bannerWeb-mf.js`).
2. La sesión del navegador integrado en la que **una persona resolvió el captcha** y eligió 2026-2. Desde ahí se usó
   la interfaz y se llamaron los mismos endpoints que llama la página.
3. Pruebas sin cookies (`curl`) solo para confirmar qué endpoints son públicos.

No se probaron rutas al azar ni se llamó `term/search` sin captcha.

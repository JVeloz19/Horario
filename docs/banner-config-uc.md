# Configuración de Banner 9 Student Registration SSB en la UC

Análisis del 8 de diciembre de 2026 hecho sobre los archivos ya descargados en `/tmp/claude-1000/banner/`:
`uc-config.json`, `dl/*.html` y `dl/*-mf.js`. Complementa `docs/banner-api.md` y no repite lo que ya está ahí.

Peticiones nuevas a la red: 2 GET a archivos estáticos públicos.
1. El tema `https://bannerextensibility.uc.cl/BannerExtensibility/theme/getTheme?name=prod&template=all`,
   guardado en `/tmp/claude-1000/banner/theme/theme.css` (40 KB, 1773 líneas).
2. `assets/modules/termView-mf.js.map`, el source map que el propio JS referencia, guardado en `/tmp/claude-1000/banner/maps/`.

No se llamó ningún endpoint de datos, no se inició sesión y no se tocó el captcha.

Niveles de confianza:
- **Confirmado**: está en el código o en el HTML descargado.
- **Deducido**: es una inferencia razonable, pero el código que lo demostraría no está en los archivos (por ejemplo, el
  JS propio de la página `classSearch`, que no se descargó porque sin sesión redirige a `registration`), o depende del
  servidor.

Aviso sobre los archivos: los HTML de `dl/` se bajaron sin sesión de interfaz y vienen con `userLocale = en_US`.
`uc-config.json` se sacó de la sesión del navegador y trae `es_419`. Por eso el i18n de `dl/` está en inglés.

---

## 1. Valores de `bootstraps` y de los `<meta>`

### 1.1 `window.bootstraps` (página de búsqueda de clases)

| Valor UC | Qué es | Dónde se lee / qué hace | Implicación | Confianza |
|---|---|---|---|---|
| `enrollmentDisplaySettings.enrollmentDisplay = "N"` | Si se muestran **números** de cupo en la columna de estado | `registrationView-mf.js`, `statusRender()`: `"Y"==window.bootstraps.enrollmentDisplaySettings.enrollmentDisplay ? …partialSeatsRemain [números] : …partialSeatsRemainStatement` | Con `N`, la columna de estado solo muestra "Seats remain." / "FULL", sin "X of Y seats remain". **Es solo visual**: `searchResults` sigue entregando `seatsAvailable`, `maximumEnrollment`, `enrollment`, etc. Además, `reservedSeatsRender()` **no** revisa este valor y muestra igual "N of M unreserved/reserved seats remain" en la columna "Vacantes Reservadas". La interfaz de la UC termina mostrando números de todas formas | Confirmado |
| `waitlistDisplay = "N"` | Si se muestra información de lista de espera | `statusRender()` y `reservedSeatsRender()`: cada bloque de lista de espera está protegido por `"Y"==…waitlistDisplay&&0<a.waitCapacity` | No aparece nada de lista de espera. Doblemente irrelevante, porque `waitCapacity` es 0 en la UC (banner-api.md) | Confirmado |
| `crossListDisplay = "N"` | Si se muestra la información de lista cruzada (cupo compartido) | **No aparece** en los bundles descargados. `statusRender()` usa `a.crossList` y `crossListAvailable` sin revisar este valor | Lo leerá el JS propio de la página `classSearch` (no descargado), probablemente para la pestaña o columna de secciones cruzadas. Los datos `crossList*` igual vienen en la API (88 de 615 secciones con `crossList`) | Deducido |
| `datesUsed = false` | Búsqueda por **rango de fechas** en vez de periodo (usada para cursos de duración variable / Open Learning) | No está en los bundles descargados. Su equivalente en la página de periodo es `window.bootstraps = { usingDates:false }` (`termSelection.html`), que se lee en `termView-mf.js`: `if(window.bootstraps.usingDates)$("#txt_term").addClass("term-combo2-withDates")` | Desactivada. Además, el HTML de la UC no trae el radio `termSelectorDates` y `render()` oculta siempre `#search-dates`. Por eso `startDatepicker`/`endDatepicker` viajan siempre vacíos en `term/search` y `searchResults` | Confirmado (página de periodo) / deducido (classSearch) |
| `mode = "search"` | Modo de la página: `search`, `plan`, `registration`… | `statusRender()`: "Time Conflict!" y "Restriction!" solo si `"search"!=mode`; "Authorization Required" si `"plan"!==window.bootstraps.mode` | En modo búsqueda no se calculan conflictos ni restricciones del alumno. Los campos `status.*` de la respuesta no importan para un planificador | Confirmado |
| `sectionSearchResultsConfigs` (12 columnas) | Columnas de la tabla de resultados y sus títulos, configurables por la institución | `sectionSearchResultsCourseTitleRender()` busca una columna con `config=="scheduleType"` para mostrar el tipo de horario junto al título | La UC renombró columnas ("Vacantes Disponibles" en vez de "Status", "Formato Curso", "Créd.") y quitó las de Periodo y Atributos. La misma lista llega en `searchResultsConfigs` de la respuesta JSON. A qué `config` corresponde "Formato Curso" no se puede saber sin el JS de classSearch | Confirmado (uso) / deducido (renombres) |
| `ztcEncodedImage = null` | Icono en base64 para secciones del programa **Zero Textbook Cost** (sin costo de libros, típico de EE. UU.) | `attributeRender()`: si un atributo tiene `isZTCAttribute`, inserta `<img src='"+window.bootstraps.ztcEncodedImage+"'>` con el texto `ZeroTextbookCostProgramIcon.tooltip.message` | Sin configurar. De todos modos `sectionAttributes` siempre es `null` en la UC. También aparece en la respuesta vacía de `searchResults` (`o.txt`: `"ztcEncodedImage": null`) | Confirmado |

Otros campos de `bootstraps` que el código lee y la UC no envía: `displayStudyPath`, `studyPathMessage`,
`studyPathsOnHold` (rutas de estudio), `lookupScheduleConfig` (calendario de consulta) y `registrationEvents` (horario
del alumno). En la UC no existen, así que esas ramas no se ejecutan (confirmado: `registrationView-mf.js`).

### 1.2 Etiquetas `<meta>`

| Meta (valor UC) | Dónde se lee | Efecto | Confianza |
|---|---|---|---|
| `maxInactiveInterval=1800` | `bannerWeb-mf.js`: `new InactivityTimer({delay:1E3*(parseInt($("meta[name='maxInactiveInterval']").attr("content"))-90)})` | La sesión del servidor (Tomcat) caduca a los 30 min sin uso. El navegador avisa a los **1710 s** (30 min menos 90 s) con "You have been inactive…". Si nadie responde en 60 s (`6E4`), redirige a `logout/timeout`. Responder "No" llama `keepAlive/data`. Solo cuentan como actividad las llamadas AJAX (`activityEvents:["ajaxStart"]`), no el mouse ni el teclado. **Para la API**: una sesión con periodo elegido sobrevive 30 min sin peticiones | Confirmado |
| `transactionTimeout=300` | Script inline en los tres HTML: `$.ajaxSetup({timeout: transactionTimeoutSeconds*1000 + 10*1000})` (30 s si falta el meta) | El navegador corta cualquier AJAX a los **310 s**. En el servidor es el tiempo máximo de transacción de base de datos de Banner. Una búsqueda que tarde más de 5 min fallaría | Confirmado (cliente) / deducido (servidor) |
| `logLevel=ERROR` | `bannerWeb-mf.js`: `switch($("meta[name='logLevel']").attr("content")){case "OFF":…case "ERROR":level=log4javascript.Level.ERROR…` | Nivel de log4javascript 1.4.1 en el navegador: solo se registran errores. No afecta la API. El código propio de la UC en `termView-mf.js` usa `console.log` directamente ("Habilitado", "No habilitado", "GRUPO", "MODP"), así que esos mensajes sí aparecen en la consola | Confirmado |
| `guestLoginEnabled=false` | `bannerWeb-mf.js`: `"true"==$("meta[name=guestLoginEnabled]").attr("content")&&(SignInMenu.addItem("guestSignIn",…))` | No aparece "Guest Sign In" en el menú. Ese ingreso es para cuentas de invitado/proxy (apoderados, postulantes) | Confirmado |
| `guestAuthenticationEnabled=""`, `globalGuestProxyBaseURL=""` | `CommonContext.hideBannerMenu=$("meta[name=guestAuthenticationEnabled]")…`, y el logo apunta a `globalGuestProxyBaseURL` si existe | Vacíos: el logo lleva a la raíz de la aplicación. No hay proxy de invitados | Confirmado |
| `hideSSBHeaderComps=false` | `bannerWeb-mf.js`: al hacer clic en un enlace del menú que contiene `ssomanager/c/SSB`, solo si es `"true"` lo abre en la ventana `banner8SSB`; si no, navega en la misma ventana | Los enlaces a Banner 8 (ver §3) se abren en la misma pestaña, con la cabecera de Banner 9 | Confirmado |
| `footerFadeAwayTime=10000` | `b=$("meta[name=footerFadeAwayTime]")…?parseInt(b):2E3; setTimeout(a,b)` | El pie de página © Ellucian se oculta a los 10 s. No se muestra si el mismo usuario entró en las últimas 24 h (`864E5`) | Confirmado |
| `hasActiveActionItems=""`, `aipUrl=""` | `showAipNotification()`: solo si `hasActiveActionItems==="true"` muestra "You have active action item(s)…" con enlace a `aipUrl` | **Action Item Processing** (tareas que el alumno debe aceptar antes de inscribir) no está activo, al menos sin sesión | Confirmado |
| `ssbMepDesc=""` (+ `window.mepCode=''`) | `mepcodeNotificationAddition()` | **MEP** (Multi-Entity Processing, varias instituciones en una sola base Banner) no se usa: la UC es una sola entidad | Confirmado |
| `aboutUrl=""`, `aboutUrlContextPath=/StudentRegistrationSsb/ssb` | `if(""==b) b=c+"/about/data?callback=JSON_CALLBACK"` | El diálogo "Acerca de" usa el endpoint por defecto `about/data` (JSONP), que normalmente informa la versión. **No se llamó** | Confirmado (código) |
| `privacyPolicyUrl=""` | `…[0].content&&ToolsMenu.addItem("privacyPolicy",…)` | No hay "Privacy Policy" en el menú Herramientas | Confirmado |
| `loginEndpoint=""`, `logoutEndpoint=""` | `ApplicationConfig={loginEndpoint:"login/auth",logoutEndpoint:"logout"}` | Se usan las rutas por defecto. El login real probablemente pasa por el SSO de la UC (CAS/SAML), pero no se observó | Deducido |
| `userLocale=es_419` (en_US sin sesión de interfaz) | i18n del servidor | Explica el formato de fechas dependiente del idioma (banner-api.md, hallazgo 6). En el i18n en inglés: `default.date.format = MM/dd/yyyy` | Confirmado |
| `layout=bannerWebPage`, `menuEndPoint`, `menuBaseURL`, `keepAliveURL` | Sitemesh/Grails y `Navigation` | Plantilla estándar de Banner XE. El menú usa `menuEndPoint`; el feed "My Banner" usa `/menu?type=Personal` | Confirmado |
| `applicationVersion="[:]-[:]"` | Ningún bundle lo lee | Es un mapa Groovy vacío serializado: la UC **no expone** la versión de la aplicación en el HTML | Confirmado |
| `synchronizerToken`, `dir`, `fullName=""`, `headerAttributes` | Ya documentados o triviales | `headerAttributes` lo rellena un script con el título y las migas de pan | Confirmado |

---

## 2. Funciones presentes en el código pero desactivadas u ocultas en la UC

| Función | Evidencia | Estado en la UC | Confianza |
|---|---|---|---|
| **Lista de espera** | `waitlistDisplay:"N"`. i18n: `registration.listView.waitlistPosition = Waitlist Position`, `…partialWaitlistSeatsRemain`, `…status.waitListExists = Open Seats Reserved for Waitlisted Only.` | Oculta en la interfaz y sin uso en los datos (`waitCapacity` 0) | Confirmado |
| **Números de cupo** | `enrollmentDisplay:"N"` → `…partialSeatsRemainStatement = Seats remain.` | La columna de estado no los muestra, pero sí la de vacantes reservadas y la API (ver §1.1) | Confirmado |
| **Listas cruzadas** | `crossListDisplay:"N"` | Ocultas en la interfaz; los datos sí vienen en la API | Confirmado (valor) / deducido (efecto) |
| **Búsqueda por rango de fechas / Open Learning (OLR)** | `datesUsed:false`, `usingDates:false`; sin `#termSelectorDates` en `termSelection.html`; `render()` hace `$("#search-dates").hide()`. i18n OLR: `registration.common.fixedDurationOlr.class.message`, `…userDeterminedDurationOlr…` | Desactivada. Las partes de periodo son solo `1` y `NR`, sin OLR | Confirmado |
| **Study paths** (rutas de estudio paralelas) | `termView-mf.js`: `setupStudyPath()`, POST con `studyPath`, `studyPathText`; i18n `registration.common.studyPath`, `registration.adminSummaryView.studyPathOnHoldInfoText` | `termSelection.html` no trae `#select_study_path` ni `#div_study_path`, y `bootstraps` no trae `displayStudyPath`. Ese campo puede ser exclusivo de usuarios con sesión, por eso no se puede afirmar que esté apagado del todo | Deducido |
| **Inscripción como invitado** | `guestLoginEnabled=false`; i18n `aurora.guestuserdetails_signin = Guest Sign In` | Desactivada | Confirmado |
| **Plan Ahead (planes)** + **planes de Degree Works** | `registration.html` trae `<li id="worksheetPlanner" class="… landingPlanAhead">`, pero `landingPageConfig` no incluye `landingPlanAhead`. `setupLandingPageConfig()` solo mueve al menú las entradas configuradas y vacía el resto (`a.empty()`). i18n `registration.plan.*`, `registration.third.party.plan.header = Number of Degree Works Plans: {0}` | Oculto en la portada, aunque `termSelection?mode=plan` existe | Confirmado |
| **Detalle del plan de estudios / avance curricular** | `<li id="curriculumInfo" class="landing-path disabled landingDegreeDetails" aria-disabled="true">`; `$("#curriculumInfo a").live("click",function(){return!1})` | Desactivado (también viene deshabilitado por defecto) | Confirmado |
| **Cobros / Tuition and Fees** | i18n `registration.tuitionFees.body.title = Tuition and Fees for {0}`, `…nodue`; `.tuition-link` en el resumen del horario (`registrationView-mf.js`) | No se ve en la búsqueda anónima. Es parte del flujo con sesión, y el tab de cargos de la sección no está entre los documentados | Deducido (sin uso visible) |
| **Librería / Bookstore** | **No aparece** en ningún bundle ni en el i18n descargado (`grep -i bookstore` = 0) | Esa pestaña vive en el HTML/JS de `classSearch`, que no se tiene. No figura entre las pestañas documentadas en banner-api.md | Deducido (ausente) |
| **Secciones vinculadas** | i18n `registration.searchResults.status.linked = LINKED`, `registraiton.registerForClasses.linkedSearch.noRecord` (con la errata de Ellucian); `statusRender()` solo dibuja "LINKED" si existe `#accordion > #classDetailsHeaders > #linked` | `fetchLinkedSections` siempre devuelve vacío: no se usa | Confirmado (código) / deducido (no hay datos) |
| **Zero Textbook Cost** | `ztcEncodedImage:null`, `attributeRender()` | Sin configurar | Confirmado |
| **Action Items (AIP)** | `hasActiveActionItems=""` | Inactivo sin sesión | Confirmado |
| **MEP (multi-entidad)** | `ssbMepDesc=""`, `mepCode=''` | No usado | Confirmado |
| **Menú Banner** | Tema CSS: `#bannerMenu{ display: none !important; }` | La UC oculta el menú lateral de Banner con CSS: el HTML lo genera igual | Confirmado |
| **GPA en el Student Profile** | Tema CSS: `.academic-details .carousel-section { … display: none !important; /* Agregado para Ocultar GPA … */ }` y `.slick-dots` | La UC esconde el carrusel de promedio en el perfil del alumno (otra aplicación que comparte el tema) | Confirmado |
| **Búsqueda de alumnos para asesores (advisee), PIN alterno, holds password** | `termView-mf.js`: `initAdviseeCombo()`, `altPin`, `stu_pin`, `holdPassword`; i18n `registration.termSelect.adviseeSearchName.*`, `registration.holdsPassword` | No aparecen en el HTML anónimo. Son de asesores o de sesión | Confirmado (ausentes sin sesión) |
| **Registro estructurado, proyecciones, periodo centrado en el alumno (SCP)** | i18n `registration.structured.treeTitle = Your Course Registration Pathway`, `registration.projections.*`, `js.lookup.noSCPRegistrations = …Centric Period.` | Nada indica que la UC los use | Deducido |
| **Encuesta de etnia y raza (formato IPEDS de EE. UU.)** | i18n `survey.edit.title = Update Ethnicity and Race`, `survey.ethnicity.hispanic` | Viene con el producto; no tiene sentido en Chile | Deducido |
| **Pregunta de seguridad / cambio de PIN vencido** | i18n `securityQA.*`, `changeExpiredPassword.*` | Restos de la autenticación propia de Banner (PIN). La UC usa SSO | Deducido |
| **Política de privacidad, "Acerca de" personalizado** | `privacyPolicyUrl=""`, `aboutUrl=""` | Sin configurar | Confirmado |

La portada de Registration (`landingPageConfig`) muestra 5 opciones: Prepare for Registration, Inscripción de Cursos,
Revisar Cursos Programados, Cursos Inscritos y Revisar Catálogo de Cursos. Cuatro tienen título en español
configurado por la UC y "Prepare for Registration" quedó en inglés incluso con `userLocale=en_US`. Esos títulos están
en la base de datos, no en el i18n (confirmado: `registration.html`).

---

## 3. El menú de autoservicio y la convivencia de Banner 8 y Banner 9

| Pantalla | Paquete PL/SQL | Qué es en Banner 8 |
|---|---|---|
| `bwskflib.P_SelDefTerm` "Seleccionar Periodo" | `bwskflib` = biblioteca de funciones del alumno en Web for Student | Elige el periodo **por defecto de la sesión de Banner 8** |
| `bwskfreg.P_AltPin` "Agregar o Eliminar Clases" | `bwskfreg` = inscripción | La clásica pantalla Add/Drop de Banner 8, con PIN alterno opcional |
| `bwskotrn.P_ViewTermTran` "Ficha Académica Acumulada" | `bwskotrn` = expediente académico (transcript) | Expediente no oficial por periodo |
| `bvsktess.P_DispTerms` "Encuesta Docente" | `bvsk…` **no es un prefijo base** de Ellucian (lo estándar es `bwsk`/`bwck`/`bwlk`/`bwgk`) | Probablemente un paquete propio de la UC (o de una localización) para la encuesta de evaluación docente |

Qué revela:
1. **La UC sigue usando Banner 8 SSB (PL/SQL Web Toolkit) en paralelo.** Los nombres `paquete.P_Procedimiento` son
   procedimientos PL/SQL servidos por mod_plsql u ORDS, no controladores Grails de Banner 9. El menú de Banner 9
   (`selfServiceMenu/data`) los enlaza. Confirmado (nombres) / deducido (servidor).
2. **El enlace pasa por el SSO Manager de Banner.** `bannerWeb-mf.js` trata de forma especial las URL que contienen
   `ssomanager/c/SSB` (`"ssomanager/c/ssb"==b.substring(c,c+16)`) y, si `hideSSBHeaderComps` es `"true"`, las abre en
   una ventana llamada `banner8SSB`. Es el mecanismo estándar con el que Banner 9 lanza páginas de Banner 8 sin pedir
   otro login. Confirmado (código), aunque el menú XML con las URL completas no está entre los archivos.
3. **Inscripción duplicada.** "Agregar o Eliminar Clases" de Banner 8 (`P_AltPin`) convive con "Inscripción de Cursos"
   de Banner 9 (`landingRegister`, `term/termSelection?mode=registration`). La UC mantiene el flujo antiguo, sea como
   respaldo o como el que realmente usa. Deducido.
4. **El periodo no se comparte.** `P_SelDefTerm` guarda el periodo en la sesión de Banner 8. El periodo de Banner 9 vive
   en la sesión Java (`term/search`). Son dos estados distintos, y elegir periodo en uno no afecta al otro. Deducido.
5. **El expediente y la encuesta docente no se migraron.** Banner 9 trae su propia aplicación de expediente académico,
   pero la UC sigue usando la de Banner 8. La encuesta docente es una personalización PL/SQL, y migrarla exigiría
   reescribirla (Page Builder o un desarrollo aparte). Deducido.
6. **Los recursos gráficos salen de un host "ban9ssb8".** El tema carga el favicon y el logo desde
   `https://ban9ssb8.uc.cl/menu/images/favicon.ico` y `https://ban9ssb8.uc.cl/css/images/puc-logo2.png`. `/css/` es la
   ruta típica de los estáticos de Banner 8 SSB. El nombre sugiere un servidor puente entre Banner 9 y SSB 8.
   Confirmado (URL) / deducido (rol).
7. **Hay rastros antiguos en el producto.** `bannerWeb-mf.js` contiene `CookieConstants={domain:"sungard.corp"}`
   (SunGard Higher Education, dueño anterior de Banner) y el botón de ayuda abre `…/bannerOH?productName=…` (Banner
   Online Help). Son detalles de Ellucian, no de la UC. Confirmado.

Para el planificador: nada de esto afecta la búsqueda pública. Solo explica por qué el menú, que requiere sesión, apunta
a otro mundo tecnológico.

---

## 4. `bannerextensibility.uc.cl` y `web-app-extensibility-9.36`

**Qué es.** Hay dos piezas de la plataforma "Banner Extensibility" de Ellucian:
- `web-app-extensibility` es un **plugin Grails** incluido en cada aplicación Banner 9 (aquí en
  `/StudentRegistrationSsb/plugins/web-app-extensibility-9.36/`). Permite que la institución modifique páginas sin
  tocar el código: ocultar o mover campos, cambiar etiquetas e incluir textos i18n propios (`extensions`,
  `resources`). También agrega al menú Herramientas, solo para administradores, "Upload Properties" y "Theme Editor".
  - Evidencia en `bannerWeb-mf.js`: `a.saveExtensions` hace POST a `extensibilityInfo.url+"webadmin/extensions"`,
    `ToolsMenu.addItem("uploadProperties",…)` y `…("themeEditor",…)`.
  - `a.devMode=function(){return!!window.extensibilityInfo.admin}`, y `?baseline=y` desactiva las extensiones en modo
    desarrollo.
- `bannerextensibility.uc.cl/BannerExtensibility` es la **aplicación central de extensibilidad**, que sirve el tema
  (CSS) común a todas las aplicaciones Banner 9 de la UC. También suele alojar Page Builder. El tema trae secciones
  `/** Page Builder */`, `/** FGE */` (Faculty Grade Entry), `.gradebook-component` y "Composite grades". La cabecera
  de respuesta `X-Application-Context: application:production` es típica de Spring Boot (Grails 3 o posterior).
  Confirmado.

**Qué tiene la UC configurado.**
- `extensibilityInfo.extensions = {}` y `resources = null` en las páginas `classSearch`, `registration` y `term`. **La
  UC no usa extensiones de página ni textos propios en esta aplicación**. Sus personalizaciones vienen de la
  configuración de Banner (títulos de la portada y de las columnas) y del tema. `admin:false`. Confirmado.
- El tema `prod` (`.placeholder-theme-name { content: prod; }`) es CSS puro, de unas 1770 líneas.
  - Colores institucionales: `#102d56`, `#1b4e97`, `#276fd8`, `#3D7EDC`.
  - Logo de la PUC.
  - Oculta `#bannerMenu` y el GPA del perfil.
  - Corrige las pestañas de Registration.
  - Trae ajustes para tablet, iPad mini y accesibilidad.
  - Tiene comentarios en español con las iniciales de un funcionario ("Agregado para Ocultar GPA").
  - No contiene datos, URLs de API ni lógica. Confirmado.

**Qué implica el número de versión 9.36.**
- Las versiones del plugin siguen la numeración de la plataforma Banner 9 (`9.x`), no la de Student Registration.
  9.36 es una versión relativamente reciente de la línea 9 de la plataforma, pero los archivos no permiten fijar el
  año exacto. Deducido.
- Otras pistas de versión en los mismos archivos:
  - El i18n trae `default.copyright.startyear = 2013` y `default.copyright.endyear = 2021`: el pie diría "2013-2021
    Ellucian". Es el año de compilación del i18n de la aplicación, así que la versión instalada de Student
    Registration es de **2021 o posterior**. Confirmado (valor) / deducido (lectura).
  - Bibliotecas: jQuery 1.7.2 (de 2012), jQuery UI 1.8.15, AngularJS 1.7.7, d3 3.5.17, Modernizr 2.5.3, log4javascript
    1.4.1 y jquery.layout 1.3.0 RC30.79. La base es antigua, típica de Banner XE. Confirmado.
  - Funciones disponibles en el i18n (Prepare for Registration, structured registration, projections, ZTC, SCP) que solo
    existen en versiones 9.x tardías. Deducido.
- La UC no publica la versión: `applicationVersion` llega vacío. `about/data` probablemente la diga, pero no se llamó.

---

## 5. Otros hallazgos

### 5.1 El captcha propio de la UC: cómo funciona en el cliente (corrige banner-api.md)
Fuente: `termView-mf.js`, código no estándar con mensajes en español.
- Al cargar se ocultan el botón Continuar y el captcha (`hideContinue(); hideCaptcha();`). Al elegir un periodo
  (`submitTerm`) se llama `getHParam()` (que pide `term/getParamRC`), luego `getGParam()` a los 100 ms y `getPParam()`
  unos 300 ms después.
- `getParamRC`: con `reCapt=="N"` muestra Continuar sin captcha ("No habilitado"). Con cualquier otro valor muestra el
  captcha ("Habilitado").
- `getParamG?term=`: con `reCapt=="Y"` y `group=="Y"` oculta el captcha y muestra Continuar ("GRUPO"). Es una excepción
  por periodo o grupo.
- `getParamP`: el código es `if(data.reCapt=="N");else{console.log("MODP");showContinue()}`. **Con `N` no hace nada**, y
  con cualquier otro valor muestra Continuar. **banner-api.md dice lo contrario** ("con `N` muestra Continuar") y
  conviene corregirlo. Confirmado.
- `verifyCaptcha()` (callback del widget) solo llama `showContinue()`.
- **El token del reCAPTCHA no se envía en el POST a `term/search`.** El formulario manda `term, studyPath,
  studyPathText, student, altPin, stu_pin, holdPassword, startDatepicker, endDatepicker, uniqueSessionId`, sin
  `g-recaptcha-response`. La función `verifyServer(codeServ)`, que mandaría el código a `term/getGoCa`, **está definida
  pero nunca se llama**. Por eso `getGoCa` responde `{"api":"apiR"}` sin parámetros. Confirmado en el código.
- Implicación: tal como está el JS, el captcha solo controla si se ve el botón. Desde el código del cliente el servidor
  no tiene cómo verificar el token. Es lo que explica que `dumpRaw.mjs` funcione con un POST directo. La intención de la
  UC es clara (frenar el acceso automatizado al listado completo), y nada impide que mañana active `verifyServer` o una
  validación en el servidor. Esto refuerza el punto de banner-api.md sobre decidir si seguir saltando ese paso. Que el
  servidor no valide nada por otra vía es deducido.
- `term/saveTerm` solo se llama si existen los campos de study path o PIN alterno, o si hay usuario con sesión
  (`if(($("#select_study_path").length||$("#input_alt_pin").length||CommonContext.user!=null)&&term!="")`). Una sesión
  anónima nunca lo usa. Confirmado.

### 5.2 Sala de espera virtual: Queue-it
- Los tres HTML cargan `//static.queue-it.net/script/queueclient.min.js` y `queueconfigloader.min.js` con
  `data-queueit-c="uccl"` (identificador de cliente de la UC en Queue-it). Confirmado.
- Es la integración **en el navegador** ("Known User" JavaScript): el cargador baja la configuración de disparadores
  desde Queue-it y, cuando hay una sala activa (típicamente en los periodos de inscripción), redirige al visitante a la
  fila virtual antes de usar la página.
- Para la API: una integración solo en el cliente no aplica a peticiones HTTP directas, que no ejecutan JS. En esos
  momentos un cliente automatizado competiría con la fila de los alumnos. Lo correcto es no consultar Banner durante las
  ventanas de inscripción o hacerlo muy poco. No se sabe si además hay un conector en el servidor o en el borde.
  Deducido.

### 5.3 Monitoreo: Dynatrace (ruxit) y Google Analytics
- **Dynatrace RUM**: `<script src="/StudentRegistrationSsb/ruxitagentjs_ICA15789NPRTUVXfqrux_10349261020121938.js" data-dtconfig="app=f207d356ca6543e7|…|reportUrl=/StudentRegistrationSsb/rb_bf31769fjn|…|domain=uc.cl">`
  y `data-appconfig='{"app":"f207d356ca6543e7","disableUserTracking":true}'`. Confirmado.
  - El agente se sirve **desde la ruta de la propia aplicación** y lo inyecta el **OneAgent** instalado en el servidor de
    aplicaciones. Hay monitoreo full-stack: cada petición del servidor, incluidas las del planificador, queda trazada.
    Deducido.
  - `environmentId=yh9iup8w` coincide con la cookie `dtCookieyh9iup8w` de `dl/jar`. Las balizas van a `rb_bf31769fjn`.
  - El sufijo `10349261020121938` sigue el esquema de versiones del agente: 1.349, compilado el 20/10/2026 12:19:38.
    `lastModification=1796229335261` corresponde al 2 de diciembre de 2026. Deducido.
  - `disableUserTracking:true` significa que no se etiqueta a usuarios individuales.
- **Google Analytics de Ellucian**: `ga('create', 'UA-75215910-1', 'auto', 'Ellucian'); ga('set','anonymizeIp',true)`.
  Es el tracker con nombre "Ellucian" que el producto trae para telemetría del fabricante, no de la UC. Usa Universal
  Analytics, que Google ya apagó, así que hoy no recoge nada útil. Confirmado (código) / deducido (efecto).

### 5.4 Endpoints y rutas que no están en banner-api.md (no se llamaron)
| Ruta | Fuente | Qué es |
|---|---|---|
| `term/termSelection?mode=courseSearch` | `registration.html`, `#catalogSearchLink` ("Revisar Catálogo de Cursos") | **Búsqueda en el catálogo de cursos**, un cuarto modo de la página de periodo. Probablemente anónimo como `search` y con un camino propio (courseSearch). Puede servir para listar cursos sin secciones |
| `term/termSelection` (sin modo) | `#curriculumInfoLink`, deshabilitado | Degree details |
| `about/data?callback=JSON_CALLBACK` | `bannerWeb-mf.js` | Versión y "Acerca de" (JSONP) |
| `help/url` | `bannerWeb-mf.js` | URL de la ayuda en línea (`bannerOH`) |
| `shortcut/data` | `bannerWeb-mf.js` | Atajos de teclado |
| `userPreference/locales`, `userPreference/saveLocale` | `bannerWeb-mf.js` | Lista de idiomas y cambio de idioma de la sesión. Sería la forma "oficial" de fijar `es_419` o `en_US` y con eso el formato de fechas |
| `menu?pageName=…&seq=…`, `menu?type=Personal` | `bannerWeb-mf.js` (`NavigationRC`, `Navigation.feeds`) | Menú y feed "My Banner" |
| `logout`, `logout/timeout`, `login/auth` | `bannerWeb-mf.js` | Sesión |
| `proxy/onReturn` | `bannerWeb-mf.js` | Retorno de un proxy de invitados (sin uso) |
| `webadmin/extensions` (POST), `ssb/uploadProperties`, `ssb/themeEditor` | `bannerWeb-mf.js` | Administración de la extensibilidad (solo admin) |
| `#getCourseCatalogDetails`, `#getSectionCatalogDetails`, `#getRegistrationEvents` | `registrationView-mf.js` (`data-endpoint`) | El primero es la ficha de catálogo a nivel de curso, no documentada. Su URL exacta está en el HTML de classSearch |
| `rb_bf31769fjn` | HTML | Baliza de Dynatrace, no es de Banner |
| `assets/modules/*-mf.js.map` | Cada bundle | **Source maps públicos**. Se descargó el de `termView` (33 KB): solo trae `mappings` y `names`, con fuente `termView-mf.unminified.js` y sin `sourcesContent`, así que no revela más código |

Por conocimiento general de Banner 9, y **no visto en estos archivos**, la página de búsqueda estándar tiene además
pestañas de detalle como Bookstore, Attributes, Enrollment/Waitlist, Corequisites, Mutual Exclusion, Cross Listed
Courses y Fees. No se probaron. Si la UC las tiene activas, aparecerán como `data-endpoint` en el HTML de
`classSearch/classSearch`, que solo se ve con sesión. Lo que corresponde es leerlas de ese HTML y no probar rutas.

### 5.5 Otros detalles
- **Cookie del balanceador** `RbdI6CHvhzrLAA1Q6g__`: en `dl/jar` caduca alrededor de 1 h después de la descarga
  (`1796781601` es el 09/12/2026 02:00 UTC). Un cliente de larga duración debe aceptar que se renueve. Confirmado
  (valor).
- **`window.persona`**: `changePersona:true` con la lista de roles vacía (anónimo). El controlador
  `personaSelection/selectPersona` ya está en el doc. `personaChange-mf.js` solo dibuja el selector de rol.
  Confirmado.
- **`uniqueSessionId`** (`xe.unique.session.storage.id`) se genera en `termView-mf.js` como
  `Math.random().toString(36).substr(2,5)+Date.now()` y se envía en `term/search`, `saveTerm` y `searchResults`. Ya se
  sabe que no es obligatorio. Confirmado.
- **Formulario de envío por correo** (`#emailFrm`, `registrationView-mf.js`): la función estándar de enviar el horario
  por correo. No es visible en modo búsqueda. Confirmado (código).
- **Errata de Ellucian** en una clave i18n: `registraiton.registerForClasses.linkedSearch.noRecord`. Es útil como
  huella para identificar la versión. Confirmado.

---

## Resumen

1. **`enrollmentDisplay=N` solo afecta la columna de estado.** La columna "Vacantes Reservadas" muestra números igual
   (`reservedSeatsRender()` no revisa ese valor), y la API entrega todos los cupos. Lo mismo pasa con `crossListDisplay`
   y `waitlistDisplay`: son ajustes visuales, no restricciones de datos.
2. **El token del reCAPTCHA nunca llega al servidor.** El POST a `term/search` no lo incluye, y `verifyServer()` (que lo
   mandaría a `getGoCa`) está definida pero nunca se llama. El captcha solo muestra u oculta el botón Continuar. La UC
   podría activarlo en el servidor en cualquier momento. Además, banner-api.md describe al revés la lógica de
   `getParamP`: con `N` no hace nada.
3. **Están desactivados la búsqueda por fechas, la lista de espera, el ingreso de invitados, Plan Ahead, el detalle
   curricular, ZTC, AIP y MEP.** Todo está confirmado en el código o el HTML. Study paths, cobros, bookstore y
   secciones vinculadas no aparecen y parecen sin uso (deducido).
4. **La UC mantiene Banner 8 SSB (PL/SQL) en paralelo.** Lo usa para el Add/Drop (`bwskfreg.P_AltPin`), el expediente,
   la selección de periodo de Banner 8 y una encuesta docente propia (`bvsktess`, prefijo no estándar). Los enlaces
   pasan por el SSO Manager (`ssomanager/c/SSB`), y los recursos del tema salen de `ban9ssb8.uc.cl`.
5. **`bannerextensibility.uc.cl` es la aplicación central de extensibilidad de Ellucian, y solo sirve el tema CSS común
   (`prod`).** El plugin `web-app-extensibility-9.36` está instalado, pero la UC no usa extensiones ni textos propios
   (`extensions:{}`, `resources:null`). El tema oculta el menú Banner y el GPA del perfil.
6. **La versión no se publica (`applicationVersion="[:]-[:]"`), pero el i18n es de 2021 o posterior.** El copyright va
   de 2013 a 2021. Las bibliotecas son antiguas (jQuery 1.7.2, AngularJS 1.7.7).
7. **La página carga Queue-it (cliente `uccl`) como sala de espera virtual.** La integración es solo en el navegador, así
   que las peticiones directas compiten con la fila de los alumnos. No conviene consultar Banner en las ventanas de
   inscripción.
8. **Dynatrace OneAgent monitorea el servidor full-stack**, con un agente RUM 1.349 inyectado y `disableUserTracking`.
   Cualquier tráfico del planificador queda trazado. El GA de Ellucian (`UA-75215910-1`) ya está muerto.
9. **Hay rutas nuevas para documentar:**
   - `term/termSelection?mode=courseSearch` (catálogo de cursos),
   - `about/data` (versión),
   - `userPreference/locales` y `saveLocale` (idioma de la sesión, que a su vez fija el formato de fechas),
   - `#getCourseCatalogDetails`,
   - source maps públicos sin `sourcesContent`.
10. **La sesión dura 30 min de inactividad en el servidor.** El navegador avisa a los 28,5 min y cierra 60 s después.
    Las AJAX se cortan a los 310 s por `transactionTimeout=300`.

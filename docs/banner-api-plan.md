# Plan: explorar y documentar la API de Banner (registration9.uc.cl)

Objetivo: una referencia completa de los endpoints públicos de Banner 9 Student Registration SSB que usa la UC
(`https://registration9.uc.cl/StudentRegistrationSsb/ssb`): qué hacen, parámetros, estado de sesión que exigen,
forma de la respuesta, límites y rarezas. La idea es que sirva para el planner y para cualquier script futuro.

## Reglas (no cambian durante la exploración)

- **Solo el lado anónimo** (búsqueda de cursos y catálogo, lo mismo que ve cualquiera sin iniciar sesión).
  Nada de login, datos de alumnos, inscripción, carrito ni acciones que cambien algo. Los endpoints que piden
  login se documentan solo por nombre (sacados del JavaScript de Banner), sin llamarlos.
- **Tráfico suave**: máximo 1 petición por segundo, con pausa y reintento con espera creciente ante errores.
  Total estimado: unos pocos cientos de peticiones repartidas en 30–60 minutos.
- **Sin forzar nada**: no se prueban rutas a ciegas en masa, no se evita ninguna protección. Si aparece
  captcha, bloqueo o respuestas de un firewall, paro y te aviso.
- **Descubrimiento desde la propia interfaz de Banner**: las rutas salen del HTML y JavaScript que el sitio
  entrega al navegador, y del tráfico de red al usarlo como un alumno normal.
- Nada se sube a GitHub sin tu aprobación.

## Punto de partida: lo que ya usa el proyecto (15 endpoints)

| Grupo | Endpoints |
|---|---|
| Sesión y semestre | `term/termSelection`, `term/search`, `classSearch/classSearch`, `classSearch/resetDataForm`, `classSearch/getTerms` |
| Búsqueda | `searchResults/searchResults` |
| Autocompletar filtros | `classSearch/get_subject`, `get_instructor`, `get_subjectcoursecombo`, `get_attribute` (vía `getFilterOptions`) y otros `classSearch/get_*` |
| Detalle de sección | `searchResults/getSectionPrerequisites`, `getCourseDescription`, `getSyllabus` |

## Fases

### Fase 1. Descubrimiento (sin tocar todavía cada endpoint a fondo)
1. Descargar la página de búsqueda de clases y sus archivos JavaScript tal como los pide un navegador.
   Extraer todas las rutas (`classSearch/…`, `searchResults/…`, `courseSearch/…`, `term/…`, etc.) y los nombres
   de parámetros que aparecen.
2. Usar Banner en el navegador integrado como un alumno: elegir semestre, buscar, abrir cada pestaña del detalle
   de una sección (Detalles, Descripción, Restricciones, Profesores/horario, Cupos/lista de espera, Correquisitos,
   Prerrequisitos, Secciones vinculadas, Listas cruzadas, Atributos, Costos, Libros, Programa) y la búsqueda de
   catálogo. Registrar cada petición de red.
3. Cruzar ambas listas en un inventario: ruta, método, quién la llama, si requiere login.

### Fase 2. Caracterizar cada endpoint público
Para cada uno, con un script reproducible (`planner/scripts/probeBanner.mjs`):
- Método, parámetros obligatorios y opcionales, valores aceptados (p. ej. columnas de orden, filtros `txt_*`).
- Estado de sesión que necesita: cookie `JSESSIONID`, semestre elegido en el servidor, `uniqueSessionId`,
  si hace falta `resetDataForm` antes, y qué pasa cuando la sesión expira.
- Forma de la respuesta: JSON o fragmento HTML, campos con su tipo, nulos frecuentes, entidades HTML.
- Paginación: tamaño máximo real de página, comportamiento del offset, `totalCount`.
- Encabezados relevantes (caché, tipo de contenido) y códigos de error.

### Fase 3. Casos límite y diferencias entre semestres
- Hasta qué año hay datos y qué cambia en semestres "View Only" (ayudantes como profesores, cupos, etc.).
- Secciones sin horario, evaluaciones con fecha, cursos con requisitos mal formados, nombres con tildes.
- Comparar la misma sección en Banner y en Buscacursos donde aplique (solo lectura de lo ya descargado).

### Fase 4. Documentación
- `docs/banner-api.md`: introducción (flujo de sesión), luego una ficha por endpoint con propósito, petición de
  ejemplo, respuesta de ejemplo recortada, campos, errores y notas. Al final, una lista de endpoints que piden
  login (solo nombre y para qué parecen servir).
- `docs/banner-openapi.yaml`: la misma información en OpenAPI 3.1, para poder generar clientes o probar.
- `docs/banner-samples/`: respuestas reales pequeñas, una por endpoint.
- Notas para el proyecto: endpoints que podrían reemplazar pasos actuales o añadir datos nuevos al planner.

## Entregables y revisión
Te muestro la documentación en local (archivo y, si quieres, una página publicada privada) antes de cualquier
commit.

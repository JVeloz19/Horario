# Planificador de horario UC (2027-1)

Página única (`index.html` + `data.json`) para armar tu horario sin iniciar sesión en Banner.

- Búsqueda de ramos con filtros (campus, formato, área FG, días, módulos, choques, vacantes).
- Mi horario: grilla semanal, choques (también topes solo de ayudantía), horas bloqueadas, varios planes (A, B, …).
- Cambiar de sección: las alternativas se ven punteadas en la grilla; en el celular, en una hoja inferior con mini grilla.
- Cadena de requisitos: grafo hacia atrás desde un ramo, con correquisitos al mismo nivel y ramos que ya no se dictan.
- Exportar: copiar NRCs, .ics, .png, enlace para compartir, HTML portable.

## Uso

Sirve la carpeta con cualquier servidor estático (la página hace `fetch('data.json')`):

```sh
cd planner && python3 -m http.server 8000
```

O genera un solo HTML con los datos incluidos:

```sh
node planner/scripts/buildPortable.cjs   # escribe planner/horario-uc-2027-1.html
```

## Actualizar los datos

Los scripts usan la sesión anónima de `backend/ucClient.js` (Node 18+). Desde la raíz del repo:

```sh
node planner/scripts/dumpRaw.mjs 202720 planner/data.json      # secciones del semestre
node planner/scripts/addAreas.mjs planner/data.json            # áreas de formación general
node planner/scripts/addNames.mjs planner/data.json            # nombres completos
node planner/scripts/addDesc.mjs planner/data.json             # descripciones
node planner/scripts/addReq.mjs planner/data.json              # requisitos
node planner/scripts/fixReq.mjs planner/data.json
node planner/scripts/addCoreq.mjs planner/data.json            # correquisitos (marca "~")
node planner/scripts/addHistory.mjs planner/data.json          # último semestre dictado de cada requisito
node planner/scripts/addReqNames.mjs planner/data.json
node planner/scripts/addCatalogNames.mjs planner/data.json     # nombres desde catalogo.uc.cl (lento, con pausa)
```

`rawreq.mjs` y `evals.mjs` son herramientas de inspección (requisitos en bruto y fechas de evaluaciones).

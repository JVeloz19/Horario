# Horario

Planificador de horarios UC. Lo principal está en [`planner/`](planner/README.md): una página que funciona sola, con los datos de Banner del semestre, requisitos y exportación.

El resto del repo (backend, frontend, deploy) viene del proyecto original uchiddenhorario y se mantiene como referencia; los scripts de datos usan `backend/ucClient.js`.

## Proyecto original (uchiddenhorario)

Buscador de ramos y horarios para la plataforma de inscripción UC/Banner. El backend crea sesiones anónimas de búsqueda contra Banner, mantiene las cookies solo en memoria y entrega al frontend un token opaco temporal. No recibe credenciales UC, no toca CAS y no persiste cookies.

## Features

- Sesión anónima de búsqueda para consultar Banner sin credenciales.
- Búsqueda por código de ramo y filtros avanzados: profesor, campus, escuela, formato de curso, área, días, horario y vacantes.
- Mi Horario: grilla visual, colores por curso y detección de conflictos.

## Architecture

```text
uchiddenhorario/
├── backend/     # Express proxy to UC Banner with anonymous search sessions
├── frontend/    # React + Vite frontend
└── deploy/      # nginx and container entrypoint config
```

The Docker image is single-container: nginx serves the built frontend and proxies `/api` to the backend Node process on `127.0.0.1:8787`.

## Package Manager

This repo standardizes on **npm**. Use the committed `package-lock.json` files as the source of truth. Do not add `pnpm-lock.yaml`.

## Local Development

Start the backend:

```bash
cd backend
npm install
cp .env.example .env
npm run dev
```

Start the frontend in another terminal:

```bash
cd frontend
npm install
npm run dev
```

Open `http://localhost:5173`. If Vite picks another localhost port, the backend allows localhost origins in development.

## Docker

Build and run locally:

```bash
docker build -t uchiddenhorario .
docker run --rm -p 8080:80 \
  -e NODE_ENV=production \
  -e CORS_ORIGIN=http://localhost:8080,http://127.0.0.1:8080 \
  uchiddenhorario
```

Open `http://localhost:8080`. The API is same-origin under `/api`, so no `VITE_API_BASE` is needed for the normal Docker setup.

## Docker Compose

The included `docker-compose.yml` uses the image produced by the manual GitHub Actions workflow and defaults CORS to both `localhost` and `127.0.0.1` on port `8080`:

```yaml
services:
  uchiddenhorario:
    image: ghcr.io/jveloz19/uchiddenhorario:latest
    ports:
      - "8080:80"
    environment:
      NODE_ENV: production
      CORS_ORIGIN: http://localhost:8080,http://127.0.0.1:8080
```

For local testing with the published image:

```bash
docker compose up -d
```

If you want to open the app from a LAN IP or a public domain, append that exact origin to `CORS_ORIGIN`, separated by commas. Example:

```yaml
environment:
  NODE_ENV: production
  CORS_ORIGIN: http://localhost:8080,http://127.0.0.1:8080
```

The backend only allows the exact origins you list, so the browser URL and `CORS_ORIGIN` must match.

If the GHCR package is private, log in on the server before pulling:

```bash
docker login ghcr.io
docker compose pull
docker compose up -d
```

The GitHub token used for `docker login` needs `read:packages` for private images. Public images do not require server login.

## Publishing The Docker Image

Docker images are published manually through GitHub Actions:

1. Go to the repository on GitHub.
2. Open **Actions**.
3. Select **Build Docker Image**.
4. Click **Run workflow**.

The workflow is intentionally manual-only and does not run on every merge to `main`. It pushes:

- `ghcr.io/jveloz19/uchiddenhorario:latest`
- `ghcr.io/jveloz19/uchiddenhorario:<git-sha>`

## Production Environment

Useful environment variables:

```bash
NODE_ENV=production
CORS_ORIGIN=http://localhost:8080,http://127.0.0.1:8080,https://horario.tudominio.cl
SESSION_TTL_MS=3600000
MAX_SESSIONS=500
MAX_SESSIONS_PER_IP=5
SESSION_RATE_LIMIT_WINDOW_MS=600000
SESSION_RATE_LIMIT_MAX=10
API_RATE_LIMIT_WINDOW_MS=60000
API_RATE_LIMIT_MAX=60
UC_REQUEST_TIMEOUT_MS=15000
TRUST_PROXY=loopback,linklocal,uniquelocal
```

If another reverse proxy sits in front of the container, forward `Host`, `X-Forwarded-For` and `X-Forwarded-Proto`. The backend uses forwarded IP information for per-client rate limits when the proxy is trusted.


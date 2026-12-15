# Lijn 60

Delay tracker and Dutch public "shame board" dashboard for **Arriva Limburg Lijn 60** (Echt Station ↔ Maria Hoop).

It polls Dutch public transit GTFS static schedules and GTFS-RT real-time trip updates from OVapi, stores observed per-stop delays in SQLite, and presents daily and stop-level punctuality in a web dashboard.

## Architecture

- **`backend/`** — Python 3.12 / FastAPI service with SQLite persistence (`lijn60.db`) and a background OVapi GTFS static + GTFS-RT (`tripUpdates.pb`) poller.
- **`frontend/`** — React + Vite + Tailwind CSS dashboard served in dev mode with Vite proxy or built for production.

## Quick Start (Docker Compose)

Start both services with live reload:

```bash
docker compose up --build
```

- **Frontend dashboard:** http://localhost:5173
- **Backend API:** http://localhost:8000 (OpenAPI docs at http://localhost:8000/docs)

SQLite data is persisted in the `lijn60_data` Docker volume mounted at `/data`.

## API Endpoints

| Method | Path | Description |
| --- | --- | --- |
| `GET` | `/days` | List service days (`YYYY-MM-DD`, `Europe/Amsterdam`) with trip summaries and key stop delays (`start`, `haverterstraat`, `marisheem`, `end`). |
| `GET` | `/days/{date}` | Full stop-by-stop delay breakdown for all trips on a given `YYYY-MM-DD` service date. |

## Environment Variables

Optional `.env` or `backend/.env` files are loaded by `docker-compose.yml` when present.

### Backend (`LIJN60_*`)

| Variable | Default | Description |
| --- | --- | --- |
| `LIJN60_DB_PATH` | `data/lijn60.db` (`/data/lijn60.db` in Docker) | Path to the SQLite database file. |
| `LIJN60_CORS_ORIGINS` | `*` | Comma-separated allowed CORS origins, or `*`. |
| `LIJN60_GTFS_STATIC_URL` | `https://gtfs.ovapi.nl/nl/gtfs-nl.zip` | GTFS static feed URL. |
| `LIJN60_GTFS_RT_URL` | `https://gtfs.ovapi.nl/nl/tripUpdates.pb` | GTFS-RT `TripUpdate` feed URL. |
| `LIJN60_USER_AGENT` | `lijn60-tracker/0.1.0 (+https://60.knijn.one; https://github.com/EmmaKnijn/lijn60)` | `User-Agent` header sent to OVapi. |
| `LIJN60_RT_POLL_INTERVAL_S` | `120` | Real-time feed polling interval in seconds. |
| `LIJN60_STATIC_REFRESH_INTERVAL_S` | `21600` | Static schedule refresh interval in seconds. |
| `LIJN60_ENABLE_POLLER` | `true` | Set to `false` to disable background polling (read-only API). |
| `LIJN60_LOG_LEVEL` | `INFO` | Logging level. |

### Frontend

| Variable | Default | Description |
| --- | --- | --- |
| `VITE_PROXY_TARGET` | `http://backend:8000` (in Compose) | Backend URL used by the Vite dev server proxy. |

## CI/CD

The GitHub Actions workflow in [`.github/workflows/docker.yml`](.github/workflows/docker.yml) runs on pushes to `main`, `v*` tags, pull requests targeting `main`, and manual dispatches:

1. **`test-backend`** — Installs dependencies with `uv` (`uv sync`) and runs `uv run pytest` in `backend/`.
2. **`test-frontend`** — Sets up Node.js 22, installs dependencies (`npm ci` / `npm install`), and runs `npm test` and `npm run build` in `frontend/`.
3. **`build-images`** — Runs after both test jobs pass, building the `backend` and `frontend` (`target: prod`) images with Docker Buildx and GitHub Actions caching, and pushing to GitHub Container Registry (`ghcr.io`) on non-pull-request events.

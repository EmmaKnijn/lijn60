# Lijn 60 Backend

FastAPI backend for tracking GTFS-RT delays on Arriva Limburg Lijn 60 (Echt Station – Maria Hoop).

## Running locally

```bash
uv sync
uv run uvicorn lijn60.main:app --reload
```

## Running tests

```bash
uv run pytest
```

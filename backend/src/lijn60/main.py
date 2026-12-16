from __future__ import annotations

import logging
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from datetime import date as date_type

from fastapi import FastAPI, HTTPException, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import HTMLResponse, Response

from .config import Settings
from .db import Database
from .models import DayDetailResponse, DaysResponse
from .og import (
    PeriodSpec,
    compute_og_stats,
    parse_period_spec,
    render_embed_html,
    render_og_image,
)
from .service import Poller, get_day_detail_response, get_days_response


def _validate_iso_date(value: str, field_name: str) -> str:
    if len(value) != 10:
        raise HTTPException(
            status_code=422,
            detail=f"Invalid {field_name} '{value}': expected YYYY-MM-DD",
        )
    try:
        date_type.fromisoformat(value)
    except ValueError as exc:
        raise HTTPException(
            status_code=422,
            detail=f"Invalid {field_name} '{value}': expected YYYY-MM-DD",
        ) from exc
    return value


def _parse_period_or_422(mode: str, value: str) -> PeriodSpec:
    try:
        return parse_period_spec(mode, value)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


def _derive_public_origin(request: Request) -> str:
    proto = request.headers.get("x-forwarded-proto", "").split(",")[0].strip()
    if not proto:
        proto = request.url.scheme or "https"
    host = request.headers.get("x-forwarded-host", "").split(",")[0].strip()
    if not host:
        host = request.headers.get("host", "").strip()
    if host:
        return f"{proto}://{host}"
    return str(request.base_url).rstrip("/")


def create_app(settings: Settings | None = None) -> FastAPI:
    cfg = settings or Settings()
    logging.basicConfig(
        level=getattr(logging, cfg.log_level.upper(), logging.INFO),
        format="%(asctime)s %(levelname)s [%(name)s] %(message)s",
    )

    db = Database(cfg.db_path)

    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        poller: Poller | None = None
        if cfg.enable_poller:
            poller = Poller(db, cfg)
            poller.start()
        try:
            yield
        finally:
            if poller is not None:
                await poller.stop()

    app = FastAPI(
        title="Lijn 60 Delay Tracker API",
        version="0.1.0",
        lifespan=lifespan,
    )
    app.state.settings = cfg
    app.state.db = db

    app.add_middleware(
        CORSMiddleware,
        allow_origins=cfg.cors_origin_list,
        allow_credentials=False,
        allow_methods=["GET", "OPTIONS"],
        allow_headers=["*"],
    )

    @app.get("/health")
    def health() -> dict[str, str]:
        return {"status": "ok"}

    @app.get("/days", response_model=DaysResponse)
    def list_days(
        date_from: str | None = Query(default=None, alias="from"),
        date_to: str | None = Query(default=None, alias="to"),
    ) -> DaysResponse:
        if date_from is not None:
            _validate_iso_date(date_from, "from")
        if date_to is not None:
            _validate_iso_date(date_to, "to")
        if date_from is not None and date_to is not None and date_from > date_to:
            raise HTTPException(
                status_code=422,
                detail="'from' date must be less than or equal to 'to' date",
            )
        return get_days_response(db, cfg, date_from=date_from, date_to=date_to)

    @app.get("/days/{date}", response_model=DayDetailResponse)
    def get_day_detail(date: str) -> DayDetailResponse:
        _validate_iso_date(date, "date")
        detail = get_day_detail_response(db, date)
        if detail is None:
            raise HTTPException(
                status_code=404,
                detail=f"No trip data available for date {date}",
            )
        return detail

    @app.get("/og/{mode}/{value}.png")
    def get_og_image(mode: str, value: str) -> Response:
        spec = _parse_period_or_422(mode, value)
        days_resp = get_days_response(
            db, cfg, date_from=spec.date_from, date_to=spec.date_to
        )
        stats = compute_og_stats(days_resp)
        png_bytes = render_og_image(spec, stats)
        return Response(
            content=png_bytes,
            media_type="image/png",
            headers={"Cache-Control": "public, max-age=120"},
        )

    @app.get("/embed/{mode}/{value}", response_class=HTMLResponse)
    def get_embed_page(mode: str, value: str, request: Request) -> HTMLResponse:
        spec = _parse_period_or_422(mode, value)
        days_resp = get_days_response(
            db, cfg, date_from=spec.date_from, date_to=spec.date_to
        )
        stats = compute_og_stats(days_resp)
        origin = _derive_public_origin(request)
        html_body = render_embed_html(spec, stats, origin)
        return HTMLResponse(
            content=html_body,
            headers={"Cache-Control": "public, max-age=120"},
        )

    return app


app = create_app()

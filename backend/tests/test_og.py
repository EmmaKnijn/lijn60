from __future__ import annotations

import io
from datetime import datetime
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from PIL import Image

from lijn60.config import AMSTERDAM_TZ, Settings
from lijn60.db import Database, TripRow, TripStopRow
from lijn60.main import create_app
from lijn60.models import DaysResponse, DaySummary, KeyStopsSummary, StopDelay, TripSummary
from lijn60.og import compute_og_stats, parse_period_spec


def _ts(year: int, month: int, day: int, hour: int, minute: int) -> int:
    return int(datetime(year, month, day, hour, minute, 0, tzinfo=AMSTERDAM_TZ).timestamp())


def _create_test_client(tmp_path: Path) -> tuple[TestClient, Database]:
    settings = Settings(
        db_path=tmp_path / "og_test.db",
        enable_poller=False,
    )
    app = create_app(settings)
    client = TestClient(app)
    return client, app.state.db


def _seed_december_trips(db: Database) -> None:
    trips = [
        TripRow(
            service_date="2026-12-15",
            trip_id="T_ON_TIME",
            route_id="R60",
            direction_id=0,
            headsign="Maria Hoop",
            scheduled_start_ts=_ts(2026, 12, 15, 8, 0),
            scheduled_end_ts=_ts(2026, 12, 15, 8, 15),
        ),
        TripRow(
            service_date="2026-12-15",
            trip_id="T_LATE",
            route_id="R60",
            direction_id=1,
            headsign="Echt Station",
            scheduled_start_ts=_ts(2026, 12, 15, 9, 0),
            scheduled_end_ts=_ts(2026, 12, 15, 9, 15),
        ),
        TripRow(
            service_date="2026-12-16",
            trip_id="T_EARLY",
            route_id="R60",
            direction_id=0,
            headsign="Maria Hoop",
            scheduled_start_ts=_ts(2026, 12, 16, 10, 0),
            scheduled_end_ts=_ts(2026, 12, 16, 10, 15),
        ),
    ]
    stops = [
        TripStopRow(
            "2026-12-15",
            "T_ON_TIME",
            1,
            "S1",
            "Echt, Station",
            _ts(2026, 12, 15, 8, 0),
            _ts(2026, 12, 15, 8, 0),
        ),
        TripStopRow(
            "2026-12-15",
            "T_ON_TIME",
            2,
            "S4",
            "Maria Hoop, Kerk",
            _ts(2026, 12, 15, 8, 15),
            _ts(2026, 12, 15, 8, 15),
        ),
        TripStopRow(
            "2026-12-15",
            "T_LATE",
            1,
            "S4",
            "Maria Hoop, Kerk",
            _ts(2026, 12, 15, 9, 0),
            _ts(2026, 12, 15, 9, 0),
        ),
        TripStopRow(
            "2026-12-15",
            "T_LATE",
            2,
            "S2",
            "Echt, Haverterstraat",
            _ts(2026, 12, 15, 9, 8),
            _ts(2026, 12, 15, 9, 8),
        ),
        TripStopRow(
            "2026-12-16",
            "T_EARLY",
            1,
            "S1",
            "Echt, Station",
            _ts(2026, 12, 16, 10, 0),
            _ts(2026, 12, 16, 10, 0),
        ),
        TripStopRow(
            "2026-12-16",
            "T_EARLY",
            2,
            "S3",
            "Maria Hoop, Marisheem",
            _ts(2026, 12, 16, 10, 12),
            _ts(2026, 12, 16, 10, 12),
        ),
    ]
    db.upsert_scheduled_trips(trips, stops)
    db.apply_rt_updates(
        trip_updates=[
            (0, 1, _ts(2026, 12, 15, 8, 15), "2026-12-15", "T_ON_TIME"),
            (0, 1, _ts(2026, 12, 15, 9, 15), "2026-12-15", "T_LATE"),
            (0, 1, _ts(2026, 12, 16, 10, 15), "2026-12-16", "T_EARLY"),
        ],
        stop_updates=[
            (30, 0, _ts(2026, 12, 15, 8, 1), "2026-12-15", "T_ON_TIME", 1),
            (60, 0, _ts(2026, 12, 15, 8, 16), "2026-12-15", "T_ON_TIME", 2),
            (120, 0, _ts(2026, 12, 15, 9, 2), "2026-12-15", "T_LATE", 1),
            (420, 0, _ts(2026, 12, 15, 9, 15), "2026-12-15", "T_LATE", 2),
            (-120, 0, _ts(2026, 12, 16, 9, 58), "2026-12-16", "T_EARLY", 1),
            (-30, 0, _ts(2026, 12, 16, 10, 12), "2026-12-16", "T_EARLY", 2),
        ],
    )


def test_parse_period_spec_valid() -> None:
    dag = parse_period_spec("dag", "2026-12-16")
    assert dag.mode == "dag"
    assert dag.value == "2026-12-16"
    assert dag.date_from == "2026-12-16"
    assert dag.date_to == "2026-12-16"
    assert dag.label == "Woensdag 16 december 2026"

    week_plain = parse_period_spec("week", "2026-51")
    assert week_plain.mode == "week"
    assert week_plain.value == "2026-51"
    assert week_plain.date_from == "2026-12-14"
    assert week_plain.date_to == "2026-12-20"
    assert week_plain.label == "Week 51 \u00b7 14\u201320 dec 2026"

    week_iso = parse_period_spec("week", "2026-W51")
    assert week_iso == week_plain

    maand = parse_period_spec("maand", "2026-12")
    assert maand.mode == "maand"
    assert maand.value == "2026-12"
    assert maand.date_from == "2026-12-01"
    assert maand.date_to == "2026-12-31"
    assert maand.label == "December 2026"


@pytest.mark.parametrize(
    ("mode", "value"),
    [
        ("jaar", "2026"),
        ("dag", "2026-13-01"),
        ("dag", "20261216"),
        ("week", "2026-00"),
        ("week", "2026-54"),
        ("week", "2026-W99"),
        ("week", "not-a-week"),
        ("maand", "2026-00"),
        ("maand", "2026-13"),
        ("maand", "2026-12-01"),
    ],
)
def test_parse_period_spec_invalid(mode: str, value: str) -> None:
    with pytest.raises(ValueError):
        parse_period_spec(mode, value)


def test_compute_og_stats_dutch_ov_rules() -> None:
    empty_ks = KeyStopsSummary(start=None, haverterstraat=None, marisheem=None, end=None)
    stop_early = StopDelay(
        stop_id="S1",
        stop_name="Echt, Station",
        stop_sequence=1,
        scheduled_time="2026-12-15T08:00:00+01:00",
        delay_s=-120,
    )
    stop_on_time = StopDelay(
        stop_id="S2",
        stop_name="Echt, Haverterstraat",
        stop_sequence=2,
        scheduled_time="2026-12-15T08:05:00+01:00",
        delay_s=90,
    )
    stop_late = StopDelay(
        stop_id="S3",
        stop_name="Maria Hoop, Marisheem",
        stop_sequence=3,
        scheduled_time="2026-12-15T09:10:00+01:00",
        delay_s=400,
    )

    resp = DaysResponse(
        days=[
            DaySummary(
                date="2026-12-15",
                trips=[
                    TripSummary(
                        trip_id="T1",
                        direction_id=0,
                        headsign="Maria Hoop",
                        scheduled_start="2026-12-15T08:00:00+01:00",
                        scheduled_end="2026-12-15T08:15:00+01:00",
                        status="observed",
                        key_stops=KeyStopsSummary(
                            start=stop_on_time,
                            haverterstraat=None,
                            marisheem=None,
                            end=None,
                        ),
                        earliest_stop=stop_early,
                        latest_stop=stop_on_time,
                    ),
                    TripSummary(
                        trip_id="T2",
                        direction_id=1,
                        headsign="Echt Station",
                        scheduled_start="2026-12-15T09:00:00+01:00",
                        scheduled_end="2026-12-15T09:15:00+01:00",
                        status="observed",
                        key_stops=empty_ks,
                        earliest_stop=stop_on_time,
                        latest_stop=stop_late,
                    ),
                    TripSummary(
                        trip_id="T3",
                        direction_id=0,
                        headsign="Maria Hoop",
                        scheduled_start="2026-12-15T10:00:00+01:00",
                        scheduled_end="2026-12-15T10:15:00+01:00",
                        status="scheduled",
                        key_stops=empty_ks,
                    ),
                    TripSummary(
                        trip_id="T4",
                        direction_id=0,
                        headsign="Maria Hoop",
                        scheduled_start="2026-12-15T11:00:00+01:00",
                        scheduled_end="2026-12-15T11:15:00+01:00",
                        status="no_data",
                        key_stops=empty_ks,
                    ),
                ],
            )
        ]
    )

    stats = compute_og_stats(resp)
    # T1 is early (-120 beats +90 because violation 60 > 0), T2 is late (+400), T3/T4 excluded
    assert stats.total_evaluated == 2
    assert stats.early_count == 1
    assert stats.late_count == 1
    assert stats.on_time_count == 0
    assert stats.scheduled_count == 1
    assert stats.no_data_count == 1
    assert stats.on_time_pct == 0.0
    assert stats.verdict_label == "Loop maar alvast"
    assert stats.worst_trip is not None
    assert stats.worst_trip.delay_s == 400
    assert stats.worst_trip.stop_name == "Maria Hoop, Marisheem"


@pytest.mark.parametrize(
    "path",
    [
        "/og/dag/2026-12-15.png",
        "/og/week/2026-51.png",
        "/og/maand/2026-12.png",
    ],
)
def test_og_png_endpoints(tmp_path: Path, path: str) -> None:
    client, db = _create_test_client(tmp_path)
    _seed_december_trips(db)

    resp = client.get(path)
    assert resp.status_code == 200
    assert resp.headers["content-type"] == "image/png"
    assert "max-age=120" in resp.headers.get("cache-control", "")
    assert resp.content.startswith(b"\x89PNG\r\n\x1a\n")

    with Image.open(io.BytesIO(resp.content)) as img:
        assert img.format == "PNG"
        assert img.size == (1200, 630)


def test_og_png_empty_period_and_invalid(tmp_path: Path) -> None:
    client, _ = _create_test_client(tmp_path)

    resp_empty = client.get("/og/dag/2026-12-15.png")
    assert resp_empty.status_code == 200
    with Image.open(io.BytesIO(resp_empty.content)) as img:
        assert img.size == (1200, 630)

    assert client.get("/og/invalid/2026-12-15.png").status_code == 422
    assert client.get("/og/dag/not-a-date.png").status_code == 422


def test_embed_html_endpoint(tmp_path: Path) -> None:
    client, db = _create_test_client(tmp_path)
    _seed_december_trips(db)

    resp = client.get(
        "/embed/week/2026-51",
        headers={
            "X-Forwarded-Proto": "https",
            "X-Forwarded-Host": "lijn60.example.nl",
        },
    )
    assert resp.status_code == 200
    assert resp.headers["content-type"].startswith("text/html")
    assert "max-age=120" in resp.headers.get("cache-control", "")

    body = resp.text
    assert 'property="og:title"' in body
    assert 'property="og:description"' in body
    assert 'property="og:url" content="https://lijn60.example.nl/week/2026-51"' in body
    assert 'property="og:image" content="https://lijn60.example.nl/api/og/week/2026-51.png"' in body
    assert 'property="og:image:width" content="1200"' in body
    assert 'property="og:image:height" content="630"' in body
    assert 'name="twitter:card" content="summary_large_image"' in body
    assert 'name="twitter:image" content="https://lijn60.example.nl/api/og/week/2026-51.png"' in body

    # Canonicalizes YYYY-Www to YYYY-ww
    resp_iso = client.get("/embed/week/2026-W51")
    assert resp_iso.status_code == 200
    assert "/api/og/week/2026-51.png" in resp_iso.text

    # Invalid period returns 422
    assert client.get("/embed/maand/2026-99").status_code == 422

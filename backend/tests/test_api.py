from __future__ import annotations

from datetime import datetime
from pathlib import Path

from fastapi.testclient import TestClient

from lijn60.config import AMSTERDAM_TZ, Settings
from lijn60.db import Database, TripRow, TripStopRow
from lijn60.main import create_app
from lijn60.service import compute_trip_status


def _ts(day: int, hour: int, minute: int) -> int:
    return int(datetime(2026, 3, day, hour, minute, 0, tzinfo=AMSTERDAM_TZ).timestamp())


def _create_test_client(tmp_path: Path) -> tuple[TestClient, Database]:
    settings = Settings(
        db_path=tmp_path / "api_test.db",
        enable_poller=False,
    )
    app = create_app(settings)
    client = TestClient(app)
    return client, app.state.db


def test_compute_trip_status_all_states() -> None:
    start = 1000
    end = 2000
    assert (
        compute_trip_status(
            is_canceled=True,
            has_rt_data=True,
            scheduled_start_ts=start,
            scheduled_end_ts=end,
            now_ts=500,
        )
        == "canceled"
    )
    assert (
        compute_trip_status(
            is_canceled=False,
            has_rt_data=False,
            scheduled_start_ts=start,
            scheduled_end_ts=end,
            now_ts=999,
        )
        == "scheduled"
    )
    assert (
        compute_trip_status(
            is_canceled=False,
            has_rt_data=False,
            scheduled_start_ts=start,
            scheduled_end_ts=end,
            now_ts=1500,
        )
        == "in_progress"
    )
    assert (
        compute_trip_status(
            is_canceled=False,
            has_rt_data=True,
            scheduled_start_ts=start,
            scheduled_end_ts=end,
            now_ts=2001,
        )
        == "observed"
    )
    assert (
        compute_trip_status(
            is_canceled=False,
            has_rt_data=False,
            scheduled_start_ts=start,
            scheduled_end_ts=end,
            now_ts=2001,
        )
        == "no_data"
    )


def test_api_days_and_day_detail(tmp_path: Path) -> None:
    client, db = _create_test_client(tmp_path)

    # Health check & empty DB
    assert client.get("/health").status_code == 200
    resp_empty = client.get("/days")
    assert resp_empty.status_code == 200
    assert resp_empty.json() == {"days": []}

    # Seed two days
    trips = [
        TripRow(
            service_date="2026-03-23",
            trip_id="T_PAST",
            route_id="R60",
            direction_id=0,
            headsign="Maria Hoop",
            scheduled_start_ts=_ts(23, 8, 0),
            scheduled_end_ts=_ts(23, 8, 15),
        ),
        TripRow(
            service_date="2026-03-24",
            trip_id="T_OBS",
            route_id="R60",
            direction_id=0,
            headsign="Maria Hoop",
            scheduled_start_ts=_ts(24, 8, 0),
            scheduled_end_ts=_ts(24, 8, 15),
        ),
    ]
    stops = [
        TripStopRow("2026-03-23", "T_PAST", 1, "S1", "Echt, Station", _ts(23, 8, 0), _ts(23, 8, 0)),
        TripStopRow("2026-03-23", "T_PAST", 2, "S4", "Maria Hoop, Kerk", _ts(23, 8, 15), _ts(23, 8, 15)),
        TripStopRow("2026-03-24", "T_OBS", 1, "S1", "Echt, Station", _ts(24, 8, 0), _ts(24, 8, 0)),
        TripStopRow("2026-03-24", "T_OBS", 2, "S2", "Echt, Haverterstraat", _ts(24, 8, 5), _ts(24, 8, 5)),
        TripStopRow("2026-03-24", "T_OBS", 3, "S3", "Maria Hoop, Marisheem", _ts(24, 8, 12), _ts(24, 8, 12)),
        TripStopRow("2026-03-24", "T_OBS", 4, "S4", "Maria Hoop, Kerk", _ts(24, 8, 15), _ts(24, 8, 15)),
    ]
    db.upsert_scheduled_trips(trips, stops)
    db.apply_rt_updates(
        trip_updates=[(0, 1, _ts(24, 8, 15), "2026-03-24", "T_OBS")],
        stop_updates=[
            (60, 0, _ts(24, 8, 1), "2026-03-24", "T_OBS", 1),
            (120, 0, _ts(24, 8, 6), "2026-03-24", "T_OBS", 2),
            (180, 1, _ts(24, 8, 13), "2026-03-24", "T_OBS", 3),
            (240, 0, _ts(24, 8, 16), "2026-03-24", "T_OBS", 4),
        ],
    )

    # GET /days with date range filter
    resp = client.get("/days", params={"from": "2026-03-24", "to": "2026-03-24"})
    assert resp.status_code == 200
    body = resp.json()
    assert len(body["days"]) == 1
    day = body["days"][0]
    assert day["date"] == "2026-03-24"
    assert len(day["trips"]) == 1
    trip = day["trips"][0]
    assert trip["trip_id"] == "T_OBS"
    assert trip["key_stops"]["start"]["stop_id"] == "S1"
    assert trip["key_stops"]["start"]["delay_s"] == 60
    assert trip["key_stops"]["haverterstraat"]["stop_id"] == "S2"
    assert trip["key_stops"]["haverterstraat"]["delay_s"] == 120
    assert trip["key_stops"]["marisheem"]["stop_id"] == "S3"
    assert trip["key_stops"]["marisheem"]["delay_s"] == 180
    assert trip["key_stops"]["marisheem"]["skipped"] is True
    assert trip["key_stops"]["end"]["stop_id"] == "S4"
    assert trip["key_stops"]["end"]["delay_s"] == 240

    # GET /days/{date}
    detail_resp = client.get("/days/2026-03-24")
    assert detail_resp.status_code == 200
    detail = detail_resp.json()
    assert detail["date"] == "2026-03-24"
    assert len(detail["trips"][0]["stops"]) == 4
    assert [s["stop_sequence"] for s in detail["trips"][0]["stops"]] == [1, 2, 3, 4]

    # 404 for unknown date
    assert client.get("/days/2026-03-30").status_code == 404

    # 422 for invalid date formats or inverted range
    assert client.get("/days/not-a-date").status_code == 422
    assert client.get("/days", params={"from": "20260324"}).status_code == 422
    assert (
        client.get("/days", params={"from": "2026-03-25", "to": "2026-03-24"}).status_code
        == 422
    )

from __future__ import annotations

import httpx
import zipfile
from datetime import date, datetime
from pathlib import Path

from lijn60.config import AMSTERDAM_TZ, Settings
from lijn60.db import Database
from lijn60.gtfs_static import (
    META_ETAG,
    parse_gtfs_zip_for_dates,
    service_day_origin_ts,
    sync_static_gtfs,
    target_service_dates,
)


def _write_gtfs_zip(path: Path, files: dict[str, str]) -> Path:
    with zipfile.ZipFile(path, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        for name, content in files.items():
            zf.writestr(name, content)
    return path


def _sample_gtfs_files() -> dict[str, str]:
    return {
        "agency.txt": (
            "\ufeffagency_id,agency_name,agency_url,agency_timezone\n"
            "ARR,Arriva,https://www.arriva.nl,Europe/Amsterdam\n"
            "CXX,Connexxion,https://www.connexxion.nl,Europe/Amsterdam\n"
        ),
        "routes.txt": (
            "route_id,agency_id,route_short_name,route_long_name,route_type\n"
            "R_L60,ARR,60,Echt - Maria Hoop,3\n"
            "R_OTHER60,ARR,60,Leeuwarden - Dokkum,3\n"
            "R_CXX60,CXX,60,Echt - Maria Hoop,3\n"
            "R_L61,ARR,61,Echt - Roermond,3\n"
        ),
        "calendar.txt": (
            "service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\n"
            "SVC_WEEK,1,1,1,1,1,0,0,20260301,20260430\n"
            "SVC_SUN,0,0,0,0,0,0,1,20260301,20260430\n"
        ),
        "calendar_dates.txt": (
            "service_id,date,exception_type\n"
            "SVC_WEEK,20260325,2\n"
            "SVC_EXTRA,20260325,1\n"
        ),
        "trips.txt": (
            "route_id,service_id,trip_id,trip_headsign,direction_id\n"
            "R_L60,SVC_WEEK,T_MORN,Maria Hoop,0\n"
            "R_L60,SVC_WEEK,T_LATE,Echt Station,1\n"
            "R_L60,SVC_EXTRA,T_EXTRA,Maria Hoop,0\n"
            "R_L60,SVC_SUN,T_DST,Maria Hoop,0\n"
            "R_OTHER60,SVC_WEEK,T_FRIES,Dokkum,0\n"
            "R_CXX60,SVC_WEEK,T_CXX,Maria Hoop,0\n"
        ),
        "stops.txt": (
            "stop_id,stop_name\n"
            'S_ECHT,"Echt, Station"\n'
            'S_HAV,"Echt, Haverterstraat"\n'
            'S_MARIS,"Maria Hoop, Marisheem"\n'
            'S_MHOOP,"Maria Hoop, Kerk"\n'
            'S_LWD,"Leeuwarden, Station"\n'
            'S_DOK,"Dokkum, Busstation"\n'
        ),
        "stop_times.txt": (
            "trip_id,arrival_time,departure_time,stop_id,stop_sequence\n"
            "T_MORN,08:00:00,08:00:00,S_ECHT,1\n"
            "T_MORN,08:05:00,08:05:00,S_HAV,2\n"
            "T_MORN,08:12:00,08:12:00,S_MARIS,3\n"
            "T_MORN,08:15:00,08:15:00,S_MHOOP,4\n"
            "T_LATE,24:30:00,24:30:00,S_MHOOP,1\n"
            "T_LATE,24:45:00,24:45:00,S_ECHT,2\n"
            "T_EXTRA,09:00:00,09:00:00,S_ECHT,1\n"
            "T_EXTRA,09:15:00,09:15:00,S_MHOOP,2\n"
            "T_DST,08:00:00,08:00:00,S_ECHT,1\n"
            "T_DST,08:15:00,08:15:00,S_MHOOP,2\n"
            "T_FRIES,08:00:00,08:00:00,S_LWD,1\n"
            "T_FRIES,08:30:00,08:30:00,S_DOK,2\n"
            "T_CXX,08:00:00,08:00:00,S_ECHT,1\n"
            "T_CXX,08:15:00,08:15:00,S_MHOOP,2\n"
        ),
    }


def test_parse_filters_to_arriva_limburg_lijn60_and_handles_calendar_exceptions(
    tmp_path: Path,
) -> None:
    zip_path = _write_gtfs_zip(tmp_path / "gtfs.zip", _sample_gtfs_files())

    # 2026-03-24 is Tuesday (SVC_WEEK active), 2026-03-25 is Wednesday (SVC_WEEK removed, SVC_EXTRA added)
    trips, stops = parse_gtfs_zip_for_dates(
        zip_path, [date(2026, 3, 24), date(2026, 3, 25)]
    )

    trip_keys = {(t.service_date, t.trip_id) for t in trips}
    assert trip_keys == {
        ("2026-03-24", "T_MORN"),
        ("2026-03-24", "T_LATE"),
        ("2026-03-25", "T_EXTRA"),
    }

    # Ensure unrelated Arriva 60 (Friesland) and Connexxion 60 are excluded
    assert all(t.route_id == "R_L60" for t in trips)

    # Check overnight GTFS >24:00:00 timestamp on 2026-03-24
    late = next(t for t in trips if t.trip_id == "T_LATE")
    start_dt = datetime.fromtimestamp(late.scheduled_start_ts, tz=AMSTERDAM_TZ)
    end_dt = datetime.fromtimestamp(late.scheduled_end_ts, tz=AMSTERDAM_TZ)
    assert start_dt == datetime(2026, 3, 25, 0, 30, 0, tzinfo=AMSTERDAM_TZ)
    assert end_dt == datetime(2026, 3, 25, 0, 45, 0, tzinfo=AMSTERDAM_TZ)

    # Check stop count for T_MORN
    morn_stops = [s for s in stops if s.trip_id == "T_MORN"]
    assert [s.stop_id for s in morn_stops] == ["S_ECHT", "S_HAV", "S_MARIS", "S_MHOOP"]
    assert morn_stops[1].stop_name == "Echt, Haverterstraat"


def test_dst_spring_forward_noon_minus_12h_math(tmp_path: Path) -> None:
    # 2026-03-29 is Europe/Amsterdam spring-forward day (02:00 -> 03:00, CET -> CEST)
    zip_path = _write_gtfs_zip(tmp_path / "gtfs_dst.zip", _sample_gtfs_files())
    trips, _ = parse_gtfs_zip_for_dates(zip_path, [date(2026, 3, 29)])
    assert len(trips) == 1
    trip = trips[0]
    assert trip.trip_id == "T_DST"

    start_dt = datetime.fromtimestamp(trip.scheduled_start_ts, tz=AMSTERDAM_TZ)
    assert start_dt.year == 2026
    assert start_dt.month == 3
    assert start_dt.day == 29
    assert start_dt.hour == 8
    assert start_dt.minute == 0
    assert start_dt.utcoffset().total_seconds() == 7200  # CEST (+02:00)

    # Verify origin is noon minus 43200s
    noon = datetime(2026, 3, 29, 12, 0, 0, tzinfo=AMSTERDAM_TZ)
    assert service_day_origin_ts(date(2026, 3, 29)) == int(noon.timestamp()) - 43200


def test_fallback_route_matching_by_headsign(tmp_path: Path) -> None:
    files = {
        "agency.txt": "agency_id,agency_name\nARR,Arriva Limburg\n",
        "routes.txt": "route_id,agency_id,route_short_name,route_long_name\nR1,ARR,60,Lijn 60\n",
        "calendar_dates.txt": "service_id,date,exception_type\nS1,20260324,1\n",
        "trips.txt": "route_id,service_id,trip_id,trip_headsign,direction_id\nR1,S1,T1,Maria Hoop,0\n",
        "stops.txt": "stop_id,stop_name\nA,Centrum\nB,Kerk\n",
        "stop_times.txt": (
            "trip_id,arrival_time,departure_time,stop_id,stop_sequence\n"
            "T1,10:00:00,10:00:00,A,1\n"
            "T1,10:10:00,10:10:00,B,2\n"
        ),
    }
    zip_path = _write_gtfs_zip(tmp_path / "gtfs_fb.zip", files)
    trips, stops = parse_gtfs_zip_for_dates(zip_path, [date(2026, 3, 24)])
    assert len(trips) == 1
    assert len(stops) == 2


def test_target_service_dates_includes_yesterday_before_4am() -> None:
    early = datetime(2026, 3, 25, 2, 30, tzinfo=AMSTERDAM_TZ)
    assert target_service_dates(early) == [
        date(2026, 3, 24),
        date(2026, 3, 25),
        date(2026, 3, 26),
    ]

    midday = datetime(2026, 3, 25, 12, 0, tzinfo=AMSTERDAM_TZ)
    assert target_service_dates(midday) == [
        date(2026, 3, 25),
        date(2026, 3, 26),
    ]


async def test_sync_static_gtfs_conditional_etag_and_304(tmp_path: Path) -> None:
    zip_path = _write_gtfs_zip(tmp_path / "gtfs.zip", _sample_gtfs_files())
    zip_bytes = zip_path.read_bytes()
    seen_headers: list[dict[str, str]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen_headers.append(dict(request.headers))
        if request.headers.get("if-none-match") == '"v1"':
            return httpx.Response(304)
        return httpx.Response(
            200,
            content=zip_bytes,
            headers={"ETag": '"v1"', "Last-Modified": "Tue, 24 Mar 2026 05:00:00 GMT"},
        )

    db = Database(tmp_path / "sync.db")
    settings = Settings(db_path=tmp_path / "sync.db", enable_poller=False)
    target = [date(2026, 3, 24)]

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
        seeded = await sync_static_gtfs(db, settings, client=client, dates=target)
        assert seeded == 2
        assert db.get_meta(META_ETAG) == '"v1"'

        # Second call for same already-seeded date sends If-None-Match and handles 304
        seeded_again = await sync_static_gtfs(db, settings, client=client, dates=target)
        assert seeded_again == 0
        assert seen_headers[1].get("if-none-match") == '"v1"'

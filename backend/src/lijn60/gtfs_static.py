from __future__ import annotations

import asyncio
import csv
import io
import logging
import os
import tempfile
import zipfile
from collections.abc import Iterator, Sequence
from dataclasses import dataclass
from datetime import date, datetime, timedelta
from pathlib import Path

import httpx

from .config import AMSTERDAM_TZ, Settings
from .db import Database, TripRow, TripStopRow

logger = logging.getLogger(__name__)

META_ETAG = "gtfs_static_etag"
META_LAST_MODIFIED = "gtfs_static_last_modified"
META_LAST_SYNC = "gtfs_static_last_sync"

_WEEKDAY_COLS = (
    "monday",
    "tuesday",
    "wednesday",
    "thursday",
    "friday",
    "saturday",
    "sunday",
)


@dataclass(slots=True)
class _TripMeta:
    trip_id: str
    route_id: str
    service_id: str
    direction_id: int | None
    headsign: str | None


@dataclass(slots=True)
class _RawStopTime:
    stop_sequence: int
    stop_id: str
    arrival_time: str
    departure_time: str


def _iter_csv(zf: zipfile.ZipFile, filename: str) -> Iterator[dict[str, str]]:
    try:
        info = zf.getinfo(filename)
    except KeyError:
        return
    with zf.open(info, "r") as raw:
        text = io.TextIOWrapper(raw, encoding="utf-8-sig", newline="")
        reader = csv.DictReader(text)
        for row in reader:
            yield row


def _parse_gtfs_time_seconds(value: str | None) -> int | None:
    if not value:
        return None
    raw = value.strip()
    if not raw:
        return None
    parts = raw.split(":")
    if len(parts) != 3:
        return None
    try:
        hours, minutes, seconds = int(parts[0]), int(parts[1]), int(parts[2])
    except ValueError:
        return None
    return hours * 3600 + minutes * 60 + seconds


def service_day_origin_ts(service_date: date) -> int:
    """GTFS noon-minus-12h origin timestamp (seconds since epoch) in Europe/Amsterdam.

    Using noon minus 43200s guarantees accurate wall-clock mapping across DST transitions
    and for GTFS times >= 24:00:00.
    """
    noon = datetime(
        service_date.year,
        service_date.month,
        service_date.day,
        12,
        0,
        0,
        tzinfo=AMSTERDAM_TZ,
    )
    return int(noon.timestamp()) - 12 * 3600


def target_service_dates(now: datetime | None = None) -> list[date]:
    now_ams = (now or datetime.now(AMSTERDAM_TZ)).astimezone(AMSTERDAM_TZ)
    today = now_ams.date()
    dates = [today, today + timedelta(days=1)]
    if now_ams.hour < 4:
        dates.insert(0, today - timedelta(days=1))
    return dates


def _active_services_for_dates(
    zf: zipfile.ZipFile,
    relevant_service_ids: set[str],
    dates: Sequence[date],
) -> dict[date, set[str]]:
    active: dict[date, set[str]] = {d: set() for d in dates}
    if not relevant_service_ids or not dates:
        return active

    date_by_yyyymmdd = {d.strftime("%Y%m%d"): d for d in dates}
    date_keys = [(d, d.strftime("%Y%m%d"), _WEEKDAY_COLS[d.weekday()]) for d in dates]

    # 1. calendar.txt (optional in GTFS)
    for row in _iter_csv(zf, "calendar.txt"):
        service_id = (row.get("service_id") or "").strip()
        if service_id not in relevant_service_ids:
            continue
        start_str = (row.get("start_date") or "").strip()
        end_str = (row.get("end_date") or "").strip()
        if not start_str or not end_str:
            continue
        for d, d_str, weekday_col in date_keys:
            if start_str <= d_str <= end_str and (row.get(weekday_col) or "").strip() == "1":
                active[d].add(service_id)

    # 2. calendar_dates.txt (optional in GTFS; exceptions override calendar.txt)
    for row in _iter_csv(zf, "calendar_dates.txt"):
        service_id = (row.get("service_id") or "").strip()
        if service_id not in relevant_service_ids:
            continue
        d_str = (row.get("date") or "").strip()
        d = date_by_yyyymmdd.get(d_str)
        if d is None:
            continue
        exc = (row.get("exception_type") or "").strip()
        if exc == "1":
            active[d].add(service_id)
        elif exc == "2":
            active[d].discard(service_id)

    return active


def parse_gtfs_zip_for_dates(
    zip_path: Path | str,
    dates: Sequence[date],
) -> tuple[list[TripRow], list[TripStopRow]]:
    """Parse a static GTFS zip file and extract Arriva Limburg Lijn 60 trips for `dates`."""
    if not dates:
        return [], []

    with zipfile.ZipFile(zip_path, "r") as zf:
        # 1. Find Arriva agencies
        arriva_agency_ids: set[str] = set()
        for row in _iter_csv(zf, "agency.txt"):
            agency_name = (row.get("agency_name") or "").strip()
            if "arriva" in agency_name.lower():
                arriva_agency_ids.add((row.get("agency_id") or "").strip())

        if not arriva_agency_ids:
            logger.warning("No Arriva agency found in agency.txt")
            return [], []

        # 2. Find candidate routes with route_short_name == "60"
        candidate_routes: dict[str, str] = {}  # route_id -> route_long_name
        for row in _iter_csv(zf, "routes.txt"):
            agency_id = (row.get("agency_id") or "").strip()
            short_name = (row.get("route_short_name") or "").strip()
            if short_name == "60" and agency_id in arriva_agency_ids:
                route_id = (row.get("route_id") or "").strip()
                if route_id:
                    candidate_routes[route_id] = (row.get("route_long_name") or "").strip()

        if not candidate_routes:
            logger.warning("No Arriva route 60 candidates found in routes.txt")
            return [], []

        # 3. Collect trips for candidate routes
        candidate_trips: dict[str, _TripMeta] = {}
        for row in _iter_csv(zf, "trips.txt"):
            route_id = (row.get("route_id") or "").strip()
            if route_id not in candidate_routes:
                continue
            trip_id = (row.get("trip_id") or "").strip()
            service_id = (row.get("service_id") or "").strip()
            if not trip_id or not service_id:
                continue
            raw_dir = (row.get("direction_id") or "").strip()
            direction_id: int | None = None
            if raw_dir != "":
                try:
                    direction_id = int(raw_dir)
                except ValueError:
                    direction_id = None
            headsign = (row.get("trip_headsign") or "").strip() or None
            candidate_trips[trip_id] = _TripMeta(
                trip_id=trip_id,
                route_id=route_id,
                service_id=service_id,
                direction_id=direction_id,
                headsign=headsign,
            )

        if not candidate_trips:
            logger.warning("No trips found for candidate route 60 routes")
            return [], []

        # 4. Stream stop_times.txt keeping ONLY rows matching candidate trip_ids
        stop_times_by_trip: dict[str, list[_RawStopTime]] = {}
        referenced_stop_ids: set[str] = set()
        for row in _iter_csv(zf, "stop_times.txt"):
            trip_id = (row.get("trip_id") or "").strip()
            if trip_id not in candidate_trips:
                continue
            stop_id = (row.get("stop_id") or "").strip()
            raw_seq = (row.get("stop_sequence") or "").strip()
            if not stop_id or not raw_seq:
                continue
            try:
                stop_seq = int(raw_seq)
            except ValueError:
                continue
            stop_times_by_trip.setdefault(trip_id, []).append(
                _RawStopTime(
                    stop_sequence=stop_seq,
                    stop_id=stop_id,
                    arrival_time=(row.get("arrival_time") or "").strip(),
                    departure_time=(row.get("departure_time") or "").strip(),
                )
            )
            referenced_stop_ids.add(stop_id)

        # 5. Collect stop names ONLY for referenced stop_ids
        stop_names: dict[str, str] = {}
        for row in _iter_csv(zf, "stops.txt"):
            stop_id = (row.get("stop_id") or "").strip()
            if stop_id in referenced_stop_ids:
                stop_names[stop_id] = (row.get("stop_name") or "").strip() or stop_id

        # 6. Filter candidate routes to Arriva Limburg Lijn 60 (Echt <-> Maria Hoop)
        route_stop_names: dict[str, set[str]] = {rid: set() for rid in candidate_routes}
        route_headsigns: dict[str, set[str]] = {rid: set() for rid in candidate_routes}
        for trip_id, meta in candidate_trips.items():
            if meta.headsign:
                route_headsigns[meta.route_id].add(meta.headsign.lower())
            for st in stop_times_by_trip.get(trip_id, ()):
                name = stop_names.get(st.stop_id, "")
                if name:
                    route_stop_names[meta.route_id].add(name.lower())

        matched_routes: set[str] = set()
        for rid, names in route_stop_names.items():
            has_echt = any("echt" in n for n in names)
            has_maria_hoop = any("maria hoop" in n for n in names)
            if has_echt and has_maria_hoop:
                matched_routes.add(rid)

        if not matched_routes:
            # Fallback to route_long_name or trip_headsign containing "echt" or "maria hoop"
            for rid, long_name in candidate_routes.items():
                ln_lower = long_name.lower()
                headsigns = route_headsigns.get(rid, set())
                if (
                    "echt" in ln_lower
                    or "maria hoop" in ln_lower
                    or any("echt" in h or "maria hoop" in h for h in headsigns)
                ):
                    matched_routes.add(rid)

        if not matched_routes:
            logger.warning("Could not identify Arriva Limburg Lijn 60 among candidate routes")
            return [], []

        matched_trips = {
            tid: meta for tid, meta in candidate_trips.items() if meta.route_id in matched_routes
        }
        relevant_service_ids = {meta.service_id for meta in matched_trips.values()}

        # 7. Parse calendar.txt and calendar_dates.txt for active service_ids
        active_by_date = _active_services_for_dates(zf, relevant_service_ids, dates)

        # 8. Build TripRow and TripStopRow records for each requested date
        trip_rows: list[TripRow] = []
        stop_rows: list[TripStopRow] = []

        # Pre-sort stop_times per matched trip
        sorted_stop_times: dict[str, list[_RawStopTime]] = {}
        for tid in matched_trips:
            sts = stop_times_by_trip.get(tid)
            if sts:
                sorted_stop_times[tid] = sorted(sts, key=lambda x: x.stop_sequence)

        for d in dates:
            active_services = active_by_date.get(d, set())
            if not active_services:
                continue
            date_str = d.isoformat()
            origin_ts = service_day_origin_ts(d)

            for tid, meta in matched_trips.items():
                if meta.service_id not in active_services:
                    continue
                sts = sorted_stop_times.get(tid)
                if not sts:
                    continue

                built_stops: list[TripStopRow] = []
                for st in sts:
                    arr_sec = _parse_gtfs_time_seconds(st.arrival_time)
                    dep_sec = _parse_gtfs_time_seconds(st.departure_time)
                    arr_ts = origin_ts + arr_sec if arr_sec is not None else None
                    dep_ts = origin_ts + dep_sec if dep_sec is not None else None
                    if arr_ts is None and dep_ts is None:
                        continue
                    built_stops.append(
                        TripStopRow(
                            service_date=date_str,
                            trip_id=tid,
                            stop_sequence=st.stop_sequence,
                            stop_id=st.stop_id,
                            stop_name=stop_names.get(st.stop_id, st.stop_id),
                            scheduled_arrival_ts=arr_ts,
                            scheduled_departure_ts=dep_ts,
                        )
                    )

                if not built_stops:
                    continue

                first_stop = built_stops[0]
                last_stop = built_stops[-1]
                start_ts = (
                    first_stop.scheduled_departure_ts
                    if first_stop.scheduled_departure_ts is not None
                    else first_stop.scheduled_arrival_ts
                )
                end_ts = (
                    last_stop.scheduled_arrival_ts
                    if last_stop.scheduled_arrival_ts is not None
                    else last_stop.scheduled_departure_ts
                )
                if start_ts is None or end_ts is None:
                    continue

                trip_rows.append(
                    TripRow(
                        service_date=date_str,
                        trip_id=tid,
                        route_id=meta.route_id,
                        direction_id=meta.direction_id,
                        headsign=meta.headsign,
                        scheduled_start_ts=start_ts,
                        scheduled_end_ts=end_ts,
                    )
                )
                stop_rows.extend(built_stops)

        return trip_rows, stop_rows


async def sync_static_gtfs(
    db: Database,
    settings: Settings,
    client: httpx.AsyncClient | None = None,
    *,
    dates: Sequence[date] | None = None,
    force: bool = False,
) -> int:
    """Download OVapi static GTFS conditionally and seed Lijn 60 scheduled trips."""
    target_dates = list(dates) if dates is not None else target_service_dates()
    known_dates = set(db.list_known_dates())
    all_dates_seeded = all(d.isoformat() in known_dates for d in target_dates)

    headers: dict[str, str] = {}
    if not force and all_dates_seeded:
        etag = db.get_meta(META_ETAG)
        last_modified = db.get_meta(META_LAST_MODIFIED)
        if etag:
            headers["If-None-Match"] = etag
        if last_modified:
            headers["If-Modified-Since"] = last_modified

    owns_client = client is None
    http_client = client or httpx.AsyncClient(
        timeout=settings.http_timeout_s,
        follow_redirects=True,
    )

    tmp_path: str | None = None
    try:
        async with http_client.stream("GET", settings.gtfs_static_url, headers=headers) as resp:
            if resp.status_code == 304:
                logger.info("Static GTFS not modified (304); skipping download")
                return 0
            resp.raise_for_status()

            etag_val = resp.headers.get("ETag")
            last_mod_val = resp.headers.get("Last-Modified")

            with tempfile.NamedTemporaryFile(
                prefix="gtfs_nl_",
                suffix=".zip",
                delete=False,
            ) as tmp_file:
                tmp_path = tmp_file.name
                async for chunk in resp.aiter_bytes(chunk_size=1024 * 256):
                    tmp_file.write(chunk)

        trips, stops = await asyncio.to_thread(parse_gtfs_zip_for_dates, tmp_path, target_dates)
        count = db.upsert_scheduled_trips(trips, stops)

        if etag_val:
            db.set_meta(META_ETAG, etag_val)
        if last_mod_val:
            db.set_meta(META_LAST_MODIFIED, last_mod_val)
        db.set_meta(META_LAST_SYNC, datetime.now(AMSTERDAM_TZ).isoformat())

        logger.info(
            "Seeded %d Lijn 60 trips (%d stops) for dates %s",
            count,
            len(stops),
            [d.isoformat() for d in target_dates],
        )
        return count
    finally:
        if tmp_path and os.path.exists(tmp_path):
            try:
                os.unlink(tmp_path)
            except OSError:
                logger.warning("Failed to remove temporary GTFS zip %s", tmp_path)
        if owns_client:
            await http_client.aclose()

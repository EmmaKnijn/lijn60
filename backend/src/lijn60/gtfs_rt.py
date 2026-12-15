from __future__ import annotations

import logging
import time
from datetime import datetime, timedelta

import httpx
from google.transit import gtfs_realtime_pb2

from .config import AMSTERDAM_TZ, Settings
from .db import Database, TripStopRow

logger = logging.getLogger(__name__)


def _format_gtfs_start_date(raw: str) -> str | None:
    cleaned = raw.strip()
    if len(cleaned) != 8 or not cleaned.isdigit():
        return None
    return f"{cleaned[0:4]}-{cleaned[4:6]}-{cleaned[6:8]}"


def _extract_event_delay(
    event: gtfs_realtime_pb2.TripUpdate.StopTimeEvent,
    scheduled_ts: int | None,
) -> int | None:
    if event.HasField("delay"):
        return int(event.delay)
    if event.HasField("time") and scheduled_ts is not None:
        return int(event.time) - scheduled_ts
    return None


def _resolve_service_date(
    trip_id: str,
    raw_start_date: str,
    active_trips: dict[tuple[str, str], list[TripStopRow]],
    dates_by_trip_id: dict[str, list[str]],
    today_str: str,
    yesterday_str: str,
    now_ams: datetime,
) -> str | None:
    if raw_start_date:
        parsed = _format_gtfs_start_date(raw_start_date)
        if parsed and (parsed, trip_id) in active_trips:
            return parsed
        return None

    # Infer service date when start_date is omitted
    if (today_str, trip_id) in active_trips:
        return today_str
    if now_ams.hour < 4 and (yesterday_str, trip_id) in active_trips:
        return yesterday_str
    candidates = dates_by_trip_id.get(trip_id, [])
    if len(candidates) == 1:
        return candidates[0]
    return None


def process_feed_message(
    db: Database,
    feed_bytes: bytes,
    now_ts: int | None = None,
) -> dict[str, int]:
    """Parse a GTFS-RT TripUpdates protobuf message and apply updates to active DB trips."""
    ts = now_ts if now_ts is not None else int(time.time())
    now_ams = datetime.fromtimestamp(ts, tz=AMSTERDAM_TZ)
    today = now_ams.date()
    yesterday_str = (today - timedelta(days=1)).isoformat()
    today_str = today.isoformat()
    tomorrow_str = (today + timedelta(days=1)).isoformat()

    active_trips = db.get_active_trips_for_dates([yesterday_str, today_str, tomorrow_str])
    if not active_trips:
        return {"matched_trips": 0, "updated_stops": 0, "canceled_trips": 0}

    dates_by_trip_id: dict[str, list[str]] = {}
    for s_date, t_id in active_trips:
        dates_by_trip_id.setdefault(t_id, []).append(s_date)

    feed = gtfs_realtime_pb2.FeedMessage()
    feed.ParseFromString(feed_bytes)

    trip_updates: list[tuple[int, int, int, str, str]] = []
    stop_updates: list[tuple[int | None, int, int, str, str, int]] = []
    canceled_count = 0

    for entity in feed.entity:
        if not entity.HasField("trip_update"):
            continue
        tu = entity.trip_update
        trip_id = tu.trip.trip_id.strip()
        if not trip_id:
            continue

        service_date = _resolve_service_date(
            trip_id=trip_id,
            raw_start_date=tu.trip.start_date,
            active_trips=active_trips,
            dates_by_trip_id=dates_by_trip_id,
            today_str=today_str,
            yesterday_str=yesterday_str,
            now_ams=now_ams,
        )
        if service_date is None:
            continue

        stops = active_trips[(service_date, trip_id)]
        if not stops:
            continue

        is_canceled = (
            tu.trip.schedule_relationship == gtfs_realtime_pb2.TripDescriptor.CANCELED
        )
        if is_canceled:
            canceled_count += 1

        stops_by_seq = {s.stop_sequence: s for s in stops}
        stops_by_id: dict[str, TripStopRow] = {}
        for s in stops:
            stops_by_id.setdefault(s.stop_id, s)
        max_seq = stops[-1].stop_sequence

        trip_stop_updates: list[tuple[int | None, int, int, str, str, int]] = []
        for stu in tu.stop_time_update:
            matched_stop: TripStopRow | None = None
            if stu.HasField("stop_sequence") and stu.stop_sequence in stops_by_seq:
                matched_stop = stops_by_seq[stu.stop_sequence]
            elif stu.HasField("stop_id") and stu.stop_id in stops_by_id:
                matched_stop = stops_by_id[stu.stop_id]

            if matched_stop is None:
                continue

            is_skipped = (
                stu.schedule_relationship
                == gtfs_realtime_pb2.TripUpdate.StopTimeUpdate.SKIPPED
            )

            arr_delay = (
                _extract_event_delay(stu.arrival, matched_stop.scheduled_arrival_ts)
                if stu.HasField("arrival")
                else None
            )
            dep_delay = (
                _extract_event_delay(stu.departure, matched_stop.scheduled_departure_ts)
                if stu.HasField("departure")
                else None
            )

            is_final = matched_stop.stop_sequence == max_seq
            if is_final:
                delay_s = arr_delay if arr_delay is not None else dep_delay
            else:
                delay_s = dep_delay if dep_delay is not None else arr_delay

            if delay_s is not None or is_skipped:
                trip_stop_updates.append(
                    (
                        delay_s,
                        1 if is_skipped else 0,
                        ts,
                        service_date,
                        trip_id,
                        matched_stop.stop_sequence,
                    )
                )

        if is_canceled or trip_stop_updates or tu.HasField("delay"):
            trip_updates.append(
                (
                    1 if is_canceled else 0,
                    1,
                    ts,
                    service_date,
                    trip_id,
                )
            )
            stop_updates.extend(trip_stop_updates)

    if trip_updates or stop_updates:
        db.apply_rt_updates(trip_updates, stop_updates)

    return {
        "matched_trips": len(trip_updates),
        "updated_stops": len(stop_updates),
        "canceled_trips": canceled_count,
    }


async def poll_gtfs_rt(
    db: Database,
    settings: Settings,
    client: httpx.AsyncClient | None = None,
) -> dict[str, int]:
    """Fetch the OVapi GTFS-RT TripUpdates feed and persist updates for active trips."""
    owns_client = client is None
    http_client = client or httpx.AsyncClient(
        timeout=settings.http_timeout_s,
        follow_redirects=True,
    )
    try:
        resp = await http_client.get(settings.gtfs_rt_url)
        resp.raise_for_status()
        stats = process_feed_message(db, resp.content)
        logger.debug("GTFS-RT poll stats: %s", stats)
        return stats
    finally:
        if owns_client:
            await http_client.aclose()

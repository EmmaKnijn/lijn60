from __future__ import annotations

import asyncio
import logging
import time
from datetime import datetime

import httpx

from .config import AMSTERDAM_TZ, Settings
from .db import Database, TripRow, TripStopRow
from .gtfs_rt import poll_gtfs_rt
from .gtfs_static import sync_static_gtfs
from .models import (
    DayDetailResponse,
    DaysResponse,
    DaySummary,
    KeyStopsSummary,
    StopDelay,
    TripDetail,
    TripStatus,
    TripSummary,
)

logger = logging.getLogger(__name__)


def compute_trip_status(
    *,
    is_canceled: bool,
    has_rt_data: bool,
    scheduled_start_ts: int,
    scheduled_end_ts: int,
    now_ts: int,
) -> TripStatus:
    if is_canceled:
        return "canceled"
    if now_ts < scheduled_start_ts:
        return "scheduled"
    if now_ts <= scheduled_end_ts:
        return "in_progress"
    if has_rt_data:
        return "observed"
    return "no_data"


def format_amsterdam_iso(ts: int) -> str:
    return datetime.fromtimestamp(ts, tz=AMSTERDAM_TZ).isoformat()


def _stop_row_to_model(stop: TripStopRow, *, is_final: bool) -> StopDelay:
    if is_final:
        scheduled_ts = (
            stop.scheduled_arrival_ts
            if stop.scheduled_arrival_ts is not None
            else stop.scheduled_departure_ts
        )
    else:
        scheduled_ts = (
            stop.scheduled_departure_ts
            if stop.scheduled_departure_ts is not None
            else stop.scheduled_arrival_ts
        )
    assert scheduled_ts is not None
    return StopDelay(
        stop_id=stop.stop_id,
        stop_name=stop.stop_name,
        stop_sequence=stop.stop_sequence,
        scheduled_time=format_amsterdam_iso(scheduled_ts),
        delay_s=stop.delay_s,
        skipped=stop.is_skipped,
    )


def _find_key_stop(
    stops: list[TripStopRow],
    substring: str,
) -> StopDelay | None:
    needle = substring.strip().lower()
    if not needle or not stops:
        return None
    max_seq = stops[-1].stop_sequence
    for stop in stops:
        if needle in stop.stop_name.lower():
            return _stop_row_to_model(stop, is_final=(stop.stop_sequence == max_seq))
    return None


def _build_key_stops(stops: list[TripStopRow], settings: Settings) -> KeyStopsSummary:
    if not stops:
        return KeyStopsSummary(
            start=None,
            haverterstraat=None,
            marisheem=None,
            end=None,
        )
    return KeyStopsSummary(
        start=_stop_row_to_model(stops[0], is_final=(len(stops) == 1)),
        haverterstraat=_find_key_stop(stops, settings.key_stop_haverterstraat),
        marisheem=_find_key_stop(stops, settings.key_stop_marisheem),
        end=_stop_row_to_model(stops[-1], is_final=True),
    )


def _find_extreme_stops(
    stops: list[TripStopRow],
) -> tuple[StopDelay | None, StopDelay | None]:
    """Return (earliest_stop, latest_stop) by raw delay_s across all stops of the trip."""
    if not stops:
        return None, None
    max_seq = stops[-1].stop_sequence
    earliest: TripStopRow | None = None
    latest: TripStopRow | None = None
    for stop in stops:
        if stop.delay_s is None:
            continue
        if earliest is None or stop.delay_s < earliest.delay_s:  # type: ignore[operator]
            earliest = stop
        if latest is None or stop.delay_s > latest.delay_s:  # type: ignore[operator]
            latest = stop
    return (
        _stop_row_to_model(earliest, is_final=(earliest.stop_sequence == max_seq))
        if earliest is not None
        else None,
        _stop_row_to_model(latest, is_final=(latest.stop_sequence == max_seq))
        if latest is not None
        else None,
    )


def get_days_response(
    db: Database,
    settings: Settings,
    *,
    date_from: str | None = None,
    date_to: str | None = None,
    now_ts: int | None = None,
) -> DaysResponse:
    ts = now_ts if now_ts is not None else int(time.time())
    rows = db.get_trips_with_stops(date_from=date_from, date_to=date_to)

    by_date: dict[str, list[TripSummary]] = {}
    for trip, stops in rows:
        status = compute_trip_status(
            is_canceled=trip.is_canceled,
            has_rt_data=trip.has_rt_data,
            scheduled_start_ts=trip.scheduled_start_ts,
            scheduled_end_ts=trip.scheduled_end_ts,
            now_ts=ts,
        )
        earliest_stop, latest_stop = _find_extreme_stops(stops)
        summary = TripSummary(
            trip_id=trip.trip_id,
            direction_id=trip.direction_id,
            headsign=trip.headsign,
            scheduled_start=format_amsterdam_iso(trip.scheduled_start_ts),
            scheduled_end=format_amsterdam_iso(trip.scheduled_end_ts),
            status=status,
            key_stops=_build_key_stops(stops, settings),
            earliest_stop=earliest_stop,
            latest_stop=latest_stop,
        )
        by_date.setdefault(trip.service_date, []).append(summary)

    days = [DaySummary(date=d, trips=trips) for d, trips in by_date.items()]
    return DaysResponse(days=days)


def get_day_detail_response(
    db: Database,
    service_date: str,
    *,
    now_ts: int | None = None,
) -> DayDetailResponse | None:
    ts = now_ts if now_ts is not None else int(time.time())
    rows = db.get_trips_with_stops(exact_date=service_date)
    if not rows:
        return None

    trip_details: list[TripDetail] = []
    for trip, stops in rows:
        status = compute_trip_status(
            is_canceled=trip.is_canceled,
            has_rt_data=trip.has_rt_data,
            scheduled_start_ts=trip.scheduled_start_ts,
            scheduled_end_ts=trip.scheduled_end_ts,
            now_ts=ts,
        )
        max_seq = stops[-1].stop_sequence if stops else -1
        stop_models = [
            _stop_row_to_model(s, is_final=(s.stop_sequence == max_seq))
            for s in stops
        ]
        trip_details.append(
            TripDetail(
                trip_id=trip.trip_id,
                direction_id=trip.direction_id,
                headsign=trip.headsign,
                scheduled_start=format_amsterdam_iso(trip.scheduled_start_ts),
                scheduled_end=format_amsterdam_iso(trip.scheduled_end_ts),
                status=status,
                stops=stop_models,
            )
        )

    return DayDetailResponse(date=service_date, trips=trip_details)


class Poller:
    """Background asyncio task that syncs static GTFS and polls GTFS-RT."""

    def __init__(self, db: Database, settings: Settings) -> None:
        self.db = db
        self.settings = settings
        self._stop_event = asyncio.Event()
        self._task: asyncio.Task[None] | None = None

    def start(self) -> None:
        if self._task is not None and not self._task.done():
            return
        self._stop_event.clear()
        self._task = asyncio.create_task(self._run(), name="lijn60-poller")

    async def stop(self) -> None:
        self._stop_event.set()
        if self._task is not None:
            self._task.cancel()
            try:
                await self._task
            except asyncio.CancelledError:
                pass
            self._task = None

    async def _run(self) -> None:
        last_static_sync_mono: float | None = None
        last_static_date: str | None = None

        async with httpx.AsyncClient(
            timeout=self.settings.http_timeout_s,
            follow_redirects=True,
            headers={"User-Agent": self.settings.user_agent},
        ) as client:
            while not self._stop_event.is_set():
                now_mono = time.monotonic()
                today_str = datetime.now(AMSTERDAM_TZ).date().isoformat()

                should_sync_static = (
                    last_static_sync_mono is None
                    or (now_mono - last_static_sync_mono) >= self.settings.static_refresh_interval_s
                    or last_static_date != today_str
                )
                if should_sync_static:
                    try:
                        await sync_static_gtfs(self.db, self.settings, client=client)
                        last_static_sync_mono = time.monotonic()
                        last_static_date = today_str
                    except asyncio.CancelledError:
                        raise
                    except Exception:
                        logger.exception("Static GTFS sync failed; will retry on next cycle")

                if self._stop_event.is_set():
                    break

                try:
                    await poll_gtfs_rt(self.db, self.settings, client=client)
                except asyncio.CancelledError:
                    raise
                except Exception:
                    logger.exception("GTFS-RT poll failed; will retry on next cycle")

                try:
                    await asyncio.wait_for(
                        self._stop_event.wait(),
                        timeout=self.settings.rt_poll_interval_s,
                    )
                except TimeoutError:
                    continue

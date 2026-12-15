from __future__ import annotations

from datetime import datetime
from pathlib import Path

from google.transit import gtfs_realtime_pb2

from lijn60.config import AMSTERDAM_TZ
from lijn60.db import Database, TripRow, TripStopRow
from lijn60.gtfs_rt import process_feed_message


def _ts(hour: int, minute: int, day: int = 24) -> int:
    return int(datetime(2026, 3, day, hour, minute, 0, tzinfo=AMSTERDAM_TZ).timestamp())


def _seed_db(tmp_path: Path) -> Database:
    db = Database(tmp_path / "test.db")
    trips = [
        TripRow(
            service_date="2026-03-24",
            trip_id="T1",
            route_id="R60",
            direction_id=0,
            headsign="Maria Hoop",
            scheduled_start_ts=_ts(8, 0),
            scheduled_end_ts=_ts(8, 15),
        ),
        TripRow(
            service_date="2026-03-24",
            trip_id="T2",
            route_id="R60",
            direction_id=1,
            headsign="Echt Station",
            scheduled_start_ts=_ts(9, 0),
            scheduled_end_ts=_ts(9, 15),
        ),
    ]
    stops = [
        TripStopRow("2026-03-24", "T1", 1, "S_ECHT", "Echt, Station", _ts(8, 0), _ts(8, 0)),
        TripStopRow("2026-03-24", "T1", 2, "S_HAV", "Echt, Haverterstraat", _ts(8, 5), _ts(8, 6)),
        TripStopRow("2026-03-24", "T1", 3, "S_MHOOP", "Maria Hoop, Kerk", _ts(8, 15), _ts(8, 15)),
        TripStopRow("2026-03-24", "T2", 1, "S_MHOOP", "Maria Hoop, Kerk", _ts(9, 0), _ts(9, 0)),
        TripStopRow("2026-03-24", "T2", 2, "S_ECHT", "Echt, Station", _ts(9, 15), _ts(9, 15)),
    ]
    db.upsert_scheduled_trips(trips, stops)
    return db


def test_process_feed_delays_preferences_and_preservation(tmp_path: Path) -> None:
    db = _seed_db(tmp_path)
    now_ts = _ts(8, 10)

    feed = gtfs_realtime_pb2.FeedMessage()
    feed.header.gtfs_realtime_version = "2.0"
    feed.header.timestamp = now_ts

    # Entity 1: T1 with explicit start_date, departure vs arrival preferences, time fallback, stop_id fallback
    e1 = feed.entity.add()
    e1.id = "1"
    e1.trip_update.trip.trip_id = "T1"
    e1.trip_update.trip.start_date = "20260324"

    # Stop 1 (start): has both arrival and departure -> prefers departure (120)
    s1 = e1.trip_update.stop_time_update.add()
    s1.stop_sequence = 1
    s1.arrival.delay = 60
    s1.departure.delay = 120

    # Stop 2 (intermediate): matched by stop_id fallback, uses departure.time - scheduled_departure_ts
    s2 = e1.trip_update.stop_time_update.add()
    s2.stop_id = "S_HAV"
    s2.departure.time = _ts(8, 6) + 180

    # Stop 3 (final): has both arrival and departure -> prefers arrival (240)
    s3 = e1.trip_update.stop_time_update.add()
    s3.stop_sequence = 3
    s3.arrival.delay = 240
    s3.departure.delay = 300

    # Entity 2: Unrelated trip should be ignored
    e2 = feed.entity.add()
    e2.id = "2"
    e2.trip_update.trip.trip_id = "UNKNOWN_TRIP"
    e2.trip_update.trip.start_date = "20260324"

    stats = process_feed_message(db, feed.SerializeToString(), now_ts=now_ts)
    assert stats == {"matched_trips": 1, "updated_stops": 3, "canceled_trips": 0}

    rows = db.get_trips_with_stops(exact_date="2026-03-24")
    t1, t1_stops = rows[0]
    assert t1.has_rt_data is True
    assert t1.is_canceled is False
    assert [s.delay_s for s in t1_stops] == [120, 180, 240]

    # Second poll: stop 2 marked SKIPPED with no delay -> must NOT overwrite existing delay_s (180)
    feed2 = gtfs_realtime_pb2.FeedMessage()
    feed2.header.gtfs_realtime_version = "2.0"
    e_skip = feed2.entity.add()
    e_skip.id = "skip"
    e_skip.trip_update.trip.trip_id = "T1"  # omit start_date to test inference
    stu = e_skip.trip_update.stop_time_update.add()
    stu.stop_sequence = 2
    stu.schedule_relationship = gtfs_realtime_pb2.TripUpdate.StopTimeUpdate.SKIPPED

    process_feed_message(db, feed2.SerializeToString(), now_ts=now_ts + 30)
    _, t1_stops_after = db.get_trips_with_stops(exact_date="2026-03-24")[0]
    assert t1_stops_after[1].is_skipped is True
    assert t1_stops_after[1].delay_s == 180


def test_process_feed_canceled_trip(tmp_path: Path) -> None:
    db = _seed_db(tmp_path)
    now_ts = _ts(8, 50)

    feed = gtfs_realtime_pb2.FeedMessage()
    feed.header.gtfs_realtime_version = "2.0"
    e = feed.entity.add()
    e.id = "cancel"
    e.trip_update.trip.trip_id = "T2"
    e.trip_update.trip.start_date = "20260324"
    e.trip_update.trip.schedule_relationship = gtfs_realtime_pb2.TripDescriptor.CANCELED

    stats = process_feed_message(db, feed.SerializeToString(), now_ts=now_ts)
    assert stats == {"matched_trips": 1, "updated_stops": 0, "canceled_trips": 1}

    rows = db.get_trips_with_stops(exact_date="2026-03-24")
    t2, _ = rows[1]
    assert t2.is_canceled is True
    assert t2.has_rt_data is True

from __future__ import annotations

import sqlite3
from dataclasses import dataclass
from pathlib import Path
from typing import Iterable


@dataclass(slots=True)
class TripRow:
    service_date: str
    trip_id: str
    route_id: str
    direction_id: int | None
    headsign: str | None
    scheduled_start_ts: int
    scheduled_end_ts: int
    is_canceled: bool = False
    has_rt_data: bool = False
    last_rt_update_ts: int | None = None


@dataclass(slots=True)
class TripStopRow:
    service_date: str
    trip_id: str
    stop_sequence: int
    stop_id: str
    stop_name: str
    scheduled_arrival_ts: int | None
    scheduled_departure_ts: int | None
    delay_s: int | None = None
    is_skipped: bool = False
    last_rt_update_ts: int | None = None


SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS metadata (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS trips (
    service_date TEXT NOT NULL,
    trip_id TEXT NOT NULL,
    route_id TEXT NOT NULL,
    direction_id INTEGER,
    headsign TEXT,
    scheduled_start_ts INTEGER NOT NULL,
    scheduled_end_ts INTEGER NOT NULL,
    is_canceled INTEGER NOT NULL DEFAULT 0,
    has_rt_data INTEGER NOT NULL DEFAULT 0,
    last_rt_update_ts INTEGER,
    PRIMARY KEY (service_date, trip_id)
);

CREATE INDEX IF NOT EXISTS idx_trips_date_start
    ON trips (service_date, scheduled_start_ts);

CREATE TABLE IF NOT EXISTS trip_stops (
    service_date TEXT NOT NULL,
    trip_id TEXT NOT NULL,
    stop_sequence INTEGER NOT NULL,
    stop_id TEXT NOT NULL,
    stop_name TEXT NOT NULL,
    scheduled_arrival_ts INTEGER,
    scheduled_departure_ts INTEGER,
    delay_s INTEGER,
    is_skipped INTEGER NOT NULL DEFAULT 0,
    last_rt_update_ts INTEGER,
    PRIMARY KEY (service_date, trip_id, stop_sequence),
    FOREIGN KEY (service_date, trip_id)
        REFERENCES trips (service_date, trip_id)
        ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_trip_stops_lookup
    ON trip_stops (service_date, trip_id, stop_id);
"""


class Database:
    def __init__(self, db_path: Path | str) -> None:
        self.db_path = Path(db_path)
        if str(self.db_path) != ":memory:":
            self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self._init_schema()

    def connect(self) -> sqlite3.Connection:
        conn = sqlite3.connect(
            str(self.db_path),
            timeout=30.0,
            check_same_thread=False,
        )
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA journal_mode=WAL;")
        conn.execute("PRAGMA synchronous=NORMAL;")
        conn.execute("PRAGMA foreign_keys=ON;")
        conn.execute("PRAGMA busy_timeout=5000;")
        return conn

    def _init_schema(self) -> None:
        with self.connect() as conn:
            conn.executescript(SCHEMA_SQL)

    # --- Metadata helpers ---

    def get_meta(self, key: str) -> str | None:
        with self.connect() as conn:
            row = conn.execute(
                "SELECT value FROM metadata WHERE key = ?", (key,)
            ).fetchone()
            return row["value"] if row else None

    def set_meta(self, key: str, value: str) -> None:
        with self.connect() as conn:
            conn.execute(
                """
                INSERT INTO metadata (key, value) VALUES (?, ?)
                ON CONFLICT(key) DO UPDATE SET value = excluded.value
                """,
                (key, value),
            )

    # --- Static schedule seeding ---

    def upsert_scheduled_trips(
        self,
        trips: Iterable[TripRow],
        stops: Iterable[TripStopRow],
    ) -> int:
        trip_params = [
            (
                t.service_date,
                t.trip_id,
                t.route_id,
                t.direction_id,
                t.headsign,
                t.scheduled_start_ts,
                t.scheduled_end_ts,
            )
            for t in trips
        ]
        stop_params = [
            (
                s.service_date,
                s.trip_id,
                s.stop_sequence,
                s.stop_id,
                s.stop_name,
                s.scheduled_arrival_ts,
                s.scheduled_departure_ts,
            )
            for s in stops
        ]
        with self.connect() as conn:
            conn.executemany(
                """
                INSERT INTO trips (
                    service_date, trip_id, route_id, direction_id, headsign,
                    scheduled_start_ts, scheduled_end_ts
                ) VALUES (?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(service_date, trip_id) DO UPDATE SET
                    route_id = excluded.route_id,
                    direction_id = excluded.direction_id,
                    headsign = excluded.headsign,
                    scheduled_start_ts = excluded.scheduled_start_ts,
                    scheduled_end_ts = excluded.scheduled_end_ts
                """,
                trip_params,
            )
            conn.executemany(
                """
                INSERT INTO trip_stops (
                    service_date, trip_id, stop_sequence, stop_id, stop_name,
                    scheduled_arrival_ts, scheduled_departure_ts
                ) VALUES (?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(service_date, trip_id, stop_sequence) DO UPDATE SET
                    stop_id = excluded.stop_id,
                    stop_name = excluded.stop_name,
                    scheduled_arrival_ts = excluded.scheduled_arrival_ts,
                    scheduled_departure_ts = excluded.scheduled_departure_ts
                """,
                stop_params,
            )
        return len(trip_params)

    # --- Real-time update helpers ---

    def get_active_trips_for_dates(
        self, service_dates: list[str]
    ) -> dict[tuple[str, str], list[TripStopRow]]:
        if not service_dates:
            return {}
        placeholders = ",".join("?" for _ in service_dates)
        with self.connect() as conn:
            rows = conn.execute(
                f"""
                SELECT service_date, trip_id, stop_sequence, stop_id, stop_name,
                       scheduled_arrival_ts, scheduled_departure_ts,
                       delay_s, is_skipped, last_rt_update_ts
                FROM trip_stops
                WHERE service_date IN ({placeholders})
                ORDER BY service_date, trip_id, stop_sequence
                """,
                service_dates,
            ).fetchall()

        result: dict[tuple[str, str], list[TripStopRow]] = {}
        for r in rows:
            key = (r["service_date"], r["trip_id"])
            result.setdefault(key, []).append(
                TripStopRow(
                    service_date=r["service_date"],
                    trip_id=r["trip_id"],
                    stop_sequence=r["stop_sequence"],
                    stop_id=r["stop_id"],
                    stop_name=r["stop_name"],
                    scheduled_arrival_ts=r["scheduled_arrival_ts"],
                    scheduled_departure_ts=r["scheduled_departure_ts"],
                    delay_s=r["delay_s"],
                    is_skipped=bool(r["is_skipped"]),
                    last_rt_update_ts=r["last_rt_update_ts"],
                )
            )
        return result

    def apply_rt_updates(
        self,
        trip_updates: list[tuple[int, int, int, str, str]],
        stop_updates: list[tuple[int | None, int, int, str, str, int]],
    ) -> None:
        """
        trip_updates: (is_canceled, has_rt_data, last_rt_update_ts, service_date, trip_id)
        stop_updates: (delay_s, is_skipped, last_rt_update_ts, service_date, trip_id, stop_sequence)
        """
        with self.connect() as conn:
            if trip_updates:
                conn.executemany(
                    """
                    UPDATE trips
                    SET is_canceled = CASE WHEN ? = 1 THEN 1 ELSE is_canceled END,
                        has_rt_data = CASE WHEN ? = 1 THEN 1 ELSE has_rt_data END,
                        last_rt_update_ts = ?
                    WHERE service_date = ? AND trip_id = ?
                    """,
                    trip_updates,
                )
            if stop_updates:
                conn.executemany(
                    """
                    UPDATE trip_stops
                    SET delay_s = COALESCE(?, delay_s),
                        is_skipped = CASE WHEN ? = 1 THEN 1 ELSE is_skipped END,
                        last_rt_update_ts = ?
                    WHERE service_date = ? AND trip_id = ? AND stop_sequence = ?
                    """,
                    stop_updates,
                )

    # --- Query methods for API ---

    def list_known_dates(
        self,
        date_from: str | None = None,
        date_to: str | None = None,
    ) -> list[str]:
        clauses: list[str] = []
        params: list[str] = []
        if date_from:
            clauses.append("service_date >= ?")
            params.append(date_from)
        if date_to:
            clauses.append("service_date <= ?")
            params.append(date_to)
        where = f"WHERE {' AND '.join(clauses)}" if clauses else ""
        with self.connect() as conn:
            rows = conn.execute(
                f"SELECT DISTINCT service_date FROM trips {where} ORDER BY service_date ASC",
                params,
            ).fetchall()
            return [r["service_date"] for r in rows]

    def get_trips_with_stops(
        self,
        date_from: str | None = None,
        date_to: str | None = None,
        exact_date: str | None = None,
    ) -> list[tuple[TripRow, list[TripStopRow]]]:
        clauses: list[str] = []
        params: list[str] = []
        if exact_date:
            clauses.append("service_date = ?")
            params.append(exact_date)
        else:
            if date_from:
                clauses.append("service_date >= ?")
                params.append(date_from)
            if date_to:
                clauses.append("service_date <= ?")
                params.append(date_to)
        where = f"WHERE {' AND '.join(clauses)}" if clauses else ""

        with self.connect() as conn:
            trip_rows = conn.execute(
                f"""
                SELECT service_date, trip_id, route_id, direction_id, headsign,
                       scheduled_start_ts, scheduled_end_ts,
                       is_canceled, has_rt_data, last_rt_update_ts
                FROM trips
                {where}
                ORDER BY service_date ASC, scheduled_start_ts ASC, trip_id ASC
                """,
                params,
            ).fetchall()

            if not trip_rows:
                return []

            stop_rows = conn.execute(
                f"""
                SELECT service_date, trip_id, stop_sequence, stop_id, stop_name,
                       scheduled_arrival_ts, scheduled_departure_ts,
                       delay_s, is_skipped, last_rt_update_ts
                FROM trip_stops
                {where}
                ORDER BY service_date ASC, trip_id ASC, stop_sequence ASC
                """,
                params,
            ).fetchall()

        stops_by_trip: dict[tuple[str, str], list[TripStopRow]] = {}
        for r in stop_rows:
            key = (r["service_date"], r["trip_id"])
            stops_by_trip.setdefault(key, []).append(
                TripStopRow(
                    service_date=r["service_date"],
                    trip_id=r["trip_id"],
                    stop_sequence=r["stop_sequence"],
                    stop_id=r["stop_id"],
                    stop_name=r["stop_name"],
                    scheduled_arrival_ts=r["scheduled_arrival_ts"],
                    scheduled_departure_ts=r["scheduled_departure_ts"],
                    delay_s=r["delay_s"],
                    is_skipped=bool(r["is_skipped"]),
                    last_rt_update_ts=r["last_rt_update_ts"],
                )
            )

        results: list[tuple[TripRow, list[TripStopRow]]] = []
        for r in trip_rows:
            trip = TripRow(
                service_date=r["service_date"],
                trip_id=r["trip_id"],
                route_id=r["route_id"],
                direction_id=r["direction_id"],
                headsign=r["headsign"],
                scheduled_start_ts=r["scheduled_start_ts"],
                scheduled_end_ts=r["scheduled_end_ts"],
                is_canceled=bool(r["is_canceled"]),
                has_rt_data=bool(r["has_rt_data"]),
                last_rt_update_ts=r["last_rt_update_ts"],
            )
            results.append((trip, stops_by_trip.get((trip.service_date, trip.trip_id), [])))
        return results

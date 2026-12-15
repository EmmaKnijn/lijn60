from __future__ import annotations

from typing import Literal

from pydantic import BaseModel

TripStatus = Literal["scheduled", "in_progress", "observed", "canceled", "no_data"]


class StopDelay(BaseModel):
    stop_id: str
    stop_name: str
    stop_sequence: int
    scheduled_time: str  # ISO-8601 in Europe/Amsterdam
    delay_s: int | None
    skipped: bool = False


class KeyStopsSummary(BaseModel):
    start: StopDelay | None
    haverterstraat: StopDelay | None
    marisheem: StopDelay | None
    end: StopDelay | None


class TripSummary(BaseModel):
    trip_id: str
    direction_id: int | None
    headsign: str | None
    scheduled_start: str  # ISO-8601 in Europe/Amsterdam
    scheduled_end: str  # ISO-8601 in Europe/Amsterdam
    status: TripStatus
    key_stops: KeyStopsSummary
    earliest_stop: StopDelay | None = None
    latest_stop: StopDelay | None = None


class DaySummary(BaseModel):
    date: str  # YYYY-MM-DD (GTFS service date, Europe/Amsterdam)
    trips: list[TripSummary]


class DaysResponse(BaseModel):
    days: list[DaySummary]


class TripDetail(BaseModel):
    trip_id: str
    direction_id: int | None
    headsign: str | None
    scheduled_start: str
    scheduled_end: str
    status: TripStatus
    stops: list[StopDelay]


class DayDetailResponse(BaseModel):
    date: str
    trips: list[TripDetail]

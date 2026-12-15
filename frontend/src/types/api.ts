export interface StopDelay {
  stop_id: string;
  stop_name: string;
  stop_sequence: number;
  scheduled_time: string; // ISO-8601 Europe/Amsterdam
  delay_s: number | null;
  skipped: boolean;
}

export interface KeyStopsSummary {
  start: StopDelay | null;
  haverterstraat: StopDelay | null;
  marisheem: StopDelay | null;
  end: StopDelay | null;
}

export type TripStatus =
  | 'scheduled'
  | 'in_progress'
  | 'observed'
  | 'canceled'
  | 'no_data';

export interface TripSummary {
  trip_id: string;
  direction_id: number | null;
  headsign: string | null;
  scheduled_start: string;
  scheduled_end: string;
  status: TripStatus;
  key_stops: KeyStopsSummary;
  earliest_stop?: StopDelay | null;
  latest_stop?: StopDelay | null;
}

export interface DaySummary {
  date: string; // YYYY-MM-DD
  trips: TripSummary[];
}

export interface DaysResponse {
  days: DaySummary[];
}

export interface TripDetail {
  trip_id: string;
  direction_id: number | null;
  headsign: string | null;
  scheduled_start: string;
  scheduled_end: string;
  status: TripStatus;
  stops: StopDelay[];
}

export interface DayDetailResponse {
  date: string;
  trips: TripDetail[];
}

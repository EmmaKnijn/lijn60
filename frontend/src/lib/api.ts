import type { DayDetailResponse, DaysResponse } from '../types/api';

const API_BASE = (import.meta.env.VITE_API_BASE_URL || '/api').replace(/\/+$/, '');

export class ApiError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

export async function fetchDays(
  from?: string,
  to?: string,
  signal?: AbortSignal,
): Promise<DaysResponse> {
  const params = new URLSearchParams();
  if (from) params.set('from', from);
  if (to) params.set('to', to);
  const query = params.toString();
  const url = `${API_BASE}/days${query ? `?${query}` : ''}`;

  const res = await fetch(url, { signal });
  if (!res.ok) {
    throw new ApiError(`Kon ritgegevens niet ophalen (HTTP ${res.status})`, res.status);
  }
  return (await res.json()) as DaysResponse;
}

export async function fetchDayDetail(
  date: string,
  signal?: AbortSignal,
): Promise<DayDetailResponse> {
  const url = `${API_BASE}/days/${encodeURIComponent(date)}`;
  const res = await fetch(url, { signal });
  if (!res.ok) {
    throw new ApiError(`Kon haltegegevens voor ${date} niet ophalen (HTTP ${res.status})`, res.status);
  }
  return (await res.json()) as DayDetailResponse;
}

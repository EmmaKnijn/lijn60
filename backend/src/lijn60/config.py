from __future__ import annotations

from pathlib import Path
from zoneinfo import ZoneInfo

from pydantic_settings import BaseSettings, SettingsConfigDict

AMSTERDAM_TZ = ZoneInfo("Europe/Amsterdam")


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_prefix="LIJN60_",
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    db_path: Path = Path("data/lijn60.db")
    cors_origins: str = "*"

    gtfs_static_url: str = "https://gtfs.ovapi.nl/nl/gtfs-nl.zip"
    gtfs_rt_url: str = "https://gtfs.ovapi.nl/nl/tripUpdates.pb"
    user_agent: str = (
        "lijn60-tracker/0.1.0 (+https://60.knijn.one; https://github.com/EmmaKnijn/lijn60)"
    )

    rt_poll_interval_s: int = 120
    static_refresh_interval_s: int = 21600  # 6 hours (conditional via ETag/Last-Modified)
    http_timeout_s: float = 60.0

    enable_poller: bool = True
    log_level: str = "INFO"

    # Key intermediate stop substrings (case-insensitive) for per-trip summaries
    key_stop_haverterstraat: str = "haverterstraat"
    key_stop_marisheem: str = "marisheem"

    @property
    def cors_origin_list(self) -> list[str]:
        raw = self.cors_origins.strip()
        if not raw or raw == "*":
            return ["*"]
        return [origin.strip() for origin in raw.split(",") if origin.strip()]

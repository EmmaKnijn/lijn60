from __future__ import annotations

import calendar
import html
import io
import re
from dataclasses import dataclass
from datetime import date, datetime
from pathlib import Path
from typing import Literal

from PIL import Image, ImageDraw, ImageFont

from .config import AMSTERDAM_TZ
from .models import DaysResponse, DaySummary, StopDelay, TripSummary

PeriodModeNL = Literal["dag", "week", "maand"]
EvaluatedCategory = Literal["canceled", "early", "on_time", "slight_delay", "late"]
VerdictTone = Literal["great", "ok", "warn", "bad", "neutral"]

OG_WIDTH = 1200
OG_HEIGHT = 630

MONTHS_NL_SHORT = (
    "jan",
    "feb",
    "mrt",
    "apr",
    "mei",
    "jun",
    "jul",
    "aug",
    "sep",
    "okt",
    "nov",
    "dec",
)

MONTHS_NL_LONG = (
    "januari",
    "februari",
    "maart",
    "april",
    "mei",
    "juni",
    "juli",
    "augustus",
    "september",
    "oktober",
    "november",
    "december",
)

# Python date.weekday(): Monday=0 .. Sunday=6
WEEKDAYS_NL_LONG = (
    "maandag",
    "dinsdag",
    "woensdag",
    "donderdag",
    "vrijdag",
    "zaterdag",
    "zondag",
)

_DAY_RE = re.compile(r"^(\d{4})-(\d{2})-(\d{2})$")
_WEEK_RE = re.compile(r"^(\d{4})-[Ww]?(\d{2})$")
_MONTH_RE = re.compile(r"^(\d{4})-(\d{2})$")

_FONT_DIRS = (
    Path("/usr/share/fonts/truetype/dejavu"),
    Path("/usr/share/fonts/dejavu-sans-fonts"),
    Path("/usr/share/fonts/dejavu-sans-mono-fonts"),
    Path("/usr/share/fonts/dejavu"),
    Path("/usr/share/fonts/TTF"),
)


@dataclass(frozen=True)
class PeriodSpec:
    mode: PeriodModeNL
    value: str
    date_from: str
    date_to: str
    label: str


@dataclass(frozen=True)
class WorstTripStats:
    date: str
    category: EvaluatedCategory
    delay_s: int | None
    headsign: str
    scheduled_start_hm: str
    stop_name: str | None
    total_canceled: int


@dataclass(frozen=True)
class OgStats:
    on_time_pct: float | None
    avg_delay_s: int | None
    canceled_count: int
    late_count: int
    slight_delay_count: int
    early_count: int
    on_time_count: int
    scheduled_count: int
    no_data_count: int
    total_evaluated: int
    total_trips: int
    verdict_label: str
    verdict_tone: VerdictTone
    worst_trip: WorstTripStats | None


def parse_period_spec(mode: str, value: str) -> PeriodSpec:
    """Parse a Dutch period URL segment into a canonical PeriodSpec.

    Supported formats:
    - mode="dag",   value="YYYY-MM-DD"
    - mode="week",  value="YYYY-ww" or "YYYY-Www" (canonicalized to "YYYY-ww")
    - mode="maand", value="YYYY-MM"
    """
    raw_value = value.strip()

    if mode == "dag":
        m = _DAY_RE.match(raw_value)
        if not m:
            raise ValueError(f"Invalid dag value '{value}': expected YYYY-MM-DD")
        try:
            d = date.fromisoformat(raw_value)
        except ValueError as exc:
            raise ValueError(f"Invalid dag value '{value}': {exc}") from exc
        wd = WEEKDAYS_NL_LONG[d.weekday()].capitalize()
        mon = MONTHS_NL_LONG[d.month - 1]
        label = f"{wd} {d.day} {mon} {d.year}"
        iso = d.isoformat()
        return PeriodSpec(
            mode="dag",
            value=iso,
            date_from=iso,
            date_to=iso,
            label=label,
        )

    if mode == "week":
        m = _WEEK_RE.match(raw_value)
        if not m:
            raise ValueError(f"Invalid week value '{value}': expected YYYY-ww")
        year = int(m.group(1))
        week = int(m.group(2))
        try:
            monday = date.fromisocalendar(year, week, 1)
            sunday = date.fromisocalendar(year, week, 7)
        except ValueError as exc:
            raise ValueError(f"Invalid ISO week '{value}': {exc}") from exc

        canonical = f"{year:04d}-{week:02d}"
        if monday.year == sunday.year and monday.month == sunday.month:
            range_str = (
                f"{monday.day}\u2013{sunday.day} "
                f"{MONTHS_NL_SHORT[sunday.month - 1]} {sunday.year}"
            )
        elif monday.year == sunday.year:
            range_str = (
                f"{monday.day} {MONTHS_NL_SHORT[monday.month - 1]}\u2013"
                f"{sunday.day} {MONTHS_NL_SHORT[sunday.month - 1]} {sunday.year}"
            )
        else:
            range_str = (
                f"{monday.day} {MONTHS_NL_SHORT[monday.month - 1]} {monday.year}\u2013"
                f"{sunday.day} {MONTHS_NL_SHORT[sunday.month - 1]} {sunday.year}"
            )
        label = f"Week {week} \u00b7 {range_str}"
        return PeriodSpec(
            mode="week",
            value=canonical,
            date_from=monday.isoformat(),
            date_to=sunday.isoformat(),
            label=label,
        )

    if mode == "maand":
        m = _MONTH_RE.match(raw_value)
        if not m:
            raise ValueError(f"Invalid maand value '{value}': expected YYYY-MM")
        year = int(m.group(1))
        month = int(m.group(2))
        if month < 1 or month > 12:
            raise ValueError(f"Invalid maand value '{value}': month must be 01..12")
        first = date(year, month, 1)
        last_day = calendar.monthrange(year, month)[1]
        last = date(year, month, last_day)
        canonical = f"{year:04d}-{month:02d}"
        label = f"{MONTHS_NL_LONG[month - 1].capitalize()} {year}"
        return PeriodSpec(
            mode="maand",
            value=canonical,
            date_from=first.isoformat(),
            date_to=last.isoformat(),
            label=label,
        )

    raise ValueError(f"Invalid period mode '{mode}': expected 'dag', 'week', or 'maand'")


def get_delay_violation_seconds(delay_s: int) -> int:
    """Seconds outside the Dutch OV on-time window [-60s, +180s]."""
    if delay_s > 180:
        return delay_s - 180
    if delay_s < -60:
        return -60 - delay_s
    return 0


def is_delay_worse(candidate_s: int, current_s: int) -> bool:
    """Return True if candidate_s is strictly worse than current_s."""
    cand_viol = get_delay_violation_seconds(candidate_s)
    curr_viol = get_delay_violation_seconds(current_s)
    if cand_viol != curr_viol:
        return cand_viol > curr_viol

    cand_abs = abs(candidate_s)
    curr_abs = abs(current_s)
    if cand_abs != curr_abs:
        return cand_abs > curr_abs

    return candidate_s > current_s


def classify_delay_seconds(
    delay_s: int,
) -> Literal["early", "on_time", "slight_delay", "late"]:
    if delay_s < -60:
        return "early"
    if delay_s <= 180:
        return "on_time"
    if delay_s <= 300:
        return "slight_delay"
    return "late"


def get_verdict(on_time_pct: float | None, total_evaluated: int) -> tuple[str, VerdictTone]:
    if total_evaluated == 0 or on_time_pct is None:
        return "Nog geen metingen", "neutral"
    if on_time_pct >= 90:
        return "Wonder boven wonder", "great"
    if on_time_pct >= 75:
        return "Kan ermee door", "ok"
    if on_time_pct >= 60:
        return "Reken er maar niet op", "warn"
    return "Loop maar alvast", "bad"


def format_pct_nl(pct: float | None) -> str:
    if pct is None:
        return "\u2014"
    return f"{pct:.1f}".replace(".", ",") + "%"


def format_delay_nl(delay_s: int | None) -> str:
    if delay_s is None:
        return "\u2014"
    if delay_s == 0:
        return "0s"
    sign = "+" if delay_s > 0 else "-"
    total = abs(delay_s)
    mins, secs = divmod(total, 60)
    if mins == 0:
        return f"{sign}{secs}s"
    if secs == 0:
        return f"{sign}{mins}m"
    return f"{sign}{mins}m {secs:02d}s"


def _format_hm(iso_str: str) -> str:
    try:
        dt = datetime.fromisoformat(iso_str).astimezone(AMSTERDAM_TZ)
        return dt.strftime("%H:%M")
    except ValueError:
        m = re.search(r"T(\d{2}:\d{2})", iso_str)
        return m.group(1) if m else iso_str


def _format_short_date_nl(date_str: str) -> str:
    try:
        d = date.fromisoformat(date_str)
        return f"{d.day} {MONTHS_NL_SHORT[d.month - 1]}"
    except ValueError:
        return date_str


def _get_direction_label(trip: TripSummary) -> str:
    if trip.headsign and trip.headsign.strip():
        return trip.headsign.strip()
    if trip.direction_id == 0:
        return "Maria Hoop"
    if trip.direction_id == 1:
        return "Echt Station"
    return "Lijn 60"


def _find_trip_worst_stop(trip: TripSummary) -> tuple[int | None, StopDelay | None]:
    candidates: list[StopDelay] = []
    ks = trip.key_stops
    for s in (ks.start, ks.haverterstraat, ks.marisheem, ks.end, trip.earliest_stop, trip.latest_stop):
        if s is not None and s.delay_s is not None:
            candidates.append(s)

    worst_delay: int | None = None
    worst_stop: StopDelay | None = None
    for stop in candidates:
        assert stop.delay_s is not None
        if worst_delay is None or is_delay_worse(stop.delay_s, worst_delay):
            worst_delay = stop.delay_s
            worst_stop = stop
    return worst_delay, worst_stop


def compute_og_stats(days_input: DaysResponse | list[DaySummary]) -> OgStats:
    days = days_input.days if isinstance(days_input, DaysResponse) else days_input

    canceled_count = 0
    late_count = 0
    slight_delay_count = 0
    early_count = 0
    on_time_count = 0
    scheduled_count = 0
    no_data_count = 0
    total_trips = 0

    delay_sum = 0
    delay_count = 0

    latest_canceled: tuple[str, TripSummary] | None = None
    worst_non_canceled: tuple[str, TripSummary, EvaluatedCategory, int, StopDelay | None] | None = None

    for day in days:
        for trip in day.trips:
            total_trips += 1

            if trip.status == "scheduled":
                scheduled_count += 1
                continue
            if trip.status == "no_data":
                no_data_count += 1
                continue
            if trip.status == "canceled":
                canceled_count += 1
                if (
                    latest_canceled is None
                    or trip.scheduled_start >= latest_canceled[1].scheduled_start
                ):
                    latest_canceled = (day.date, trip)
                continue

            # observed or in_progress
            worst_delay, worst_stop = _find_trip_worst_stop(trip)
            if worst_delay is None:
                no_data_count += 1
                continue

            category = classify_delay_seconds(worst_delay)
            if category == "early":
                early_count += 1
            elif category == "on_time":
                on_time_count += 1
            elif category == "slight_delay":
                slight_delay_count += 1
            else:
                late_count += 1

            delay_sum += worst_delay
            delay_count += 1

            if worst_non_canceled is None:
                worst_non_canceled = (day.date, trip, category, worst_delay, worst_stop)
            else:
                prev_delay = worst_non_canceled[3]
                prev_start = worst_non_canceled[1].scheduled_start
                if is_delay_worse(worst_delay, prev_delay) or (
                    worst_delay == prev_delay and trip.scheduled_start > prev_start
                ):
                    worst_non_canceled = (day.date, trip, category, worst_delay, worst_stop)

    total_evaluated = (
        canceled_count + late_count + slight_delay_count + early_count + on_time_count
    )
    on_time_pct = (on_time_count / total_evaluated) * 100.0 if total_evaluated > 0 else None
    avg_delay_s = round(delay_sum / delay_count) if delay_count > 0 else None

    worst_trip: WorstTripStats | None = None
    if latest_canceled is not None:
        c_date, c_trip = latest_canceled
        worst_trip = WorstTripStats(
            date=c_date,
            category="canceled",
            delay_s=None,
            headsign=_get_direction_label(c_trip),
            scheduled_start_hm=_format_hm(c_trip.scheduled_start),
            stop_name=None,
            total_canceled=canceled_count,
        )
    elif worst_non_canceled is not None:
        w_date, w_trip, w_cat, w_delay, w_stop = worst_non_canceled
        worst_trip = WorstTripStats(
            date=w_date,
            category=w_cat,
            delay_s=w_delay,
            headsign=_get_direction_label(w_trip),
            scheduled_start_hm=_format_hm(w_trip.scheduled_start),
            stop_name=w_stop.stop_name if w_stop is not None else None,
            total_canceled=0,
        )

    verdict_label, verdict_tone = get_verdict(on_time_pct, total_evaluated)

    return OgStats(
        on_time_pct=on_time_pct,
        avg_delay_s=avg_delay_s,
        canceled_count=canceled_count,
        late_count=late_count,
        slight_delay_count=slight_delay_count,
        early_count=early_count,
        on_time_count=on_time_count,
        scheduled_count=scheduled_count,
        no_data_count=no_data_count,
        total_evaluated=total_evaluated,
        total_trips=total_trips,
        verdict_label=verdict_label,
        verdict_tone=verdict_tone,
        worst_trip=worst_trip,
    )


def _load_font(
    candidates: tuple[str, ...],
    size: int,
) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    for filename in candidates:
        for directory in _FONT_DIRS:
            path = directory / filename
            if path.is_file():
                try:
                    return ImageFont.truetype(str(path), size=size)
                except OSError:
                    continue
    try:
        return ImageFont.load_default(size=size)
    except TypeError:
        return ImageFont.load_default()


def _truncate_text(
    draw: ImageDraw.ImageDraw,
    text: str,
    font: ImageFont.FreeTypeFont | ImageFont.ImageFont,
    max_width: int,
) -> str:
    if draw.textlength(text, font=font) <= max_width:
        return text
    ellipsis = "\u2026"
    lo, hi = 0, len(text)
    while lo < hi:
        mid = (lo + hi + 1) // 2
        if draw.textlength(text[:mid] + ellipsis, font=font) <= max_width:
            lo = mid
        else:
            hi = mid - 1
    return text[:lo].rstrip() + ellipsis


def _tone_color(tone: VerdictTone) -> tuple[int, int, int]:
    if tone == "great":
        return (52, 211, 153)   # emerald-400
    if tone == "ok":
        return (56, 189, 248)   # sky-400
    if tone == "warn":
        return (251, 191, 36)   # amber-400
    if tone == "bad":
        return (248, 113, 113)  # red-400
    return (203, 213, 225)      # slate-300


def render_og_image(spec: PeriodSpec, stats: OgStats) -> bytes:
    """Render a 1200x630 dark Dutch shame-board PNG card for Open Graph embeds."""
    bg_color = (15, 23, 42)         # #0f172a slate-900
    card_bg = (30, 41, 59)          # #1e293b slate-800
    card_border = (51, 65, 85)      # #334155 slate-700
    strip_bg = (23, 33, 52)         # deep slate card
    teal_bg = (13, 148, 136)        # #0d9488 teal-600
    hazard_yellow = (250, 204, 21)  # #facc15 yellow-400
    hazard_red = (220, 38, 38)      # #dc2626 red-600
    text_white = (248, 250, 252)    # #f8fafc slate-50
    text_muted = (148, 163, 184)    # #94a3b8 slate-400
    text_light = (203, 213, 225)    # #cbd5e1 slate-300

    img = Image.new("RGB", (OG_WIDTH, OG_HEIGHT), color=bg_color)
    draw = ImageDraw.Draw(img)

    # Top 18px yellow/red diagonal hazard stripe
    stripe_h = 18
    draw.rectangle([(0, 0), (OG_WIDTH, stripe_h)], fill=hazard_yellow)
    stripe_w = 28
    for x in range(-stripe_h, OG_WIDTH + stripe_w, stripe_w * 2):
        draw.polygon(
            [
                (x, stripe_h),
                (x + stripe_w, stripe_h),
                (x + stripe_w + stripe_h, 0),
                (x + stripe_h, 0),
            ],
            fill=hazard_red,
        )

    # Fonts
    font_badge = _load_font(("DejaVuSans-Bold.ttf",), 24)
    font_route = _load_font(("DejaVuSans-Bold.ttf",), 22)
    font_period = _load_font(("DejaVuSans.ttf",), 24)
    font_verdict = _load_font(("DejaVuSans-Bold.ttf",), 54)
    font_sub = _load_font(("DejaVuSans.ttf",), 22)
    font_kpi_label = _load_font(("DejaVuSans-Bold.ttf",), 18)
    font_kpi_val = _load_font(("DejaVuSansMono-Bold.ttf", "DejaVuSans-Bold.ttf"), 50)
    font_strip_tag = _load_font(("DejaVuSans-Bold.ttf",), 16)
    font_strip_val = _load_font(("DejaVuSansMono-Bold.ttf", "DejaVuSans-Bold.ttf"), 32)
    font_strip_detail = _load_font(("DejaVuSans.ttf",), 22)

    pad_x = 56

    # Header row: LIJN 60 pill + route + period label
    header_y = 52
    pill_text = "LIJN 60"
    pill_w = int(draw.textlength(pill_text, font=font_badge)) + 36
    pill_h = 44
    draw.rounded_rectangle(
        [(pad_x, header_y), (pad_x + pill_w, header_y + pill_h)],
        radius=10,
        fill=teal_bg,
    )
    draw.text(
        (pad_x + 18, header_y + 8),
        pill_text,
        font=font_badge,
        fill=text_white,
    )

    route_x = pad_x + pill_w + 20
    draw.text(
        (route_x, header_y + 10),
        "ECHT STATION \u2194 MARIA HOOP",
        font=font_route,
        fill=text_light,
    )

    period_text = _truncate_text(draw, spec.label, font_period, 420)
    period_w = draw.textlength(period_text, font=font_period)
    draw.text(
        (OG_WIDTH - pad_x - period_w, header_y + 9),
        period_text,
        font=font_period,
        fill=text_muted,
    )

    # Verdict headline
    verdict_color = _tone_color(stats.verdict_tone)
    verdict_y = 128
    verdict_text = _truncate_text(
        draw, stats.verdict_label, font_verdict, OG_WIDTH - 2 * pad_x
    )
    draw.text((pad_x, verdict_y), verdict_text, font=font_verdict, fill=verdict_color)

    if stats.total_evaluated > 0:
        rit_word = "rit" if stats.total_evaluated == 1 else "ritten"
        sub_text = (
            f"{stats.total_evaluated} gemeten {rit_word} \u00b7 "
            f"NL OV-norm (-1m tot +3m)"
        )
    else:
        sub_text = "Nog geen voltooide of lopende ritten gemeten in deze periode"
    draw.text((pad_x, verdict_y + 72), sub_text, font=font_sub, fill=text_muted)

    # 3 KPI boxes
    kpi_y = 252
    kpi_h = 166
    kpi_gap = 24
    kpi_w = (OG_WIDTH - 2 * pad_x - 2 * kpi_gap) // 3

    avg_color = text_white
    if stats.avg_delay_s is not None:
        if stats.avg_delay_s > 180 or stats.avg_delay_s < -60:
            avg_color = (248, 113, 113)
        elif stats.avg_delay_s > 60:
            avg_color = (251, 191, 36)
        else:
            avg_color = (52, 211, 153)

    canceled_color = (248, 113, 113) if stats.canceled_count > 0 else (52, 211, 153)
    if stats.total_evaluated == 0:
        canceled_color = text_muted

    kpis = [
        ("OP TIJD", format_pct_nl(stats.on_time_pct), verdict_color),
        ("GEM. AFWIJKING", format_delay_nl(stats.avg_delay_s), avg_color),
        ("UITGEVALLEN", str(stats.canceled_count), canceled_color),
    ]

    for idx, (label, val, color) in enumerate(kpis):
        x0 = pad_x + idx * (kpi_w + kpi_gap)
        x1 = x0 + kpi_w
        draw.rounded_rectangle(
            [(x0, kpi_y), (x1, kpi_y + kpi_h)],
            radius=16,
            fill=card_bg,
            outline=card_border,
            width=2,
        )
        draw.text((x0 + 26, kpi_y + 24), label, font=font_kpi_label, fill=text_muted)
        draw.text((x0 + 26, kpi_y + 70), val, font=font_kpi_val, fill=color)

    # Bottom "SLECHTSTE RIT" strip
    strip_y = 454
    strip_h = 128
    strip_x0 = pad_x
    strip_x1 = OG_WIDTH - pad_x

    accent_color = card_border
    if stats.worst_trip is not None:
        if stats.worst_trip.category in ("canceled", "late"):
            accent_color = (239, 68, 68)    # red-500
        elif stats.worst_trip.category in ("slight_delay", "early"):
            accent_color = (245, 158, 11)   # amber-500
        else:
            accent_color = (16, 185, 129)   # emerald-500

    draw.rounded_rectangle(
        [(strip_x0, strip_y), (strip_x1, strip_y + strip_h)],
        radius=16,
        fill=strip_bg,
        outline=card_border,
        width=2,
    )
    # Left accent bar
    draw.rounded_rectangle(
        [(strip_x0, strip_y), (strip_x0 + 10, strip_y + strip_h)],
        radius=4,
        fill=accent_color,
    )

    tag_x = strip_x0 + 30
    tag_y = strip_y + 20
    draw.text((tag_x, tag_y), "SLECHTSTE RIT", font=font_strip_tag, fill=text_muted)

    if stats.worst_trip is None:
        draw.text(
            (tag_x, strip_y + 58),
            "Nog geen gemeten ritten in deze periode",
            font=font_strip_detail,
            fill=text_light,
        )
    else:
        wt = stats.worst_trip
        if wt.category == "canceled":
            badge_str = "UITGEVALLEN"
            badge_col = (248, 113, 113)
        else:
            badge_str = format_delay_nl(wt.delay_s)
            badge_col = accent_color

        val_y = strip_y + 52
        draw.text((tag_x, val_y), badge_str, font=font_strip_val, fill=badge_col)
        badge_w = int(draw.textlength(badge_str, font=font_strip_val))

        parts: list[str] = [f"Richting {wt.headsign}"]
        if spec.mode == "dag":
            parts.append(wt.scheduled_start_hm)
        else:
            parts.append(f"{_format_short_date_nl(wt.date)} {wt.scheduled_start_hm}")
        if wt.stop_name:
            parts.append(wt.stop_name)
        elif wt.category == "canceled" and wt.total_canceled > 1:
            parts.append(f"{wt.total_canceled} uitgevallen ritten totaal")

        detail_str = " \u00b7 ".join(parts)
        detail_x = tag_x + badge_w + 24
        max_detail_w = strip_x1 - 24 - detail_x
        detail_str = _truncate_text(draw, detail_str, font_strip_detail, max(120, max_detail_w))
        draw.text((detail_x, strip_y + 60), detail_str, font=font_strip_detail, fill=text_white)

    buf = io.BytesIO()
    img.save(buf, format="PNG", optimize=True)
    return buf.getvalue()


def render_embed_html(spec: PeriodSpec, stats: OgStats, public_origin: str) -> str:
    """Render minimal HTML with Open Graph & Twitter meta tags for social crawlers."""
    origin = public_origin.rstrip("/")
    page_url = f"{origin}/{spec.mode}/{spec.value}"
    image_url = f"{origin}/api/og/{spec.mode}/{spec.value}.png"

    if stats.total_evaluated > 0 and stats.on_time_pct is not None:
        title = f"Lijn 60 \u00b7 {spec.label} \u2014 {stats.verdict_label}"
        desc_parts = [
            f"{format_pct_nl(stats.on_time_pct)} op tijd",
            f"gem. {format_delay_nl(stats.avg_delay_s)}",
            f"{stats.canceled_count} uitgevallen",
        ]
        if stats.worst_trip is not None:
            wt = stats.worst_trip
            if wt.category == "canceled":
                desc_parts.append(
                    f"slechtste rit: uitgevallen ({wt.scheduled_start_hm} richting {wt.headsign})"
                )
            else:
                stop_suffix = f" bij {wt.stop_name}" if wt.stop_name else ""
                desc_parts.append(
                    f"slechtste rit: {format_delay_nl(wt.delay_s)} "
                    f"({wt.scheduled_start_hm} richting {wt.headsign}{stop_suffix})"
                )
        description = " | ".join(desc_parts)
    else:
        title = f"Lijn 60 \u00b7 {spec.label} \u2014 Nog geen metingen"
        description = (
            "Vertragingstracker voor Arriva Limburg Lijn 60 (Echt Station \u2194 Maria Hoop). "
            "Nog geen gemeten ritten in deze periode."
        )

    esc_title = html.escape(title, quote=True)
    esc_desc = html.escape(description, quote=True)
    esc_url = html.escape(page_url, quote=True)
    esc_image = html.escape(image_url, quote=True)

    return (
        "<!doctype html>\n"
        '<html lang="nl">\n'
        "<head>\n"
        '  <meta charset="utf-8">\n'
        f"  <title>{esc_title}</title>\n"
        f'  <meta name="description" content="{esc_desc}">\n'
        '  <meta property="og:type" content="website">\n'
        '  <meta property="og:site_name" content="Lijn 60">\n'
        f'  <meta property="og:title" content="{esc_title}">\n'
        f'  <meta property="og:description" content="{esc_desc}">\n'
        f'  <meta property="og:url" content="{esc_url}">\n'
        f'  <meta property="og:image" content="{esc_image}">\n'
        f'  <meta property="og:image:width" content="{OG_WIDTH}">\n'
        f'  <meta property="og:image:height" content="{OG_HEIGHT}">\n'
        '  <meta name="twitter:card" content="summary_large_image">\n'
        f'  <meta name="twitter:title" content="{esc_title}">\n'
        f'  <meta name="twitter:description" content="{esc_desc}">\n'
        f'  <meta name="twitter:image" content="{esc_image}">\n'
        "</head>\n"
        "<body>\n"
        f'  <h1>{esc_title}</h1>\n'
        f'  <p>{esc_desc}</p>\n'
        f'  <p><a href="{esc_url}">Bekijk op Lijn 60</a></p>\n'
        "</body>\n"
        "</html>\n"
    )

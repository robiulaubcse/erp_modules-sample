from datetime import datetime, time, timedelta

from django.utils import timezone


SEWING_BREAK_START_HOUR = 13
SEWING_BREAK_END_HOUR = 14
PAUSE_HISTORY_TOLERANCE_MS = 5000


def _zero_stats():
    return {
        "raw_elapsed_ms": 0,
        "break_excluded_ms": 0,
        "effective_elapsed_ms": 0,
        "current_pause_ms": 0,
        "total_paused_ms": 0,
        "effective_paused_ms": 0,
        "net_duration_ms": 0,
    }


def _to_datetime(value):
    if isinstance(value, datetime):
        result = value
    elif isinstance(value, str):
        try:
            result = datetime.fromisoformat(value.replace("Z", "+00:00"))
        except ValueError:
            return None
    else:
        return None

    if timezone.is_naive(result):
        result = timezone.make_aware(
            result,
            timezone.get_current_timezone(),
        )

    return result


def get_excluded_sewing_break_ms(start, end):
    """
    Calculate overlap with the daily 13:00-14:00 local sewing break.
    """
    start = _to_datetime(start)
    end = _to_datetime(end)

    if not start or not end or end <= start:
        return 0

    local_start = timezone.localtime(start)
    local_end = timezone.localtime(end)

    current_date = local_start.date()
    final_date = local_end.date()
    excluded_ms = 0

    while current_date <= final_date:
        break_start = timezone.make_aware(
            datetime.combine(
                current_date,
                time(SEWING_BREAK_START_HOUR, 0),
            ),
            timezone.get_current_timezone(),
        )

        break_end = timezone.make_aware(
            datetime.combine(
                current_date,
                time(SEWING_BREAK_END_HOUR, 0),
            ),
            timezone.get_current_timezone(),
        )

        overlap_start = max(start, break_start)
        overlap_end = min(end, break_end)

        if overlap_end > overlap_start:
            excluded_ms += int(
                (overlap_end - overlap_start).total_seconds() * 1000
            )

        current_date += timedelta(days=1)

    return excluded_ms


def is_within_excluded_sewing_break(timestamp=None):
    timestamp = timestamp or timezone.now()
    timestamp = _to_datetime(timestamp)

    if not timestamp:
        return False

    local_time = timezone.localtime(timestamp).time()

    return (
        time(SEWING_BREAK_START_HOUR, 0)
        <= local_time
        < time(SEWING_BREAK_END_HOUR, 0)
    )


def calculate_plan_sewing_time_stats(plan, reference_now=None):
    """
    Calculate effective sewing duration excluding:
    - Daily 13:00-14:00 break
    - Manual pauses
    - Active pause when sewing is currently PAUSED

    Admin-adjusted total pause minutes are preserved.
    """
    if not plan.sewing_started_at:
        return _zero_stats()

    start = _to_datetime(plan.sewing_started_at)
    end = _to_datetime(
        plan.sewing_completed_at or reference_now or timezone.now()
    )

    if not start or not end or end <= start:
        return _zero_stats()

    raw_elapsed_ms = int(
        (end - start).total_seconds() * 1000
    )

    break_excluded_ms = get_excluded_sewing_break_ms(start, end)

    effective_elapsed_ms = max(
        0,
        raw_elapsed_ms - break_excluded_ms,
    )

    history = plan.sewing_pause_history or []

    if not isinstance(history, list):
        history = []

    completed_entries = [
        entry
        for entry in history
        if (
            isinstance(entry, dict)
            and entry.get("pausedAt")
            and entry.get("resumedAt")
        )
    ]

    history_raw_ms = 0
    history_effective_ms = 0

    for entry in completed_entries:
        pause_start = _to_datetime(entry.get("pausedAt"))
        pause_end = _to_datetime(entry.get("resumedAt"))

        if not pause_start or not pause_end:
            continue

        pause_start = max(start, pause_start)
        pause_end = min(end, pause_end)

        if pause_end <= pause_start:
            continue

        pause_raw_ms = int(
            (pause_end - pause_start).total_seconds() * 1000
        )

        pause_break_ms = get_excluded_sewing_break_ms(
            pause_start,
            pause_end,
        )

        history_raw_ms += pause_raw_ms
        history_effective_ms += max(
            0,
            pause_raw_ms - pause_break_ms,
        )

    base_total_paused_ms = max(
        0,
        int(plan.sewing_total_paused_ms or 0),
    )

    effective_completed_paused_ms = base_total_paused_ms

    if completed_entries:
        difference = abs(
            base_total_paused_ms - history_raw_ms
        )

        if difference < PAUSE_HISTORY_TOLERANCE_MS:
            effective_completed_paused_ms = history_effective_ms

        elif base_total_paused_ms > history_raw_ms:
            effective_completed_paused_ms = (
                history_effective_ms
                + base_total_paused_ms
                - history_raw_ms
            )

        else:
            effective_completed_paused_ms = min(
                base_total_paused_ms,
                history_effective_ms,
            )

    current_pause_ms = 0
    effective_current_pause_ms = 0

    if plan.sewing_status == "PAUSED" and plan.sewing_paused_at:
        pause_start = _to_datetime(plan.sewing_paused_at)

        if pause_start:
            pause_start = max(start, pause_start)
            pause_end = max(pause_start, end)

            if pause_end > pause_start:
                current_pause_ms = int(
                    (pause_end - pause_start).total_seconds() * 1000
                )

                current_pause_break_ms = get_excluded_sewing_break_ms(
                    pause_start,
                    pause_end,
                )

                effective_current_pause_ms = max(
                    0,
                    current_pause_ms - current_pause_break_ms,
                )

    total_paused_ms = (
        base_total_paused_ms + current_pause_ms
    )

    effective_paused_ms = (
        effective_completed_paused_ms
        + effective_current_pause_ms
    )

    net_duration_ms = max(
        0,
        effective_elapsed_ms - effective_paused_ms,
    )

    return {
        "raw_elapsed_ms": raw_elapsed_ms,
        "break_excluded_ms": break_excluded_ms,
        "effective_elapsed_ms": effective_elapsed_ms,
        "current_pause_ms": current_pause_ms,
        "total_paused_ms": total_paused_ms,
        "effective_paused_ms": effective_paused_ms,
        "net_duration_ms": net_duration_ms,
    }


def format_compact_sewing_duration(plan):
    """
    Return completed sewing duration as 45m, 1h 20m, or 2h.
    """
    if not plan.sewing_started_at or not plan.sewing_completed_at:
        return None

    start = _to_datetime(plan.sewing_started_at)
    end = _to_datetime(plan.sewing_completed_at)

    if not start or not end or end < start:
        return None

    stats = calculate_plan_sewing_time_stats(
        plan,
        reference_now=end,
    )

    diff_minutes = round(stats["net_duration_ms"] / 60000)

    if diff_minutes < 60:
        return f"{diff_minutes}m"

    hours = diff_minutes // 60
    minutes = diff_minutes % 60

    return (
        f"{hours}h {minutes}m"
        if minutes
        else f"{hours}h"
    )

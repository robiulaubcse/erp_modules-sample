
from django.utils import timezone

from accounts.permissions import is_cutman_admin

from cutting.models import CutPlan


# ============================================================
# USER / ROLE HELPERS
# ============================================================

def is_active_user(user):
    return bool(
        user
        and user.is_authenticated
        and user.is_active
    )


def get_preset_code(user):
    if not is_active_user(user):
        return None

    return getattr(user.role_preset, "code", None)


def has_role_permission(user, role_code, permission):
    return (
        is_active_user(user)
        and user.role_accesses.filter(
            role__code=role_code,
            permission=permission,
        ).exists()
    )


def is_production_admin(user):
    return (
        is_active_user(user)
        and is_cutman_admin(user)
    )


def is_production_ie(user):
    return (
        is_active_user(user)
        and get_preset_code(user) == "IE"
    )


# ============================================================
# SEWING PERMISSIONS
# ============================================================

def can_view_sewing(user):
    return (
        is_production_admin(user)
        or is_production_ie(user)
        or has_role_permission(
            user,
            "SEWING",
            "VIEW",
        )
        or has_role_permission(
            user,
            "SEWING",
            "EDIT",
        )
    )


def can_edit_sewing(user):
    return (
        is_production_admin(user)
        or has_role_permission(
            user,
            "SEWING",
            "EDIT",
        )
    )


def can_admin_edit_stage(user):
    return (
        is_production_admin(user)
        or is_production_ie(user)
    )


# ============================================================
# ACTOR INFORMATION
# ============================================================

def get_actor_name(user):
    return (
        (getattr(user, "display_name", "") or "").strip()
        or (getattr(user, "email", "") or "").strip()
        or (getattr(user, "login_slug", "") or "").strip()
    )


# ============================================================
# SEWING STATUS HELPERS
# ============================================================

def get_sewing_status(plan):
    return plan.sewing_status or CutPlan.SewingStatus.NOT_STARTED


def get_pause_history(plan):
    history = plan.sewing_pause_history or []

    if not isinstance(history, list):
        return []

    return list(history)


def get_pause_duration_ms(paused_at, resumed_at):
    if not paused_at or not resumed_at:
        return 0

    duration = (
        resumed_at - paused_at
    ).total_seconds() * 1000

    return max(0, int(duration))


# ============================================================
# SEWING START
# ============================================================

def start_sewing(plan, user, now=None):
    now = now or timezone.now()

    if plan.status != CutPlan.Status.COMPLETED:
        raise ValueError(
            "Sewing can only start after cutting is completed."
        )

    current_status = get_sewing_status(plan)

    if current_status != CutPlan.SewingStatus.NOT_STARTED:
        raise ValueError(
            "Sewing has already started."
        )

    plan.sewing_status = CutPlan.SewingStatus.IN_PROGRESS
    plan.sewing_started_at = now
    plan.sewing_started_by = get_actor_name(user)

    plan.sewing_paused_at = None
    plan.sewing_paused_by = ""

    plan.sewing_total_paused_ms = 0
    plan.sewing_pause_history = []

    plan.save(
        update_fields=[
            "sewing_status",
            "sewing_started_at",
            "sewing_started_by",
            "sewing_paused_at",
            "sewing_paused_by",
            "sewing_total_paused_ms",
            "sewing_pause_history",
            "updated_at",
        ]
    )

    plan.order.sewing_start_date = timezone.localdate(now)

    plan.order.save(
        update_fields=[
            "sewing_start_date",
            "updated_at",
        ]
    )

    return plan


# ============================================================
# SEWING PAUSE
# ============================================================

def pause_sewing(plan, user, now=None):
    now = now or timezone.now()

    if get_sewing_status(plan) != CutPlan.SewingStatus.IN_PROGRESS:
        raise ValueError(
            "Only an in-progress sewing plan can be paused."
        )

    actor = get_actor_name(user)

    history = get_pause_history(plan)

    history.append({
        "pausedAt": now.isoformat(),
        "pausedBy": actor,
    })

    plan.sewing_status = CutPlan.SewingStatus.PAUSED
    plan.sewing_paused_at = now
    plan.sewing_paused_by = actor
    plan.sewing_pause_history = history

    plan.save(
        update_fields=[
            "sewing_status",
            "sewing_paused_at",
            "sewing_paused_by",
            "sewing_pause_history",
            "updated_at",
        ]
    )

    return plan


# ============================================================
# SEWING RESUME
# ============================================================

def resume_sewing(plan, user, now=None):
    now = now or timezone.now()

    if get_sewing_status(plan) != CutPlan.SewingStatus.PAUSED:
        raise ValueError(
            "Only a paused sewing plan can be resumed."
        )

    if not plan.sewing_paused_at:
        raise ValueError(
            "Pause start time is missing."
        )

    paused_duration = get_pause_duration_ms(
        plan.sewing_paused_at,
        now,
    )

    history = get_pause_history(plan)

    if history:
        last_entry = history[-1]

        if (
            isinstance(last_entry, dict)
            and not last_entry.get("resumedAt")
        ):
            last_entry["resumedAt"] = now.isoformat()
            last_entry["resumedBy"] = get_actor_name(user)

    plan.sewing_total_paused_ms += paused_duration

    plan.sewing_pause_history = history
    plan.sewing_status = CutPlan.SewingStatus.IN_PROGRESS

    plan.sewing_paused_at = None
    plan.sewing_paused_by = ""

    plan.save(
        update_fields=[
            "sewing_total_paused_ms",
            "sewing_pause_history",
            "sewing_status",
            "sewing_paused_at",
            "sewing_paused_by",
            "updated_at",
        ]
    )

    return plan


# ============================================================
# SEWING COMPLETE
# ============================================================

def complete_sewing(plan, user, now=None):
    now = now or timezone.now()

    current_status = get_sewing_status(plan)

    if current_status not in (
        CutPlan.SewingStatus.IN_PROGRESS,
        CutPlan.SewingStatus.PAUSED,
    ):
        raise ValueError(
            "Only an active sewing plan can be completed."
        )

    total_paused = plan.sewing_total_paused_ms or 0
    history = get_pause_history(plan)

    if current_status == CutPlan.SewingStatus.PAUSED:

        if not plan.sewing_paused_at:
            raise ValueError(
                "Pause start time is missing."
            )

        total_paused += get_pause_duration_ms(
            plan.sewing_paused_at,
            now,
        )

        if history:
            last_entry = history[-1]

            if (
                isinstance(last_entry, dict)
                and not last_entry.get("resumedAt")
            ):
                last_entry["resumedAt"] = now.isoformat()
                last_entry["resumedBy"] = get_actor_name(user)

    plan.sewing_status = CutPlan.SewingStatus.COMPLETED
    plan.sewing_completed_at = now
    plan.sewing_completed_by = get_actor_name(user)

    plan.sewing_paused_at = None
    plan.sewing_paused_by = ""

    plan.sewing_total_paused_ms = total_paused
    plan.sewing_pause_history = history

    plan.save(
        update_fields=[
            "sewing_status",
            "sewing_completed_at",
            "sewing_completed_by",
            "sewing_paused_at",
            "sewing_paused_by",
            "sewing_total_paused_ms",
            "sewing_pause_history",
            "updated_at",
        ]
    )

    plan.order.sewing_end_date = timezone.localdate(now)

    plan.order.save(
        update_fields=[
            "sewing_end_date",
            "updated_at",
        ]
    )

    return plan

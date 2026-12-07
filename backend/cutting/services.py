
from decimal import Decimal

from accounts.permissions import is_cutman_admin


ACTIVE_PLAN_STATUSES = ("PLANNED", "IN_PROGRESS")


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


def is_cutting_admin(user):
    return is_active_user(user) and is_cutman_admin(user)


def is_cutting_ie(user):
    return (
        is_active_user(user)
        and get_preset_code(user) == "IE"
    )


def has_cutting_role_edit(user, role_code):
    return (
        is_active_user(user)
        and user.role_accesses.filter(
            role__code=role_code,
            permission="EDIT",
        ).exists()
    )


def can_create_cut_plan(user):
    return (
        is_cutting_admin(user)
        or (
            has_cutting_role_edit(user, "PLANNER")
            and get_preset_code(user) == "PLANNER"
        )
    )


def can_cancel_cut_plan(user):
    return (
        is_cutting_admin(user)
        or is_cutting_ie(user)
        or (
            has_cutting_role_edit(user, "PLANNER")
            and get_preset_code(user) == "PLANNER"
        )
    )


def can_start_cut_job(user):
    return (
        is_cutting_admin(user)
        or (
            has_cutting_role_edit(user, "CUTTER")
            and get_preset_code(user) == "CUTTER"
        )
    )


def can_complete_cut_job(user):
    return can_start_cut_job(user)


def normalize_style_code(value):
    return str(value or "").strip().upper()


def get_missing_trims(order):
    from trims.models import TrimItem

    required_types = {
        TrimItem.TrimType.THREAD: "Sewing Thread",
        TrimItem.TrimType.ZIPPER: "Zipper",
        TrimItem.TrimType.POLY: "Poly Bags",
        TrimItem.TrimType.BUTTON: "Buttons",
    }

    try:
        order_trims = order.trims
    except Exception:
        return list(required_types.values())

    received_types = set(
        order_trims.items.filter(
            received=True
        ).values_list("trim_type", flat=True)
    )

    return [
        label
        for trim_type, label in required_types.items()
        if trim_type not in received_types
    ]


def get_active_plan_roll_ids():
    from .models import CutPlanRoll

    return set(
        CutPlanRoll.objects.filter(
            cut_plan__status__in=ACTIVE_PLAN_STATUSES,
            roll__isnull=False,
        ).values_list("roll_id", flat=True)
    )


def get_plannable_yards_for_roll(roll):
    """
    Return the remaining yards that can be allocated
    to another active cut plan.

    Active plans are processed chronologically.
    Each plan's required fabric is allocated across
    its roll entries in their creation order.
    """
    from .models import CutPlan

    if roll.status == "CUT" or roll.current_yards <= 0:
        return Decimal("0.00")

    if not roll.is_shared:
        if roll.id in get_active_plan_roll_ids():
            return Decimal("0.00")

        return roll.current_yards

    committed_yards = Decimal("0.00")

    active_plans = (
        CutPlan.objects
        .filter(status__in=ACTIVE_PLAN_STATUSES)
        .prefetch_related("plan_rolls__roll")
        .order_by("created_at", "id")
    )

    for plan in active_plans:
        required_yards = (
            (plan.marker_length or Decimal("0.00"))
            * (plan.lay_count or 1)
        )

        remaining_needed = required_yards

        entries = plan.plan_rolls.all().order_by(
            "created_at",
            "id",
        )

        for entry in entries:
            if remaining_needed <= 0:
                break

            entry_roll = entry.roll

            if entry_roll is None:
                continue

            available = max(
                Decimal("0.00"),
                entry_roll.current_yards,
            )

            allocated = min(
                available,
                remaining_needed,
            )

            if entry_roll.id == roll.id:
                committed_yards += allocated

            remaining_needed -= allocated

    return max(
        Decimal("0.00"),
        roll.current_yards - committed_yards,
    )


def is_roll_eligible_for_order(roll, order):
    from inventory.models import RollIssueLine

    if roll.status == "CUT" or roll.current_yards <= 0:
        return False

    target_style = normalize_style_code(order.style_code)

    if not roll.is_shared:
        if roll.status != "ISSUED":
            return False

        if normalize_style_code(roll.style_code) != target_style:
            return False

        return roll.id not in get_active_plan_roll_ids()

    if roll.status not in ("AVAILABLE", "ISSUED", "REMNANT"):
        return False

    shared_styles = {
        normalize_style_code(style)
        for style in (roll.shared_styles or [])
    }

    has_issue_for_style = RollIssueLine.objects.filter(
        roll_id_snapshot=roll.id,
        style_code__iexact=target_style,
        is_cut=False,
    ).exists()

    if target_style not in shared_styles and not has_issue_for_style:
        return False

    return get_plannable_yards_for_roll(roll) > 0

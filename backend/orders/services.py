
import re

from django.core.exceptions import ValidationError
from django.db import connection, transaction

from .models import StyleSequence


def normalize_style_code(style_code):
    style = (style_code or "").strip().upper()
    style = re.sub(r"[^A-Z0-9]", "-", style)
    style = re.sub(r"-+", "-", style)
    style = style.strip("-")
    return style or "STYLE"


def get_suggested_request_type(sequence):
    stages = {
        1: "Consumption",
        2: "Proto Sample",
        3: "Fit Sample",
        4: "Pre-Production (PP) Sample",
        5: "Size-Set Sample",
    }
    return stages.get(sequence, "Bulk Production")


@transaction.atomic
def allocate_next_requisition_details(style_code):
    if connection.vendor != "postgresql":
        raise ValidationError(
            "Requisition sequence allocation requires PostgreSQL."
        )

    normalized_style = normalize_style_code(style_code)

    with connection.cursor() as cursor:
        cursor.execute(
            """
            SELECT pg_advisory_xact_lock(
                hashtextextended(%s, 0::bigint)
            )
            """,
            [normalized_style],
        )

    StyleSequence.objects.get_or_create(
        normalized_style_code=normalized_style,
        defaults={"last_sequence": 0},
    )

    sequence_record = (
        StyleSequence.objects.select_for_update()
        .get(normalized_style_code=normalized_style)
    )

    sequence_record.last_sequence += 1
    sequence_record.save(
        update_fields=["last_sequence", "updated_at"]
    )

    sequence = sequence_record.last_sequence
    formatted_sequence = f"{sequence:03d}"

    return {
        "style_code": normalized_style,
        "request_sequence": sequence,
        "reference_number": (
            f"REQ-{normalized_style}-{formatted_sequence}"
        ),
        "request_label": f"Request {formatted_sequence}",
        "suggested_request_type": get_suggested_request_type(
            sequence
        ),
    }


def is_order_admin(user):
    if not user or not user.is_authenticated or not user.is_active:
        return False

    return user.role_accesses.filter(
        role__code="ADMIN",
        permission="EDIT",
    ).exists()


def is_order_ie(user):
    if not user or not user.is_authenticated or not user.is_active:
        return False

    return (
        user.role_preset is not None
        and user.role_preset.code == "IE"
    )


def has_order_permission(user, role_code, permission="VIEW"):
    if not user or not user.is_authenticated or not user.is_active:
        return False

    if permission not in ("VIEW", "EDIT"):
        return False

    access = user.role_accesses.filter(
        role__code=role_code
    ).first()

    if not access:
        return False

    if permission == "VIEW":
        return access.permission in ("VIEW", "EDIT")

    return access.permission == "EDIT"


def can_manage_orders(user):
    """
    Order creation permission.
    IE is intentionally excluded.
    """
    return (
        is_order_admin(user)
        or has_order_permission(
            user,
            "MERCHANDISER",
            "EDIT",
        )
    )


def can_view_order(user, order):
    if not user or not user.is_authenticated or not user.is_active:
        return False

    if is_order_admin(user) or is_order_ie(user):
        return True

    if (
        user.role_preset is not None
        and user.role_preset.code == "P_MASTER"
    ):
        master = order.allocated_master

        return (
            master is not None
            and master.user_id == user.id
            and master.active
        )

    if has_order_permission(user, "MERCHANDISER", "VIEW"):
        return (
            order.created_by_id == user.id
            or order.authorized_merchandisers.filter(
                pk=user.id
            ).exists()
        )

    return False


def can_modify_order(user, order):
    """
    General Order field modification.
    IE can only update SMV/Manpower through the dedicated API field rules.
    """
    if not user or not user.is_authenticated or not user.is_active:
        return False

    if is_order_admin(user):
        return True

    if not has_order_permission(
        user,
        "MERCHANDISER",
        "EDIT",
    ):
        return False

    return (
        order.created_by_id == user.id
        or order.authorized_merchandisers.filter(
            pk=user.id
        ).exists()
    )


def can_delete_order(user):
    if not user or not user.is_authenticated or not user.is_active:
        return False

    return is_order_admin(user) or is_order_ie(user)

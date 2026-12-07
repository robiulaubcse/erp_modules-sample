
from decimal import Decimal

from django.db import transaction
from django.utils import timezone

from rest_framework import status
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from cutting.models import CutPlan

from .services import (
    can_view_sewing,
    can_edit_sewing,
    can_admin_edit_stage,
    start_sewing,
    pause_sewing,
    resume_sewing,
    complete_sewing,
    get_actor_name,
    get_sewing_status,
)
from .serializers import SewingAdminEditSerializer


# ============================================================
# SERIALIZER RESPONSE
# ============================================================

def serialize_sewing_plan(plan):
    return {
        "id": str(plan.id),
        "order_id": str(plan.order_id),
        "mrn_no": plan.mrn_no,
        "cutting_status": plan.status,

        "sewing_status": get_sewing_status(plan),

        "sewing_started_at": (
            plan.sewing_started_at.isoformat()
            if plan.sewing_started_at else None
        ),
        "sewing_completed_at": (
            plan.sewing_completed_at.isoformat()
            if plan.sewing_completed_at else None
        ),
        "sewing_started_by": plan.sewing_started_by,
        "sewing_completed_by": plan.sewing_completed_by,

        "sewing_paused_at": (
            plan.sewing_paused_at.isoformat()
            if plan.sewing_paused_at else None
        ),
        "sewing_paused_by": plan.sewing_paused_by,

        "sewing_total_paused_ms": (
            plan.sewing_total_paused_ms
        ),
        "sewing_pause_history": (
            plan.sewing_pause_history or []
        ),

        "last_admin_edit_at": (
            plan.last_admin_edit_at.isoformat()
            if plan.last_admin_edit_at else None
        ),
        "last_admin_edit_by": plan.last_admin_edit_by,
        "last_admin_edit_remarks": (
            plan.last_admin_edit_remarks
        ),

        "order_sewing_start_date": (
            plan.order.sewing_start_date.isoformat()
            if plan.order.sewing_start_date else None
        ),
        "order_sewing_end_date": (
            plan.order.sewing_end_date.isoformat()
            if plan.order.sewing_end_date else None
        ),
        "wash_type": plan.order.wash_type,
    }


# ============================================================
# SEWING PLAN LIST
# ============================================================

class SewingPlanListView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        if not can_view_sewing(request.user):
            raise PermissionDenied(
                "You do not have permission to view Sewing."
            )

        plans = (
            CutPlan.objects
            .select_related("order")
            .exclude(status=CutPlan.Status.CANCELLED)
            .order_by("-created_at")
        )

        return Response([
            serialize_sewing_plan(plan)
            for plan in plans
        ])


# ============================================================
# SEWING ACTIONS
# ============================================================

class SewingActionView(APIView):
    permission_classes = [IsAuthenticated]

    ACTIONS = {
        "start": start_sewing,
        "pause": pause_sewing,
        "resume": resume_sewing,
        "complete": complete_sewing,
    }

    def post(self, request, plan_id, action):
        if not can_edit_sewing(request.user):
            raise PermissionDenied(
                "You do not have permission to edit Sewing."
            )

        action_function = self.ACTIONS.get(action)

        if not action_function:
            raise ValidationError({
                "action": "Invalid Sewing action."
            })

        try:
            with transaction.atomic():
                plan = (
                    CutPlan.objects
                    .select_for_update()
                    .select_related("order")
                    .get(id=plan_id)
                )

                action_function(plan, request.user)

                plan.refresh_from_db()
                plan.order.refresh_from_db()

        except CutPlan.DoesNotExist:
            return Response(
                {"detail": "Cut plan not found."},
                status=status.HTTP_404_NOT_FOUND,
            )

        except ValueError as exc:
            raise ValidationError({
                "sewing": str(exc)
            })

        return Response(
            serialize_sewing_plan(plan),
            status=status.HTTP_200_OK,
        )


# ============================================================
# SEWING ADMIN / IE EDIT
# ============================================================

class SewingAdminEditView(APIView):
    permission_classes = [IsAuthenticated]

    def patch(self, request, plan_id):
        if not can_admin_edit_stage(request.user):
            raise PermissionDenied(
                "Only Admin or IE can edit Sewing stage details."
            )

        serializer = SewingAdminEditSerializer(
            data=request.data,
            partial=True,
        )
        serializer.is_valid(raise_exception=True)

        data = serializer.validated_data

        if not data:
            raise ValidationError({
                "detail": "At least one field is required."
            })

        try:
            with transaction.atomic():
                plan = (
                    CutPlan.objects
                    .select_for_update()
                    .select_related("order")
                    .get(id=plan_id)
                )

                # --------------------------------------------
                # STATUS
                # --------------------------------------------

                if "sewing_status" in data:
                    plan.sewing_status = data["sewing_status"]

                # --------------------------------------------
                # TIMESTAMPS AND ACTOR NAMES
                # --------------------------------------------

                editable_fields = [
                    "sewing_started_at",
                    "sewing_completed_at",
                    "sewing_started_by",
                    "sewing_completed_by",
                    "sewing_paused_at",
                    "sewing_paused_by",
                ]

                for field in editable_fields:
                    if field in data:
                        setattr(plan, field, data[field])

                # --------------------------------------------
                # TOTAL PAUSED MINUTES -> MILLISECONDS
                # --------------------------------------------

                if "sewing_total_paused_min" in data:
                    plan.sewing_total_paused_ms = int(
                        data["sewing_total_paused_min"]
                        * Decimal("60000")
                    )

                # --------------------------------------------
                # PAUSED STATE
                # --------------------------------------------

                if (
                    plan.sewing_status
                    != CutPlan.SewingStatus.PAUSED
                ):
                    plan.sewing_paused_at = None
                    plan.sewing_paused_by = ""

                elif not plan.sewing_paused_at:
                    plan.sewing_paused_at = timezone.now()

                # --------------------------------------------
                # ADMIN AUDIT
                # --------------------------------------------

                plan.last_admin_edit_at = timezone.now()
                plan.last_admin_edit_by = (
                    get_actor_name(request.user)
                )
                plan.last_admin_edit_remarks = data.get(
                    "remarks",
                    "",
                )

                plan.save()

                # --------------------------------------------
                # UPDATE ORDER SEWING DATES
                # --------------------------------------------

                order_update_fields = ["updated_at"]

                if plan.sewing_started_at:
                    plan.order.sewing_start_date = (
                        timezone.localtime(
                            plan.sewing_started_at
                        ).date()
                    )
                    order_update_fields.append(
                        "sewing_start_date"
                    )

                if plan.sewing_completed_at:
                    plan.order.sewing_end_date = (
                        timezone.localtime(
                            plan.sewing_completed_at
                        ).date()
                    )
                    order_update_fields.append(
                        "sewing_end_date"
                    )

                plan.order.save(
                    update_fields=order_update_fields
                )

                plan.refresh_from_db()
                plan.order.refresh_from_db()

        except CutPlan.DoesNotExist:
            return Response(
                {"detail": "Cut plan not found."},
                status=status.HTTP_404_NOT_FOUND,
            )

        return Response(
            serialize_sewing_plan(plan),
            status=status.HTTP_200_OK,
        )

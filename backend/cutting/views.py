
import secrets
from decimal import Decimal

from django.db import transaction
from django.db.models import Sum
from django.utils import timezone

from rest_framework import status
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from orders.models import Order
from inventory.models import Roll, RollIssueLine, RollStockMovement

from .models import CutPlan, CutPlanRoll
from .serializers import (
    CutPlanCreateSerializer,
    CutPlanCompleteSerializer,
)
from .services import (
    can_create_cut_plan,
    can_start_cut_job,
    can_complete_cut_job,
    get_missing_trims,
    get_plannable_yards_for_roll,
    is_roll_eligible_for_order,
)


class CutPlanCreateView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request):
        if not can_create_cut_plan(request.user):
            raise PermissionDenied(
                "You do not have permission to create cut plans."
            )

        serializer = CutPlanCreateSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data

        with transaction.atomic():

            try:
                order = (
                    Order.objects
                    .select_for_update()
                    .get(id=data["order_id"])
                )
            except Order.DoesNotExist:
                raise ValidationError({
                    "order_id": "Order was not found."
                })

            if order.status != "ACTIVE":
                raise ValidationError(
                    "Cannot create a cut plan for an inactive order."
                )

            missing_trims = get_missing_trims(order)

            if missing_trims and not data["bypass_trim_warning"]:
                raise ValidationError({
                    "missing_trims": missing_trims,
                    "detail": (
                        "Trims are not fully received. "
                        "Acknowledgment is required to continue."
                    ),
                })

            roll_queryset = (
                Roll.objects
                .select_for_update()
                .filter(id__in=data["roll_ids"])
            )

            rolls_by_id = {
                roll.id: roll
                for roll in roll_queryset
            }

            if len(rolls_by_id) != len(data["roll_ids"]):
                raise ValidationError(
                    "One or more selected rolls were not found."
                )

            selected_rolls = [
                rolls_by_id[roll_id]
                for roll_id in data["roll_ids"]
            ]

            plannable_yards = {}

            for roll in selected_rolls:

                if not is_roll_eligible_for_order(roll, order):
                    raise ValidationError(
                        f"Roll {roll.factory_roll_no} "
                        "is not eligible for this order."
                    )

                if (
                    not roll.is_shared
                    and roll.reserved_by_plan
                ):
                    raise ValidationError(
                        f"Roll {roll.factory_roll_no} "
                        "is already reserved."
                    )

                if (
                    roll.status == Roll.Status.CUT
                    or roll.current_yards <= 0
                ):
                    raise ValidationError(
                        f"Roll {roll.factory_roll_no} "
                        "has already been cut or has no yards."
                    )

                plannable_yards[roll.id] = (
                    get_plannable_yards_for_roll(roll)
                )

            widths = [
                roll.width
                for roll in selected_rolls
                if roll.width is not None
            ]

            if not widths:
                raise ValidationError(
                    "Selected rolls have no valid width."
                )

            governing_width = min(widths)

            if governing_width > Decimal("65"):
                raise ValidationError(
                    "Selected rolls exceed the 65-inch table width limit."
                )

            patterns = {
                str(roll.pattern or "").strip().upper()
                for roll in selected_rolls
                if str(roll.pattern or "").strip()
            }

            if len(patterns) > 1:
                raise ValidationError(
                    "Pattern mismatch detected. "
                    "Different patterns cannot be combined."
                )

            total_plannable_yards = sum(
                plannable_yards.values(),
                Decimal("0.00"),
            )

            fabric_required = (
                data["marker_length"] * data["lay_count"]
            )

            if total_plannable_yards < fabric_required:
                raise ValidationError({
                    "fabric": (
                        f"Insufficient fabric. Available: "
                        f"{total_plannable_yards} yards; required: "
                        f"{fabric_required} yards."
                    )
                })

            existing_plans = CutPlan.objects.filter(
                order=order,
            ).exclude(
                status=CutPlan.Status.CANCELLED,
            )

            planned_qty = sum(
                plan.total_planned_pcs
                for plan in existing_plans
            )

            remaining_qty = max(
                0,
                order.target_qty - planned_qty,
            )

            if data["total_planned_pcs"] > remaining_qty:
                raise ValidationError({
                    "total_planned_pcs": (
                        f"Order remaining quantity is "
                        f"{remaining_qty} pieces."
                    )
                })

            chosen_mrn = None
            today = timezone.localdate().strftime("%Y%m%d")

            for _ in range(5):
                suffix = secrets.randbelow(9000) + 1000
                candidate = f"BDL-{today}-{suffix}"

                if not CutPlan.objects.filter(
                    mrn_no=candidate
                ).exists():
                    chosen_mrn = candidate
                    break

            if not chosen_mrn:
                raise ValidationError(
                    "Could not generate a unique MRN. Please retry."
                )

            plan = CutPlan.objects.create(
                order=order,
                mrn_no=chosen_mrn,
                marker_ratio=data["marker_ratio"],
                marker_length=data["marker_length"],
                lay_count=data["lay_count"],
                total_planned_pcs=data["total_planned_pcs"],
                status=CutPlan.Status.PLANNED,
                planned_by=request.user,
                created_by=request.user,
            )

            remaining_to_allocate = fabric_required

            for roll in selected_rolls:

                available = plannable_yards[roll.id]

                allocated_yards = min(
                    available,
                    remaining_to_allocate,
                )

                CutPlanRoll.objects.create(
                    cut_plan=plan,
                    roll=roll,
                    roll_id_snapshot=roll.id,
                    factory_roll_no_snapshot=(
                        roll.factory_roll_no or ""
                    ),
                    style_code=order.style_code,
                    planned_yards=allocated_yards,
                )

                remaining_to_allocate -= allocated_yards

                if not roll.is_shared:
                    roll.status = Roll.Status.ISSUED
                    roll.reserved_by_plan = plan.mrn_no

                    roll.save(
                        update_fields=[
                            "status",
                            "reserved_by_plan",
                            "updated_at",
                        ]
                    )

            if remaining_to_allocate > 0:
                raise ValidationError({
                    "fabric": (
                        "Fabric allocation could not be completed. "
                        "Please retry."
                    )
                })

        return Response(
            {
                "id": str(plan.id),
                "mrn_no": plan.mrn_no,
                "order_id": str(order.id),
                "status": plan.status,
                "total_planned_pcs": plan.total_planned_pcs,
                "message": "Cut plan created successfully.",
            },
            status=status.HTTP_201_CREATED,
        )


class CutPlanStartView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request, plan_id):

        if not can_start_cut_job(request.user):
            raise PermissionDenied(
                "You do not have permission to start cutting jobs."
            )

        with transaction.atomic():

            try:
                plan = (
                    CutPlan.objects
                    .select_for_update()
                    .get(id=plan_id)
                )
            except CutPlan.DoesNotExist:
                raise ValidationError(
                    {"plan_id": "Cut plan was not found."}
                )

            if plan.status != CutPlan.Status.PLANNED:
                raise ValidationError(
                    "Only PLANNED cut plans can be started."
                )

            plan.status = CutPlan.Status.IN_PROGRESS
            plan.save(
                update_fields=[
                    "status",
                    "updated_at",
                ]
            )

        return Response(
            {
                "id": str(plan.id),
                "mrn_no": plan.mrn_no,
                "status": plan.status,
                "message": "Cutting job started successfully.",
            },
            status=status.HTTP_200_OK,
        )


class CutPlanCompleteView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request, plan_id):

        if not can_complete_cut_job(request.user):
            raise PermissionDenied(
                "You do not have permission to complete cutting jobs."
            )

        serializer = CutPlanCompleteSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)

        adjustments = {
            item["roll_entry_id"]: item
            for item in serializer.validated_data["roll_adjustments"]
        }

        with transaction.atomic():

            try:
                plan = (
                    CutPlan.objects
                    .select_for_update()
                    .get(id=plan_id)
                )
            except CutPlan.DoesNotExist:
                raise ValidationError(
                    {"plan_id": "Cut plan was not found."}
                )

            if plan.status != CutPlan.Status.IN_PROGRESS:
                raise ValidationError(
                    "Only IN_PROGRESS cut plans can be completed."
                )

            entries = list(
                CutPlanRoll.objects
                .filter(cut_plan=plan)
                .order_by("created_at", "id")
            )

            if not entries:
                raise ValidationError(
                    "This cut plan has no roll entries."
                )

            entry_ids = {entry.id for entry in entries}

            unknown_ids = set(adjustments.keys()) - entry_ids

            if unknown_ids:
                raise ValidationError({
                    "roll_adjustments": (
                        "One or more roll entries do not belong "
                        "to this cut plan."
                    )
                })

            roll_ids = [
                entry.roll_id
                for entry in entries
                if entry.roll_id is not None
            ]

            locked_rolls = (
                Roll.objects
                .select_for_update()
                .filter(id__in=roll_ids)
            )

            rolls_by_id = {
                roll.id: roll
                for roll in locked_rolls
            }

            remaining_needed = (
                (plan.marker_length or Decimal("0.00"))
                * plan.lay_count
            )

            total_consumption = Decimal("0.00")
            completed_entries = []

            for entry in entries:

                roll = rolls_by_id.get(entry.roll_id)

                # A deleted roll retains its historical snapshot.
                if roll is None:
                    entry.is_cut = True
                    completed_entries.append(entry)
                    continue

                before_yards = roll.current_yards

                planned_consumption = min(
                    before_yards,
                    remaining_needed,
                )

                remaining_needed -= planned_consumption

                adjustment = adjustments.get(entry.id, {})

                rejected_yards = adjustment.get(
                    "rejected_yards",
                    Decimal("0.00"),
                )

                if rejected_yards > before_yards:
                    raise ValidationError({
                        "roll_adjustments": (
                            f"Rejected yards exceed available yards "
                            f"for roll {roll.factory_roll_no}."
                        )
                    })

                expected_leftover = max(
                    Decimal("0.00"),
                    before_yards
                    - planned_consumption
                    - rejected_yards,
                )

                leftover_yards = adjustment.get(
                    "leftover_yards",
                    expected_leftover,
                )

                if leftover_yards > before_yards:
                    raise ValidationError({
                        "roll_adjustments": (
                            f"Leftover yards cannot exceed current "
                            f"yards for roll {roll.factory_roll_no}."
                        )
                    })

                actual_consumption = max(
                    Decimal("0.00"),
                    before_yards - leftover_yards,
                )

                variance = (
                    actual_consumption
                    - (entry.planned_yards or Decimal("0.00"))
                )

                entry.consumed_yards = actual_consumption
                entry.rejected_yards = rejected_yards
                entry.leftover_yards = leftover_yards
                entry.variance_yards = variance
                entry.is_cut = True

                completed_entries.append(entry)
                total_consumption += actual_consumption

                # Update stock only when the balance changes.
                if actual_consumption > 0:

                    roll.current_yards = leftover_yards

                    if leftover_yards < Decimal("0.10"):
                        roll.status = Roll.Status.CUT
                    else:
                        roll.status = Roll.Status.AVAILABLE

                    if roll.reserved_by_plan == plan.mrn_no:
                        roll.reserved_by_plan = None

                    roll.save(
                        update_fields=[
                            "current_yards",
                            "status",
                            "reserved_by_plan",
                            "updated_at",
                        ]
                    )

                    RollStockMovement.objects.create(
                        roll=roll,
                        roll_id_snapshot=roll.id,
                        factory_roll_no_snapshot=(
                            roll.factory_roll_no
                        ),
                        movement_type=(
                            RollStockMovement.MovementType.CONSUMPTION
                        ),
                        quantity_delta=-actual_consumption,
                        before_yards=before_yards,
                        after_yards=leftover_yards,
                        reason=(
                            f"Cutting consumption for "
                            f"MRN {plan.mrn_no}"
                        ),
                        actor=request.user,
                    )

                else:
                    # A selected roll with zero consumption
                    # must still be released if reserved.
                    if roll.reserved_by_plan == plan.mrn_no:
                        roll.reserved_by_plan = None
                        roll.save(
                            update_fields=[
                                "reserved_by_plan",
                                "updated_at",
                            ]
                        )

            if remaining_needed > 0:
                raise ValidationError({
                    "fabric": (
                        f"Insufficient physical fabric to complete "
                        f"this plan. Remaining required: "
                        f"{remaining_needed} yards."
                    )
                })

            CutPlanRoll.objects.bulk_update(
                completed_entries,
                [
                    "consumed_yards",
                    "rejected_yards",
                    "leftover_yards",
                    "variance_yards",
                    "is_cut",
                    "updated_at",
                ],
            )

            # Mark matching issue records as cut.
            for entry in entries:
                if entry.roll_id_snapshot:
                    RollIssueLine.objects.filter(
                        roll_id_snapshot=entry.roll_id_snapshot,
                        style_code__iexact=entry.style_code,
                        cut_plan_id=plan.mrn_no,
                        is_cut=False,
                    ).update(is_cut=True)

            plan.status = CutPlan.Status.COMPLETED
            plan.completed_at = timezone.now()
            plan.consumption = total_consumption

            plan.save(
                update_fields=[
                    "status",
                    "completed_at",
                    "consumption",
                    "updated_at",
                ]
            )

        return Response(
            {
                "id": str(plan.id),
                "mrn_no": plan.mrn_no,
                "status": plan.status,
                "consumption": str(plan.consumption),
                "completed_at": plan.completed_at,
                "message": "Cutting job completed successfully.",
            },
            status=status.HTTP_200_OK,
        )


class CutPlanCompleteView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request, plan_id):

        if not can_complete_cut_job(request.user):
            raise PermissionDenied(
                "You do not have permission to complete cutting jobs."
            )

        serializer = CutPlanCompleteSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)

        adjustments = {
            item["roll_entry_id"]: item
            for item in serializer.validated_data["roll_adjustments"]
        }

        with transaction.atomic():

            try:
                plan = (
                    CutPlan.objects
                    .select_for_update()
                    .get(id=plan_id)
                )
            except CutPlan.DoesNotExist:
                raise ValidationError(
                    {"plan_id": "Cut plan was not found."}
                )

            if plan.status != CutPlan.Status.IN_PROGRESS:
                raise ValidationError(
                    "Only IN_PROGRESS cut plans can be completed."
                )

            entries = list(
                CutPlanRoll.objects
                .filter(cut_plan=plan)
                .order_by("created_at", "id")
            )

            if not entries:
                raise ValidationError(
                    "This cut plan has no roll entries."
                )

            entry_ids = {entry.id for entry in entries}

            unknown_ids = set(adjustments.keys()) - entry_ids

            if unknown_ids:
                raise ValidationError({
                    "roll_adjustments": (
                        "One or more roll entries do not belong "
                        "to this cut plan."
                    )
                })

            roll_ids = [
                entry.roll_id
                for entry in entries
                if entry.roll_id is not None
            ]

            locked_rolls = (
                Roll.objects
                .select_for_update()
                .filter(id__in=roll_ids)
                .order_by("id")
            )

            rolls_by_id = {
                roll.id: roll
                for roll in locked_rolls
            }

            remaining_needed = (
                (plan.marker_length or Decimal("0.00"))
                * plan.lay_count
            )

            total_consumption = Decimal("0.00")
            completed_entries = []

            for entry in entries:

                roll = rolls_by_id.get(entry.roll_id)

                # A deleted roll retains its historical snapshot.
                if roll is None:
                    entry.is_cut = True
                    completed_entries.append(entry)
                    continue

                before_yards = roll.current_yards

                # Calculate fabric committed to other active plans.
                other_committed_yards = (
                    CutPlanRoll.objects
                    .filter(
                        roll_id=roll.id,
                        cut_plan__status__in=[
                            CutPlan.Status.PLANNED,
                            CutPlan.Status.IN_PROGRESS,
                        ],
                    )
                    .exclude(cut_plan_id=plan.id)
                    .aggregate(
                        total=Sum("planned_yards")
                    )["total"]
                    or Decimal("0.00")
                )

                # Only uncommitted fabric is available to this plan.
                available_to_current_plan = max(
                    Decimal("0.00"),
                    before_yards - other_committed_yards,
                )

                planned_consumption = min(
                    available_to_current_plan,
                    remaining_needed,
                )

                remaining_needed -= planned_consumption

                adjustment = adjustments.get(entry.id, {})

                rejected_yards = adjustment.get(
                    "rejected_yards",
                    Decimal("0.00"),
                )

                if rejected_yards < Decimal("0.00"):
                    raise ValidationError({
                        "roll_adjustments": (
                            f"Rejected yards cannot be negative "
                            f"for roll {roll.factory_roll_no}."
                        )
                    })

                if rejected_yards > before_yards:
                    raise ValidationError({
                        "roll_adjustments": (
                            f"Rejected yards exceed available yards "
                            f"for roll {roll.factory_roll_no}."
                        )
                    })

                expected_leftover = max(
                    Decimal("0.00"),
                    before_yards
                    - planned_consumption
                    - rejected_yards,
                )

                leftover_yards = adjustment.get(
                    "leftover_yards",
                    expected_leftover,
                )

                if leftover_yards < Decimal("0.00"):
                    raise ValidationError({
                        "roll_adjustments": (
                            f"Leftover yards cannot be negative "
                            f"for roll {roll.factory_roll_no}."
                        )
                    })

                if leftover_yards > before_yards:
                    raise ValidationError({
                        "roll_adjustments": (
                            f"Leftover yards cannot exceed current "
                            f"yards for roll {roll.factory_roll_no}."
                        )
                    })

                # Protect fabric committed to other active plans.
                if leftover_yards < other_committed_yards:
                    raise ValidationError({
                        "roll_adjustments": (
                            f"Completion would consume fabric committed "
                            f"to another active cut plan for roll "
                            f"{roll.factory_roll_no}. "
                            f"Protected yards: {other_committed_yards}."
                        )
                    })

                actual_consumption = max(
                    Decimal("0.00"),
                    before_yards - leftover_yards,
                )

                variance = (
                    actual_consumption
                    - (entry.planned_yards or Decimal("0.00"))
                )

                entry.consumed_yards = actual_consumption
                entry.rejected_yards = rejected_yards
                entry.leftover_yards = leftover_yards
                entry.variance_yards = variance
                entry.is_cut = True

                completed_entries.append(entry)
                total_consumption += actual_consumption

                # Update stock only when the balance changes.
                if actual_consumption > 0:

                    roll.current_yards = leftover_yards

                    if leftover_yards < Decimal("0.10"):
                        roll.status = Roll.Status.CUT
                    else:
                        roll.status = Roll.Status.AVAILABLE

                    if roll.reserved_by_plan == plan.mrn_no:
                        roll.reserved_by_plan = None

                    roll.save(
                        update_fields=[
                            "current_yards",
                            "status",
                            "reserved_by_plan",
                            "updated_at",
                        ]
                    )

                    RollStockMovement.objects.create(
                        roll=roll,
                        roll_id_snapshot=roll.id,
                        factory_roll_no_snapshot=(
                            roll.factory_roll_no
                        ),
                        movement_type=(
                            RollStockMovement.MovementType.CONSUMPTION
                        ),
                        quantity_delta=-actual_consumption,
                        before_yards=before_yards,
                        after_yards=leftover_yards,
                        reason=(
                            f"Cutting consumption for "
                            f"MRN {plan.mrn_no}"
                        ),
                        actor=request.user,
                    )

                else:
                    # A selected roll with zero consumption
                    # must still be released if reserved.
                    if roll.reserved_by_plan == plan.mrn_no:
                        roll.reserved_by_plan = None
                        roll.save(
                            update_fields=[
                                "reserved_by_plan",
                                "updated_at",
                            ]
                        )

            if remaining_needed > 0:
                raise ValidationError({
                    "fabric": (
                        f"Insufficient physical fabric to complete "
                        f"this plan. Remaining required: "
                        f"{remaining_needed} yards."
                    )
                })

            CutPlanRoll.objects.bulk_update(
                completed_entries,
                [
                    "consumed_yards",
                    "rejected_yards",
                    "leftover_yards",
                    "variance_yards",
                    "is_cut",
                    "updated_at",
                ],
            )

            # Mark matching issue records as cut.
            for entry in entries:
                if entry.roll_id_snapshot:
                    RollIssueLine.objects.filter(
                        roll_id_snapshot=entry.roll_id_snapshot,
                        style_code__iexact=entry.style_code,
                        cut_plan_id=plan.mrn_no,
                        is_cut=False,
                    ).update(is_cut=True)

            plan.status = CutPlan.Status.COMPLETED
            plan.completed_at = timezone.now()
            plan.consumption = total_consumption

            plan.save(
                update_fields=[
                    "status",
                    "completed_at",
                    "consumption",
                    "updated_at",
                ]
            )

        return Response(
            {
                "id": str(plan.id),
                "mrn_no": plan.mrn_no,
                "status": plan.status,
                "consumption": str(plan.consumption),
                "completed_at": plan.completed_at,
                "message": "Cutting job completed successfully.",
            },
            status=status.HTTP_200_OK,
        )

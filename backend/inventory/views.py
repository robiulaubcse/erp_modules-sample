
from decimal import Decimal

from django.db import transaction
from django.db.models import Q
from django.shortcuts import get_object_or_404
from django.utils import timezone

from rest_framework import generics
from rest_framework.exceptions import PermissionDenied, ValidationError
from accounts.permissions import CanUseAccountAPI
from rest_framework.response import Response

from orders.services import has_order_permission, is_order_admin

from cutting.models import CutPlan, CutPlanRoll
from .models import Roll, RollIssueLine, RollStockMovement

from .serializers import (
    RollSerializer,
    RollUpdateSerializer,
    RollStockAdjustmentSerializer,
    RollIssueLineSerializer,
)

from django.db import models
def has_fabric_issue_view_permission(user):
    return (
        is_order_admin(user)
        or has_order_permission(user, "STORE", "VIEW")
        or has_order_permission(user, "FABRIC_ISSUE", "VIEW")
    )


def has_fabric_issue_edit_permission(user):
    return (
        is_order_admin(user)
        or has_order_permission(user, "STORE", "EDIT")
        or has_order_permission(user, "FABRIC_ISSUE", "EDIT")
    )


def has_active_cut_plan(roll):
    return CutPlanRoll.objects.filter(
        roll=roll,
        cut_plan__status__in=[
            CutPlan.Status.PLANNED,
            CutPlan.Status.IN_PROGRESS,
        ],
    ).exists()

class SharedIssueLineCreateView(generics.GenericAPIView):
    permission_classes = [CanUseAccountAPI]

    def post(self, request, pk):
        user = request.user

        if not has_fabric_issue_edit_permission(user):
            raise PermissionDenied(
                "You do not have permission to issue shared fabric."
            )

        style_code = str(request.data.get("style_code", "")).strip()
        reference_no = str(request.data.get("reference_no", "")).strip()
        planned_yards_value = request.data.get("planned_yards")

        if not style_code:
            raise ValidationError({
                "style_code": "Style Code is required."
            })

        from orders.models import Order

        if not Order.objects.filter(
            style_code__iexact=style_code,
            status=Order.Status.ACTIVE,
        ).exists():
            raise ValidationError({
                "style_code": "No active Order exists for this Style Code."
            })

        planned_yards = None

        if planned_yards_value not in (None, ""):
            try:
                planned_yards = Decimal(str(planned_yards_value))
            except Exception:
                raise ValidationError({
                    "planned_yards": "Enter a valid number."
                })

            if not planned_yards.is_finite() or planned_yards <= 0:
                raise ValidationError({
                    "planned_yards": "Planned Yards must be positive."
                })

        with transaction.atomic():
            roll = get_object_or_404(
                Roll.objects.select_for_update(),
                pk=pk,
            )

            if roll.current_yards <= 0:
                raise ValidationError({
                    "roll": "Cannot issue a shared line for a roll with no remaining yards."
                })

            existing_reserved = (
                RollIssueLine.objects.filter(
                    roll=roll,
                    is_cut=False,
                    planned_yards__isnull=False,
                ).aggregate(
                    total=models.Sum("planned_yards")
                )["total"] or Decimal("0.00")
            )

            if (
                planned_yards is not None
                and existing_reserved + planned_yards > roll.current_yards
            ):
                raise ValidationError({
                    "planned_yards": (
                        "Total planned yards cannot exceed the roll's remaining stock."
                    )
                })

            line = RollIssueLine.objects.create(
                roll=roll,
                roll_id_snapshot=roll.id,
                style_code=style_code,
                reference_no=reference_no,
                planned_yards=planned_yards,
                issued_by=(
                    user.display_name
                    or user.email
                    or str(user.pk)
                ),
                issued_at=timezone.now(),
            )

            roll.is_shared = True

            if roll.status != Roll.Status.CUT:
                roll.status = Roll.Status.AVAILABLE

            roll.save(update_fields=[
                "is_shared",
                "status",
                "updated_at",
            ])

        return Response(
            {
                "message": "Shared issue line created successfully.",
                "issue_line": RollIssueLineSerializer(line).data,
            },
            status=201,
        )

class SharedIssueLineDeleteView(generics.GenericAPIView):
    permission_classes = [CanUseAccountAPI]

    def delete(self, request, pk, line_id):
        if not has_fabric_issue_edit_permission(request.user):
            raise PermissionDenied(
                "You do not have permission to remove shared issue lines."
            )

        with transaction.atomic():
            roll = get_object_or_404(
                Roll.objects.select_for_update(),
                pk=pk,
            )

            line = get_object_or_404(
                RollIssueLine.objects.select_for_update(),
                pk=line_id,
                roll=roll,
            )

            if line.is_cut:
                raise ValidationError(
                    "A completed issue line cannot be removed."
                )

            line.delete()

            remaining_lines = RollIssueLine.objects.filter(
                roll=roll,
                is_cut=False,
            ).exists()

            if not remaining_lines:
                roll.is_shared = False
                roll.save(update_fields=["is_shared", "updated_at"])

        return Response(
            {"message": "Shared issue line removed successfully."},
            status=200,
        )

class FabricIssueStatusToggleView(generics.GenericAPIView):
    permission_classes = [CanUseAccountAPI]

    def post(self, request, pk):
        user = request.user

        if not has_fabric_issue_edit_permission(user):
            raise PermissionDenied(
                "You do not have permission to issue or return fabric."
            )

        with transaction.atomic():
            roll = get_object_or_404(
                Roll.objects.select_for_update(),
                pk=pk,
            )

            if roll.is_shared:
                raise ValidationError({
                    "roll": (
                        "Shared rolls must be managed through shared issue lines."
                    )
                })

            before_yards = roll.current_yards

            if roll.status == Roll.Status.AVAILABLE:
                new_status = Roll.Status.ISSUED
                movement_type = RollStockMovement.MovementType.ISSUE
                reason = "Fabric issued to production"

            elif roll.status == Roll.Status.ISSUED:
                if has_active_cut_plan(roll):
                    raise ValidationError({
                        "roll": (
                            "Cannot return roll while it is assigned to an active Cut Plan."
                        )
                    })

                new_status = Roll.Status.AVAILABLE
                movement_type = RollStockMovement.MovementType.RETURN
                reason = "Fabric returned to Store"

            else:
                raise ValidationError({
                    "status": (
                        f'Roll status "{roll.status}" cannot be toggled.'
                    )
                })

            roll.status = new_status
            roll.save(update_fields=["status", "updated_at"])

            RollStockMovement.objects.create(
                roll=roll,
                roll_id_snapshot=roll.id,
                factory_roll_no_snapshot=roll.factory_roll_no,
                movement_type=movement_type,
                quantity_delta=Decimal("0.00"),
                before_yards=before_yards,
                after_yards=before_yards,
                reason=reason,
                actor=user,
            )

        return Response({
            "message": f"Roll status changed to {new_status}.",
            "status": new_status,
        })


class RollListCreateView(generics.ListCreateAPIView):
    serializer_class = RollSerializer
    permission_classes = [CanUseAccountAPI]

    def check_store_view_permission(self):
        user = self.request.user

        if not has_fabric_issue_view_permission(user):
            raise PermissionDenied(
                "You do not have permission to view Fabric Rolls."
            )

    def check_store_edit_permission(self):
        user = self.request.user

        if not (
            is_order_admin(user)
            or has_order_permission(user, "STORE", "EDIT")
        ):
            raise PermissionDenied(
                "Only STORE EDIT or ADMIN EDIT users can receive Fabric Rolls."
            )

    def get_queryset(self):
        self.check_store_view_permission()

        queryset = Roll.objects.select_related("order").all()

        search = self.request.query_params.get("search", "").strip()
        status = self.request.query_params.get("status", "ALL").upper()

        if search:
            queryset = queryset.filter(
                Q(factory_roll_no__icontains=search)
                | Q(style_code__icontains=search)
                | Q(order__style_code__icontains=search)
            )

        allowed_statuses = {
            "ALL",
            "AVAILABLE",
            "ISSUED",
            "CUT",
            "REMNANT",
        }

        if status not in allowed_statuses:
            raise ValidationError({
                "status": "Invalid Roll status filter."
            })

        if status != "ALL":
            queryset = queryset.filter(status=status)

        return queryset

    def create(self, request, *args, **kwargs):
        self.check_store_edit_permission()
        return super().create(request, *args, **kwargs)

    @transaction.atomic
    def perform_create(self, serializer):
        roll = serializer.save(received_at=timezone.now())

        RollStockMovement.objects.create(
            roll=roll,
            roll_id_snapshot=roll.id,
            factory_roll_no_snapshot=roll.factory_roll_no,
            movement_type=RollStockMovement.MovementType.INWARD,
            quantity_delta=roll.current_yards,
            before_yards=Decimal("0.00"),
            after_yards=roll.current_yards,
            reason="Initial Fabric Inward",
            actor=self.request.user,
        )


class RollDetailView(generics.RetrieveUpdateAPIView):
    queryset = Roll.objects.select_related("order").all()
    permission_classes = [CanUseAccountAPI]
    lookup_field = "pk"

    def get_serializer_class(self):
        if self.request.method in ("PUT", "PATCH"):
            return RollUpdateSerializer
        return RollSerializer

    def check_store_view_permission(self):
        user = self.request.user

        if not has_fabric_issue_view_permission(user):
            raise PermissionDenied(
                "You do not have permission to view Fabric Rolls."
            )

    def check_store_edit_permission(self):
        user = self.request.user

        if not (
            is_order_admin(user)
            or has_order_permission(user, "STORE", "EDIT")
        ):
            raise PermissionDenied(
                "Only STORE EDIT or ADMIN EDIT users can edit Fabric Rolls."
            )

    def retrieve(self, request, *args, **kwargs):
        self.check_store_view_permission()
        return super().retrieve(request, *args, **kwargs)

    def update(self, request, *args, **kwargs):
        self.check_store_edit_permission()
        return super().update(request, *args, **kwargs)


class RollStockAdjustmentView(generics.GenericAPIView):
    serializer_class = RollStockAdjustmentSerializer
    permission_classes = [CanUseAccountAPI]

    def post(self, request, pk):
        user = request.user

        if not (
            is_order_admin(user)
            or has_order_permission(user, "STORE", "EDIT")
        ):
            raise PermissionDenied(
                "Only STORE EDIT or ADMIN EDIT users can adjust stock."
            )

        serializer = self.get_serializer(data=request.data)
        serializer.is_valid(raise_exception=True)

        new_yards = serializer.validated_data["new_yards"]
        reason = serializer.validated_data["reason"]

        with transaction.atomic():
            roll = get_object_or_404(
                Roll.objects.select_for_update(),
                pk=pk,
            )

            before_yards = roll.current_yards
            quantity_delta = new_yards - before_yards

            if quantity_delta == 0:
                raise ValidationError({
                    "new_yards": "New yards must differ from current yards."
                })

            roll.current_yards = new_yards
            roll.save(update_fields=["current_yards", "updated_at"])

            movement = RollStockMovement.objects.create(
                roll=roll,
                roll_id_snapshot=roll.id,
                factory_roll_no_snapshot=roll.factory_roll_no,
                movement_type=RollStockMovement.MovementType.ADJUSTMENT,
                quantity_delta=quantity_delta,
                before_yards=before_yards,
                after_yards=new_yards,
                reason=reason,
                actor=user,
            )

        return Response({
            "message": "Stock adjusted successfully.",
            "roll_id": str(roll.id),
            "factory_roll_no": roll.factory_roll_no,
            "before_yards": str(before_yards),
            "after_yards": str(new_yards),
            "quantity_delta": str(quantity_delta),
            "reason": movement.reason,
            "actor": user.display_name,
            "movement_id": movement.id,
        })


from decimal import Decimal

from django.db import transaction
from django.db.models import Q
from django.shortcuts import get_object_or_404
from django.utils import timezone

from rest_framework import generics
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response

from orders.services import has_order_permission, is_order_admin

from .models import Roll, RollStockMovement
from .serializers import (
    RollSerializer,
    RollUpdateSerializer,
    RollStockAdjustmentSerializer,
)


class RollListCreateView(generics.ListCreateAPIView):
    serializer_class = RollSerializer
    permission_classes = [IsAuthenticated]

    def check_store_view_permission(self):
        user = self.request.user

        if not (
            is_order_admin(user)
            or has_order_permission(user, "STORE", "VIEW")
        ):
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
    permission_classes = [IsAuthenticated]
    lookup_field = "pk"

    def get_serializer_class(self):
        if self.request.method in ("PUT", "PATCH"):
            return RollUpdateSerializer
        return RollSerializer

    def check_store_view_permission(self):
        user = self.request.user

        if not (
            is_order_admin(user)
            or has_order_permission(user, "STORE", "VIEW")
        ):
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
    permission_classes = [IsAuthenticated]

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

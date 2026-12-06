
from decimal import Decimal

from django.db import transaction
from django.utils import timezone

from rest_framework import generics
from rest_framework.exceptions import PermissionDenied
from rest_framework.permissions import IsAuthenticated

from orders.services import has_order_permission, is_order_admin

from .models import Roll, RollStockMovement
from .serializers import RollSerializer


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

        return Roll.objects.select_related(
            "order"
        ).all()

    def create(self, request, *args, **kwargs):
        self.check_store_edit_permission()

        return super().create(request, *args, **kwargs)

    @transaction.atomic
    def perform_create(self, serializer):
        roll = serializer.save(
            received_at=timezone.now(),
        )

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

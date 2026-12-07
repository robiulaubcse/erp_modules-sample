
from django.db import transaction
from django.shortcuts import get_object_or_404

from rest_framework import generics
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response

from orders.models import Order
from orders.services import has_order_permission, is_order_admin

from .models import OrderTrims, TrimItem
from .serializers import OrderTrimsSerializer


class OrderTrimsDetailView(generics.RetrieveUpdateAPIView):
    serializer_class = OrderTrimsSerializer
    permission_classes = [IsAuthenticated]
    lookup_url_kwarg = "order_id"

    def check_view_permission(self):
        user = self.request.user

        if not (
            is_order_admin(user)
            or has_order_permission(user, "TRIM_ACCES", "VIEW")
            or has_order_permission(user, "TRIM_ACCES", "EDIT")
        ):
            raise PermissionDenied(
                "You do not have permission to view Trims."
            )

    def check_edit_permission(self):
        user = self.request.user

        if not (
            is_order_admin(user)
            or has_order_permission(user, "TRIM_ACCES", "EDIT")
        ):
            raise PermissionDenied(
                "Only TRIM_ACCES EDIT or ADMIN users can update Trims."
            )

    def get_queryset(self):
        self.check_view_permission()
        return OrderTrims.objects.select_related("order").prefetch_related("items")

    def get_object(self):
        order = get_object_or_404(
            Order,
            pk=self.kwargs["order_id"],
            status=Order.Status.ACTIVE,
        )

        trims, created = OrderTrims.objects.get_or_create(
            order=order,
        )

        if created:
            TrimItem.objects.bulk_create([
                TrimItem(
                    order_trims=trims,
                    trim_type=trim_type,
                )
                for trim_type, _ in TrimItem.TrimType.choices
            ])

        return trims

    def retrieve(self, request, *args, **kwargs):
        self.check_view_permission()
        instance = self.get_object()
        serializer = self.get_serializer(instance)
        return Response(serializer.data)

    @transaction.atomic
    def update(self, request, *args, **kwargs):
        self.check_edit_permission()

        if not isinstance(request.data, dict):
            raise ValidationError("Invalid Trims data.")

        instance = self.get_object()

        allowed_types = {
            trim_type
            for trim_type, _ in TrimItem.TrimType.choices
        }

        items = request.data.get("items")

        if not isinstance(items, list):
            raise ValidationError({
                "items": "A list of Trim items is required."
            })

        existing_items = {
            item.trim_type: item
            for item in instance.items.select_for_update()
        }

        received_types = set()

        for item_data in items:
            if not isinstance(item_data, dict):
                raise ValidationError("Invalid Trim item.")

            trim_type = item_data.get("trim_type")

            if trim_type not in allowed_types:
                raise ValidationError({
                    "trim_type": "Invalid Trim type."
                })

            if trim_type in received_types:
                raise ValidationError({
                    "items": "Duplicate Trim types are not allowed."
                })

            received_types.add(trim_type)

            item = existing_items.get(trim_type)

            if not item:
                raise ValidationError({
                    "trim_type": "Trim item does not exist."
                })

            received = item_data.get("received", item.received)

            if not isinstance(received, bool):
                raise ValidationError({
                    "received": "Must be true or false."
                })

            item.received = received
            item.received_date = (
                item_data.get("received_date")
                if received else None
            )
            item.received_by = (
                item_data.get("received_by", "")
                if received else ""
            )
            item.remarks = (
                item_data.get("remarks", item.remarks)
                if received else ""
            )

            item.save()

        instance.updated_by = (
            request.user.display_name
            or request.user.login_slug
            or ""
        )
        instance.save(update_fields=["updated_by", "updated_at"])

        return Response(self.get_serializer(instance).data)

    def partial_update(self, request, *args, **kwargs):
        return self.update(request, *args, **kwargs)

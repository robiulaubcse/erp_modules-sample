
from django.db import transaction
from django.db.models import Q
from django.shortcuts import get_object_or_404
from django.utils import timezone

from rest_framework import status
from rest_framework.pagination import PageNumberPagination
from rest_framework.response import Response
from rest_framework.views import APIView

from accounts.permissions import CanUseAccountAPI

from .models import Order
from .serializers import OrderSerializer
from .services import (
    allocate_next_requisition_details,
    can_manage_orders,
    can_view_order,
    is_order_admin,
    is_order_ie,
    has_order_permission,
)


class OrderPagination(PageNumberPagination):
    page_size = 20
    page_size_query_param = "page_size"
    max_page_size = 100


# Fields editable by Merchandiser and Admin.
MERCHANDISER_EDITABLE_FIELDS = {
    "po_number",
    "request_type",
    "linked_reference_numbers",
    "previous_reference_number",
    "buyer",
    "kam",
    "style_code",
    "fabric_type",
    "size_category",
    "target_qty",
    "size_breakdown",
    "size_consumption",
    "delivery_date",
    "wash_type",
    "sample_type",
    "notes",
    "allocated_master",
    "authorized_merchandisers",
    "sewing_start_date",
    "sewing_end_date",
    "consumption_yds_per_dzn",
    "consumption_total_yards",
    "consumption_submitted",
    "consumption_remarks",
}

# Fields editable by IE and Admin.
SMV_EDITABLE_FIELDS = {
    "smv",
    "manpower",
}

# Fields editable by an assigned Pattern Master.
CONSUMPTION_EDITABLE_FIELDS = {
    "consumption_yds_per_dzn",
    "consumption_total_yards",
    "consumption_submitted",
    "consumption_remarks",
}


class OrderListCreateView(APIView):
    permission_classes = [CanUseAccountAPI]

    def get_queryset(self):
        user = self.request.user

        queryset = Order.objects.select_related(
            "created_by",
            "updated_by",
            "allocated_master",
            "allocated_master__user",
        ).prefetch_related(
            "authorized_merchandisers",
        )

        if is_order_admin(user) or is_order_ie(user):
            return queryset

        if (
            user.role_preset
            and user.role_preset.code == "P_MASTER"
        ):
            return queryset.filter(
                allocated_master__user=user,
                allocated_master__active=True,
            )

        if has_order_permission(user, "MERCHANDISER", "VIEW"):
            return queryset.filter(
                Q(created_by=user)
                | Q(authorized_merchandisers=user)
            ).distinct()

        return queryset.none()

    def get(self, request):
        queryset = self.get_queryset()

        search = request.query_params.get(
            "search",
            "",
        ).strip()

        if search:
            queryset = queryset.filter(
                Q(po_number__icontains=search)
                | Q(reference_number__icontains=search)
                | Q(buyer__icontains=search)
                | Q(style_code__icontains=search)
                | Q(kam__icontains=search)
            )

        order_status = request.query_params.get(
            "status",
            "",
        ).strip().upper()

        if order_status in (
            Order.Status.ACTIVE,
            Order.Status.CANCELLED,
        ):
            queryset = queryset.filter(
                status=order_status
            )

        paginator = OrderPagination()

        page = paginator.paginate_queryset(
            queryset,
            request,
            view=self,
        )

        serializer = OrderSerializer(
            page,
            many=True,
            context={"request": request},
        )

        return paginator.get_paginated_response(
            serializer.data
        )

    def post(self, request):
        if not can_manage_orders(request.user):
            return Response(
                {
                    "detail": (
                        "You do not have permission to create orders."
                    )
                },
                status=status.HTTP_403_FORBIDDEN,
            )

        serializer = OrderSerializer(
            data=request.data,
            context={"request": request},
        )

        serializer.is_valid(raise_exception=True)

        with transaction.atomic():
            requisition = allocate_next_requisition_details(
                serializer.validated_data["style_code"]
            )

            order = serializer.save(
                reference_number=requisition["reference_number"],
                request_sequence=requisition["request_sequence"],
                request_label=requisition["request_label"],
                created_by=request.user,
                updated_by=request.user,
            )

        response_serializer = OrderSerializer(
            order,
            context={"request": request},
        )

        return Response(
            response_serializer.data,
            status=status.HTTP_201_CREATED,
        )


class OrderDetailView(APIView):
    permission_classes = [CanUseAccountAPI]

    def get_object(self, request, order_id):
        order = get_object_or_404(
            Order.objects.select_related(
                "created_by",
                "updated_by",
                "allocated_master",
                "allocated_master__user",
            ).prefetch_related(
                "authorized_merchandisers",
            ),
            pk=order_id,
        )

        if not can_view_order(request.user, order):
            return None

        return order

    def get(self, request, order_id):
        order = self.get_object(request, order_id)

        if order is None:
            return Response(
                {"detail": "Order not found."},
                status=status.HTTP_404_NOT_FOUND,
            )

        serializer = OrderSerializer(
            order,
            context={"request": request},
        )

        return Response(serializer.data)

    def put(self, request, order_id):
        return self._update(request, order_id, partial=False)

    def patch(self, request, order_id):
        return self._update(request, order_id, partial=True)

    def _update(self, request, order_id, partial=True):
        order = self.get_object(request, order_id)

        if order is None:
            return Response(
                {"detail": "Order not found."},
                status=status.HTTP_404_NOT_FOUND,
            )

        user = request.user
        submitted_fields = set(request.data.keys())

        if not submitted_fields:
            return Response(
                {"detail": "No fields were provided for update."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        # Admin can update all supported editable fields.
        if is_order_admin(user):
            allowed_fields = (
                MERCHANDISER_EDITABLE_FIELDS
                | SMV_EDITABLE_FIELDS
                | CONSUMPTION_EDITABLE_FIELDS
            )

        # IE can update only SMV and Manpower.
        elif is_order_ie(user):
            allowed_fields = SMV_EDITABLE_FIELDS

        # Merchandiser can update their own or authorized orders.
        elif (
            has_order_permission(user, "MERCHANDISER", "EDIT")
            and (
                order.created_by_id == user.id
                or order.authorized_merchandisers.filter(
                    pk=user.id
                ).exists()
            )
        ):
            allowed_fields = MERCHANDISER_EDITABLE_FIELDS

        # Pattern Master can submit consumption only for assigned orders.
        elif (
            user.role_preset
            and user.role_preset.code == "P_MASTER"
            and can_view_order(user, order)
        ):
            allowed_fields = CONSUMPTION_EDITABLE_FIELDS

        else:
            return Response(
                {
                    "detail": (
                        "You do not have permission to update this order."
                    )
                },
                status=status.HTTP_403_FORBIDDEN,
            )

        forbidden_fields = submitted_fields - allowed_fields

        if forbidden_fields:
            return Response(
                {
                    "detail": (
                        "You are not allowed to update these fields."
                    ),
                    "fields": sorted(forbidden_fields),
                },
                status=status.HTTP_403_FORBIDDEN,
            )

        serializer = OrderSerializer(
            order,
            data=request.data,
            partial=partial,
            context={"request": request},
        )

        serializer.is_valid(raise_exception=True)

        with transaction.atomic():
            update_values = {
                "updated_by": user,
            }

            # Pattern Master consumption submission timestamp.
            if (
                user.role_preset
                and user.role_preset.code == "P_MASTER"
                and serializer.validated_data.get(
                    "consumption_submitted"
                ) is True
            ):
                update_values["consumption_submitted_at"] = timezone.now()

            updated_order = serializer.save(**update_values)

        response_serializer = OrderSerializer(
            updated_order,
            context={"request": request},
        )

        return Response(response_serializer.data)

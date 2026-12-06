
from django.db.models import Q
from rest_framework import serializers

from accounts.models import PatternMaster, User

from .models import Order


class OrderSerializer(serializers.ModelSerializer):

    allocated_master = serializers.PrimaryKeyRelatedField(
        queryset=PatternMaster.objects.filter(active=True),
        required=False,
        allow_null=True,
    )

    authorized_merchandisers = serializers.PrimaryKeyRelatedField(
        queryset=User.objects.filter(is_active=True),
        many=True,
        required=False,
    )

    created_by = serializers.PrimaryKeyRelatedField(
        read_only=True,
    )

    updated_by = serializers.PrimaryKeyRelatedField(
        read_only=True,
    )

    attachment_count = serializers.IntegerField(
        read_only=True,
    )

    master_work_status = serializers.ChoiceField(
        choices=Order.MasterWorkStatus.choices,
        read_only=True,
    )

    master_work_started_at = serializers.DateTimeField(
        read_only=True,
    )

    master_work_started_by = serializers.PrimaryKeyRelatedField(
        read_only=True,
    )

    master_work_completed_at = serializers.DateTimeField(
        read_only=True,
    )

    request_sequence = serializers.IntegerField(
        read_only=True,
    )

    reference_number = serializers.CharField(
        read_only=True,
    )

    request_label = serializers.CharField(
        read_only=True,
    )

    linked_reference_numbers = serializers.ListField(
        child=serializers.CharField(),
        required=False,
    )

    previous_reference_number = serializers.CharField(
        required=False,
        allow_blank=True,
    )

    status = serializers.ChoiceField(
        choices=Order.Status.choices,
        read_only=True,
    )

    class Meta:
        model = Order

        fields = [
            "id",

            "po_number",
            "reference_number",
            "request_type",
            "request_sequence",
            "request_label",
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
            "master_work_status",
            "master_work_started_at",
            "master_work_started_by",
            "master_work_completed_at",

            "authorized_merchandisers",

            "smv",
            "manpower",
            "sewing_start_date",
            "sewing_end_date",

            "consumption_yds_per_dzn",
            "consumption_total_yards",
            "consumption_submitted",
            "consumption_submitted_at",
            "consumption_remarks",

            "attachment_count",
            "status",

            "created_by",
            "updated_by",
            "created_at",
            "updated_at",
        ]

        read_only_fields = [
            "id",
            "reference_number",
            "request_sequence",
            "request_label",

            "master_work_status",
            "master_work_started_at",
            "master_work_started_by",
            "master_work_completed_at",

            "consumption_submitted_at",
            "attachment_count",
            "status",

            "created_by",
            "updated_by",
            "created_at",
            "updated_at",
        ]

    def validate_po_number(self, value):
        value = value.strip()

        if not value:
            raise serializers.ValidationError(
                "PO Number is required."
            )

        return value

    def validate_buyer(self, value):
        value = value.strip()

        if not value:
            raise serializers.ValidationError(
                "Buyer is required."
            )

        return value

    def validate_style_code(self, value):
        value = value.strip()

        if not value:
            raise serializers.ValidationError(
                "Style Code is required."
            )

        return value

    def validate_linked_reference_numbers(self, value):
        cleaned_values = []

        for reference in value:
            reference = reference.strip()

            if reference and reference not in cleaned_values:
                cleaned_values.append(reference)

        return cleaned_values

    def validate_previous_reference_number(self, value):
        return value.strip()

    def validate_size_breakdown(self, value):
        if not isinstance(value, dict):
            raise serializers.ValidationError(
                "Size breakdown must be an object."
            )

        for size, quantity in value.items():

            if not isinstance(size, str) or not size.strip():
                raise serializers.ValidationError(
                    "Size names must be non-empty strings."
                )

            if isinstance(quantity, bool) or not isinstance(quantity, int):
                raise serializers.ValidationError(
                    f"Quantity for size '{size}' must be an integer."
                )

            if quantity < 0:
                raise serializers.ValidationError(
                    f"Quantity for size '{size}' cannot be negative."
                )

        return value

    def validate_size_consumption(self, value):
        if not isinstance(value, dict):
            raise serializers.ValidationError(
                "Size consumption must be an object."
            )

        return value

    def validate(self, attrs):
        instance = self.instance

        po_number = attrs.get(
            "po_number",
            instance.po_number if instance else "",
        )

        reference_number = (
            instance.reference_number if instance else ""
        )

        po_number = (po_number or "").strip()
        reference_number = (reference_number or "").strip()

        if po_number and reference_number:
            if po_number.casefold() == reference_number.casefold():
                raise serializers.ValidationError({
                    "reference_number": (
                        "PO Number and Reference Number "
                        "cannot be the same."
                    )
                })

        duplicate_query = Q()

        if po_number:
            duplicate_query |= Q(
                po_number__iexact=po_number
            )
            duplicate_query |= Q(
                reference_number__iexact=po_number
            )

        if reference_number:
            duplicate_query |= Q(
                po_number__iexact=reference_number
            )
            duplicate_query |= Q(
                reference_number__iexact=reference_number
            )

        if duplicate_query:
            duplicates = Order.objects.filter(
                duplicate_query
            )

            if instance:
                duplicates = duplicates.exclude(
                    pk=instance.pk
                )

            if duplicates.exists():
                raise serializers.ValidationError({
                    "po_number": (
                        "PO Number or Reference Number already "
                        "exists in another order."
                    )
                })

        target_qty = attrs.get(
            "target_qty",
            instance.target_qty if instance else 0,
        )

        size_breakdown = attrs.get(
            "size_breakdown",
            instance.size_breakdown if instance else {},
        )

        if size_breakdown:
            calculated_qty = sum(
                size_breakdown.values()
            )

            if calculated_qty != target_qty:
                raise serializers.ValidationError({
                    "target_qty": (
                        "Target quantity must equal the total "
                        "quantity in size breakdown."
                    )
                })

        sewing_start = attrs.get(
            "sewing_start_date",
            instance.sewing_start_date if instance else None,
        )

        sewing_end = attrs.get(
            "sewing_end_date",
            instance.sewing_end_date if instance else None,
        )

        if sewing_start and sewing_end:
            if sewing_end < sewing_start:
                raise serializers.ValidationError({
                    "sewing_end_date": (
                        "Sewing end date cannot be before "
                        "sewing start date."
                    )
                })

        return attrs

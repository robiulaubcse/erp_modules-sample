
from decimal import Decimal

from rest_framework import serializers

from orders.models import Order

from .models import Roll, RollIssueLine


class RollIssueLineSerializer(serializers.ModelSerializer):
    class Meta:
        model = RollIssueLine
        fields = [
            "id",
            "style_code",
            "reference_no",
            "planned_yards",
            "issued_by",
            "issued_at",
            "cut_plan_id",
            "is_cut",
        ]
        read_only_fields = fields


class RollSerializer(serializers.ModelSerializer):
    order_id = serializers.PrimaryKeyRelatedField(
        source="order",
        queryset=Order.objects.filter(status=Order.Status.ACTIVE),
        required=False,
        allow_null=True,
    )

    parent_roll_id = serializers.PrimaryKeyRelatedField(
        source="parent_roll",
        read_only=True,
    )

    issue_lines = RollIssueLineSerializer(
        many=True,
        read_only=True,
    )

    class Meta:
        model = Roll
        fields = [
            "id",
            "order_id",
            "parent_roll_id",
            "issue_lines",
            "style_code",
            "sample_type",
            "supplier_roll_no",
            "factory_roll_no",
            "store_barcode",
            "current_yards",
            "original_yards",
            "width",
            "shade",
            "pattern",
            "status",
            "is_shared",
            "shared_styles",
            "reserved_by_plan",
            "location",
            "rack_location",
            "received_at",
            "created_at",
            "updated_at",
        ]
        read_only_fields = [
            "id",
            "parent_roll_id",
            "original_yards",
            "status",
            "reserved_by_plan",
            "received_at",
            "created_at",
            "updated_at",
        ]

    def validate_factory_roll_no(self, value):
        value = value.strip()

        if not value:
            raise serializers.ValidationError(
                "Factory Roll No is required."
            )

        queryset = Roll.objects.filter(
            factory_roll_no__iexact=value
        )

        if self.instance:
            queryset = queryset.exclude(pk=self.instance.pk)

        if queryset.exists():
            raise serializers.ValidationError(
                "This Factory Roll No already exists."
            )

        return value

    def validate(self, attrs):
        style_code = attrs.get(
            "style_code",
            self.instance.style_code if self.instance else "",
        )

        order = attrs.get(
            "order",
            self.instance.order if self.instance else None,
        )

        if not style_code or not style_code.strip():
            raise serializers.ValidationError({
                "style_code": "Style Code is required."
            })

        matching_orders = Order.objects.filter(
            style_code__iexact=style_code.strip(),
            status=Order.Status.ACTIVE,
        )

        if not matching_orders.exists():
            raise serializers.ValidationError({
                "style_code": (
                    "No active Order exists for this Style Code."
                )
            })

        if order and order.style_code.strip().upper() != style_code.strip().upper():
            raise serializers.ValidationError({
                "order_id": (
                    "Selected Order does not match the Style Code."
                )
            })

        for field in ("current_yards", "width"):
            value = attrs.get(
                field,
                getattr(self.instance, field, None)
                if self.instance else None,
            )

            if value is None or value <= 0:
                raise serializers.ValidationError({
                    field: "Value must be greater than zero."
                })

        if not self.instance:
            attrs["original_yards"] = attrs["current_yards"]

        return attrs


class RollUpdateSerializer(RollSerializer):
    current_yards = serializers.DecimalField(
        max_digits=12,
        decimal_places=2,
        read_only=True,
    )

    original_yards = serializers.DecimalField(
        max_digits=12,
        decimal_places=2,
        read_only=True,
    )


class RollStockAdjustmentSerializer(serializers.Serializer):
    new_yards = serializers.DecimalField(
        max_digits=12,
        decimal_places=2,
        min_value=Decimal("0.01"),
    )

    reason = serializers.CharField(
        required=True,
        allow_blank=False,
        trim_whitespace=True,
        max_length=2000,
    )

    def validate_reason(self, value):
        if not value.strip():
            raise serializers.ValidationError(
                "Adjustment reason is required."
            )

        return value.strip()

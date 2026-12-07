
from decimal import Decimal

from rest_framework import serializers

from .models import CutPlan


class CutPlanCreateSerializer(serializers.Serializer):
    order_id = serializers.UUIDField()

    roll_ids = serializers.ListField(
        child=serializers.UUIDField(),
        allow_empty=False,
    )

    marker_ratio = serializers.DictField(
        child=serializers.IntegerField(min_value=0),
    )

    lay_count = serializers.IntegerField(min_value=1)
    total_planned_pcs = serializers.IntegerField(min_value=1)

    marker_length = serializers.DecimalField(
        max_digits=10,
        decimal_places=2,
        min_value=Decimal("0.01"),
    )

    bypass_trim_warning = serializers.BooleanField(default=False)

    def validate_roll_ids(self, value):
        if len(value) != len(set(value)):
            raise serializers.ValidationError(
                "Duplicate roll IDs are not allowed."
            )
        return value

    def validate_marker_ratio(self, value):
        if not value:
            raise serializers.ValidationError(
                "At least one size ratio is required."
            )

        if any(not str(size).strip() for size in value):
            raise serializers.ValidationError(
                "Size names cannot be empty."
            )

        return value

    def validate(self, attrs):
        expected_total = (
            sum(attrs["marker_ratio"].values())
            * attrs["lay_count"]
        )

        if expected_total != attrs["total_planned_pcs"]:
            raise serializers.ValidationError({
                "total_planned_pcs": (
                    "Must equal the sum of marker ratios "
                    "multiplied by lay count."
                )
            })

        return attrs


class CutPlanCompleteRollSerializer(serializers.Serializer):
    roll_entry_id = serializers.UUIDField()

    rejected_yards = serializers.DecimalField(
        max_digits=12,
        decimal_places=2,
        min_value=Decimal("0.00"),
        default=Decimal("0.00"),
    )

    leftover_yards = serializers.DecimalField(
        max_digits=12,
        decimal_places=2,
        min_value=Decimal("0.00"),
        required=False,
    )


class CutPlanCompleteSerializer(serializers.Serializer):
    roll_adjustments = CutPlanCompleteRollSerializer(
        many=True,
        required=False,
        default=list,
    )

    def validate_roll_adjustments(self, value):
        entry_ids = [
            item["roll_entry_id"]
            for item in value
        ]

        if len(entry_ids) != len(set(entry_ids)):
            raise serializers.ValidationError(
                "Duplicate roll entries are not allowed."
            )

        return value

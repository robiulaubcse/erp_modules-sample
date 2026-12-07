
from rest_framework import serializers

from cutting.models import CutPlan


class SewingAdminEditSerializer(serializers.Serializer):
    sewing_status = serializers.ChoiceField(
        choices=CutPlan.SewingStatus.choices,
        required=False,
    )

    sewing_started_at = serializers.DateTimeField(
        required=False,
        allow_null=True,
    )

    sewing_completed_at = serializers.DateTimeField(
        required=False,
        allow_null=True,
    )

    sewing_started_by = serializers.CharField(
        max_length=150,
        required=False,
        allow_blank=True,
    )

    sewing_completed_by = serializers.CharField(
        max_length=150,
        required=False,
        allow_blank=True,
    )

    sewing_paused_at = serializers.DateTimeField(
        required=False,
        allow_null=True,
    )

    sewing_paused_by = serializers.CharField(
        max_length=150,
        required=False,
        allow_blank=True,
    )

    sewing_total_paused_min = serializers.DecimalField(
        max_digits=12,
        decimal_places=2,
        min_value=0,
        required=False,
    )

    remarks = serializers.CharField(
        required=False,
        allow_blank=True,
        max_length=5000,
    )

    def validate(self, attrs):
        started_at = attrs.get("sewing_started_at")
        completed_at = attrs.get("sewing_completed_at")

        if started_at and completed_at:
            if completed_at < started_at:
                raise serializers.ValidationError({
                    "sewing_completed_at": (
                        "Completion time cannot be "
                        "earlier than start time."
                    )
                })

        sewing_status = attrs.get("sewing_status")

        if (
            sewing_status == CutPlan.SewingStatus.PAUSED
            and "sewing_paused_at" in attrs
            and not attrs["sewing_paused_at"]
        ):
            raise serializers.ValidationError({
                "sewing_paused_at": (
                    "Pause time is required for PAUSED status."
                )
            })

        return attrs

from rest_framework import serializers

from .models import OrderTrims, TrimItem


class TrimItemSerializer(serializers.ModelSerializer):
    class Meta:
        model = TrimItem
        fields = [
            "id",
            "trim_type",
            "received",
            "received_date",
            "received_by",
            "remarks",
            "created_at",
            "updated_at",
        ]
        read_only_fields = [
            "id",
            "created_at",
            "updated_at",
        ]


class OrderTrimsSerializer(serializers.ModelSerializer):
    order_id = serializers.PrimaryKeyRelatedField(
        source="order",
        read_only=True,
    )

    items = TrimItemSerializer(many=True, read_only=True)

    class Meta:
        model = OrderTrims
        fields = [
            "id",
            "order_id",
            "items",
            "updated_by",
            "updated_at",
            "created_at",
        ]
        read_only_fields = fields
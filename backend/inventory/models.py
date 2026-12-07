
import uuid

from django.conf import settings
from django.core.validators import MinValueValidator
from django.db import models
from django.db.models.functions import Lower


class Roll(models.Model):
    class Status(models.TextChoices):
        AVAILABLE = "AVAILABLE", "Available"
        ISSUED = "ISSUED", "Issued"
        CUT = "CUT", "Cut"
        REMNANT = "REMNANT", "Remnant"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)

    # Requisition / style reference
    order = models.ForeignKey(
        "orders.Order",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="fabric_rolls",
    )
    style_code = models.CharField(max_length=150, blank=True, default="")
    sample_type = models.CharField(max_length=150, blank=True, default="")

    # Roll identification
    supplier_roll_no = models.CharField(max_length=150, blank=True, default="")
    factory_roll_no = models.CharField(max_length=150)
    store_barcode = models.CharField(max_length=150, blank=True, default="")

    # Fabric measurements
    current_yards = models.DecimalField(
        max_digits=12,
        decimal_places=2,
        validators=[MinValueValidator(0)],
    )
    original_yards = models.DecimalField(
        max_digits=12,
        decimal_places=2,
        validators=[MinValueValidator(0)],
    )
    width = models.DecimalField(
        max_digits=8,
        decimal_places=2,
        validators=[MinValueValidator(0)],
    )

    shade = models.CharField(max_length=100, blank=True, default="")
    pattern = models.CharField(max_length=150, blank=True, default="")

    # Inventory status and sharing
    status = models.CharField(
        max_length=20,
        choices=Status.choices,
        default=Status.AVAILABLE,
    )
    is_shared = models.BooleanField(default=False)
    parent_roll = models.ForeignKey(
        "self",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="remnant_rolls",
    )
    shared_styles = models.JSONField(default=list, blank=True)
    reserved_by_plan = models.CharField(max_length=150, null=True, blank=True)

    # Storage information
    location = models.CharField(max_length=150, blank=True, default="")
    rack_location = models.CharField(max_length=150, blank=True, default="")

    received_at = models.DateTimeField()
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["-received_at", "-created_at"]
        constraints = [
            models.UniqueConstraint(
                Lower("factory_roll_no"),
                name="unique_roll_factory_no_ci",
            ),
        ]
        indexes = [
            models.Index(fields=["style_code", "status"]),
            models.Index(fields=["order", "status"]),
            models.Index(fields=["received_at"]),
        ]

    def __str__(self):
        return f"{self.factory_roll_no} ({self.style_code or 'N/A'})"


class RollIssueLine(models.Model):
    """
    Preserves individual issue records, including shared-roll usage.
    Roll deletion does not delete its historical issue records.
    """

    roll = models.ForeignKey(
        Roll,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="issue_lines",
    )
    roll_id_snapshot = models.UUIDField(db_index=True)
    style_code = models.CharField(max_length=150)
    reference_no = models.CharField(max_length=150, blank=True, default="")
    planned_yards = models.DecimalField(
        max_digits=12,
        decimal_places=2,
        null=True,
        blank=True,
    )
    issued_by = models.CharField(max_length=150, blank=True, default="")
    issued_at = models.DateTimeField()
    cut_plan_id = models.CharField(max_length=150, null=True, blank=True)
    is_cut = models.BooleanField(default=False)

    class Meta:
        ordering = ["-issued_at"]
        indexes = [
            models.Index(fields=["style_code", "issued_at"]),
            models.Index(fields=["cut_plan_id"]),
        ]


class RollStockMovement(models.Model):
    """
    Immutable stock movement history.
    Roll deletion preserves the movement record and roll snapshots.
    """

    class MovementType(models.TextChoices):
        INWARD = "INWARD", "Fabric Inward"
        ADJUSTMENT = "ADJUSTMENT", "Stock Adjustment"
        ISSUE = "ISSUE", "Roll Issue"
        CONSUMPTION = "CONSUMPTION", "Fabric Consumption"
        RETURN = "RETURN", "Fabric Return"
        CORRECTION = "CORRECTION", "Stock Correction"

    roll = models.ForeignKey(
        Roll,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="stock_movements",
    )
    roll_id_snapshot = models.UUIDField(db_index=True)
    factory_roll_no_snapshot = models.CharField(max_length=150)

    movement_type = models.CharField(
        max_length=20,
        choices=MovementType.choices,
    )

    quantity_delta = models.DecimalField(max_digits=12, decimal_places=2)
    before_yards = models.DecimalField(max_digits=12, decimal_places=2)
    after_yards = models.DecimalField(max_digits=12, decimal_places=2)

    reason = models.TextField(blank=True, default="")

    actor = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="roll_stock_movements",
    )
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-created_at"]
        indexes = [
            models.Index(fields=["roll_id_snapshot", "created_at"]),
            models.Index(fields=["movement_type", "created_at"]),
        ]

    def __str__(self):
        return (
            f"{self.factory_roll_no_snapshot}: "
            f"{self.movement_type} ({self.quantity_delta})"
        )

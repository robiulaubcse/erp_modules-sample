
import uuid

from django.conf import settings
from django.db import models
from django.db.models import Q


class CutPlan(models.Model):

    class Status(models.TextChoices):
        PLANNED = "PLANNED", "Planned"
        IN_PROGRESS = "IN_PROGRESS", "In Progress"
        COMPLETED = "COMPLETED", "Completed"
        CANCELLED = "CANCELLED", "Cancelled"

    class SewingStatus(models.TextChoices):
        NOT_STARTED = "NOT_STARTED", "Not Started"
        IN_PROGRESS = "IN_PROGRESS", "In Progress"
        PAUSED = "PAUSED", "Paused"
        COMPLETED = "COMPLETED", "Completed"

    id = models.UUIDField(
        primary_key=True,
        default=uuid.uuid4,
        editable=False,
    )

    order = models.ForeignKey(
        "orders.Order",
        on_delete=models.PROTECT,
        related_name="cut_plans",
    )

    mrn_no = models.CharField(max_length=100)

    marker_ratio = models.JSONField(
        default=dict,
        blank=True,
    )

    marker_length = models.DecimalField(
        max_digits=10,
        decimal_places=2,
        null=True,
        blank=True,
    )

    lay_count = models.PositiveIntegerField(default=0)

    total_plies = models.PositiveIntegerField(
        null=True,
        blank=True,
    )

    total_planned_pcs = models.PositiveIntegerField(default=0)

    consumption = models.DecimalField(
        max_digits=12,
        decimal_places=2,
        null=True,
        blank=True,
    )

    status = models.CharField(
        max_length=20,
        choices=Status.choices,
        default=Status.PLANNED,
    )

    # ========================================================
    # SEWING WORKFLOW
    # ========================================================

    sewing_status = models.CharField(
        max_length=20,
        choices=SewingStatus.choices,
        default=SewingStatus.NOT_STARTED,
    )

    sewing_started_at = models.DateTimeField(
        null=True,
        blank=True,
    )

    sewing_completed_at = models.DateTimeField(
        null=True,
        blank=True,
    )

    sewing_started_by = models.CharField(
        max_length=150,
        blank=True,
        default="",
    )

    sewing_completed_by = models.CharField(
        max_length=150,
        blank=True,
        default="",
    )

    sewing_paused_at = models.DateTimeField(
        null=True,
        blank=True,
    )

    sewing_paused_by = models.CharField(
        max_length=150,
        blank=True,
        default="",
    )

    sewing_total_paused_ms = models.PositiveBigIntegerField(
        default=0,
    )

    sewing_pause_history = models.JSONField(
        default=list,
        blank=True,
    )

    # ========================================================
    # ADMIN STAGE EDIT AUDIT
    # Shared by Sewing, Wash and Finishing
    # ========================================================

    last_admin_edit_at = models.DateTimeField(
        null=True,
        blank=True,
    )

    last_admin_edit_by = models.CharField(
        max_length=150,
        blank=True,
        default="",
    )

    last_admin_edit_remarks = models.TextField(
        blank=True,
        default="",
    )

    # ========================================================
    # USER REFERENCES
    # ========================================================

    planned_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.PROTECT,
        related_name="planned_cut_plans",
    )

    created_at = models.DateTimeField(auto_now_add=True)

    completed_at = models.DateTimeField(
        null=True,
        blank=True,
    )

    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.PROTECT,
        related_name="created_cut_plans",
    )

    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["-created_at"]

        indexes = [
            models.Index(fields=["order", "status"]),
            models.Index(fields=["status", "created_at"]),
        ]

    def __str__(self):
        return f"{self.mrn_no} - {self.order.style_code}"


class CutPlanRoll(models.Model):

    id = models.UUIDField(
        primary_key=True,
        default=uuid.uuid4,
        editable=False,
    )

    cut_plan = models.ForeignKey(
        CutPlan,
        on_delete=models.CASCADE,
        related_name="plan_rolls",
    )

    roll = models.ForeignKey(
        "inventory.Roll",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="cut_plan_entries",
    )

    roll_id_snapshot = models.UUIDField(
        null=True,
        blank=True,
        db_index=True,
    )

    factory_roll_no_snapshot = models.CharField(
        max_length=150,
        blank=True,
        default="",
    )

    style_code = models.CharField(max_length=100)

    planned_yards = models.DecimalField(
        max_digits=12,
        decimal_places=2,
        null=True,
        blank=True,
    )

    consumed_yards = models.DecimalField(
        max_digits=12,
        decimal_places=2,
        null=True,
        blank=True,
    )

    rejected_yards = models.DecimalField(
        max_digits=12,
        decimal_places=2,
        default=0,
    )

    leftover_yards = models.DecimalField(
        max_digits=12,
        decimal_places=2,
        null=True,
        blank=True,
    )

    variance_yards = models.DecimalField(
        max_digits=12,
        decimal_places=2,
        null=True,
        blank=True,
    )

    is_cut = models.BooleanField(default=False)

    created_at = models.DateTimeField(auto_now_add=True)

    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["cut_plan", "roll"],
                name="unique_roll_per_cut_plan",
            ),
        ]

        indexes = [
            models.Index(fields=["cut_plan", "roll"]),
            models.Index(fields=["roll", "is_cut"]),
        ]

    def __str__(self):
        roll_no = (
            self.roll.factory_roll_no
            if self.roll
            else self.factory_roll_no_snapshot or "Deleted Roll"
        )

        return f"{self.cut_plan.mrn_no} - {roll_no}"

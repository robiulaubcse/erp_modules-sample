
import uuid

from django.db import models
from django.db.models import Q
from django.db.models.functions import Lower


# ============================================================
# STYLE SEQUENCE
# ============================================================

class StyleSequence(models.Model):
    normalized_style_code = models.CharField(
        max_length=150,
        unique=True,
    )

    last_sequence = models.PositiveIntegerField(default=0)

    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "orders_style_sequence"
        ordering = ["normalized_style_code"]

    def __str__(self):
        return f"{self.normalized_style_code}: {self.last_sequence}"


# ============================================================
# ORDER
# ============================================================

class Order(models.Model):

    class WashType(models.TextChoices):
        WASH = "WASH", "Wash"
        NON_WASH = "NON-WASH", "Non-Wash"

    class Status(models.TextChoices):
        ACTIVE = "ACTIVE", "Active"
        CANCELLED = "CANCELLED", "Cancelled"

    class MasterWorkStatus(models.TextChoices):
        NOT_STARTED = "NOT_STARTED", "Not Started"
        IN_PROGRESS = "IN_PROGRESS", "In Progress"
        COMPLETED = "COMPLETED", "Completed"

    id = models.UUIDField(
        primary_key=True,
        default=uuid.uuid4,
        editable=False,
    )

    # --------------------------------------------------------
    # REFERENCE
    # --------------------------------------------------------

    po_number = models.CharField(max_length=150)

    reference_number = models.CharField(
        max_length=150,
        blank=True,
        default="",
    )

    request_type = models.CharField(
        max_length=150,
        blank=True,
        default="",
    )

    request_sequence = models.PositiveIntegerField(default=1)

    request_label = models.CharField(
        max_length=100,
        blank=True,
        default="",
    )

    linked_reference_numbers = models.JSONField(default=list, blank=True)

    previous_reference_number = models.CharField(
        max_length=150,
        blank=True,
        default="",
    )

    # --------------------------------------------------------
    # BUYER AND STYLE
    # --------------------------------------------------------

    buyer = models.CharField(max_length=150)

    kam = models.CharField(
        max_length=150,
        blank=True,
        default="",
    )

    style_code = models.CharField(max_length=150)

    fabric_type = models.CharField(
        max_length=150,
        blank=True,
        default="",
    )

    size_category = models.CharField(
        max_length=50,
        blank=True,
        default="",
    )

    # --------------------------------------------------------
    # QUANTITY AND DELIVERY
    # --------------------------------------------------------

    target_qty = models.PositiveIntegerField(default=0)

    size_breakdown = models.JSONField(default=dict, blank=True)

    size_consumption = models.JSONField(default=dict, blank=True)

    delivery_date = models.DateField()

    wash_type = models.CharField(
        max_length=20,
        choices=WashType.choices,
        blank=True,
        default="",
    )

    sample_type = models.CharField(
        max_length=150,
        blank=True,
        default="",
    )

    notes = models.TextField(blank=True, default="")

    # --------------------------------------------------------
    # PATTERN MASTER
    # --------------------------------------------------------

    allocated_master = models.ForeignKey(
        "accounts.PatternMaster",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="orders",
    )

    master_work_status = models.CharField(
        max_length=20,
        choices=MasterWorkStatus.choices,
        default=MasterWorkStatus.NOT_STARTED,
    )

    master_work_started_at = models.DateTimeField(
        null=True,
        blank=True,
    )

    master_work_started_by = models.ForeignKey(
        "accounts.User",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="master_work_started_orders",
    )

    master_work_completed_at = models.DateTimeField(
        null=True,
        blank=True,
    )

    # --------------------------------------------------------
    # ORDER AUTHORIZATION
    # --------------------------------------------------------

    authorized_merchandisers = models.ManyToManyField(
        "accounts.User",
        blank=True,
        related_name="authorized_orders",
    )

    # --------------------------------------------------------
    # PRODUCTION INFORMATION
    # --------------------------------------------------------

    smv = models.DecimalField(
        max_digits=10,
        decimal_places=4,
        null=True,
        blank=True,
    )

    manpower = models.PositiveIntegerField(
        null=True,
        blank=True,
    )

    sewing_start_date = models.DateField(
        null=True,
        blank=True,
    )

    sewing_end_date = models.DateField(
        null=True,
        blank=True,
    )

    # --------------------------------------------------------
    # CONSUMPTION
    # --------------------------------------------------------

    consumption_yds_per_dzn = models.DecimalField(
        max_digits=12,
        decimal_places=4,
        null=True,
        blank=True,
    )

    consumption_total_yards = models.DecimalField(
        max_digits=14,
        decimal_places=4,
        null=True,
        blank=True,
    )

    consumption_submitted = models.BooleanField(default=False)

    consumption_submitted_at = models.DateTimeField(
        null=True,
        blank=True,
    )

    consumption_remarks = models.TextField(
        blank=True,
        default="",
    )

    # --------------------------------------------------------
    # ATTACHMENT SUMMARY
    # Actual attachments will be separate database records.
    # --------------------------------------------------------

    attachment_count = models.PositiveIntegerField(default=0)

    # --------------------------------------------------------
    # STATUS
    # --------------------------------------------------------

    status = models.CharField(
        max_length=20,
        choices=Status.choices,
        default=Status.ACTIVE,
    )

    # --------------------------------------------------------
    # AUDIT
    # --------------------------------------------------------

    created_by = models.ForeignKey(
        "accounts.User",
        on_delete=models.PROTECT,
        related_name="created_orders",
    )

    updated_by = models.ForeignKey(
        "accounts.User",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="updated_orders",
    )

    created_at = models.DateTimeField(auto_now_add=True)

    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "orders_order"

        ordering = ["-created_at"]

        constraints = [
            models.UniqueConstraint(
                Lower("po_number"),
                name="order_po_number_case_insensitive_unique",
            ),

            models.UniqueConstraint(
                Lower("reference_number"),
                condition=~Q(reference_number=""),
                name="order_reference_case_insensitive_unique",
            ),
        ]

        indexes = [
            models.Index(
                fields=["style_code", "created_at"],
                name="order_style_created_idx",
            ),

            models.Index(
                fields=["status", "delivery_date"],
                name="order_status_delivery_idx",
            ),
        ]

    def __str__(self):
        return f"{self.reference_number or self.po_number} - {self.style_code}"

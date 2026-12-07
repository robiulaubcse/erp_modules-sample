
from django.db import models


class OrderTrims(models.Model):
    order = models.OneToOneField(
        "orders.Order",
        on_delete=models.CASCADE,
        related_name="trims",
    )

    updated_by = models.CharField(max_length=255, blank=True)
    updated_at = models.DateTimeField(auto_now=True)

    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-updated_at"]

    def __str__(self):
        return f"Trims - {self.order.style_code}"


class TrimItem(models.Model):

    class TrimType(models.TextChoices):
        THREAD = "THREAD", "Thread"
        ZIPPER = "ZIPPER", "Zipper"
        POLY = "POLY", "Poly"
        BUTTON = "BUTTON", "Button"

    order_trims = models.ForeignKey(
        OrderTrims,
        on_delete=models.CASCADE,
        related_name="items",
    )

    trim_type = models.CharField(
        max_length=20,
        choices=TrimType.choices,
    )

    received = models.BooleanField(default=False)
    received_date = models.DateField(null=True, blank=True)
    received_by = models.CharField(max_length=255, blank=True)
    remarks = models.TextField(blank=True)

    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["trim_type"]
        constraints = [
            models.UniqueConstraint(
                fields=["order_trims", "trim_type"],
                name="unique_trim_type_per_order",
            ),
        ]

    def __str__(self):
        return f"{self.order_trims.order.style_code} - {self.get_trim_type_display()}"

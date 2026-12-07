from django.contrib import admin

from .models import OrderTrims, TrimItem


class TrimItemInline(admin.TabularInline):
    model = TrimItem
    extra = 0


@admin.register(OrderTrims)
class OrderTrimsAdmin(admin.ModelAdmin):
    list_display = ("order", "updated_by", "updated_at")
    search_fields = (
        "order__style_code",
        "order__po_number",
        "updated_by",
    )
    inlines = [TrimItemInline]


@admin.register(TrimItem)
class TrimItemAdmin(admin.ModelAdmin):
    list_display = (
        "order_trims",
        "trim_type",
        "received",
        "received_date",
        "received_by",
    )
    list_filter = ("trim_type", "received")
    search_fields = (
        "order_trims__order__style_code",
        "order_trims__order__po_number",
        "received_by",
    )
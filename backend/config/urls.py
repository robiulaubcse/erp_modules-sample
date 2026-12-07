
from django.contrib import admin
from django.urls import include, path

urlpatterns = [
    path("admin/", admin.site.urls),

    path("api/accounts/", include("accounts.urls")),
    path("api/orders/", include("orders.urls")),
    path("api/inventory/", include("inventory.urls")),
    path("api/trims/", include("trims.urls")),
    path("api/cutting/", include("cutting.urls")),
    path("api/production/", include("production.urls")),
]

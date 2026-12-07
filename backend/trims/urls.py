
from django.urls import path

from . import views


urlpatterns = [
    path(
        "orders/<uuid:order_id>/",
        views.OrderTrimsDetailView.as_view(),
        name="order-trims-detail",
    ),
]

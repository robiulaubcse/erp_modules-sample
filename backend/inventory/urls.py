
from django.urls import path

from . import views

urlpatterns = [
    path(
        "rolls/",
        views.RollListCreateView.as_view(),
        name="roll-list-create",
    ),
    path(
        "rolls/<uuid:pk>/",
        views.RollDetailView.as_view(),
        name="roll-detail",
    ),
    path(
        "rolls/<uuid:pk>/stock-adjustment/",
        views.RollStockAdjustmentView.as_view(),
        name="roll-stock-adjustment",
    ),
]

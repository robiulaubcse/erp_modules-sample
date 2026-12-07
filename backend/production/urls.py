
from django.urls import path

from .views import (
    SewingPlanListView,
    SewingActionView,
    SewingAdminEditView,
)


urlpatterns = [
    path(
        "sewing/plans/",
        SewingPlanListView.as_view(),
        name="sewing-plan-list",
    ),

    # Specific route must come before the generic action route.
    path(
        "sewing/plans/<uuid:plan_id>/admin-edit/",
        SewingAdminEditView.as_view(),
        name="sewing-admin-edit",
    ),

    path(
        "sewing/plans/<uuid:plan_id>/<str:action>/",
        SewingActionView.as_view(),
        name="sewing-action",
    ),
]

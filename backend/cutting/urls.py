
from django.urls import path

from . import views


urlpatterns = [
    path(
        "plans/",
        views.CutPlanCreateView.as_view(),
        name="cut-plan-create",
    ),
    path(
        "plans/<uuid:plan_id>/start/",
        views.CutPlanStartView.as_view(),
        name="cut-plan-start",
    ),
    path(
        "plans/<uuid:plan_id>/complete/",
        views.CutPlanCompleteView.as_view(),
        name="cut-plan-complete",
    ),
]

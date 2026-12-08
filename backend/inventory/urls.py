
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
        "rolls/<uuid:pk>/shared-issue-lines/",
        views.SharedIssueLineCreateView.as_view(),
        name="shared-issue-line-create",
    ),
    path(
        "rolls/<uuid:pk>/shared-issue-lines/<int:line_id>/",
        views.SharedIssueLineDeleteView.as_view(),
        name="shared-issue-line-delete",
    ),
    path(
        "rolls/<uuid:pk>/fabric-issue-toggle/",
        views.FabricIssueStatusToggleView.as_view(),
        name="fabric-issue-status-toggle",
    ),
    path(
        "rolls/<uuid:pk>/stock-adjustment/",
        views.RollStockAdjustmentView.as_view(),
        name="roll-stock-adjustment",
    ),
]


from django.urls import path

from . import views

urlpatterns = [
    path(
        "rolls/",
        views.RollListCreateView.as_view(),
        name="roll-list-create",
    ),
]

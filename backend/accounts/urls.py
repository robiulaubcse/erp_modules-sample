
from django.urls import path

from .views import (
    csrf_view,
    LoginView,
    RefreshView,
    LogoutView,
    CurrentUserView,
    PasswordChangeView,
    AdminUserListView,
    AdminUserDetailView,
    AdminUserStatusView,
)

from .views import (
    csrf_view,
    PublicRegistrationView,
    LoginView,
    RefreshView,
    LogoutView,
    CurrentUserView,
    PasswordChangeView,
    AdminUserListView,
    AdminUserDetailView,
    AdminUserStatusView,
)

app_name = "accounts"


urlpatterns = [
    path("csrf/", csrf_view, name="csrf"),

    path("register/",PublicRegistrationView.as_view(),name="register",),

    path("login/", LoginView.as_view(), name="login"),

    path("refresh/", RefreshView.as_view(), name="refresh"),

    path("logout/", LogoutView.as_view(), name="logout"),

    path("me/", CurrentUserView.as_view(), name="me"),

    path(
        "password-change/",
        PasswordChangeView.as_view(),
        name="password-change",
    ),

    path(
        "users/",
        AdminUserListView.as_view(),
        name="user-list",
    ),

    path(
        "users/<int:user_id>/status/",
        AdminUserStatusView.as_view(),
        name="user-status",
    ),

    path(
        "users/<int:user_id>/",
        AdminUserDetailView.as_view(),
        name="user-detail",
    ),
]

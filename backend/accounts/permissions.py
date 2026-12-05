
from rest_framework.permissions import BasePermission


def is_cutman_admin(user):
    """
    Check whether the user has explicit CUTMAN ADMIN access.
    """

    if not user or not user.is_authenticated:
        return False

    return user.role_accesses.filter(
        role__code="ADMIN",
        permission="EDIT",
    ).exists()


class CanUseAccountAPI(BasePermission):
    """
    Users who must change their password can only access
    the password-change endpoint.
    """

    message = "You must change your password before continuing."

    def has_permission(self, request, view):
        user = request.user

        if not user or not user.is_authenticated:
            return False

        if not user.must_change_password:
            return True

        return (
            getattr(request.resolver_match, "url_name", None)
            == "password-change"
        )


class IsCutmanAdmin(BasePermission):
    """
    Only users with explicit ADMIN EDIT access
    can manage CUTMAN users.
    """

    message = "You do not have CUTMAN administrator permission."

    def has_permission(self, request, view):
        return is_cutman_admin(request.user)

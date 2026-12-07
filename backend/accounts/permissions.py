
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
    Enforce account-level access restrictions.

    - Unauthenticated users are blocked.
    - Users who must change their password can access
      only password change and their own profile.
    - PENDING users can access only their own profile.
    - Logout remains available through its AllowAny view.
    """

    message = "You do not have permission to access this resource."

    def has_permission(self, request, view):
        user = request.user

        if not user or not user.is_authenticated:
            return False

        url_name = getattr(
            request.resolver_match,
            "url_name",
            None,
        )

        if user.must_change_password:
            return url_name in {
                "password-change",
                "me",
            }

        is_pending = user.role_accesses.filter(
            role__code="PENDING",
        ).exists()

        if is_pending:
            return url_name == "me"

        return True


class IsCutmanAdmin(BasePermission):
    """
    Only users with explicit ADMIN EDIT access
    can manage CUTMAN users.
    """

    message = "You do not have CUTMAN administrator permission."

    def has_permission(self, request, view):
        return is_cutman_admin(request.user)

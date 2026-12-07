
from django.core.exceptions import ValidationError
from django.db import transaction

from .models import (
    MasterAlias,
    PatternMaster,
    Role,
    RolePreset,
    User,
    UserRoleAccess,
)


# ============================================================
# CONSTANTS
# ============================================================

ADMIN_ROLE_CODE = "ADMIN"
PENDING_ROLE_CODE = "PENDING"
PATTERN_MASTER_PRESET_CODE = "P_MASTER"

DEPARTMENT_ROLE_CODES = {
    "MERCHANDISER",
    "STORE",
    "TRIM_ACCES",
    "FABRIC_ISSUE",
    "PLANNER",
    "CUTTER",
    "SEWING",
    "WASH",
    "FINISHING",
}


# ============================================================
# HELPERS
# ============================================================

def _get_role(code):
    try:
        return Role.objects.get(code=code)
    except Role.DoesNotExist:
        raise ValidationError(
            f"Role '{code}' does not exist."
        )


def _get_admin_access(user):
    return UserRoleAccess.objects.filter(
        user=user,
        role__code=ADMIN_ROLE_CODE,
        permission=UserRoleAccess.Permission.EDIT,
    ).first()


def _get_department_accesses(user):
    return {
        access.role.code: access.permission
        for access in UserRoleAccess.objects.filter(
            user=user,
            role__code__in=DEPARTMENT_ROLE_CODES,
        ).select_related("role")
    }


def _has_pattern_master_access(user):
    return (
        user.role_preset is not None
        and user.role_preset.code == PATTERN_MASTER_PRESET_CODE
    )


def _detect_matching_preset(access_map):
    """
    Return a preset only when every department permission
    exactly matches that preset.
    """

    presets = RolePreset.objects.prefetch_related(
        "role_accesses__role"
    ).all()

    for preset in presets:
        expected = {
            item.role.code: item.permission
            for item in preset.role_accesses.all()
        }

        if expected == access_map:
            return preset

    return None


def _sync_user_accesses(user, department_accesses):
    """
    Replace department permissions while preserving
    explicit ADMIN EDIT access.
    """

    admin_access = _get_admin_access(user)

    UserRoleAccess.objects.filter(
        user=user,
        role__code__in=[
            *DEPARTMENT_ROLE_CODES,
            PENDING_ROLE_CODE,
        ],
    ).delete()

    for role_code, permission in department_accesses.items():

        if role_code not in DEPARTMENT_ROLE_CODES:
            raise ValidationError(
                f"Unsupported department role '{role_code}'."
            )

        if permission not in (
            UserRoleAccess.Permission.VIEW,
            UserRoleAccess.Permission.EDIT,
        ):
            raise ValidationError(
                f"Invalid permission for role '{role_code}'."
            )

        role = _get_role(role_code)

        UserRoleAccess.objects.create(
            user=user,
            role=role,
            permission=permission,
        )

    if not department_accesses and not admin_access:
        pending_role = _get_role(PENDING_ROLE_CODE)

        UserRoleAccess.objects.create(
            user=user,
            role=pending_role,
            permission=UserRoleAccess.Permission.VIEW,
        )

    user.role_preset = _detect_matching_preset(
        department_accesses
    )

    user.save(
        update_fields=[
            "role_preset",
            "updated_at",
        ]
    )

    return user


# ============================================================
# ROLE PRESET MANAGEMENT
# ============================================================

@transaction.atomic
def apply_role_preset(user_id, preset_code):
    """
    Apply a complete role preset.

    Existing ADMIN EDIT access is preserved.
    """

    user = User.objects.select_for_update().get(
        pk=user_id
    )

    preset_code = (preset_code or PENDING_ROLE_CODE).strip().upper()

    preset = None

    if preset_code != PENDING_ROLE_CODE:
        try:
            preset = RolePreset.objects.prefetch_related(
                "role_accesses__role"
            ).get(code=preset_code)

        except RolePreset.DoesNotExist:
            raise ValidationError(
                f"Role preset '{preset_code}' does not exist."
            )

    department_accesses = {}

    if preset:
        department_accesses = {
            item.role.code: item.permission
            for item in preset.role_accesses.all()
        }

    _sync_user_accesses(
        user,
        department_accesses,
    )

    user.role_preset = preset

    user.save(
        update_fields=[
            "role_preset",
            "updated_at",
        ]
    )

    return user


# ============================================================
# INDIVIDUAL DEPARTMENT PERMISSION
# ============================================================

@transaction.atomic
def set_department_permission(
    user_id,
    role_code,
    permission,
):
    """
    Set one department permission.

    permission:
        NONE
        VIEW
        EDIT
    """

    user = User.objects.select_for_update().get(
        pk=user_id
    )

    if role_code in (
        ADMIN_ROLE_CODE,
        PENDING_ROLE_CODE,
    ):
        raise ValidationError(
            "ADMIN and PENDING cannot be changed "
            "as department permissions."
        )

    if role_code not in DEPARTMENT_ROLE_CODES:
        raise ValidationError(
            f"Unsupported department role '{role_code}'."
        )

    if permission not in ("NONE", "VIEW", "EDIT"):
        raise ValidationError(
            "Permission must be NONE, VIEW or EDIT."
        )

    current_accesses = _get_department_accesses(user)

    if permission == "NONE":
        current_accesses.pop(role_code, None)
    else:
        current_accesses[role_code] = permission

    _sync_user_accesses(
        user,
        current_accesses,
    )

    return user


# ============================================================
# ADMIN ACCESS
# ============================================================

@transaction.atomic
def set_admin_access(user_id, enabled):
    """
    Enable or disable explicit ADMIN EDIT access.

    The last active administrator cannot be removed.
    """

    user = User.objects.select_for_update().get(
        pk=user_id
    )

    if not isinstance(enabled, bool):
        raise ValidationError(
            "Admin access value must be true or false."
        )

    admin_role = Role.objects.select_for_update().get(
        code=ADMIN_ROLE_CODE
    )

    current_access = UserRoleAccess.objects.filter(
        user=user,
        role=admin_role,
    ).first()

    if enabled:
        UserRoleAccess.objects.update_or_create(
            user=user,
            role=admin_role,
            defaults={
                "permission": UserRoleAccess.Permission.EDIT,
            },
        )

    else:
        if current_access:

            active_admin_count = UserRoleAccess.objects.filter(
                role=admin_role,
                permission=UserRoleAccess.Permission.EDIT,
                user__is_active=True,
            ).exclude(
                user=user
            ).count()

            if active_admin_count == 0:
                raise ValidationError(
                    "The last active administrator "
                    "cannot be removed."
                )

            current_access.delete()

    return user


# ============================================================
# USER PROFILE UPDATE
# ============================================================

@transaction.atomic
def update_user_profile(user_id, validated_data):
    """
    Update User profile and optionally apply a role preset.

    Supported fields:
        email
        login_slug
        display_name
        role_preset_code

    Password and account status are intentionally excluded.
    """

    user = User.objects.select_for_update().get(
        pk=user_id
    )

    email = validated_data.get("email", user.email)
    login_slug = validated_data.get(
        "login_slug",
        user.login_slug,
    )
    display_name = validated_data.get(
        "display_name",
        user.display_name,
    )

    user.email = email
    user.login_slug = login_slug
    user.display_name = display_name

    user.save(
        update_fields=[
            "email",
            "login_slug",
            "display_name",
            "updated_at",
        ]
    )

    # Apply preset only when explicitly supplied.
    if "role_preset_code" in validated_data:
        apply_role_preset(
            user.id,
            validated_data["role_preset_code"],
        )

    user.refresh_from_db()

    # Synchronize PatternMaster after profile/preset changes.
    if user.is_active and _has_pattern_master_access(user):
        sync_pattern_master(user.id)
    else:
        deactivate_pattern_master(user.id)

    user.refresh_from_db()

    return user


# ============================================================
# USER ACTIVATION / DEACTIVATION
# ============================================================

@transaction.atomic
def set_user_active(user_id, enabled, actor_id=None):
    """
    Activate or deactivate a User.

    Rules:
        - Admin cannot deactivate their own account.
        - Last active Admin cannot be deactivated.
        - User records are never hard-deleted.
        - Custom PatternMaster is deactivated when User is inactive.
        - Built-in PatternMaster remains active.
        - Reactivated P_MASTER users are synchronized again.
    """

    if not isinstance(enabled, bool):
        raise ValidationError(
            "Account status must be true or false."
        )

    user = User.objects.select_for_update().get(
        pk=user_id
    )

    if not enabled:

        if actor_id is not None and user.id == actor_id:
            raise ValidationError(
                "You cannot deactivate your own account."
            )

        admin_role = Role.objects.select_for_update().get(
            code=ADMIN_ROLE_CODE
        )

        has_admin_access = UserRoleAccess.objects.filter(
            user=user,
            role=admin_role,
            permission=UserRoleAccess.Permission.EDIT,
        ).exists()

        if user.is_active and has_admin_access:

            other_active_admins = UserRoleAccess.objects.filter(
                role=admin_role,
                permission=UserRoleAccess.Permission.EDIT,
                user__is_active=True,
            ).exclude(
                user=user
            ).count()

            if other_active_admins == 0:
                raise ValidationError(
                    "The last active administrator "
                    "cannot be deactivated."
                )

    user.is_active = enabled

    user.save(
        update_fields=[
            "is_active",
            "updated_at",
        ]
    )

    if enabled:
        if _has_pattern_master_access(user):
            sync_pattern_master(user.id)
    else:
        deactivate_pattern_master(user.id)

    return user


# ============================================================
# PATTERN MASTER SYNCHRONIZATION
# ============================================================

def _build_pattern_master_aliases(name, login_id):
    """
    Generate aliases using the same rules as frontend
    buildMasterAliases().

    1. Login ID lowercase
    2. Name lowercase
    3. Name without dots
    4. Name without spaces and dots

    Existing aliases are never removed.
    """

    clean_name = (name or "").strip().lower()
    clean_login_id = (login_id or "").strip().lower()

    candidates = [
        clean_login_id,
        clean_name,
        clean_name.replace(".", ""),
        "".join(
            char
            for char in clean_name
            if not char.isspace() and char != "."
        ),
    ]

    return list(dict.fromkeys(
        alias for alias in candidates if alias
    ))[:10]


def _add_pattern_master_aliases(master, name, login_id):
    """
    Add missing aliases without deleting existing aliases.
    """

    aliases = _build_pattern_master_aliases(
        name,
        login_id,
    )

    for alias in aliases:
        MasterAlias.objects.get_or_create(
            pattern_master=master,
            normalized_alias=alias,
            defaults={
                "alias": alias,
            },
        )


@transaction.atomic
def sync_pattern_master(user_id):
    """
    Link an active Pattern Master user to an existing
    PatternMaster record or create a custom record.

    Matching priority:
        1. Existing user link
        2. Exact Login ID
        3. Existing alias

    Rules:
        - Built-in records are never renamed.
        - Built-in Login IDs are never changed.
        - Existing aliases are preserved.
        - New aliases are added during synchronization.
        - Ambiguous identities are rejected.
        - One PatternMaster cannot be linked to multiple users.
    """

    user = User.objects.select_for_update().get(
        pk=user_id
    )

    if not user.is_active or not _has_pattern_master_access(user):
        deactivate_pattern_master(user.id)
        return None

    login_id = (
        (user.login_slug or "").strip().lower()
    )

    if not login_id:
        raise ValidationError(
            "A Pattern Master user must have a Login ID."
        )

    # --------------------------------------------------------
    # 1. Existing user link
    # --------------------------------------------------------

    linked_master = PatternMaster.objects.select_for_update().filter(
        user=user
    ).first()

    if linked_master:

        linked_master.active = True

        update_fields = [
            "active",
            "updated_at",
        ]

        if not linked_master.is_builtin:
            linked_master.name = user.display_name
            linked_master.login_id = login_id

            update_fields.extend([
                "name",
                "login_id",
            ])

        linked_master.save(
            update_fields=update_fields
        )

        # Built-in canonical name/login remain unchanged.
        # Current login ID is retained as an additional alias.
        _add_pattern_master_aliases(
            linked_master,
            linked_master.name,
            login_id,
        )

        return linked_master

    # --------------------------------------------------------
    # 2. Match by exact Login ID
    # --------------------------------------------------------

    matching_ids = set(
        PatternMaster.objects.filter(
            login_id__iexact=login_id
        ).values_list(
            "id",
            flat=True,
        )
    )

    # --------------------------------------------------------
    # 3. Match by existing alias
    # --------------------------------------------------------

    matching_ids.update(
        MasterAlias.objects.filter(
            normalized_alias__iexact=login_id
        ).values_list(
            "pattern_master_id",
            flat=True,
        )
    )

    # --------------------------------------------------------
    # 4. Ambiguous identity protection
    # --------------------------------------------------------

    if len(matching_ids) > 1:
        raise ValidationError(
            "Login ID matches multiple Pattern Masters. "
            "Resolve the duplicate identity before linking."
        )

    # --------------------------------------------------------
    # 5. Reuse existing record
    # --------------------------------------------------------

    if matching_ids:

        master = PatternMaster.objects.select_for_update().get(
            pk=next(iter(matching_ids))
        )

        if master.user_id and master.user_id != user.id:
            raise ValidationError(
                "This Pattern Master is already "
                "linked to another user."
            )

        master.user = user
        master.active = True

        update_fields = [
            "user",
            "active",
            "updated_at",
        ]

        if not master.is_builtin:
            master.name = user.display_name
            master.login_id = login_id

            update_fields.extend([
                "name",
                "login_id",
            ])

        master.save(
            update_fields=update_fields
        )

        _add_pattern_master_aliases(
            master,
            master.name,
            login_id,
        )

        return master

    # --------------------------------------------------------
    # 6. Create new custom record
    # --------------------------------------------------------

    master = PatternMaster.objects.create(
        name=user.display_name,
        login_id=login_id,
        user=user,
        active=True,
        is_builtin=False,
    )

    _add_pattern_master_aliases(
        master,
        user.display_name,
        login_id,
    )

    return master


# ============================================================
# PATTERN MASTER DEACTIVATION
# ============================================================

@transaction.atomic
def deactivate_pattern_master(user_id):
    """
    Deactivate a custom PatternMaster when its user
    loses Pattern Master access or becomes inactive.

    Built-in records remain active and are never deleted.
    """

    user = User.objects.select_for_update().get(
        pk=user_id
    )

    master = PatternMaster.objects.select_for_update().filter(
        user=user
    ).first()

    if not master:
        return None

    # Built-in records must remain active.
    if master.is_builtin:

        master.active = True
        master.user = None

        master.save(
            update_fields=[
                "active",
                "user",
                "updated_at",
            ]
        )

        return master

    # Custom records are deactivated, not deleted.
    master.active = False
    master.user = None

    master.save(
        update_fields=[
            "active",
            "user",
            "updated_at",
        ]
    )

    return master

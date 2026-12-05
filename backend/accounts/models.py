
from django.db import models
from django.db.models import Q
from django.db.models.functions import Lower
from django.core.exceptions import ValidationError
from django.contrib.auth.models import (
    AbstractBaseUser,
    PermissionsMixin,
    BaseUserManager,
)


# ============================================================
# USER MANAGER
# ============================================================

class UserManager(BaseUserManager):
    use_in_migrations = True

    def create_user(
        self,
        login_slug=None,
        email=None,
        password=None,
        **extra_fields,
    ):
        if login_slug:
            login_slug = login_slug.strip().lower() or None

        if email:
            email = self.normalize_email(email).strip().lower() or None

        if not login_slug and not email:
            raise ValueError(
                "A user must have an email or login ID."
            )

        user = self.model(
            login_slug=login_slug,
            email=email,
            **extra_fields,
        )

        user.set_password(password)
        user.save(using=self._db)

        return user

    def create_superuser(
        self,
        login_slug=None,
        email=None,
        password=None,
        **extra_fields,
    ):
        extra_fields.setdefault("is_staff", True)
        extra_fields.setdefault("is_superuser", True)
        extra_fields.setdefault("is_active", True)

        if extra_fields.get("is_staff") is not True:
            raise ValueError(
                "Superuser must have is_staff=True."
            )

        if extra_fields.get("is_superuser") is not True:
            raise ValueError(
                "Superuser must have is_superuser=True."
            )

        return self.create_user(
            login_slug=login_slug,
            email=email,
            password=password,
            **extra_fields,
        )


# ============================================================
# USER
# ============================================================

class User(AbstractBaseUser, PermissionsMixin):

    email = models.EmailField(
        null=True,
        blank=True,
    )

    login_slug = models.CharField(
        max_length=150,
        null=True,
        blank=True,
    )

    display_name = models.CharField(
        max_length=150,
    )

    is_active = models.BooleanField(default=True)

    is_staff = models.BooleanField(default=False)

    must_change_password = models.BooleanField(default=False)

    role_preset = models.ForeignKey("RolePreset",on_delete=models.SET_NULL,null=True,blank=True,related_name="users",)

    date_joined = models.DateTimeField(auto_now_add=True)

    updated_at = models.DateTimeField(auto_now=True)

    objects = UserManager()

    USERNAME_FIELD = "login_slug"

    REQUIRED_FIELDS = ["display_name"]

    class Meta:
        db_table = "accounts_user"

        ordering = ["display_name"]

        constraints = [
            models.CheckConstraint(
                condition=(
                    Q(email__isnull=False)
                    | Q(login_slug__isnull=False)
                ),
                name="user_requires_email_or_login",
            ),

            models.UniqueConstraint(
                Lower("email"),
                condition=Q(email__isnull=False),
                name="user_email_case_insensitive_unique",
            ),

            models.UniqueConstraint(
                Lower("login_slug"),
                condition=Q(login_slug__isnull=False),
                name="user_login_slug_case_insensitive_unique",
            ),
        ]

    def clean(self):
        super().clean()

        email = (
            self.email.strip().lower()
            if self.email
            else None
        )

        login_slug = (
            self.login_slug.strip().lower()
            if self.login_slug
            else None
        )

        if not email and not login_slug:
            raise ValidationError(
                "A user must have an email or login ID."
            )

        if email:
            conflict = User.objects.filter(
                login_slug__iexact=email
            )

            if self.pk:
                conflict = conflict.exclude(pk=self.pk)

            if conflict.exists():
                raise ValidationError({
                    "email": (
                        "This email is already used as "
                        "another user's Login ID."
                    )
                })

        if login_slug:
            conflict = User.objects.filter(
                email__iexact=login_slug
            )

            if self.pk:
                conflict = conflict.exclude(pk=self.pk)

            if conflict.exists():
                raise ValidationError({
                    "login_slug": (
                        "This Login ID is already used "
                        "as another user's Email."
                    )
                })

    def save(self, *args, **kwargs):

        if self.login_slug:
            self.login_slug = (
                self.login_slug.strip().lower() or None
            )

        if self.email:
            self.email = (
                self.email.strip().lower() or None
            )

        self.full_clean()

        super().save(*args, **kwargs)

    def __str__(self):
        return self.display_name


# ============================================================
# ROLE
# ============================================================

class Role(models.Model):

    code = models.CharField(
        max_length=30,
        unique=True,
    )

    label = models.CharField(
        max_length=100,
    )

    is_system = models.BooleanField(default=True)

    class Meta:
        db_table = "accounts_role"

        ordering = ["code"]

    def __str__(self):
        return self.code


# ============================================================
# USER ROLE ACCESS
# ============================================================

class UserRoleAccess(models.Model):

    class Permission(models.TextChoices):
        VIEW = "VIEW", "View"
        EDIT = "EDIT", "Edit"

    user = models.ForeignKey(
        "accounts.User",
        on_delete=models.CASCADE,
        related_name="role_accesses",
    )

    role = models.ForeignKey(
        "accounts.Role",
        on_delete=models.PROTECT,
        related_name="user_accesses",
    )

    permission = models.CharField(
        max_length=10,
        choices=Permission.choices,
    )

    class Meta:
        db_table = "accounts_user_role_access"

        constraints = [
            models.UniqueConstraint(
                fields=["user", "role"],
                name="unique_user_role_access",
            ),
        ]

    def __str__(self):
        return (
            f"{self.user} - "
            f"{self.role.code} ({self.permission})"
        )


# ============================================================
# ROLE PRESET
# ============================================================

class RolePreset(models.Model):

    code = models.CharField(
        max_length=30,
        unique=True,
    )

    label = models.CharField(
        max_length=100,
    )

    summary = models.TextField(blank=True)

    is_system = models.BooleanField(default=True)

    class Meta:
        db_table = "accounts_role_preset"

        ordering = ["code"]

    def __str__(self):
        return self.code


# ============================================================
# ROLE PRESET ACCESS
# ============================================================

class RolePresetAccess(models.Model):

    class Permission(models.TextChoices):
        VIEW = "VIEW", "View"
        EDIT = "EDIT", "Edit"

    preset = models.ForeignKey(
        "accounts.RolePreset",
        on_delete=models.CASCADE,
        related_name="role_accesses",
    )

    role = models.ForeignKey(
        "accounts.Role",
        on_delete=models.PROTECT,
        related_name="preset_accesses",
    )

    permission = models.CharField(
        max_length=10,
        choices=Permission.choices,
    )

    class Meta:
        db_table = "accounts_role_preset_access"

        constraints = [
            models.UniqueConstraint(
                fields=["preset", "role"],
                name="unique_preset_role_access",
            ),
        ]

    def __str__(self):
        return (
            f"{self.preset.code} - "
            f"{self.role.code} ({self.permission})"
        )


# ============================================================
# PATTERN MASTER
# ============================================================

class PatternMaster(models.Model):

    name = models.CharField(
        max_length=150,
    )

    login_id = models.CharField(
        max_length=150,
    )

    user = models.OneToOneField(
        "accounts.User",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="pattern_master",
    )

    active = models.BooleanField(default=True)

    is_builtin = models.BooleanField(default=False)

    created_at = models.DateTimeField(auto_now_add=True)

    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "accounts_pattern_master"

        ordering = ["name"]

        constraints = [
            models.UniqueConstraint(
                Lower("login_id"),
                name="pattern_master_login_id_case_insensitive_unique",
            ),
        ]

    def save(self, *args, **kwargs):

        if self.login_id:
            self.login_id = self.login_id.strip().lower()

        super().save(*args, **kwargs)

    def __str__(self):
        return self.name

    def delete(self, *args, **kwargs):

        if self.is_builtin:
            raise ValueError(
                "Built-in Pattern Masters cannot be deleted."
            )

        return super().delete(*args, **kwargs)


# ============================================================
# MASTER ALIAS
# ============================================================

class MasterAlias(models.Model):

    pattern_master = models.ForeignKey(
        "accounts.PatternMaster",
        on_delete=models.CASCADE,
        related_name="aliases",
    )

    alias = models.CharField(
        max_length=150,
    )

    normalized_alias = models.CharField(
        max_length=150,
        db_index=True,
    )

    class Meta:
        db_table = "accounts_master_alias"

        constraints = [
            models.UniqueConstraint(
                fields=[
                    "pattern_master",
                    "normalized_alias",
                ],
                name="unique_master_normalized_alias",
            ),
        ]

        ordering = ["normalized_alias"]

    def save(self, *args, **kwargs):

        self.alias = self.alias.strip()
        self.normalized_alias = self.alias.lower()

        super().save(*args, **kwargs)

    def __str__(self):
        return self.alias

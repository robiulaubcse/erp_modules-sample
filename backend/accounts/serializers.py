
from django.contrib.auth import authenticate
from django.contrib.auth.password_validation import validate_password
from django.db import transaction

from rest_framework import serializers

from .models import (
    User,
    UserRoleAccess,
    RolePreset,
)
from .services import (
    apply_role_preset,
    sync_pattern_master,
)


class LoginSerializer(serializers.Serializer):

    identifier = serializers.CharField(
        write_only=True,
        trim_whitespace=True,
    )

    password = serializers.CharField(
        write_only=True,
        style={"input_type": "password"},
    )

    def validate(self, attrs):
        identifier = attrs.get("identifier", "").strip()
        password = attrs.get("password")

        request = self.context.get("request")

        user = authenticate(
            request=request,
            username=identifier,
            password=password,
        )

        if user is None:
            raise serializers.ValidationError(
                "Invalid Email/Login ID or password."
            )

        if not user.is_active:
            raise serializers.ValidationError(
                "This account is inactive."
            )

        attrs["user"] = user
        return attrs



class UserSerializer(serializers.ModelSerializer):

    uid = serializers.SerializerMethodField()
    displayName = serializers.CharField(
        source="display_name",
        read_only=True,
    )
    loginSlug = serializers.CharField(
        source="login_slug",
        read_only=True,
        allow_null=True,
    )
    mustChangePassword = serializers.BooleanField(
        source="must_change_password",
        read_only=True,
    )
    rolePreset = serializers.CharField(
        source="role_preset.code",
        read_only=True,
        allow_null=True,
    )

    roles = serializers.SerializerMethodField()
    viewOnlyRoles = serializers.SerializerMethodField()

    class Meta:
        model = User

        fields = [
            "id",
            "uid",
            "email",
            "login_slug",
            "loginSlug",
            "display_name",
            "displayName",
            "is_active",
            "must_change_password",
            "mustChangePassword",
            "role_preset",
            "rolePreset",
            "roles",
            "viewOnlyRoles",
            "date_joined",
            "last_login",
        ]

        read_only_fields = fields

    def get_uid(self, obj):
        return str(obj.pk)

    def get_roles(self, obj):
        accesses = obj.role_accesses.select_related("role").all()

        role_codes = [
            access.role.code
            for access in accesses
            if (
                access.permission == UserRoleAccess.Permission.EDIT
                or access.role.code == "PENDING"
            )
        ]

        return role_codes

    def get_viewOnlyRoles(self, obj):
        accesses = obj.role_accesses.select_related("role").all()

        return [
            access.role.code
            for access in accesses
            if (
                access.permission == UserRoleAccess.Permission.VIEW
                and access.role.code != "PENDING"
            )
        ]


class PasswordChangeSerializer(serializers.Serializer):

    current_password = serializers.CharField(
        write_only=True,
        style={"input_type": "password"},
    )

    new_password = serializers.CharField(
        write_only=True,
        style={"input_type": "password"},
    )

    confirm_new_password = serializers.CharField(
        write_only=True,
        style={"input_type": "password"},
    )

    def validate(self, attrs):
        user = self.context["request"].user

        current_password = attrs["current_password"]
        new_password = attrs["new_password"]
        confirm_password = attrs["confirm_new_password"]

        if not user.check_password(current_password):
            raise serializers.ValidationError({
                "current_password": "Current password is incorrect."
            })

        if new_password != confirm_password:
            raise serializers.ValidationError({
                "confirm_new_password": "Passwords do not match."
            })

        if current_password == new_password:
            raise serializers.ValidationError({
                "new_password": "New password must be different."
            })

        validate_password(new_password, user)

        return attrs

class PublicRegistrationSerializer(serializers.Serializer):

    email = serializers.EmailField(
        required=False,
        allow_blank=True,
        allow_null=True,
    )

    login_slug = serializers.CharField(
        required=False,
        allow_blank=True,
        allow_null=True,
        max_length=150,
        trim_whitespace=True,
    )

    display_name = serializers.CharField(
        max_length=150,
        trim_whitespace=True,
    )

    password = serializers.CharField(
        write_only=True,
        style={"input_type": "password"},
    )

    def validate_email(self, value):
        value = (value or "").strip().lower() or None

        if value:
            if User.objects.filter(email__iexact=value).exists():
                raise serializers.ValidationError(
                    "This email is already in use."
                )

            if User.objects.filter(login_slug__iexact=value).exists():
                raise serializers.ValidationError(
                    "This email is already used as another user's Login ID."
                )

        return value

    def validate_login_slug(self, value):
        value = (value or "").strip().lower() or None

        if value:
            if User.objects.filter(login_slug__iexact=value).exists():
                raise serializers.ValidationError(
                    "This Login ID is already in use."
                )

            if User.objects.filter(email__iexact=value).exists():
                raise serializers.ValidationError(
                    "This Login ID is already used as another user's Email."
                )

        return value

    def validate(self, attrs):
        email = attrs.get("email")
        login_slug = attrs.get("login_slug")

        if not email and not login_slug:
            raise serializers.ValidationError({
                "email": (
                    "At least one of Email or Login ID is required."
                )
            })

        password = attrs.get("password")
        validate_password(password)

        return attrs

    @transaction.atomic
    def create(self, validated_data):
        user = User.objects.create_user(
            email=validated_data.get("email"),
            login_slug=validated_data.get("login_slug"),
            display_name=validated_data["display_name"],
            password=validated_data["password"],
            is_active=True,
            must_change_password=False,
        )

        # Public registration always receives PENDING access.
        # Client-submitted roles or permissions are never used.
        apply_role_preset(user.id, "PENDING")

        return user



class AdminUserRoleAccessSerializer(serializers.ModelSerializer):

    role_code = serializers.CharField(
        source="role.code",
        read_only=True,
    )

    role_label = serializers.CharField(
        source="role.label",
        read_only=True,
    )

    class Meta:
        model = UserRoleAccess

        fields = [
            "role_code",
            "role_label",
            "permission",
        ]


class AdminUserListSerializer(serializers.ModelSerializer):

    role_accesses = AdminUserRoleAccessSerializer(
        many=True,
        read_only=True,
    )

    role_preset_code = serializers.CharField(
        source="role_preset.code",
        read_only=True,
        allow_null=True,
    )

    role_preset_label = serializers.CharField(
        source="role_preset.label",
        read_only=True,
        allow_null=True,
    )

    class Meta:
        model = User

        fields = [
            "id",
            "email",
            "login_slug",
            "display_name",
            "is_active",
            "must_change_password",
            "date_joined",
            "last_login",
            "role_preset_code",
            "role_preset_label",
            "role_accesses",
        ]

        read_only_fields = fields




class AdminUserUpdateSerializer(serializers.Serializer):

    email = serializers.EmailField(
        required=False,
        allow_blank=True,
        allow_null=True,
    )

    login_slug = serializers.CharField(
        required=False,
        allow_blank=True,
        allow_null=True,
        max_length=150,
        trim_whitespace=True,
    )

    display_name = serializers.CharField(
        required=False,
        max_length=255,
        trim_whitespace=True,
    )

    role_preset_code = serializers.CharField(
        required=False,
        allow_blank=True,
    )

    def validate_email(self, value):
        value = (value or "").strip().lower()

        user = self.context["user"]

        if value and User.objects.filter(
            email__iexact=value
        ).exclude(pk=user.pk).exists():
            raise serializers.ValidationError(
                "This email is already in use."
            )

        return value or None

    def validate_login_slug(self, value):
        value = (value or "").strip().lower()

        user = self.context["user"]

        if value and User.objects.filter(
            login_slug__iexact=value
        ).exclude(pk=user.pk).exists():
            raise serializers.ValidationError(
                "This Login ID is already in use."
            )

        return value or None

    def validate_role_preset_code(self, value):
        value = (value or "PENDING").strip().upper()

        if value == "ADMIN":
            raise serializers.ValidationError(
                "ADMIN cannot be assigned as a role preset."
            )

        if value != "PENDING" and not RolePreset.objects.filter(
            code=value
        ).exists():
            raise serializers.ValidationError(
                "Invalid role preset."
            )

        return value

    def validate(self, attrs):
        user = self.context["user"]

        email = attrs.get("email", user.email)
        login_slug = attrs.get(
            "login_slug",
            user.login_slug,
        )

        if not email and not login_slug:
            raise serializers.ValidationError({
                "login_slug": (
                    "At least one of Email or Login ID is required."
                )
            })

        if not attrs:
            raise serializers.ValidationError(
                "At least one field must be provided."
            )

        return attrs


class AdminUserStatusSerializer(serializers.Serializer):

    is_active = serializers.BooleanField(
        required=True,
    )





class AdminUserCreateSerializer(serializers.Serializer):

    email = serializers.EmailField(
        required=False,
        allow_blank=True,
        allow_null=True,
    )

    login_slug = serializers.CharField(
        required=False,
        allow_blank=True,
        max_length=150,
        trim_whitespace=True,
    )

    display_name = serializers.CharField(
        max_length=255,
        trim_whitespace=True,
    )

    password = serializers.CharField(
        write_only=True,
        style={"input_type": "password"},
    )

    role_preset_code = serializers.CharField(
        required=False,
        allow_blank=True,
        default="PENDING",
    )

    def validate_email(self, value):
        value = (value or "").strip().lower()

        if value and User.objects.filter(
            email__iexact=value
        ).exists():
            raise serializers.ValidationError(
                "This email is already in use."
            )

        return value or None

    def validate_login_slug(self, value):
        value = (value or "").strip().lower()

        if value and User.objects.filter(
            login_slug__iexact=value
        ).exists():
            raise serializers.ValidationError(
                "This Login ID is already in use."
            )

        return value or None

    def validate_role_preset_code(self, value):
        value = (value or "PENDING").strip().upper()

        if value == "PENDING":
            return value

        if not RolePreset.objects.filter(code=value).exists():
            raise serializers.ValidationError(
                "Invalid role preset."
            )

        return value

    def validate(self, attrs):
        email = attrs.get("email")
        login_slug = attrs.get("login_slug")

        if not email and not login_slug:
            raise serializers.ValidationError({
                "login_slug": (
                    "At least one of Email or Login ID is required."
                )
            })

        password = attrs.get("password")
        validate_password(password)

        return attrs

    @transaction.atomic
    def create(self, validated_data):
        email = validated_data.get("email")
        login_slug = validated_data.get("login_slug")

        display_name = validated_data["display_name"]
        password = validated_data["password"]

        preset_code = validated_data.get(
            "role_preset_code",
            "PENDING",
        )

        user = User.objects.create_user(
            email=email,
            login_slug=login_slug,
            display_name=display_name,
            password=password,
        )

        user.is_active = True
        user.must_change_password = True

        user.save(
            update_fields=[
                "is_active",
                "must_change_password",
                "updated_at",
            ]
        )

        apply_role_preset(
            user.id,
            preset_code,
        )
        if preset_code == "P_MASTER":
            sync_pattern_master(user.id)
        return user

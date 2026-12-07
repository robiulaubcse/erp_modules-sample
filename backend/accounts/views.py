
from django.conf import settings
from django.http import JsonResponse
from django.utils.decorators import method_decorator
from django.views.decorators.csrf import (
    csrf_protect,
    ensure_csrf_cookie,
)

from .serializers import (
    LoginSerializer,
    UserSerializer,
    PasswordChangeSerializer,
    PublicRegistrationSerializer,
    AdminUserListSerializer,
    AdminUserCreateSerializer,
    AdminUserUpdateSerializer,
    AdminUserStatusSerializer,
)

from django.db.models import Q
from django.core.exceptions import ValidationError
from rest_framework import status
from rest_framework.permissions import AllowAny
from rest_framework.pagination import PageNumberPagination
from rest_framework.response import Response
from rest_framework.views import APIView

from rest_framework_simplejwt.exceptions import TokenError
from rest_framework_simplejwt.serializers import TokenRefreshSerializer
from rest_framework_simplejwt.tokens import RefreshToken

from .permissions import CanUseAccountAPI, IsCutmanAdmin
from .models import User
from .services import (
    update_user_profile,
    set_user_active,
)

from .serializers import (
    LoginSerializer,
    UserSerializer,
    PasswordChangeSerializer,
    AdminUserListSerializer,
    AdminUserCreateSerializer,
    AdminUserUpdateSerializer,
    AdminUserStatusSerializer,
)


def set_refresh_cookie(response, token):
    response.set_cookie(
        key=settings.JWT_AUTH_COOKIE,
        value=token,
        max_age=int(
            settings.SIMPLE_JWT[
                "REFRESH_TOKEN_LIFETIME"
            ].total_seconds()
        ),
        httponly=settings.JWT_AUTH_COOKIE_HTTP_ONLY,
        secure=settings.JWT_AUTH_COOKIE_SECURE,
        samesite=settings.JWT_AUTH_COOKIE_SAMESITE,
        path=settings.JWT_AUTH_COOKIE_PATH,
    )


def clear_refresh_cookie(response):
    response.delete_cookie(
        key=settings.JWT_AUTH_COOKIE,
        path=settings.JWT_AUTH_COOKIE_PATH,
        samesite=settings.JWT_AUTH_COOKIE_SAMESITE,
    )


@ensure_csrf_cookie
def csrf_view(request):
    return JsonResponse({
        "detail": "CSRF cookie set."
    })


@method_decorator(csrf_protect, name="dispatch")

class PublicRegistrationView(APIView):
    permission_classes = [AllowAny]
    authentication_classes = []

    def post(self, request):
        serializer = PublicRegistrationSerializer(
            data=request.data,
        )

        serializer.is_valid(raise_exception=True)

        user = serializer.save()

        return Response(
            {
                "detail": (
                    "Registration successful. "
                    "Your account is pending admin approval."
                ),
                "user": UserSerializer(user).data,
            },
            status=status.HTTP_201_CREATED,
        )



@method_decorator(csrf_protect, name="dispatch")
class LoginView(APIView):
    permission_classes = [AllowAny]
    authentication_classes = []

    def post(self, request):
        serializer = LoginSerializer(
            data=request.data,
            context={"request": request},
        )

        serializer.is_valid(raise_exception=True)

        user = serializer.validated_data["user"]

        refresh = RefreshToken.for_user(user)
        access = refresh.access_token

        response = Response({
            "access": str(access),
            "user": UserSerializer(user).data,
        })

        set_refresh_cookie(response, str(refresh))

        return response


@method_decorator(csrf_protect, name="dispatch")
class RefreshView(APIView):
    permission_classes = [AllowAny]
    authentication_classes = []

    def post(self, request):
        refresh_token = request.COOKIES.get(
            settings.JWT_AUTH_COOKIE
        )

        if not refresh_token:
            return Response(
                {"detail": "Refresh token not found."},
                status=status.HTTP_401_UNAUTHORIZED,
            )

        serializer = TokenRefreshSerializer(
            data={"refresh": refresh_token}
        )

        serializer.is_valid(raise_exception=True)

        data = serializer.validated_data

        response = Response({
            "access": data["access"],
        })

        new_refresh = data.get("refresh")

        if new_refresh:
            set_refresh_cookie(response, new_refresh)

        return response


@method_decorator(csrf_protect, name="dispatch")
class LogoutView(APIView):
    permission_classes = [AllowAny]
    authentication_classes = []

    def post(self, request):
        refresh_token = request.COOKIES.get(
            settings.JWT_AUTH_COOKIE
        )

        if refresh_token:
            try:
                token = RefreshToken(refresh_token)
                token.blacklist()
            except TokenError:
                pass

        response = Response(
            {"detail": "Logged out successfully."},
            status=status.HTTP_200_OK,
        )

        clear_refresh_cookie(response)

        return response


class CurrentUserView(APIView):
    permission_classes = [CanUseAccountAPI]

    def get(self, request):
        return Response(
            UserSerializer(request.user).data
        )


class PasswordChangeView(APIView):
    permission_classes = [CanUseAccountAPI]

    def post(self, request):
        serializer = PasswordChangeSerializer(
            data=request.data,
            context={"request": request},
        )

        serializer.is_valid(raise_exception=True)

        user = request.user

        user.set_password(
            serializer.validated_data["new_password"]
        )

        user.must_change_password = False

        user.save(
            update_fields=[
                "password",
                "must_change_password",
                "updated_at",
            ]
        )

        return Response({
            "detail": "Password changed successfully.",
            "must_change_password": False,
        })


class AdminUserListView(APIView):
    permission_classes = [
        CanUseAccountAPI,
        IsCutmanAdmin,
    ]

    def get(self, request):
        queryset = (
            User.objects
            .select_related("role_preset")
            .prefetch_related("role_accesses__role")
            .order_by("display_name", "id")
        )

        # Search by name, email or Login ID.
        search = request.query_params.get(
            "search", ""
        ).strip()

        if search:
            queryset = queryset.filter(
                Q(display_name__icontains=search)
                | Q(email__icontains=search)
                | Q(login_slug__icontains=search)
            )

        # Filter by account status.
        active = request.query_params.get("active")

        if active == "true":
            queryset = queryset.filter(is_active=True)

        elif active == "false":
            queryset = queryset.filter(is_active=False)

        paginator = PageNumberPagination()
        paginator.page_size = 20
        paginator.page_size_query_param = "page_size"
        paginator.max_page_size = 100

        page = paginator.paginate_queryset(
            queryset,
            request,
            view=self,
        )

        serializer = AdminUserListSerializer(
            page,
            many=True,
        )

        return paginator.get_paginated_response(
            serializer.data
        )

    def post(self, request):
        serializer = AdminUserCreateSerializer(
            data=request.data,
        )

        serializer.is_valid(raise_exception=True)

        user = serializer.save()

        return Response(
            AdminUserListSerializer(user).data,
            status=status.HTTP_201_CREATED,
        )

class AdminUserDetailView(APIView):
    permission_classes = [
        CanUseAccountAPI,
        IsCutmanAdmin,
    ]

    def patch(self, request, user_id):
        user = User.objects.filter(
            pk=user_id
        ).first()

        if user is None:
            return Response(
                {"detail": "User not found."},
                status=status.HTTP_404_NOT_FOUND,
            )

        serializer = AdminUserUpdateSerializer(
            data=request.data,
            context={"user": user},
        )

        serializer.is_valid(raise_exception=True)

        try:
            updated_user = update_user_profile(
                user.id,
                serializer.validated_data,
            )
        except ValidationError as exc:
            return Response(
                {"detail": exc.messages},
                status=status.HTTP_400_BAD_REQUEST,
            )

        updated_user = (
            User.objects
            .select_related("role_preset")
            .prefetch_related("role_accesses__role")
            .get(pk=updated_user.pk)
        )

        return Response(
            AdminUserListSerializer(updated_user).data,
            status=status.HTTP_200_OK,
        )


class AdminUserStatusView(APIView):
    permission_classes = [
        CanUseAccountAPI,
        IsCutmanAdmin,
    ]

    def patch(self, request, user_id):
        user = User.objects.filter(
            pk=user_id
        ).first()

        if user is None:
            return Response(
                {"detail": "User not found."},
                status=status.HTTP_404_NOT_FOUND,
            )

        serializer = AdminUserStatusSerializer(
            data=request.data,
        )

        serializer.is_valid(raise_exception=True)

        try:
            updated_user = set_user_active(
                user.id,
                serializer.validated_data["is_active"],
                actor_id=request.user.id,
            )
        except ValidationError as exc:
            return Response(
                {"detail": exc.messages},
                status=status.HTTP_400_BAD_REQUEST,
            )

        updated_user = (
            User.objects
            .select_related("role_preset")
            .prefetch_related("role_accesses__role")
            .get(pk=updated_user.pk)
        )

        return Response(
            AdminUserListSerializer(updated_user).data,
            status=status.HTTP_200_OK,
        )
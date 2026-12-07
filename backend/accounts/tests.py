
from django.test import TestCase, RequestFactory
from rest_framework.test import APIClient

from .models import (
    User,
    Role,
    UserRoleAccess,
    PatternMaster,
)

from .permissions import IsCutmanAdmin


class AccountsAuthenticationTests(TestCase):

    def setUp(self):
        self.client = APIClient()
        self.password = "Cutman#Secure2026!"

        self.user = User.objects.create_user(
            login_slug="testuser01",
            email="testuser01@example.com",
            display_name="Test User",
            password=self.password,
            must_change_password=False,
        )

    def login(self):
        return self.client.post(
            "/api/accounts/login/",
            {
                "identifier": "testuser01",
                "password": self.password,
            },
            format="json",
        )

    def authenticate_user(self):
        login_response = self.login()

        self.assertEqual(
            login_response.status_code,
            200,
            login_response.data,
        )

        access = login_response.data["access"]

        self.client.credentials(
            HTTP_AUTHORIZATION=f"Bearer {access}"
        )

        return access

    def test_login_with_email(self):
        response = self.client.post(
            "/api/accounts/login/",
            {
                "identifier": "testuser01@example.com",
                "password": self.password,
            },
            format="json",
        )

        self.assertEqual(response.status_code, 200)
        self.assertIn("access", response.data)
        self.assertIn("user", response.data)
        self.assertIn("cutman_refresh", response.cookies)

    def test_login_with_login_id(self):
        response = self.login()

        self.assertEqual(response.status_code, 200)
        self.assertIn("access", response.data)

    def test_login_with_wrong_password(self):
        response = self.client.post(
            "/api/accounts/login/",
            {
                "identifier": "testuser01",
                "password": "WrongPassword#2026",
            },
            format="json",
        )

        self.assertEqual(response.status_code, 400)

    def test_inactive_user_cannot_login(self):
        self.user.is_active = False
        self.user.save()

        response = self.login()

        self.assertEqual(response.status_code, 400)

    def test_unauthenticated_user_cannot_access_me(self):
        response = self.client.get("/api/accounts/me/")

        self.assertEqual(response.status_code, 401)

    def test_login_requires_csrf(self):
        client = APIClient(enforce_csrf_checks=True)

        response = client.post(
            "/api/accounts/login/",
            {
                "identifier": "testuser01",
                "password": self.password,
            },
            format="json",
        )

        self.assertEqual(response.status_code, 403)

    def test_refresh_token_rotation(self):
        login_response = self.login()

        self.assertEqual(login_response.status_code, 200)

        old_refresh = self.client.cookies["cutman_refresh"].value

        response = self.client.post(
            "/api/accounts/refresh/",
            {},
            format="json",
        )

        self.assertEqual(response.status_code, 200)
        self.assertIn("access", response.data)
        self.assertIn("cutman_refresh", response.cookies)

        new_refresh = response.cookies["cutman_refresh"].value

        self.assertNotEqual(old_refresh, new_refresh)

    def test_logout_clears_refresh_cookie(self):
        login_response = self.login()

        self.assertEqual(login_response.status_code, 200)

        response = self.client.post(
            "/api/accounts/logout/",
            {},
            format="json",
        )

        self.assertEqual(response.status_code, 200)
        self.assertIn("cutman_refresh", response.cookies)
        self.assertEqual(
            response.cookies["cutman_refresh"]["max-age"],
            0,
        )

        refresh_response = self.client.post(
            "/api/accounts/refresh/",
            {},
            format="json",
        )

        self.assertEqual(refresh_response.status_code, 401)

    def test_user_must_change_password_can_access_me(self):
        self.user.must_change_password = True
        self.user.save()

        self.authenticate_user()

        response = self.client.get("/api/accounts/me/")

        self.assertEqual(response.status_code, 200)
        self.assertTrue(
            response.data["must_change_password"]
        )

    def test_user_must_change_password_cannot_access_orders(self):
        self.user.must_change_password = True
        self.user.save()

        self.authenticate_user()

        response = self.client.get("/api/orders/")

        self.assertEqual(response.status_code, 403)

    def test_user_must_change_password_can_logout(self):
        self.user.must_change_password = True
        self.user.save()

        self.authenticate_user()

        response = self.client.post(
            "/api/accounts/logout/",
            {},
            format="json",
        )

        self.assertEqual(response.status_code, 200)

    def test_user_can_access_password_change_endpoint(self):
        self.user.must_change_password = True
        self.user.save()

        self.authenticate_user()

        response = self.client.post(
            "/api/accounts/password-change/",
            {
                "current_password": self.password,
                "new_password": "NewCutman#Secure2027!",
                "confirm_new_password": "NewCutman#Secure2027!",
            },
            format="json",
        )

        self.assertEqual(response.status_code, 200)

        self.user.refresh_from_db()

        self.assertFalse(self.user.must_change_password)

    def test_password_change_rejects_wrong_current_password(self):
        self.authenticate_user()

        response = self.client.post(
            "/api/accounts/password-change/",
            {
                "current_password": "WrongPassword#2026",
                "new_password": "NewCutman#Secure2027!",
                "confirm_new_password": "NewCutman#Secure2027!",
            },
            format="json",
        )

        self.assertEqual(response.status_code, 400)

    def test_password_change_rejects_mismatched_passwords(self):
        self.authenticate_user()

        response = self.client.post(
            "/api/accounts/password-change/",
            {
                "current_password": self.password,
                "new_password": "NewCutman#Secure2027!",
                "confirm_new_password": "Different#Secure2027!",
            },
            format="json",
        )

        self.assertEqual(response.status_code, 400)

    def test_new_password_works_after_password_change(self):
        self.authenticate_user()

        response = self.client.post(
            "/api/accounts/password-change/",
            {
                "current_password": self.password,
                "new_password": "NewCutman#Secure2027!",
                "confirm_new_password": "NewCutman#Secure2027!",
            },
            format="json",
        )

        self.assertEqual(response.status_code, 200)

        self.client.credentials()

        new_login_response = self.client.post(
            "/api/accounts/login/",
            {
                "identifier": "testuser01",
                "password": "NewCutman#Secure2027!",
            },
            format="json",
        )

        self.assertEqual(new_login_response.status_code, 200)

    def test_pending_user_can_access_me(self):
        pending_role = Role.objects.get(code="PENDING")

        UserRoleAccess.objects.create(
            user=self.user,
            role=pending_role,
            permission=UserRoleAccess.Permission.VIEW,
        )

        self.authenticate_user()

        response = self.client.get("/api/accounts/me/")

        self.assertEqual(response.status_code, 200)
        self.assertIn("PENDING", response.data["roles"])

    def test_pending_user_cannot_access_orders(self):
        pending_role = Role.objects.get(code="PENDING")

        UserRoleAccess.objects.create(
            user=self.user,
            role=pending_role,
            permission=UserRoleAccess.Permission.VIEW,
        )

        self.authenticate_user()

        response = self.client.get("/api/orders/")

        self.assertEqual(response.status_code, 403)

    def test_pending_user_can_logout(self):
        pending_role = Role.objects.get(code="PENDING")

        UserRoleAccess.objects.create(
            user=self.user,
            role=pending_role,
            permission=UserRoleAccess.Permission.VIEW,
        )

        self.authenticate_user()

        response = self.client.post(
            "/api/accounts/logout/",
            {},
            format="json",
        )

        self.assertEqual(response.status_code, 200)


class CutmanAdminPermissionTests(TestCase):

    def setUp(self):
        self.factory = RequestFactory()
        self.permission = IsCutmanAdmin()

        self.admin_role = Role.objects.get(code="ADMIN")

        self.user = User.objects.create_user(
            login_slug="permissiontest01",
            email="permissiontest01@example.com",
            display_name="Permission Test User",
            password="Cutman#Secure2026!",
        )

    def check_permission(self, user):
        request = self.factory.get("/api/accounts/users/")
        request.user = user

        return self.permission.has_permission(
            request,
            view=None,
        )

    def test_admin_with_edit_permission_is_allowed(self):
        UserRoleAccess.objects.create(
            user=self.user,
            role=self.admin_role,
            permission=UserRoleAccess.Permission.EDIT,
        )

        self.assertTrue(
            self.check_permission(self.user)
        )

    def test_admin_with_view_permission_is_denied(self):
        UserRoleAccess.objects.create(
            user=self.user,
            role=self.admin_role,
            permission=UserRoleAccess.Permission.VIEW,
        )

        self.assertFalse(
            self.check_permission(self.user)
        )

    def test_regular_user_is_denied(self):
        self.assertFalse(
            self.check_permission(self.user)
        )

    def test_unauthenticated_user_is_denied(self):
        request = self.factory.get("/api/accounts/users/")
        request.user = None

        self.assertFalse(
            self.permission.has_permission(
                request,
                view=None,
            )
        )


class AdminUserListAPITests(TestCase):

    def setUp(self):
        self.client = APIClient()

        self.admin_role = Role.objects.get(code="ADMIN")
        self.store_role = Role.objects.get(code="STORE")

        self.admin = User.objects.create_user(
            login_slug="listadmin",
            email="listadmin@example.com",
            display_name="List Admin",
            password="Cutman#Secure2026!",
            must_change_password=False,
        )

        UserRoleAccess.objects.create(
            user=self.admin,
            role=self.admin_role,
            permission=UserRoleAccess.Permission.EDIT,
        )

        self.user = User.objects.create_user(
            login_slug="storeuser01",
            email="storeuser01@example.com",
            display_name="Store User",
            password="Cutman#Secure2026!",
            must_change_password=False,
        )

        UserRoleAccess.objects.create(
            user=self.user,
            role=self.store_role,
            permission=UserRoleAccess.Permission.EDIT,
        )

        self.client.force_authenticate(user=self.admin)

    def test_admin_can_access_user_list(self):
        response = self.client.get("/api/accounts/users/")

        self.assertEqual(response.status_code, 200)
        self.assertIn("results", response.data)

    def test_regular_user_cannot_access_user_list(self):
        self.client.force_authenticate(user=self.user)

        response = self.client.get("/api/accounts/users/")

        self.assertEqual(response.status_code, 403)

    def test_admin_view_permission_cannot_access_user_list(self):
        UserRoleAccess.objects.filter(
            user=self.admin,
            role=self.admin_role,
        ).update(
            permission=UserRoleAccess.Permission.VIEW
        )

        response = self.client.get("/api/accounts/users/")

        self.assertEqual(response.status_code, 403)

    def test_user_must_change_password_cannot_access_user_list(self):
        self.admin.must_change_password = True
        self.admin.save()

        response = self.client.get("/api/accounts/users/")

        self.assertEqual(response.status_code, 403)

    def test_user_list_search(self):
        response = self.client.get(
            "/api/accounts/users/?search=storeuser01"
        )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data["count"], 1)
        self.assertEqual(
            response.data["results"][0]["login_slug"],
            "storeuser01",
        )

    def test_user_list_active_filter(self):
        self.user.is_active = False
        self.user.save()

        response = self.client.get(
            "/api/accounts/users/?active=false"
        )

        self.assertEqual(response.status_code, 200)

        returned_ids = [
            item["id"]
            for item in response.data["results"]
        ]

        self.assertIn(self.user.id, returned_ids)
        self.assertNotIn(self.admin.id, returned_ids)

    def test_user_list_includes_role_accesses(self):
        response = self.client.get(
            "/api/accounts/users/?search=storeuser01"
        )

        self.assertEqual(response.status_code, 200)

        role_accesses = response.data["results"][0]["role_accesses"]

        self.assertEqual(len(role_accesses), 1)
        self.assertEqual(role_accesses[0]["role_code"], "STORE")
        self.assertEqual(role_accesses[0]["permission"], "EDIT")

    def test_user_list_pagination(self):
        for index in range(25):
            User.objects.create_user(
                login_slug=f"pagination{index:02d}",
                email=f"pagination{index:02d}@example.com",
                display_name=f"Pagination User {index:02d}",
                password="Cutman#Secure2026!",
                must_change_password=False,
            )

        response = self.client.get(
            "/api/accounts/users/?page_size=5"
        )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data["count"], 27)
        self.assertEqual(len(response.data["results"]), 5)
        self.assertIsNotNone(response.data["next"])


class AdminUserCreateSerializerTests(TestCase):

    def setUp(self):
        from .serializers import AdminUserCreateSerializer

        self.Serializer = AdminUserCreateSerializer

        self.valid_data = {
            "login_slug": "newuser01",
            "email": "newuser01@example.com",
            "display_name": "New Test User",
            "password": "Violet-River!7429-Cloud",
        }

    def test_create_user_with_default_pending_preset(self):
        serializer = self.Serializer(
            data=self.valid_data
        )

        self.assertTrue(
            serializer.is_valid(),
            serializer.errors,
        )

        user = serializer.save()

        user.refresh_from_db()

        self.assertEqual(user.login_slug, "newuser01")
        self.assertEqual(user.email, "newuser01@example.com")
        self.assertTrue(user.is_active)
        self.assertTrue(user.must_change_password)
        self.assertIsNone(user.role_preset)

        self.assertTrue(
            UserRoleAccess.objects.filter(
                user=user,
                role__code="PENDING",
            ).exists()
        )

    def test_create_user_with_role_preset(self):
        data = {
            **self.valid_data,
            "login_slug": "merchuser01",
            "email": "merchuser01@example.com",
            "role_preset_code": "MERCHANDISER",
        }

        serializer = self.Serializer(data=data)

        self.assertTrue(
            serializer.is_valid(),
            serializer.errors,
        )

        user = serializer.save()

        user.refresh_from_db()

        self.assertEqual(
            user.role_preset.code,
            "MERCHANDISER",
        )

        self.assertEqual(
            UserRoleAccess.objects.filter(
                user=user
            ).count(),
            9,
        )

    def test_create_user_with_pattern_master_preset_syncs_master(self):
        data = {
            **self.valid_data,
            "login_slug": "newmaster01",
            "email": "newmaster01@example.com",
            "role_preset_code": "P_MASTER",
        }

        serializer = self.Serializer(data=data)

        self.assertTrue(
            serializer.is_valid(),
            serializer.errors,
        )

        user = serializer.save()

        user.refresh_from_db()

        master = PatternMaster.objects.get(
            user=user
        )

        self.assertEqual(
            master.login_id,
            "newmaster01",
        )

        self.assertTrue(master.active)
        self.assertFalse(master.is_builtin)

    def test_rejects_user_without_email_and_login_id(self):
        data = {
            "display_name": "Missing Identifier",
            "password": "Violet-River!7429-Cloud",
        }

        serializer = self.Serializer(data=data)

        self.assertFalse(serializer.is_valid())
        self.assertIn("login_slug", serializer.errors)

    def test_rejects_duplicate_login_id(self):
        User.objects.create_user(
            login_slug="duplicateuser",
            display_name="Existing User",
            password="Existing#Password2026!",
        )

        data = {
            **self.valid_data,
            "login_slug": "duplicateuser",
        }

        serializer = self.Serializer(data=data)

        self.assertFalse(serializer.is_valid())
        self.assertIn("login_slug", serializer.errors)

    def test_rejects_duplicate_email(self):
        User.objects.create_user(
            email="duplicate@example.com",
            display_name="Existing User",
            password="Existing#Password2026!",
        )

        data = {
            **self.valid_data,
            "email": "duplicate@example.com",
        }

        serializer = self.Serializer(data=data)

        self.assertFalse(serializer.is_valid())
        self.assertIn("email", serializer.errors)

    def test_rejects_invalid_role_preset(self):
        data = {
            **self.valid_data,
            "role_preset_code": "INVALID_PRESET",
        }

        serializer = self.Serializer(data=data)

        self.assertFalse(serializer.is_valid())
        self.assertIn(
            "role_preset_code",
            serializer.errors,
        )

    def test_rejects_admin_preset_assignment(self):
        data = {
            **self.valid_data,
            "role_preset_code": "ADMIN",
        }

        serializer = self.Serializer(data=data)

        self.assertFalse(serializer.is_valid())
        self.assertIn(
            "role_preset_code",
            serializer.errors,
        )


class AdminUserCreateAPITests(TestCase):

    def setUp(self):
        self.client = APIClient()

        self.admin_role = Role.objects.get(code="ADMIN")
        self.store_role = Role.objects.get(code="STORE")

        self.admin = User.objects.create_user(
            login_slug="createadmin",
            email="createadmin@example.com",
            display_name="Create Admin",
            password="Cutman#Secure2026!",
            must_change_password=False,
        )

        UserRoleAccess.objects.create(
            user=self.admin,
            role=self.admin_role,
            permission=UserRoleAccess.Permission.EDIT,
        )

        self.user = User.objects.create_user(
            login_slug="regularuser",
            email="regularuser@example.com",
            display_name="Regular User",
            password="Cutman#Secure2026!",
            must_change_password=False,
        )

        UserRoleAccess.objects.create(
            user=self.user,
            role=self.store_role,
            permission=UserRoleAccess.Permission.EDIT,
        )

        self.client.force_authenticate(user=self.admin)

        self.valid_data = {
            "login_slug": "newapiuser",
            "email": "newapiuser@example.com",
            "display_name": "New API User",
            "password": "Violet-River!7429-Cloud",
        }

    def test_admin_can_create_user(self):
        response = self.client.post(
            "/api/accounts/users/",
            self.valid_data,
            format="json",
        )

        self.assertEqual(
            response.status_code,
            201,
            response.data,
        )

        user = User.objects.get(
            login_slug="newapiuser"
        )

        self.assertEqual(
            user.display_name,
            "New API User",
        )

        self.assertTrue(user.is_active)
        self.assertTrue(user.must_change_password)
        self.assertIsNone(user.role_preset)

    def test_created_user_gets_pending_access_by_default(self):
        response = self.client.post(
            "/api/accounts/users/",
            self.valid_data,
            format="json",
        )

        self.assertEqual(
            response.status_code,
            201,
            response.data,
        )

        user = User.objects.get(
            login_slug="newapiuser"
        )

        self.assertTrue(
            UserRoleAccess.objects.filter(
                user=user,
                role__code="PENDING",
            ).exists()
        )

    def test_regular_user_cannot_create_user(self):
        self.client.force_authenticate(
            user=self.user
        )

        response = self.client.post(
            "/api/accounts/users/",
            self.valid_data,
            format="json",
        )

        self.assertEqual(response.status_code, 403)

        self.assertFalse(
            User.objects.filter(
                login_slug="newapiuser"
            ).exists()
        )

    def test_admin_view_permission_cannot_create_user(self):
        UserRoleAccess.objects.filter(
            user=self.admin,
            role=self.admin_role,
        ).update(
            permission=UserRoleAccess.Permission.VIEW
        )

        response = self.client.post(
            "/api/accounts/users/",
            self.valid_data,
            format="json",
        )

        self.assertEqual(response.status_code, 403)

        self.assertFalse(
            User.objects.filter(
                login_slug="newapiuser"
            ).exists()
        )

    def test_invalid_data_does_not_create_user(self):
        data = {
            **self.valid_data,
            "role_preset_code": "INVALID_PRESET",
        }

        response = self.client.post(
            "/api/accounts/users/",
            data,
            format="json",
        )

        self.assertEqual(response.status_code, 400)

        self.assertFalse(
            User.objects.filter(
                login_slug="newapiuser"
            ).exists()
        )

    def test_duplicate_login_id_does_not_create_user(self):
        User.objects.create_user(
            login_slug="newapiuser",
            display_name="Existing User",
            password="Existing#Password2026!",
        )

        response = self.client.post(
            "/api/accounts/users/",
            self.valid_data,
            format="json",
        )

        self.assertEqual(response.status_code, 400)
        self.assertIn("login_slug", response.data)


class AdminUserUpdateStatusAPITests(TestCase):

    def setUp(self):
        self.client = APIClient()

        self.admin_role = Role.objects.get(code="ADMIN")
        self.store_role = Role.objects.get(code="STORE")

        self.admin = User.objects.create_user(
            login_slug="updateadmin",
            email="updateadmin@example.com",
            display_name="Update Admin",
            password="Cutman#Secure2026!",
            must_change_password=False,
        )

        UserRoleAccess.objects.create(
            user=self.admin,
            role=self.admin_role,
            permission=UserRoleAccess.Permission.EDIT,
        )

        self.user = User.objects.create_user(
            login_slug="targetuser",
            email="targetuser@example.com",
            display_name="Target User",
            password="Cutman#Secure2026!",
            must_change_password=False,
        )

        UserRoleAccess.objects.create(
            user=self.user,
            role=self.store_role,
            permission=UserRoleAccess.Permission.EDIT,
        )

        self.client.force_authenticate(user=self.admin)

    def test_admin_can_update_user_profile(self):
        response = self.client.patch(
            f"/api/accounts/users/{self.user.id}/",
            {
                "display_name": "Updated Target User",
                "login_slug": "updatedtarget",
            },
            format="json",
        )

        self.assertEqual(
            response.status_code,
            200,
            response.data,
        )

        self.user.refresh_from_db()

        self.assertEqual(
            self.user.display_name,
            "Updated Target User",
        )

        self.assertEqual(
            self.user.login_slug,
            "updatedtarget",
        )

    def test_admin_cannot_assign_admin_preset(self):
        response = self.client.patch(
            f"/api/accounts/users/{self.user.id}/",
            {"role_preset_code": "ADMIN"},
            format="json",
        )

        self.assertEqual(response.status_code, 400)

    def test_admin_cannot_remove_all_identifiers(self):
        response = self.client.patch(
            f"/api/accounts/users/{self.user.id}/",
            {
                "email": "",
                "login_slug": "",
            },
            format="json",
        )

        self.assertEqual(response.status_code, 400)

    def test_admin_cannot_assign_duplicate_login_id(self):
        response = self.client.patch(
            f"/api/accounts/users/{self.user.id}/",
            {"login_slug": self.admin.login_slug},
            format="json",
        )

        self.assertEqual(response.status_code, 400)

    def test_regular_user_cannot_update_user(self):
        self.client.force_authenticate(user=self.user)

        response = self.client.patch(
            f"/api/accounts/users/{self.admin.id}/",
            {"display_name": "Unauthorized Change"},
            format="json",
        )

        self.assertEqual(response.status_code, 403)

    def test_admin_can_deactivate_user(self):
        response = self.client.patch(
            f"/api/accounts/users/{self.user.id}/status/",
            {"is_active": False},
            format="json",
        )

        self.assertEqual(
            response.status_code,
            200,
            response.data,
        )

        self.user.refresh_from_db()
        self.assertFalse(self.user.is_active)

    def test_admin_can_reactivate_user(self):
        self.user.is_active = False
        self.user.save()

        response = self.client.patch(
            f"/api/accounts/users/{self.user.id}/status/",
            {"is_active": True},
            format="json",
        )

        self.assertEqual(
            response.status_code,
            200,
            response.data,
        )

        self.user.refresh_from_db()
        self.assertTrue(self.user.is_active)

    def test_admin_cannot_deactivate_self(self):
        response = self.client.patch(
            f"/api/accounts/users/{self.admin.id}/status/",
            {"is_active": False},
            format="json",
        )

        self.assertEqual(response.status_code, 400)

        self.admin.refresh_from_db()
        self.assertTrue(self.admin.is_active)

    def test_regular_user_cannot_change_user_status(self):
        self.client.force_authenticate(user=self.user)

        response = self.client.patch(
            f"/api/accounts/users/{self.admin.id}/status/",
            {"is_active": False},
            format="json",
        )

        self.assertEqual(response.status_code, 403)

class PublicRegistrationAPITests(TestCase):

    def setUp(self):
        self.client = APIClient()

        self.url = "/api/accounts/register/"

        self.password = "Violet-River!7429-Cloud"

    def test_register_with_email_only(self):
        response = self.client.post(
            self.url,
            {
                "email": "publicemail@example.com",
                "display_name": "Public Email User",
                "password": self.password,
            },
            format="json",
        )

        self.assertEqual(
            response.status_code,
            201,
            response.data,
        )

        user = User.objects.get(
            email="publicemail@example.com"
        )

        self.assertEqual(
            user.display_name,
            "Public Email User",
        )

        self.assertIsNone(user.login_slug)
        self.assertTrue(user.is_active)
        self.assertFalse(user.must_change_password)
        self.assertIsNone(user.role_preset)
        self.assertTrue(user.check_password(self.password))

        self.assertTrue(
            UserRoleAccess.objects.filter(
                user=user,
                role__code="PENDING",
                permission="VIEW",
            ).exists()
        )

    def test_register_with_login_id_only(self):
        response = self.client.post(
            self.url,
            {
                "login_slug": "publicuser01",
                "display_name": "Public Login User",
                "password": self.password,
            },
            format="json",
        )

        self.assertEqual(
            response.status_code,
            201,
            response.data,
        )

        user = User.objects.get(
            login_slug="publicuser01"
        )

        self.assertIsNone(user.email)
        self.assertEqual(
            user.display_name,
            "Public Login User",
        )

        self.assertTrue(
            UserRoleAccess.objects.filter(
                user=user,
                role__code="PENDING",
            ).exists()
        )

    def test_register_with_email_and_login_id(self):
        response = self.client.post(
            self.url,
            {
                "email": "both@example.com",
                "login_slug": "bothuser01",
                "display_name": "Both Identifiers User",
                "password": self.password,
            },
            format="json",
        )

        self.assertEqual(
            response.status_code,
            201,
            response.data,
        )

        user = User.objects.get(
            login_slug="bothuser01"
        )

        self.assertEqual(
            user.email,
            "both@example.com",
        )

    def test_reject_registration_without_email_and_login_id(self):
        response = self.client.post(
            self.url,
            {
                "display_name": "Missing Identifier",
                "password": self.password,
            },
            format="json",
        )

        self.assertEqual(
            response.status_code,
            400,
        )

    def test_reject_duplicate_email(self):
        User.objects.create_user(
            email="duplicate@example.com",
            display_name="Existing User",
            password=self.password,
        )

        response = self.client.post(
            self.url,
            {
                "email": "duplicate@example.com",
                "display_name": "Duplicate User",
                "password": self.password,
            },
            format="json",
        )

        self.assertEqual(
            response.status_code,
            400,
        )

    def test_reject_duplicate_login_id(self):
        User.objects.create_user(
            login_slug="duplicateuser",
            display_name="Existing User",
            password=self.password,
        )

        response = self.client.post(
            self.url,
            {
                "login_slug": "duplicateuser",
                "display_name": "Duplicate User",
                "password": self.password,
            },
            format="json",
        )

        self.assertEqual(
            response.status_code,
            400,
        )

    def test_public_user_cannot_assign_admin_access(self):
        response = self.client.post(
            self.url,
            {
                "email": "attemptadmin@example.com",
                "display_name": "Attempt Admin",
                "password": self.password,
                "role_preset_code": "ADMIN",
                "roles": ["ADMIN"],
                "is_staff": True,
                "is_superuser": True,
            },
            format="json",
        )

        self.assertEqual(
            response.status_code,
            201,
            response.data,
        )

        user = User.objects.get(
            email="attemptadmin@example.com"
        )

        user.refresh_from_db()

        self.assertFalse(user.is_staff)
        self.assertFalse(user.is_superuser)
        self.assertIsNone(user.role_preset)

        self.assertFalse(
            UserRoleAccess.objects.filter(
                user=user,
                role__code="ADMIN",
            ).exists()
        )

        self.assertTrue(
            UserRoleAccess.objects.filter(
                user=user,
                role__code="PENDING",
            ).exists()
        )

    def test_registered_user_can_login(self):
        registration_response = self.client.post(
            self.url,
            {
                "login_slug": "newloginuser",
                "display_name": "New Login User",
                "password": self.password,
            },
            format="json",
        )

        self.assertEqual(
            registration_response.status_code,
            201,
        )

        login_response = self.client.post(
            "/api/accounts/login/",
            {
                "identifier": "newloginuser",
                "password": self.password,
            },
            format="json",
        )

        self.assertEqual(
            login_response.status_code,
            200,
            login_response.data,
        )

        self.assertIn("access", login_response.data)
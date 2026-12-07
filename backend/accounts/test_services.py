
from django.core.exceptions import ValidationError
from django.test import TestCase

from .models import (
    Role,
    RolePreset,
    User,
    UserRoleAccess,
)
from .services import (
    apply_role_preset,
    set_department_permission,
)


class RolePresetServiceTests(TestCase):

    def setUp(self):
        self.user = User.objects.create_user(
            login_slug="service_test_user",
            display_name="Service Test User",
            password="TestPassword123!",
        )

    def get_access_map(self):
        return {
            access.role.code: access.permission
            for access in UserRoleAccess.objects.filter(
                user=self.user
            ).select_related("role")
        }

    def test_apply_merchandiser_preset(self):
        apply_role_preset(
            self.user.id,
            "MERCHANDISER",
        )

        access_map = self.get_access_map()

        self.assertEqual(len(access_map), 9)
        self.assertEqual(
            access_map["MERCHANDISER"],
            UserRoleAccess.Permission.EDIT,
        )
        self.assertEqual(
            access_map["STORE"],
            UserRoleAccess.Permission.VIEW,
        )

        self.user.refresh_from_db()
        self.assertEqual(
            self.user.role_preset.code,
            "MERCHANDISER",
        )

    def test_apply_preset_preserves_admin_access(self):
        admin_role = Role.objects.get(code="ADMIN")

        UserRoleAccess.objects.create(
            user=self.user,
            role=admin_role,
            permission=UserRoleAccess.Permission.EDIT,
        )

        apply_role_preset(
            self.user.id,
            "STORE",
        )

        access_map = self.get_access_map()

        self.assertEqual(
            access_map["ADMIN"],
            UserRoleAccess.Permission.EDIT,
        )
        self.assertEqual(
            access_map["STORE"],
            UserRoleAccess.Permission.EDIT,
        )

    def test_apply_pending_removes_department_access(self):
        apply_role_preset(
            self.user.id,
            "MERCHANDISER",
        )

        apply_role_preset(
            self.user.id,
            "PENDING",
        )

        access_map = self.get_access_map()

        self.assertEqual(
            access_map,
            {
                "PENDING": UserRoleAccess.Permission.VIEW,
            },
        )

        self.user.refresh_from_db()
        self.assertIsNone(self.user.role_preset)

    def test_set_department_permission_updates_access(self):
        apply_role_preset(
            self.user.id,
            "MERCHANDISER",
        )

        set_department_permission(
            self.user.id,
            "STORE",
            "EDIT",
        )

        access_map = self.get_access_map()

        self.assertEqual(
            access_map["STORE"],
            UserRoleAccess.Permission.EDIT,
        )

        self.user.refresh_from_db()
        self.assertIsNone(self.user.role_preset)

    def test_set_department_permission_none_removes_access(self):
        apply_role_preset(
            self.user.id,
            "MERCHANDISER",
        )

        set_department_permission(
            self.user.id,
            "STORE",
            "NONE",
        )

        access_map = self.get_access_map()

        self.assertNotIn("STORE", access_map)
        self.assertIn("MERCHANDISER", access_map)


class AdminAccessServiceTests(TestCase):

    def setUp(self):
        self.admin_user = User.objects.create_user(
            login_slug="first_admin",
            display_name="First Admin",
            password="TestPassword123!",
        )

        self.second_user = User.objects.create_user(
            login_slug="second_admin",
            display_name="Second Admin",
            password="TestPassword123!",
        )

        self.admin_role = Role.objects.get(code="ADMIN")

        UserRoleAccess.objects.create(
            user=self.admin_user,
            role=self.admin_role,
            permission=UserRoleAccess.Permission.EDIT,
        )

    def test_enable_admin_access(self):
        from .services import set_admin_access

        set_admin_access(self.second_user.id, True)

        self.assertTrue(
            UserRoleAccess.objects.filter(
                user=self.second_user,
                role=self.admin_role,
                permission=UserRoleAccess.Permission.EDIT,
            ).exists()
        )

    def test_disable_admin_access_when_another_admin_exists(self):
        from .services import set_admin_access

        set_admin_access(self.second_user.id, True)
        set_admin_access(self.second_user.id, False)

        self.assertFalse(
            UserRoleAccess.objects.filter(
                user=self.second_user,
                role=self.admin_role,
            ).exists()
        )

    def test_cannot_remove_last_active_admin(self):
        from .services import set_admin_access

        with self.assertRaises(ValidationError):
            set_admin_access(self.admin_user.id, False)

        self.assertTrue(
            UserRoleAccess.objects.filter(
                user=self.admin_user,
                role=self.admin_role,
                permission=UserRoleAccess.Permission.EDIT,
            ).exists()
        )



class PatternMasterServiceTests(TestCase):

    def setUp(self):
        from .models import MasterAlias, PatternMaster

        self.MasterAlias = MasterAlias
        self.PatternMaster = PatternMaster

        self.user = User.objects.create_user(
            login_slug="tanvir_login",
            display_name="Tanvir User",
            password="TestPassword123!",
        )

        self.preset = RolePreset.objects.get(code="P_MASTER")

    def assign_pattern_master_preset(self):
        apply_role_preset(
            self.user.id,
            "P_MASTER",
        )
        self.user.refresh_from_db()

    def get_aliases(self, master):
        return set(
            self.MasterAlias.objects.filter(
                pattern_master=master
            ).values_list(
                "normalized_alias",
                flat=True,
            )
        )

    def test_creates_custom_pattern_master(self):
        from .services import sync_pattern_master

        self.assign_pattern_master_preset()

        master = sync_pattern_master(self.user.id)

        self.assertEqual(master.user_id, self.user.id)
        self.assertEqual(master.login_id, "tanvir_login")
        self.assertTrue(master.active)
        self.assertFalse(master.is_builtin)

    def test_creates_all_expected_aliases(self):
        from .services import sync_pattern_master

        self.assign_pattern_master_preset()

        master = sync_pattern_master(self.user.id)

        aliases = self.get_aliases(master)

        self.assertEqual(
            aliases,
            {
                "tanvir_login",
                "tanvir user",
                "tanviruser",
            },
        )

    def test_reuses_existing_alias(self):
        from .services import sync_pattern_master

        master = self.PatternMaster.objects.create(
            name="Existing Master",
            login_id="old_login",
            is_builtin=True,
        )

        self.MasterAlias.objects.create(
            pattern_master=master,
            alias="tanvir_login",
        )

        count_before = self.PatternMaster.objects.count()

        self.assign_pattern_master_preset()

        result = sync_pattern_master(self.user.id)

        self.assertEqual(result.id, master.id)
        self.assertEqual(result.user_id, self.user.id)
        self.assertTrue(result.is_builtin)

        self.assertEqual(
            self.PatternMaster.objects.count(),
            count_before,
        )

    def test_adds_aliases_when_existing_custom_master_is_updated(self):
        from .services import sync_pattern_master

        self.assign_pattern_master_preset()

        master = sync_pattern_master(self.user.id)

        self.user.login_slug = "new_tanvir_login"
        self.user.display_name = "Tanvir Updated"
        self.user.save(
            update_fields=[
                "login_slug",
                "display_name",
                "updated_at",
            ]
        )

        updated_master = sync_pattern_master(self.user.id)

        self.assertEqual(updated_master.id, master.id)
        self.assertEqual(
            updated_master.login_id,
            "new_tanvir_login",
        )
        self.assertEqual(
            updated_master.name,
            "Tanvir Updated",
        )

        aliases = self.get_aliases(updated_master)

        # Old aliases must remain.
        self.assertIn("tanvir_login", aliases)

        # New aliases must be added.
        self.assertIn("new_tanvir_login", aliases)
        self.assertIn("tanvir updated", aliases)
        self.assertIn("tanvirupdated", aliases)

    def test_builtin_master_canonical_identity_is_preserved(self):
        from .services import sync_pattern_master

        master = self.PatternMaster.objects.create(
            name="Canonical Master",
            login_id="canonical_login",
            is_builtin=True,
        )

        self.user.login_slug = "canonical_login"
        self.user.display_name = "Changed User Name"
        self.user.save()

        self.assign_pattern_master_preset()

        result = sync_pattern_master(self.user.id)

        result.refresh_from_db()

        self.assertEqual(result.id, master.id)
        self.assertEqual(result.name, "Canonical Master")
        self.assertEqual(result.login_id, "canonical_login")
        self.assertTrue(result.is_builtin)

        aliases = self.get_aliases(result)

        self.assertIn("canonical_login", aliases)
        self.assertIn("canonical master", aliases)
        self.assertIn("canonicalmaster", aliases)

        # Built-in canonical identity must not be replaced
        # by the user's changed display name.
        self.assertNotIn("changed user name", aliases)

    def test_rejects_ambiguous_login_id(self):
        from .services import sync_pattern_master

        master_one = self.PatternMaster.objects.create(
            name="Master One",
            login_id="master_one",
        )

        master_two = self.PatternMaster.objects.create(
            name="Master Two",
            login_id="master_two",
        )

        self.MasterAlias.objects.create(
            pattern_master=master_one,
            alias="tanvir_login",
        )

        self.MasterAlias.objects.create(
            pattern_master=master_two,
            alias="tanvir_login",
        )

        self.assign_pattern_master_preset()

        with self.assertRaises(ValidationError):
            sync_pattern_master(self.user.id)

    def test_rejects_master_linked_to_another_user(self):
        from .services import sync_pattern_master

        other_user = User.objects.create_user(
            login_slug="other_login",
            display_name="Other User",
            password="TestPassword123!",
        )

        master = self.PatternMaster.objects.create(
            name="Already Linked Master",
            login_id="already_linked",
            user=other_user,
        )

        self.MasterAlias.objects.create(
            pattern_master=master,
            alias="tanvir_login",
        )

        self.assign_pattern_master_preset()

        with self.assertRaises(ValidationError):
            sync_pattern_master(self.user.id)

    def test_deactivates_custom_master_without_deleting(self):
        from .services import (
            deactivate_pattern_master,
            sync_pattern_master,
        )

        self.assign_pattern_master_preset()
        master = sync_pattern_master(self.user.id)

        deactivate_pattern_master(self.user.id)

        master.refresh_from_db()

        self.assertFalse(master.active)
        self.assertIsNone(master.user_id)

        self.assertTrue(
            self.PatternMaster.objects.filter(
                pk=master.pk
            ).exists()
        )

    def test_builtin_master_remains_active(self):
        from .services import (
            deactivate_pattern_master,
            sync_pattern_master,
        )

        master = self.PatternMaster.objects.create(
            name="Built-in Master",
            login_id="builtin_login",
            is_builtin=True,
        )

        self.user.login_slug = "builtin_login"
        self.user.save()

        self.assign_pattern_master_preset()
        sync_pattern_master(self.user.id)

        deactivate_pattern_master(self.user.id)

        master.refresh_from_db()

        self.assertTrue(master.active)
        self.assertIsNone(master.user_id)
        self.assertTrue(master.is_builtin)

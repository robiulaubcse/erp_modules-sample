
from datetime import date, datetime, timedelta
from decimal import Decimal
from unittest.mock import patch

from django.test import TestCase
from django.utils import timezone
from rest_framework.test import APIClient

from accounts.models import User, Role, RolePreset, UserRoleAccess
from orders.models import Order
from cutting.models import CutPlan

from .services import (
    can_view_sewing,
    can_edit_sewing,
    can_admin_edit_stage,
    start_sewing,
    pause_sewing,
    resume_sewing,
    complete_sewing,
)

from .sewing_time import (
    get_excluded_sewing_break_ms,
    is_within_excluded_sewing_break,
    calculate_plan_sewing_time_stats,
    format_compact_sewing_duration,
)


class SewingTestBase(TestCase):

    def setUp(self):
        self.client = APIClient()

        self.roles = {}
        for code in ("ADMIN", "SEWING"):
            self.roles[code], _ = Role.objects.get_or_create(
                code=code,
                defaults={"label": code.title()},
            )

        self.presets = {}
        for code in ("SEWING", "QC", "IE"):
            self.presets[code], _ = RolePreset.objects.get_or_create(
                code=code,
                defaults={"label": code},
            )

        self.sewing_user = self.create_user(
            "sewing_user", "SEWING"
        )
        self.sewing_viewer = self.create_user(
            "sewing_viewer", "QC"
        )
        self.ie_user = self.create_user("ie_user", "IE")
        self.admin_user = self.create_user("admin_user", "QC")
        self.other_user = self.create_user("other_user", "QC")

        UserRoleAccess.objects.create(
            user=self.sewing_user,
            role=self.roles["SEWING"],
            permission="EDIT",
        )

        UserRoleAccess.objects.create(
            user=self.sewing_viewer,
            role=self.roles["SEWING"],
            permission="VIEW",
        )

        UserRoleAccess.objects.create(
            user=self.admin_user,
            role=self.roles["ADMIN"],
            permission="EDIT",
        )

        self.order = Order.objects.create(
            po_number="TEST-PO-001",
            buyer="TEST-BUYER",
            style_code="TEST-STYLE",
            target_qty=100,
            delivery_date=date(2026, 12, 31),
            created_by=self.admin_user,
        )

        self.plan = CutPlan.objects.create(
            order=self.order,
            status="COMPLETED",
            created_by=self.admin_user,
            planned_by=self.admin_user,
        )

    def create_user(self, username, preset_code):
        user = User.objects.create_user(
            login_slug=username,
            email=f"{username}@example.com",
            password="TestPassword123!",
            display_name=username,
            role_preset=self.presets[preset_code],
        )
        return user

    def authenticate(self, user):
        self.client.force_authenticate(user=user)

    @property
    def admin_edit_url(self):
        return f"/api/production/sewing/plans/{self.plan.id}/admin-edit/"

    @property
    def action_url(self):
        return f"/api/production/sewing/plans/{self.plan.id}/"


class SewingPermissionTests(SewingTestBase):

    def test_admin_can_perform_all_sewing_actions(self):
        self.assertTrue(can_view_sewing(self.admin_user))
        self.assertTrue(can_edit_sewing(self.admin_user))
        self.assertTrue(can_admin_edit_stage(self.admin_user))

    def test_ie_can_view_and_admin_edit(self):
        self.assertTrue(can_view_sewing(self.ie_user))
        self.assertFalse(can_edit_sewing(self.ie_user))
        self.assertTrue(can_admin_edit_stage(self.ie_user))

    def test_inactive_sewing_user_is_denied(self):
        self.sewing_user.is_active = False
        self.sewing_user.save()

        self.assertFalse(can_view_sewing(self.sewing_user))
        self.assertFalse(can_edit_sewing(self.sewing_user))

    def test_sewing_edit_user_can_view_and_edit(self):
        self.assertTrue(can_view_sewing(self.sewing_user))
        self.assertTrue(can_edit_sewing(self.sewing_user))

    def test_sewing_view_user_can_only_view(self):
        self.assertTrue(can_view_sewing(self.sewing_viewer))
        self.assertFalse(can_edit_sewing(self.sewing_viewer))

    def test_user_without_sewing_permission_is_denied(self):
        self.assertFalse(can_view_sewing(self.other_user))
        self.assertFalse(can_edit_sewing(self.other_user))


class SewingLifecycleAPITests(SewingTestBase):

    def test_sewing_plan_list_requires_permission(self):
        self.authenticate(self.sewing_user)

        response = self.client.get(
            "/api/production/sewing/plans/"
        )

        self.assertEqual(response.status_code, 200)

    def test_user_without_permission_cannot_view_list(self):
        self.authenticate(self.other_user)

        response = self.client.get(
            "/api/production/sewing/plans/"
        )

        self.assertEqual(response.status_code, 403)

    def test_sewing_view_permission_cannot_start(self):
        self.authenticate(self.sewing_viewer)

        response = self.client.post(
            f"{self.action_url}start/",
            {},
            format="json",
        )

        self.assertEqual(response.status_code, 403)

    def test_sewing_can_start_completed_cut_plan(self):
        self.authenticate(self.sewing_user)

        response = self.client.post(
            f"{self.action_url}start/",
            {},
            format="json",
        )

        self.assertEqual(response.status_code, 200)

        self.plan.refresh_from_db()
        self.assertEqual(self.plan.sewing_status, "IN_PROGRESS")
        self.assertIsNotNone(self.plan.sewing_started_at)

    def test_sewing_cannot_start_before_cutting_completed(self):
        self.plan.status = "IN_PROGRESS"
        self.plan.save()

        self.authenticate(self.sewing_user)

        response = self.client.post(
            f"{self.action_url}start/",
            {},
            format="json",
        )

        self.assertEqual(response.status_code, 400)

    def test_duplicate_start_is_rejected(self):
        self.authenticate(self.sewing_user)

        first = self.client.post(
            f"{self.action_url}start/",
            {},
            format="json",
        )

        second = self.client.post(
            f"{self.action_url}start/",
            {},
            format="json",
        )

        self.assertEqual(first.status_code, 200)
        self.assertEqual(second.status_code, 400)

    def test_pause_and_resume_updates_history_and_duration(self):
        self.authenticate(self.sewing_user)

        self.client.post(
            f"{self.action_url}start/",
            {},
            format="json",
        )

        pause_response = self.client.post(
            f"{self.action_url}pause/",
            {},
            format="json",
        )

        self.assertEqual(pause_response.status_code, 200)

        self.plan.refresh_from_db()
        self.assertEqual(self.plan.sewing_status, "PAUSED")

        resume_response = self.client.post(
            f"{self.action_url}resume/",
            {},
            format="json",
        )

        self.assertEqual(resume_response.status_code, 200)

        self.plan.refresh_from_db()
        self.assertEqual(self.plan.sewing_status, "IN_PROGRESS")
        self.assertEqual(len(self.plan.sewing_pause_history), 1)
        self.assertIn(
            "resumedAt",
            self.plan.sewing_pause_history[0],
        )
        self.assertGreaterEqual(
            self.plan.sewing_total_paused_ms,
            0,
        )

    def test_pause_without_start_is_rejected(self):
        self.authenticate(self.sewing_user)

        response = self.client.post(
            f"{self.action_url}pause/",
            {},
            format="json",
        )

        self.assertEqual(response.status_code, 400)

    def test_resume_without_pause_is_rejected(self):
        self.authenticate(self.sewing_user)

        self.client.post(
            f"{self.action_url}start/",
            {},
            format="json",
        )

        response = self.client.post(
            f"{self.action_url}resume/",
            {},
            format="json",
        )

        self.assertEqual(response.status_code, 400)

    def test_complete_in_progress_sewing(self):
        self.authenticate(self.sewing_user)

        self.client.post(
            f"{self.action_url}start/",
            {},
            format="json",
        )

        response = self.client.post(
            f"{self.action_url}complete/",
            {},
            format="json",
        )

        self.assertEqual(response.status_code, 200)

        self.plan.refresh_from_db()
        self.assertEqual(self.plan.sewing_status, "COMPLETED")
        self.assertIsNotNone(self.plan.sewing_completed_at)

    def test_complete_while_paused_closes_pause_interval(self):
        self.authenticate(self.sewing_user)

        self.client.post(
            f"{self.action_url}start/",
            {},
            format="json",
        )

        self.client.post(
            f"{self.action_url}pause/",
            {},
            format="json",
        )

        response = self.client.post(
            f"{self.action_url}complete/",
            {},
            format="json",
        )

        self.assertEqual(response.status_code, 200)

        self.plan.refresh_from_db()
        self.assertEqual(self.plan.sewing_status, "COMPLETED")
        self.assertIsNone(self.plan.sewing_paused_at)
        self.assertIn(
            "resumedAt",
            self.plan.sewing_pause_history[-1],
        )

    def test_complete_without_start_is_rejected(self):
        self.authenticate(self.sewing_user)

        response = self.client.post(
            f"{self.action_url}complete/",
            {},
            format="json",
        )

        self.assertEqual(response.status_code, 400)

    def test_missing_plan_returns_404(self):
        self.authenticate(self.sewing_user)

        import uuid

        response = self.client.post(
            f"/api/production/sewing/plans/{uuid.uuid4()}/start/",
            {},
            format="json",
        )

        self.assertEqual(response.status_code, 404)


class SewingAdminEditAPITests(SewingTestBase):

    def test_admin_can_edit_sewing_details(self):
        self.authenticate(self.ie_user)

        response = self.client.patch(
            self.admin_edit_url,
            {
                "sewing_status": "COMPLETED",
                "sewing_started_at": "2026-12-07T09:00:00+06:00",
                "sewing_completed_at": "2026-12-07T17:00:00+06:00",
                "sewing_total_paused_min": "30",
                "remarks": "Admin correction",
            },
            format="json",
        )

        self.assertEqual(response.status_code, 200, response.data)

        self.plan.refresh_from_db()
        self.assertEqual(self.plan.sewing_status, "COMPLETED")
        self.assertEqual(
            self.plan.sewing_total_paused_ms,
            30 * 60 * 1000,
        )
        self.assertEqual(
            self.plan.last_admin_edit_remarks,
            "Admin correction",
        )

    def test_ie_can_admin_edit_sewing_details(self):
        self.authenticate(self.ie_user)

        response = self.client.patch(
            self.admin_edit_url,
            {
                "sewing_status": "IN_PROGRESS",
            },
            format="json",
        )

        self.assertEqual(response.status_code, 200)

    def test_regular_sewing_user_cannot_admin_edit(self):
        self.authenticate(self.sewing_user)

        response = self.client.patch(
            self.admin_edit_url,
            {
                "sewing_status": "COMPLETED",
            },
            format="json",
        )

        self.assertEqual(response.status_code, 403)

    def test_regular_user_cannot_admin_edit(self):
        self.authenticate(self.other_user)

        response = self.client.patch(
            self.admin_edit_url,
            {
                "sewing_status": "COMPLETED",
            },
            format="json",
        )

        self.assertEqual(response.status_code, 403)

    def test_completion_before_start_is_rejected(self):
        self.authenticate(self.ie_user)

        response = self.client.patch(
            self.admin_edit_url,
            {
                "sewing_started_at": "2026-12-07T17:00:00+06:00",
                "sewing_completed_at": "2026-12-07T09:00:00+06:00",
            },
            format="json",
        )

        self.assertEqual(response.status_code, 400)

    def test_partial_patch_is_supported(self):
        self.authenticate(self.ie_user)

        response = self.client.patch(
            self.admin_edit_url,
            {
                "sewing_status": "IN_PROGRESS",
            },
            format="json",
        )

        self.assertEqual(response.status_code, 200)

    def test_admin_edit_does_not_modify_pause_history(self):
        self.authenticate(self.ie_user)

        original_history = [
            {
                "pausedAt": "2026-12-07T10:00:00+06:00",
                "resumedAt": "2026-12-07T10:30:00+06:00",
                "pausedBy": "User",
                "resumedBy": "User",
            }
        ]

        self.plan.sewing_pause_history = original_history
        self.plan.save()

        response = self.client.patch(
            self.admin_edit_url,
            {
                "sewing_total_paused_min": "45",
            },
            format="json",
        )

        self.assertEqual(response.status_code, 200, response.data)

        self.plan.refresh_from_db()
        self.assertEqual(
            self.plan.sewing_pause_history,
            original_history,
        )

    def test_negative_pause_minutes_are_rejected(self):
        self.authenticate(self.ie_user)

        response = self.client.patch(
            self.admin_edit_url,
            {
                "sewing_total_paused_min": "-5",
            },
            format="json",
        )

        self.assertEqual(response.status_code, 400)

    def test_empty_admin_patch_is_rejected(self):
        self.authenticate(self.ie_user)

        response = self.client.patch(
            self.admin_edit_url,
            {},
            format="json",
        )

        self.assertEqual(response.status_code, 400)


class SewingTimeCalculationTests(TestCase):

    def make_plan(self, **overrides):
        defaults = {
            "sewing_started_at": timezone.make_aware(
                datetime(2026, 12, 7, 9, 0)
            ),
            "sewing_completed_at": timezone.make_aware(
                datetime(2026, 12, 7, 17, 0)
            ),
            "sewing_status": "COMPLETED",
            "sewing_paused_at": None,
            "sewing_total_paused_ms": 0,
            "sewing_pause_history": [],
        }
        defaults.update(overrides)

        class Plan:
            pass

        plan = Plan()

        for key, value in defaults.items():
            setattr(plan, key, value)

        return plan

    def test_daily_break_is_excluded(self):
        start = timezone.make_aware(
            datetime(2026, 12, 7, 9, 0)
        )
        end = timezone.make_aware(
            datetime(2026, 12, 7, 17, 0)
        )

        excluded = get_excluded_sewing_break_ms(start, end)

        self.assertEqual(
            excluded,
            60 * 60 * 1000,
        )

    def test_break_overlap_is_excluded_once(self):
        plan = self.make_plan(
            sewing_pause_history=[
                {
                    "pausedAt": "2026-12-07T12:30:00+06:00",
                    "resumedAt": "2026-12-07T14:30:00+06:00",
                }
            ],
            sewing_total_paused_ms=2 * 60 * 60 * 1000,
        )

        stats = calculate_plan_sewing_time_stats(plan)

        self.assertEqual(
            stats["effective_elapsed_ms"],
            7 * 60 * 60 * 1000,
        )
        self.assertEqual(
            stats["effective_paused_ms"],
            60 * 60 * 1000,
        )
        self.assertEqual(
            stats["net_duration_ms"],
            6 * 60 * 60 * 1000,
        )

    def test_admin_added_pause_minutes_are_preserved(self):
        plan = self.make_plan(
            sewing_pause_history=[
                {
                    "pausedAt": "2026-12-07T10:00:00+06:00",
                    "resumedAt": "2026-12-07T10:30:00+06:00",
                }
            ],
            sewing_total_paused_ms=60 * 60 * 1000,
        )

        stats = calculate_plan_sewing_time_stats(plan)

        self.assertEqual(
            stats["effective_paused_ms"],
            60 * 60 * 1000,
        )

    def test_active_pause_is_counted(self):
        plan = self.make_plan(
            sewing_status="PAUSED",
            sewing_paused_at=timezone.make_aware(
                datetime(2026, 12, 7, 16, 0)
            ),
            sewing_completed_at=None,
        )

        reference_now = timezone.make_aware(
            datetime(2026, 12, 7, 17, 0)
        )

        stats = calculate_plan_sewing_time_stats(
            plan,
            reference_now,
        )

        self.assertEqual(
            stats["current_pause_ms"],
            60 * 60 * 1000,
        )
        self.assertEqual(
            stats["net_duration_ms"],
            6 * 60 * 60 * 1000,
        )

    def test_compact_completed_duration(self):
        plan = self.make_plan()

        self.assertEqual(
            format_compact_sewing_duration(plan),
            "7h",
        )

    def test_break_detection_uses_local_time(self):
        timestamp = timezone.make_aware(
            datetime(2026, 12, 7, 13, 30)
        )

        self.assertTrue(
            is_within_excluded_sewing_break(timestamp)
        )

        outside = timezone.make_aware(
            datetime(2026, 12, 7, 14, 0)
        )

        self.assertFalse(
            is_within_excluded_sewing_break(outside)
        )

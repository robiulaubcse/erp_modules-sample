
from datetime import date
from decimal import Decimal

from django.test import TestCase
from django.utils import timezone
from rest_framework.test import APIClient

from accounts.models import (
    User,
    Role,
    RolePreset,
    UserRoleAccess,
)
from orders.models import Order
from inventory.models import Roll, RollIssueLine, RollStockMovement

from .models import CutPlan, CutPlanRoll
from .services import (
    can_create_cut_plan,
    can_cancel_cut_plan,
    can_start_cut_job,
    can_complete_cut_job,
    get_plannable_yards_for_roll,
)


class CuttingPermissionTests(TestCase):

    def setUp(self):
        self.roles = {}

        for code in ("ADMIN", "PLANNER", "CUTTER"):
            self.roles[code], _ = Role.objects.get_or_create(
                code=code,
                defaults={"label": code.title()},
            )

        self.presets = {}

        for code in ("PLANNER", "QC", "IE", "CUTTER"):
            self.presets[code], _ = RolePreset.objects.get_or_create(
                code=code,
                defaults={"label": code},
            )

        self.planner = self.create_user(
            "planner", "PLANNER", ["PLANNER"]
        )
        self.qc = self.create_user(
            "qc", "QC", ["PLANNER", "CUTTER"]
        )
        self.ie = self.create_user(
            "ie", "IE", ["PLANNER", "CUTTER"]
        )
        self.cutter = self.create_user(
            "cutter", "CUTTER", ["CUTTER"]
        )
        self.admin = self.create_user(
            "admin", None, ["ADMIN"]
        )

    def create_user(self, login, preset_code, role_codes):
        user = User.objects.create_user(
            login_slug=login,
            email=f"{login}@example.com",
            display_name=login.title(),
            password="TestPassword#2026",
            must_change_password=False,
            role_preset=self.presets.get(preset_code),
        )

        for role_code in role_codes:
            UserRoleAccess.objects.create(
                user=user,
                role=self.roles[role_code],
                permission="EDIT",
            )

        return user

    def test_planner_can_create_and_cancel(self):
        self.assertTrue(can_create_cut_plan(self.planner))
        self.assertTrue(can_cancel_cut_plan(self.planner))

    def test_qc_cannot_create_or_cancel(self):
        self.assertFalse(can_create_cut_plan(self.qc))
        self.assertFalse(can_cancel_cut_plan(self.qc))

    def test_ie_can_cancel_but_cannot_create(self):
        self.assertFalse(can_create_cut_plan(self.ie))
        self.assertTrue(can_cancel_cut_plan(self.ie))

    def test_cutter_can_start_and_complete(self):
        self.assertTrue(can_start_cut_job(self.cutter))
        self.assertTrue(can_complete_cut_job(self.cutter))

    def test_admin_can_perform_all_actions(self):
        self.assertTrue(can_create_cut_plan(self.admin))
        self.assertTrue(can_cancel_cut_plan(self.admin))
        self.assertTrue(can_start_cut_job(self.admin))
        self.assertTrue(can_complete_cut_job(self.admin))

    def test_inactive_user_cannot_perform_actions(self):
        self.planner.is_active = False
        self.planner.save()

        self.assertFalse(can_create_cut_plan(self.planner))
        self.assertFalse(can_cancel_cut_plan(self.planner))
        self.assertFalse(can_start_cut_job(self.planner))
        self.assertFalse(can_complete_cut_job(self.planner))


class CutPlanCreateAPITests(TestCase):

    def setUp(self):
        self.client = APIClient()

        self.planner_role = Role.objects.get(code="PLANNER")

        self.planner_preset, _ = RolePreset.objects.get_or_create(
            code="PLANNER",
            defaults={"label": "Planner"},
        )

        self.qc_preset, _ = RolePreset.objects.get_or_create(
            code="QC",
            defaults={"label": "QC"},
        )

        self.planner = self.create_user(
            "cutplanner",
            self.planner_preset,
        )

        self.qc = self.create_user(
            "cutqc",
            self.qc_preset,
        )

        self.grant(self.planner, self.planner_role)
        self.grant(self.qc, self.planner_role)

        self.order = Order.objects.create(
            po_number="PO-CUT-001",
            reference_number="REQ-CUT-001",
            buyer="Test Buyer",
            style_code="CUT-STYLE-001",
            target_qty=100,
            delivery_date=date(2027, 1, 15),
            created_by=self.planner,
        )

        self.roll = Roll.objects.create(
            order=self.order,
            style_code=self.order.style_code,
            factory_roll_no="CUT-FAC-001",
            current_yards=Decimal("120.00"),
            original_yards=Decimal("120.00"),
            width=Decimal("58.00"),
            pattern="Solid",
            status=Roll.Status.ISSUED,
            is_shared=False,
            received_at=timezone.now(),
        )

        self.url = "/api/cutting/plans/"

    def create_user(self, login, preset):
        return User.objects.create_user(
            login_slug=login,
            email=f"{login}@example.com",
            display_name=login,
            password="Cutman#Secure2026!",
            must_change_password=False,
            role_preset=preset,
        )

    def grant(self, user, role):
        UserRoleAccess.objects.create(
            user=user,
            role=role,
            permission="EDIT",
        )

    def payload(self, **overrides):
        data = {
            "order_id": str(self.order.id),
            "roll_ids": [str(self.roll.id)],
            "marker_ratio": {
                "S": 2,
                "M": 2,
                "L": 1,
            },
            "lay_count": 10,
            "total_planned_pcs": 50,
            "marker_length": "5.00",
            "bypass_trim_warning": True,
        }

        data.update(overrides)
        return data

    def create_shared_roll(self, factory_roll_no="SHARED-FAC-001"):
        return Roll.objects.create(
            order=None,
            style_code="",
            factory_roll_no=factory_roll_no,
            current_yards=Decimal("120.00"),
            original_yards=Decimal("120.00"),
            width=Decimal("58.00"),
            pattern="Solid",
            status=Roll.Status.AVAILABLE,
            is_shared=True,
            shared_styles=["CUT-STYLE-001"],
            received_at=timezone.now(),
        )

    def create_second_order(self):
        return Order.objects.create(
            po_number="PO-CUT-002",
            reference_number="REQ-CUT-002",
            buyer="Test Buyer 2",
            style_code="CUT-STYLE-001",
            target_qty=100,
            delivery_date=date(2027, 1, 20),
            created_by=self.planner,
        )

    def post_plan(self, order, rolls, marker_length="5.00"):
        self.client.force_authenticate(user=self.planner)

        return self.client.post(
            self.url,
            {
                "order_id": str(order.id),
                "roll_ids": [str(roll.id) for roll in rolls],
                "marker_ratio": {
                    "S": 2,
                    "M": 2,
                    "L": 1,
                },
                "lay_count": 10,
                "total_planned_pcs": 50,
                "marker_length": marker_length,
                "bypass_trim_warning": True,
            },
            format="json",
        )

    def test_planner_can_create_cut_plan(self):
        self.client.force_authenticate(user=self.planner)

        response = self.client.post(
            self.url,
            self.payload(),
            format="json",
        )

        self.assertEqual(response.status_code, 201)
        self.assertEqual(CutPlan.objects.count(), 1)
        self.assertEqual(CutPlanRoll.objects.count(), 1)

        self.roll.refresh_from_db()

        self.assertEqual(self.roll.status, Roll.Status.ISSUED)
        self.assertTrue(self.roll.reserved_by_plan)

        plan = CutPlan.objects.get()
        plan_roll = CutPlanRoll.objects.get()

        self.assertEqual(plan.total_planned_pcs, 50)
        self.assertEqual(plan.status, CutPlan.Status.PLANNED)
        self.assertEqual(
            plan_roll.planned_yards,
            Decimal("50.00"),
        )

    def test_unauthorized_user_cannot_create_plan(self):
        self.client.force_authenticate(user=self.qc)

        response = self.client.post(
            self.url,
            self.payload(),
            format="json",
        )

        self.assertEqual(response.status_code, 403)
        self.assertEqual(CutPlan.objects.count(), 0)

    def test_invalid_order_id_is_rejected(self):
        self.client.force_authenticate(user=self.planner)

        response = self.client.post(
            self.url,
            self.payload(
                order_id="00000000-0000-0000-0000-000000000001"
            ),
            format="json",
        )

        self.assertEqual(response.status_code, 400)
        self.assertEqual(CutPlan.objects.count(), 0)

    def test_invalid_roll_id_is_rejected(self):
        self.client.force_authenticate(user=self.planner)

        response = self.client.post(
            self.url,
            self.payload(
                roll_ids=[
                    "00000000-0000-0000-0000-000000000001"
                ]
            ),
            format="json",
        )

        self.assertEqual(response.status_code, 400)
        self.assertEqual(CutPlan.objects.count(), 0)

    def test_wrong_total_planned_pcs_is_rejected(self):
        self.client.force_authenticate(user=self.planner)

        response = self.client.post(
            self.url,
            self.payload(total_planned_pcs=49),
            format="json",
        )

        self.assertEqual(response.status_code, 400)
        self.assertEqual(CutPlan.objects.count(), 0)

    def test_insufficient_fabric_is_rejected(self):
        self.client.force_authenticate(user=self.planner)

        response = self.client.post(
            self.url,
            self.payload(marker_length="15.00"),
            format="json",
        )

        self.assertEqual(response.status_code, 400)
        self.assertEqual(CutPlan.objects.count(), 0)

    def test_inactive_order_is_rejected(self):
        self.order.status = Order.Status.CANCELLED
        self.order.save()

        self.client.force_authenticate(user=self.planner)

        response = self.client.post(
            self.url,
            self.payload(),
            format="json",
        )

        self.assertEqual(response.status_code, 400)
        self.assertEqual(CutPlan.objects.count(), 0)

    def test_duplicate_roll_ids_are_rejected(self):
        self.client.force_authenticate(user=self.planner)

        response = self.client.post(
            self.url,
            self.payload(
                roll_ids=[
                    str(self.roll.id),
                    str(self.roll.id),
                ]
            ),
            format="json",
        )

        self.assertEqual(response.status_code, 400)
        self.assertEqual(CutPlan.objects.count(), 0)

    def test_shared_roll_can_be_used_by_multiple_orders(self):
        shared_roll = self.create_shared_roll()
        second_order = self.create_second_order()

        first_response = self.post_plan(
            self.order,
            [shared_roll],
        )

        self.assertEqual(
            first_response.status_code,
            201,
            first_response.data,
        )

        first_entry = CutPlanRoll.objects.get()

        self.assertEqual(
            first_entry.planned_yards,
            Decimal("50.00"),
        )

        shared_roll.refresh_from_db()

        self.assertEqual(
            shared_roll.status,
            Roll.Status.AVAILABLE,
        )

        second_response = self.post_plan(
            second_order,
            [shared_roll],
        )

        self.assertEqual(
            second_response.status_code,
            201,
            second_response.data,
        )

        entries = CutPlanRoll.objects.filter(
            roll=shared_roll,
            cut_plan__status=CutPlan.Status.PLANNED,
        ).order_by("created_at", "id")

        self.assertEqual(entries.count(), 2)

        self.assertEqual(
            sum(
                entry.planned_yards
                for entry in entries
            ),
            Decimal("100.00"),
        )

        self.assertEqual(
            get_plannable_yards_for_roll(shared_roll),
            Decimal("20.00"),
        )

    def test_shared_roll_insufficient_remaining_yards_is_rejected(self):
        shared_roll = self.create_shared_roll()
        second_order = self.create_second_order()

        first_response = self.post_plan(
            self.order,
            [shared_roll],
        )

        self.assertEqual(
            first_response.status_code,
            201,
            first_response.data,
        )

        second_response = self.post_plan(
            second_order,
            [shared_roll],
            marker_length="3.00",
        )

        # First plan commits 50 yards.
        # Second plan requires 30 yards.
        # Remaining availability is 70 yards, so this succeeds.
        self.assertEqual(
            second_response.status_code,
            201,
            second_response.data,
        )

        third_order = Order.objects.create(
            po_number="PO-CUT-003",
            reference_number="REQ-CUT-003",
            buyer="Test Buyer 3",
            style_code="CUT-STYLE-001",
            target_qty=100,
            delivery_date=date(2027, 1, 25),
            created_by=self.planner,
        )

        third_response = self.post_plan(
            third_order,
            [shared_roll],
            marker_length="5.00",
        )

        # 50 + 30 yards committed; only 40 remain.
        self.assertEqual(third_response.status_code, 400)
        self.assertEqual(CutPlan.objects.count(), 2)

    def test_cancelled_shared_plan_releases_yard_commitment(self):
        shared_roll = self.create_shared_roll()

        response = self.post_plan(
            self.order,
            [shared_roll],
        )

        self.assertEqual(
            response.status_code,
            201,
            response.data,
        )

        plan = CutPlan.objects.get()

        self.assertEqual(
            get_plannable_yards_for_roll(shared_roll),
            Decimal("70.00"),
        )

        plan.status = CutPlan.Status.CANCELLED
        plan.save(update_fields=["status", "updated_at"])

        shared_roll.refresh_from_db()

        self.assertEqual(
            get_plannable_yards_for_roll(shared_roll),
            Decimal("120.00"),
        )

    def test_all_selected_rolls_are_saved_even_if_allocation_is_zero(self):
        shared_roll = self.create_shared_roll()

        second_roll = Roll.objects.create(
            order=self.order,
            style_code=self.order.style_code,
            factory_roll_no="CUT-FAC-002",
            current_yards=Decimal("80.00"),
            original_yards=Decimal("80.00"),
            width=Decimal("58.00"),
            pattern="Solid",
            status=Roll.Status.ISSUED,
            is_shared=False,
            received_at=timezone.now(),
        )

        response = self.post_plan(
            self.order,
            [shared_roll, second_roll],
        )

        self.assertEqual(
            response.status_code,
            201,
            response.data,
        )

        entries = CutPlanRoll.objects.filter(
            cut_plan__order=self.order,
        ).order_by("created_at", "id")

        self.assertEqual(entries.count(), 2)

        self.assertEqual(
            entries[0].planned_yards,
            Decimal("50.00"),
        )

        self.assertEqual(
            entries[1].planned_yards,
            Decimal("0.00"),
        )

        second_roll.refresh_from_db()

        self.assertTrue(second_roll.reserved_by_plan)

class CutJobLifecycleAPITests(TestCase):

    def setUp(self):
        self.client = APIClient()

        self.planner_role, _ = Role.objects.get_or_create(
            code="PLANNER",
            defaults={"label": "Planner"},
        )

        self.cutter_role, _ = Role.objects.get_or_create(
            code="CUTTER",
            defaults={"label": "Cutter"},
        )

        self.planner_preset, _ = RolePreset.objects.get_or_create(
            code="PLANNER",
            defaults={"label": "Planner"},
        )

        self.cutter_preset, _ = RolePreset.objects.get_or_create(
            code="CUTTER",
            defaults={"label": "Cutter"},
        )

        self.qc_preset, _ = RolePreset.objects.get_or_create(
            code="QC",
            defaults={"label": "QC"},
        )

        self.planner = self.create_user(
            "lifecycle_planner",
            self.planner_preset,
        )

        self.cutter = self.create_user(
            "lifecycle_cutter",
            self.cutter_preset,
        )

        self.qc = self.create_user(
            "lifecycle_qc",
            self.qc_preset,
        )

        self.grant(self.planner, self.planner_role)
        self.grant(self.cutter, self.cutter_role)

        self.order = Order.objects.create(
            po_number="PO-LIFE-001",
            reference_number="REQ-LIFE-001",
            buyer="Lifecycle Buyer",
            style_code="LIFE-STYLE-001",
            target_qty=100,
            delivery_date=date(2027, 2, 15),
            created_by=self.planner,
        )

        self.roll = Roll.objects.create(
            order=self.order,
            style_code=self.order.style_code,
            factory_roll_no="LIFE-FAC-001",
            current_yards=Decimal("120.00"),
            original_yards=Decimal("120.00"),
            width=Decimal("58.00"),
            pattern="Solid",
            status=Roll.Status.ISSUED,
            is_shared=False,
            received_at=timezone.now(),
        )

        self.client.force_authenticate(user=self.planner)

        response = self.client.post(
            "/api/cutting/plans/",
            {
                "order_id": str(self.order.id),
                "roll_ids": [str(self.roll.id)],
                "marker_ratio": {
                    "S": 2,
                    "M": 2,
                    "L": 1,
                },
                "lay_count": 10,
                "total_planned_pcs": 50,
                "marker_length": "5.00",
                "bypass_trim_warning": True,
            },
            format="json",
        )

        self.assertEqual(
            response.status_code,
            201,
            response.data,
        )

        self.plan = CutPlan.objects.get()

        self.entry = CutPlanRoll.objects.get(
            cut_plan=self.plan,
        )

        self.start_url = (
            f"/api/cutting/plans/{self.plan.id}/start/"
        )

        self.complete_url = (
            f"/api/cutting/plans/{self.plan.id}/complete/"
        )

    def create_user(self, login, preset):
        return User.objects.create_user(
            login_slug=login,
            email=f"{login}@example.com",
            display_name=login,
            password="Cutman#Secure2026!",
            must_change_password=False,
            role_preset=preset,
        )

    def grant(self, user, role):
        UserRoleAccess.objects.create(
            user=user,
            role=role,
            permission="EDIT",
        )

    def start_plan(self):
        self.client.force_authenticate(user=self.cutter)

        return self.client.post(
            self.start_url,
            {},
            format="json",
        )

    def test_cutter_can_start_planned_job(self):
        response = self.start_plan()

        self.assertEqual(
            response.status_code,
            200,
            response.data,
        )

        self.plan.refresh_from_db()

        self.assertEqual(
            self.plan.status,
            CutPlan.Status.IN_PROGRESS,
        )

    def test_planner_cannot_start_cutting_job(self):
        self.client.force_authenticate(user=self.planner)

        response = self.client.post(
            self.start_url,
            {},
            format="json",
        )

        self.assertEqual(response.status_code, 403)

        self.plan.refresh_from_db()

        self.assertEqual(
            self.plan.status,
            CutPlan.Status.PLANNED,
        )

    def test_job_cannot_be_started_twice(self):
        first_response = self.start_plan()

        self.assertEqual(first_response.status_code, 200)

        second_response = self.start_plan()

        self.assertEqual(
            second_response.status_code,
            400,
        )

    def test_job_cannot_be_completed_before_start(self):
        self.client.force_authenticate(user=self.cutter)

        response = self.client.post(
            self.complete_url,
            {},
            format="json",
        )

        self.assertEqual(response.status_code, 400)

        self.roll.refresh_from_db()

        self.assertEqual(
            self.roll.current_yards,
            Decimal("120.00"),
        )

        self.assertEqual(
            RollStockMovement.objects.count(),
            0,
        )

    def test_cutter_can_complete_job_and_stock_is_updated(self):
        start_response = self.start_plan()

        self.assertEqual(
            start_response.status_code,
            200,
            start_response.data,
        )

        self.client.force_authenticate(user=self.cutter)

        response = self.client.post(
            self.complete_url,
            {
                "roll_adjustments": [
                    {
                        "roll_entry_id": str(self.entry.id),
                        "rejected_yards": "1.00",
                        "leftover_yards": "69.00",
                    }
                ]
            },
            format="json",
        )

        self.assertEqual(
            response.status_code,
            200,
            response.data,
        )

        self.plan.refresh_from_db()
        self.entry.refresh_from_db()
        self.roll.refresh_from_db()

        self.assertEqual(
            self.plan.status,
            CutPlan.Status.COMPLETED,
        )

        self.assertIsNotNone(self.plan.completed_at)

        self.assertEqual(
            self.plan.consumption,
            Decimal("51.00"),
        )

        self.assertEqual(
            self.entry.consumed_yards,
            Decimal("51.00"),
        )

        self.assertEqual(
            self.entry.rejected_yards,
            Decimal("1.00"),
        )

        self.assertEqual(
            self.entry.leftover_yards,
            Decimal("69.00"),
        )

        self.assertEqual(
            self.entry.variance_yards,
            Decimal("1.00"),
        )

        self.assertTrue(self.entry.is_cut)

        self.assertEqual(
            self.roll.current_yards,
            Decimal("69.00"),
        )

        self.assertEqual(
            self.roll.status,
            Roll.Status.AVAILABLE,
        )

        self.assertIsNone(self.roll.reserved_by_plan)

        movement = RollStockMovement.objects.get()

        self.assertEqual(
            movement.movement_type,
            RollStockMovement.MovementType.CONSUMPTION,
        )

        self.assertEqual(
            movement.quantity_delta,
            Decimal("-51.00"),
        )

        self.assertEqual(
            movement.before_yards,
            Decimal("120.00"),
        )

        self.assertEqual(
            movement.after_yards,
            Decimal("69.00"),
        )

        self.assertEqual(movement.actor, self.cutter)

        self.assertIn(self.plan.mrn_no, movement.reason)

    def test_duplicate_completion_does_not_consume_stock_twice(self):
        self.start_plan()

        self.client.force_authenticate(user=self.cutter)

        first_response = self.client.post(
            self.complete_url,
            {},
            format="json",
        )

        self.assertEqual(
            first_response.status_code,
            200,
            first_response.data,
        )

        self.roll.refresh_from_db()

        first_balance = self.roll.current_yards
        first_movement_count = RollStockMovement.objects.count()

        second_response = self.client.post(
            self.complete_url,
            {},
            format="json",
        )

        self.assertEqual(
            second_response.status_code,
            400,
        )

        self.roll.refresh_from_db()

        self.assertEqual(
            self.roll.current_yards,
            first_balance,
        )

        self.assertEqual(
            RollStockMovement.objects.count(),
            first_movement_count,
        )

    def test_rejected_yards_cannot_exceed_current_yards(self):
        self.start_plan()

        self.client.force_authenticate(user=self.cutter)

        response = self.client.post(
            self.complete_url,
            {
                "roll_adjustments": [
                    {
                        "roll_entry_id": str(self.entry.id),
                        "rejected_yards": "121.00",
                    }
                ]
            },
            format="json",
        )

        self.assertEqual(response.status_code, 400)

        self.plan.refresh_from_db()
        self.roll.refresh_from_db()

        self.assertEqual(
            self.plan.status,
            CutPlan.Status.IN_PROGRESS,
        )

        self.assertEqual(
            self.roll.current_yards,
            Decimal("120.00"),
        )

        self.assertEqual(
            RollStockMovement.objects.count(),
            0,
        )

    def create_shared_plan_pair(self):
        shared_roll = Roll.objects.create(
            order=None,
            style_code="",
            factory_roll_no="LIFE-SHARED-001",
            current_yards=Decimal("120.00"),
            original_yards=Decimal("120.00"),
            width=Decimal("58.00"),
            pattern="Solid",
            status=Roll.Status.AVAILABLE,
            is_shared=True,
            shared_styles=[self.order.style_code],
            received_at=timezone.now(),
        )

        second_order = Order.objects.create(
            po_number="PO-LIFE-002",
            reference_number="REQ-LIFE-002",
            buyer="Lifecycle Buyer 2",
            style_code=self.order.style_code,
            target_qty=100,
            delivery_date=date(2027, 2, 20),
            created_by=self.planner,
        )

        payload = {
            "roll_ids": [str(shared_roll.id)],
            "marker_ratio": {
                "S": 2,
                "M": 2,
                "L": 1,
            },
            "lay_count": 10,
            "total_planned_pcs": 50,
            "marker_length": "5.00",
            "bypass_trim_warning": True,
        }

        self.client.force_authenticate(user=self.planner)

        first_response = self.client.post(
            "/api/cutting/plans/",
            {
                **payload,
                "order_id": str(self.order.id),
            },
            format="json",
        )

        self.assertEqual(
            first_response.status_code,
            201,
            first_response.data,
        )

        second_response = self.client.post(
            "/api/cutting/plans/",
            {
                **payload,
                "order_id": str(second_order.id),
            },
            format="json",
        )

        self.assertEqual(
            second_response.status_code,
            201,
            second_response.data,
        )

        plans = list(
            CutPlan.objects
            .filter(plan_rolls__roll=shared_roll)
            .distinct()
            .order_by("created_at", "id")
        )

        self.assertEqual(len(plans), 2)

        return shared_roll, plans[0], plans[1]

    def test_shared_roll_completion_preserves_other_plan_commitment(self):
        shared_roll, first_plan, second_plan = (
            self.create_shared_plan_pair()
        )

        self.client.force_authenticate(user=self.cutter)

        start_response = self.client.post(
            f"/api/cutting/plans/{first_plan.id}/start/",
            {},
            format="json",
        )

        self.assertEqual(
            start_response.status_code,
            200,
            start_response.data,
        )

        first_entry = CutPlanRoll.objects.get(
            cut_plan=first_plan,
            roll=shared_roll,
        )

        response = self.client.post(
            f"/api/cutting/plans/{first_plan.id}/complete/",
            {
                "roll_adjustments": [
                    {
                        "roll_entry_id": str(first_entry.id),
                        "leftover_yards": "65.00",
                    }
                ]
            },
            format="json",
        )

        self.assertEqual(
            response.status_code,
            200,
            response.data,
        )

        shared_roll.refresh_from_db()
        second_plan.refresh_from_db()

        self.assertEqual(
            shared_roll.current_yards,
            Decimal("65.00"),
        )

        self.assertEqual(
            second_plan.status,
            CutPlan.Status.PLANNED,
        )

        self.assertGreaterEqual(
            shared_roll.current_yards,
            Decimal("50.00"),
        )

    def test_shared_roll_completion_rejects_leftover_below_commitment(self):
        shared_roll, first_plan, second_plan = (
            self.create_shared_plan_pair()
        )

        self.client.force_authenticate(user=self.cutter)

        start_response = self.client.post(
            f"/api/cutting/plans/{first_plan.id}/start/",
            {},
            format="json",
        )

        self.assertEqual(start_response.status_code, 200)

        first_entry = CutPlanRoll.objects.get(
            cut_plan=first_plan,
            roll=shared_roll,
        )

        response = self.client.post(
            f"/api/cutting/plans/{first_plan.id}/complete/",
            {
                "roll_adjustments": [
                    {
                        "roll_entry_id": str(first_entry.id),
                        "leftover_yards": "45.00",
                    }
                ]
            },
            format="json",
        )

        self.assertEqual(response.status_code, 400)

        shared_roll.refresh_from_db()
        first_plan.refresh_from_db()

        self.assertEqual(
            shared_roll.current_yards,
            Decimal("120.00"),
        )

        self.assertEqual(
            first_plan.status,
            CutPlan.Status.IN_PROGRESS,
        )

        self.assertEqual(
            RollStockMovement.objects.count(),
            0,
        )

    def test_shared_roll_rejects_cannot_consume_other_plan_commitment(self):
        shared_roll, first_plan, second_plan = (
            self.create_shared_plan_pair()
        )

        self.client.force_authenticate(user=self.cutter)

        start_response = self.client.post(
            f"/api/cutting/plans/{first_plan.id}/start/",
            {},
            format="json",
        )

        self.assertEqual(start_response.status_code, 200)

        first_entry = CutPlanRoll.objects.get(
            cut_plan=first_plan,
            roll=shared_roll,
        )

        response = self.client.post(
            f"/api/cutting/plans/{first_plan.id}/complete/",
            {
                "roll_adjustments": [
                    {
                        "roll_entry_id": str(first_entry.id),
                        "rejected_yards": "25.00",
                    }
                ]
            },
            format="json",
        )

        self.assertEqual(response.status_code, 400)

        shared_roll.refresh_from_db()

        self.assertEqual(
            shared_roll.current_yards,
            Decimal("120.00"),
        )

        self.assertEqual(
            RollStockMovement.objects.count(),
            0,
        )

    def test_completion_marks_only_first_matching_shared_issue_line(self):
        self.roll.is_shared = True
        self.roll.save(update_fields=["is_shared"])

        issued_at = timezone.now()

        first_line = RollIssueLine.objects.create(
            roll=self.roll,
            roll_id_snapshot=self.roll.id,
            style_code=self.entry.style_code,
            reference_no="REF-001",
            planned_yards=Decimal("50.00"),
            issued_by=self.planner,
            issued_at=issued_at,
        )

        second_line = RollIssueLine.objects.create(
            roll=self.roll,
            roll_id_snapshot=self.roll.id,
            style_code=self.entry.style_code,
            reference_no="REF-002",
            planned_yards=Decimal("50.00"),
            issued_by=self.planner,
            issued_at=issued_at,
        )

        other_style_line = RollIssueLine.objects.create(
            roll=self.roll,
            roll_id_snapshot=self.roll.id,
            style_code="OTHER-STYLE",
            reference_no="REF-003",
            planned_yards=Decimal("20.00"),
            issued_by=self.planner,
            issued_at=issued_at,
        )

        start_response = self.start_plan()
        self.assertEqual(start_response.status_code, 200, start_response.data)

        self.client.force_authenticate(user=self.cutter)

        response = self.client.post(
            self.complete_url,
            {"roll_adjustments": []},
            format="json",
        )

        self.assertEqual(response.status_code, 200, response.data)

        first_line.refresh_from_db()
        second_line.refresh_from_db()
        other_style_line.refresh_from_db()

        self.assertTrue(first_line.is_cut)
        self.assertFalse(second_line.is_cut)
        self.assertFalse(other_style_line.is_cut)

        self.assertEqual(first_line.cut_plan_id, str(self.plan.id))

from datetime import date
from decimal import Decimal
from django.utils import timezone

from django.test import TestCase
from rest_framework.test import APIClient

from accounts.models import User, Role, UserRoleAccess
from orders.models import Order
from .models import Roll, RollStockMovement
from cutting.models import CutPlan, CutPlanRoll


class RollInwardAPITests(TestCase):

    def setUp(self):
        self.client = APIClient()

        self.admin = self.create_user("admin01")
        self.store = self.create_user("store01")
        self.store_viewer = self.create_user("storeviewer")
        self.merch = self.create_user("merch01")

        self.grant(self.admin, "ADMIN", "EDIT")
        self.grant(self.store, "STORE", "EDIT")
        self.grant(self.store_viewer, "STORE", "VIEW")
        self.grant(self.merch, "MERCHANDISER", "EDIT")

        self.order = Order.objects.create(
            po_number="PO-INV-001",
            reference_number="REQ-INV-001",
            buyer="Test Buyer",
            style_code="INV-STYLE-01",
            target_qty=100,
            delivery_date=date(2027, 1, 15),
            created_by=self.merch,
        )

        self.url = "/api/inventory/rolls/"

    def create_user(self, login):
        return User.objects.create_user(
            login_slug=login,
            email=f"{login}@example.com",
            display_name=login,
            password="Cutman#Secure2026!",
            must_change_password=False,
        )

    def grant(self, user, role_code, permission):
        role = Role.objects.get(code=role_code)

        UserRoleAccess.objects.create(
            user=user,
            role=role,
            permission=permission,
        )

    def inward_payload(self, **overrides):
        payload = {
            "order_id": str(self.order.id),
            "style_code": self.order.style_code,
            "supplier_roll_no": "SUP-001",
            "factory_roll_no": "FAC-001",
            "current_yards": "120.50",
            "width": "58.00",
            "shade": "Navy",
            "pattern": "Solid",
            "is_shared": False,
            "shared_styles": [],
            "location": "Store A",
            "rack_location": "R1",
        }

        payload.update(overrides)
        return payload

    def test_store_edit_can_receive_roll(self):
        self.client.force_authenticate(user=self.store)

        response = self.client.post(
            self.url,
            self.inward_payload(),
            format="json",
        )

        self.assertEqual(response.status_code, 201)
        self.assertEqual(Roll.objects.count(), 1)

        roll = Roll.objects.get()

        self.assertEqual(roll.style_code, "INV-STYLE-01")
        self.assertEqual(roll.current_yards, Decimal("120.50"))
        self.assertEqual(roll.original_yards, Decimal("120.50"))
        self.assertEqual(roll.status, Roll.Status.AVAILABLE)

    def test_admin_can_receive_roll(self):
        self.client.force_authenticate(user=self.admin)

        response = self.client.post(
            self.url,
            self.inward_payload(),
            format="json",
        )

        self.assertEqual(response.status_code, 201)
        self.assertEqual(Roll.objects.count(), 1)

    def test_inward_creates_stock_movement(self):
        self.client.force_authenticate(user=self.store)

        response = self.client.post(
            self.url,
            self.inward_payload(),
            format="json",
        )

        self.assertEqual(response.status_code, 201)

        movement = RollStockMovement.objects.get()

        self.assertEqual(
            movement.movement_type,
            RollStockMovement.MovementType.INWARD,
        )
        self.assertEqual(movement.quantity_delta, Decimal("120.50"))
        self.assertEqual(movement.before_yards, Decimal("0.00"))
        self.assertEqual(movement.after_yards, Decimal("120.50"))
        self.assertEqual(movement.actor, self.store)

    def test_store_view_only_cannot_receive_roll(self):
        self.client.force_authenticate(user=self.store_viewer)

        response = self.client.post(
            self.url,
            self.inward_payload(),
            format="json",
        )

        self.assertEqual(response.status_code, 403)
        self.assertEqual(Roll.objects.count(), 0)
        self.assertEqual(RollStockMovement.objects.count(), 0)

    def test_merchandiser_cannot_receive_roll(self):
        self.client.force_authenticate(user=self.merch)

        response = self.client.post(
            self.url,
            self.inward_payload(),
            format="json",
        )

        self.assertEqual(response.status_code, 403)

    def test_duplicate_factory_roll_no_is_rejected_case_insensitively(self):
        self.client.force_authenticate(user=self.store)

        first_response = self.client.post(
            self.url,
            self.inward_payload(factory_roll_no="FAC-ABC-001"),
            format="json",
        )

        second_response = self.client.post(
            self.url,
            self.inward_payload(factory_roll_no="fac-abc-001"),
            format="json",
        )

        self.assertEqual(first_response.status_code, 201)
        self.assertEqual(second_response.status_code, 400)
        self.assertEqual(Roll.objects.count(), 1)

    def test_roll_without_active_matching_order_is_rejected(self):
        self.client.force_authenticate(user=self.store)

        response = self.client.post(
            self.url,
            self.inward_payload(style_code="UNKNOWN-STYLE"),
            format="json",
        )

        self.assertEqual(response.status_code, 400)
        self.assertEqual(Roll.objects.count(), 0)

    def test_selected_order_must_match_style_code(self):
        self.client.force_authenticate(user=self.store)

        response = self.client.post(
            self.url,
            self.inward_payload(style_code="DIFFERENT-STYLE"),
            format="json",
        )

        self.assertEqual(response.status_code, 400)
        self.assertEqual(Roll.objects.count(), 0)


    def test_search_by_factory_roll_no(self):
        Roll.objects.create(
            style_code="INV-STYLE-01",
            factory_roll_no="SEARCH-001",
            current_yards=100,
            original_yards=100,
            width=58,
            received_at=timezone.now(),
        )

        self.client.force_authenticate(user=self.store)

        response = self.client.get(
            self.url,
            {"search": "SEARCH-001"},
        )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(len(response.data), 1)

    def test_filter_by_available_status(self):
        Roll.objects.create(
            style_code="INV-STYLE-01",
            factory_roll_no="AVAILABLE-001",
            current_yards=100,
            original_yards=100,
            width=58,
            status=Roll.Status.AVAILABLE,
            received_at=timezone.now(),
        )

        self.client.force_authenticate(user=self.store)

        response = self.client.get(
            self.url,
            {"status": "AVAILABLE"},
        )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(len(response.data), 1)

    def test_invalid_status_filter_is_rejected(self):
        self.client.force_authenticate(user=self.store)

        response = self.client.get(
            self.url,
            {"status": "INVALID"},
        )

        self.assertEqual(response.status_code, 400)

    def create_roll(self, factory_roll_no="EDIT-FAC-001"):
        return Roll.objects.create(
            order=self.order,
            style_code=self.order.style_code,
            factory_roll_no=factory_roll_no,
            current_yards=Decimal("120.50"),
            original_yards=Decimal("120.50"),
            width=Decimal("58.00"),
            received_at=timezone.now(),
        )

    def test_store_edit_can_update_roll_metadata(self):
        roll = self.create_roll()
        self.client.force_authenticate(user=self.store)

        response = self.client.patch(
            f"{self.url}{roll.id}/",
            {
                "rack_location": "R2",
                "shade": "Black",
            },
            format="json",
        )

        self.assertEqual(response.status_code, 200)

        roll.refresh_from_db()
        self.assertEqual(roll.rack_location, "R2")
        self.assertEqual(roll.shade, "Black")

    def test_store_view_only_cannot_edit_roll(self):
        roll = self.create_roll()
        self.client.force_authenticate(user=self.store_viewer)

        response = self.client.patch(
            f"{self.url}{roll.id}/",
            {"rack_location": "R3"},
            format="json",
        )

        self.assertEqual(response.status_code, 403)

    def test_merchandiser_cannot_edit_roll(self):
        roll = self.create_roll()
        self.client.force_authenticate(user=self.merch)

        response = self.client.patch(
            f"{self.url}{roll.id}/",
            {"rack_location": "R3"},
            format="json",
        )

        self.assertEqual(response.status_code, 403)

    def test_roll_yardage_cannot_be_changed_through_edit_api(self):
        roll = self.create_roll()
        self.client.force_authenticate(user=self.store)

        response = self.client.patch(
            f"{self.url}{roll.id}/",
            {
                "current_yards": "50.00",
                "original_yards": "60.00",
            },
            format="json",
        )

        self.assertEqual(response.status_code, 200)

        roll.refresh_from_db()
        self.assertEqual(roll.current_yards, Decimal("120.50"))
        self.assertEqual(roll.original_yards, Decimal("120.50"))

        self.assertEqual(RollStockMovement.objects.count(), 0)

    def test_duplicate_factory_roll_no_is_rejected_on_edit(self):
        roll = self.create_roll("EDIT-FAC-001")
        self.create_roll("EDIT-FAC-002")

        self.client.force_authenticate(user=self.store)

        response = self.client.patch(
            f"{self.url}{roll.id}/",
            {"factory_roll_no": "EDIT-FAC-002"},
            format="json",
        )

        self.assertEqual(response.status_code, 400)

        roll.refresh_from_db()
        self.assertEqual(roll.factory_roll_no, "EDIT-FAC-001")

    def test_roll_edit_rejects_style_without_active_order(self):
        roll = self.create_roll()
        self.client.force_authenticate(user=self.store)

        response = self.client.patch(
            f"{self.url}{roll.id}/",
            {"style_code": "UNKNOWN-STYLE"},
            format="json",
        )

        self.assertEqual(response.status_code, 400)

        roll.refresh_from_db()
        self.assertEqual(roll.style_code, "INV-STYLE-01")


    def test_store_edit_can_increase_stock_with_audit(self):
        roll = self.create_roll()
        self.client.force_authenticate(user=self.store)

        response = self.client.post(
            f"{self.url}{roll.id}/stock-adjustment/",
            {
                "new_yards": "150.00",
                "reason": "Physical measurement found additional fabric.",
            },
            format="json",
        )

        self.assertEqual(response.status_code, 200)

        roll.refresh_from_db()
        self.assertEqual(roll.current_yards, Decimal("150.00"))
        self.assertEqual(roll.original_yards, Decimal("120.50"))

        movement = RollStockMovement.objects.get()
        self.assertEqual(
            movement.movement_type,
            RollStockMovement.MovementType.ADJUSTMENT,
        )
        self.assertEqual(movement.quantity_delta, Decimal("29.50"))
        self.assertEqual(movement.before_yards, Decimal("120.50"))
        self.assertEqual(movement.after_yards, Decimal("150.00"))
        self.assertEqual(movement.actor, self.store)

    def test_store_edit_can_decrease_stock_with_audit(self):
        roll = self.create_roll()
        self.client.force_authenticate(user=self.store)

        response = self.client.post(
            f"{self.url}{roll.id}/stock-adjustment/",
            {
                "new_yards": "100.00",
                "reason": "Physical measurement found shortage.",
            },
            format="json",
        )

        self.assertEqual(response.status_code, 200)

        roll.refresh_from_db()
        self.assertEqual(roll.current_yards, Decimal("100.00"))

        movement = RollStockMovement.objects.get()
        self.assertEqual(movement.quantity_delta, Decimal("-20.50"))
        self.assertEqual(movement.before_yards, Decimal("120.50"))
        self.assertEqual(movement.after_yards, Decimal("100.00"))

    def test_stock_adjustment_requires_reason(self):
        roll = self.create_roll()
        self.client.force_authenticate(user=self.store)

        response = self.client.post(
            f"{self.url}{roll.id}/stock-adjustment/",
            {"new_yards": "100.00"},
            format="json",
        )

        self.assertEqual(response.status_code, 400)
        self.assertEqual(RollStockMovement.objects.count(), 0)

    def test_stock_adjustment_rejects_blank_reason(self):
        roll = self.create_roll()
        self.client.force_authenticate(user=self.store)

        response = self.client.post(
            f"{self.url}{roll.id}/stock-adjustment/",
            {
                "new_yards": "100.00",
                "reason": "   ",
            },
            format="json",
        )

        self.assertEqual(response.status_code, 400)
        self.assertEqual(RollStockMovement.objects.count(), 0)

    def test_stock_adjustment_rejects_zero_yards(self):
        roll = self.create_roll()
        self.client.force_authenticate(user=self.store)

        response = self.client.post(
            f"{self.url}{roll.id}/stock-adjustment/",
            {
                "new_yards": "0",
                "reason": "Invalid zero balance test.",
            },
            format="json",
        )

        self.assertEqual(response.status_code, 400)

        roll.refresh_from_db()
        self.assertEqual(roll.current_yards, Decimal("120.50"))
        self.assertEqual(RollStockMovement.objects.count(), 0)

    def test_stock_adjustment_rejects_unchanged_yards(self):
        roll = self.create_roll()
        self.client.force_authenticate(user=self.store)

        response = self.client.post(
            f"{self.url}{roll.id}/stock-adjustment/",
            {
                "new_yards": "120.50",
                "reason": "No actual change.",
            },
            format="json",
        )

        self.assertEqual(response.status_code, 400)
        self.assertEqual(RollStockMovement.objects.count(), 0)

    def test_store_view_only_cannot_adjust_stock(self):
        roll = self.create_roll()
        self.client.force_authenticate(user=self.store_viewer)

        response = self.client.post(
            f"{self.url}{roll.id}/stock-adjustment/",
            {
                "new_yards": "100.00",
                "reason": "Permission test.",
            },
            format="json",
        )

        self.assertEqual(response.status_code, 403)

        roll.refresh_from_db()
        self.assertEqual(roll.current_yards, Decimal("120.50"))
        self.assertEqual(RollStockMovement.objects.count(), 0)

    def test_merchandiser_cannot_adjust_stock(self):
        roll = self.create_roll()
        self.client.force_authenticate(user=self.merch)

        response = self.client.post(
            f"{self.url}{roll.id}/stock-adjustment/",
            {
                "new_yards": "100.00",
                "reason": "Permission test.",
            },
            format="json",
        )

        self.assertEqual(response.status_code, 403)

    def test_admin_can_adjust_stock(self):
        roll = self.create_roll()
        self.client.force_authenticate(user=self.admin)

        response = self.client.post(
            f"{self.url}{roll.id}/stock-adjustment/",
            {
                "new_yards": "140.00",
                "reason": "Admin verified physical balance.",
            },
            format="json",
        )

        self.assertEqual(response.status_code, 200)

        roll.refresh_from_db()
        self.assertEqual(roll.current_yards, Decimal("140.00"))

        movement = RollStockMovement.objects.get()
        self.assertEqual(movement.actor, self.admin)
    def test_available_roll_can_be_issued_with_audit(self):
        roll = self.create_roll()
        self.client.force_authenticate(user=self.store)

        response = self.client.post(
            f"{self.url}{roll.id}/fabric-issue-toggle/",
            {},
            format="json",
        )

        self.assertEqual(response.status_code, 200)

        roll.refresh_from_db()
        self.assertEqual(roll.status, Roll.Status.ISSUED)

        movement = RollStockMovement.objects.get()
        self.assertEqual(
            movement.movement_type,
            RollStockMovement.MovementType.ISSUE,
        )
        self.assertEqual(movement.quantity_delta, Decimal("0.00"))
        self.assertEqual(movement.before_yards, Decimal("120.50"))
        self.assertEqual(movement.after_yards, Decimal("120.50"))
        self.assertEqual(movement.actor, self.store)

    def test_issued_roll_can_be_returned_with_audit(self):
        roll = self.create_roll()
        roll.status = Roll.Status.ISSUED
        roll.save(update_fields=["status"])

        self.client.force_authenticate(user=self.store)

        response = self.client.post(
            f"{self.url}{roll.id}/fabric-issue-toggle/",
            {},
            format="json",
        )

        self.assertEqual(response.status_code, 200)

        roll.refresh_from_db()
        self.assertEqual(roll.status, Roll.Status.AVAILABLE)

        movement = RollStockMovement.objects.get()
        self.assertEqual(
            movement.movement_type,
            RollStockMovement.MovementType.RETURN,
        )
        self.assertEqual(movement.quantity_delta, Decimal("0.00"))
        self.assertEqual(movement.before_yards, Decimal("120.50"))
        self.assertEqual(movement.after_yards, Decimal("120.50"))
        self.assertEqual(movement.actor, self.store)

    def test_roll_cannot_be_returned_while_in_active_cut_plan(self):
        roll = self.create_roll()
        roll.status = Roll.Status.ISSUED
        roll.save(update_fields=["status"])

        plan = CutPlan.objects.create(
            order=self.order,
            mrn_no="MRN-TEST-001",
            planned_by=self.admin,
            created_by=self.admin,
            status=CutPlan.Status.IN_PROGRESS,
        )

        CutPlanRoll.objects.create(
            cut_plan=plan,
            roll=roll,
            roll_id_snapshot=roll.id,
            factory_roll_no_snapshot=roll.factory_roll_no,
            style_code=roll.style_code,
        )

        self.client.force_authenticate(user=self.store)

        response = self.client.post(
            f"{self.url}{roll.id}/fabric-issue-toggle/",
            {},
            format="json",
        )

        self.assertEqual(response.status_code, 400)

        roll.refresh_from_db()
        self.assertEqual(roll.status, Roll.Status.ISSUED)
        self.assertEqual(RollStockMovement.objects.count(), 0)

    def test_shared_roll_cannot_use_regular_issue_toggle(self):
        roll = self.create_roll()
        roll.is_shared = True
        roll.save(update_fields=["is_shared"])

        self.client.force_authenticate(user=self.store)

        response = self.client.post(
            f"{self.url}{roll.id}/fabric-issue-toggle/",
            {},
            format="json",
        )

        self.assertEqual(response.status_code, 400)
        self.assertEqual(RollStockMovement.objects.count(), 0)

    def test_store_view_only_cannot_toggle_fabric_issue(self):
        roll = self.create_roll()
        self.client.force_authenticate(user=self.store_viewer)

        response = self.client.post(
            f"{self.url}{roll.id}/fabric-issue-toggle/",
            {},
            format="json",
        )

        self.assertEqual(response.status_code, 403)

        roll.refresh_from_db()
        self.assertEqual(roll.status, Roll.Status.AVAILABLE)
        self.assertEqual(RollStockMovement.objects.count(), 0)

    def test_merchandiser_cannot_toggle_fabric_issue(self):
        roll = self.create_roll()
        self.client.force_authenticate(user=self.merch)

        response = self.client.post(
            f"{self.url}{roll.id}/fabric-issue-toggle/",
            {},
            format="json",
        )

        self.assertEqual(response.status_code, 403)

        roll.refresh_from_db()
        self.assertEqual(roll.status, Roll.Status.AVAILABLE)
        self.assertEqual(RollStockMovement.objects.count(), 0)

    def test_cut_roll_cannot_use_regular_issue_toggle(self):
        roll = self.create_roll()
        roll.status = Roll.Status.CUT
        roll.save(update_fields=["status"])

        self.client.force_authenticate(user=self.store)

        response = self.client.post(
            f"{self.url}{roll.id}/fabric-issue-toggle/",
            {},
            format="json",
        )

        self.assertEqual(response.status_code, 400)
        self.assertEqual(RollStockMovement.objects.count(), 0)
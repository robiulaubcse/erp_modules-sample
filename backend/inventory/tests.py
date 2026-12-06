
from datetime import date
from decimal import Decimal

from django.test import TestCase
from rest_framework.test import APIClient

from accounts.models import User, Role, UserRoleAccess
from orders.models import Order
from .models import Roll, RollStockMovement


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

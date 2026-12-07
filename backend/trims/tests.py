from django.test import TestCase

# Create your tests here.
from datetime import date

from django.test import TestCase
from rest_framework.test import APIClient

from accounts.models import User, Role, UserRoleAccess
from orders.models import Order

from .models import OrderTrims, TrimItem


class OrderTrimsAPITests(TestCase):

    def setUp(self):
        self.client = APIClient()

        self.admin = self.create_user("trimadmin")
        self.trim_editor = self.create_user("trimeditor")
        self.trim_viewer = self.create_user("trimviewer")
        self.merch = self.create_user("trimmerch")

        self.grant(self.admin, "ADMIN", "EDIT")
        self.grant(self.trim_editor, "TRIM_ACCES", "EDIT")
        self.grant(self.trim_viewer, "TRIM_ACCES", "VIEW")
        self.grant(self.merch, "MERCHANDISER", "EDIT")

        self.order = Order.objects.create(
            po_number="PO-TRIM-001",
            reference_number="REQ-TRIM-001",
            buyer="Test Buyer",
            style_code="TRIM-STYLE-01",
            target_qty=100,
            delivery_date=date(2027, 1, 15),
            created_by=self.merch,
        )

        self.url = f"/api/trims/orders/{self.order.id}/"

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

    def test_trim_editor_can_view_and_create_default_items(self):
        self.client.force_authenticate(user=self.trim_editor)

        response = self.client.get(self.url)

        self.assertEqual(response.status_code, 200)
        self.assertEqual(OrderTrims.objects.count(), 1)
        self.assertEqual(TrimItem.objects.count(), 4)

        self.assertEqual(
            set(
                TrimItem.objects.values_list(
                    "trim_type",
                    flat=True,
                )
            ),
            {"THREAD", "ZIPPER", "POLY", "BUTTON"},
        )

        self.assertTrue(
            all(
                item.received is False
                for item in TrimItem.objects.all()
            )
        )

    def test_trim_viewer_can_view_but_cannot_update(self):
        self.client.force_authenticate(user=self.trim_viewer)

        get_response = self.client.get(self.url)
        self.assertEqual(get_response.status_code, 200)

        put_response = self.client.put(
            self.url,
            {"items": []},
            format="json",
        )

        self.assertEqual(put_response.status_code, 403)

    def test_trim_editor_can_update_received_status(self):
        self.client.force_authenticate(user=self.trim_editor)

        payload = {
            "items": [
                {
                    "trim_type": "THREAD",
                    "received": True,
                    "received_date": "2026-12-07",
                    "received_by": "Store User",
                    "remarks": "Received complete",
                },
                {
                    "trim_type": "ZIPPER",
                    "received": False,
                },
                {
                    "trim_type": "POLY",
                    "received": False,
                },
                {
                    "trim_type": "BUTTON",
                    "received": False,
                },
            ]
        }

        response = self.client.put(
            self.url,
            payload,
            format="json",
        )

        self.assertEqual(response.status_code, 200)

        thread = TrimItem.objects.get(
            order_trims__order=self.order,
            trim_type="THREAD",
        )

        self.assertTrue(thread.received)
        self.assertEqual(
            thread.received_date,
            date(2026, 12, 7),
        )
        self.assertEqual(thread.received_by, "Store User")
        self.assertEqual(thread.remarks, "Received complete")

    def test_invalid_trim_type_is_rejected(self):
        self.client.force_authenticate(user=self.trim_editor)

        response = self.client.put(
            self.url,
            {
                "items": [
                    {
                        "trim_type": "FABRIC",
                        "received": True,
                    }
                ]
            },
            format="json",
        )

        self.assertEqual(response.status_code, 400)

    def test_unauthorized_user_cannot_view_trims(self):
        self.client.force_authenticate(user=self.merch)

        response = self.client.get(self.url)

        self.assertEqual(response.status_code, 403)

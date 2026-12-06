
from rest_framework.test import APIClient
from datetime import date

from django.test import TestCase

from accounts.models import (
    User,
    Role,
    RolePreset,
    UserRoleAccess,
    PatternMaster,
)

from .models import Order, StyleSequence
from .services import (
    allocate_next_requisition_details,
    get_suggested_request_type,
    normalize_style_code,
    is_order_admin,
    is_order_ie,
    has_order_permission,
    can_manage_orders,
    can_view_order,
    can_modify_order,
    can_delete_order,
)


class StyleSequenceServiceTests(TestCase):

    def test_normalize_style_code(self):
        self.assertEqual(
            normalize_style_code("abc 123"),
            "ABC-123",
        )

        self.assertEqual(
            normalize_style_code("AB/C-01"),
            "AB-C-01",
        )

        self.assertEqual(
            normalize_style_code(""),
            "STYLE",
        )

    def test_suggested_request_type(self):
        expected = {
            1: "Consumption",
            2: "Proto Sample",
            3: "Fit Sample",
            4: "Pre-Production (PP) Sample",
            5: "Size-Set Sample",
            6: "Bulk Production",
            7: "Bulk Production",
        }

        for sequence, request_type in expected.items():
            with self.subTest(sequence=sequence):
                self.assertEqual(
                    get_suggested_request_type(sequence),
                    request_type,
                )

    def test_sequence_increments_for_same_style(self):
        first = allocate_next_requisition_details("ABC-123")
        second = allocate_next_requisition_details("ABC-123")

        self.assertEqual(first["request_sequence"], 1)
        self.assertEqual(second["request_sequence"], 2)

        self.assertEqual(
            first["reference_number"],
            "REQ-ABC-123-001",
        )

        self.assertEqual(
            second["reference_number"],
            "REQ-ABC-123-002",
        )

    def test_different_styles_have_independent_sequences(self):
        first = allocate_next_requisition_details("STYLE-A")
        second = allocate_next_requisition_details("STYLE-B")

        self.assertEqual(first["request_sequence"], 1)
        self.assertEqual(second["request_sequence"], 1)

    def test_normalized_styles_share_sequence(self):
        first = allocate_next_requisition_details("abc 123")
        second = allocate_next_requisition_details("ABC-123")

        self.assertEqual(first["request_sequence"], 1)
        self.assertEqual(second["request_sequence"], 2)

    def test_sequence_record_is_persisted(self):
        allocate_next_requisition_details("PERSIST-TEST")

        record = StyleSequence.objects.get(
            normalized_style_code="PERSIST-TEST"
        )

        self.assertEqual(record.last_sequence, 1)


class OrderPermissionTests(TestCase):

    def setUp(self):
        self.admin = self.create_user("admin01")
        self.merch = self.create_user("merch01")
        self.other_merch = self.create_user("merch02")
        self.store = self.create_user("store01")
        self.master_user = self.create_user("master01")
        self.ie_user = self.create_user("ie01")

        self.grant(self.admin, "ADMIN", "EDIT")
        self.grant(self.merch, "MERCHANDISER", "EDIT")
        self.grant(self.other_merch, "MERCHANDISER", "VIEW")
        self.grant(self.store, "STORE", "EDIT")

        self.ie_preset = RolePreset.objects.get(code="IE")
        self.master_preset = RolePreset.objects.get(code="P_MASTER")

        self.ie_user.role_preset = self.ie_preset
        self.ie_user.save()

        self.master_user.role_preset = self.master_preset
        self.master_user.save()

        self.master = PatternMaster.objects.create(
            name="Test Master",
            login_id="testmaster01",
            user=self.master_user,
            active=True,
            is_builtin=False,
        )

        self.order = Order.objects.create(
            po_number="PO-TEST-001",
            reference_number="REQ-TEST-001",
            buyer="Test Buyer",
            style_code="TEST-STYLE",
            target_qty=100,
            delivery_date=date(2027, 1, 15),
            allocated_master=self.master,
            created_by=self.merch,
        )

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

    def test_admin_can_manage_view_modify_and_delete(self):
        self.assertTrue(is_order_admin(self.admin))
        self.assertTrue(can_manage_orders(self.admin))
        self.assertTrue(can_view_order(self.admin, self.order))
        self.assertTrue(can_modify_order(self.admin, self.order))
        self.assertTrue(can_delete_order(self.admin))

    
    def test_ie_can_view_and_delete_but_not_manage_or_modify(self):
        self.assertTrue(is_order_ie(self.ie_user))
        self.assertFalse(can_manage_orders(self.ie_user))
        self.assertTrue(can_view_order(self.ie_user, self.order))
        self.assertFalse(can_modify_order(self.ie_user, self.order))
        self.assertTrue(can_delete_order(self.ie_user))


    def test_merchandiser_can_manage_own_order(self):
        self.assertTrue(can_manage_orders(self.merch))
        self.assertTrue(can_view_order(self.merch, self.order))
        self.assertTrue(can_modify_order(self.merch, self.order))
        self.assertFalse(can_delete_order(self.merch))

    def test_merchandiser_cannot_access_unrelated_order(self):
        self.assertFalse(
            can_view_order(self.other_merch, self.order)
        )
        self.assertFalse(
            can_modify_order(self.other_merch, self.order)
        )

    def test_authorized_merchandiser_can_access_order(self):
        self.order.authorized_merchandisers.add(self.other_merch)

        self.assertTrue(
            can_view_order(self.other_merch, self.order)
        )
        self.assertFalse(
            can_modify_order(self.other_merch, self.order)
        )

    def test_authorized_merchandiser_with_edit_can_modify(self):
        UserRoleAccess.objects.filter(
            user=self.other_merch,
            role__code="MERCHANDISER",
        ).update(
            permission=UserRoleAccess.Permission.EDIT
        )

        self.order.authorized_merchandisers.add(self.other_merch)

        self.assertTrue(
            can_modify_order(self.other_merch, self.order)
        )

    def test_pattern_master_can_view_assigned_order_only(self):
        self.assertTrue(
            can_view_order(self.master_user, self.order)
        )
        self.assertFalse(
            can_modify_order(self.master_user, self.order)
        )

    def test_pattern_master_cannot_view_unassigned_order(self):
        self.order.allocated_master = None
        self.order.save(update_fields=["allocated_master"])

        self.assertFalse(
            can_view_order(self.master_user, self.order)
        )

    def test_store_user_cannot_manage_orders(self):
        self.assertTrue(
            has_order_permission(self.store, "STORE", "EDIT")
        )
        self.assertFalse(can_manage_orders(self.store))
        self.assertFalse(can_view_order(self.store, self.order))
        self.assertFalse(can_delete_order(self.store))

    def test_inactive_user_has_no_order_access(self):
        self.merch.is_active = False
        self.merch.save()

        self.assertFalse(can_manage_orders(self.merch))
        self.assertFalse(can_view_order(self.merch, self.order))
        self.assertFalse(can_modify_order(self.merch, self.order))
        self.assertFalse(can_delete_order(self.merch))


class OrderAPITests(TestCase):

    def setUp(self):
        self.client = APIClient()

        self.merch = self.create_user("api_merch")
        self.store = self.create_user("api_store")

        self.grant(self.merch, "MERCHANDISER", "EDIT")
        self.grant(self.store, "STORE", "EDIT")

        self.client.force_authenticate(user=self.merch)

        self.payload = {
            "po_number": "PO-API-001",
            "buyer": "API Test Buyer",
            "kam": "Test KAM",
            "style_code": "API-STYLE",
            "fabric_type": "Cotton",
            "target_qty": 100,
            "size_breakdown": {
                "S": 50,
                "M": 50,
            },
            "delivery_date": "2027-01-15",
            "sample_type": "Proto Sample",
            "request_type": "Proto Sample",
            "wash_type": "WASH",
            "linked_reference_numbers": [
                "REQ-PREVIOUS-001",
            ],
            "previous_reference_number": "REQ-PREVIOUS-001",
        }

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

    def test_merchandiser_can_create_order(self):
        response = self.client.post(
            "/api/orders/",
            self.payload,
            format="json",
        )

        self.assertEqual(response.status_code, 201)

        self.assertEqual(
            response.data["reference_number"],
            "REQ-API-STYLE-001",
        )

        self.assertEqual(
            response.data["request_sequence"],
            1,
        )

        order = Order.objects.get(
            po_number="PO-API-001"
        )

        self.assertEqual(
            order.created_by_id,
            self.merch.id,
        )

        self.assertEqual(
            order.target_qty,
            100,
        )

    def test_create_uses_backend_generated_reference(self):
        payload = {
            **self.payload,
            "reference_number": "CLIENT-CONTROLLED-REF",
            "request_sequence": 999,
            "request_label": "Client Label",
        }

        response = self.client.post(
            "/api/orders/",
            payload,
            format="json",
        )

        self.assertEqual(response.status_code, 201)

        self.assertEqual(
            response.data["reference_number"],
            "REQ-API-STYLE-001",
        )

        self.assertEqual(
            response.data["request_sequence"],
            1,
        )

    def test_create_rejects_duplicate_po_or_reference(self):
        Order.objects.create(
            po_number="PO-EXISTING-001",
            reference_number="REQ-EXISTING-001",
            buyer="Existing Buyer",
            style_code="EXISTING-STYLE",
            target_qty=10,
            delivery_date=date(2027, 1, 15),
            created_by=self.merch,
        )

        payload = {
            **self.payload,
            "po_number": "REQ-EXISTING-001",
        }

        response = self.client.post(
            "/api/orders/",
            payload,
            format="json",
        )

        self.assertEqual(response.status_code, 400)

    def test_invalid_create_does_not_consume_sequence(self):
        payload = {
            **self.payload,
            "target_qty": 100,
            "size_breakdown": {
                "S": 40,
                "M": 40,
            },
        }

        response = self.client.post(
            "/api/orders/",
            payload,
            format="json",
        )

        self.assertEqual(response.status_code, 400)

        self.assertFalse(
            StyleSequence.objects.filter(
                normalized_style_code="API-STYLE"
            ).exists()
        )

    def test_store_user_cannot_create_order(self):
        self.client.force_authenticate(
            user=self.store
        )

        response = self.client.post(
            "/api/orders/",
            self.payload,
            format="json",
        )

        self.assertEqual(response.status_code, 403)

    def test_merchandiser_can_list_own_order(self):
        self.client.post(
            "/api/orders/",
            self.payload,
            format="json",
        )

        response = self.client.get(
            "/api/orders/"
        )

        self.assertEqual(response.status_code, 200)

        self.assertEqual(
            response.data["count"],
            1,
        )

        self.assertEqual(
            response.data["results"][0]["po_number"],
            "PO-API-001",
        )

    def test_merchandiser_cannot_list_unrelated_order(self):
        other_merch = self.create_user(
            "api_other_merch"
        )

        Order.objects.create(
            po_number="PO-OTHER-001",
            reference_number="REQ-OTHER-001",
            buyer="Other Buyer",
            style_code="OTHER-STYLE",
            target_qty=20,
            delivery_date=date(2027, 1, 15),
            created_by=other_merch,
        )

        response = self.client.get(
            "/api/orders/"
        )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data["count"], 0)

    def test_unauthenticated_user_cannot_access_orders(self):
        self.client.force_authenticate(user=None)

        response = self.client.get(
            "/api/orders/"
        )

        self.assertEqual(response.status_code, 401)



class OrderUpdateAPITests(TestCase):

    def setUp(self):
        self.client = APIClient()

        self.merch = self.create_user("update_merch")
        self.other_merch = self.create_user("update_other_merch")
        self.admin = self.create_user("update_admin")
        self.ie_user = self.create_user("update_ie")
        self.master_user = self.create_user("update_master")

        self.grant(self.merch, "MERCHANDISER", "EDIT")
        self.grant(self.other_merch, "MERCHANDISER", "EDIT")
        self.grant(self.admin, "ADMIN", "EDIT")

        self.ie_user.role_preset = RolePreset.objects.get(code="IE")
        self.ie_user.save()

        self.master_user.role_preset = RolePreset.objects.get(
            code="P_MASTER"
        )
        self.master_user.save()

        self.master = PatternMaster.objects.create(
            name="Update Test Master",
            login_id="update_master",
            user=self.master_user,
            active=True,
            is_builtin=False,
        )

        self.order = Order.objects.create(
            po_number="PO-UPDATE-001",
            reference_number="REQ-UPDATE-001",
            buyer="Original Buyer",
            style_code="UPDATE-STYLE",
            target_qty=100,
            delivery_date=date(2027, 1, 15),
            allocated_master=self.master,
            created_by=self.merch,
        )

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

    def update_order(self, user, payload):
        self.client.force_authenticate(user=user)
        return self.client.patch(
            f"/api/orders/{self.order.id}/",
            payload,
            format="json",
        )

    def test_merchandiser_can_update_own_order(self):
        response = self.update_order(
            self.merch,
            {"buyer": "Updated Buyer"},
        )

        self.assertEqual(response.status_code, 200)

        self.order.refresh_from_db()
        self.assertEqual(self.order.buyer, "Updated Buyer")
        self.assertEqual(self.order.updated_by_id, self.merch.id)

    def test_merchandiser_cannot_update_unrelated_order(self):
        response = self.update_order(
            self.other_merch,
            {"buyer": "Unauthorized Buyer"},
        )

        self.assertEqual(response.status_code, 404)

        self.order.refresh_from_db()
        self.assertEqual(self.order.buyer, "Original Buyer")

    def test_ie_can_update_smv_and_manpower(self):
        response = self.update_order(
            self.ie_user,
            {
                "smv": "12.5000",
                "manpower": 20,
            },
        )

        self.assertEqual(response.status_code, 200)

        self.order.refresh_from_db()
        self.assertEqual(str(self.order.smv), "12.5000")
        self.assertEqual(self.order.manpower, 20)
        self.assertEqual(self.order.updated_by_id, self.ie_user.id)

    def test_ie_cannot_update_general_order_fields(self):
        response = self.update_order(
            self.ie_user,
            {"buyer": "Unauthorized Buyer"},
        )

        self.assertEqual(response.status_code, 403)

        self.order.refresh_from_db()
        self.assertEqual(self.order.buyer, "Original Buyer")

    def test_pattern_master_can_submit_assigned_order_consumption(self):
        response = self.update_order(
            self.master_user,
            {
                "consumption_yds_per_dzn": "2.5000",
                "consumption_total_yards": "100.0000",
                "consumption_submitted": True,
                "consumption_remarks": "Consumption completed",
            },
        )

        self.assertEqual(response.status_code, 200)

        self.order.refresh_from_db()
        self.assertEqual(
            str(self.order.consumption_yds_per_dzn),
            "2.5000",
        )
        self.assertEqual(
            str(self.order.consumption_total_yards),
            "100.0000",
        )
        self.assertTrue(self.order.consumption_submitted)
        self.assertIsNotNone(self.order.consumption_submitted_at)
        self.assertEqual(
            self.order.updated_by_id,
            self.master_user.id,
        )

    def test_pattern_master_cannot_update_smv(self):
        response = self.update_order(
            self.master_user,
            {"smv": "15.0000"},
        )

        self.assertEqual(response.status_code, 403)

        self.order.refresh_from_db()
        self.assertIsNone(self.order.smv)

    def test_pattern_master_cannot_update_unassigned_order(self):
        self.order.allocated_master = None
        self.order.save(update_fields=["allocated_master"])

        response = self.update_order(
            self.master_user,
            {
                "consumption_submitted": True,
                "consumption_remarks": "Unauthorized submission",
            },
        )

        self.assertEqual(response.status_code, 404)

        self.order.refresh_from_db()
        self.assertFalse(self.order.consumption_submitted)

    def test_admin_can_update_general_and_smv_fields(self):
        response = self.update_order(
            self.admin,
            {
                "buyer": "Admin Updated Buyer",
                "smv": "14.2500",
                "manpower": 25,
            },
        )

        self.assertEqual(response.status_code, 200)

        self.order.refresh_from_db()
        self.assertEqual(self.order.buyer, "Admin Updated Buyer")
        self.assertEqual(str(self.order.smv), "14.2500")
        self.assertEqual(self.order.manpower, 25)
        self.assertEqual(self.order.updated_by_id, self.admin.id)

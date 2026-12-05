"""KAN-85: manager actions are written to the audit log."""

from datetime import timedelta
from decimal import Decimal

import pytest
from django.utils import timezone
from rest_framework.test import APIClient

from accounts.models import User
from audit.models import AuditLog
from catalog.models import Category, Discount, Product
from orders.models import Order, OrderItem, RefundRequest
from payments.models import PaymentToken
from reviews.models import Comment

pytestmark = pytest.mark.django_db

ROLES = User.Role
AUDIT_LOG = "/api/manage/audit-log"


def client_as(role, email=None):
    user = User.objects.create_user(email=email or f"{role}@audit.test", password="x", role=role)
    client = APIClient()
    client.force_authenticate(user=user)
    client.user = user
    return client


@pytest.fixture
def pm():
    return client_as(ROLES.PRODUCT_MANAGER)


@pytest.fixture
def sm():
    return client_as(ROLES.SALES_MANAGER)


@pytest.fixture
def category():
    return Category.objects.create(name="Audit Beans")


@pytest.fixture
def product(category):
    return Product.objects.create(
        name="Audit Coffee",
        model="AUD-1",
        serial_number="SN-AUD-1",
        description="test",
        quantity_in_stock=10,
        price=Decimal("100.00"),
        distributor_name="Test Distributor",
        category=category,
    )


@pytest.fixture
def customer():
    return User.objects.create_user(
        email="buyer@audit.test", password="x", tax_id="12345678901", home_address="Secret 1"
    )


@pytest.fixture
def order(customer, product):
    token = PaymentToken.objects.create(user=customer, last4="4242", token="tok-audit")
    order = Order.objects.create(user=customer, address="A", payment_token=token)
    OrderItem.objects.create(order=order, product=product, quantity=2, unit_price=Decimal("100.00"))
    return order


def only_entry(**filters):
    entries = list(AuditLog.objects.filter(**filters))
    assert len(entries) == 1, [str(e) for e in AuditLog.objects.all()]
    return entries[0]


# --- one entry per hooked action ---------------------------------------------


def test_product_create_update_stock_delete_are_logged(pm, category):
    body = {
        "name": "Kenya AA", "model": "KEN-AA", "serial_number": "LOT-KEN",
        "description": "Berry", "quantity_in_stock": 5, "price": "500.00", "cost": "200.00",
        "warranty_status": "No warranty", "warranty_months": 0,
        "distributor_name": "Bean Co", "category": category.id,
    }
    created = pm.post("/api/manage/products", body, format="json")
    assert created.status_code == 201, created.data
    pk = created.data["id"]

    assert pm.patch(f"/api/manage/products/{pk}", {"name": "Kenya AB"}, format="json").status_code == 200
    assert pm.patch(f"/api/manage/products/{pk}/stock", {"change": -2}, format="json").status_code == 200
    assert pm.delete(f"/api/manage/products/{pk}").status_code == 204

    entry = only_entry(action="product.create")
    assert (entry.actor, entry.target_type, entry.target_id) == (pm.user, "catalog.product", str(pk))
    assert entry.before is None and entry.after["name"] == "Kenya AA"

    entry = only_entry(action="product.update")
    assert entry.before["name"] == "Kenya AA" and entry.after["name"] == "Kenya AB"

    entry = only_entry(action="product.stock")
    assert (entry.before["quantity_in_stock"], entry.after["quantity_in_stock"]) == (5, 3)

    entry = only_entry(action="product.delete")
    assert entry.before["name"] == "Kenya AB" and entry.after is None


def test_price_change_is_logged(sm, product):
    response = sm.patch(f"/api/manage/products/{product.pk}/price", {"price": "120.00"}, format="json")
    assert response.status_code == 200

    entry = only_entry(action="product.price")
    assert (entry.before["price"], entry.after["price"]) == ("100.00", "120.00")
    assert entry.actor == sm.user


def test_discount_create_and_delete_are_logged(sm, product):
    ends_at = (timezone.now() + timedelta(days=7)).isoformat()
    response = sm.post(
        "/api/manage/discounts",
        {"product_ids": [product.pk], "rate": "0.20", "ends_at": ends_at},
        format="json",
    )
    assert response.status_code == 201, response.data
    pk = response.data["id"]
    assert sm.delete(f"/api/manage/discounts/{pk}").status_code == 204

    created = only_entry(action="discount.create")
    assert created.target_type == "catalog.discount"
    assert created.after["products"] == [product.pk]
    assert only_entry(action="discount.delete").after is None
    assert not Discount.objects.filter(pk=pk).exists()


def test_order_status_change_is_logged(pm, order):
    response = pm.patch(f"/api/orders/{order.pk}/status", {"status": "in-transit"}, format="json")
    assert response.status_code == 200, response.data

    entry = only_entry(action="order.status")
    assert (entry.before["status"], entry.after["status"]) == ("processing", "in-transit")
    assert entry.target_id == str(order.pk)


def test_delivery_complete_is_logged(pm, order):
    delivery = order.items.first().delivery
    response = pm.patch(f"/api/deliveries/{delivery.pk}/complete")
    assert response.status_code == 200, response.data

    entry = only_entry(action="delivery.complete")
    assert entry.before["is_completed"] is False and entry.after["is_completed"] is True


@pytest.mark.parametrize("decision, status", [("approve", "approved"), ("reject", "rejected")])
def test_comment_moderation_is_logged(pm, customer, product, decision, status):
    comment = Comment.objects.create(user=customer, product=product, text="Nice")

    response = pm.patch(f"/api/manage/comments/{comment.pk}/{decision}/")
    assert response.status_code == 200

    entry = only_entry(action=f"comment.{decision}")
    assert (entry.before["status"], entry.after["status"]) == ("pending", status)


@pytest.mark.parametrize(
    "body, action, status",
    [
        ({"decision": "approve", "received": True}, "refund.approve", "approved"),
        ({"decision": "reject", "note": "used"}, "refund.reject", "rejected"),
    ],
)
def test_refund_decision_is_logged(sm, order, body, action, status):
    order.status = Order.Status.DELIVERED
    order.save(update_fields=["status"])
    refund = RefundRequest.objects.create(
        order_item=order.items.first(), quantity=1, refund_amount=Decimal("100.00")
    )

    response = sm.patch(f"/api/manage/refunds/{refund.pk}", body, format="json")
    assert response.status_code == 200, response.data

    entry = only_entry(action=action)
    assert entry.before["status"] == "requested"
    assert entry.after["status"] == status


# --- not logged ----------------------------------------------------------------


def test_failed_and_denied_requests_are_not_logged(pm, sm, product, order):
    # Validation error (stock below 0), wrong role, conflict (product was ordered), read-only GET.
    assert pm.patch(f"/api/manage/products/{product.pk}/stock", {"change": -99}, format="json").status_code == 400
    assert sm.patch(f"/api/manage/products/{product.pk}/stock", {"change": 1}, format="json").status_code == 403
    assert pm.delete(f"/api/manage/products/{product.pk}").status_code == 409
    assert pm.get(f"/api/manage/products/{product.pk}").status_code == 200

    assert AuditLog.objects.count() == 0


def test_audit_entries_never_hold_customer_secrets(pm, order):
    pm.patch(f"/api/orders/{order.pk}/status", {"status": "in-transit"}, format="json")
    entry = only_entry(action="order.status")
    text = str(entry.before) + str(entry.after)
    assert "12345678901" not in text and "Secret 1" not in text


# --- GET /api/manage/audit-log --------------------------------------------------


@pytest.mark.parametrize("role", [ROLES.SALES_MANAGER, ROLES.PRODUCT_MANAGER])
def test_managers_can_read_the_audit_log(role, pm, product):
    pm.patch(f"/api/manage/products/{product.pk}/stock", {"change": 1}, format="json")
    client = pm if role == ROLES.PRODUCT_MANAGER else client_as(role)

    response = client.get(AUDIT_LOG)

    assert response.status_code == 200
    assert response.data["count"] == 1
    row = response.data["results"][0]
    assert row["action"] == "product.stock"
    assert row["actor_email"] == pm.user.email


def test_audit_log_is_paginated_newest_first_and_filterable(pm, product, category):
    for _ in range(29):
        pm.patch(f"/api/manage/products/{product.pk}/stock", {"change": 1}, format="json")
    pm.patch(f"/api/manage/products/{product.pk}", {"name": "Renamed"}, format="json")

    page = pm.get(AUDIT_LOG).data
    assert page["count"] == 30
    assert len(page["results"]) == 24 and page["next"]
    assert page["results"][0]["action"] == "product.update"

    filtered = pm.get(AUDIT_LOG, {"action": "product.update"}).data
    assert filtered["count"] == 1


def test_audit_log_is_read_only(pm):
    assert pm.post(AUDIT_LOG, {}, format="json").status_code == 405
    assert pm.delete(AUDIT_LOG).status_code == 405


@pytest.mark.parametrize("role", [ROLES.CUSTOMER, ROLES.SUPPORT_AGENT])
def test_customer_and_support_agent_get_403(role):
    assert client_as(role).get(AUDIT_LOG).status_code == 403


def test_anonymous_gets_401():
    assert APIClient().get(AUDIT_LOG).status_code == 401

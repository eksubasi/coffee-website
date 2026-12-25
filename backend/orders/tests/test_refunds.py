"""
KAN-81 (Req 16): a customer requests a refund for a delivered order item.
Counts toward KAN-91 (unit tests S4: refunds).
"""
from datetime import timedelta
from decimal import Decimal

import pytest
from django.utils import timezone
from rest_framework.test import APIClient

from accounts.models import User
from orders.models import Order, OrderItem, RefundRequest
from orders.refunds import RefundError, refundable_quantity, request_refund
from core.testing import message_of


@pytest.fixture
def customer_client(customer):
    client = APIClient()
    client.force_authenticate(user=customer)
    return client


@pytest.fixture
def delivered(order):
    """The conftest order (2 x P1 at 100.00, 1 x P2 at 250.50), delivered today."""
    Order.objects.filter(pk=order.pk).update(status=Order.Status.DELIVERED)
    order.refresh_from_db()
    return order


def item_of(order, product):
    return order.items.get(product=product)


def refund_url(order, item):
    return f"/api/orders/{order.pk}/items/{item.pk}/refund"


def bought_days_ago(order, days):
    Order.objects.filter(pk=order.pk).update(created_at=timezone.now() - timedelta(days=days))


# --- Successful request ------------------------------------------------------


def test_customer_requests_refund_for_delivered_item(customer_client, delivered, products):
    item = item_of(delivered, products[0])

    response = customer_client.post(
        refund_url(delivered, item), {"quantity": 1, "reason": "Too bitter"}, format="json"
    )

    assert response.status_code == 201, response.data
    assert response.data["status"] == "requested"
    assert response.data["quantity"] == 1
    assert response.data["refund_amount"] == "100.00"
    assert response.data["reason"] == "Too bitter"
    assert RefundRequest.objects.get().order_item == item


def test_without_quantity_everything_left_is_requested(customer_client, delivered, products):
    item = item_of(delivered, products[0])  # bought 2

    response = customer_client.post(refund_url(delivered, item), {}, format="json")

    assert response.status_code == 201
    assert response.data["quantity"] == 2
    assert response.data["refund_amount"] == "200.00"


def test_refund_amount_uses_price_paid_not_current_price(customer, products):
    # Bought during a 20% campaign at 80.00; the product now costs 100.00 again.
    order = Order.objects.create(user=customer, address="x", status=Order.Status.DELIVERED)
    item = OrderItem.objects.create(
        order=order, product=products[0], quantity=3,
        unit_price=Decimal("80.00"), discount_rate=Decimal("0.2"),
    )

    refund = request_refund(customer, order.pk, item.pk, quantity=2)

    assert refund.refund_amount == Decimal("160.00")


def test_request_29_days_after_purchase_is_allowed(customer_client, delivered, products):
    bought_days_ago(delivered, 29)
    item = item_of(delivered, products[1])

    assert customer_client.post(refund_url(delivered, item), {}, format="json").status_code == 201


# --- Rules -------------------------------------------------------------------


def test_31_day_old_order_cannot_be_refunded(customer_client, delivered, products):
    bought_days_ago(delivered, 31)

    response = customer_client.post(
        refund_url(delivered, item_of(delivered, products[0])), {}, format="json"
    )

    assert response.status_code == 400
    assert "30-day" in message_of(response)
    assert not RefundRequest.objects.exists()


@pytest.mark.parametrize(
    "current",
    [Order.Status.PROCESSING, Order.Status.IN_TRANSIT, Order.Status.CANCELLED, Order.Status.REFUNDED],
)
def test_only_delivered_orders_can_be_refunded(customer_client, order, products, current):
    Order.objects.filter(pk=order.pk).update(status=current)

    response = customer_client.post(refund_url(order, item_of(order, products[0])), {}, format="json")

    assert response.status_code == 400
    assert not RefundRequest.objects.exists()


def test_cannot_request_more_than_bought(customer_client, delivered, products):
    item = item_of(delivered, products[0])  # bought 2

    response = customer_client.post(refund_url(delivered, item), {"quantity": 3}, format="json")

    assert response.status_code == 400
    assert "at most 2" in message_of(response)


def test_pending_request_blocks_the_same_quantity(customer, delivered, products):
    item = item_of(delivered, products[0])  # bought 2
    request_refund(customer, delivered.pk, item.pk, quantity=1)

    request_refund(customer, delivered.pk, item.pk, quantity=1)  # the second one is fine
    with pytest.raises(RefundError):
        request_refund(customer, delivered.pk, item.pk, quantity=1)  # nothing left


def test_rejected_request_frees_the_quantity_again(customer, delivered, products):
    item = item_of(delivered, products[1])  # bought 1
    first = request_refund(customer, delivered.pk, item.pk)
    RefundRequest.objects.filter(pk=first.pk).update(status=RefundRequest.Status.REJECTED)

    assert request_refund(customer, delivered.pk, item.pk).quantity == 1


@pytest.mark.parametrize("body", [{"quantity": 0}, {"quantity": -1}, {"quantity": "abc"}])
def test_quantity_must_be_a_positive_number(customer_client, delivered, products, body):
    item = item_of(delivered, products[0])

    assert customer_client.post(refund_url(delivered, item), body, format="json").status_code == 400


# --- Access ------------------------------------------------------------------


def test_other_customers_order_returns_404(delivered, products):
    other = User.objects.create_user(email="other@orders.test", password="x")
    client = APIClient()
    client.force_authenticate(user=other)

    response = client.post(refund_url(delivered, item_of(delivered, products[0])), {}, format="json")

    assert response.status_code == 404


def test_item_of_another_order_returns_404(customer, customer_client, delivered, products):
    other_order = Order.objects.create(user=customer, address="x", status=Order.Status.DELIVERED)
    other_item = OrderItem.objects.create(
        order=other_order, product=products[0], quantity=1, unit_price=Decimal("100.00")
    )

    response = customer_client.post(refund_url(delivered, other_item), {}, format="json")

    assert response.status_code == 404


@pytest.mark.parametrize("role", [User.Role.SALES_MANAGER, User.Role.PRODUCT_MANAGER])
def test_managers_cannot_request_refunds(delivered, products, role):
    manager = User.objects.create_user(email=f"{role}@orders.test", password="x", role=role)
    client = APIClient()
    client.force_authenticate(user=manager)

    response = client.post(refund_url(delivered, item_of(delivered, products[0])), {}, format="json")

    assert response.status_code == 403


# --- What the order history shows -------------------------------------------


def test_order_history_shows_refundable_quantity_and_refunds(customer, customer_client, delivered, products):
    item = item_of(delivered, products[0])  # bought 2
    request_refund(customer, delivered.pk, item.pk, quantity=1)

    order_data = customer_client.get(f"/api/orders/{delivered.pk}").json()
    item_data = next(i for i in order_data["items"] if i["id"] == item.pk)

    assert item_data["refundable_quantity"] == 1
    assert item_data["refunded_quantity"] == 0
    assert [r["status"] for r in item_data["refunds"]] == ["requested"]
    assert order_data["refund_deadline"]


def test_refundable_quantity_is_0_when_not_delivered_or_too_old(delivered, products):
    item = item_of(delivered, products[0])
    assert refundable_quantity(item) == 2

    later = timezone.now() + timedelta(days=31)
    assert refundable_quantity(item, now=later) == 0

    Order.objects.filter(pk=delivered.pk).update(status=Order.Status.IN_TRANSIT)
    assert refundable_quantity(item_of(Order.objects.get(pk=delivered.pk), products[0])) == 0


def test_customer_lists_only_own_refund_requests(customer, customer_client, delivered, products):
    request_refund(customer, delivered.pk, item_of(delivered, products[0]).pk, quantity=1)
    other = User.objects.create_user(email="someone@orders.test", password="x")
    other_order = Order.objects.create(user=other, address="x", status=Order.Status.DELIVERED)
    other_item = OrderItem.objects.create(
        order=other_order, product=products[0], quantity=1, unit_price=Decimal("100.00")
    )
    request_refund(other, other_order.pk, other_item.pk)

    response = customer_client.get("/api/refunds")

    assert response.status_code == 200
    assert response.data["count"] == 1
    assert response.data["results"][0]["product_name"] == products[0].name
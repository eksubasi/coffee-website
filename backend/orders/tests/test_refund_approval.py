"""
KAN-82 (Req 16): the sales manager approves or rejects refund requests.
Counts toward KAN-91 (unit tests S4: refunds).
"""
import threading
from decimal import Decimal

import pytest
from django.db import connection
from rest_framework.test import APIClient

from accounts.models import User
from catalog.models import Product
from orders.models import Order, OrderItem, RefundRequest
from orders.refund_approval import RefundDecisionError, approve_refund, refund_approved
from orders.refunds import request_refund
from payments.models import PaymentToken

APPROVE = {"decision": "approve", "received": True}


@pytest.fixture
def sales(db, api_as):
    return api_as(User.Role.SALES_MANAGER)


@pytest.fixture
def delivered(customer, products):
    """Paid with card **** 4242, delivered: 2 x P1 at 100.00, 1 x P2 at 250.50."""
    token = PaymentToken.objects.create(user=customer, last4="4242", token="tok-refund")
    order = Order.objects.create(
        user=customer, address="1 Coffee Street", payment_token=token,
        status=Order.Status.DELIVERED,
    )
    OrderItem.objects.create(order=order, product=products[0], quantity=2, unit_price=Decimal("100.00"))
    OrderItem.objects.create(order=order, product=products[1], quantity=1, unit_price=Decimal("250.50"))
    return order


def ask(customer, order, product, quantity=None):
    item = order.items.get(product=product)
    return request_refund(customer, order.pk, item.pk, quantity=quantity)


def url(refund):
    return f"/api/manage/refunds/{refund.pk}"


def reload(obj):
    obj.refresh_from_db()
    return obj


# --- Approve -----------------------------------------------------------------


def test_approve_restores_stock_and_refunds_to_card(sales, customer, delivered, products):
    Product.objects.filter(pk=products[0].pk).update(popularity=5)
    refund = ask(customer, delivered, products[0], quantity=1)

    response = sales.patch(url(refund), {**APPROVE, "note": "Box intact"}, format="json")

    assert response.status_code == 200, response.data
    assert response.data["status"] == "approved"
    assert response.data["refund_amount"] == "100.00"
    assert response.data["refunded_to_last4"] == "4242"
    assert response.data["refund_reference"] == f"RF-{refund.pk:06d}"
    assert response.data["decided_by"] == "sales_manager@orders.test"
    assert response.data["decision_note"] == "Box intact"
    product = reload(products[0])
    assert product.quantity_in_stock == 11
    assert product.popularity == 4


def test_approve_needs_received_back_confirmation(sales, customer, delivered, products):
    refund = ask(customer, delivered, products[0], quantity=1)

    response = sales.patch(url(refund), {"decision": "approve"}, format="json")

    assert response.status_code == 400
    assert "received" in response.data
    assert reload(refund).status == RefundRequest.Status.REQUESTED
    assert reload(products[0]).quantity_in_stock == 10


def test_refund_keeps_discounted_purchase_price(sales, customer, products):
    # Bought at 80.00 during a 20% campaign; the product costs 100.00 today.
    order = Order.objects.create(user=customer, address="x", status=Order.Status.DELIVERED)
    OrderItem.objects.create(
        order=order, product=products[0], quantity=1,
        unit_price=Decimal("80.00"), discount_rate=Decimal("0.2"),
    )
    refund = ask(customer, order, products[0])

    response = sales.patch(url(refund), APPROVE, format="json")

    assert response.data["refund_amount"] == "80.00"


def test_order_becomes_refunded_only_when_every_item_is_refunded(customer, delivered, products):
    manager = User.objects.create_user(email="s@x.test", password="x", role=User.Role.SALES_MANAGER)

    approve_refund(ask(customer, delivered, products[0], quantity=2).pk, manager)
    assert reload(delivered).status == Order.Status.DELIVERED  # P2 still kept

    approve_refund(ask(customer, delivered, products[1]).pk, manager)
    assert reload(delivered).status == Order.Status.REFUNDED


def test_approving_twice_restores_stock_once(sales, customer, delivered, products):
    refund = ask(customer, delivered, products[0], quantity=2)

    first = sales.patch(url(refund), APPROVE, format="json")
    second = sales.patch(url(refund), APPROVE, format="json")

    assert first.status_code == 200
    assert second.status_code == 409
    assert reload(products[0]).quantity_in_stock == 12


def test_refund_approved_signal_is_sent_after_commit(sales, customer, delivered, products,
                                                     django_capture_on_commit_callbacks):
    received = []

    def receiver(sender, refund, **kwargs):
        received.append((refund.pk, refund.refund_amount))

    refund = ask(customer, delivered, products[1])
    refund_approved.connect(receiver)
    try:
        with django_capture_on_commit_callbacks(execute=True):
            sales.patch(url(refund), APPROVE, format="json")
    finally:
        refund_approved.disconnect(receiver)

    assert received == [(refund.pk, Decimal("250.50"))]


# --- Reject ------------------------------------------------------------------


def test_reject_keeps_stock_and_saves_the_reason(sales, customer, delivered, products):
    refund = ask(customer, delivered, products[0], quantity=1)

    response = sales.patch(
        url(refund), {"decision": "reject", "note": "Package opened"}, format="json"
    )

    assert response.status_code == 200
    assert response.data["status"] == "rejected"
    assert response.data["decision_note"] == "Package opened"
    assert response.data["refund_reference"] == ""
    assert reload(products[0]).quantity_in_stock == 10


def test_rejected_refund_sends_no_signal(sales, customer, delivered, products,
                                         django_capture_on_commit_callbacks):
    received = []
    refund_approved.connect(lambda sender, refund, **kw: received.append(refund.pk), weak=False,
                            dispatch_uid="test-reject")
    try:
        with django_capture_on_commit_callbacks(execute=True):
            sales.patch(url(ask(customer, delivered, products[0])), {"decision": "reject"}, format="json")
    finally:
        refund_approved.disconnect(dispatch_uid="test-reject")

    assert received == []


def test_decided_refund_cannot_be_changed(sales, customer, delivered, products):
    refund = ask(customer, delivered, products[0], quantity=1)
    sales.patch(url(refund), APPROVE, format="json")

    response = sales.patch(url(refund), {"decision": "reject"}, format="json")

    assert response.status_code == 409
    assert reload(refund).status == RefundRequest.Status.APPROVED


# --- Queue and access --------------------------------------------------------


def test_queue_filters_by_status(sales, customer, delivered, products):
    waiting = ask(customer, delivered, products[0], quantity=1)
    approved = ask(customer, delivered, products[1])
    sales.patch(url(approved), APPROVE, format="json")

    response = sales.get("/api/manage/refunds?status=requested")

    assert response.status_code == 200
    assert [row["id"] for row in response.data] == [waiting.pk]
    assert response.data[0]["customer_email"] == customer.email
    assert len(sales.get("/api/manage/refunds").data) == 2
    assert sales.get("/api/manage/refunds?status=nope").status_code == 400


@pytest.mark.parametrize(
    "role", [User.Role.CUSTOMER, User.Role.PRODUCT_MANAGER, User.Role.SUPPORT_AGENT]
)
def test_only_sales_manager_decides_refunds(api_as, customer, delivered, products, role):
    refund = ask(customer, delivered, products[0], quantity=1)
    client = api_as(role)

    assert client.get("/api/manage/refunds").status_code == 403
    assert client.patch(url(refund), APPROVE, format="json").status_code == 403
    assert reload(refund).status == RefundRequest.Status.REQUESTED


def test_anonymous_gets_401(customer, delivered, products):
    refund = ask(customer, delivered, products[0], quantity=1)
    assert APIClient().patch(url(refund), APPROVE, format="json").status_code == 401


def test_unknown_refund_is_404(sales, db):
    assert sales.patch("/api/manage/refunds/999999", APPROVE, format="json").status_code == 404


def test_refunded_order_status_cannot_be_changed_by_product_manager(customer, delivered, products, pm):
    manager = User.objects.create_user(email="s2@x.test", password="x", role=User.Role.SALES_MANAGER)
    approve_refund(ask(customer, delivered, products[0], quantity=2).pk, manager)
    approve_refund(ask(customer, delivered, products[1]).pk, manager)

    response = pm.patch(f"/api/orders/{delivered.pk}/status", {"status": "in-transit"}, format="json")

    assert response.status_code == 409  # not a 500


# --- Concurrency (Req 18) ----------------------------------------------------


@pytest.mark.django_db(transaction=True)
def test_two_managers_approving_at_once_restore_stock_once(customer, products):
    order = Order.objects.create(user=customer, address="x", status=Order.Status.DELIVERED)
    OrderItem.objects.create(order=order, product=products[0], quantity=3, unit_price=Decimal("100.00"))
    refund = ask(customer, order, products[0])
    managers = [
        User.objects.create_user(email=f"s{i}@x.test", password="x", role=User.Role.SALES_MANAGER)
        for i in range(2)
    ]

    results = []
    barrier = threading.Barrier(2)

    def approve(manager):
        barrier.wait()
        try:
            approve_refund(refund.pk, manager)
            results.append("ok")
        except RefundDecisionError:
            results.append("conflict")
        finally:
            connection.close()

    threads = [threading.Thread(target=approve, args=(m,)) for m in managers]
    for t in threads:
        t.start()
    for t in threads:
        t.join()

    assert sorted(results) == ["conflict", "ok"]
    assert reload(products[0]).quantity_in_stock == 13


def test_approved_refund_emails_customer_with_amount(
    sales, customer, delivered, products, mailoutbox,
    django_capture_on_commit_callbacks,
):
    refund = ask(customer, delivered, products[1])

    with django_capture_on_commit_callbacks(execute=True):
        response = sales.patch(url(refund), APPROVE, format="json")
        assert response.status_code == 200, response.data
        assert len(mailoutbox) == 0

    assert len(mailoutbox) == 1
    message = mailoutbox[0]
    assert message.to == [customer.email]
    assert message.subject == f"Brewnook refund approved for order #{delivered.pk}"
    assert "250.50 TRY" in message.body
    assert f"RF-{refund.pk:06d}" in message.body
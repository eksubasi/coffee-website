"""KAN-91 (S4 tests): refund approval restores stock; the amount uses the
purchase-time price.

Complements test_refunds.py (KAN-81) and test_refund_approval.py (KAN-82)
with partial approvals, sold-out products and a full discount -> checkout ->
price change -> refund -> revenue report flow.
"""

from datetime import timedelta
from decimal import Decimal

import pytest
from django.utils import timezone

from accounts.models import User
from cart.models import Cart, CartItem
from catalog.models import Discount, Product
from orders.checkout import checkout
from orders.models import Order, OrderItem, RefundRequest
from orders.refund_approval import approve_refund, reject_refund
from orders.refunds import request_refund
from payments.models import PaymentToken

APPROVE = {"decision": "approve", "received": True}


@pytest.fixture
def sales(api_as):
    return api_as(User.Role.SALES_MANAGER)


@pytest.fixture
def manager(db):
    return User.objects.create_user(email="decider@s4.test", password="x", role=User.Role.SALES_MANAGER)


def delivered_order(customer, product, quantity, unit_price):
    order = Order.objects.create(user=customer, address="x", status=Order.Status.DELIVERED)
    item = OrderItem.objects.create(
        order=order, product=product, quantity=quantity, unit_price=Decimal(unit_price)
    )
    return order, item


def stock(product):
    return Product.objects.values_list("quantity_in_stock", flat=True).get(pk=product.pk)


def test_partial_approvals_restore_stock_step_by_step(customer, products, manager):
    product = products[0]
    order, item = delivered_order(customer, product, 3, "33.33")

    first = approve_refund(request_refund(customer, order.pk, item.pk, quantity=1).pk, manager)
    assert stock(product) == 11
    assert first.refund_amount == Decimal("33.33")

    second = approve_refund(request_refund(customer, order.pk, item.pk, quantity=2).pk, manager)
    assert stock(product) == 13
    assert second.refund_amount == Decimal("66.66")
    order.refresh_from_db()
    assert order.status == Order.Status.REFUNDED


def test_approval_brings_a_sold_out_product_back_in_stock(customer, products, manager):
    product = products[1]
    Product.objects.filter(pk=product.pk).update(quantity_in_stock=0)
    order, item = delivered_order(customer, product, 2, "250.50")

    approve_refund(request_refund(customer, order.pk, item.pk).pk, manager)

    product.refresh_from_db()
    assert product.quantity_in_stock == 2
    assert product.in_stock


def test_popularity_never_goes_below_zero(customer, products, manager):
    product = products[0]
    Product.objects.filter(pk=product.pk).update(popularity=1)
    order, item = delivered_order(customer, product, 3, "100.00")

    approve_refund(request_refund(customer, order.pk, item.pk).pk, manager)

    product.refresh_from_db()
    assert product.popularity == 0


def test_rejected_then_approved_restores_stock_once(customer, products, manager):
    product = products[0]
    order, item = delivered_order(customer, product, 2, "100.00")

    reject_refund(request_refund(customer, order.pk, item.pk).pk, manager)
    assert stock(product) == 10
    approve_refund(request_refund(customer, order.pk, item.pk).pk, manager)

    assert stock(product) == 12
    assert RefundRequest.objects.filter(status=RefundRequest.Status.APPROVED).count() == 1


def test_amount_is_purchase_price_after_campaign_end_and_price_rise(customer, products, sales):
    """Discount -> checkout -> campaign ends and price goes up -> refund -> report."""
    product = products[0]  # 100.00, stock 10
    now = timezone.now()
    response = sales.post(
        "/api/manage/discounts",
        {
            "rate": "0.25",
            "product_ids": [product.pk],
            "starts_at": (now - timedelta(hours=1)).isoformat(),
            "ends_at": (now + timedelta(days=1)).isoformat(),
        },
        format="json",
    )
    assert response.status_code == 201, response.data
    cart = Cart.objects.create(user=customer)
    CartItem.objects.create(cart=cart, product=product, quantity=2)
    token = PaymentToken.objects.create(user=customer, last4="1111", token="tok-s4")
    order = checkout(customer, "1 Coffee Street", token)
    assert stock(product) == 8

    Discount.objects.update(ends_at=now)
    response = sales.patch(f"/api/manage/products/{product.pk}/price", {"price": "180.00"}, format="json")
    assert response.status_code == 200, response.data
    Order.objects.filter(pk=order.pk).update(status=Order.Status.DELIVERED)
    item = order.items.get()
    refund = request_refund(customer, order.pk, item.pk, quantity=1)

    response = sales.patch(f"/api/manage/refunds/{refund.pk}", APPROVE, format="json")

    assert response.status_code == 200, response.data
    assert response.data["refund_amount"] == "75.00"  # paid 100 - 25%, not today's 180
    assert response.data["refunded_to_last4"] == "1111"
    assert stock(product) == 9
    today = timezone.now().date().isoformat()
    report = sales.get(
        "/api/manage/reports/revenue", {"from": today, "to": today, "bucket": "day"}
    ).data["totals"]
    assert report["refund_total"] == "75.00"
    assert report["revenue"] == "75.00"  # 2 x 75 sold - 75 refunded

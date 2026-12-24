"""KAN-89 (Req 7): popularity = units sold in the last 90 days x 3 + views."""
from datetime import timedelta
from decimal import Decimal

import pytest
from django.core.management import call_command
from django.utils import timezone
from rest_framework.test import APIClient

from accounts.models import User
from cart.models import Cart, CartItem
from catalog.models import Category, Product
from catalog.popularity import recompute_popularity
from orders.models import Order, OrderItem, RefundRequest
from payments.models import PaymentToken


@pytest.fixture
def products(db):
    category = Category.objects.create(name="Beans")
    return [
        Product.objects.create(
            name=name, model=name, serial_number=f"SN-{name}", description="test",
            quantity_in_stock=10, price=Decimal("100.00"),
            distributor_name="D", category=category,
        )
        for name in ("Alpha", "Beta")
    ]


@pytest.fixture
def customer(db):
    return User.objects.create_user(email="buyer@popularity.test", password="x")


def sell(customer, product, quantity, days_ago=0, status=Order.Status.DELIVERED):
    order = Order.objects.create(user=customer, address="x", status=status)
    created_at = timezone.now() - timedelta(days=days_ago)
    Order.objects.filter(pk=order.pk).update(created_at=created_at)
    return OrderItem.objects.create(
        order=order, product=product, quantity=quantity, unit_price=product.price
    )


def popularity(product):
    product.refresh_from_db()
    return product.popularity


def most_popular_first():
    response = APIClient().get("/api/products/?ordering=-popularity")
    return [row["name"] for row in response.data["results"]]


def view(client, product):
    return client.get(f"/api/products/{product.pk}/")


# --- Formula -----------------------------------------------------------------


def test_score_is_units_sold_times_three_plus_views(customer, products):
    sell(customer, products[0], 2)
    sell(customer, products[0], 1)
    Product.objects.filter(pk=products[0].pk).update(view_count=4)

    recompute_popularity()

    assert popularity(products[0]) == 3 * 3 + 4
    assert popularity(products[1]) == 0


def test_only_the_last_90_days_count(customer, products):
    sell(customer, products[0], 1, days_ago=89)
    sell(customer, products[0], 5, days_ago=91)

    recompute_popularity()

    assert popularity(products[0]) == 3


def test_cancelled_orders_and_approved_refunds_do_not_count(customer, products):
    sell(customer, products[0], 4, status=Order.Status.CANCELLED)
    item = sell(customer, products[0], 3)
    for status in (RefundRequest.Status.APPROVED, RefundRequest.Status.REJECTED):
        RefundRequest.objects.create(
            order_item=item, quantity=1, refund_amount=Decimal("100.00"), status=status
        )

    recompute_popularity()

    assert popularity(products[0]) == 2 * 3  # only the approved refund is subtracted


def test_command_removes_old_sales_from_the_score(customer, products):
    item = sell(customer, products[0], 2)
    recompute_popularity()
    assert popularity(products[0]) == 6

    Order.objects.filter(pk=item.order_id).update(
        created_at=timezone.now() - timedelta(days=100)
    )
    call_command("recompute_popularity")

    assert popularity(products[0]) == 0


# --- Views -------------------------------------------------------------------


def test_view_counts_once_per_session(products):
    first_visitor, second_visitor = APIClient(), APIClient()

    for _ in range(3):
        assert view(first_visitor, products[0]).status_code == 200
    assert popularity(products[0]) == 1

    view(second_visitor, products[0])
    view(first_visitor, products[1])

    assert popularity(products[0]) == 2
    assert products[0].view_count == 2
    assert popularity(products[1]) == 1


def test_product_list_and_unknown_product_count_no_views(products):
    client = APIClient()

    client.get("/api/products/")
    assert client.get("/api/products/999999/").status_code == 404

    assert popularity(products[0]) == 0


# --- Acceptance: a purchase changes the order immediately --------------------


def test_purchase_changes_the_ordering_immediately(customer, products):
    alpha, beta = products
    view(APIClient(), alpha)
    assert most_popular_first() == ["Alpha", "Beta"]

    cart = Cart.objects.create(user=customer)
    CartItem.objects.create(cart=cart, product=beta, quantity=1)
    token = PaymentToken.objects.create(user=customer, last4="4242", token="tok-pop")
    client = APIClient()
    client.force_authenticate(user=customer)
    response = client.post(
        "/api/checkout", {"payment_token": token.token, "address": "x"}, format="json"
    )

    assert response.status_code == 201
    assert most_popular_first() == ["Beta", "Alpha"]

    client.post(f"/api/orders/{response.data['id']}/cancel")
    assert most_popular_first() == ["Alpha", "Beta"]
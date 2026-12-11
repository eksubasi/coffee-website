"""KAN-91 (S4 tests): discount campaign price computation and expiry.

Complements test_discounts.py (KAN-76) with the edges it does not cover:
exact start/end instants, rounding, the SQL annotation agreeing with the
Python property, and orders keeping their price after a campaign ends.
"""

from datetime import timedelta
from decimal import Decimal

import pytest
from django.core.exceptions import ValidationError
from django.utils import timezone
from rest_framework.test import APIClient

from accounts.models import User
from cart.models import Cart, CartItem
from catalog.models import Category, Discount, Product, apply_discount
from orders.checkout import checkout
from payments.models import PaymentToken

pytestmark = pytest.mark.django_db


@pytest.fixture
def beans():
    return Category.objects.create(name="Campaign Beans")


def make_product(category, model, price):
    return Product.objects.create(
        name=f"Coffee {model}", model=model, serial_number=f"LOT-{model}",
        description="test", quantity_in_stock=10, price=Decimal(price),
        distributor_name="Bean Co", category=category,
    )


def campaign(products, rate, starts_at, ends_at):
    discount = Discount.objects.create(rate=Decimal(rate), starts_at=starts_at, ends_at=ends_at)
    discount.products.set(products)
    return discount


def fresh(product):
    """A new instance, so the cached discount rate is not reused."""
    return Product.objects.get(pk=product.pk)


@pytest.mark.parametrize(
    "price, rate, expected",
    [
        ("99.99", "0.15", "84.99"),   # 84.9915 -> down
        ("0.05", "0.5", "0.03"),      # 0.025 -> half up
        ("10.00", "0.3333", "6.67"),  # 6.667 -> up
        ("1234.56", "0.0001", "1234.44"),
    ],
)
def test_apply_discount_rounds_half_up_to_kurus(price, rate, expected):
    assert apply_discount(Decimal(price), Decimal(rate)) == Decimal(expected)


def test_campaign_starts_at_its_first_instant_and_ends_before_its_last(beans):
    product = make_product(beans, "EDGE", "100.00")
    starts = timezone.now().replace(microsecond=0) + timedelta(days=1)
    ends = starts + timedelta(days=2)
    discount = campaign([product], "0.10", starts, ends)

    assert list(Discount.objects.active(at=starts - timedelta(microseconds=1))) == []
    assert list(Discount.objects.active(at=starts)) == [discount]
    assert list(Discount.objects.active(at=ends - timedelta(microseconds=1))) == [discount]
    assert list(Discount.objects.active(at=ends)) == []


def test_is_active_follows_the_clock(beans):
    product = make_product(beans, "CLOCK", "100.00")
    now = timezone.now()
    running = campaign([product], "0.10", now - timedelta(hours=1), now + timedelta(hours=1))
    ended = campaign([product], "0.10", now - timedelta(days=2), now - timedelta(days=1))
    planned = campaign([product], "0.10", now + timedelta(days=1), now + timedelta(days=2))

    assert (running.is_active, ended.is_active, planned.is_active) == (True, False, False)


def test_sql_annotation_matches_python_discount_for_every_product(beans):
    now = timezone.now()
    on_sale = make_product(beans, "SALE", "520.00")
    two_campaigns = make_product(beans, "TWO", "99.99")
    expired = make_product(beans, "OLD", "300.00")
    make_product(beans, "PLAIN", "45.50")
    campaign([on_sale, two_campaigns], "0.20", now - timedelta(days=1), now + timedelta(days=1))
    campaign([two_campaigns], "0.35", now - timedelta(days=1), now + timedelta(days=1))
    campaign([expired], "0.50", now - timedelta(days=5), now - timedelta(days=1))

    annotated = {p.model: p for p in Product.objects.with_current_discount()}

    expected = {"SALE": "416.00", "TWO": "64.99", "OLD": "300.00", "PLAIN": "45.50"}
    for model, price in expected.items():
        assert annotated[model].discounted_price == Decimal(price), model
        product = fresh(annotated[model])
        assert product.discounted_price == Decimal(price), model
        assert annotated[model].current_discount_rate == product.discount_rate, model


def test_one_campaign_discounts_every_selected_product_only(beans):
    now = timezone.now()
    a, b, other = (make_product(beans, m, "200.00") for m in ("A", "B", "OTHER"))
    campaign([a, b], "0.25", now - timedelta(hours=1), now + timedelta(hours=1))

    prices = {
        row["model"]: row["discounted_price"]
        for row in APIClient().get("/api/products/").json()["results"]
    }

    assert prices == {"A": "150.00", "B": "150.00", "OTHER": "200.00"}


def test_price_returns_when_campaign_expires_but_order_keeps_discount(beans):
    product = make_product(beans, "EXPIRE", "520.00")
    now = timezone.now()
    discount = campaign([product], "0.20", now - timedelta(days=1), now + timedelta(days=1))
    customer = User.objects.create_user(email="buyer@campaign.test", password="x")
    cart = Cart.objects.create(user=customer)
    CartItem.objects.create(cart=cart, product=product, quantity=2)
    token = PaymentToken.objects.create(user=customer, last4="4242", token="tok-campaign")
    order = checkout(customer, "1 Coffee Street", token)

    # The campaign runs out (end moved into the past, not deleted).
    Discount.objects.filter(pk=discount.pk).update(ends_at=now - timedelta(seconds=1))

    assert fresh(product).discounted_price == Decimal("520.00")
    item = order.items.get()
    assert (item.unit_price, item.discount_rate) == (Decimal("416.00"), Decimal("0.2000"))
    assert order.total_price == Decimal("832.00")


def test_purchase_time_price_cannot_be_rewritten(beans):
    product = make_product(beans, "LOCK", "100.00")
    customer = User.objects.create_user(email="lock@campaign.test", password="x")
    cart = Cart.objects.create(user=customer)
    CartItem.objects.create(cart=cart, product=product, quantity=1)
    token = PaymentToken.objects.create(user=customer, last4="4242", token="tok-lock")
    item = checkout(customer, "1 Coffee Street", token).items.get()

    item.unit_price = Decimal("1.00")
    with pytest.raises(ValidationError):
        item.save()

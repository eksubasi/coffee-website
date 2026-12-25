"""
KAN-76 (Req 11): sales manager sets prices and creates discount campaigns.
Also counts toward KAN-91 (unit tests S4: discounts).
"""
from datetime import timedelta
from decimal import Decimal

import pytest
from django.utils import timezone
from rest_framework.test import APIClient

from accounts.models import User
from cart.models import Cart, CartItem
from catalog.models import Category, Discount, Product, apply_discount
from catalog.signals import discount_created
from orders.checkout import checkout
from payments.models import PaymentToken

from types import SimpleNamespace

from wishlist.models import WishlistItem
from core.testing import details_of

DISCOUNTS = "/api/manage/discounts"
PRICING = "/api/manage/pricing"


def price_url(product):
    return f"/api/manage/products/{product.pk}/price"


def client_for(role):
    user = User.objects.create_user(email=f"{role}@sales.test", password="x", role=role)
    client = APIClient()
    client.force_authenticate(user=user)
    return client


# --- Fixtures ----------------------------------------------------------------


@pytest.fixture
def sales(db):
    return client_for(User.Role.SALES_MANAGER)


@pytest.fixture
def beans(db):
    return Category.objects.create(name="Coffee Beans")


def make_product(category, model, price, stock=10):
    return Product.objects.create(
        name=f"Coffee {model}", model=model, serial_number=f"LOT-{model}",
        description="test", quantity_in_stock=stock, price=Decimal(price),
        distributor_name="Bean Co", category=category,
    )


@pytest.fixture
def kenya(beans):
    return make_product(beans, "KEN-AA", "520.00")


@pytest.fixture
def brazil(beans):
    return make_product(beans, "BRA-SAN", "400.00")


def make_discount(products, rate, starts, ends):
    now = timezone.now()
    discount = Discount.objects.create(
        rate=Decimal(rate), starts_at=now + starts, ends_at=now + ends
    )
    discount.products.set(products)
    return discount


def public_product(product):
    return APIClient().get(f"/api/products/{product.pk}/").json()


def in_days(days):
    return (timezone.now() + timedelta(days=days)).isoformat()


# --- Price calculation -------------------------------------------------------


def test_apply_discount_rounds_to_kurus():
    assert apply_discount(Decimal("520.00"), Decimal("0.20")) == Decimal("416.00")
    assert apply_discount(Decimal("99.99"), Decimal("0.15")) == Decimal("84.99")


def test_create_discount_20_percent_on_520_gives_416(sales, kenya):
    response = sales.post(
        DISCOUNTS,
        {"product_ids": [kenya.pk], "rate": "0.20", "ends_at": in_days(7)},
        format="json",
    )

    assert response.status_code == 201, response.data
    assert response.data["is_active"] is True
    assert response.data["products"][0]["discounted_price"] == "416.00"

    body = public_product(kenya)
    assert body["price"] == "520.00"  # original price is kept
    assert body["discounted_price"] == "416.00"
    assert body["discount_rate"] == "0.2000"
    kenya.refresh_from_db()
    assert kenya.price == Decimal("520.00")


def test_expired_discount_gives_original_price(kenya):
    make_discount([kenya], "0.20", starts=timedelta(days=-10), ends=timedelta(days=-1))

    body = public_product(kenya)
    assert body["discounted_price"] == "520.00"
    assert body["discount_rate"] == "0.0000"


def test_future_discount_is_not_applied_yet(kenya):
    make_discount([kenya], "0.20", starts=timedelta(days=1), ends=timedelta(days=5))

    assert public_product(kenya)["discounted_price"] == "520.00"


def test_overlapping_discounts_customer_gets_the_higher_rate(kenya):
    make_discount([kenya], "0.10", starts=timedelta(days=-1), ends=timedelta(days=3))
    make_discount([kenya], "0.25", starts=timedelta(days=-1), ends=timedelta(days=3))

    assert public_product(kenya)["discounted_price"] == "390.00"
    assert kenya.discount_rate == Decimal("0.25")


def test_product_list_sorts_by_discounted_price(kenya, brazil):
    # Kenya 520 -> 312 is now cheaper than Brazil 400.
    make_discount([kenya], "0.40", starts=timedelta(days=-1), ends=timedelta(days=3))

    response = APIClient().get("/api/products/?ordering=price")

    assert [p["model"] for p in response.json()["results"]] == ["KEN-AA", "BRA-SAN"]


def test_deleting_discount_restores_original_price(sales, kenya):
    discount = make_discount([kenya], "0.20", starts=timedelta(days=-1), ends=timedelta(days=3))

    assert sales.delete(f"{DISCOUNTS}/{discount.pk}").status_code == 204
    assert public_product(kenya)["discounted_price"] == "520.00"


def test_discount_created_signal_is_sent_after_commit(sales, kenya, django_capture_on_commit_callbacks):
    received = []

    def receiver(sender, discount, **kwargs):
        received.append(discount.pk)

    discount_created.connect(receiver)
    try:
        with django_capture_on_commit_callbacks(execute=True):
            response = sales.post(
                DISCOUNTS,
                {"product_ids": [kenya.pk], "rate": "0.20", "ends_at": in_days(7)},
                format="json",
            )
    finally:
        discount_created.disconnect(receiver)

    assert received == [response.data["id"]]


# --- Validation --------------------------------------------------------------


@pytest.mark.parametrize("rate", ["0", "1", "1.5", "-0.1"])
def test_discount_rate_must_be_between_0_and_1(sales, kenya, rate):
    response = sales.post(
        DISCOUNTS, {"product_ids": [kenya.pk], "rate": rate, "ends_at": in_days(7)}, format="json"
    )
    assert response.status_code == 400
    assert "rate" in details_of(response)


def test_discount_must_end_after_it_starts(sales, kenya):
    response = sales.post(
        DISCOUNTS,
        {"product_ids": [kenya.pk], "rate": "0.2", "starts_at": in_days(5), "ends_at": in_days(2)},
        format="json",
    )
    assert response.status_code == 400
    assert "ends_at" in details_of(response)


def test_discount_needs_at_least_one_existing_product(sales, kenya):
    empty = sales.post(DISCOUNTS, {"product_ids": [], "rate": "0.2", "ends_at": in_days(2)}, format="json")
    missing = sales.post(DISCOUNTS, {"product_ids": [999999], "rate": "0.2", "ends_at": in_days(2)}, format="json")

    assert empty.status_code == 400
    assert missing.status_code == 400


# --- Price change ------------------------------------------------------------


def test_sales_manager_sets_price_and_discount_follows(sales, kenya):
    make_discount([kenya], "0.20", starts=timedelta(days=-1), ends=timedelta(days=3))

    response = sales.patch(price_url(kenya), {"price": "600.00"}, format="json")

    assert response.status_code == 200
    assert response.data["price"] == "600.00"
    assert response.data["discounted_price"] == "480.00"


@pytest.mark.parametrize("price", ["0", "-5", "abc"])
def test_price_must_be_positive(sales, kenya, price):
    assert sales.patch(price_url(kenya), {"price": price}, format="json").status_code == 400


def test_pricing_list_shows_every_product(sales, kenya, brazil):
    response = sales.get(PRICING)

    assert response.status_code == 200
    assert {row["model"] for row in response.data} == {"KEN-AA", "BRA-SAN"}


# --- Permissions -------------------------------------------------------------


@pytest.mark.parametrize(
    "role", [User.Role.CUSTOMER, User.Role.PRODUCT_MANAGER, User.Role.SUPPORT_AGENT]
)
def test_only_sales_manager_can_change_prices_and_discounts(kenya, role):
    client = client_for(role)
    body = {"product_ids": [kenya.pk], "rate": "0.2", "ends_at": in_days(2)}

    assert client.post(DISCOUNTS, body, format="json").status_code == 403
    assert client.patch(price_url(kenya), {"price": "1.00"}, format="json").status_code == 403
    assert client.get(PRICING).status_code == 403


def test_anonymous_gets_401(kenya):
    assert APIClient().get(DISCOUNTS).status_code == 401
    assert APIClient().patch(price_url(kenya), {"price": "1.00"}, format="json").status_code == 401


# --- Cart and checkout -------------------------------------------------------


def test_cart_shows_discounted_price(kenya):
    make_discount([kenya], "0.20", starts=timedelta(days=-1), ends=timedelta(days=3))
    customer = User.objects.create_user(email="buyer@sales.test", password="x")
    cart = Cart.objects.create(user=customer)
    CartItem.objects.create(cart=cart, product=kenya, quantity=2)
    client = APIClient()
    client.force_authenticate(user=customer)

    item = client.get("/api/cart").json()["items"][0]

    assert item["unit_price"] == "416.00"
    assert item["original_price"] == "520.00"
    assert item["total_price"] == "832.00"


def test_checkout_freezes_discounted_price_and_rate(kenya):
    discount = make_discount([kenya], "0.20", starts=timedelta(days=-1), ends=timedelta(days=3))
    customer = User.objects.create_user(email="buyer2@sales.test", password="x")
    cart = Cart.objects.create(user=customer)
    CartItem.objects.create(cart=cart, product=kenya, quantity=1)
    token = PaymentToken.objects.create(user=customer, last4="4242", token="tok-sales")

    order = checkout(customer, "1 Coffee Street", token)
    discount.delete()  # campaign ends later: the order must not change

    item = order.items.get()
    item.refresh_from_db()
    assert item.unit_price == Decimal("416.00")
    assert item.discount_rate == Decimal("0.2000")

def test_discount_sends_one_wishlist_email_per_user(
    sales, beans, kenya, brazil, mailoutbox, monkeypatch,
    django_capture_on_commit_callbacks,
):
    colombia = make_product(beans, "COL", "300.00")
    first = User.objects.create_user(email="first@example.test", password="x")
    second = User.objects.create_user(email="second@example.test", password="x")

    WishlistItem.objects.create(user=first, product=kenya)
    WishlistItem.objects.create(user=first, product=brazil)
    WishlistItem.objects.create(user=second, product=colombia)

    def immediate_thread(*, target, args, daemon):
        return SimpleNamespace(start=lambda: target(*args))

    monkeypatch.setattr("wishlist.discount_notifications.Thread", immediate_thread)

    with django_capture_on_commit_callbacks(execute=True):
        response = sales.post(
            DISCOUNTS,
            {
                "product_ids": [kenya.pk, brazil.pk, colombia.pk],
                "rate": "0.20",
                "ends_at": in_days(7),
            },
            format="json",
        )
        assert response.status_code == 201
        assert not mailoutbox

    assert len(mailoutbox) == 2
    by_recipient = {message.to[0]: message.body for message in mailoutbox}
    assert set(by_recipient) == {first.email, second.email}

    assert f"{kenya.name}: 520.00 TRY → 416.00 TRY" in by_recipient[first.email]
    assert f"{brazil.name}: 400.00 TRY → 320.00 TRY" in by_recipient[first.email]
    assert colombia.name not in by_recipient[first.email]

    assert f"{colombia.name}: 300.00 TRY → 240.00 TRY" in by_recipient[second.email]
    assert kenya.name not in by_recipient[second.email]
    assert brazil.name not in by_recipient[second.email]
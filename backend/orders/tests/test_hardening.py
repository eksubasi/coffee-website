"""KAN-98: database constraints, locked stock paths and idempotent checkout."""

import threading
from decimal import Decimal

import pytest
from django.db import IntegrityError, connection, transaction
from rest_framework.test import APIClient

from accounts.models import User
from cart.models import Cart, CartItem
from catalog.models import Category, Product
from orders.models import IdempotencyKey, Order
from payments.models import PaymentToken
from reviews.models import Rating
from wishlist.models import WishlistItem


def make_product(category, model="H-1", stock=10, price="100.00"):
    return Product.objects.create(
        name=f"Product {model}",
        model=model,
        serial_number=f"SN-{model}",
        description="test",
        quantity_in_stock=stock,
        price=Decimal(price),
        distributor_name="Test Distributor",
        category=category,
    )


@pytest.fixture
def category(db):
    return Category.objects.create(name="Hardening")


@pytest.fixture
def product(category):
    return make_product(category)


def customer_with_cart(email, product, quantity=1):
    user = User.objects.create_user(email=email, password="x")
    cart = Cart.objects.create(user=user)
    CartItem.objects.create(cart=cart, product=product, quantity=quantity)
    token = PaymentToken.objects.create(user=user, last4="4242", token=f"tok-{email}")
    client = APIClient()
    client.force_authenticate(user=user)
    return user, token, client


def post_checkout(client, token, key=None):
    headers = {"HTTP_IDEMPOTENCY_KEY": key} if key is not None else {}
    return client.post(
        "/api/checkout",
        {"payment_token": token.token, "address": "1 Coffee Street"},
        format="json",
        **headers,
    )


# --- Idempotency-Key on checkout ----------------------------------------------


def test_double_submit_with_same_key_creates_one_order(product):
    user, token, client = customer_with_cart("idem@test.com", product, quantity=2)

    first = post_checkout(client, token, key="abc-123")
    # The cart is refilled: without idempotency this would be a second order.
    CartItem.objects.create(cart=user.cart, product=product, quantity=2)
    second = post_checkout(client, token, key="abc-123")

    assert first.status_code == 201
    assert second.status_code == 201
    assert second.json() == first.json()
    assert Order.objects.filter(user=user).count() == 1
    product.refresh_from_db()
    assert product.quantity_in_stock == 8
    assert IdempotencyKey.objects.filter(user=user, key="abc-123").count() == 1


def test_different_keys_are_different_requests(product):
    user, token, client = customer_with_cart("idem2@test.com", product)
    assert post_checkout(client, token, key="one").status_code == 201
    # The cart is empty now, so a new key runs a real (failing) checkout.
    assert post_checkout(client, token, key="two").status_code == 400
    assert Order.objects.filter(user=user).count() == 1


def test_missing_key_keeps_normal_behaviour(product):
    user, token, client = customer_with_cart("idem3@test.com", product)
    assert post_checkout(client, token).status_code == 201
    assert post_checkout(client, token).status_code == 400  # cart empty
    assert IdempotencyKey.objects.count() == 0


def test_failed_checkout_does_not_store_the_key(category):
    sold_out = make_product(category, model="H-0", stock=0)
    user, token, client = customer_with_cart("idem4@test.com", sold_out)
    assert post_checkout(client, token, key="k").status_code == 409
    assert not IdempotencyKey.objects.filter(user=user).exists()


def test_keys_are_scoped_per_user(product):
    _, token_a, client_a = customer_with_cart("a@test.com", product)
    user_b, token_b, client_b = customer_with_cart("b@test.com", product)
    assert post_checkout(client_a, token_a, key="same").status_code == 201
    response = post_checkout(client_b, token_b, key="same")
    assert response.status_code == 201
    assert Order.objects.get(user=user_b).pk == response.json()["id"]


def test_too_long_key_is_rejected(product):
    _, token, client = customer_with_cart("long@test.com", product)
    response = post_checkout(client, token, key="x" * 256)
    assert response.status_code == 400
    assert Order.objects.count() == 0


@pytest.mark.django_db(transaction=True)
def test_parallel_requests_with_same_key_create_one_order():
    category = Category.objects.create(name="Race idem")
    product = make_product(category, model="RACE-IDEM", stock=10)
    user, token, _ = customer_with_cart("race-idem@test.com", product)
    attempts = 5
    start = threading.Barrier(attempts)
    results = []
    lock = threading.Lock()

    def submit():
        client = APIClient()
        client.force_authenticate(user=user)
        start.wait()
        try:
            response = post_checkout(client, token, key="race-key")
            outcome = (response.status_code, response.json().get("id"))
        finally:
            connection.close()
        with lock:
            results.append(outcome)

    threads = [threading.Thread(target=submit) for _ in range(attempts)]
    for t in threads:
        t.start()
    for t in threads:
        t.join(timeout=30)

    assert len(results) == attempts
    assert {status for status, _ in results} == {201}, results
    assert len({order_id for _, order_id in results}) == 1, results
    assert Order.objects.filter(user=user).count() == 1
    product.refresh_from_db()
    assert product.quantity_in_stock == 9


# --- Database constraints -----------------------------------------------------


def assert_integrity_error(fn):
    with pytest.raises(IntegrityError), transaction.atomic():
        fn()


def test_stock_cannot_go_below_zero_in_the_database(product):
    assert_integrity_error(
        lambda: Product.objects.filter(pk=product.pk).update(quantity_in_stock=-1)
    )


def test_price_cannot_be_negative_in_the_database(product):
    assert_integrity_error(
        lambda: Product.objects.filter(pk=product.pk).update(price=Decimal("-0.01"))
    )


@pytest.mark.parametrize("score", [0, 6])
def test_rating_score_must_be_1_to_5(product, score):
    user = User.objects.create_user(email=f"rate{score}@test.com", password="x")
    assert_integrity_error(lambda: Rating.objects.create(user=user, product=product, score=score))


def test_one_rating_per_user_and_product(product):
    user = User.objects.create_user(email="rate@test.com", password="x")
    Rating.objects.create(user=user, product=product, score=4)
    assert_integrity_error(lambda: Rating.objects.create(user=user, product=product, score=5))


def test_one_wishlist_row_per_user_and_product(product):
    user = User.objects.create_user(email="wish@test.com", password="x")
    WishlistItem.objects.create(user=user, product=product)
    assert_integrity_error(lambda: WishlistItem.objects.create(user=user, product=product))


# --- Concurrent stock changes -------------------------------------------------


@pytest.mark.django_db(transaction=True)
def test_parallel_manager_stock_decrements_never_go_below_zero():
    category = Category.objects.create(name="Race stock")
    product = make_product(category, model="RACE-STOCK", stock=5)
    manager = User.objects.create_user(
        email="pm-race@test.com", password="x", role=User.Role.PRODUCT_MANAGER
    )
    attempts = 8
    start = threading.Barrier(attempts)
    results = []
    lock = threading.Lock()

    def decrement():
        client = APIClient()
        client.force_authenticate(user=manager)
        start.wait()
        try:
            response = client.patch(
                f"/api/manage/products/{product.pk}/stock", {"change": -1}, format="json"
            )
            outcome = response.status_code
        finally:
            connection.close()
        with lock:
            results.append(outcome)

    threads = [threading.Thread(target=decrement) for _ in range(attempts)]
    for t in threads:
        t.start()
    for t in threads:
        t.join(timeout=30)

    product.refresh_from_db()
    assert sorted(results) == [200] * 5 + [400] * 3, results
    assert product.quantity_in_stock == 0

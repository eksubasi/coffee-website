"""KAN-92: ten customers check out the last item at the same time.

Runs real threads against the real database (transaction=True), so the
SELECT ... FOR UPDATE in orders/checkout.py is actually exercised.
Exactly one checkout may succeed and stock must never go below zero.
"""

import threading

import pytest
from django.db import connection

from accounts.models import User
from cart.models import Cart, CartItem
from catalog.models import Category, Product
from orders.checkout import CheckoutError, checkout
from orders.models import Order
from payments.cards import card_token
from payments.models import PaymentToken

BUYERS = 10


def _make_buyer(n, product):
    user = User.objects.create_user(email=f"race{n}@example.com", password="x")
    cart = Cart.objects.create(user=user)
    CartItem.objects.create(cart=cart, product=product, quantity=1)
    token = PaymentToken.objects.create(
        user=user, token=card_token("4111111111111111"), last4="1111"
    )
    return user, token


@pytest.mark.django_db(transaction=True)
def test_parallel_checkout_of_last_item_creates_exactly_one_order():
    category = Category.objects.create(name="Race")
    product = Product.objects.create(
        name="Guatemala Antigua",
        model="RACE-1",
        serial_number="RACE-1",
        description="Only one left",
        quantity_in_stock=1,
        price="100.00",
        distributor_name="Race Distribution",
        category=category,
    )
    buyers = [_make_buyer(n, product) for n in range(BUYERS)]

    start = threading.Barrier(BUYERS)
    results = []
    lock = threading.Lock()

    def buy(user, token):
        start.wait()
        try:
            checkout(user, "Race Street 1", token)
            outcome = "ok"
        except CheckoutError:
            outcome = "out_of_stock"
        except Exception as exc:  # any other error is a bug
            outcome = f"error: {exc!r}"
        finally:
            connection.close()
        with lock:
            results.append(outcome)

    threads = [threading.Thread(target=buy, args=b) for b in buyers]
    for t in threads:
        t.start()
    for t in threads:
        t.join(timeout=30)

    product.refresh_from_db()
    assert len(results) == BUYERS
    assert results.count("ok") == 1, results
    assert results.count("out_of_stock") == BUYERS - 1, results
    assert product.quantity_in_stock == 0
    assert Order.objects.filter(items__product=product).count() == 1

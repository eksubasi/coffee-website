"""KAN-73: object-level permission (IDOR) audit tests.

Covers every user-owned object type exposed by the API:

- user A can never read or change user B's object; the answer is 404, not
  403, so ids of other users are not confirmed;
- customers cannot reach manager endpoints (403);
- each manager role cannot reach the other roles' endpoints (403);
- anonymous requests get 401.

The full endpoint inventory is in docs/security-audit.md.
"""

from decimal import Decimal

import pytest
from rest_framework.test import APIClient

from accounts.models import User
from cart.models import Cart, CartItem
from catalog.models import Category, Product
from chat.models import Conversation
from invoices.services import create_invoice
from orders.models import Order, OrderItem, RefundRequest
from payments.models import PaymentToken
from reviews.models import Comment, Rating
from wishlist.models import WishlistItem

pytestmark = pytest.mark.django_db

ROLES = User.Role


def make_user(email, role=ROLES.CUSTOMER):
    return User.objects.create_user(
        email=email, password="x", role=role, full_name=email.split("@")[0]
    )


def client_for(user):
    client = APIClient()
    client.force_authenticate(user=user)
    return client


@pytest.fixture
def product(db):
    category = Category.objects.create(name="IDOR Beans")
    return Product.objects.create(
        name="IDOR Coffee",
        model="IDOR-1",
        serial_number="SN-IDOR-1",
        description="test",
        quantity_in_stock=10,
        price=Decimal("100.00"),
        distributor_name="Test Distributor",
        category=category,
    )


@pytest.fixture
def alice(db):
    return make_user("alice@idor.test")


@pytest.fixture
def bob(db):
    return make_user("bob@idor.test")


@pytest.fixture
def bobs_data(bob, product):
    """Bob owns one of every user-owned object type."""
    token = PaymentToken.objects.create(user=bob, last4="4242", token="bob-paid-token")
    order = Order.objects.create(
        user=bob, address="Bob Street 1", status=Order.Status.DELIVERED, payment_token=token
    )
    item = OrderItem.objects.create(
        order=order, product=product, quantity=2, unit_price=Decimal("100.00")
    )
    refund = RefundRequest.objects.create(
        order_item=item, quantity=1, refund_amount=Decimal("100.00"), reason="bob"
    )
    invoice = create_invoice(order)
    comment = Comment.objects.create(user=bob, product=product, text="bob's comment")
    Rating.objects.create(user=bob, product=product, score=2)
    WishlistItem.objects.create(user=bob, product=product)
    cart = Cart.objects.create(user=bob)
    CartItem.objects.create(cart=cart, product=product, quantity=3)
    conversation = Conversation.objects.create(user=bob)
    return {
        "order": order,
        "item": item,
        "refund": refund,
        "invoice": invoice,
        "comment": comment,
        "conversation": conversation,
    }


# --- user A cannot reach user B's objects (404) --------------------------------


def test_cannot_get_another_customers_order(alice, bobs_data):
    response = client_for(alice).get(f"/api/orders/{bobs_data['order'].pk}")
    assert response.status_code == 404


def test_order_list_contains_only_own_orders(alice, bobs_data):
    response = client_for(alice).get("/api/orders")
    assert response.status_code == 200
    assert response.data["count"] == 0


def test_cannot_cancel_another_customers_order(alice, bobs_data):
    order = bobs_data["order"]
    order.status = Order.Status.PROCESSING
    order.save(update_fields=["status"])

    response = client_for(alice).post(f"/api/orders/{order.pk}/cancel")

    assert response.status_code == 404
    order.refresh_from_db()
    assert order.status == Order.Status.PROCESSING


def test_cannot_request_refund_on_another_customers_order_item(alice, bobs_data):
    order, item = bobs_data["order"], bobs_data["item"]

    response = client_for(alice).post(
        f"/api/orders/{order.pk}/items/{item.pk}/refund", {"quantity": 1}, format="json"
    )

    assert response.status_code == 404
    assert RefundRequest.objects.filter(order_item=item).count() == 1


def test_refund_list_contains_only_own_requests(alice, bobs_data):
    response = client_for(alice).get("/api/refunds")
    assert response.status_code == 200
    assert response.data["count"] == 0


def test_cannot_download_another_customers_invoice(alice, bobs_data):
    response = client_for(alice).get(f"/api/invoices/{bobs_data['invoice'].pk}/pdf")
    # 404 (not 403): the invoice id must not be confirmed to exist.
    assert response.status_code == 404


def test_owner_can_still_download_own_invoice(bob, bobs_data):
    response = client_for(bob).get(f"/api/invoices/{bobs_data['invoice'].pk}/pdf")
    assert response.status_code == 200


def test_cannot_get_ticket_for_another_customers_conversation(alice, bobs_data):
    conversation = bobs_data["conversation"]

    response = client_for(alice).post(f"/api/support/conversations/{conversation.pk}/ticket")

    # 404 (not 403): the conversation id must not be confirmed to exist.
    assert response.status_code == 404


def test_owner_can_still_get_ticket_for_own_conversation(bob, bobs_data):
    conversation = bobs_data["conversation"]
    response = client_for(bob).post(f"/api/support/conversations/{conversation.pk}/ticket")
    assert response.status_code == 200


def test_cannot_delete_another_customers_wishlist_item(alice, bob, product, bobs_data):
    response = client_for(alice).delete(f"/api/wishlist/{product.pk}")

    assert response.status_code == 404
    assert WishlistItem.objects.filter(user=bob, product=product).exists()


def test_wishlist_contains_only_own_items(alice, bobs_data):
    response = client_for(alice).get("/api/wishlist")
    assert response.status_code == 200
    body = response.data["results"] if isinstance(response.data, dict) else response.data
    assert list(body) == []


def test_cart_is_only_own_cart(alice, bobs_data):
    response = client_for(alice).get("/api/cart")
    assert response.status_code == 200
    assert response.data["items"] == []


def test_my_rating_does_not_show_another_customers_rating(alice, product, bobs_data):
    response = client_for(alice).get(f"/api/products/{product.pk}/my-rating/")
    assert response.status_code == 200
    assert response.data["score"] is None


def test_my_comments_do_not_show_another_customers_comments(alice, product, bobs_data):
    response = client_for(alice).get(f"/api/products/{product.pk}/comments/mine/")
    assert response.status_code == 200
    assert list(response.data) == []


def test_checkout_rejects_another_customers_payment_token(alice, bob, product):
    token = PaymentToken.objects.create(user=bob, last4="4242", token="bobs-token")
    cart = Cart.objects.create(user=alice)
    CartItem.objects.create(cart=cart, product=product, quantity=1)

    response = client_for(alice).post(
        "/api/checkout", {"payment_token": token.token, "address": "A"}, format="json"
    )

    assert response.status_code == 400
    assert not Order.objects.filter(user=alice).exists()


# --- role boundaries (403 / 401) ------------------------------------------------


def manager_urls(data):
    """(method, url, body) per role-only endpoint, grouped by the role that owns it."""
    order, refund, comment = data["order"], data["refund"], data["comment"]
    delivery = data["item"].delivery
    conversation = data["conversation"]
    return {
        ROLES.PRODUCT_MANAGER: [
            ("get", "/api/deliveries", None),
            ("patch", f"/api/deliveries/{delivery.pk}/complete", {}),
            ("patch", f"/api/orders/{order.pk}/status", {"status": "delivered"}),
            ("get", "/api/manage/comments/", None),
            ("patch", f"/api/manage/comments/{comment.pk}/approve/", {}),
            ("patch", f"/api/manage/comments/{comment.pk}/reject/", {}),
            ("get", "/api/manage/products", None),
            ("get", "/api/manage/categories", None),
        ],
        ROLES.SALES_MANAGER: [
            ("get", "/api/manage/refunds", None),
            ("get", f"/api/manage/refunds/{refund.pk}", None),
            ("patch", f"/api/manage/refunds/{refund.pk}", {"decision": "reject"}),
            ("get", "/api/manage/pricing", None),
            ("get", "/api/manage/discounts", None),
            ("patch", f"/api/manage/products/{order.items.first().product_id}/price", {"price": "1.00"}),
        ],
        ROLES.SUPPORT_AGENT: [
            ("get", "/api/manage/support/conversations", None),
            ("get", f"/api/support/conversations/{conversation.pk}/context", None),
        ],
    }


def call(client, method, url, body):
    return getattr(client, method)(url, body, format="json") if body is not None else getattr(
        client, method
    )(url)


@pytest.mark.parametrize(
    "caller_role",
    [ROLES.CUSTOMER, ROLES.PRODUCT_MANAGER, ROLES.SALES_MANAGER, ROLES.SUPPORT_AGENT],
)
def test_roles_cannot_reach_other_roles_manager_endpoints(caller_role, bobs_data):
    client = client_for(make_user(f"{caller_role}@idor.test", role=caller_role))
    for owner_role, endpoints in manager_urls(bobs_data).items():
        if owner_role == caller_role:
            continue
        for method, url, body in endpoints:
            response = call(client, method, url, body)
            assert response.status_code == 403, (caller_role, method, url, response.status_code)

    # Nothing was changed by the denied calls.
    bobs_data["refund"].refresh_from_db()
    bobs_data["comment"].refresh_from_db()
    assert bobs_data["refund"].status == RefundRequest.Status.REQUESTED
    assert bobs_data["comment"].status == Comment.Status.PENDING


@pytest.mark.parametrize("role", [ROLES.PRODUCT_MANAGER, ROLES.SALES_MANAGER, ROLES.SUPPORT_AGENT])
def test_managers_cannot_use_customer_object_endpoints(role, bobs_data):
    client = client_for(make_user(f"{role}@idor.test", role=role))
    order, item = bobs_data["order"], bobs_data["item"]
    for method, url, body in [
        ("get", "/api/orders", None),
        ("get", f"/api/orders/{order.pk}", None),
        ("post", f"/api/orders/{order.pk}/cancel", {}),
        ("post", f"/api/orders/{order.pk}/items/{item.pk}/refund", {}),
        ("get", "/api/refunds", None),
        ("get", "/api/cart", None),
        ("get", "/api/wishlist", None),
    ]:
        response = call(client, method, url, body)
        assert response.status_code == 403, (role, method, url, response.status_code)


def test_support_agent_cannot_download_invoices(bobs_data):
    agent = make_user("agent@idor.test", role=ROLES.SUPPORT_AGENT)
    response = client_for(agent).get(f"/api/invoices/{bobs_data['invoice'].pk}/pdf")
    assert response.status_code == 403


def test_anonymous_gets_401_on_every_protected_endpoint(bobs_data):
    client = APIClient()
    order, item = bobs_data["order"], bobs_data["item"]
    customer_endpoints = [
        ("get", "/api/orders", None),
        ("get", f"/api/orders/{order.pk}", None),
        ("post", f"/api/orders/{order.pk}/cancel", {}),
        ("post", f"/api/orders/{order.pk}/items/{item.pk}/refund", {}),
        ("get", "/api/refunds", None),
        ("get", f"/api/invoices/{bobs_data['invoice'].pk}/pdf", None),
        ("get", "/api/cart", None),
        ("get", "/api/wishlist", None),
        ("post", "/api/checkout", {}),
        ("post", "/api/payments/mock", {}),
        ("get", "/api/auth/me", None),
    ]
    manager_endpoints = [e for group in manager_urls(bobs_data).values() for e in group]
    for method, url, body in customer_endpoints + manager_endpoints:
        response = call(client, method, url, body)
        assert response.status_code == 401, (method, url, response.status_code)

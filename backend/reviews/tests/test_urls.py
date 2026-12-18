"""KAN-121: review URLs work with and without the trailing slash.

Before the fix, POST /api/products/{id}/comments (no slash) was redirected by
APPEND_SLASH: a 500 RuntimeError in DEBUG, and in production the comment was
silently not saved because the 301 turns the POST into a GET.
"""

from decimal import Decimal

import pytest
from django.urls import reverse
from rest_framework.test import APIClient

from accounts.models import User
from catalog.models import Category, Product
from orders.models import Order, OrderItem
from reviews.models import Comment, Rating


@pytest.fixture
def product(db):
    category = Category.objects.create(name="Test Beans")
    return Product.objects.create(
        name="Kenya AA",
        model="KEN",
        serial_number="SN-KEN",
        description="test",
        quantity_in_stock=10,
        price=Decimal("590.00"),
        distributor_name="Test Distributor",
        category=category,
    )


@pytest.fixture
def buyer(product):
    user = User.objects.create_user(email="buyer@urls.test", password="x")
    order = Order.objects.create(
        user=user, address="1 Coffee Street", status=Order.Status.DELIVERED
    )
    OrderItem.objects.create(order=order, product=product, quantity=1, unit_price=product.price)
    return user


@pytest.fixture
def manager(db):
    return User.objects.create_user(
        email="pm@urls.test", password="x", role=User.Role.PRODUCT_MANAGER
    )


def client_for(user=None):
    client = APIClient()
    if user is not None:
        client.force_authenticate(user=user)
    return client


@pytest.mark.parametrize("slash", ["", "/"])
def test_post_comment_with_or_without_slash(buyer, product, slash):
    response = client_for(buyer).post(
        f"/api/products/{product.id}/comments{slash}", {"text": "Fruity and bright."}, format="json"
    )

    assert response.status_code == 201
    assert Comment.objects.filter(user=buyer, product=product).count() == 1


@pytest.mark.parametrize("slash", ["", "/"])
def test_put_rating_with_or_without_slash(buyer, product, slash):
    response = client_for(buyer).put(
        f"/api/products/{product.id}/my-rating{slash}", {"score": 5}, format="json"
    )

    assert response.status_code == 201
    assert Rating.objects.get(user=buyer, product=product).score == 5


@pytest.mark.parametrize("slash", ["", "/"])
def test_read_endpoints_with_or_without_slash(buyer, manager, product, slash):
    assert client_for().get(f"/api/products/{product.id}/comments{slash}").status_code == 200
    assert client_for(buyer).get(f"/api/products/{product.id}/my-rating{slash}").status_code == 200
    assert (
        client_for(buyer).get(f"/api/products/{product.id}/comments/mine{slash}").status_code
        == 200
    )
    assert client_for(manager).get(f"/api/manage/comments{slash}").status_code == 200


@pytest.mark.parametrize(
    "decision, new_status",
    [("approve", Comment.Status.APPROVED), ("reject", Comment.Status.REJECTED)],
)
@pytest.mark.parametrize("slash", ["", "/"])
def test_moderation_with_or_without_slash(buyer, manager, product, decision, new_status, slash):
    comment = Comment.objects.create(user=buyer, product=product, text="Nice")

    response = client_for(manager).patch(f"/api/manage/comments/{comment.id}/{decision}{slash}")

    assert response.status_code == 200
    comment.refresh_from_db()
    assert comment.status == new_status


def test_route_names_unchanged_and_reverse_gives_the_api_style(product):
    # Same names as before; reverse() now gives the no-slash form like the rest of the API.
    assert reverse("product-comments", args=[product.id]) == f"/api/products/{product.id}/comments"
    assert reverse("comment-moderation") == "/api/manage/comments"
    assert reverse("comment-approve", args=[1]) == "/api/manage/comments/1/approve"
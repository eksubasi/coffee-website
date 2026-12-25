"""KAN-100: full-text product search, indexes and query counts of list endpoints."""

from decimal import Decimal

import pytest
from django.db import connection
from rest_framework.test import APIClient

from accounts.models import User
from catalog.models import Category, Product
from invoices.services import create_invoice
from orders.models import Order, OrderItem
from payments.models import PaymentToken


@pytest.fixture
def category(db):
    return Category.objects.create(name="Search")


def make_product(category, name, description="Plain description.", price="100.00", popularity=0):
    return Product.objects.create(
        name=name,
        model=f"M-{name}",
        serial_number=f"SN-{name}",
        description=description,
        quantity_in_stock=5,
        price=Decimal(price),
        popularity=popularity,
        distributor_name="Test Distributor",
        category=category,
    )


def names(url):
    response = APIClient().get(url)
    assert response.status_code == 200
    return [product["name"] for product in response.json()["results"]]


# --- Search ---------------------------------------------------------------------


def test_name_match_ranks_above_description_match(category):
    make_product(category, "Aeropress Filter Papers", "Pairs well with an Ethiopian Yirgacheffe.")
    make_product(category, "Ethiopia Yirgacheffe", "Floral and bright.")

    assert names("/api/products/?search=yirgacheffe") == [
        "Ethiopia Yirgacheffe",
        "Aeropress Filter Papers",
    ]


def test_more_matches_rank_higher(category):
    make_product(category, "Colombia Huila", "Notes of caramel.")
    make_product(category, "Caramel Syrup", "Caramel flavoured syrup, real caramel.")

    assert names("/api/products/?search=caramel")[0] == "Caramel Syrup"


def test_word_prefix_and_stemming_match(category):
    make_product(category, "Manual Grinder", "Ceramic burrs.")
    make_product(category, "Kenya AA", "Blackcurrant notes.")

    assert names("/api/products/?search=grind") == ["Manual Grinder"]
    assert names("/api/products/?search=grinders") == ["Manual Grinder"]


def test_every_word_must_match(category):
    make_product(category, "Kenya AA", "Blackcurrant and tomato.")
    make_product(category, "Kenya Peaberry", "Grapefruit.")

    assert names("/api/products/?search=kenya blackcurrant") == ["Kenya AA"]


def test_substring_inside_a_word_still_matches(category):
    # KAN-25 contract: "contains" search. "currant" is not a word prefix of
    # "blackcurrant", the substring fallback keeps finding it.
    make_product(category, "Kenya AA", "Blackcurrant notes.")
    assert names("/api/products/?search=currant") == ["Kenya AA"]


def test_explicit_ordering_wins_over_rank(category):
    make_product(category, "Brazil Santos", "Brazil Brazil Brazil.", price="300.00")
    make_product(category, "Cheap Blend", "Contains brazil beans.", price="50.00")

    assert names("/api/products/?search=brazil&ordering=price") == [
        "Cheap Blend",
        "Brazil Santos",
    ]
    assert names("/api/products/?search=brazil&ordering=-price") == [
        "Brazil Santos",
        "Cheap Blend",
    ]


def test_popularity_ordering_with_search(category):
    make_product(category, "Kenya AA", popularity=1)
    make_product(category, "Kenya Peaberry", popularity=9)

    assert names("/api/products/?search=kenya&ordering=-popularity") == [
        "Kenya Peaberry",
        "Kenya AA",
    ]


@pytest.mark.parametrize("term", ["kenya & | ! :*", "'", "()", "&&&", "the"])
def test_tsquery_operators_in_input_do_not_break_search(category, term):
    make_product(category, "Kenya AA")
    response = APIClient().get("/api/products/", {"search": term})
    assert response.status_code == 200


def test_empty_search_returns_everything_in_default_order(category):
    make_product(category, "B Product")
    make_product(category, "A Product")
    assert names("/api/products/?search=") == ["A Product", "B Product"]


def test_search_vector_follows_name_changes(category):
    product = make_product(category, "Old Name")
    product.name = "Sumatra Mandheling"
    product.save()
    assert names("/api/products/?search=mandheling") == ["Sumatra Mandheling"]


# --- Indexes ------------------------------------------------------------------


@pytest.mark.parametrize(
    "table, index",
    [
        ("catalog_product", "product_search_vector_gin"),
        ("catalog_product", "product_price_idx"),
        ("catalog_product", "product_popularity_idx"),
        ("orders_order", "order_user_created_idx"),
        ("orders_order", "order_created_at_idx"),
    ],
)
def test_index_exists(db, table, index):
    with connection.cursor() as cursor:
        constraints = connection.introspection.get_constraints(cursor, table)
    assert constraints[index]["index"]


@pytest.mark.parametrize("table, column", [("catalog_product", "category_id"), ("orders_order", "user_id")])
def test_foreign_keys_are_indexed(db, table, column):
    with connection.cursor() as cursor:
        constraints = connection.introspection.get_constraints(cursor, table)
    assert any(c["index"] and c["columns"] == [column] for c in constraints.values())


# --- Query counts: must not grow with the number of rows ------------------------


@pytest.mark.parametrize("count", [1, 10])
def test_product_list_query_count(category, count, django_assert_num_queries):
    for n in range(count):
        make_product(category, f"Product {n}")
    client = APIClient()
    # count + page
    with django_assert_num_queries(2):
        assert client.get("/api/products/").status_code == 200
    with django_assert_num_queries(2):
        assert client.get("/api/products/?search=product&ordering=price").status_code == 200


@pytest.fixture
def customer_with_orders(category):
    def make(count):
        user = User.objects.create_user(email=f"orders{count}@search.test", password="x")
        token = PaymentToken.objects.create(user=user, last4="4242", token=f"tok-{count}")
        first = make_product(category, f"First {count}")
        for n in range(count):
            order = Order.objects.create(user=user, address="1 Coffee Street", payment_token=token)
            OrderItem.objects.create(order=order, product=first, quantity=1, unit_price=Decimal("10"))
            OrderItem.objects.create(
                order=order,
                product=make_product(category, f"Item {count}-{n}"),
                quantity=2,
                unit_price=Decimal("20"),
            )
            create_invoice(order)
        client = APIClient()
        client.force_authenticate(user=user)
        return user, client

    return make


@pytest.mark.parametrize("count", [1, 6])
def test_order_list_query_count(customer_with_orders, count, django_assert_num_queries):
    _, client = customer_with_orders(count)
    # count, orders + invoice, items, products, refund requests
    with django_assert_num_queries(5):
        response = client.get("/api/orders")
    assert response.status_code == 200
    assert response.json()["count"] == count


def test_order_detail_query_count(customer_with_orders, django_assert_num_queries):
    user, client = customer_with_orders(1)
    order = Order.objects.get(user=user)
    # order + invoice, items, products, refund requests
    with django_assert_num_queries(4):
        response = client.get(f"/api/orders/{order.pk}")
    assert response.status_code == 200
    assert len(response.json()["items"]) == 2

"""KAN-79 (Req 12): revenue and profit/loss report."""

from datetime import datetime, timezone as dt_timezone
from decimal import Decimal

import pytest
from rest_framework.test import APIClient

from accounts.models import User
from audit.models import AuditLog
from catalog.models import Category, Product
from orders.models import Order, OrderItem, RefundRequest
from reports import views
from core.testing import details_of

pytestmark = pytest.mark.django_db

URL = "/api/manage/reports/revenue"
NOVEMBER = {"from": "2026-11-01", "to": "2026-11-30"}
ROLES = User.Role


def utc(month, day, hour=12, minute=0, second=0):
    return datetime(2026, month, day, hour, minute, second, tzinfo=dt_timezone.utc)


def client_as(role):
    user = User.objects.create_user(email=f"{role}@kan79.test", password="x", role=role)
    client = APIClient()
    client.force_authenticate(user=user)
    client.user = user
    return client


@pytest.fixture
def sales():
    return client_as(ROLES.SALES_MANAGER)


@pytest.fixture
def customer():
    return User.objects.create_user(email="buyer@kan79.test", password="x")


@pytest.fixture
def products():
    category = Category.objects.create(name="Report Beans")

    def make(model, price, cost):
        return Product.objects.create(
            name=f"Product {model}", model=model, serial_number=f"SN-{model}",
            description="test", quantity_in_stock=50, price=Decimal(price),
            cost=None if cost is None else Decimal(cost),
            distributor_name="Test Distributor", category=category,
        )

    return {"a": make("A", "100.00", "60.00"), "b": make("B", "200.00", None)}


def place(customer, created_at, lines, status=Order.Status.PROCESSING):
    """lines: [(product, quantity, unit_price)]. created_at is auto_now_add, so set it after."""
    order = Order.objects.create(user=customer, address="1 Report Street", status=status)
    for product, quantity, unit_price in lines:
        OrderItem.objects.create(
            order=order, product=product, quantity=quantity, unit_price=Decimal(unit_price)
        )
    Order.objects.filter(pk=order.pk).update(created_at=created_at)
    return order


def refund(order, product, quantity, amount, decided_at, status=RefundRequest.Status.APPROVED):
    return RefundRequest.objects.create(
        order_item=order.items.get(product=product), quantity=quantity,
        refund_amount=Decimal(amount), status=status, decided_at=decided_at,
    )


@pytest.fixture
def november(customer, products):
    """
    Known numbers for 2026-11-01 .. 2026-11-30 (UTC):

    first   Nov 3   2 x A at 100 (cost 60) + 1 x B at 180 (no cost -> 90)
                    sales 380, cost 120 + 90 = 210
    second  Nov 10  1 x B at 200, last second of the day
                    sales 200, cost 100
    refund  Nov 12  1 x A of "first" approved: 100
    -> sales 580, refunds 100, revenue 480, cost 310, profit 170, 2 orders

    Not counted: a cancelled order, orders just outside the range, a pending
    and a rejected refund.
    """
    a, b = products["a"], products["b"]
    first = place(customer, utc(11, 3, 10), [(a, 2, "100.00"), (b, 1, "180.00")])
    second = place(customer, utc(11, 10, 23, 59, 59), [(b, 1, "200.00")])
    place(customer, utc(11, 5), [(a, 5, "100.00")], status=Order.Status.CANCELLED)
    before = place(customer, datetime(2026, 10, 31, 23, 59, 59, tzinfo=dt_timezone.utc), [(a, 1, "100.00")])
    after = place(customer, utc(12, 1, 0, 0, 0), [(a, 1, "100.00")])
    refund(first, a, 1, "100.00", utc(11, 12))
    refund(first, b, 1, "180.00", None, status=RefundRequest.Status.REQUESTED)
    refund(second, b, 1, "200.00", utc(11, 13), status=RefundRequest.Status.REJECTED)
    return {"first": first, "second": second, "before": before, "after": after}


def totals(response):
    assert response.status_code == 200, response.data
    return response.data["totals"]


# --- figures ---------------------------------------------------------------------


def test_known_numbers_give_exact_totals(sales, november):
    assert totals(sales.get(URL, {**NOVEMBER, "bucket": "month"})) == {
        "order_count": 2,
        "revenue": "480.00",
        "refund_total": "100.00",
        "cost": "310.00",
        "profit": "170.00",
    }


def test_daily_buckets_put_each_figure_on_its_day(sales, november):
    response = sales.get(URL, {**NOVEMBER, "bucket": "day"})

    rows = {row["start"]: row for row in response.data["buckets"]}
    assert len(rows) == 30
    assert rows["2026-11-03"] == {
        "start": "2026-11-03", "end": "2026-11-03", "order_count": 1,
        "revenue": "380.00", "refund_total": "0.00", "cost": "210.00", "profit": "170.00",
    }
    assert rows["2026-11-10"]["revenue"] == "200.00"
    # The refund day shows the money going back: negative revenue, a loss.
    assert rows["2026-11-12"]["revenue"] == "-100.00"
    assert rows["2026-11-12"]["profit"] == "-100.00"
    assert rows["2026-11-05"]["order_count"] == 0  # the cancelled order
    assert rows["2026-11-20"]["revenue"] == "0.00"  # empty days are zero-filled


def test_approved_refund_reduces_revenue(sales, november):
    before = totals(sales.get(URL, NOVEMBER))
    refund(november["second"], Product.objects.get(model="B"), 1, "200.00", utc(11, 20))

    after = totals(sales.get(URL, NOVEMBER))

    assert Decimal(before["revenue"]) - Decimal(after["revenue"]) == Decimal("200.00")
    assert after["refund_total"] == "300.00"
    assert after["cost"] == before["cost"]


def test_null_cost_uses_half_of_the_purchase_time_price(sales, customer, products):
    # Bought at a discount: 99.99 instead of 200 -> cost 50.00 per unit (49.995 rounded).
    place(customer, utc(11, 4), [(products["b"], 3, "99.99")])

    result = totals(sales.get(URL, NOVEMBER))

    assert result["cost"] == "150.00"
    assert result["revenue"] == "299.97"
    assert result["profit"] == "149.97"


def test_cancelled_orders_are_excluded(sales, customer, products):
    place(customer, utc(11, 4), [(products["a"], 1, "100.00")], status=Order.Status.CANCELLED)

    assert totals(sales.get(URL, NOVEMBER)) == {
        "order_count": 0, "revenue": "0.00", "refund_total": "0.00",
        "cost": "0.00", "profit": "0.00",
    }


def test_refunded_orders_count_as_sales_and_their_refunds_are_subtracted(sales, customer, products):
    order = place(customer, utc(11, 4), [(products["a"], 1, "100.00")], status=Order.Status.REFUNDED)
    refund(order, products["a"], 1, "100.00", utc(11, 6))

    result = totals(sales.get(URL, NOVEMBER))

    assert result["order_count"] == 1
    assert result["revenue"] == "0.00"
    assert result["profit"] == "-60.00"  # the cost is not taken back (see the PR notes)


def test_range_includes_first_and_last_second(sales, november):
    first_day = totals(sales.get(URL, {"from": "2026-10-31", "to": "2026-10-31"}))
    last_day = totals(sales.get(URL, {"from": "2026-12-01", "to": "2026-12-01"}))
    tenth = totals(sales.get(URL, {"from": "2026-11-10", "to": "2026-11-10"}))
    eleventh = totals(sales.get(URL, {"from": "2026-11-11", "to": "2026-11-11"}))

    assert first_day["order_count"] == 1 and first_day["revenue"] == "100.00"
    assert last_day["order_count"] == 1 and last_day["revenue"] == "100.00"
    assert tenth["order_count"] == 1  # 23:59:59 stays on its own day
    assert eleventh["order_count"] == 0


def test_week_buckets_start_on_monday_and_are_clipped_to_the_range(sales, november):
    response = sales.get(URL, {**NOVEMBER, "bucket": "week"})

    rows = response.data["buckets"]
    assert [(row["start"], row["end"]) for row in rows] == [
        ("2026-11-01", "2026-11-01"),  # Sunday: the week of Mon Oct 26, clipped
        ("2026-11-02", "2026-11-08"),
        ("2026-11-09", "2026-11-15"),
        ("2026-11-16", "2026-11-22"),
        ("2026-11-23", "2026-11-29"),
        ("2026-11-30", "2026-11-30"),  # Monday: clipped at the end
    ]
    assert rows[1]["revenue"] == "380.00"
    assert rows[2]["revenue"] == "100.00"  # 200 sold - 100 refunded
    assert rows[2]["refund_total"] == "100.00"
    assert [row["order_count"] for row in rows] == [0, 1, 1, 0, 0, 0]


def test_month_buckets(sales, november):
    response = sales.get(URL, {"from": "2026-10-15", "to": "2026-12-05", "bucket": "month"})

    rows = response.data["buckets"]
    assert [(row["start"], row["end"], row["revenue"]) for row in rows] == [
        ("2026-10-15", "2026-10-31", "100.00"),
        ("2026-11-01", "2026-11-30", "480.00"),
        ("2026-12-01", "2026-12-05", "100.00"),
    ]
    assert response.data["totals"]["order_count"] == 4
    assert response.data["totals"]["revenue"] == "680.00"


def test_month_bucket_wraps_december_to_january(sales):
    rows = sales.get(URL, {"from": "2026-12-20", "to": "2027-01-10", "bucket": "month"}).data["buckets"]

    assert [(row["start"], row["end"]) for row in rows] == [
        ("2026-12-20", "2026-12-31"),
        ("2027-01-01", "2027-01-10"),
    ]


def test_bucket_defaults_to_day(sales):
    response = sales.get(URL, {"from": "2026-11-01", "to": "2026-11-03"})

    assert response.data["bucket"] == "day"
    assert len(response.data["buckets"]) == 3


def test_report_uses_a_fixed_number_of_queries(sales, november, django_assert_max_num_queries):
    # Grouped in the database: the query count does not grow with orders or buckets.
    with django_assert_max_num_queries(6):
        sales.get(URL, {**NOVEMBER, "bucket": "day"})


# --- validation and access -----------------------------------------------------


@pytest.mark.parametrize(
    "params, field",
    [
        ({}, "from"),
        ({"from": "2026-11-01"}, "to"),
        ({"from": "2026-11-31", "to": "2026-12-01"}, "from"),
        ({"from": "01.11.2026", "to": "2026-11-30"}, "from"),
        ({"from": "2026-11-30", "to": "2026-11-01"}, "from"),
        ({**NOVEMBER, "bucket": "year"}, "bucket"),
        ({"from": "2025-01-01", "to": "2026-12-31", "bucket": "day"}, "bucket"),
    ],
)
def test_bad_params_return_400(sales, params, field):
    response = sales.get(URL, params)

    assert response.status_code == 400
    assert field in details_of(response)
    assert not AuditLog.objects.exists()


def test_long_range_is_fine_with_larger_buckets(sales):
    response = sales.get(URL, {"from": "2025-01-01", "to": "2026-12-31", "bucket": "month"})

    assert response.status_code == 200
    assert len(response.data["buckets"]) == 24
    assert views.MAX_BUCKETS == 366


@pytest.mark.parametrize("role", [ROLES.CUSTOMER, ROLES.PRODUCT_MANAGER, ROLES.SUPPORT_AGENT])
def test_other_roles_get_403(role):
    assert client_as(role).get(URL, NOVEMBER).status_code == 403


def test_anonymous_gets_401():
    assert APIClient().get(URL, NOVEMBER).status_code == 401


def test_report_is_audit_logged(sales, november):
    sales.get(URL, {**NOVEMBER, "bucket": "week"})

    entry = AuditLog.objects.get()
    assert entry.action == "report.revenue"
    assert entry.actor == sales.user
    assert entry.after["from"] == "2026-11-01"
    assert entry.after["bucket"] == "week"
    assert entry.after["totals"]["profit"] == "170.00"

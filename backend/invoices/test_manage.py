"""KAN-78: manager invoice listing by date range and bulk PDF export."""

from datetime import datetime, timezone as dt_timezone
from decimal import Decimal
from io import BytesIO

import pytest
from pypdf import PdfReader
from rest_framework.test import APIClient

from accounts.models import User
from audit.models import AuditLog
from invoices import manage_views
from invoices.models import Invoice
from orders.models import Order
from core.testing import details_of, message_of

pytestmark = pytest.mark.django_db

LIST = "/api/manage/invoices"
EXPORT = "/api/manage/invoices/export.pdf"
ROLES = User.Role


def client_as(role):
    user = User.objects.create_user(email=f"{role}@kan78.test", password="x", role=role)
    client = APIClient()
    client.force_authenticate(user=user)
    client.user = user
    return client


@pytest.fixture
def customer():
    return User.objects.create_user(email="buyer@kan78.test", password="x", full_name="Ayşe Kaya")


def at(day, hour=12, minute=0, second=0):
    return datetime(2026, 11, day, hour, minute, second, tzinfo=dt_timezone.utc)


def make_invoice(customer, issued_at, total="100.00"):
    order = Order.objects.create(user=customer, address="Somewhere 1")
    return Invoice.objects.create(
        order=order,
        issued_at=issued_at,
        customer_name=customer.full_name,
        customer_email=customer.email,
        billing_address="Somewhere 1",
        line_items=[
            {"name": "Türk Kahvesi", "model": "TK-1", "quantity": 1,
             "unit_price": total, "line_total": total},
        ],
        total=Decimal(total),
    )


@pytest.fixture
def november(customer):
    """Invoices on Oct 31 23:59:59, Nov 1 00:00, Nov 15, Nov 30 23:59:59 and Dec 1 00:00 (UTC)."""
    return {
        "before": make_invoice(customer, datetime(2026, 10, 31, 23, 59, 59, tzinfo=dt_timezone.utc)),
        "first": make_invoice(customer, at(1, 0, 0, 0)),
        "middle": make_invoice(customer, at(15), total="250.50"),
        "last": make_invoice(customer, at(30, 23, 59, 59)),
        "after": make_invoice(customer, datetime(2026, 12, 1, 0, 0, 0, tzinfo=dt_timezone.utc)),
    }


NOVEMBER = {"from": "2026-11-01", "to": "2026-11-30"}


# --- listing --------------------------------------------------------------------


def test_range_includes_both_end_days(november):
    response = client_as(ROLES.SALES_MANAGER).get(LIST, NOVEMBER)

    assert response.status_code == 200
    ids = [row["id"] for row in response.data["results"]]
    assert ids == [november["last"].pk, november["middle"].pk, november["first"].pk]
    assert response.data["count"] == 3


def test_list_row_fields(november):
    response = client_as(ROLES.SALES_MANAGER).get(LIST, {"from": "2026-11-15", "to": "2026-11-15"})

    (row,) = response.data["results"]
    invoice = november["middle"]
    assert row == {
        "id": invoice.pk,
        "number": invoice.number,
        "customer_name": "Ayşe Kaya",
        "customer_email": "buyer@kan78.test",
        "total": "250.50",
        "currency": "TRY",
        "issued_at": "2026-11-15T12:00:00Z",
        "order_id": invoice.order_id,
    }


def test_empty_range_returns_empty_list(november):
    response = client_as(ROLES.SALES_MANAGER).get(LIST, {"from": "2026-11-02", "to": "2026-11-14"})

    assert response.status_code == 200
    assert response.data["count"] == 0 and response.data["results"] == []


def test_list_is_paginated(customer):
    for day in range(1, 27):
        make_invoice(customer, at(day))

    page = client_as(ROLES.SALES_MANAGER).get(LIST, NOVEMBER).data

    assert page["count"] == 26 and len(page["results"]) == 24 and page["next"]


@pytest.mark.parametrize("url", [LIST, EXPORT])
@pytest.mark.parametrize(
    "params, field",
    [
        ({}, "from"),
        ({"from": "2026-11-01"}, "to"),
        ({"to": "2026-11-30"}, "from"),
        ({"from": "2026-11-31", "to": "2026-12-01"}, "from"),
        ({"from": "01.11.2026", "to": "2026-11-30"}, "from"),
        ({"from": "2026-11-01", "to": "yesterday"}, "to"),
        ({"from": "2026-11-30", "to": "2026-11-01"}, "from"),
    ],
)
def test_bad_or_missing_dates_return_400(url, params, field):
    response = client_as(ROLES.SALES_MANAGER).get(url, params)

    assert response.status_code == 400
    assert field in details_of(response)


# --- permissions ----------------------------------------------------------------


@pytest.mark.parametrize("url", [LIST, EXPORT])
@pytest.mark.parametrize("role", [ROLES.CUSTOMER, ROLES.SUPPORT_AGENT])
def test_customer_and_support_agent_get_403(url, role, november):
    assert client_as(role).get(url, NOVEMBER).status_code == 403


@pytest.mark.parametrize("url", [LIST, EXPORT])
def test_anonymous_gets_401(url):
    assert APIClient().get(url, NOVEMBER).status_code == 401


@pytest.mark.parametrize("url", [LIST, EXPORT])
def test_product_manager_may_read_like_the_single_invoice_pdf(url, november):
    # The existing single-invoice PDF view already grants product managers.
    assert client_as(ROLES.PRODUCT_MANAGER).get(url, NOVEMBER).status_code == 200


# --- export ---------------------------------------------------------------------


def test_export_merges_one_page_per_invoice_oldest_first(november):
    response = client_as(ROLES.SALES_MANAGER).get(EXPORT, NOVEMBER)

    assert response.status_code == 200
    assert response["Content-Type"] == "application/pdf"
    assert response["Content-Disposition"] == (
        'attachment; filename="invoices_2026-11-01_2026-11-30.pdf"'
    )
    reader = PdfReader(BytesIO(response.content))
    assert len(reader.pages) == 3
    numbers = [november[key].number for key in ("first", "middle", "last")]
    for page, number in zip(reader.pages, numbers):
        assert number in page.extract_text()


def test_export_of_empty_range_returns_400_without_audit_entry(november):
    response = client_as(ROLES.SALES_MANAGER).get(EXPORT, {"from": "2026-11-02", "to": "2026-11-03"})

    assert response.status_code == 400
    assert message_of(response) == "No invoices in this range."
    assert not AuditLog.objects.exists()


def test_export_cap_is_500(customer):
    assert manage_views.MAX_EXPORT == 500
    orders = Order.objects.bulk_create(
        [Order(user=customer, address="A") for _ in range(501)]
    )
    Invoice.objects.bulk_create(
        [
            Invoice(
                order=order, issued_at=at(10), customer_name="A", customer_email="a@a.test",
                billing_address="A", line_items=[], total=Decimal("1.00"),
            )
            for order in orders
        ]
    )
    manager = client_as(ROLES.SALES_MANAGER)

    response = manager.get(EXPORT, NOVEMBER)

    assert response.status_code == 400
    assert "at most 500" in message_of(response)
    assert not AuditLog.objects.filter(action="invoice.export").exists()


def test_export_at_the_cap_is_allowed(customer, monkeypatch):
    monkeypatch.setattr(manage_views, "MAX_EXPORT", 2)
    make_invoice(customer, at(5))
    make_invoice(customer, at(6))
    manager = client_as(ROLES.SALES_MANAGER)

    assert manager.get(EXPORT, NOVEMBER).status_code == 200
    make_invoice(customer, at(7))
    assert manager.get(EXPORT, NOVEMBER).status_code == 400


def test_export_writes_an_audit_entry(november):
    manager = client_as(ROLES.SALES_MANAGER)

    manager.get(EXPORT, NOVEMBER)

    entry = AuditLog.objects.get(action="invoice.export")
    assert entry.actor == manager.user
    assert entry.target_type == "invoices.invoice"
    assert entry.after == {
        "from": "2026-11-01",
        "to": "2026-11-30",
        "count": 3,
        "invoice_ids": [november[key].pk for key in ("first", "middle", "last")],
    }


def test_listing_is_not_audited(november):
    client_as(ROLES.SALES_MANAGER).get(LIST, NOVEMBER)
    assert not AuditLog.objects.exists()


def test_single_invoice_pdf_is_unchanged(november):
    invoice = november["middle"]
    response = client_as(ROLES.SALES_MANAGER).get(f"/api/invoices/{invoice.pk}/pdf")

    assert response.status_code == 200
    assert response["Content-Disposition"] == f'attachment; filename="{invoice.number}.pdf"'
    assert len(PdfReader(BytesIO(response.content)).pages) == 1

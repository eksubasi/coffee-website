"""KAN-91 (S4 tests): every manager endpoint x every role.

The endpoint list is generated from the URL conf, not written by hand: every
route under ``api/manage/`` plus the manager routes that live elsewhere
(``STAFF_ROUTES_OUTSIDE_MANAGE``). For each route and each HTTP method its
view handles, every role and an anonymous client are called:

- anonymous -> 401
- a role not in ``EXPECTED`` -> 403
- an allowed role -> not 401/403 and no server error (404/400 are fine: the
  calls use an id that does not exist and an empty body, so nothing changes)

``EXPECTED`` mirrors docs/role-matrix.md. A new manager endpoint fails
``test_every_manager_route_is_in_the_matrix`` until it is added here and to
the doc, so the matrix cannot silently fall behind the code.
"""

from pathlib import Path

import pytest
from django.urls import get_resolver, reverse
from django.urls.resolvers import URLPattern, URLResolver
from rest_framework.test import APIClient

from accounts.models import User

ROLES = User.Role
SALES, PRODUCT, SUPPORT = ROLES.SALES_MANAGER, ROLES.PRODUCT_MANAGER, ROLES.SUPPORT_AGENT
CALLERS = [None, *ROLES.values]  # None = anonymous

# URL name -> (roles allowed, path as written in docs/role-matrix.md)
EXPECTED = {
    "delivery-list": ({PRODUCT}, "/api/deliveries"),
    "delivery-complete": ({PRODUCT}, "/api/deliveries/{id}/complete"),
    "order-status": ({PRODUCT}, "/api/orders/{id}/status"),
    "manage-product-list": ({PRODUCT}, "/api/manage/products"),
    "manage-product-detail": ({PRODUCT}, "/api/manage/products/{id}"),
    "manage-product-stock": ({PRODUCT}, "/api/manage/products/{id}/stock"),
    "manage-category-list": ({PRODUCT}, "/api/manage/categories"),
    "manage-category-detail": ({PRODUCT}, "/api/manage/categories/{id}"),
    "comment-moderation": ({PRODUCT}, "/api/manage/comments/"),
    "comment-approve": ({PRODUCT}, "/api/manage/comments/{id}/approve/"),
    "comment-reject": ({PRODUCT}, "/api/manage/comments/{id}/reject/"),
    "manage-product-price": ({SALES}, "/api/manage/products/{id}/price"),
    "manage-pricing-list": ({SALES}, "/api/manage/pricing"),
    "manage-discount-list": ({SALES}, "/api/manage/discounts"),
    "manage-discount-detail": ({SALES}, "/api/manage/discounts/{id}"),
    "manage-refund-list": ({SALES}, "/api/manage/refunds"),
    "manage-refund-detail": ({SALES}, "/api/manage/refunds/{id}"),
    "manage-report-revenue": ({SALES}, "/api/manage/reports/revenue"),
    "manage-invoice-list": ({SALES, PRODUCT}, "/api/manage/invoices"),
    "manage-invoice-export": ({SALES, PRODUCT}, "/api/manage/invoices/export.pdf"),
    "audit-log": ({SALES, PRODUCT}, "/api/manage/audit-log"),
    "support-agent-conversations": ({SUPPORT}, "/api/manage/support/conversations"),
    "support-conversation-action": ({SUPPORT}, "/api/manage/support/conversations/{id}/{action}",),
    "support-queue-ticket": ({SUPPORT}, "/api/manage/support/queue/ticket",),
    "support-conversation-context": ({SUPPORT}, "/api/support/conversations/{id}/context"),
}

STAFF_ROUTES_OUTSIDE_MANAGE = {
    "delivery-list", "delivery-complete", "order-status", "support-conversation-context",
}

ROLE_MATRIX_DOC = Path(__file__).resolve().parents[2] / "docs" / "role-matrix.md"
MISSING_PK = 987654
MISSING_UUID = "00000000-0000-0000-0000-000000000000"


def _walk(patterns, prefix=""):
    for pattern in patterns:
        if isinstance(pattern, URLResolver):
            yield from _walk(pattern.url_patterns, prefix + str(pattern.pattern))
        elif isinstance(pattern, URLPattern):
            yield prefix + str(pattern.pattern), pattern


def _methods(callback):
    actions = getattr(callback, "actions", None)
    if actions:  # viewset route: only the mapped methods exist
        return sorted(actions)
    view = callback.view_class
    return sorted(
        m for m in view.http_method_names if m not in ("options", "head") and hasattr(view, m)
    )


def manager_routes():
    """{url name: (route, [methods])} for every manager route in the URL conf."""
    routes = {}
    for route, pattern in _walk(get_resolver().url_patterns):
        plain = route.replace("^", "")
        if "(?P<format>" in route or "<drf_format_suffix" in route:
            continue  # DRF's ".json" duplicates of the same view
        if plain.startswith("api/manage/") or pattern.name in STAFF_ROUTES_OUTSIDE_MANAGE:
            routes[pattern.name] = (route, _methods(pattern.callback))
    return routes


ROUTES = manager_routes()
CASES = [
    (name, method, caller)
    for name, (_, methods) in sorted(ROUTES.items())
    for method in methods
    for caller in CALLERS
]


def url_for(name):
    route = ROUTES[name][0]
    if name == "support-conversation-action":
        return reverse(name, kwargs={"pk": MISSING_UUID, "action": "claim"})
    if "<uuid:pk>" in route:
        return reverse(name, kwargs={"pk": MISSING_UUID})
    if "pk" in route:
        return reverse(name, kwargs={"pk": MISSING_PK})
    return reverse(name)


def client_for(role):
    client = APIClient()
    if role is not None:
        client.force_authenticate(
            User.objects.create_user(email=f"{role}@matrix.test", password="x", role=role)
        )
    return client


def test_every_manager_route_is_in_the_matrix():
    assert set(ROUTES) == set(EXPECTED)


def test_matrix_covers_at_least_one_method_per_route():
    assert all(methods for _, methods in ROUTES.values())
    assert len(CASES) >= len(EXPECTED) * len(CALLERS)


def test_every_manager_endpoint_is_listed_in_the_role_matrix_doc():
    doc = ROLE_MATRIX_DOC.read_text(encoding="utf-8")
    missing = [path for _, path in EXPECTED.values() if path not in doc]
    assert missing == []


@pytest.mark.django_db
@pytest.mark.parametrize(
    "name, method, caller", CASES, ids=[f"{n}-{m}-{c or 'anonymous'}" for n, m, c in CASES]
)
def test_role_matrix(name, method, caller):
    allowed, _ = EXPECTED[name]
    response = getattr(client_for(caller), method)(url_for(name), {}, format="json")

    if caller is None:
        assert response.status_code == 401
    elif caller in allowed:
        assert response.status_code not in (401, 403), response.status_code
        assert response.status_code < 500
    else:
        assert response.status_code == 403

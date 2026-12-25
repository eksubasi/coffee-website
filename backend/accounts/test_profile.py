"""Profile page API (KAN-64): update the home address, change the password while logged in."""

import pytest
from django.conf import settings
from django.contrib.auth import get_user_model
from django.urls import reverse
from rest_framework.test import APIClient
from core.testing import details_of

User = get_user_model()

COOKIE = settings.AUTH_REFRESH_COOKIE["key"]
PASSWORD = "Roast-and-Brew-2026"
NEW_PASSWORD = "Pour-Over-Morning-77"

pytestmark = pytest.mark.django_db


@pytest.fixture
def customer():
    return User.objects.create_user(
        email="ada@brewnook.dev",
        password=PASSWORD,
        full_name="Ada Brew",
        tax_id="12345678901",
        home_address="1 Old Street, Istanbul",
    )


@pytest.fixture
def logged_in(customer):
    """A client logged in through the real login endpoint, so it holds a refresh cookie."""
    client = APIClient()
    response = client.post(
        reverse("auth-login"), {"email": customer.email, "password": PASSWORD}, format="json"
    )
    client.credentials(HTTP_AUTHORIZATION=f"Bearer {response.json()['access']}")
    return client


# --- home address -----------------------------------------------------------------------------


def test_customer_updates_home_address(logged_in, customer):
    response = logged_in.patch(
        reverse("auth-me"), {"home_address": "  22 New Road, Kadıköy, Istanbul  "}, format="json"
    )

    assert response.status_code == 200
    assert response.json()["home_address"] == "22 New Road, Kadıköy, Istanbul"
    customer.refresh_from_db()
    assert customer.home_address == "22 New Road, Kadıköy, Istanbul"


def test_profile_update_cannot_change_identity_fields(logged_in, customer):
    response = logged_in.patch(
        reverse("auth-me"),
        {
            "home_address": "22 New Road",
            "email": "other@brewnook.dev",
            "full_name": "Someone Else",
            "tax_id": "99999999999",
            "role": "sales_manager",
        },
        format="json",
    )

    assert response.status_code == 200
    customer.refresh_from_db()
    assert customer.email == "ada@brewnook.dev"
    assert customer.full_name == "Ada Brew"
    assert customer.tax_id == "12345678901"
    assert customer.role == User.Role.CUSTOMER


def test_empty_home_address_is_rejected(logged_in, customer):
    response = logged_in.patch(reverse("auth-me"), {"home_address": "   "}, format="json")

    assert response.status_code == 400
    assert "home_address" in details_of(response)
    customer.refresh_from_db()
    assert customer.home_address == "1 Old Street, Istanbul"


def test_anonymous_cannot_update_profile():
    response = APIClient().patch(reverse("auth-me"), {"home_address": "x"}, format="json")

    assert response.status_code == 401


# --- change password ----------------------------------------------------------------------------


def change(client, current=PASSWORD, new=NEW_PASSWORD):
    return client.post(
        reverse("auth-change-password"),
        {"current_password": current, "new_password": new},
        format="json",
    )


def test_change_password_works_and_keeps_this_session(logged_in, customer):
    response = change(logged_in)

    assert response.status_code == 200
    assert response.json()["access"]
    assert COOKIE in response.cookies  # fresh refresh cookie for this browser
    customer.refresh_from_db()
    assert customer.check_password(NEW_PASSWORD)
    assert not customer.check_password(PASSWORD)

    # The new refresh cookie works.
    assert logged_in.post(reverse("auth-refresh")).status_code == 200


def test_change_password_logs_out_other_sessions(logged_in, customer):
    other_device = APIClient()
    other_device.post(
        reverse("auth-login"), {"email": customer.email, "password": PASSWORD}, format="json"
    )

    assert change(logged_in).status_code == 200

    assert other_device.post(reverse("auth-refresh")).status_code == 401


def test_wrong_current_password_is_rejected(logged_in, customer):
    response = change(logged_in, current="not-my-password")

    assert response.status_code == 400
    assert "current_password" in details_of(response)
    customer.refresh_from_db()
    assert customer.check_password(PASSWORD)


def test_weak_or_same_new_password_is_rejected(logged_in):
    assert "new_password" in details_of(change(logged_in, new="123"))
    assert "new_password" in details_of(change(logged_in, new=PASSWORD))


def test_change_password_is_throttled(logged_in):
    statuses = [change(logged_in, current="wrong").status_code for _ in range(6)]

    assert statuses[:5] == [400] * 5
    assert statuses[5] == 429


def test_anonymous_cannot_change_password():
    assert change(APIClient()).status_code == 401

"""KAN-85: tax_id and home_address are encrypted at rest."""

import pytest
from cryptography.fernet import Fernet
from django.core.exceptions import ImproperlyConfigured
from django.db import connection
from django.db.migrations.executor import MigrationExecutor
from django.test import override_settings
from rest_framework.test import APIClient

from accounts.models import User
from accounts.serializers import mask_tax_id
from audit.services import snapshot
from core.fields import decrypt, encrypt, is_encrypted

TAX_ID = "12345678901"
ADDRESS = "Moda Cad. 12, Kadıköy, İstanbul"


def raw_columns(user_pk):
    with connection.cursor() as cursor:
        cursor.execute("SELECT tax_id, home_address FROM accounts_user WHERE id = %s", [user_pk])
        return cursor.fetchone()


@pytest.fixture
def customer(db):
    return User.objects.create_user(
        email="secret@enc.test", password="x", tax_id=TAX_ID, home_address=ADDRESS
    )


def test_database_does_not_store_plain_text(customer):
    stored_tax_id, stored_address = raw_columns(customer.pk)

    assert TAX_ID not in stored_tax_id
    assert "Kadıköy" not in stored_address
    assert is_encrypted(stored_tax_id) and is_encrypted(stored_address)


def test_round_trip_through_the_orm(customer):
    user = User.objects.get(pk=customer.pk)
    assert user.tax_id == TAX_ID
    assert user.home_address == ADDRESS

    user.home_address = "New address 5"
    user.save()
    assert User.objects.get(pk=customer.pk).home_address == "New address 5"


def test_same_value_encrypts_differently_each_time():
    assert encrypt(TAX_ID) != encrypt(TAX_ID)
    assert decrypt(encrypt(TAX_ID)) == TAX_ID


def test_empty_values_are_stored_as_is(db):
    staff = User.objects.create_user(email="staff@enc.test", password="x")
    assert raw_columns(staff.pk) == ("", "")
    assert User.objects.get(pk=staff.pk).tax_id == ""


def test_me_returns_masked_tax_id_and_plain_address(customer):
    client = APIClient()
    client.force_authenticate(user=customer)

    response = client.get("/api/auth/me")

    assert response.status_code == 200
    assert response.data["tax_id"] == "*********01"
    assert response.data["home_address"] == ADDRESS
    assert set(response.data) == {"id", "email", "full_name", "tax_id", "home_address", "role"}


def test_register_response_masks_tax_id(db):
    response = APIClient().post(
        "/api/auth/register",
        {
            "email": "new@enc.test",
            "password": "a-Strong-passw0rd!",
            "full_name": "New Customer",
            "tax_id": "98765432109",
            "home_address": "Somewhere 1",
        },
        format="json",
    )

    assert response.status_code == 201, response.data
    assert response.data["tax_id"] == "*********09"
    assert User.objects.get(email="new@enc.test").tax_id == "98765432109"


def test_tax_id_max_length_is_still_validated(db):
    response = APIClient().post(
        "/api/auth/register",
        {"email": "long@enc.test", "password": "a-Strong-passw0rd!", "tax_id": "1" * 12},
        format="json",
    )
    assert response.status_code == 400


@pytest.mark.parametrize(
    "value, masked",
    [("", ""), ("7", "*"), ("12", "**"), ("123", "*23"), (TAX_ID, "*********01")],
)
def test_mask_tax_id(value, masked):
    assert mask_tax_id(value) == masked


def test_key_rotation_old_values_stay_readable(customer, settings):
    new_key = Fernet.generate_key().decode()
    with override_settings(FIELD_ENCRYPTION_KEY=f"{new_key},{settings.FIELD_ENCRYPTION_KEY}"):
        assert User.objects.get(pk=customer.pk).tax_id == TAX_ID
        assert Fernet(new_key).decrypt(encrypt("x").encode()) == b"x"


def test_invalid_key_is_a_configuration_error():
    with override_settings(FIELD_ENCRYPTION_KEY="not-a-fernet-key"):
        with pytest.raises(ImproperlyConfigured):
            encrypt("x")


def test_audit_snapshot_never_contains_decrypted_fields(customer):
    data = snapshot(customer)
    assert "tax_id" not in data and "home_address" not in data
    assert data["email"] == customer.email


@pytest.mark.django_db(transaction=True)
def test_migration_encrypts_existing_plain_text_rows():
    executor = MigrationExecutor(connection)
    executor.migrate([("accounts", "0001_initial")])
    with connection.cursor() as cursor:
        cursor.execute(
            "INSERT INTO accounts_user (password, is_superuser, email, full_name, tax_id,"
            " home_address, role, is_staff, is_active, date_joined)"
            " VALUES ('x', false, 'legacy@enc.test', 'Legacy', %s, %s, 'customer',"
            " false, true, now()) RETURNING id",
            [TAX_ID, ADDRESS],
        )
        pk = cursor.fetchone()[0]

    executor = MigrationExecutor(connection)
    executor.loader.build_graph()
    executor.migrate(executor.loader.graph.leaf_nodes())

    stored_tax_id, stored_address = raw_columns(pk)
    assert is_encrypted(stored_tax_id) and is_encrypted(stored_address)
    user = User.objects.get(pk=pk)
    assert (user.tax_id, user.home_address) == (TAX_ID, ADDRESS)

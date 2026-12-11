"""KAN-91 (S4 tests): FIELD_ENCRYPTION_KEY rotation.

The procedure (core/fields.py): put the new key first, keep the old key
after it, re-save the rows, then drop the old key. These tests walk through
each step against the real database column.
"""

import pytest
from cryptography.fernet import Fernet, InvalidToken
from django.db import connection
from django.test import override_settings

from accounts.models import User
from core.fields import encrypt, is_encrypted

TAX_ID = "12345678901"
ADDRESS = "Bağdat Cad. 5, İstanbul"

pytestmark = pytest.mark.django_db


@pytest.fixture
def old_key(settings):
    return settings.FIELD_ENCRYPTION_KEY


@pytest.fixture
def new_key():
    return Fernet.generate_key().decode()


def raw_tax_id(user):
    with connection.cursor() as cursor:
        cursor.execute("SELECT tax_id FROM accounts_user WHERE id = %s", [user.pk])
        return cursor.fetchone()[0]


def readable_with(key, token):
    try:
        Fernet(key).decrypt(token.encode())
    except InvalidToken:
        return False
    return True


@pytest.fixture
def customer(old_key):
    return User.objects.create_user(
        email="rotate@enc.test", password="x", tax_id=TAX_ID, home_address=ADDRESS
    )


def test_rows_written_before_rotation_use_the_old_key(customer, old_key, new_key):
    token = raw_tax_id(customer)
    assert readable_with(old_key, token)
    assert not readable_with(new_key, token)


def test_after_rotation_new_writes_use_the_new_key(old_key, new_key):
    with override_settings(FIELD_ENCRYPTION_KEY=f"{new_key},{old_key}"):
        user = User.objects.create_user(email="new@enc.test", password="x", tax_id=TAX_ID)
        token = raw_tax_id(user)

    assert readable_with(new_key, token)
    assert not readable_with(old_key, token)


def test_resaving_re_encrypts_so_the_old_key_can_be_dropped(customer, old_key, new_key):
    with override_settings(FIELD_ENCRYPTION_KEY=f"{new_key},{old_key}"):
        user = User.objects.get(pk=customer.pk)
        user.save()

    with override_settings(FIELD_ENCRYPTION_KEY=new_key):
        user = User.objects.get(pk=customer.pk)
        assert user.tax_id == TAX_ID
        assert user.home_address == ADDRESS


def test_dropping_the_old_key_too_early_makes_old_rows_unreadable(customer, new_key):
    with override_settings(FIELD_ENCRYPTION_KEY=new_key):
        with pytest.raises(InvalidToken):
            User.objects.get(pk=customer.pk)


def test_key_list_ignores_blank_entries_and_spaces(customer, old_key, new_key):
    with override_settings(FIELD_ENCRYPTION_KEY=f" {new_key} , ,{old_key} "):
        assert User.objects.get(pk=customer.pk).tax_id == TAX_ID
        assert readable_with(new_key, encrypt("x"))


def test_is_encrypted_recognises_old_key_tokens_after_rotation(customer, old_key, new_key):
    token = raw_tax_id(customer)
    with override_settings(FIELD_ENCRYPTION_KEY=f"{new_key},{old_key}"):
        assert is_encrypted(token)
        assert not is_encrypted(TAX_ID)
    with override_settings(FIELD_ENCRYPTION_KEY=new_key):
        assert not is_encrypted(token)

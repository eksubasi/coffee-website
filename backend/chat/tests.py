import asyncio

from channels.testing import WebsocketCommunicator

from .consumers import EchoConsumer

from decimal import Decimal

import pytest
from django.urls import reverse
from django.db import connections
from rest_framework.test import APIClient

from accounts.models import User
from cart.models import Cart, CartItem
from catalog.models import Category, Product
from concurrent.futures import ThreadPoolExecutor
from threading import Barrier

from .models import Conversation


def test_echo_returns_messages_through_channel_layer():
    async def scenario():
        communicator = WebsocketCommunicator(
            EchoConsumer.as_asgi(),
            "/ws/echo/",
        )

        try:
            connected, _ = await communicator.connect()
            assert connected

            messages = [
                "Merhaba",
                "Türkçe: çğıöşü",
                "İkinci mesaj",
            ]

            for message in messages:
                await communicator.send_to(text_data=message)
                response = await communicator.receive_from()
                assert response == message
        finally:
            await communicator.disconnect()

    asyncio.run(scenario())
@pytest.mark.django_db
def test_support_context_is_agent_only_and_reads_current_cart():
    customer = User.objects.create_user(email="context-customer@example.com", password="x")
    agent = User.objects.create_user(
        email="context-agent@example.com",
        password="x",
        role=User.Role.SUPPORT_AGENT,
    )
    category = Category.objects.create(name="Support test")
    product = Product.objects.create(
        category=category,
        name="Test coffee",
        model="CONTEXT-TEST",
        serial_number="CONTEXT-1",
        price=Decimal("100.00"),
        quantity_in_stock=10,
    )
    cart = Cart.objects.create(user=customer)
    item = CartItem.objects.create(cart=cart, product=product, quantity=1)
    conversation = Conversation.objects.create(user=customer)
    url = reverse("support-conversation-context", args=[conversation.pk])

    client = APIClient()
    client.force_authenticate(user=customer)
    assert client.get(url).status_code == 403

    client.force_authenticate(user=agent)
    response = client.get(url)
    assert response.status_code == 200
    assert response.data["customer"]["email"] == customer.email
    assert response.data["cart"]["items"][0]["product"] == product.pk
    assert response.data["cart"]["items"][0]["quantity"] == 1

    CartItem.objects.filter(pk=item.pk).update(quantity=3)
    assert client.get(url).data["cart"]["items"][0]["quantity"] == 3


@pytest.mark.django_db
def test_guest_conversation_has_no_customer_context():
    agent = User.objects.create_user(
        email="guest-context-agent@example.com",
        password="x",
        role=User.Role.SUPPORT_AGENT,
    )
    conversation = Conversation.objects.create(guest_key="a" * 64)
    client = APIClient()
    client.force_authenticate(user=agent)

    response = client.get(reverse("support-conversation-context", args=[conversation.pk]))

    assert response.status_code == 200
    assert response.data == {"customer": None, "cart": None, "orders": [], "wishlist": []}
@pytest.mark.django_db(transaction=True)
def test_simultaneous_claim_assigns_conversation_to_one_agent():
    first_agent = User.objects.create_user(
        email="first-agent@example.com",
        password="x",
        role=User.Role.SUPPORT_AGENT,
    )
    second_agent = User.objects.create_user(
        email="second-agent@example.com",
        password="x",
        role=User.Role.SUPPORT_AGENT,
    )
    conversation = Conversation.objects.create(guest_key="a" * 64)
    url = reverse(
        "support-conversation-action",
        args=[conversation.pk, "claim"],
    )
    barrier = Barrier(2)

    def claim(agent):
        try:
            client = APIClient()
            client.force_authenticate(user=agent)
            barrier.wait(timeout=5)
            return client.post(url).status_code
        finally:
            connections.close_all()

    agents = [first_agent, second_agent]
    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(claim, agents))

    assert sorted(results) == [204, 409]

    conversation.refresh_from_db()
    assert conversation.status == Conversation.Status.ACTIVE
    assert conversation.assigned_agent_id == agents[results.index(204)].pk

# --- KAN-88: agent side panel -----------------------------------------------------------------

PASSWORD = "Brew-Support-2026"


def _agent(email="panel-agent@example.com"):
    agent, _ = User.objects.get_or_create(email=email, defaults={"role": User.Role.SUPPORT_AGENT})
    return agent


def _context(conversation):
    client = APIClient()
    client.force_authenticate(user=_agent())
    return client.get(reverse("support-conversation-context", args=[conversation.pk])).data


@pytest.mark.django_db
def test_context_lists_orders_with_their_delivery_status():
    from orders.models import Delivery, Order, OrderItem

    customer = User.objects.create_user(email="panel-orders@example.com", password="x")
    category = Category.objects.create(name="Panel test")
    beans = Product.objects.create(category=category, name="Panel beans", model="PANEL-1", serial_number="P1", price=Decimal("100.00"), quantity_in_stock=5)
    kettle = Product.objects.create(category=category, name="Panel kettle", model="PANEL-2", serial_number="P2", price=Decimal("900.00"), quantity_in_stock=5)
    order = Order.objects.create(user=customer, address="1 Coffee Street")
    delivered = OrderItem.objects.create(order=order, product=beans, quantity=2, unit_price=Decimal("100.00"))
    pending = OrderItem.objects.create(order=order, product=kettle, quantity=1, unit_price=Decimal("900.00"))
    for item, done in ((delivered, True), (pending, False)):
        Delivery.objects.filter(order_item=item).delete()  # in case a signal created one already
        Delivery.objects.create(
            order_item=item, customer=customer, product=item.product, quantity=item.quantity,
            total_price=item.unit_price * item.quantity, delivery_address=order.address, is_completed=done,
        )

    data = _context(Conversation.objects.create(user=customer))

    row = data["orders"][0]
    assert row["id"] == order.pk
    assert row["status_code"] == order.status
    items = {i["product_name"]: i for i in row["items"]}
    assert items["Panel beans"]["delivered"] is True
    assert items["Panel beans"]["quantity"] == 2
    assert items["Panel kettle"]["delivered"] is False
    assert items["Panel kettle"]["delivered_at"] is None


def _login(client, user):
    response = client.post(reverse("auth-login"), {"email": user.email, "password": PASSWORD}, format="json")
    client.credentials(HTTP_AUTHORIZATION=f"Bearer {response.json()['access']}")


@pytest.mark.django_db
def test_guest_who_logs_in_keeps_the_conversation_and_agent_sees_the_profile():
    customer = User.objects.create_user(email="panel-login@example.com", password=PASSWORD, full_name="Ada Brew")
    browser = APIClient()
    guest_id = browser.post(reverse("support-create"), {}, format="json").json()["id"]
    conversation = Conversation.objects.get(pk=guest_id)
    assert _context(conversation)["customer"] is None

    _login(browser, customer)
    response = browser.post(reverse("support-create"), {}, format="json")

    assert response.json()["id"] == guest_id  # same conversation, history kept
    conversation.refresh_from_db()
    assert conversation.user_id == customer.pk
    assert conversation.guest_key == ""
    assert _context(conversation)["customer"]["email"] == customer.email


@pytest.mark.django_db
def test_another_browser_cannot_take_over_a_guest_conversation():
    customer = User.objects.create_user(email="panel-other@example.com", password=PASSWORD)
    guest_browser = APIClient()
    guest_id = guest_browser.post(reverse("support-create"), {}, format="json").json()["id"]

    other_browser = APIClient()
    _login(other_browser, customer)
    response = other_browser.post(reverse("support-create"), {}, format="json")

    assert response.json()["id"] != guest_id
    assert Conversation.objects.get(pk=guest_id).user_id is None


@pytest.mark.django_db
def test_customer_with_an_open_conversation_does_not_adopt_the_guest_one():
    customer = User.objects.create_user(email="panel-existing@example.com", password=PASSWORD)
    own = Conversation.objects.create(user=customer)
    browser = APIClient()
    guest_id = browser.post(reverse("support-create"), {}, format="json").json()["id"]

    _login(browser, customer)
    response = browser.post(reverse("support-create"), {}, format="json")

    assert response.json()["id"] == str(own.pk)
    assert Conversation.objects.get(pk=guest_id).user_id is None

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
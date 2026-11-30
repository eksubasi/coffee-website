import asyncio

import pytest
from rest_framework.test import APIClient

from channels.testing import WebsocketCommunicator

from .consumers import EchoConsumer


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


def _start_guest_chat(origin):
    client = APIClient(enforce_csrf_checks=True)
    token = client.get("/api/support/csrf").json()["csrf_token"]
    return client.post(
        "/api/support/conversations",
        {},
        format="json",
        HTTP_X_CSRFTOKEN=token,
        HTTP_ORIGIN=origin,
    )


@pytest.mark.django_db
def test_guest_can_start_a_conversation_from_the_frontend_origin():
    # The React dev server runs on port 5173; without CSRF_TRUSTED_ORIGINS this was a 403.
    response = _start_guest_chat("http://localhost:5173")
    assert response.status_code == 201


@pytest.mark.django_db
def test_guest_cannot_start_a_conversation_from_an_unknown_origin():
    response = _start_guest_chat("https://evil.example")
    assert response.status_code == 403

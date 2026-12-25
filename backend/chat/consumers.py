from channels.generic.websocket import AsyncWebsocketConsumer
import json

from channels.db import database_sync_to_async
from channels.generic.websocket import AsyncJsonWebsocketConsumer

from .models import Attachment, Conversation, Message
from .services import can_access, message_data, notify_queue_changed, SUPPORT_QUEUE_GROUP
from accounts.models import User
from django.db import transaction


class EchoConsumer(AsyncWebsocketConsumer):
    async def connect(self):
        await self.accept()

    async def receive(self, text_data=None, bytes_data=None):
        if text_data is not None:
            await self.channel_layer.send(
                self.channel_name,
                {
                    "type": "echo.message",
                    "text": text_data,
                },
            )

    async def echo_message(self, event):
        await self.send(text_data=event["text"])

class SupportConsumer(AsyncJsonWebsocketConsumer):
    async def connect(self):
        self.conversation_id = self.scope["url_route"]["kwargs"]["pk"]
        self.group_name = None

        if self.scope.get("ticket_conversation") != str(self.conversation_id):
            await self.close(code=4403)
            return

        if not await self.allowed():
            await self.close(code=4403)
            return

        self.group_name = f"support.{self.conversation_id.hex}"
        await self.channel_layer.group_add(
            self.group_name,
            self.channel_name,
        )
        await self.accept()
        await self.send_json(
            {"type": "history", "messages": await self.history()}
        )

    async def disconnect(self, close_code):
        if self.group_name:
            await self.channel_layer.group_discard(
                self.group_name,
                self.channel_name,
            )

    async def receive(self, text_data=None, bytes_data=None, **kwargs):
        if bytes_data is not None:
            await self.send_json({"type": "error", "detail": "Text only."})
            return

        try:
            content = json.loads(text_data or "")
        except (TypeError, ValueError):
            await self.send_json({"type": "error", "detail": "Invalid JSON."})
            return

        await self.receive_json(content)

    async def receive_json(self, content, **kwargs):
        if not isinstance(content, dict):
            await self.send_json({"type": "error", "detail": "Invalid message."})
            return

        text = content.get("text", "")
        attachment_id = content.get("attachment_id")

        if attachment_id is not None and (
            type(attachment_id) is not int or not 1 <= attachment_id <= 2**63 - 1
        ):
            await self.send_json({"type": "error", "detail": "Invalid attachment ID."})
            return

        if (
            not isinstance(text, str)
            or len(text.strip()) > 2000
            or (not text.strip() and attachment_id is None)
        ):
            await self.send_json({
                "type": "error",
                "detail": "Send an attachment or a message of 1–2000 characters.",
            })
            return

        if not await self.allowed():
            await self.close(code=4403)
            return

        message = await self.save_message(text.strip(), attachment_id)
        if message is None:
            await self.send_json({
                "type": "error",
                "detail": "The conversation or attachment is no longer available.",
            })
            return
        await self.channel_layer.group_send(
            self.group_name,
            {"type": "support.message", "message": message},
        )

    async def support_message(self, event):
        if not await self.allowed():
            await self.close(code=4403)
            return

        await self.send_json(
            {"type": "message", "message": event["message"]}
        )

    @database_sync_to_async
    def allowed(self):
        user = self.scope["user"]

        if user.is_authenticated:
            user = User.objects.filter(
                pk=user.pk,
                is_active=True,
            ).first()

            if user is None:
                return False

            self.scope["user"] = user
        conversation = Conversation.objects.filter(
            pk=self.conversation_id
        ).first()

        return bool(
            conversation
            and can_access(
                conversation,
                self.scope["user"],
                self.scope.get("guest_key", ""),
            )
        )

    @database_sync_to_async
    def history(self):
        messages = list(
            Message.objects.filter(
                conversation_id=self.conversation_id
            ).select_related("attachment").order_by("-id")[:50]
        )
        return [message_data(message) for message in reversed(messages)]

    @database_sync_to_async
    @transaction.atomic
    def save_message(self, text, attachment_id):
        user = self.scope["user"]
        conversation = (
            Conversation.objects.select_for_update()
            .filter(pk=self.conversation_id)
            .first()
        )

        if conversation is None or conversation.status == Conversation.Status.CLOSED:
            return None

        if not can_access(conversation, user, self.scope.get("guest_key", "")):
            return None

        if (
            user.is_authenticated
            and user.role == User.Role.SUPPORT_AGENT
            and conversation.assigned_agent_id != user.pk
        ):
            return None
        attachment = None
        if attachment_id is not None:
            attachment = Attachment.objects.select_for_update().filter(
                pk=attachment_id,
                conversation=conversation,
                uploaded_by_id=user.pk if user.is_authenticated else None,
                message__isnull=True,
            ).first()
            if attachment is None:
                return None

        message = Message.objects.create(
            conversation=conversation,
            sender=user if user.is_authenticated else None,
            sender_role=user.role if user.is_authenticated else "guest",
            text=text,
        )
        if attachment is not None:
            attachment.message = message
            attachment.save(update_fields=["message"])

        notify_queue_changed()
        return message_data(message)

class SupportQueueConsumer(AsyncJsonWebsocketConsumer):
    async def connect(self):
        self.joined = False

        if self.scope.get("ticket_conversation") != "queue" or not await self.is_agent():
            await self.close(code=4403)
            return

        await self.channel_layer.group_add(SUPPORT_QUEUE_GROUP, self.channel_name)
        self.joined = True
        await self.accept()

    async def disconnect(self, close_code):
        if self.joined:
            await self.channel_layer.group_discard(
                SUPPORT_QUEUE_GROUP,
                self.channel_name,
            )

    async def queue_changed(self, event):
        if await self.is_agent():
            await self.send_json({"type": "queue.changed"})
        else:
            await self.close(code=4403)

    @database_sync_to_async
    def is_agent(self):
        user = self.scope["user"]
        return User.objects.filter(
            pk=user.pk,
            is_active=True,
            role=User.Role.SUPPORT_AGENT,
        ).exists()
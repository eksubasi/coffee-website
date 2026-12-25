import hashlib

from accounts.models import User
from asgiref.sync import async_to_sync
from channels.layers import get_channel_layer
from django.db import transaction


def guest_key(session):
    if not session.session_key:
        return ""
    return hashlib.sha256(session.session_key.encode()).hexdigest()


def can_access(conversation, user, key=""):
    if user.is_authenticated:
        if not user.is_active:
            return False
        if user.role == User.Role.SUPPORT_AGENT:
            return True
        return (
            user.role == User.Role.CUSTOMER
            and conversation.user_id == user.pk
        )

    return bool(
        key
        and conversation.user_id is None
        and conversation.guest_key == key
    )


def message_data(message):
    attachment = getattr(message, "attachment", None)
    return {
        "id": message.pk,
        "conversation_id": str(message.conversation_id),
        "sender_role": message.sender_role,
        "text": message.text,
        "created_at": message.created_at.isoformat(),
        "attachment": (
            {
                "id": attachment.pk,
                "name": attachment.original_name,
                "content_type": attachment.content_type,
            }
            if attachment is not None else None
        ),
    }

SUPPORT_QUEUE_GROUP = "support.queue"


def publish_queue_change():
    async_to_sync(get_channel_layer().group_send)(
        SUPPORT_QUEUE_GROUP,
        {"type": "queue.changed"},
    )


def notify_queue_changed():
    transaction.on_commit(publish_queue_change, robust=True)
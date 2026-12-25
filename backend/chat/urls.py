from django.urls import path

from .views import (ConversationCreateView,ConversationTicketView,SupportConversationListView,csrf_token,SupportConversationContextView,SupportConversationActionView,SupportQueueTicketView)

from .attachments import SupportAttachmentDownloadView, SupportAttachmentUploadView

urlpatterns = [
    path("support/csrf", csrf_token, name="support-csrf"),
    path(
        "support/conversations",
        ConversationCreateView.as_view(),
        name="support-create",
    ),
    path(
        "support/conversations/<uuid:pk>/ticket",
        ConversationTicketView.as_view(),
        name="support-ticket",
    ),
    path(
        "manage/support/conversations",
        SupportConversationListView.as_view(),
        name="support-agent-conversations",
    ),
    path(
        "support/conversations/<uuid:pk>/context",
        SupportConversationContextView.as_view(),
        name="support-conversation-context",
    ),
    path(
        "manage/support/conversations/<uuid:pk>/<str:action>",
        SupportConversationActionView.as_view(),
        name="support-conversation-action",
    ),
    path(
        "manage/support/queue/ticket",
        SupportQueueTicketView.as_view(),
        name="support-queue-ticket",
    ),
    path(
        "support/attachments",
        SupportAttachmentUploadView.as_view(),
        name="support-attachment-upload",
    ),
    path(
        "support/attachments/<int:pk>",
        SupportAttachmentDownloadView.as_view(),
        name="support-attachment-download",
    ),
]
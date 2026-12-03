from django.urls import path

from .views import (ConversationCreateView,ConversationTicketView,SupportConversationListView,csrf_token,SupportConversationContextView,)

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
]
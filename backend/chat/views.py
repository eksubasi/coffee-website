from django.core import signing
from django.http import JsonResponse
from django.middleware.csrf import get_token
from django.shortcuts import get_object_or_404
from django.views.decorators.csrf import ensure_csrf_cookie
from rest_framework.authentication import SessionAuthentication
from rest_framework.exceptions import PermissionDenied
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from rest_framework.views import APIView
from django.db.models import Max
from django.db.models.functions import Coalesce

from accounts.permissions import IsSupportAgent

from accounts.models import User

from .models import Conversation
from .services import can_access, guest_key


@ensure_csrf_cookie
def csrf_token(request):
    return JsonResponse({"csrf_token": get_token(request)})


class ConversationCreateView(APIView):
    permission_classes = [AllowAny]

    def post(self, request):
        if request.user.is_authenticated:
            if request.user.role != User.Role.CUSTOMER:
                raise PermissionDenied("Only customers can start a conversation.")

            owner = {"user": request.user}
        else:
            SessionAuthentication().enforce_csrf(request)

            # Load the session so expired or missing sessions get a fresh key.
            if not request.session.get("support_chat"):
                request.session["support_chat"] = True
            if not request.session.session_key:
                request.session.save()

            owner = {"user__isnull": True, "guest_key": guest_key(request.session)}

        conversation = Conversation.objects.filter(**owner).first()
        if conversation is not None:
            return Response({"id": str(conversation.pk)})

        conversation = Conversation.objects.create(
            user=request.user if request.user.is_authenticated else None,
            guest_key="" if request.user.is_authenticated else owner["guest_key"],
        )
        return Response({"id": str(conversation.pk)}, status=201)


class ConversationTicketView(APIView):
    permission_classes = [AllowAny]

    def post(self, request, pk):
        if not request.user.is_authenticated:
            SessionAuthentication().enforce_csrf(request)

        conversation = get_object_or_404(Conversation, pk=pk)
        key = guest_key(request.session)

        if not can_access(conversation, request.user, key):
            raise PermissionDenied("You cannot access this conversation.")

        payload = {
            "conversation_id": str(conversation.pk),
            "user_id": (
                request.user.pk if request.user.is_authenticated else None
            ),
            "guest_key": key if not request.user.is_authenticated else "",
        }

        ticket = signing.dumps(payload, salt="chat.websocket")
        return Response(
            {
                "ticket": ticket,
                "expires_in": 60,
                "ws_path": f"/ws/support/{conversation.pk}/",
            },
            headers={"Cache-Control": "no-store"},
        )
class SupportConversationListView(APIView):
    permission_classes = [IsSupportAgent]

    def get(self, request):
        conversations = (
            Conversation.objects.select_related("user")
            .annotate(
                last_activity=Coalesce(Max("messages__created_at"), "created_at"),
            )
            .order_by("-last_activity", "-id")[:50]
        )
        return Response([
            {
                "id": str(conversation.pk),
                "customer": conversation.user.email if conversation.user else None,
                "last_activity": conversation.last_activity.isoformat(),
            }
            for conversation in conversations
        ])
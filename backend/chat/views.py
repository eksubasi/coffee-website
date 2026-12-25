from django.core import signing
from django.http import Http404, JsonResponse
from django.middleware.csrf import get_token
from django.shortcuts import get_object_or_404
from django.views.decorators.csrf import ensure_csrf_cookie
from rest_framework.authentication import SessionAuthentication
from rest_framework.exceptions import PermissionDenied
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from rest_framework.views import APIView
from django.db.models import Max, Q
from django.db.models.functions import Coalesce

from accounts.permissions import IsSupportAgent
from cart.models import Cart
from cart.serializers import CartSerializer
from orders.models import Order
from wishlist.models import WishlistItem

from accounts.models import User

from .models import Conversation
from .services import can_access, guest_key, notify_queue_changed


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
            # KAN-88: a guest who logs in mid-chat keeps the same conversation, and the agent's
            # customer panel switches from "Guest" to their profile, cart, orders and wishlist.
            if adopt_guest_conversation(request):
                notify_queue_changed()
        else:
            SessionAuthentication().enforce_csrf(request)

            # Load the session so expired or missing sessions get a fresh key.
            if not request.session.get("support_chat"):
                request.session["support_chat"] = True
            if not request.session.session_key:
                request.session.save()

            owner = {"user__isnull": True, "guest_key": guest_key(request.session)}

        conversation = (
            Conversation.objects.filter(**owner)
            .exclude(status=Conversation.Status.CLOSED)
            .first()
        )
        if conversation is not None:
            return Response({"id": str(conversation.pk)})

        conversation = Conversation.objects.create(
            user=request.user if request.user.is_authenticated else None,
            guest_key="" if request.user.is_authenticated else owner["guest_key"],
        )
        notify_queue_changed()
        return Response({"id": str(conversation.pk)}, status=201)


def adopt_guest_conversation(request):
    """Links this browser's open guest conversation to the customer who just logged in.

    Only the same browser session can do this (the guest key is a hash of its session key), and
    only when the customer has no open conversation of their own. Returns True if one was linked.
    """
    key = guest_key(request.session)
    if not key:
        return False
    if Conversation.objects.filter(user=request.user).exclude(status=Conversation.Status.CLOSED).exists():
        return False
    return bool(
        Conversation.objects.filter(user__isnull=True, guest_key=key)
        .exclude(status=Conversation.Status.CLOSED)
        .update(user=request.user, guest_key="")
    )


class ConversationTicketView(APIView):
    permission_classes = [AllowAny]

    def post(self, request, pk):
        if not request.user.is_authenticated:
            SessionAuthentication().enforce_csrf(request)

        conversation = get_object_or_404(Conversation, pk=pk)
        key = guest_key(request.session)

        if not can_access(conversation, request.user, key):
            # 404, not 403: do not confirm that another user's conversation exists (KAN-73).
            raise Http404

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
            .filter(
                Q(status=Conversation.Status.OPEN)
                | Q(
                    status=Conversation.Status.ACTIVE,
                    assigned_agent=request.user,
                )
            )
            .annotate(
                last_activity=Coalesce(Max("messages__created_at"), "created_at"),
            )
            .order_by("-last_activity", "-id")
        )
        return Response([
            {
                "id": str(conversation.pk),
                "customer": conversation.user.email if conversation.user else None,
                "status": conversation.status,
                "last_activity": conversation.last_activity.isoformat(),
            }
            for conversation in conversations
        ])
def order_item_context(item):
    delivery = getattr(item, "delivery", None)  # missing for items created outside checkout
    return {
        "product_name": item.product.name,
        "quantity": item.quantity,
        "delivered": bool(delivery and delivery.is_completed),
        "delivered_at": delivery.completed_at.isoformat() if delivery and delivery.completed_at else None,
    }


class SupportConversationContextView(APIView):
    permission_classes = [IsSupportAgent]

    def get(self, request, pk):
        conversation = get_object_or_404(
            Conversation.objects.select_related("user"),
            pk=pk,
        )
        headers = {"Cache-Control": "private, no-store"}
        customer = conversation.user

        if customer is None:
            return Response(
                {"customer": None, "cart": None, "orders": [], "wishlist": []},
                headers=headers,
            )

        cart = (
            Cart.objects.prefetch_related("items__product")
            .filter(user=customer)
            .first()
        )
        orders = (
            Order.objects.filter(user=customer)
            .prefetch_related("items__product", "items__delivery")
            .order_by("-created_at", "-id")[:5]
        )
        wishlist = WishlistItem.objects.filter(user=customer).select_related("product")

        return Response(
            {
                "customer": {
                    "name": customer.full_name,
                    "email": customer.email,
                },
                "cart": CartSerializer(cart).data if cart is not None else None,
                "orders": [
                    {
                        "id": order.pk,
                        "status": order.get_status_display(),
                        "status_code": order.status,
                        "total": str(order.total_price),
                        "created_at": order.created_at.isoformat(),
                        # KAN-88: what was ordered and whether each item has been delivered.
                        "items": [order_item_context(item) for item in order.items.all()],
                    }
                    for order in orders
                ],
                "wishlist": [
                    {"product_id": item.product_id, "name": item.product.name}
                    for item in wishlist
                ],
            },
            headers=headers,
        )
class SupportConversationActionView(APIView):
    permission_classes = [IsSupportAgent]

    def post(self, request, pk, action):
        status = Conversation.Status
        conversation = Conversation.objects.filter(pk=pk)

        if action == "claim":
            updated = conversation.filter(status=status.OPEN).update(
                status=status.ACTIVE,
                assigned_agent=request.user,
            )
        elif action in {"release", "close"}:
            updated = conversation.filter(
                status=status.ACTIVE,
                assigned_agent=request.user,
            ).update(
                status=status.OPEN if action == "release" else status.CLOSED,
                assigned_agent=None,
            )
        else:
            raise Http404

        if not updated:
            if not conversation.exists():
                raise Http404
            return Response(
                {"detail": "This action is no longer available."},
                status=409,
            )
        notify_queue_changed()
        return Response(status=204)
class SupportQueueTicketView(APIView):
    permission_classes = [IsSupportAgent]

    def post(self, request):
        ticket = signing.dumps(
            {"conversation_id": "queue", "user_id": request.user.pk},
            salt="chat.websocket",
        )
        return Response(
            {"ticket": ticket, "ws_path": "/ws/support/queue/"},
            headers={"Cache-Control": "no-store"},
        )
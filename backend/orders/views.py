import json

from django.contrib.auth import get_user_model
from django.core.serializers.json import DjangoJSONEncoder
from django.db import transaction
from django.shortcuts import get_object_or_404
from rest_framework import generics, status
from rest_framework.exceptions import ValidationError
from rest_framework.response import Response
from rest_framework.views import APIView

from accounts.permissions import IsCustomer, IsProductManager
from audit.mixins import AuditMixin

from .models import Delivery, IdempotencyKey, Order, OrderItem, RefundRequest
from .serializers import (
    CustomerOrderSerializer,
    DeliverySerializer,
    OrderSerializer,
    OrderStatusSerializer,
    CheckoutSerializer,
    RefundRequestInputSerializer,
    RefundRequestSerializer,
)
from .checkout import CheckoutError, checkout
from .refunds import RefundError, request_refund
from .services import (
    StatusChangeError,
    cancel_order,
    change_order_status,
    complete_delivery,
)

User = get_user_model()


def customer_orders():
    """Orders with everything the customer order serializer shows, in a few
    queries instead of one per item (KAN-81 adds the refund requests)."""
    return Order.objects.select_related("invoice").prefetch_related(
        "items__product", "items__refund_requests"
    )


class DeliveryListView(generics.ListAPIView):
    """GET /api/deliveries[?is_completed=true|false]"""

    permission_classes = [IsProductManager]
    serializer_class = DeliverySerializer

    def get_queryset(self):
        # Cancelled orders are never delivered, so their items are not listed (KAN-65).
        queryset = Delivery.objects.select_related(
            "customer", "product", "order_item__order__invoice"
        ).exclude(order_item__order__status=Order.Status.CANCELLED)
        flag = self.request.query_params.get("is_completed")
        if flag is not None:
            if flag not in ("true", "false"):
                raise ValidationError({"is_completed": "Use true or false."})
            queryset = queryset.filter(is_completed=(flag == "true"))
        return queryset


class DeliveryCompleteView(AuditMixin, APIView):
    """PATCH /api/deliveries/{id}/complete"""

    permission_classes = [IsProductManager]
    audit_model = Delivery  # KAN-85: log manager changes
    audit_actions = {"patch": "delivery.complete"}

    def patch(self, request, pk):
        get_object_or_404(Delivery, pk=pk)
        try:
            delivery = complete_delivery(pk)
        except StatusChangeError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_409_CONFLICT)
        delivery.refresh_from_db()
        return Response(DeliverySerializer(delivery).data)


class OrderStatusView(AuditMixin, APIView):
    """PATCH /api/orders/{id}/status  body: {"status": "in-transit" | "delivered"}"""

    permission_classes = [IsProductManager]
    audit_model = Order  # KAN-85: log manager changes
    audit_actions = {"patch": "order.status"}

    def patch(self, request, pk):
        get_object_or_404(Order, pk=pk)
        serializer = OrderStatusSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        try:
            order = change_order_status(pk, serializer.validated_data["status"])
        except StatusChangeError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_409_CONFLICT)
        return Response(OrderSerializer(order).data)


class CustomerOrderMixin:
    """Customers only ever see their own orders; others get 404, not 403,
    so order ids of other users are not revealed."""

    permission_classes = [IsCustomer]
    serializer_class = CustomerOrderSerializer

    def get_queryset(self):
        return customer_orders().filter(user=self.request.user)


class CustomerOrderListView(CustomerOrderMixin, generics.ListAPIView):
    """GET /api/orders  (own orders, newest first, paginated)"""


class CustomerOrderDetailView(CustomerOrderMixin, generics.RetrieveAPIView):
    """GET /api/orders/{id}"""

class CheckoutView(APIView):
    """POST /api/checkout  -> turns the cart into an order (201), or
    409 with the items that do not have enough stock, or 400 if the cart is empty.

    KAN-98: an optional Idempotency-Key header makes the request safe to retry.
    The first successful response is stored for (user, key); the same key
    returns that stored 201 response again and never creates a second order.
    Without the header the endpoint behaves as before.
    """

    permission_classes = [IsCustomer]

    def post(self, request):
        key = request.headers.get("Idempotency-Key", "").strip()
        if len(key) > IdempotencyKey.MAX_LENGTH:
            raise ValidationError(
                {"idempotency_key": [f"Must be at most {IdempotencyKey.MAX_LENGTH} characters."]}
            )

        try:
            with transaction.atomic():
                if key:
                    # Lock the user row so two requests with the same key run one
                    # after the other: the second one finds the stored response.
                    User.objects.select_for_update().filter(pk=request.user.pk).first()
                    stored = IdempotencyKey.objects.filter(user=request.user, key=key).first()
                    if stored is not None:
                        return Response(stored.response_json, status=status.HTTP_201_CREATED)

                serializer = CheckoutSerializer(data=request.data, context={"request": request})
                serializer.is_valid(raise_exception=True)
                order = checkout(
                    request.user,
                    serializer.validated_data["address"],
                    serializer.validated_data["payment_token"],
                )
                order = customer_orders().get(pk=order.pk)
                data = CustomerOrderSerializer(order).data
                if key:
                    IdempotencyKey.objects.create(
                        user=request.user,
                        key=key,
                        response_json=json.loads(json.dumps(data, cls=DjangoJSONEncoder)),
                    )
        except CheckoutError as exc:
            code = status.HTTP_409_CONFLICT if exc.problems else status.HTTP_400_BAD_REQUEST
            return Response({"detail": exc.message, "problems": exc.problems}, status=code)
        return Response(data, status=status.HTTP_201_CREATED)


class CustomerOrderCancelView(APIView):
    """POST /api/orders/{id}/cancel  -> 200 with the cancelled order,
    400 if the order is no longer processing, 404 if it is not the user's own."""

    permission_classes = [IsCustomer]

    def post(self, request, pk):
        try:
            cancel_order(pk, request.user)
        except Order.DoesNotExist:
            return Response({"detail": "Not found."}, status=status.HTTP_404_NOT_FOUND)
        except StatusChangeError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_400_BAD_REQUEST)
        order = customer_orders().get(pk=pk)
        return Response(CustomerOrderSerializer(order).data)


# --- KAN-81 (Req 16): refund requests -----------------------------------------


class CustomerRefundRequestView(APIView):
    """POST /api/orders/{id}/items/{item_id}/refund  body: {"quantity": 1, "reason": "..."}
    201 with the refund request; 400 if the order is not delivered, older than
    30 days or the quantity is too high; 404 if it is not the user's own order."""

    permission_classes = [IsCustomer]

    def post(self, request, pk, item_pk):
        serializer = RefundRequestInputSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        try:
            refund = request_refund(
                request.user,
                pk,
                item_pk,
                quantity=serializer.validated_data.get("quantity"),
                reason=serializer.validated_data.get("reason", ""),
            )
        except (Order.DoesNotExist, OrderItem.DoesNotExist):
            return Response({"detail": "Not found."}, status=status.HTTP_404_NOT_FOUND)
        except RefundError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_400_BAD_REQUEST)
        return Response(RefundRequestSerializer(refund).data, status=status.HTTP_201_CREATED)


class CustomerRefundListView(generics.ListAPIView):
    """GET /api/refunds  (own refund requests, newest first, paginated)"""

    permission_classes = [IsCustomer]
    serializer_class = RefundRequestSerializer

    def get_queryset(self):
        return RefundRequest.objects.filter(
            order_item__order__user=self.request.user
        ).select_related("order_item__product")
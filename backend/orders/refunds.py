"""
KAN-81 (Req 16): a customer asks for a refund of a delivered order item.

Rules:
- only the customer's own order (others -> Order.DoesNotExist -> 404)
- the order must be DELIVERED
- at most 30 days after the purchase (order.created_at)
- quantity <= bought quantity minus what is already refunded or waiting
- refund_amount = price paid (unit_price, discount included) x quantity
"""
from datetime import timedelta

from django.db import transaction
from django.utils import timezone

from .models import Order, RefundRequest

REFUND_WINDOW = timedelta(days=30)


class RefundError(Exception):
    pass


def refund_deadline(order):
    """Last moment a refund can be requested for this order."""
    return order.created_at + REFUND_WINDOW


def refundable_quantity(item, now=None):
    """
    How many of this item the customer can still ask to return right now.
    0 when the order is not delivered or the 30 days are over. The frontend
    shows the "Request refund" button only when this is > 0.
    """
    order = item.order
    now = now or timezone.now()
    if order.status != Order.Status.DELIVERED or now > refund_deadline(order):
        return 0
    return max(item.quantity - item.reserved_refund_quantity, 0)


@transaction.atomic
def request_refund(user, order_id, item_id, quantity=None, reason=""):
    # Lock the order: two clicks on "Request refund" at the same moment
    # cannot both pass the quantity check (Req 18). The sales manager's
    # approval locks the same row.
    order = Order.objects.select_for_update().get(pk=order_id, user=user)
    item = order.items.get(pk=item_id)  # OrderItem.DoesNotExist -> 404

    if order.status != Order.Status.DELIVERED:
        raise RefundError(
            f"Only delivered orders can be refunded (this order is '{order.status}')."
        )
    deadline = refund_deadline(order)
    if timezone.now() > deadline:
        raise RefundError(
            f"The 30-day refund period for this order ended on {deadline:%Y-%m-%d}."
        )

    available = refundable_quantity(item)
    if available == 0:
        raise RefundError("All of this item is already refunded or waiting for a decision.")
    if quantity is None:
        quantity = available  # default: return everything that is left
    if quantity > available:
        raise RefundError(f"You can return at most {available} of this item.")

    return RefundRequest.objects.create(
        order_item=item,
        quantity=quantity,
        refund_amount=item.unit_price * quantity,
        reason=reason,
    )
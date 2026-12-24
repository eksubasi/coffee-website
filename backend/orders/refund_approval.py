"""
KAN-82 (Req 16): the sales manager decides on a refund request.

Approve (only after the product was received back), all in one transaction:
- stock += quantity, popularity recalculated (the sale is undone, KAN-89)
- mock refund to the card the order was paid with (reference + last 4 digits)
- the request becomes APPROVED; when every item of the order is fully
  refunded, the order becomes REFUNDED
- after the commit, refund_approved is sent: KAN-82 email part (Emir)
  connects a receiver to it and emails the customer the refunded amount:

      from orders.refund_approval import refund_approved

      @receiver(refund_approved)
      def email_refund(sender, refund, **kwargs): ...

Reject: the request becomes REJECTED; its quantity can be requested again.
"""
from django.db import transaction
from django.db.models import F
from django.dispatch import Signal
from django.utils import timezone

from catalog.models import Product
from catalog.popularity import recompute_popularity

from .models import Order, RefundRequest

refund_approved = Signal()  # kwargs: refund


class RefundDecisionError(Exception):
    pass


def _lock_requested_refund(refund_id):
    """Lock the order first (same order as request_refund and cancel_order),
    then the refund, and check it is still waiting for a decision."""
    order_id = RefundRequest.objects.values_list(
        "order_item__order_id", flat=True
    ).get(pk=refund_id)  # RefundRequest.DoesNotExist -> 404
    order = Order.objects.select_for_update().get(pk=order_id)
    refund = RefundRequest.objects.select_for_update().get(pk=refund_id)
    if refund.status != RefundRequest.Status.REQUESTED:
        raise RefundDecisionError(f"This refund request was already {refund.status}.")
    return order, refund


def _decide(refund, new_status, manager, note):
    refund.status = new_status
    refund.decided_at = timezone.now()
    refund.decided_by = manager
    refund.decision_note = note


@transaction.atomic
def approve_refund(refund_id, manager, note=""):
    order, refund = _lock_requested_refund(refund_id)
    item = refund.order_item

    # Same row lock as checkout: a checkout of this product waits for us,
    # so the restored stock is never lost (Req 18).
    Product.objects.select_for_update().filter(pk=item.product_id).first()
    Product.objects.filter(pk=item.product_id).update(
        quantity_in_stock=F("quantity_in_stock") + refund.quantity,
    )

    # Mock refund: no real payment provider, so we only record where the
    # money "went". Orders made before checkout existed have no card.
    _decide(refund, RefundRequest.Status.APPROVED, manager, note)
    refund.refund_reference = f"RF-{refund.pk:06d}"
    refund.refunded_to_last4 = order.payment_token.last4 if order.payment_token else ""
    refund.save()
    # KAN-89: after the save, so the refunded units are no longer counted.
    recompute_popularity([item.product_id])

    items = order.items.prefetch_related("refund_requests")
    if all(i.refunded_quantity >= i.quantity for i in items):
        order.status = Order.Status.REFUNDED
        order.save(update_fields=["status", "updated_at"])

    transaction.on_commit(
        lambda: refund_approved.send(sender=RefundRequest, refund=refund)
    )
    return refund


@transaction.atomic
def reject_refund(refund_id, manager, note=""):
    _, refund = _lock_requested_refund(refund_id)
    _decide(refund, RefundRequest.Status.REJECTED, manager, note)
    refund.save()
    return refund
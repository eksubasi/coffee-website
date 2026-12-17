from django.db.models.signals import post_save
from django.dispatch import receiver

from .models import Delivery, OrderItem

import logging

from django.core.mail import send_mail

from .refund_approval import refund_approved

logger = logging.getLogger(__name__)


@receiver(post_save, sender=OrderItem, dispatch_uid="orders_create_delivery")
def create_delivery_for_order_item(sender, instance, created, raw=False, **kwargs):
    if not created or raw:
        return
    order = instance.order
    Delivery.objects.create(
        order_item=instance,
        customer=order.user,
        product=instance.product,
        quantity=instance.quantity,
        total_price=instance.total_price,
        delivery_address=order.address,
    )
@receiver(refund_approved, dispatch_uid="orders_send_refund_approval_email")
def send_refund_approval_email(sender, refund, **kwargs):
    order = refund.order_item.order

    try:
        send_mail(
            subject=f"Brewnook refund approved for order #{order.pk}",
            message=(
                f"Your refund of {refund.refund_amount:.2f} TRY "
                f"for order #{order.pk} has been approved.\n"
                f"Refund reference: {refund.refund_reference}"
            ),
            from_email=None,
            recipient_list=[order.user.email],
        )
    except Exception:
        logger.exception(
            "Refund approval email failed for refund %s", refund.pk
        )

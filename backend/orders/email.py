from django.conf import settings
from django.core.mail import EmailMessage

from .models import Order


STATUS_TEXT = {
    Order.Status.IN_TRANSIT: "in transit",
    Order.Status.DELIVERED: "delivered",
}


def send_order_status_email(order_id, recipient, status):
    subject = f"Your order #{order_id} is now {STATUS_TEXT[status]}"
    message = EmailMessage(
        subject=subject,
        body=f"{subject}.\n\nThank you for shopping with Brewnook.",
        from_email=settings.DEFAULT_FROM_EMAIL,
        to=[recipient],
    )
    if message.send(fail_silently=False) != 1:
        raise RuntimeError("Order status email was not accepted by the email backend.")
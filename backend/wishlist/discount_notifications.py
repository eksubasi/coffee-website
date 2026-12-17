import logging
from collections import defaultdict
from threading import Thread

from django.core.mail import send_mail
from django.dispatch import receiver

from catalog.models import apply_discount
from catalog.signals import discount_created

from .models import WishlistItem

logger = logging.getLogger(__name__)


def send_discount_emails(discount):
    items = (
        WishlistItem.objects.filter(
            product__discounts=discount,
            user__is_active=True,
        )
        .select_related("user", "product")
        .order_by("user_id", "product_id")
    )

    lines_by_user = defaultdict(list)
    emails_by_user = {}

    for item in items:
        product = item.product
        new_price = apply_discount(product.price, discount.rate)
        lines_by_user[item.user_id].append(
            f"{product.name}: {product.price:.2f} TRY → {new_price:.2f} TRY"
        )
        emails_by_user[item.user_id] = item.user.email

    for user_id, lines in lines_by_user.items():
        message = "Products on your Brewnook wishlist are included in a discount campaign:\n\n"
        message += "\n".join(lines)

        try:
            send_mail(
                subject="Brewnook discounts on your wishlist",
                message=message,
                from_email=None,
                recipient_list=[emails_by_user[user_id]],
            )
        except Exception:
            logger.exception(
                "Wishlist discount email failed for user %s, discount %s",
                user_id,
                discount.pk,
            )


@receiver(discount_created, dispatch_uid="wishlist.send_discount_emails")
def queue_discount_emails(sender, discount, **kwargs):
    Thread(target=send_discount_emails, args=(discount,), daemon=True).start()
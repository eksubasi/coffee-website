"""
KAN-76 -> KAN-77: sent after a discount campaign is saved (after the commit).

KAN-77 (wishlist email) connects a receiver here, so the discount code does
not need to know anything about email:

    from catalog.signals import discount_created

    @receiver(discount_created)
    def email_wishlist_users(sender, discount, **kwargs): ...
"""
from django.dispatch import Signal

discount_created = Signal()  # kwargs: discount
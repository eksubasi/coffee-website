from decimal import Decimal

from django.conf import settings
from django.core.exceptions import ValidationError
from django.db import models
from django.db.models import Q

class Order(models.Model):
    

    class Status(models.TextChoices):
        PROCESSING = "processing", "Processing"
        IN_TRANSIT = "in-transit", "In transit"
        DELIVERED = "delivered", "Delivered"
        CANCELLED = "cancelled", "Cancelled"
        REFUNDED = "refunded", "Refunded"

    user = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name="orders"
    )
    status = models.CharField(
        max_length=20, choices=Status.choices, default=Status.PROCESSING
    )
    address = models.TextField()
    # Card used to pay (KAN-41). Empty only for orders created before checkout existed.
    payment_token = models.ForeignKey(
        "payments.PaymentToken",
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="orders",
    )
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["-created_at", "-id"]
        indexes = [
            # KAN-100. user_id already has the index Django adds to every FK;
            # this one serves "my orders, newest first" in a single index scan.
            models.Index(fields=["user", "-created_at"], name="order_user_created_idx"),
            # Reports and the invoice/date-range screens filter by date.
            models.Index(fields=["created_at"], name="order_created_at_idx"),
        ]

    def __str__(self):
        return f"Order #{self.pk} ({self.status})"

    @property
    def total_price(self):
        """Sum of the item totals. Items cannot change, so neither can this."""
        return sum((item.total_price for item in self.items.all()), Decimal("0.00"))


class OrderItem(models.Model):

    PRICE_SNAPSHOT_FIELDS = ("unit_price", "discount_rate")


    order = models.ForeignKey(Order, on_delete=models.CASCADE, related_name="items")
    product = models.ForeignKey(
        "catalog.Product", on_delete=models.PROTECT, related_name="order_items"
    )
    quantity = models.PositiveIntegerField()
    unit_price = models.DecimalField(max_digits=10, decimal_places=2)

    discount_rate = models.DecimalField(
        max_digits=5, decimal_places=4, default=Decimal("0"))


    class Meta:
        constraints = [
            models.CheckConstraint(
                condition=Q(quantity__gte=1), name="order_item_quantity_positive"
            ),
            models.CheckConstraint(
                condition=Q(unit_price__gte=0), name="order_item_unit_price_non_negative"
            ),
            models.CheckConstraint(
                condition=Q(discount_rate__gte=0) & Q(discount_rate__lte=1),
                name="order_item_discount_rate_between_0_and_1",
            ),
        ]

    def __str__(self):
        return f"{self.quantity} x {self.product_id} (order #{self.order_id})"

    def save(self, *args, **kwargs):
        if self.pk is not None:
            saved = (
                OrderItem.objects.filter(pk=self.pk)
                .values(*self.PRICE_SNAPSHOT_FIELDS)
                .first()
            )
            if saved is not None:
                changed = [
                    field
                    for field in self.PRICE_SNAPSHOT_FIELDS
                    if getattr(self, field) != saved[field]
                ]
                if changed:
                    raise ValidationError(
                        f"Purchase-time prices cannot be changed: {', '.join(changed)}."
                    )
        super().save(*args, **kwargs)
    

    @property
    def total_price(self):
        return self.unit_price * self.quantity

    #  KAN-81 / KAN-82 (Req 16): refunds. Both use self.refund_requests.all(),
    #  so a prefetch_related("items__refund_requests") avoids extra queries.
    @property
    def refunded_quantity(self):
        """How many of this item were refunded (approved by the sales manager)."""
        return sum(
            refund.quantity
            for refund in self.refund_requests.all()
            if refund.status == RefundRequest.Status.APPROVED
        )

    @property
    def reserved_refund_quantity(self):
        """Refunded or still waiting for a decision: cannot be requested again."""
        return sum(
            refund.quantity
            for refund in self.refund_requests.all()
            if refund.status in RefundRequest.BLOCKING_STATUSES
        )


class Delivery(models.Model):
    """One delivery record per order item, handled by product managers.

    Created automatically when an OrderItem is created (see signals.py).
    Customer, product, quantity, price and address are copied so the record
    stays readable even if the order is edited later.
    """

    order_item = models.OneToOneField(
        OrderItem, on_delete=models.CASCADE, related_name="delivery"
    )
    customer = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name="deliveries"
    )
    product = models.ForeignKey(
        "catalog.Product", on_delete=models.PROTECT, related_name="deliveries"
    )
    quantity = models.PositiveIntegerField()
    total_price = models.DecimalField(max_digits=12, decimal_places=2)
    delivery_address = models.TextField()
    is_completed = models.BooleanField(default=False)
    completed_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["is_completed", "created_at", "id"]
        verbose_name_plural = "deliveries"

    def __str__(self):
        return f"Delivery #{self.pk} for order item #{self.order_item_id}"


class RefundRequest(models.Model):
    """
    KAN-81 (Req 16): a customer asks to return some of a delivered order item.
    KAN-82: the sales manager approves (stock back, mock refund to the card)
    or rejects it.

    refund_amount is the price PAID (OrderItem.unit_price, discount already
    applied) times quantity, so a product bought during a campaign is refunded
    at the discounted price even after the campaign ends.
    """

    class Status(models.TextChoices):
        REQUESTED = "requested", "Requested"
        APPROVED = "approved", "Approved"
        REJECTED = "rejected", "Rejected"

    # A rejected request frees its quantity again; the other two do not.
    BLOCKING_STATUSES = (Status.REQUESTED, Status.APPROVED)

    order_item = models.ForeignKey(
        OrderItem, on_delete=models.PROTECT, related_name="refund_requests"
    )
    quantity = models.PositiveIntegerField()
    refund_amount = models.DecimalField(max_digits=12, decimal_places=2)
    reason = models.TextField(blank=True)
    status = models.CharField(
        max_length=20, choices=Status.choices, default=Status.REQUESTED
    )
    created_at = models.DateTimeField(auto_now_add=True)

    # Filled in by the sales manager's decision (KAN-82).
    decided_at = models.DateTimeField(null=True, blank=True)
    decided_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="+",
    )
    decision_note = models.TextField(blank=True)
    # Mock refund to the card used for the order (no real payment provider).
    refund_reference = models.CharField(max_length=32, blank=True)
    refunded_to_last4 = models.CharField(max_length=4, blank=True)

    class Meta:
        ordering = ["-created_at", "-id"]
        constraints = [
            models.CheckConstraint(
                condition=Q(quantity__gte=1), name="refund_quantity_positive"
            ),
            models.CheckConstraint(
                condition=Q(refund_amount__gte=0), name="refund_amount_non_negative"
            ),
        ]

    def __str__(self):
        return f"Refund #{self.pk} ({self.status}) for order item #{self.order_item_id}"


class IdempotencyKey(models.Model):
    """KAN-98: remembers the response of a checkout sent with an Idempotency-Key
    header, so a retried or double-submitted request returns the same order
    instead of creating a second one. Keys are scoped per user."""

    MAX_LENGTH = 255

    user = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="idempotency_keys"
    )
    key = models.CharField(max_length=MAX_LENGTH)
    response_json = models.JSONField()
    created = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["user", "key"], name="idempotency_key_unique_per_user"),
        ]

    def __str__(self):
        return f"Idempotency key {self.key!r} for user {self.user_id}"

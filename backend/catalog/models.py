"""
Catalog models for Brewnook (KAN-22).

Req 9: every product has at least id, name, model, serial number, description,
quantity in stock, price, warranty status and distributor information.
Req 11: cost may be left empty -> it defaults to 50% of the sale price.
Req 7: products can be sorted by popularity (score: see catalog/popularity.py).
KAN-76 (Req 11): the sales manager sets prices and runs discount campaigns.
The original price is never changed by a discount; the discounted price is
computed from the discount that is active right now.
"""
from decimal import ROUND_HALF_UP, Decimal

from django.conf import settings
from django.contrib.postgres.indexes import GinIndex
from django.contrib.postgres.search import SearchVector, SearchVectorField
from django.db import models
from django.db.models import (
    DecimalField,
    ExpressionWrapper,
    F,
    Max,
    OuterRef,
    Q,
    Subquery,
    Value,
)
from django.db.models.functions import Coalesce
from django.utils import timezone

CENT = Decimal("0.01")
RATE_FIELD = DecimalField(max_digits=5, decimal_places=4)


def apply_discount(price, rate):
    """KAN-76: price after a discount, rounded to kuruş. 520 at 0.20 -> 416.00"""
    return (price * (Decimal("1") - rate)).quantize(CENT, rounding=ROUND_HALF_UP)


class Category(models.Model):
    name = models.CharField(max_length=100, unique=True)
    description = models.TextField(blank=True)

    class Meta:
        ordering = ["name"]
        verbose_name_plural = "categories"

    def __str__(self):
        return self.name


class ProductQuerySet(models.QuerySet):
    def with_current_discount(self, at=None):
        """
        KAN-76: adds current_discount_rate (0 when no discount) and
        current_price to every product in ONE SQL query, so the product list
        does not run one extra query per product. current_price is used for
        ?ordering=price; the exact (rounded) value comes from discounted_price.
        """
        at = at or timezone.now()
        best_rate = (
            Discount.objects.active(at)
            .filter(products=OuterRef("pk"))
            .order_by("-rate")
            .values("rate")[:1]
        )
        return self.annotate(
            current_discount_rate=Coalesce(
                Subquery(best_rate, output_field=RATE_FIELD),
                Value(Decimal("0")),
                output_field=RATE_FIELD,
            ),
            current_price=ExpressionWrapper(
                F("price") * (Value(Decimal("1")) - F("current_discount_rate")),
                output_field=DecimalField(max_digits=14, decimal_places=6),
            ),
        )


class Product(models.Model):
    class WarrantyStatus(models.TextChoices):
        NO_WARRANTY = "No warranty", "No warranty"
        UNDER_WARRANTY = "Under warranty", "Under warranty"

    #       Req 9 core fields
    # "id" is created automatically by Django (auto-increment primary key).
    name = models.CharField(max_length=200)
    # Model code is unique: the seed command upserts products by this value.
    model = models.CharField(max_length=100, unique=True)
    # SN-... for equipment, LOT-... for coffee
    serial_number = models.CharField(max_length=100)
    description = models.TextField()
    quantity_in_stock = models.PositiveIntegerField(default=0)
    price = models.DecimalField(max_digits=10, decimal_places=2)
    # Nullable on purpose: empty cost -> 50% of price (see effective_cost)
    cost = models.DecimalField(max_digits=10, decimal_places=2, null=True, blank=True)
    warranty_status = models.CharField(
        max_length=20, choices=WarrantyStatus.choices, default=WarrantyStatus.NO_WARRANTY
    )
    warranty_months = models.PositiveSmallIntegerField(default=0)
    distributor_name = models.CharField(max_length=200)
    distributor_contact = models.CharField(max_length=200, blank=True)

    category = models.ForeignKey(
        Category,
        on_delete=models.PROTECT,  # a category with products cannot be deleted by accident
        related_name="products",
    )
    # Path to the image file (e.g. "images/kenya-aa.jpg"), not an upload field
    image = models.CharField(max_length=255, blank=True)

    #  Optional coffee-specific fields 
    brand = models.CharField(max_length=100, blank=True)
    origin = models.CharField(max_length=100, blank=True)
    roast_date = models.DateField(null=True, blank=True)
    expiry_date = models.DateField(null=True, blank=True)
    # Free text because it varies by category: "250 g", "Hopper: 30 g", "Water tank: 1.5 L"
    weight_capacity = models.CharField(max_length=100, blank=True)

    #  Req 7: sort by popularity 
    # KAN-89: units sold in the last 90 days x 3 + view_count. Do not set these
    # two by hand, catalog/popularity.py keeps them up to date.
    popularity = models.PositiveIntegerField(default=0)
    view_count = models.PositiveIntegerField(default=0)

    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    # KAN-100: full-text search document, computed by PostgreSQL from name
    # (weight A) and description (weight B) and stored, so the GIN index below
    # can serve ?search= without recomputing to_tsvector per row.
    search_vector = models.GeneratedField(
        expression=SearchVector("name", weight="A", config="english")
        + SearchVector("description", weight="B", config="english"),
        output_field=SearchVectorField(),
        db_persist=True,
    )

    objects = ProductQuerySet.as_manager()

    class Meta:
        ordering = ["name"]
        indexes = [
            # KAN-100. category_id already has the index Django adds to every FK.
            GinIndex(fields=["search_vector"], name="product_search_vector_gin"),
            models.Index(fields=["price"], name="product_price_idx"),
            models.Index(fields=["popularity"], name="product_popularity_idx"),
        ]
        constraints = [ # req 17 example of defensive programming
            models.CheckConstraint(condition=Q(price__gte=0), name="product_price_non_negative"),
            # KAN-98: PositiveIntegerField already adds a >= 0 check in PostgreSQL;
            # this named constraint makes the rule explicit and testable.
            models.CheckConstraint(
                condition=Q(quantity_in_stock__gte=0), name="product_stock_non_negative"
            ),
            models.CheckConstraint(
                condition=Q(cost__isnull=True) | Q(cost__gte=0),
                name="product_cost_non_negative",
            ),
        ]

    def __str__(self):
        return f"{self.name} ({self.model})"

    @property
    def in_stock(self):
        """Out-of-stock products stay visible but cannot go into the cart (Req 7)."""
        return self.quantity_in_stock > 0

    @property
    def effective_cost(self):
        """Cost used for profit/loss (Req 11): given cost, or 50% of price."""
        if self.cost is not None:
            return self.cost
        return (self.price * Decimal("0.5")).quantize(Decimal("0.01"))

    #  KAN-76 (Req 11): discounts
    @property
    def discount_rate(self):
        """
        Rate of the discount active right now (0.2000 = 20%), 0 when none.
        If two campaigns overlap, the customer gets the higher one.
        Uses the value from with_current_discount() when the queryset has it,
        otherwise asks the database once and remembers the answer.
        """
        rate = getattr(self, "current_discount_rate", None)
        if rate is None:
            rate = (
                Discount.objects.active()
                .filter(products=self)
                .aggregate(best=Max("rate"))["best"]
            ) or Decimal("0")
            self.current_discount_rate = rate
        return rate

    @property
    def discounted_price(self):
        """Price the customer pays now. Equal to price when there is no discount."""
        return apply_discount(self.price, self.discount_rate)


class DiscountQuerySet(models.QuerySet):
    def active(self, at=None):
        """Campaigns running at this moment: starts_at <= now < ends_at."""
        at = at or timezone.now()
        return self.filter(starts_at__lte=at, ends_at__gt=at)


class Discount(models.Model):
    """
    KAN-76 (Req 11): a discount campaign created by the sales manager.
    One rate for the selected products between starts_at and ends_at.
    Product.price is NOT changed, so the original price comes back by itself
    when the campaign ends.
    """

    products = models.ManyToManyField(Product, related_name="discounts")
    # 0.2000 = 20%. Same format as OrderItem.discount_rate (KAN-40).
    rate = models.DecimalField(max_digits=5, decimal_places=4)
    starts_at = models.DateTimeField(default=timezone.now)
    ends_at = models.DateTimeField()
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="+",
    )
    created_at = models.DateTimeField(auto_now_add=True)

    objects = DiscountQuerySet.as_manager()

    class Meta:
        ordering = ["-starts_at", "-id"]
        constraints = [
            models.CheckConstraint(
                condition=Q(rate__gt=0) & Q(rate__lt=1),
                name="discount_rate_between_0_and_1",
            ),
            models.CheckConstraint(
                condition=Q(ends_at__gt=F("starts_at")),
                name="discount_ends_after_it_starts",
            ),
        ]

    def __str__(self):
        return f"{self.rate * 100:.0f}% ({self.starts_at:%Y-%m-%d} -> {self.ends_at:%Y-%m-%d})"

    @property
    def is_active(self):
        return self.starts_at <= timezone.now() < self.ends_at
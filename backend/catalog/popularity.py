"""
KAN-89 (Req 7): the popularity score behind "sort by popularity".

    popularity = units sold in the last 90 days x 3 + product views

- Units sold: cancelled orders do not count, approved refunds are subtracted.
- Views: GET /api/products/<id>/, counted once per product per session.

The score is stored in Product.popularity, so sorting stays one simple SQL
query. It is updated:
- on write: checkout, cancel, refund approval and product views
- by "python manage.py recompute_popularity": sales older than 90 days must
  drop out even when nobody buys anything. start.sh runs it on every start.
"""
from datetime import timedelta

from django.db import transaction
from django.db.models import F, Sum
from django.utils import timezone

from catalog.models import Product
from orders.models import Order, OrderItem, RefundRequest

SALES_WINDOW = timedelta(days=90)
SALE_WEIGHT = 3
VIEWED_SESSION_KEY = "viewed_products"


def _units_sold(product_ids):
    """{product_id: units sold in the last 90 days, minus refunded units}"""
    since = timezone.now() - SALES_WINDOW
    sold = dict(
        OrderItem.objects.filter(product_id__in=product_ids, order__created_at__gte=since)
        .exclude(order__status=Order.Status.CANCELLED)
        .values_list("product_id")
        .annotate(Sum("quantity"))
    )
    refunded = (
        RefundRequest.objects.filter(
            status=RefundRequest.Status.APPROVED,
            order_item__product_id__in=product_ids,
            order_item__order__created_at__gte=since,
        )
        .values_list("order_item__product_id")
        .annotate(Sum("quantity"))
    )
    for product_id, quantity in refunded:
        sold[product_id] = sold.get(product_id, 0) - quantity
    return sold


@transaction.atomic
def recompute_popularity(product_ids=None):
    """
    Recalculate the score from the orders (all products when no ids are given).
    Returns how many products changed.

    The rows are locked in id order, the same order checkout uses, so a sale
    or a view at the same moment is not lost and there is no deadlock (Req 18).
    """
    products = Product.objects.select_for_update().order_by("id")
    if product_ids is not None:
        products = products.filter(pk__in=product_ids)
    products = list(products)

    sold = _units_sold([product.pk for product in products])
    changed = 0
    for product in products:
        score = max(sold.get(product.pk, 0), 0) * SALE_WEIGHT + product.view_count
        if score != product.popularity:
            Product.objects.filter(pk=product.pk).update(popularity=score)
            changed += 1
    return changed


def record_view(session, product_id):
    """
    Count one view, at most once per product per session, so refreshing the
    page does not push a product up. Returns True if the view was counted.
    """
    viewed = session.get(VIEWED_SESSION_KEY, [])
    if product_id in viewed:
        return False
    session[VIEWED_SESSION_KEY] = [*viewed, product_id]
    # F() adds in the database, so two views at the same time both count.
    Product.objects.filter(pk=product_id).update(
        view_count=F("view_count") + 1, popularity=F("popularity") + 1
    )
    return True
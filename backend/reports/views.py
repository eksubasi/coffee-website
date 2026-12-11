"""KAN-79 (Req 12): revenue and profit/loss report for sales managers.

GET /api/manage/reports/revenue?from=YYYY-MM-DD&to=YYYY-MM-DD&bucket=day|week|month

Both days are included; days are UTC days, like the invoice listing (KAN-78).
Not logged in -> 401, any role other than sales manager -> 403, bad or
missing parameters -> 400. Each successful request is logged as
"report.revenue" in the audit log (KAN-85).

Per bucket and for the whole range:

- revenue: sum of unit_price x quantity of the items of non-cancelled orders
  placed in the bucket (unit_price is the purchase-time price, discount
  included), minus refund_total.
- refund_total: refund_amount of the refunds approved in the bucket
  (bucketed by decided_at, the day the money went back).
- cost: quantity x product.cost; when the product has no cost, 50% of the
  purchase-time unit price (Req 11), rounded to kuruş per unit.
- profit: revenue - cost (negative means a loss).
- order_count: non-cancelled orders placed in the bucket.

Every order is created only after a successful (mock) payment, so
"non-cancelled" is the same as "paid and not cancelled". Refunded orders stay
in the sales figures; their approved refunds are subtracted instead.

Week buckets start on Monday (ISO weeks), month buckets on the 1st. The first
and last bucket are clipped to the requested range: "start" and "end" in the
response are the days actually covered. Buckets without sales are returned
with zeros so a chart has no gaps.
"""

from datetime import date, datetime, time, timedelta, timezone as dt_timezone
from decimal import Decimal

from django.db.models import Count, DecimalField, F, Sum, Value
from django.db.models.functions import Coalesce, Round, Trunc
from rest_framework import serializers
from rest_framework.exceptions import ValidationError
from rest_framework.response import Response
from rest_framework.views import APIView

from accounts.permissions import IsSalesManager
from audit.mixins import AuditMixin
from invoices.manage_views import date_range
from orders.models import Order, OrderItem, RefundRequest

BUCKETS = ("day", "week", "month")
# One year of daily buckets; longer ranges must use week or month buckets.
MAX_BUCKETS = 366
CENT = Decimal("0.01")
ZERO = Decimal("0.00")
MONEY = DecimalField(max_digits=14, decimal_places=2)


class BucketSerializer(serializers.Serializer):
    bucket = serializers.ChoiceField(choices=BUCKETS)


def bucket_start(day, bucket):
    if bucket == "week":
        return day - timedelta(days=day.weekday())
    if bucket == "month":
        return day.replace(day=1)
    return day


def next_bucket(day, bucket):
    if bucket == "week":
        return day + timedelta(days=7)
    if bucket == "month":
        return date(day.year + day.month // 12, day.month % 12 + 1, 1)
    return day + timedelta(days=1)


def bucket_starts(start, end, bucket):
    """Start day of every bucket that overlaps [start, end]."""
    day = bucket_start(start, bucket)
    starts = []
    while day <= end:
        starts.append(day)
        if len(starts) > MAX_BUCKETS:
            raise ValidationError(
                {"bucket": f"At most {MAX_BUCKETS} buckets; choose a shorter range or a larger bucket."}
            )
        day = next_bucket(day, bucket)
    return starts


def utc_bounds(start, end):
    """[start 00:00 UTC, the day after end 00:00 UTC)."""
    return (
        datetime.combine(start, time.min, tzinfo=dt_timezone.utc),
        datetime.combine(end + timedelta(days=1), time.min, tzinfo=dt_timezone.utc),
    )


def truncated(field, bucket):
    return Trunc(field, bucket, tzinfo=dt_timezone.utc)


def sales_by_bucket(lower, upper, bucket):
    """{bucket start day: {sales, cost, order_count}} in one grouped query."""
    half_price = Round(F("unit_price") * Value(Decimal("0.5")), 2, output_field=MONEY)
    rows = (
        OrderItem.objects.filter(order__created_at__gte=lower, order__created_at__lt=upper)
        .exclude(order__status=Order.Status.CANCELLED)
        .annotate(period=truncated("order__created_at", bucket))
        .values("period")
        .annotate(
            sales=Sum(F("unit_price") * F("quantity"), output_field=MONEY),
            cost=Sum(
                F("quantity") * Coalesce(F("product__cost"), half_price, output_field=MONEY),
                output_field=MONEY,
            ),
            order_count=Count("order", distinct=True),
        )
        .order_by("period")
    )
    return {row["period"].date(): row for row in rows}


def refunds_by_bucket(lower, upper, bucket):
    """{bucket start day: approved refund total} in one grouped query."""
    rows = (
        RefundRequest.objects.filter(
            status=RefundRequest.Status.APPROVED,
            decided_at__gte=lower,
            decided_at__lt=upper,
        )
        .annotate(period=truncated("decided_at", bucket))
        .values("period")
        .annotate(total=Sum("refund_amount"))
        .order_by("period")
    )
    return {row["period"].date(): row["total"] for row in rows}


def money(value):
    return str((value or ZERO).quantize(CENT))


def figures(sales, refunds, cost, order_count):
    revenue = sales - refunds
    return {
        "order_count": order_count,
        "revenue": money(revenue),
        "refund_total": money(refunds),
        "cost": money(cost),
        "profit": money(revenue - cost),
    }


class RevenueReportView(AuditMixin, APIView):
    permission_classes = [IsSalesManager]
    # A report has no single target object; the entry holds the range and totals.
    audit_model = Order
    audit_actions = {"get": "report.revenue"}

    def get(self, request):
        start, end = date_range(request)
        params = BucketSerializer(data={"bucket": request.query_params.get("bucket", "day")})
        params.is_valid(raise_exception=True)
        bucket = params.validated_data["bucket"]
        starts = bucket_starts(start, end, bucket)

        lower, upper = utc_bounds(start, end)
        sales = sales_by_bucket(lower, upper, bucket)
        refunds = refunds_by_bucket(lower, upper, bucket)

        rows = []
        totals = {"sales": ZERO, "refunds": ZERO, "cost": ZERO, "order_count": 0}
        for first_day in starts:
            row = sales.get(first_day, {})
            values = {
                "sales": row.get("sales") or ZERO,
                "refunds": refunds.get(first_day) or ZERO,
                "cost": row.get("cost") or ZERO,
                "order_count": row.get("order_count", 0),
            }
            for key, value in values.items():
                totals[key] += value
            last_day = next_bucket(first_day, bucket) - timedelta(days=1)
            rows.append(
                {
                    "start": max(first_day, start).isoformat(),
                    "end": min(last_day, end).isoformat(),
                    **figures(**values),
                }
            )

        self.report = {
            "from": start.isoformat(),
            "to": end.isoformat(),
            "bucket": bucket,
            "currency": "TRY",
            "totals": figures(**totals),
        }
        return Response({**self.report, "buckets": rows})

    def audit_after(self, request, response, target):
        return getattr(self, "report", None)

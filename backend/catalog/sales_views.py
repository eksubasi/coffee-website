"""
KAN-76 (Req 11): sales-manager API for prices and discount campaigns.

Sales manager only. Not logged in -> 401, any other role -> 403.
No trailing slash, like the other manager endpoints.

GET    /api/manage/pricing                all products with price, discounted_price, discount_rate
PATCH  /api/manage/products/{id}/price    {"price": "549.00"}

GET    /api/manage/discounts              all campaigns, newest first (?active=true: running now)
POST   /api/manage/discounts              {"product_ids": [3, 5], "rate": "0.20", "ends_at": "..."}
GET    /api/manage/discounts/{id}
DELETE /api/manage/discounts/{id}         stop a campaign; prices go back to the original

A discount never changes Product.price. Orders already placed keep the price
they were bought at (OrderItem snapshot, KAN-40), so deleting a campaign is safe.
"""
from django.db import transaction
from django.shortcuts import get_object_or_404
from rest_framework import mixins, viewsets
from rest_framework.response import Response
from rest_framework.views import APIView

from accounts.permissions import IsSalesManager
from audit.mixins import AuditMixin
from catalog.models import Discount, Product
from catalog.serializers import (
    DiscountSerializer,
    PriceUpdateSerializer,
    SalesProductSerializer,
)
from catalog.signals import discount_created


class SalesPricingViewSet(mixins.ListModelMixin, viewsets.GenericViewSet):
    serializer_class = SalesProductSerializer
    permission_classes = [IsSalesManager]
    pagination_class = None  # price table shows every product

    def get_queryset(self):
        return (
            Product.objects.select_related("category")
            .with_current_discount()
            .order_by("name", "id")
        )


class PriceUpdateView(AuditMixin, APIView):
    permission_classes = [IsSalesManager]
    audit_model = Product  # KAN-85: log manager changes
    audit_actions = {"patch": "product.price"}

    def patch(self, request, pk):
        serializer = PriceUpdateSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)

        product = get_object_or_404(Product, pk=pk)
        product.price = serializer.validated_data["price"]
        # Only this column: a checkout running now may be changing stock.
        product.save(update_fields=["price", "updated_at"])

        product = Product.objects.select_related("category").with_current_discount().get(pk=pk)
        return Response(SalesProductSerializer(product).data)


class DiscountViewSet(
    AuditMixin,
    mixins.ListModelMixin,
    mixins.CreateModelMixin,
    mixins.RetrieveModelMixin,
    mixins.DestroyModelMixin,
    viewsets.GenericViewSet,
):
    serializer_class = DiscountSerializer
    permission_classes = [IsSalesManager]
    audit_model = Discount  # KAN-85: log manager changes
    audit_actions = {"create": "discount.create", "destroy": "discount.delete"}
    pagination_class = None
    lookup_value_regex = r"\d+"

    def get_queryset(self):
        queryset = Discount.objects.select_related("created_by").prefetch_related(
            "products__category"
        )
        if self.request.query_params.get("active") == "true":
            queryset = queryset.active()
        return queryset

    def perform_create(self, serializer):
        with transaction.atomic():
            discount = serializer.save(created_by=self.request.user)
            # KAN-77: wishlist emails start only after the campaign is saved.
            transaction.on_commit(
                lambda: discount_created.send(sender=Discount, discount=discount)
            )
"""
KAN-24 + KAN-25: public read-only catalog API.

GET /api/products/              paginated list, optional ?category=<id>
GET /api/products/?search=      search in name OR description (KAN-25); full-text
                                ranked by relevance when no ?ordering= is given (KAN-100)
GET /api/products/?ordering=    price | -price | popularity | -popularity (KAN-25)
                                price sorts by the price paid now, after discounts (KAN-76)
GET /api/products/<id>/         one product (counts as a view, KAN-89)
GET /api/categories/            all categories
"""
import re
from functools import reduce
from operator import and_

from django.contrib.postgres.search import SearchQuery, SearchRank
from django.db.models import Avg, Count, F, Q
from rest_framework import filters, viewsets
from rest_framework.exceptions import ValidationError
from rest_framework.pagination import PageNumberPagination
from rest_framework.permissions import AllowAny

from catalog.models import Category, Product
from catalog.popularity import record_view
from catalog.serializers import CategorySerializer, ProductSerializer


class ProductPagination(PageNumberPagination):
    page_size = 12                      # 12 cards fit a 3x4 or 4x3 grid
    page_size_query_param = "page_size"  # frontend may ask ?page_size=24
    max_page_size = 100                  # but never more than 100 at once


class ProductSearchFilter(filters.SearchFilter):
    """
    KAN-100: PostgreSQL full-text search over Product.search_vector (name
    weighted above description, GIN indexed), ranked with SearchRank.

    The KAN-25 contract still holds: every word must appear in the name or
    the description, case-insensitive. Each word is also matched as a prefix
    ("kenya" finds "Kenya", "grind" finds "grinder"), and a plain substring
    match is kept as a fallback so partial words still find what they found
    before. The rank is exposed as "search_rank" for StableOrderingFilter.
    """

    WORD = re.compile(r"\w+", re.UNICODE)

    def filter_queryset(self, request, queryset, view):
        words = self.WORD.findall(request.query_params.get(self.search_param, ""))
        if not words:
            return queryset
        # Only \w characters reach the raw tsquery, so user input cannot
        # inject tsquery operators.
        query = SearchQuery(
            " & ".join(f"{word}:*" for word in words), search_type="raw", config="english"
        )
        substring = reduce(
            and_, (Q(name__icontains=word) | Q(description__icontains=word) for word in words)
        )
        return queryset.annotate(
            search_rank=SearchRank(F("search_vector"), query)
        ).filter(Q(search_vector=query) | substring)


class StableOrderingFilter(filters.OrderingFilter):
    """
    Adds "id" as a tie-breaker. Without it, products with the same price or
    popularity could swap places between pages, so a product might appear
    on page 1 and again on page 2 (or never).
    """

    # KAN-76: "price" in the URL sorts by the discounted price the customer
    # actually pays (annotated by Product.objects.with_current_discount()).
    FIELD_MAP = {"price": "current_price", "-price": "-current_price"}

    def get_ordering(self, request, queryset, view):
        # KAN-100: a search without an explicit ?ordering= lists the most
        # relevant products first; price/popularity sorting still wins.
        if not request.query_params.get(self.ordering_param) and "search_rank" in queryset.query.annotations:
            return ["-search_rank", "name", "id"]
        ordering = super().get_ordering(request, queryset, view)
        if not ordering:
            return ordering
        return [*(self.FIELD_MAP.get(field, field) for field in ordering), "id"]


class ProductViewSet(viewsets.ReadOnlyModelViewSet):
    """Read-only: customers can view products but never change them here."""

    serializer_class = ProductSerializer
    permission_classes = [AllowAny]  # Req 4: browsing does not require login
    pagination_class = ProductPagination

    # KAN-25 (Req 7). Out-of-stock products are NOT filtered out anywhere,
    # so they still show up in search results; the frontend only disables
    # "Add to cart" using the in_stock field.
    filter_backends = [ProductSearchFilter, StableOrderingFilter]
    search_fields = ["name", "description"]  # see ProductSearchFilter (full-text + substring)
    ordering_fields = ["price", "popularity"]  # anything else in ?ordering= is ignored
    ordering = ["name"]                        # default when no ?ordering= is given

    def get_queryset(self):
        # select_related loads each product's category in the same SQL query
        # (avoids one extra query per product, the "N+1" problem)
        queryset = (
            Product.objects.select_related("category")
            # KAN-76: discount rate + discounted price in the same query
            .with_current_discount()
            # KAN-56 (Req 5): average stars and number of ratings, computed in
            # the same query instead of one extra query per product.
            .annotate(average_rating=Avg("ratings__score"), rating_count=Count("ratings"))
        )

        category_id = self.request.query_params.get("category")
        if category_id is not None:
            if not category_id.isdigit():
                raise ValidationError({"category": "Must be a category id (integer)."})
            queryset = queryset.filter(category_id=int(category_id))
        return queryset

    def retrieve(self, request, *args, **kwargs):
        # KAN-89: opening a product page makes it more popular. An unknown id
        # already raised 404 in super(), so only real products are counted.
        response = super().retrieve(request, *args, **kwargs)
        record_view(request.session, response.data["id"])
        return response


class CategoryViewSet(viewsets.ReadOnlyModelViewSet):
    queryset = Category.objects.all()
    serializer_class = CategorySerializer
    permission_classes = [AllowAny]
    pagination_class = None  # only 7 categories: return them all at once
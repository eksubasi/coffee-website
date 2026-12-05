"""GET /api/manage/audit-log  (KAN-85)

Sales and product managers, read-only, newest first, paginated.
Optional filters: ?action=product.update&target_type=catalog.product&target_id=7
"""

from rest_framework import generics

from accounts.permissions import IsProductManager, IsSalesManager

from .models import AuditLog
from .serializers import AuditLogSerializer

FILTERS = ("action", "target_type", "target_id")


class AuditLogListView(generics.ListAPIView):
    permission_classes = [IsSalesManager | IsProductManager]
    serializer_class = AuditLogSerializer

    def get_queryset(self):
        queryset = AuditLog.objects.select_related("actor")
        for name in FILTERS:
            value = self.request.query_params.get(name)
            if value:
                queryset = queryset.filter(**{name: value})
        return queryset

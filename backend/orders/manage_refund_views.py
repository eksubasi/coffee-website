"""
KAN-82 (Req 16): sales-manager refund queue.

Sales manager only. Not logged in -> 401, any other role -> 403.

GET   /api/manage/refunds[?status=requested|approved|rejected]   newest first
GET   /api/manage/refunds/{id}
PATCH /api/manage/refunds/{id}
      {"decision": "approve", "received": true, "note": "..."}
      {"decision": "reject", "note": "..."}
      409 if the request was already decided.
"""
from rest_framework import generics, serializers, status
from rest_framework.exceptions import ValidationError
from rest_framework.response import Response

from accounts.permissions import IsSalesManager
from audit.mixins import AuditMixin

from .models import RefundRequest
from .refund_approval import RefundDecisionError, approve_refund, reject_refund
from .serializers import RefundRequestSerializer


class ManageRefundSerializer(RefundRequestSerializer):
    customer_email = serializers.EmailField(
        source="order_item.order.user.email", read_only=True
    )
    order_created_at = serializers.DateTimeField(
        source="order_item.order.created_at", read_only=True
    )
    decided_by = serializers.EmailField(source="decided_by.email", read_only=True, default=None)

    class Meta(RefundRequestSerializer.Meta):
        fields = [
            *RefundRequestSerializer.Meta.fields,
            "customer_email", "order_created_at", "decided_by",
        ]
        read_only_fields = fields


class RefundDecisionSerializer(serializers.Serializer):
    decision = serializers.ChoiceField(choices=["approve", "reject"])
    # Req 16: the refund is authorized only after the product is back in the store.
    received = serializers.BooleanField(required=False, default=False)
    note = serializers.CharField(required=False, allow_blank=True, max_length=1000, default="")

    def validate(self, attrs):
        if attrs["decision"] == "approve" and not attrs["received"]:
            raise serializers.ValidationError(
                {"received": "Confirm that the product was received back before approving."}
            )
        return attrs


def manage_refunds():
    return RefundRequest.objects.select_related(
        "order_item__product", "order_item__order__user", "decided_by"
    )


class ManageRefundListView(generics.ListAPIView):
    permission_classes = [IsSalesManager]
    serializer_class = ManageRefundSerializer
    pagination_class = None  # the queue is short; the UI filters by status

    def get_queryset(self):
        queryset = manage_refunds()
        wanted = self.request.query_params.get("status")
        if wanted is not None:
            if wanted not in RefundRequest.Status.values:
                raise ValidationError({"status": "Use requested, approved or rejected."})
            queryset = queryset.filter(status=wanted)
        return queryset


class ManageRefundDetailView(AuditMixin, generics.RetrieveAPIView):
    permission_classes = [IsSalesManager]
    audit_model = RefundRequest  # KAN-85: log manager decisions
    audit_actions = {"patch": lambda request: f"refund.{request.data['decision']}"}
    serializer_class = ManageRefundSerializer

    def get_queryset(self):
        return manage_refunds()

    def patch(self, request, pk):
        self.get_object()  # 404 if it does not exist
        serializer = RefundDecisionSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data

        decide = approve_refund if data["decision"] == "approve" else reject_refund
        try:
            decide(pk, request.user, note=data["note"])
        except RefundDecisionError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_409_CONFLICT)
        return Response(ManageRefundSerializer(manage_refunds().get(pk=pk)).data)
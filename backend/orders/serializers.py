from django.urls import reverse
from rest_framework import serializers

from payments.models import PaymentToken

from .models import Delivery, Order, OrderItem, RefundRequest
from .refunds import refund_deadline, refundable_quantity


class DeliverySerializer(serializers.ModelSerializer):
    order_id = serializers.IntegerField(source="order_item.order_id", read_only=True)
    customer_email = serializers.EmailField(source="customer.email", read_only=True)
    product_name = serializers.CharField(source="product.name", read_only=True)
    # Order-level info for the product manager's deliveries screen (KAN-60/61): the status
    # dropdown needs the current status, and each row links to the order's invoice PDF.
    order_status = serializers.CharField(source="order_item.order.status", read_only=True)
    ordered_at = serializers.DateTimeField(source="order_item.order.created_at", read_only=True)
    invoice_id = serializers.SerializerMethodField()
    invoice_number = serializers.SerializerMethodField()

    class Meta:
        model = Delivery
        fields = [
            "id",
            "order_id",
            "order_item",
            "customer",
            "customer_email",
            "product",
            "product_name",
            "quantity",
            "total_price",
            "delivery_address",
            "is_completed",
            "completed_at",
            "order_status",
            "ordered_at",
            "invoice_id",
            "invoice_number",
        ]
        read_only_fields = fields

    @staticmethod
    def _invoice(delivery):
        # Not every order has an invoice (e.g. orders created in tests or before KAN-43).
        return getattr(delivery.order_item.order, "invoice", None)

    def get_invoice_id(self, delivery):
        invoice = self._invoice(delivery)
        return invoice.pk if invoice else None

    def get_invoice_number(self, delivery):
        invoice = self._invoice(delivery)
        return invoice.number if invoice else None


class OrderStatusSerializer(serializers.Serializer):
    status = serializers.ChoiceField(choices=Order.Status.choices)


class OrderSerializer(serializers.ModelSerializer):
    class Meta:
        model = Order
        fields = ["id", "user", "status", "address", "created_at", "updated_at"]
        read_only_fields = fields

        
class RefundBriefSerializer(serializers.ModelSerializer):
    """KAN-81: refund requests shown under each item in the order history."""

    class Meta:
        model = RefundRequest
        fields = ["id", "status", "quantity", "refund_amount", "created_at"]
        read_only_fields = fields


class CustomerOrderItemSerializer(serializers.ModelSerializer):
    product_name = serializers.CharField(source="product.name", read_only=True)
    total_price = serializers.DecimalField(max_digits=12, decimal_places=2, read_only=True)
    # KAN-81 (Req 16): "Request refund" button is shown only when > 0.
    refundable_quantity = serializers.SerializerMethodField()
    refunded_quantity = serializers.IntegerField(read_only=True)
    refunds = RefundBriefSerializer(source="refund_requests", many=True, read_only=True)

    class Meta:
        model = OrderItem
        fields = [
            "id",
            "product",
            "product_name",
            "quantity",
            "unit_price",
            "discount_rate",
            "total_price",
            "refundable_quantity",
            "refunded_quantity",
            "refunds",
        ]
        read_only_fields = fields

    def get_refundable_quantity(self, item):
        return refundable_quantity(item)


class CustomerOrderSerializer(serializers.ModelSerializer):
    """What a customer sees for their own orders (KAN-40)."""

    items = CustomerOrderItemSerializer(many=True, read_only=True)
    total_price = serializers.DecimalField(max_digits=12, decimal_places=2, read_only=True)

    invoice_id = serializers.SerializerMethodField()
    invoice_pdf_url = serializers.SerializerMethodField()
    invoice = serializers.SerializerMethodField()
    # KAN-81: last moment a refund can be requested (purchase + 30 days).
    refund_deadline = serializers.SerializerMethodField()

    def get_refund_deadline(self, obj):
        return refund_deadline(obj).isoformat()

    def get_invoice(self, obj):
        invoice = getattr(obj, "invoice", None)
        if invoice is None:
            return None

        return {
            "number": invoice.number,
            "issued_at": invoice.issued_at.isoformat(),
            "customer_name": invoice.customer_name,
            "customer_email": invoice.customer_email,
            "tax_id": invoice.tax_id,
            "billing_address": invoice.billing_address,
            "line_items": invoice.line_items,
            "total": str(invoice.total),
            "currency": invoice.currency,
        }

    def get_invoice_id(self, obj):
        invoice = getattr(obj, "invoice", None)
        return invoice.pk if invoice is not None else None

    def get_invoice_pdf_url(self, obj):
        invoice_id = self.get_invoice_id(obj)
        if invoice_id is None:
            return None

        return reverse("invoice-pdf", kwargs={"pk": invoice_id})

    class Meta:
        model = Order
        fields = [
            "id", "status", "address", "total_price", "items", "created_at", "updated_at",
            "invoice_id", "invoice_pdf_url", "invoice", "refund_deadline",
        ]
        read_only_fields = fields
    
        
class CheckoutSerializer(serializers.Serializer):
    """Body of POST /api/checkout:
    {"payment_token": "<from POST /api/payments/mock>", "address": "..."}
    address is optional; the customer's home address is used when it is empty."""

    payment_token = serializers.CharField()
    address = serializers.CharField(required=False, allow_blank=True)

    def validate_payment_token(self, value):
        user = self.context["request"].user
        token = PaymentToken.objects.filter(user=user, token=value).first()
        if token is None:
            raise serializers.ValidationError("Unknown payment token. Pay first.")
        return token

    def validate(self, data):
        address = data.get("address", "").strip() or self.context["request"].user.home_address
        if not address:
            raise serializers.ValidationError({"address": "A delivery address is required."})
        data["address"] = address
        return data


# --- KAN-81: refund requests (customer) ---------------------------------------


class RefundRequestInputSerializer(serializers.Serializer):
    """Body of POST /api/orders/{id}/items/{item_id}/refund.
    {"quantity": 1, "reason": "..."}; both optional. Without quantity,
    everything still returnable of that item is requested."""

    quantity = serializers.IntegerField(min_value=1, required=False)
    reason = serializers.CharField(required=False, allow_blank=True, max_length=1000)


class RefundRequestSerializer(serializers.ModelSerializer):
    order_id = serializers.IntegerField(source="order_item.order_id", read_only=True)
    product = serializers.IntegerField(source="order_item.product_id", read_only=True)
    product_name = serializers.CharField(source="order_item.product.name", read_only=True)
    unit_price = serializers.DecimalField(
        source="order_item.unit_price", max_digits=10, decimal_places=2, read_only=True
    )
    discount_rate = serializers.DecimalField(
        source="order_item.discount_rate", max_digits=5, decimal_places=4, read_only=True
    )

    class Meta:
        model = RefundRequest
        fields = [
            "id", "order_id", "order_item", "product", "product_name",
            "quantity", "unit_price", "discount_rate", "refund_amount",
            "status", "reason", "created_at",
            "decided_at", "decision_note", "refund_reference", "refunded_to_last4",
        ]
        read_only_fields = fields
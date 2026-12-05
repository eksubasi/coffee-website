"""KAN-78 (Req 12): manager invoice listing by date range and bulk PDF export.

Sales and product managers (the same roles that may download a single invoice
PDF). Not logged in -> 401, any other role -> 403.

GET /api/manage/invoices?from=YYYY-MM-DD&to=YYYY-MM-DD
    Invoices issued in the range, both days included (UTC dates), newest
    first, paginated.
GET /api/manage/invoices/export.pdf?from=YYYY-MM-DD&to=YYYY-MM-DD
    One printable PDF with every invoice in the range, oldest first.
    At most MAX_EXPORT invoices; 400 above that, and 400 when the range is
    empty (a PDF without pages is not printable). Logged as "invoice.export".
"""

from io import BytesIO

from django.http import HttpResponse
from pypdf import PdfReader, PdfWriter
from rest_framework import generics, serializers, status
from rest_framework.exceptions import ValidationError
from rest_framework.response import Response
from rest_framework.views import APIView

from accounts.permissions import IsProductManager, IsSalesManager
from audit.mixins import AuditMixin

from .models import Invoice
from .pdf import render_invoice_pdf

MAX_EXPORT = 500


class DateRangeSerializer(serializers.Serializer):
    # "from" is a Python keyword, so the fields are mapped by name below.
    start = serializers.DateField(input_formats=["%Y-%m-%d"])
    end = serializers.DateField(input_formats=["%Y-%m-%d"])

    def validate(self, attrs):
        if attrs["start"] > attrs["end"]:
            raise serializers.ValidationError({"from": "'from' must not be after 'to'."})
        return attrs


def date_range(request):
    params = request.query_params
    serializer = DateRangeSerializer(data={"start": params.get("from"), "end": params.get("to")})
    if not serializer.is_valid():
        errors = {
            {"start": "from", "end": "to"}.get(field, field): messages
            for field, messages in serializer.errors.items()
        }
        raise ValidationError(errors)
    return serializer.validated_data["start"], serializer.validated_data["end"]


def invoices_in_range(request):
    start, end = date_range(request)
    queryset = Invoice.objects.filter(issued_at__date__gte=start, issued_at__date__lte=end)
    return start, end, queryset


class ManageInvoiceSerializer(serializers.ModelSerializer):
    order_id = serializers.IntegerField(read_only=True)

    class Meta:
        model = Invoice
        fields = [
            "id", "number", "customer_name", "customer_email",
            "total", "currency", "issued_at", "order_id",
        ]
        read_only_fields = fields


class ManageInvoiceListView(generics.ListAPIView):
    permission_classes = [IsSalesManager | IsProductManager]
    serializer_class = ManageInvoiceSerializer

    def get_queryset(self):
        return invoices_in_range(self.request)[2]


class ManageInvoiceExportView(AuditMixin, APIView):
    permission_classes = [IsSalesManager | IsProductManager]
    audit_model = Invoice
    audit_actions = {"get": "invoice.export"}

    def get(self, request):
        start, end, queryset = invoices_in_range(request)
        count = queryset.count()
        if count == 0:
            return Response(
                {"detail": "No invoices in this range."}, status=status.HTTP_400_BAD_REQUEST
            )
        if count > MAX_EXPORT:
            return Response(
                {
                    "detail": f"{count} invoices in this range; at most {MAX_EXPORT} "
                    "can be exported at once. Choose a shorter range."
                },
                status=status.HTTP_400_BAD_REQUEST,
            )

        invoices = list(queryset.order_by("issued_at", "id"))
        writer = PdfWriter()
        for invoice in invoices:
            writer.append(PdfReader(BytesIO(render_invoice_pdf(invoice))))
        # Every rendered invoice embeds the same fonts; keep them only once.
        writer.compress_identical_objects(remove_duplicates=True, remove_unreferenced=True)
        output = BytesIO()
        writer.write(output)

        self.exported = {
            "from": start.isoformat(),
            "to": end.isoformat(),
            "count": len(invoices),
            "invoice_ids": [invoice.pk for invoice in invoices],
        }
        response = HttpResponse(output.getvalue(), content_type="application/pdf")
        response["Content-Disposition"] = (
            f'attachment; filename="invoices_{start.isoformat()}_{end.isoformat()}.pdf"'
        )
        response["Cache-Control"] = "private, no-store"
        response["X-Content-Type-Options"] = "nosniff"
        return response

    def audit_after(self, request, response, target):
        return getattr(self, "exported", None)

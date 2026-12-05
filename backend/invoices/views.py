from django.http import HttpResponse
from django.shortcuts import get_object_or_404
from rest_framework.exceptions import PermissionDenied
from rest_framework.permissions import IsAuthenticated
from rest_framework.views import APIView

from accounts.models import User

from .models import Invoice
from .pdf import render_invoice_pdf


class InvoicePDFView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request, pk):
        invoices = Invoice.objects.select_related("order")
        role = request.user.role
        if role == User.Role.CUSTOMER:
            # Another customer's invoice is a 404, not a 403, so invoice ids
            # of other users are not confirmed (KAN-73).
            invoices = invoices.filter(order__user=request.user)
        elif role not in {User.Role.SALES_MANAGER, User.Role.PRODUCT_MANAGER}:
            raise PermissionDenied("You cannot access this invoice.")
        invoice = get_object_or_404(invoices, pk=pk)

        response = HttpResponse(
            render_invoice_pdf(invoice),
            content_type="application/pdf",
        )
        response["Content-Disposition"] = (
            f'attachment; filename="{invoice.number}.pdf"'
        )
        response["Cache-Control"] = "private, no-store"
        response["X-Content-Type-Options"] = "nosniff"
        return response
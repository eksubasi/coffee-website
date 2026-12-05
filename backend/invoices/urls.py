from django.urls import path

from .manage_views import ManageInvoiceExportView, ManageInvoiceListView
from .views import InvoicePDFView

urlpatterns = [
    path(
        "invoices/<int:pk>/pdf",
        InvoicePDFView.as_view(),
        name="invoice-pdf",
    ),
    # KAN-78: manager listing by date range and bulk export
    path("manage/invoices", ManageInvoiceListView.as_view(), name="manage-invoice-list"),
    path(
        "manage/invoices/export.pdf",
        ManageInvoiceExportView.as_view(),
        name="manage-invoice-export",
    ),
]
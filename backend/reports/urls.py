from django.urls import path

from .views import RevenueReportView

urlpatterns = [
    # KAN-79: revenue and profit/loss report (sales managers)
    path("manage/reports/revenue", RevenueReportView.as_view(), name="manage-report-revenue"),
]

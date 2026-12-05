from django.urls import path

from .views import AuditLogListView

urlpatterns = [
    path("manage/audit-log", AuditLogListView.as_view(), name="audit-log"),
]

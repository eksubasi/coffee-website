from rest_framework import serializers

from .models import AuditLog


class AuditLogSerializer(serializers.ModelSerializer):
    actor_email = serializers.EmailField(source="actor.email", read_only=True, default=None)

    class Meta:
        model = AuditLog
        fields = [
            "id", "created_at", "actor", "actor_email", "action",
            "target_type", "target_id", "before", "after",
        ]
        read_only_fields = fields

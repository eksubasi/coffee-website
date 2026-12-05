"""Write audit log entries for manager actions (KAN-85)."""

import json

from django.core.serializers.json import DjangoJSONEncoder
from django.db import models

from core.fields import EncryptedTextField

from .models import AuditLog


def snapshot(obj):
    """A JSON-safe dict of the object's fields, or None.

    Encrypted fields are left out so the audit log never holds decrypted
    personal data.
    """
    if obj is None:
        return None
    data = {}
    for field in obj._meta.concrete_fields:
        if isinstance(field, EncryptedTextField):
            continue
        value = getattr(obj, field.attname)
        if isinstance(field, models.FileField):
            value = value.name if value else ""
        data[field.attname] = value
    for field in obj._meta.many_to_many:
        data[field.name] = sorted(getattr(obj, field.name).values_list("pk", flat=True))
    return json.loads(json.dumps(data, cls=DjangoJSONEncoder))


def record(actor, action, model, target_id, before=None, after=None):
    return AuditLog.objects.create(
        actor=actor if getattr(actor, "is_authenticated", False) else None,
        action=action,
        target_type=model._meta.label_lower,
        target_id="" if target_id is None else str(target_id),
        before=before,
        after=after,
    )

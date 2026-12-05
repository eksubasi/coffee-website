"""Drop-in mixin that logs a DRF view's successful write actions (KAN-85).

Usage (put the mixin first)::

    class OrderStatusView(AuditMixin, APIView):
        audit_model = Order
        audit_actions = {"patch": "order.status"}

``audit_actions`` is keyed by the viewset action (``create``, ``update``,
``partial_update``, ``destroy`` or a custom ``@action``) or, for plain views,
the lower-case HTTP method. A value may be a callable ``f(request) -> str``.
The target's state is captured after the permission checks and again after a
2xx response; failed or denied requests are not logged. Override
``audit_after()`` to log something other than the target's state, e.g. for
actions without a single target object.
"""

from .services import record, snapshot


class AuditMixin:
    audit_model = None
    audit_actions: dict = {}
    audit_lookup_kwarg = "pk"

    def _audit_action_key(self, request):
        action = getattr(self, "action", None)
        if action in self.audit_actions:
            return action
        method = request.method.lower()
        return method if method in self.audit_actions else None

    def _audit_target(self, pk):
        if pk is None:
            return None
        return self.audit_model._default_manager.filter(pk=pk).first()

    def audit_after(self, request, response, target):
        return snapshot(target)

    def initial(self, request, *args, **kwargs):
        super().initial(request, *args, **kwargs)
        self._audit = None
        key = self._audit_action_key(request)
        if key is not None:
            pk = kwargs.get(self.audit_lookup_kwarg)
            self._audit = (key, pk, snapshot(self._audit_target(pk)))

    def finalize_response(self, request, response, *args, **kwargs):
        audit = getattr(self, "_audit", None)
        if audit is not None and 200 <= response.status_code < 300:
            key, pk, before = audit
            if pk is None and isinstance(getattr(response, "data", None), dict):
                pk = response.data.get("id")  # create: the new object's id
            action = self.audit_actions[key]
            if callable(action):
                action = action(request)
            after = self.audit_after(request, response, self._audit_target(pk))
            record(request.user, action, self.audit_model, pk, before, after)
        return super().finalize_response(request, response, *args, **kwargs)

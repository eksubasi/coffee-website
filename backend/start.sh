#!/usr/bin/env bash
set -euo pipefail
export DJANGO_SETTINGS_MODULE="${DJANGO_SETTINGS_MODULE:-config.settings.prod}"

python manage.py migrate --noinput


# KAN-71: demo accounts for every role must exist on the deployed site.
# Set DEMO_RESET_ON_START=true in Render for one deploy to also reseed the
# catalog and recreate the delivered demo order, then set it back to false.
if [ "${DEMO_RESET_ON_START:-false}" = "true" ]; then
  EMAIL_BACKEND=django.core.mail.backends.dummy.EmailBackend python manage.py demo_reset --yes
else
  python manage.py seed_users
fi

exec daphne \
  -b 0.0.0.0 \
  -p "${PORT:-8000}" \
  config.asgi:application
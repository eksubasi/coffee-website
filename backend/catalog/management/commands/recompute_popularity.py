"""
KAN-89: python manage.py recompute_popularity

Recalculates the popularity of every product, so sales older than 90 days stop
counting. Safe to run at any time, e.g. once a night.
"""
from django.core.management.base import BaseCommand

from catalog.popularity import recompute_popularity


class Command(BaseCommand):
    help = "Recalculate product popularity (units sold in 90 days x 3 + views)."

    def handle(self, *args, **options):
        changed = recompute_popularity()
        self.stdout.write(self.style.SUCCESS(f"Popularity updated for {changed} product(s)."))
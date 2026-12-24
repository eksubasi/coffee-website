"""KAN-92: 50 concurrent users browsing the store.

Run (while checkout_race.py fires the parallel checkouts):

    locust -f loadtest/locustfile.py --host https://brewnook.onrender.com \
        --headless -u 50 -r 10 -t 3m --csv loadtest/results/browse

Browsing needs no login, so the login throttle does not affect it.
"""

import random

from locust import HttpUser, between, task

SEARCH_TERMS = ["coffee", "kenya", "chocolate", "grinder", "filter", "espresso"]
ORDERINGS = ["price", "-price", "-popularity"]


class Browser(HttpUser):
    wait_time = between(1, 3)

    def on_start(self):
        self.product_ids = []
        self.category_ids = []
        response = self.client.get("/api/products/?page_size=100", name="/api/products/")
        if response.ok:
            self.product_ids = [p["id"] for p in response.json()["results"]]
        response = self.client.get("/api/categories/", name="/api/categories/")
        if response.ok:
            data = response.json()
            items = data["results"] if isinstance(data, dict) else data
            self.category_ids = [c["id"] for c in items]

    @task(4)
    def product_list(self):
        ordering = random.choice(ORDERINGS)
        self.client.get(f"/api/products/?ordering={ordering}", name="/api/products/?ordering")

    @task(4)
    def product_detail(self):
        if self.product_ids:
            pid = random.choice(self.product_ids)
            self.client.get(f"/api/products/{pid}/", name="/api/products/[id]/")

    @task(2)
    def category(self):
        if self.category_ids:
            cid = random.choice(self.category_ids)
            self.client.get(f"/api/products/?category={cid}", name="/api/products/?category")

    @task(2)
    def search(self):
        term = random.choice(SEARCH_TERMS)
        self.client.get(f"/api/products/?search={term}", name="/api/products/?search")

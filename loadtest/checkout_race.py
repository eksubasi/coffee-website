"""KAN-92: 10 customers check out the last Guatemala Antigua at the same moment.

    python loadtest/checkout_race.py --host https://brewnook.onrender.com

1. Registers (or reuses) 10 buyers  loadtest01..10@demo.brewnook.dev.
   demo_reset deletes every @demo.brewnook.dev account, so nothing is left behind.
2. Logs them in and puts 1 x Guatemala Antigua (model DB-GUA-250) in each cart.
   Register and login are rate limited per IP, so this step waits when told to
   (HTTP 429) and takes a few minutes.
3. Fires the 10 checkouts at the same time and prints the result.

Expected: exactly 1 order (201), 9 "not enough stock" (409), no 500s.
Run `python manage.py demo_reset --yes` afterwards to put the stock back.
"""

import argparse
import statistics
import sys
import threading
import time

import requests

BUYERS = 10
PASSWORD = "Kahve-Yarisi-9271!"
PRODUCT_MODEL = "DB-GUA-250"
CARD = {"card_number": "4111111111111111", "expiry": "12/30", "cvv": "123", "holder": "Load Test"}


def call(session, method, url, **kwargs):
    """Send a request, waiting and retrying while the server answers 429."""
    while True:
        response = session.request(method, url, timeout=60, **kwargs)
        if response.status_code != 429:
            return response
        wait = int(response.headers.get("Retry-After", "20")) + 1
        print(f"  rate limited, waiting {wait}s ...", flush=True)
        time.sleep(wait)


def find_product(api):
    response = requests.get(f"{api}/products/?search=Guatemala&page_size=100", timeout=60)
    response.raise_for_status()
    for product in response.json()["results"]:
        if product["model"] == PRODUCT_MODEL:
            return product
    sys.exit(f"Product {PRODUCT_MODEL} not found. Run demo_reset first.")


def prepare_buyer(api, n, product_id):
    session = requests.Session()
    email = f"loadtest{n:02d}@demo.brewnook.dev"
    register = call(
        session,
        "POST",
        f"{api}/auth/register",
        json={
            "email": email,
            "password": PASSWORD,
            "full_name": f"Load Test {n:02d}",
            "tax_id": "1234567890",
            "home_address": "Load Test Street 1, Istanbul",
        },
    )
    # 201 for a new account; an existing one fails here and is simply logged in below.
    if register.status_code not in (201, 400):
        register.raise_for_status()
    login = call(session, "POST", f"{api}/auth/login", json={"email": email, "password": PASSWORD})
    login.raise_for_status()
    session.headers["Authorization"] = f"Bearer {login.json()['access']}"
    call(session, "PUT", f"{api}/cart", json={"items": [{"product": product_id, "quantity": 1}]}).raise_for_status()
    payment = call(session, "POST", f"{api}/payments/mock", json=CARD)
    payment.raise_for_status()
    print(f"  buyer {n:02d} ready", flush=True)
    return session, payment.json()["payment_token"]


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--host", default="http://127.0.0.1:8000")
    args = parser.parse_args()
    api = args.host.rstrip("/") + "/api"

    product = find_product(api)
    print(f"{product['name']} (id {product['id']}), stock {product['quantity_in_stock']}")
    if product["quantity_in_stock"] != 1:
        print("Warning: stock is not 1. Run demo_reset for a clean test.")

    print(f"Preparing {BUYERS} buyers ...")
    buyers = [prepare_buyer(api, n, product["id"]) for n in range(1, BUYERS + 1)]

    start = threading.Barrier(BUYERS)
    results = []
    lock = threading.Lock()

    def checkout(session, token):
        start.wait()
        began = time.perf_counter()
        response = session.post(
            f"{api}/checkout", json={"payment_token": token, "address": "Load Test Street 1"}, timeout=120
        )
        elapsed_ms = (time.perf_counter() - began) * 1000
        with lock:
            results.append((response.status_code, elapsed_ms))

    print(f"Firing {BUYERS} checkouts at once ...")
    threads = [threading.Thread(target=checkout, args=b) for b in buyers]
    for t in threads:
        t.start()
    for t in threads:
        t.join()

    codes = [code for code, _ in results]
    times = sorted(ms for _, ms in results)
    p95 = times[max(0, round(0.95 * len(times)) - 1)]
    stock_after = find_product(api)["quantity_in_stock"]

    print()
    print(f"201 (order created):    {codes.count(201)}")
    print(f"409 (not enough stock): {codes.count(409)}")
    print(f"5xx:                    {sum(1 for c in codes if c >= 500)}")
    print(f"other:                  {[c for c in codes if c not in (201, 409) and c < 500]}")
    print(f"latency ms: median {statistics.median(times):.0f}, p95 {p95:.0f}, max {times[-1]:.0f}")
    print(f"stock after: {stock_after}")

    passed = codes.count(201) == 1 and codes.count(409) == BUYERS - 1 and stock_after == 0
    print("RESULT:", "PASS" if passed else "FAIL")
    sys.exit(0 if passed else 1)


if __name__ == "__main__":
    main()

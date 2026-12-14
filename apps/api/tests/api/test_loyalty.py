from fastapi.testclient import TestClient

from src.application.festival import use_cases as festival_use_cases
from src.application.store import loyalty
from tests.api.conftest import auth_headers, register_user


def test_loyalty_stamps_and_redeem(client: TestClient, monkeypatch):
    monkeypatch.setattr(loyalty, "_check_rate", lambda key, limit=None: None)
    festival_use_cases._rate.clear()
    owner = register_user(client, organization_name="Bolos", email="dona@bolos.io")
    h = auth_headers(owner["access_token"])
    org = client.get("/api/v1/organizations", headers=h).json()[0]
    base = f"/api/v1/organizations/{org['id']}"
    settings = client.get(f"{base}/store", headers=h).json()["settings"]
    settings.update(loyalty_enabled=True, loyalty_goal=3, loyalty_reward="1 fatia grátis", loyalty_min_total=50)
    assert client.put(f"{base}/store", json=settings, headers=h).status_code == 200

    c = client.post(f"{base}/customers", json={"name": "Lia", "phone": "(21) 98765-4321"}, headers=h).json()
    lookup = lambda phone="21 98765-4321": client.post(  # noqa: E731
        f"/api/v1/public/stores/{org['slug']}/loyalty", json={"phone": phone}).json()

    def order(total, status):
        o = client.post(f"{base}/orders", json={"customer_id": c["id"], "status": status}, headers=h).json()
        client.post(f"{base}/orders/{o['id']}/items", json={"quantity": 1, "unit_price": total}, headers=h)
        return o

    order(100, "paid")
    order(100, "order")  # ainda não pago: não conta
    order(30, "delivered")  # abaixo do mínimo: não conta
    card = lookup()
    assert card["found"] and card["stamps"] == 1 and card["goal"] == 3 and card["available"] == 0
    assert lookup("21 90000-0000")["found"] is False

    order(80, "delivered")
    order(60, "completed")
    card = lookup("5521987654321")
    assert card["available"] == 1 and card["stamps"] == 3 and card["reward"] == "1 fatia grátis"
    cards = client.get(f"{base}/loyalty", headers=h).json()
    assert cards[c["id"]]["available"] == 1

    r = client.post(f"{base}/loyalty/{c['id']}/redeem", headers=h)
    assert r.status_code == 200 and r.json()["available"] == 0 and r.json()["stamps"] == 0
    assert client.post(f"{base}/loyalty/{c['id']}/redeem", headers=h).status_code == 409
    order(70, "paid")
    assert lookup()["stamps"] == 1

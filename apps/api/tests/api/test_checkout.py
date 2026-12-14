import pytest
from fastapi.testclient import TestClient

from src.application.festival import use_cases as festival_use_cases
from src.application.store import checkout
from src.infrastructure import mercadopago
from tests.api.conftest import auth_headers, register_user


@pytest.fixture()
def shop(client: TestClient, monkeypatch):
    monkeypatch.setattr(festival_use_cases, "today_brt", lambda: "2026-12-05")
    monkeypatch.setattr(checkout, "today_brt", lambda: "2026-12-05")
    from src.application.store import use_cases as store_uc

    monkeypatch.setattr(store_uc, "_today_brt", lambda: "2026-12-05")
    store_uc._public_cache.clear()
    festival_use_cases._rate.clear()
    owner = register_user(client, organization_name="Bolos", email="dona@bolos.io")
    headers = auth_headers(owner["access_token"])
    org = client.get("/api/v1/organizations", headers=headers).json()[0]
    base = f"/api/v1/organizations/{org['id']}"
    cake = client.post(f"{base}/products", json={"name": "Bolo Ninho", "manual_price": 120, "materials": []}, headers=headers).json()
    settings = client.get(f"{base}/store", headers=headers).json()["settings"]
    settings.update(
        checkout_enabled=True,
        checkout_min_days=1,
        locations=[{"name": "Retirada de encomendas", "address": "Alberto Coupey, 239 – Mutondo"}],
        festivals=[{"date": "2026-12-09", "place": "Festival Bay Market - NIT", "time": "13h"}],
    )
    r = client.put(f"{base}/store", json=settings, headers=headers)
    assert r.status_code == 200, r.text
    store_uc._public_cache.clear()
    return {"slug": org["slug"], "base": base, "headers": headers, "cake": cake}


def _buy(client, slug, cake_id, **kw):
    body = {"name": "Lia Souza", "phone": "(21) 98765-4321", "lines": [{"product_id": cake_id, "qty": 2}],
            "payment": "local", "pickup": "Retirada de encomendas – Alberto Coupey, 239 – Mutondo",
            "pickup_date": "2026-12-07"}
    body.update(kw)
    return client.post(f"/api/v1/public/stores/{slug}/checkout", json=body)


def test_public_settings_and_pay_at_pickup(client: TestClient, shop):
    slug = shop["slug"]
    s = client.get(f"/api/v1/public/stores/{slug}").json()["settings"]
    # Sem Mercado Pago: só "pagar na retirada".
    assert s["checkout_methods"] == ["local"]
    assert [o["label"] for o in s["pickup_options"]] == [
        "Retirada de encomendas – Alberto Coupey, 239 – Mutondo",
        "Festival Bay Market - NIT (09/12/2026)",
    ]
    # Antecedência mínima: amanhã em diante.
    assert _buy(client, slug, shop["cake"]["id"], pickup_date="2026-12-05").status_code == 409
    assert _buy(client, slug, shop["cake"]["id"], payment="pix").status_code == 409

    r = _buy(client, slug, shop["cake"]["id"], notes="Escrever Feliz Aniversário")
    assert r.status_code == 200, r.text
    o = r.json()
    assert o["status"] == "a_pagar" and o["total"] == 240 and o["code"] == "L-1"

    # Entrou em Pedidos, com o cliente cadastrado e a data de retirada.
    orders = client.get(f"{shop['base']}/orders", headers=shop["headers"]).json()
    assert len(orders) == 1 and orders[0]["total_amount"] == 240 and orders[0]["status"] == "order"
    assert "A PAGAR NA RETIRADA" in orders[0]["notes"] and "07/12/2026" in orders[0]["notes"]
    customers = client.get(f"{shop['base']}/customers", headers=shop["headers"]).json()
    assert customers[0]["name"] == "Lia Souza"

    # Festival: a data é a do festival.
    r = _buy(client, slug, shop["cake"]["id"], pickup="Festival Bay Market - NIT (09/12/2026)", pickup_date="", phone="21911112222")
    assert r.status_code == 200 and r.json()["pickup_date"] == "2026-12-09"


def test_pix_paid_goes_to_orders_as_paid(client: TestClient, shop, monkeypatch):
    slug, base, headers = shop["slug"], shop["base"], shop["headers"]
    client.put(f"{base}/payments/mercadopago", json={"access_token": "APP_USR-x-9999", "test_mode": True}, headers=headers)
    from src.application.store import use_cases as store_uc

    store_uc._public_cache.clear()
    assert client.get(f"/api/v1/public/stores/{slug}").json()["settings"]["checkout_methods"] == ["pix", "cartao", "local"]
    paid: set = set()
    monkeypatch.setattr(mercadopago, "create_pix", lambda token, **kw: mercadopago.PixCharge(id="ORD7", pix_code="PIXCODE", pix_url="", status="action_required"))
    monkeypatch.setattr(mercadopago, "get_order", lambda token, oid: mercadopago.OrderStatus(
        status="processed" if paid else "action_required", status_detail="accredited" if paid else "waiting",
        total_amount=240.0, external_reference=""))

    o = _buy(client, slug, shop["cake"]["id"], payment="pix").json()
    assert o["status"] == "aguardando" and o["pix_code"] == "PIXCODE"
    assert client.get(f"{base}/orders", headers=headers).json() == []  # só entra quando pagar

    paid.add(1)
    # Cliente fechou a página: Pedidos confere sozinho.
    assert client.post(f"{base}/checkout/sync", headers=headers).json() == {"added": 1}
    view = client.get(f"/api/v1/public/stores/{slug}/checkout/{o['token']}").json()
    assert view["status"] == "pago" and view["pix_code"] == ""
    orders = client.get(f"{base}/orders", headers=headers).json()
    assert len(orders) == 1 and orders[0]["status"] == "paid" and "PAGO pelo site (Pix)" in orders[0]["notes"]
    assert client.post(f"{base}/checkout/sync", headers=headers).json() == {"added": 0}


def test_pickup_days_hours_and_festival_block(client: TestClient, shop):
    slug, base, headers = shop["slug"], shop["base"], shop["headers"]
    settings = client.get(f"{base}/store", headers=headers).json()["settings"]
    settings["locations"] = [
        # Fábrica: só terça a sexta (2..5), das 14h às 17h.
        {"name": "Fábrica", "address": "Alberto Coupey, 239", "pickup_enabled": True,
         "pickup_weekdays": [2, 3, 4, 5], "pickup_hours": "14h às 17h"},
        # Tem "retirada" no nome, mas foi desligado.
        {"name": "Retirada antiga", "pickup_enabled": False},
    ]
    client.put(f"{base}/store", json=settings, headers=headers)
    from src.application.store import use_cases as store_uc

    store_uc._public_cache.clear()
    opts = client.get(f"/api/v1/public/stores/{slug}").json()["settings"]["pickup_options"]
    assert [o["label"] for o in opts] == ["Fábrica – Alberto Coupey, 239", "Festival Bay Market - NIT (09/12/2026)"]
    assert opts[0]["hours"] == "14h às 17h" and opts[0]["weekdays"] == [2, 3, 4, 5]
    assert opts[0]["blocked_dates"] == ["2026-12-09"]
    cake = shop["cake"]["id"]
    # 06/12/2026 é domingo: fábrica fechada.
    r = _buy(client, slug, cake, pickup="Fábrica – Alberto Coupey, 239", pickup_date="2026-12-06")
    assert r.status_code == 409 and "terça" in r.json()["detail"]
    # 09/12 é quarta, mas tem festival: só lá.
    r = _buy(client, slug, cake, pickup="Fábrica – Alberto Coupey, 239", pickup_date="2026-12-09")
    assert r.status_code == 409 and "festival" in r.json()["detail"]
    r = _buy(client, slug, cake, pickup="Fábrica – Alberto Coupey, 239", pickup_date="2026-12-08")
    assert r.status_code == 200 and r.json()["pickup_hours"] == "14h às 17h"


def test_limited_stock_takes_and_returns(client: TestClient, shop, monkeypatch):
    slug, base, headers = shop["slug"], shop["base"], shop["headers"]
    pid = shop["cake"]["id"]
    product = client.get(f"{base}/products/{pid}", headers=headers).json()
    product["stock_quantity"] = 3
    r = client.put(f"{base}/products/{pid}", json={"stock_quantity": 3}, headers=headers)
    if r.status_code >= 400:
        r = client.patch(f"{base}/products/{pid}", json={"stock_quantity": 3}, headers=headers)
    assert r.status_code < 300, r.text
    stock = lambda: client.get(f"{base}/products/{pid}", headers=headers).json()["stock_quantity"]  # noqa: E731

    assert _buy(client, slug, pid).status_code == 200  # 2 (pagar na retirada)
    assert stock() == 1
    r = _buy(client, slug, pid, phone="21922223333")
    assert r.status_code == 409 and "só restam 1" in r.json()["detail"]

    # Pix que não é pago devolve a quantidade.
    client.put(f"{base}/payments/mercadopago", json={"access_token": "APP_USR-x-9999", "test_mode": True}, headers=headers)
    monkeypatch.setattr(mercadopago, "create_pix", lambda token, **kw: mercadopago.PixCharge(id="O1", pix_code="P", pix_url="", status="action_required"))
    monkeypatch.setattr(mercadopago, "cancel_order", lambda token, oid: None)
    monkeypatch.setattr(mercadopago, "get_order", lambda token, oid: mercadopago.OrderStatus(
        status="action_required", status_detail="waiting", total_amount=120.0, external_reference=""))
    o = _buy(client, slug, pid, payment="pix", phone="21944445555", lines=[{"product_id": pid, "qty": 1}]).json()
    assert stock() == 0
    client.post(f"/api/v1/public/stores/{slug}/checkout/{o['token']}/cancel")
    assert stock() == 1

    # Pagar na retirada e a cliente não veio: cancelar em Pedidos devolve ao estoque.
    orders = client.get(f"{base}/orders", headers=headers).json()
    assert len(orders) == 1 and "📦 Estoque reservado: 2× Bolo Ninho" in orders[0]["notes"]
    oid = orders[0]["id"]
    assert client.patch(f"{base}/orders/{oid}", json={"status": "cancelled"}, headers=headers).status_code == 200
    assert stock() == 3
    # Cancelar de novo não devolve duas vezes.
    client.patch(f"{base}/orders/{oid}", json={"status": "cancelled"}, headers=headers)
    assert stock() == 3
    # Reabriu: desconta de novo.
    assert client.patch(f"{base}/orders/{oid}", json={"status": "order"}, headers=headers).status_code == 200
    assert stock() == 1
    # Excluir o pedido também devolve.
    assert client.delete(f"{base}/orders/{oid}", headers=headers).status_code == 204
    assert stock() == 3
    # Pedido criado à mão no gestor não mexe no estoque ao cancelar.
    manual = client.post(f"{base}/orders", json={"customer_id": orders[0]["customer_id"], "notes": "balcão"}, headers=headers).json()
    client.patch(f"{base}/orders/{manual['id']}", json={"status": "cancelled"}, headers=headers)
    assert stock() == 3


def test_builder_kit_prices_choices_lead_and_daily_limit(client: TestClient, shop, monkeypatch):
    monkeypatch.setattr(checkout, "_check_rate", lambda key, limit=None: None)
    slug, base, headers = shop["slug"], shop["base"], shop["headers"]
    kit = client.post(f"{base}/products", json={"name": "Kit Festa", "manual_price": 100, "materials": []}, headers=headers).json()
    settings = client.get(f"{base}/store", headers=headers).json()["settings"]
    settings["product_builders"] = {kit["id"]: [
        {"id": "tam", "title": "Tamanho", "min": 1, "max": 1, "options": [
            {"id": "p10", "name": "10 pessoas", "price": 0},
            {"id": "p20", "name": "20 pessoas", "price": 80},
        ]},
        {"id": "doce", "title": "Docinhos", "min": 1, "max": 2, "options": [
            {"id": "brig", "name": "Brigadeiro"}, {"id": "ninho", "name": "Ninho"},
            {"id": "beij", "name": "Beijinho", "available": False},
        ]},
        {"id": "extra", "title": "Adicionais", "min": 0, "max": 3, "options": [
            {"id": "topo", "name": "Topo personalizado", "price": 25},
        ]},
    ]}
    settings["product_lead_days"] = {kit["id"]: 3}
    settings["product_daily_limit"] = {kit["id"]: 2}
    assert client.put(f"{base}/store", json=settings, headers=headers).status_code == 200
    from src.application.store import use_cases as store_uc

    store_uc._public_cache.clear()
    pub = next(p for p in client.get(f"/api/v1/public/stores/{slug}").json()["products"] if p["id"] == kit["id"])
    assert [o["id"] for o in pub["option_groups"][1]["options"]] == ["brig", "ninho"]  # esgotado some
    assert pub["lead_days"] == 3 and pub["daily_limit"] == 2

    ok = {"tam": ["p20"], "doce": ["brig", "ninho"], "extra": ["topo"]}
    line = lambda ch, q=1: [{"product_id": kit["id"], "qty": q, "choices": ch}]  # noqa: E731
    # Antecedência do kit: 3 dias (05/12 → a partir de 08/12).
    r = _buy(client, slug, kit["id"], lines=line(ok), pickup_date="2026-12-07")
    assert r.status_code == 409 and "08/12/2026" in r.json()["detail"]
    # Escolhas inválidas.
    assert _buy(client, slug, kit["id"], lines=line({"tam": ["p20"]}), pickup_date="2026-12-08").status_code == 409
    assert _buy(client, slug, kit["id"], lines=line({**ok, "doce": ["beij"]}), pickup_date="2026-12-08").status_code == 409

    r = _buy(client, slug, kit["id"], lines=line(ok), pickup_date="2026-12-08")
    assert r.status_code == 200, r.text
    o = r.json()
    assert o["total"] == 205 and "Docinhos: Brigadeiro, Ninho" in o["lines"][0]["choices_text"]
    orders = client.get(f"{base}/orders", headers=headers).json()
    assert "Tamanho: 20 pessoas" in orders[0]["notes"]

    # Limite de 2 kits por dia de retirada.
    r = _buy(client, slug, kit["id"], lines=line(ok, 2), pickup_date="2026-12-08", phone="21900001111")
    assert r.status_code == 409 and "mais 1" in r.json()["detail"]
    assert _buy(client, slug, kit["id"], lines=line(ok), pickup_date="2026-12-08", phone="21900001111").status_code == 200
    r = _buy(client, slug, kit["id"], lines=line(ok), pickup_date="2026-12-08", phone="21900002222")
    assert r.status_code == 409 and "não há mais vagas" in r.json()["detail"]
    assert _buy(client, slug, kit["id"], lines=line(ok), pickup_date="2026-12-10", phone="21900002222").status_code == 200


def test_live_panel_and_customer_progress(client: TestClient, shop):
    slug, base, headers = shop["slug"], shop["base"], shop["headers"]
    o = _buy(client, slug, shop["cake"]["id"]).json()
    live = lambda: client.get(f"{base}/checkout/live", headers=headers).json()  # noqa: E731
    pub = lambda: client.get(f"/api/v1/public/stores/{slug}/checkout/{o['token']}").json()  # noqa: E731

    rows = live()
    assert len(rows) == 1 and rows[0]["code"] == "L-1" and rows[0]["stage"] == "recebido"
    assert rows[0]["paid"] is False and rows[0]["phone"] and rows[0]["lines"][0]["qty"] == 2
    assert pub()["progress"] == "recebido"
    oid = rows[0]["order_id"]

    def move(st):
        r = client.patch(f"{base}/orders/{oid}", json={"status": st}, headers=headers)
        assert r.status_code == 200, r.text

    move("production")
    assert live()[0]["stage"] == "producao" and pub()["progress"] == "producao"
    move("packaging")
    assert live()[0]["stage"] == "pronto" and pub()["progress"] == "pronto"
    # Pagou na retirada: a página da cliente passa a mostrar pago.
    move("paid")
    assert live()[0]["paid"] is True and pub()["status"] == "pago"
    move("delivered")
    assert live()[0]["stage"] == "retirado" and pub()["progress"] == "retirado"
    # Excluído some do painel e a cliente vê cancelado.
    assert client.delete(f"{base}/orders/{oid}", headers=headers).status_code == 204
    assert live() == [] and pub()["progress"] == "cancelado"


def test_live_panel_backfills_old_orders(client: TestClient, shop):
    from src.infrastructure.repositories import FestivalLiveRepository  # noqa: F401
    slug, base, headers = shop["slug"], shop["base"], shop["headers"]
    _buy(client, slug, shop["cake"]["id"])
    # Simula pedido de antes do painel existir: apaga o índice.
    from src.interfaces.http.dependencies import get_db
    from src.main import app  # noqa: F401

    gen = client.app.dependency_overrides.get(get_db, get_db)()
    db = next(gen)
    org_id = client.get("/api/v1/organizations", headers=headers).json()[0]["id"]
    from uuid import UUID
    FestivalLiveRepository(db).update(UUID(org_id), "LIDX", lambda cur: ({}, None))
    rows = client.get(f"{base}/checkout/live", headers=headers).json()
    assert len(rows) == 1 and rows[0]["stage"] == "recebido"


def test_coupons(client: TestClient, shop, monkeypatch):
    monkeypatch.setattr(checkout, "_check_rate", lambda key, limit=None: None)
    slug, base, headers = shop["slug"], shop["base"], shop["headers"]
    from src.application.store import use_cases as store_uc

    settings = client.get(f"{base}/store", headers=headers).json()["settings"]
    settings["coupons"] = [
        {"code": "natal10", "kind": "percent", "value": 10, "end": "2026-12-25"},
        {"code": "VALE20", "kind": "fixed", "value": 20, "min_total": 200, "max_uses": 1, "once_per_customer": False},
        {"code": "VELHO", "kind": "percent", "value": 5, "end": "2026-12-01"},
    ]
    assert client.put(f"{base}/store", json=settings, headers=headers).status_code == 200
    store_uc._public_cache.clear()
    assert client.get(f"/api/v1/public/stores/{slug}").json()["settings"]["coupons_enabled"] is True

    chk = lambda code, sub=240, phone="21987654321": client.post(  # noqa: E731
        f"/api/v1/public/stores/{slug}/coupon", json={"code": code, "phone": phone, "subtotal": sub}).json()
    assert chk("Natal10") == {"ok": True, "code": "NATAL10", "discount": 24.0, "label": "10% OFF",
                              "message": "Cupom NATAL10 aplicado: 10% OFF"}
    assert chk("VELHO")["message"] == "Esse cupom já venceu."
    assert "a partir de R$ 200,00" in chk("VALE20", sub=120)["message"]
    assert chk("NADA")["ok"] is False

    o = _buy(client, slug, shop["cake"]["id"], coupon="natal10").json()
    assert o["total"] == 216 and o["discount"] == 24 and o["coupon"] == "NATAL10"
    order = client.get(f"{base}/orders", headers=headers).json()[0]
    assert order["total_amount"] == 216 and "🏷️ Cupom NATAL10" in order["notes"]
    # Mesma cliente não usa de novo.
    assert chk("NATAL10")["message"] == "Você já usou esse cupom."
    r = _buy(client, slug, shop["cake"]["id"], coupon="NATAL10")
    assert r.status_code == 409 and "já usou" in r.json()["detail"]
    # Cancelou em Pedidos: o uso volta.
    client.patch(f"{base}/orders/{order['id']}", json={"status": "cancelled"}, headers=headers)
    assert chk("NATAL10")["ok"] is True
    assert client.get(f"{base}/checkout/coupons", headers=headers).json()["uses"]["NATAL10"] == 0

    # Limite de usos no total.
    assert _buy(client, slug, shop["cake"]["id"], coupon="VALE20", phone="21900001111").json()["total"] == 220
    assert chk("VALE20", phone="21900002222")["message"] == "Esse cupom já esgotou."


def test_delivery_by_neighborhood_and_couriers(client: TestClient, shop, monkeypatch):
    monkeypatch.setattr(checkout, "_check_rate", lambda key, limit=None: None)
    slug, base, headers = shop["slug"], shop["base"], shop["headers"]
    from src.application.store import use_cases as store_uc

    pid = shop["cake"]["id"]
    kit = client.post(f"{base}/products", json={"name": "Bolo de andar", "manual_price": 300, "materials": []},
                      headers=headers).json()
    settings = client.get(f"{base}/store", headers=headers).json()["settings"]
    # Desligada: o site não oferece entrega.
    store_uc._public_cache.clear()
    assert client.get(f"/api/v1/public/stores/{slug}").json()["settings"]["delivery_enabled"] is False
    settings.update(
        delivery_enabled=True,
        delivery_zones=[{"name": "Mutondo", "fee": 8}, {"name": "Icaraí", "fee": 15}, {"name": "Centro", "fee": 9, "active": False}],
        delivery_free_above=400,
        delivery_weekdays=[1, 2, 3, 4, 5],
        delivery_slots=[{"label": "14h às 18h", "capacity": 1}],
        product_delivery={kit["id"]: "pickup"},
        couriers=[{"id": "c1abc", "key": "k" * 24, "name": "João Moto", "phone": "21977776666", "pix": "joao@pix",
                   "pay_per_delivery": 7}],
    )
    assert client.put(f"{base}/store", json=settings, headers=headers).status_code == 200
    store_uc._public_cache.clear()
    pub = client.get(f"/api/v1/public/stores/{slug}").json()["settings"]
    assert pub["delivery_enabled"] is True and [z["name"] for z in pub["delivery_zones"]] == ["Mutondo", "Icaraí"]
    assert pub["delivery_slots"] == ["14h às 18h"] and "couriers" not in pub

    deliv = dict(fulfillment="delivery", pickup="", zone="mutondo", street="Rua A", number="10",
                 reference="portão azul", slot="14h às 18h", pickup_date="2026-12-07")
    r = _buy(client, slug, pid, **{**deliv, "zone": "Centro"})
    assert r.status_code == 409 and "não entregamos" in r.json()["detail"]
    r = _buy(client, slug, kit["id"], **deliv)
    assert r.status_code == 409 and "só para retirar" in r.json()["detail"]
    r = _buy(client, slug, pid, **{**deliv, "pickup_date": "2026-12-06"})  # domingo
    assert r.status_code == 409 and "entrega é só" in r.json()["detail"]

    o = _buy(client, slug, pid, **deliv).json()
    assert o["total"] == 248 and o["delivery_fee"] == 8 and o["fulfillment"] == "delivery"
    assert "Rua A, 10" in o["address"] and o["pickup_hours"] == "14h às 18h"
    # Faixa lotada (capacidade 1).
    r = _buy(client, slug, pid, **deliv, phone="21911112222")
    assert r.status_code == 409 and "vagas" in r.json()["detail"]

    order = client.get(f"{base}/orders", headers=headers).json()[0]
    assert order["total_amount"] == 248 and "🛵 ENTREGA" in order["notes"] and "A PAGAR NA ENTREGA" in order["notes"]
    cust = client.get(f"{base}/customers", headers=headers).json()[0]
    assert cust["address"]["bairro"] == "Mutondo"

    # Mandar para o entregador.
    r = client.post(f"{base}/checkout/{order['id']}/courier", json={"courier_id": "c1abc"}, headers=headers)
    assert r.status_code == 200 and r.json()["courier_status"] == "assigned"
    key = "k" * 24
    route = client.get(f"/api/v1/public/stores/{slug}/courier/{key}").json()
    assert route["name"] == "João" and len(route["stops"]) == 1 and route["stops"][0]["to_collect"] == 248
    assert client.get(f"/api/v1/public/stores/{slug}/courier/errado1234567890").status_code == 409
    client.post(f"/api/v1/public/stores/{slug}/courier/{key}/{order['id']}/saiu")
    pubo = lambda: client.get(f"/api/v1/public/stores/{slug}/checkout/{o['token']}").json()  # noqa: E731
    assert pubo()["progress"] == "saiu" and pubo()["courier_name"] == "João"
    r = client.post(f"/api/v1/public/stores/{slug}/courier/{key}/{order['id']}/entregue")
    assert r.status_code == 200
    assert pubo()["progress"] == "retirado" and pubo()["status"] == "pago"
    # Acerto do dia.
    rep = client.get(f"{base}/checkout/couriers/report?start=2026-12-01&end=2026-12-31", headers=headers).json()
    assert rep == [{"courier_id": "c1abc", "name": "João Moto", "pix": "joao@pix", "deliveries": 1, "to_pay": 7.0,
                    "collected": 248.0, "orders": ["L-1"]}]
    # Frete grátis acima de R$ 400.
    o2 = _buy(client, slug, pid, **{**deliv, "slot": "14h às 18h", "pickup_date": "2026-12-08"},
              lines=[{"product_id": pid, "qty": 4}], phone="21933334444").json()
    assert o2["delivery_fee"] == 0 and o2["total"] == 480


def test_rate_limits_by_kind():
    """Entregador faz muitas ações num dia; endereço compartilhado no 4G não pode travar."""
    import pytest

    from src.domain.shared.exceptions import TooManyRequestsError

    festival_use_cases._rate.clear()
    for _ in range(20):
        festival_use_cases._check_rate("loja:x:1.2.3.4")
    with pytest.raises(TooManyRequestsError):
        festival_use_cases._check_rate("loja:x:1.2.3.4")
    for _ in range(100):
        festival_use_cases._check_rate("entregador:x:c1", 120)
    festival_use_cases._rate.clear()


def test_cart_tiers_match_the_cart(client: TestClient, shop, monkeypatch):
    """Desconto por valor do pedido: o "Pagar e retirar" cobra o mesmo que o carrinho mostra."""
    monkeypatch.setattr(checkout, "_check_rate", lambda key, limit=None: None)
    from src.application.store import use_cases as store_uc

    slug, base, headers = shop["slug"], shop["base"], shop["headers"]
    pid = shop["cake"]["id"]
    settings = client.get(f"{base}/store", headers=headers).json()["settings"]
    settings.update(cart_tiers=[{"min_total": 200, "percent": 10}], product_discounts={pid: 5}, discounts_stack=False)
    assert client.put(f"{base}/store", json=settings, headers=headers).status_code == 200
    store_uc._public_cache.clear()
    o = _buy(client, slug, pid).json()  # 2 × 120: cheio 240, com 5% = 228, faixa 10% sobre o cheio = 216
    assert o["total"] == 216 and o["tier_discount"] == 12
    order = client.get(f"{base}/orders", headers=headers).json()[0]
    assert order["total_amount"] == 216 and "10% OFF no pedido" in order["notes"]
    settings["discounts_stack"] = True
    client.put(f"{base}/store", json=settings, headers=headers)
    store_uc._public_cache.clear()
    o = _buy(client, slug, pid, phone="21900009999").json()  # acumulando: 228 × 0,9 = 205,20
    assert o["total"] == 205.2
    # Abaixo do mínimo: sem faixa.
    o = _buy(client, slug, pid, lines=[{"product_id": pid, "qty": 1}], phone="21900008888").json()
    assert o["total"] == 114 and o["tier_discount"] == 0


def test_cancel_frees_delivery_slot_and_coupon(client: TestClient, shop, monkeypatch):
    monkeypatch.setattr(checkout, "_check_rate", lambda key, limit=None: None)
    from src.application.store import use_cases as store_uc

    slug, base, headers = shop["slug"], shop["base"], shop["headers"]
    pid = shop["cake"]["id"]
    settings = client.get(f"{base}/store", headers=headers).json()["settings"]
    settings.update(delivery_enabled=True, delivery_weekdays=[1], delivery_zones=[{"name": "Mutondo", "fee": 8}],
                    delivery_slots=[{"label": "14h às 18h", "capacity": 1}],
                    coupons=[{"code": "UNICO", "kind": "fixed", "value": 10, "max_uses": 1, "once_per_customer": False}])
    client.put(f"{base}/store", json=settings, headers=headers)
    store_uc._public_cache.clear()
    deliv = dict(fulfillment="delivery", pickup="", zone="Mutondo", street="Rua A", number="1", slot="14h às 18h",
                 pickup_date="2026-12-07", coupon="UNICO")
    assert _buy(client, slug, pid, **deliv).status_code == 200
    r = _buy(client, slug, pid, **{**deliv, "coupon": ""}, phone="21900007777")
    assert r.status_code == 409  # faixa lotada
    oid = client.get(f"{base}/orders", headers=headers).json()[0]["id"]
    client.patch(f"{base}/orders/{oid}", json={"status": "cancelled"}, headers=headers)
    # Cancelou: a faixa e o cupom voltam.
    r = _buy(client, slug, pid, **deliv, phone="21900006666")
    assert r.status_code == 200, r.text


def test_cake_table_sizes_go_to_cart(client: TestClient, shop, monkeypatch):
    """Tabela de bolos: tamanho + sabor vai para o carrinho, pelo preço da tabela."""
    monkeypatch.setattr(checkout, "_check_rate", lambda key, limit=None: None)
    from src.application.store import use_cases as store_uc

    slug, base, headers = shop["slug"], shop["base"], shop["headers"]
    settings = client.get(f"{base}/store", headers=headers).json()["settings"]
    settings.update(
        cake_tables=[{"title": "Bolo redondo", "photo_url": "", "sizes": [
            {"label": "P", "detail": "15 fatias", "price": 120}, {"label": "G", "detail": "40 fatias", "price": 260},
            {"label": "Sob consulta", "detail": "", "price": 0}]}],
        flavors=[{"name": "Ninho com Nutella"}, {"name": "Red velvet"}],
        promo_percent=20,
    )
    assert client.put(f"{base}/store", json=settings, headers=headers).status_code == 200
    store_uc._public_cache.clear()
    pub = client.get(f"/api/v1/public/stores/{slug}").json()
    items = pub["cake_items"]
    assert [i["name"] for i in items] == ["Bolo redondo · P", "Bolo redondo · G"]  # sem preço não entra
    assert items[0]["table_ref"] == "tabela:0:0" and items[0]["option_groups"][0]["title"] == "Sabor do bolo"
    assert all(i["id"] not in {p["id"] for p in pub["products"]} for i in items)  # não aparece no cardápio
    g = items[1]
    # Sem sabor: recusa.
    r = _buy(client, slug, g["id"], lines=[{"product_id": g["id"], "qty": 1}])
    assert r.status_code == 409
    o = _buy(client, slug, g["id"], lines=[{"product_id": g["id"], "qty": 1, "choices": {"sabor": ["red-velvet"]}}]).json()
    assert o["total"] == 260  # preço da tabela, sem a promoção geral
    assert o["lines"][0]["choices_text"].endswith("Red velvet")
    order = client.get(f"{base}/orders", headers=headers).json()[0]
    assert order["total_amount"] == 260
    assert order["items"][0]["product_id"] is None and order["items"][0]["description"].startswith("Bolo redondo · G")
    # Mesmo id para o mesmo tamanho depois de salvar de novo.
    client.put(f"{base}/store", json=settings, headers=headers)
    store_uc._public_cache.clear()
    assert client.get(f"/api/v1/public/stores/{slug}").json()["cake_items"][1]["id"] == g["id"]

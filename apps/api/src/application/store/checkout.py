"""Compra pelo site com retirada — qualquer dia, sem depender do festival.

O cliente escolhe os produtos, onde e quando retirar e como pagar:
- Pix na hora ou cartão (página do Mercado Pago): o pedido entra em Pedidos
  quando o pagamento é confirmado pelo próprio Mercado Pago (já como "pago",
  lançando a receita no Financeiro);
- pagar na retirada: o pedido entra em Pedidos na hora, para pagar no balcão.

Os pedidos do site ficam num documento por dia (mesmo armazenamento do
festival, chave "LAAAAMMDD"); o preço vem sempre do catálogo público, nunca do
navegador.
"""

import re
import secrets
from datetime import UTC, date, datetime, timedelta
from types import SimpleNamespace
from uuid import UUID

from sqlalchemy.orm import Session

from src.application.customers.use_cases import _valid_birth
from src.application.festival.use_cases import (
    _check_rate,
    _mp_settings,
    _org_for_slug,
    _safe_return,
    today_brt,
)
from src.application.orders.use_cases import (
    _set_status_manually,
    add_order_item,
    create_order,
    get_order,
)
from src.application.store.use_cases import _load_settings, get_public_store
from src.domain.shared.exceptions import FestivalOrderError, PaymentProviderError
from src.infrastructure import mercadopago
from src.infrastructure.repositories import (
    CustomerRepository,
    FestivalLiveRepository,
    OrderRepository,
    ProductRepository,
)
from src.interfaces.http.v1.schemas import (
    CouponResult,
    CourierAssign,
    CourierReportRow,
    CourierRoute,
    CourierStop,
    LiveSiteOrder,
    PickupOption,
    PublicStoreWebOrder,
    StoreCheckoutCreate,
    StoreCheckoutLine,
    StoreWebOrder,
)

HOLD_MINUTES = {"pix": 30, "cartao": 40}
_PAY_LABEL = {"pix": "Pix", "cartao": "Cartão", "local": "Na retirada"}
RESERVED_MARK = "📦 Estoque reservado"
_WEEKDAY = ["domingo", "segunda", "terça", "quarta", "quinta", "sexta", "sábado"]


def is_pickup_point(loc) -> bool:
    """Ponto de retirada: ligado no local, ou (sem escolha) nome com "retirada"."""
    if loc.pickup_enabled is not None:
        return bool(loc.pickup_enabled)
    return "retirada" in loc.name.lower()


def _weekday(iso: str) -> int:
    return (date.fromisoformat(iso).weekday() + 1) % 7  # 0 = domingo


def _key(day: str) -> str:
    return "L" + day.replace("-", "")


def _day_from_token(token: str) -> str:
    raw = token[:8]
    if not raw.isdigit():
        raise FestivalOrderError("Pedido não encontrado.")
    return f"{raw[:4]}-{raw[4:6]}-{raw[6:8]}"


def _br(day: str) -> str:
    return f"{day[8:10]}/{day[5:7]}/{day[:4]}" if len(day) == 10 else day


def mp_ready(db: Session, organization_id: UUID) -> bool:
    return bool(_mp_settings(db, organization_id).get("access_token"))


def allowed_methods(settings, mp_ok: bool) -> list[str]:
    if not settings.checkout_enabled:
        return []
    return [
        m
        for m in ("pix", "cartao", "local")
        if m in settings.checkout_methods and (m == "local" or mp_ok)
    ]


def pickup_options(settings, today: str) -> list[PickupOption]:
    """Pontos de retirada (com dias e horário de cada um) e os próximos
    festivais (retira no festival, na data dele). Em dia de festival a
    retirada é só no festival: os pontos ficam bloqueados nessas datas."""
    first = (date.fromisoformat(today) + timedelta(days=settings.checkout_min_days)).isoformat()
    last = (date.fromisoformat(today) + timedelta(days=60)).isoformat()
    address = {loc.name.strip(): loc.address.strip() for loc in settings.locations}
    festival_days = sorted({f.date for f in settings.festivals if f.date >= today})
    options: list[PickupOption] = []
    for loc in settings.locations:
        if is_pickup_point(loc):
            label = (
                f"{loc.name.strip()} – {loc.address.strip()}"
                if loc.address.strip()
                else loc.name.strip()
            )
            options.append(
                PickupOption(
                    label=label,
                    hours=loc.pickup_hours.strip(),
                    weekdays=list(loc.pickup_weekdays),
                    blocked_dates=festival_days,
                )
            )
    for f in sorted(settings.festivals, key=lambda f: (f.date, f.time)):
        if first <= f.date <= last and f.place.strip():
            place = f.place.strip()
            label = f"{place} – {address[place]}" if address.get(place) else place
            options.append(PickupOption(label=f"{label} ({_br(f.date)})", date=f.date))
    return options


_IDX = "LIDX"  # índice: pedido em Pedidos → dia do pedido do site + status atual
_CLOSED = {"delivered", "completed", "cancelled", "deleted"}


def stage(status: str, courier_status: str = "") -> str:
    """Status de Pedidos → etapa que a cliente vê (entrega: "saiu" quando o
    entregador sai com o pedido)."""
    if courier_status == "saiu" and status not in (
        "delivered",
        "completed",
        "cancelled",
        "deleted",
    ):
        return "saiu"
    if status in ("cancelled", "deleted"):
        return "cancelado"
    if status in ("delivered", "completed"):
        return "retirado"
    if status == "packaging":
        return "pronto"
    if status in ("production", "firing", "finishing"):
        return "producao"
    return "recebido"


def _index_put(
    db: Session,
    org_id: UUID,
    gestor_id: str,
    *,
    day: str | None = None,
    status: str | None = None,
    courier: str | None = None,
) -> None:
    def fn(current: dict | None):
        doc = dict(current or {})
        m = dict(doc.get("m", {}))
        e = dict(m.get(gestor_id, {}))
        if day:
            e["d"] = day
        if status:
            e["s"] = status
        if courier is not None:
            e["c"] = courier
        e["t"] = datetime.now(UTC).isoformat()
        m[gestor_id] = e
        if len(m) > 3000:  # guarda os mais recentes
            keep = sorted(m.items(), key=lambda kv: kv[1].get("t", ""), reverse=True)[:2500]
            m = dict(keep)
        doc["m"] = m
        return doc, None

    FestivalLiveRepository(db).update(org_id, _IDX, fn)


def _index(db: Session, org_id: UUID) -> dict:
    """Lê o índice; na primeira vez, preenche com os pedidos do site das últimas semanas."""
    doc = FestivalLiveRepository(db).get(org_id, _IDX) or {}
    if doc.get("v") == 1:
        return dict(doc.get("m", {}))
    found: dict[str, dict] = {}
    today = date.fromisoformat(today_brt())
    repo = OrderRepository(db)
    for back in range(0, 30):
        day = (today - timedelta(days=back)).isoformat()
        for o in _load(db, org_id, day):
            if not o.order_id:
                continue
            try:
                g = repo.get(org_id, UUID(o.order_id))
            except ValueError:
                g = None
            found[o.order_id] = {
                "d": day,
                "s": g.status if g is not None else "deleted",
                "t": o.created_at,
            }

    def fn(current: dict | None):
        d = dict(current or {})
        m = dict(d.get("m", {}))
        for k, v in found.items():
            m.setdefault(k, v)
        d["m"] = m
        d["v"] = 1
        return d, m

    return FestivalLiveRepository(db).update(org_id, _IDX, fn)


def _view(o: StoreWebOrder, whatsapp: str, courier_name: str = "") -> PublicStoreWebOrder:
    waiting = o.status == "aguardando"
    return PublicStoreWebOrder(
        token=o.token,
        code=o.code,
        name=o.name,
        lines=o.lines,
        total=o.total,
        payment=o.payment,
        pickup=o.pickup,
        pickup_date=o.pickup_date,
        pickup_hours=o.pickup_hours,
        status=o.status,
        hold_until=o.hold_until,
        paid_at=o.paid_at,
        pix_code=o.pix_code if waiting else "",
        pix_url=o.pix_url if waiting else "",
        checkout_url=o.checkout_url if waiting else "",
        test_mode=o.test_mode,
        whatsapp=whatsapp,
        coupon=o.coupon,
        discount=o.discount,
        tier_discount=o.tier_discount,
        tier_label=o.tier_label,
        fulfillment=o.fulfillment,
        address=o.address,
        delivery_fee=o.delivery_fee,
        tracking_url=o.tracking_url,
        courier_name=courier_name,
    )


def _mutate(db: Session, org_id: UUID, day: str, change):
    def fn(current: dict | None):
        doc = dict(current or {})
        orders = [StoreWebOrder.model_validate(x) for x in doc.get("orders", [])]
        seq = int(doc.get("seq", 0))
        box = {"orders": orders, "seq": seq}
        result = change(box)
        return {"orders": [o.model_dump() for o in box["orders"]], "seq": box["seq"]}, result

    return FestivalLiveRepository(db).update(org_id, _key(day), fn)


def _load(db: Session, org_id: UUID, day: str) -> list[StoreWebOrder]:
    doc = FestivalLiveRepository(db).get(org_id, _key(day)) or {}
    return [StoreWebOrder.model_validate(x) for x in doc.get("orders", [])]


def _find_or_create_customer(
    db: Session, org_id: UUID, name: str, phone: str, birth: str | None, address: dict | None = None
) -> UUID:
    digits = re.sub(r"\D", "", phone)
    strip = lambda d: d[2:] if len(d) > 11 and d.startswith("55") else d  # noqa: E731
    repo = CustomerRepository(db)
    for c in repo.list_for_org(org_id):
        if strip(re.sub(r"\D", "", c.phone or "")) == strip(digits):
            if birth and not c.birth_date:
                c.birth_date = _valid_birth(birth)
                db.commit()
            if address:
                c.address = {**(c.address or {}), **address}
                db.commit()
            return c.id if isinstance(c.id, UUID) else UUID(str(c.id))
    d = strip(digits)
    pretty = f"({d[:2]}) {d[2:7]}-{d[7:]}" if len(d) == 11 else f"({d[:2]}) {d[2:6]}-{d[6:]}"
    customer = repo.create(
        organization_id=org_id,
        name=name,
        email=None,
        phone=pretty,
        document=None,
        address=None,
        notes="Cadastrado ao comprar pelo site.",
    )
    if birth:
        customer.birth_date = _valid_birth(birth)
    if address:
        customer.address = address
    db.commit()
    return customer.id if isinstance(customer.id, UUID) else UUID(str(customer.id))


def _order_note(o: StoreWebOrder) -> str:
    state = {
        "pago": f"PAGO pelo site ({_PAY_LABEL[o.payment]})",
        "a_pagar": "A PAGAR NA ENTREGA" if o.fulfillment == "delivery" else "A PAGAR NA RETIRADA",
    }.get(o.status, o.status)
    where = (
        f"🛵 ENTREGA: {o.address} — {o.zone} · {_br(o.pickup_date)} {o.pickup_hours}".strip()
        if o.fulfillment == "delivery"
        else f"Retirada: {o.pickup} — {_br(o.pickup_date)}"
    )
    lines = [
        f"🛒 Pedido pelo site {o.code}",
        where,
        f"Pagamento: {state}",
        f"WhatsApp: {o.phone}",
    ]
    for line in o.lines:
        if line.choices_text:
            lines.append(f"• {line.qty}× {line.name} — {line.choices_text}")
    if o.tier_discount:
        lines.append(f"🏷️ Desconto do pedido ({o.tier_label}): −{_brl(o.tier_discount)}")
    if o.coupon:
        lines.append(f"🏷️ Cupom {o.coupon}: −{_brl(o.discount)}")
    if o.fulfillment == "delivery":
        lines.append(f"Taxa de entrega: {_brl(o.delivery_fee) if o.delivery_fee else 'grátis'}")
    if o.stock_taken:
        names = {line.product_id: line.name for line in o.lines}
        held = ", ".join(f"{q}× {names.get(pid, 'produto')}" for pid, q in o.stock_taken.items())
        lines.append(f"{RESERVED_MARK}: {held} (cancelar este pedido devolve ao estoque)")
    if o.notes:
        lines.append(f"Obs.: {o.notes}")
    return "\n".join(lines)


def _create_gestor_order(db: Session, org_id: UUID, o: StoreWebOrder) -> str:
    """Lança o pedido em Pedidos (com os itens). Pago → status "paid"."""
    customer_id = _find_or_create_customer(
        db,
        org_id,
        o.name,
        o.phone,
        o.birth_date,
        {"bairro": o.zone, "endereco": o.address} if o.fulfillment == "delivery" else None,
    )
    order = create_order(
        db,
        organization_id=org_id,
        customer_id=customer_id,
        quote_id=None,
        notes=_order_note(o),
        created_by=None,
        due_date=date.fromisoformat(o.pickup_date) if o.pickup_date else None,
        status="order",
    )
    order_id = order.id if isinstance(order.id, UUID) else UUID(str(order.id))
    repo = ProductRepository(db)
    for line in o.lines:
        # Tamanho da tabela de bolos não é produto cadastrado: vai com o nome.
        try:
            real = repo.get(org_id, UUID(line.product_id)) is not None
        except ValueError:
            real = False
        add_order_item(
            db,
            organization_id=org_id,
            order_id=order_id,
            project_id=None,
            project_version_id=None,
            description=None
            if real
            else (f"{line.name} — {line.choices_text}" if line.choices_text else line.name)[:200],
            product_id=UUID(line.product_id) if real else None,
            machine_id=None,
            material_id=None,
            quantity=line.qty,
            unit_cost=None,
            unit_price=line.price,
        )
    if o.delivery_fee:
        add_order_item(
            db,
            organization_id=org_id,
            order_id=order_id,
            project_id=None,
            project_version_id=None,
            product_id=None,
            machine_id=None,
            material_id=None,
            quantity=1,
            unit_cost=None,
            unit_price=o.delivery_fee,
            description=f"Taxa de entrega ({o.zone})",
        )
    if o.tier_discount:
        add_order_item(
            db,
            organization_id=org_id,
            order_id=order_id,
            project_id=None,
            project_version_id=None,
            product_id=None,
            machine_id=None,
            material_id=None,
            quantity=1,
            unit_cost=None,
            unit_price=-o.tier_discount,
            description=f"Desconto do pedido ({o.tier_label})",
        )
    if o.discount:
        add_order_item(
            db,
            organization_id=org_id,
            order_id=order_id,
            project_id=None,
            project_version_id=None,
            product_id=None,
            machine_id=None,
            material_id=None,
            quantity=1,
            unit_cost=None,
            unit_price=-o.discount,
            description=f"Cupom {o.coupon}",
        )
    if o.status == "pago":
        fresh = get_order(db, organization_id=org_id, order_id=order_id)
        _set_status_manually(db, fresh, new_status="paid", triggered_by=None)
        db.commit()
    _index_put(
        db,
        org_id,
        str(order_id),
        day=_day_from_token(o.token),
        status="paid" if o.status == "pago" else "order",
    )
    return str(order_id)


def _cart_tiers(settings, items: list[tuple[float, float, int, bool]]) -> tuple[float, str]:
    """Total com a faixa de desconto do pedido — a mesma regra do carrinho
    (computeTotals no site): sem acumular vale o MAIOR desconto (dos produtos
    OU da faixa sobre o preço cheio); acumulando, a faixa vai por cima. Itens
    "fora das promoções" não entram na faixa nem contam para o mínimo."""
    r2 = lambda v: round(v + 1e-9, 2)  # noqa: E731
    items_total = r2(sum(d * q for _, d, q, _ in items))
    tiers = settings.cart_tiers or []
    if not tiers:
        return items_total, ""
    full_elig = r2(sum(f * q for f, _, q, ex in items if not ex))
    items_elig = r2(sum(d * q for _, d, q, ex in items if not ex))
    items_excl = r2(sum(d * q for _, d, q, ex in items if ex))
    base = items_elig if settings.discounts_stack else full_elig
    tier = next((t for t in sorted(tiers, key=lambda t: -t.min_total) if base >= t.min_total), None)
    if tier is None:
        return items_total, ""
    label = f"{tier.percent:g}% OFF no pedido"
    if settings.discounts_stack:
        return r2(items_excl + r2(items_elig * (1 - tier.percent / 100))), label
    with_tier = r2(items_excl + r2(full_elig * (1 - tier.percent / 100)))
    return (with_tier, label) if with_tier < items_total else (items_total, "")


def _delivery_option(settings, payload):
    """Entrega: confere bairro, endereço e faixa; devolve (bairro, endereço, opção)."""
    if not settings.delivery_enabled:
        raise FestivalOrderError("A entrega ainda não está disponível. Escolha retirada.")
    name = " ".join(payload.zone.split()).lower()
    zone = next((z for z in settings.delivery_zones if z.active and z.name.lower() == name), None)
    if zone is None:
        raise FestivalOrderError(
            "Ainda não entregamos nesse bairro. Escolha outro bairro ou retirada."
        )
    street = " ".join(payload.street.split())
    number = " ".join(payload.number.split())
    if len(street) < 3 or not number:
        raise FestivalOrderError("Escreva a rua e o número para a entrega.")
    slots = [x.label for x in settings.delivery_slots]
    if slots and payload.slot not in slots:
        raise FestivalOrderError("Escolha o horário da entrega.")
    parts = [f"{street}, {number}"]
    if payload.complement.strip():
        parts.append(" ".join(payload.complement.split()))
    if payload.reference.strip():
        parts.append(f"Ref.: {' '.join(payload.reference.split())}")
    option = PickupOption(
        label=f"Entrega – {zone.name}",
        date="",
        hours=payload.slot,
        weekdays=settings.delivery_weekdays,
    )
    return zone, " · ".join(parts), option


_COUPON_DOC = "CUPONS"  # usos de cada cupom: {"u": {CODIGO: {"n": usos, "p": [telefones]}}}


def _brl(v: float) -> str:
    return f"R$ {v:,.2f}".replace(",", "X").replace(".", ",").replace("X", ".")


def _coupon_label(c) -> str:
    return f"{c.value:g}% OFF" if c.kind == "percent" else f"{_brl(c.value)} OFF"


def _coupon_eval(settings, code: str, subtotal: float, today: str):
    """Confere as regras fixas do cupom (sem os usos). Devolve (cupom, desconto)."""
    code = re.sub(r"\s+", "", code or "").upper()
    c = next((x for x in settings.coupons if x.code == code and x.active), None)
    if c is None:
        raise FestivalOrderError("Cupom não encontrado. Confira o código.")
    if c.start and today < c.start:
        raise FestivalOrderError(f"Esse cupom vale a partir de {_br(c.start)}.")
    if c.end and today > c.end:
        raise FestivalOrderError("Esse cupom já venceu.")
    if c.min_total and subtotal < c.min_total:
        raise FestivalOrderError(f"Esse cupom vale para pedidos a partir de {_brl(c.min_total)}.")
    if c.kind == "percent":
        discount = round(subtotal * c.value / 100, 2)
    else:
        discount = round(min(c.value, subtotal), 2)
    return c, discount


def _coupon_usage_problem(c, usage: dict, phone: str) -> str | None:
    u = usage.get(c.code, {})
    if c.max_uses and int(u.get("n", 0)) >= c.max_uses:
        return "Esse cupom já esgotou."
    if c.once_per_customer and phone and phone in u.get("p", []):
        return "Você já usou esse cupom."
    return None


def check_coupon(
    db: Session, *, slug: str, code: str, phone: str, subtotal: float, client_key: str
) -> CouponResult:
    org, org_id = _org_for_slug(db, slug)
    _check_rate(f"cupom:{slug}:{client_key}", 30)
    settings = _load_settings(org.settings)
    try:
        c, discount = _coupon_eval(settings, code, subtotal, today_brt())
        usage = (FestivalLiveRepository(db).get(org_id, _COUPON_DOC) or {}).get("u", {})
        problem = _coupon_usage_problem(c, usage, re.sub(r"\D", "", phone or ""))
        if problem:
            raise FestivalOrderError(problem)
    except FestivalOrderError as exc:
        return CouponResult(ok=False, message=str(exc))
    return CouponResult(
        ok=True,
        code=c.code,
        discount=discount,
        label=_coupon_label(c),
        message=f"Cupom {c.code} aplicado: {_coupon_label(c)}",
    )


def _take_coupon(db: Session, org_id: UUID, c, phone: str, *, force_code: str = "") -> None:
    code = force_code or c.code

    def fn(current: dict | None):
        doc = dict(current or {})
        usage = dict(doc.get("u", {}))
        if not force_code:
            problem = _coupon_usage_problem(c, usage, phone)
            if problem:
                raise FestivalOrderError(problem)
        u = dict(usage.get(code, {}))
        u["n"] = int(u.get("n", 0)) + 1
        u["p"] = [*u.get("p", []), phone][-5000:]
        usage[code] = u
        doc["u"] = usage
        return doc, None

    FestivalLiveRepository(db).update(org_id, _COUPON_DOC, fn)


def _release_coupon(db: Session, org_id: UUID, code: str, phone: str) -> None:
    if not code:
        return

    def fn(current: dict | None):
        doc = dict(current or {})
        usage = dict(doc.get("u", {}))
        u = dict(usage.get(code, {}))
        if u:
            u["n"] = max(0, int(u.get("n", 0)) - 1)
            phones = list(u.get("p", []))
            if phone in phones:
                phones.remove(phone)
            u["p"] = phones
            usage[code] = u
        doc["u"] = usage
        return doc, None

    FestivalLiveRepository(db).update(org_id, _COUPON_DOC, fn)


def coupon_usage(db: Session, *, organization_id: UUID) -> dict[str, int]:
    usage = (FestivalLiveRepository(db).get(organization_id, _COUPON_DOC) or {}).get("u", {})
    return {k: int(v.get("n", 0)) for k, v in usage.items()}


def create(
    db: Session, *, slug: str, payload: StoreCheckoutCreate, client_key: str
) -> PublicStoreWebOrder:
    org, org_id = _org_for_slug(db, slug)
    settings = _load_settings(org.settings)
    mp = _mp_settings(db, org_id)
    if payload.payment not in allowed_methods(settings, bool(mp.get("access_token"))):
        raise FestivalOrderError("Essa forma de pagamento não está disponível agora.")
    _check_rate(f"loja:{slug}:{client_key}")
    day = today_brt()

    # Onde e quando retirar (ou receber em casa).
    zone = None
    if payload.fulfillment == "delivery":
        zone, address, option = _delivery_option(settings, payload)
    else:
        options = pickup_options(settings, day)
        option = next((x for x in options if x.label == payload.pickup.strip()), None)
        if option is None:
            raise FestivalOrderError("Escolha onde você vai retirar o pedido.")
    pickup_date = option.date or payload.pickup_date
    earliest = (date.fromisoformat(day) + timedelta(days=settings.checkout_min_days)).isoformat()
    latest = (date.fromisoformat(day) + timedelta(days=120)).isoformat()
    if not pickup_date or not (earliest <= pickup_date <= latest):
        raise FestivalOrderError(
            f"Escolha uma data de {'entrega' if zone else 'retirada'} a partir de {_br(earliest)}."
        )
    if not option.date:
        if pickup_date in option.blocked_dates:
            raise FestivalOrderError(
                "Nesse dia tem festival: a retirada é só lá. Escolha outro dia ou o festival."
            )
        if option.weekdays and _weekday(pickup_date) not in option.weekdays:
            days = ", ".join(_WEEKDAY[d] for d in option.weekdays)
            what = "A entrega" if zone else "A retirada nesse local"
            raise FestivalOrderError(f"{what} é só: {days}.")

    # Preço sempre do catálogo público (com os descontos do produto/promoção)
    # e das escolhas da montagem.
    public = get_public_store(db, slug=slug)
    catalog = {str(p.id): p for p in [*public.products, *public.cake_items]}
    lines: list[StoreCheckoutLine] = []
    tier_items: list[
        tuple[float, float, int, bool]
    ] = []  # cheio, com desconto, qtd, fora das promoções
    lead = 0
    for line in payload.lines:
        product = catalog.get(line.product_id)
        if product is None or product.price_on_request or product.price <= 0:
            raise FestivalOrderError(
                "Um dos produtos não pode ser comprado pelo site. Peça pelo WhatsApp."
            )
        extra, text = _apply_choices(product, line.choices)
        unit = round((product.price + extra) * (1 - (product.discount_percent or 0) / 100), 2)
        tier_items.append((product.price + extra, unit, line.qty, bool(product.promo_excluded)))
        lines.append(
            StoreCheckoutLine(
                product_id=str(product.id),
                name=product.name,
                qty=line.qty,
                price=unit,
                choices_text=text,
            )
        )
        lead = max(lead, product.lead_days)
    min_day = (
        date.fromisoformat(day) + timedelta(days=max(lead, settings.checkout_min_days))
    ).isoformat()
    if pickup_date < min_day:
        raise FestivalOrderError(f"Para esses produtos, a retirada é a partir de {_br(min_day)}.")
    total = round(sum(x.qty * x.price for x in lines), 2)
    # Desconto por valor do pedido (faixas de Minha Loja): mesma conta do carrinho.
    tier_total, tier_label = _cart_tiers(settings, tier_items)
    tier_discount = round(max(0.0, total - tier_total), 2)
    total = round(total - tier_discount, 2)
    phone = re.sub(r"\D", "", payload.phone)
    if len(phone) < 10:
        raise FestivalOrderError("Confira o número do WhatsApp.")
    coupon = None
    discount = 0.0
    if payload.coupon.strip():
        coupon, discount = _coupon_eval(settings, payload.coupon, total, day)
        total = round(max(0.01, total - discount), 2)
    fee = 0.0
    extra: dict = {}
    if zone is not None:
        modes = {pid: settings.product_delivery.get(pid) for pid in {x.product_id for x in lines}}
        only_pickup = [x.name for x in lines if modes.get(x.product_id) == "pickup"]
        if only_pickup:
            raise FestivalOrderError(
                f"{only_pickup[0]}: esse é só para retirar. Escolha retirada ou tire do pedido."
            )
        fee = zone.fee + (settings.delivery_car_extra if "car" in modes.values() else 0)
        if settings.delivery_free_above and total >= settings.delivery_free_above:
            fee = 0.0
        fee = round(fee, 2)
        total = round(total + fee, 2)
        extra = {
            "fulfillment": "delivery",
            "zone": zone.name,
            "address": address,
            "delivery_fee": fee,
        }
    if tier_discount:
        extra = {**extra, "tier_discount": tier_discount, "tier_label": tier_label}

    # Quantidade limitada (estoque do produto): desconta já; volta se não pagar.
    limits = {str(p.id): p.daily_limit for p in catalog.values() if p.daily_limit}
    slot_lines = list(lines)
    if zone is not None:
        cap = next((x.capacity for x in settings.delivery_slots if x.label == option.hours), 0)
        if cap:
            key = f"__entrega__|{option.hours}"
            limits[key] = cap
            slot_lines.append(
                SimpleNamespace(product_id=key, qty=1, name=f"Entrega {option.hours}")
            )
    if coupon is not None:
        _take_coupon(db, org_id, coupon, phone)
    code = coupon.code if coupon is not None else ""
    try:
        slots = _take_slots(db, org_id, pickup_date, slot_lines, limits)
    except Exception:
        _release_coupon(db, org_id, code, phone)
        raise
    try:
        taken = _take_stock(db, org_id, lines)
    except Exception:
        _release_slots(db, org_id, pickup_date, slots)
        _release_coupon(db, org_id, code, phone)
        raise
    try:
        return _create_order(
            db,
            org,
            org_id,
            slug,
            settings,
            payload,
            option,
            pickup_date,
            lines,
            total,
            phone,
            mp,
            taken,
            slots,
            coupon=code,
            discount=discount,
            extra=extra,
        )
    except Exception:
        _release_stock(db, org_id, taken)
        _release_slots(db, org_id, pickup_date, slots)
        _release_coupon(db, org_id, code, phone)
        raise


def _apply_choices(product, choices: dict[str, list[str]]) -> tuple[float, str]:
    """Confere as escolhas da montagem e devolve (acréscimo no preço, resumo)."""
    groups = product.option_groups
    if not groups:
        return 0.0, ""
    extra = 0.0
    parts: list[str] = []
    for g in groups:
        picked = list(dict.fromkeys(choices.get(g.id, [])))
        by_id = {o.id: o for o in g.options}
        if any(pid not in by_id for pid in picked):
            raise FestivalOrderError(
                f"{product.name}: uma opção de “{g.title}” não está mais disponível."
            )
        if len(picked) < g.min or len(picked) > g.max:
            need = f"{g.min}" if g.min == g.max else f"de {g.min} a {g.max}"
            raise FestivalOrderError(f"{product.name}: em “{g.title}” escolha {need}.")
        if picked:
            extra += sum(by_id[pid].price for pid in picked)
            parts.append(f"{g.title}: {', '.join(by_id[pid].name for pid in picked)}")
    return round(extra, 2), " · ".join(parts)


def _slot_key(pickup_date: str) -> str:
    return "K" + pickup_date.replace("-", "")


def _take_slots(
    db: Session, org_id: UUID, pickup_date: str, lines, limits: dict[str, int]
) -> dict[str, int]:
    """Limite de unidades por dia de retirada (ex.: 5 kits por dia)."""
    want: dict[str, int] = {}
    names: dict[str, str] = {}
    for line in lines:
        if line.product_id in limits:
            want[line.product_id] = want.get(line.product_id, 0) + line.qty
            names[line.product_id] = line.name
    if not want:
        return {}

    def fn(current: dict | None):
        doc = dict(current or {})
        used = dict(doc.get("used", {}))
        for pid, qty in want.items():
            left = limits[pid] - used.get(pid, 0)
            if qty > left:
                raise FestivalOrderError(
                    f"{names[pid]}: não há mais vagas para {_br(pickup_date)}. Escolha outro dia."
                    if left <= 0
                    else f"{names[pid]}: para {_br(pickup_date)} só dá para pedir mais {left}."
                )
        for pid, qty in want.items():
            used[pid] = used.get(pid, 0) + qty
        return {"used": used}, None

    FestivalLiveRepository(db).update(org_id, _slot_key(pickup_date), fn)
    return want


def _release_slots(db: Session, org_id: UUID, pickup_date: str, slots: dict[str, int]) -> None:
    if not slots:
        return

    def fn(current: dict | None):
        used = dict((current or {}).get("used", {}))
        for pid, qty in slots.items():
            used[pid] = max(0, used.get(pid, 0) - qty)
        return {"used": used}, None

    FestivalLiveRepository(db).update(org_id, _slot_key(pickup_date), fn)


def _take_stock(db: Session, org_id: UUID, lines: list[StoreCheckoutLine]) -> dict[str, int]:
    want: dict[str, int] = {}
    names: dict[str, str] = {}
    for line in lines:
        want[line.product_id] = want.get(line.product_id, 0) + line.qty
        names[line.product_id] = line.name
    repo = ProductRepository(db)
    products = {}
    for pid, qty in want.items():
        try:
            product = repo.get(org_id, UUID(pid))
        except ValueError:
            product = None
        if product is None or product.stock_quantity is None:
            continue
        if product.stock_quantity < qty:
            left = product.stock_quantity
            raise FestivalOrderError(
                f"{names[pid]}: esgotado." if left <= 0 else f"{names[pid]}: só restam {left}."
            )
        products[pid] = (product, qty)
    taken: dict[str, int] = {}
    for pid, (product, qty) in products.items():
        product.stock_quantity = product.stock_quantity - qty
        taken[pid] = qty
    if taken:
        db.commit()
        _clear_public(db, org_id)
    return taken


def _release_stock(db: Session, org_id: UUID, taken: dict[str, int]) -> None:
    if not taken:
        return
    repo = ProductRepository(db)
    for pid, qty in taken.items():
        product = repo.get(org_id, UUID(pid))
        if product is not None and product.stock_quantity is not None:
            product.stock_quantity = product.stock_quantity + qty
    db.commit()
    _clear_public(db, org_id)


def _clear_public(db: Session, org_id: UUID) -> None:
    from src.application.store import use_cases as store_use_cases

    store_use_cases._public_cache.clear()


def _create_order(
    db,
    org,
    org_id,
    slug,
    settings,
    payload,
    option,
    pickup_date,
    lines,
    total,
    phone,
    mp,
    taken,
    slots,
    coupon: str = "",
    discount: float = 0.0,
    extra: dict | None = None,
):
    day = today_brt()
    now = datetime.now(UTC)
    order_id = secrets.token_hex(12)
    token = day.replace("-", "") + secrets.token_urlsafe(24)
    test_mode = bool(mp.get("test_mode", True))
    box: dict = {}

    def change(doc: dict) -> None:
        doc["seq"] += 1
        o = StoreWebOrder(
            id=order_id,
            token=token,
            code=f"L-{doc['seq']}",
            name=" ".join(payload.name.split()),
            phone=phone,
            birth_date=payload.birth_date or None,
            lines=lines,
            total=total,
            payment=payload.payment,
            pickup=option.label,
            pickup_date=pickup_date,
            pickup_hours=option.hours,
            stock_taken=taken,
            limit_taken=slots,
            coupon=coupon,
            discount=discount,
            coupon_held=bool(coupon),
            notes=" ".join(payload.notes.split()),
            status="a_pagar" if payload.payment == "local" else "aguardando",
            created_at=now.isoformat(),
            hold_until=(now + timedelta(minutes=HOLD_MINUTES.get(payload.payment, 0))).isoformat(),
            test_mode=test_mode,
            **(extra or {}),
        )
        doc["orders"].append(o)
        box["order"] = o

    _mutate(db, org_id, day, change)
    order: StoreWebOrder = box["order"]
    whatsapp = settings.whatsapp

    def attach(**fields):
        def ch(doc: dict) -> None:
            for o in doc["orders"]:
                if o.id == order.id:
                    for k, v in fields.items():
                        setattr(o, k, v)
                    box["order"] = o

        _mutate(db, org_id, day, ch)

    if payload.payment == "local":
        attach(order_id=_create_gestor_order(db, org_id, order))
        return _view(box["order"], whatsapp)

    try:
        if payload.payment == "cartao":
            checkout = mercadopago.create_checkout(
                mp["access_token"],
                reference=order.id,
                amount=total,
                title=f"{org.name} - Pedido {order.code}",
                return_url=_safe_return(payload.return_url, token),
                expires_at=datetime.fromisoformat(order.hold_until).isoformat(
                    timespec="milliseconds"
                ),
                idempotency_key=order.id,
                test_mode=test_mode,
            )
            attach(checkout_url=checkout.url)
        else:
            charge = mercadopago.create_pix(
                mp["access_token"],
                reference=order.id,
                amount=total,
                payer_email=f"pedido.{order.id[:10]}@{slug}.pages.dev",
                payer_name=order.name,
                description=f"{org.name} - Pedido {order.code}",
                idempotency_key=order.id,
                test_mode=test_mode,
            )
            attach(mp_order_id=charge.id, pix_code=charge.pix_code, pix_url=charge.pix_url)
    except PaymentProviderError:
        attach(status="cancelado", stock_taken={}, limit_taken={}, coupon_held=False)
        raise
    return _view(box["order"], whatsapp)


def _sync(db: Session, org_id: UUID, day: str, o: StoreWebOrder) -> StoreWebOrder:
    """Pergunta ao Mercado Pago se pagou; pago → lança em Pedidos como pago."""
    if o.status not in ("aguardando", "expirado") or o.payment == "local":
        return o
    mp = _mp_settings(db, org_id)
    if not mp.get("access_token"):
        return o
    paid_id: str | None = None
    try:
        if o.payment == "cartao":
            found = mercadopago.find_payment(mp["access_token"], o.id)
            if found and found.paid and abs(found.amount - o.total) < 0.01:
                paid_id = found.id
        elif o.mp_order_id:
            remote = mercadopago.get_order(mp["access_token"], o.mp_order_id)
            if remote.paid and abs(remote.total_amount - o.total) < 0.01:
                paid_id = o.mp_order_id
    except PaymentProviderError:
        return o
    if paid_id is None:
        if o.status == "aguardando" and o.hold_until <= datetime.now(UTC).isoformat():
            o.status = "expirado"

            freed: dict = {}

            def ch_exp(doc: dict) -> None:
                for x in doc["orders"]:
                    if x.id == o.id and x.status == "aguardando":
                        x.status = "expirado"
                        freed.update(x.stock_taken)
                        x.stock_taken = {}
                        freed_slots.update(x.limit_taken)
                        x.limit_taken = {}
                        if x.coupon_held:
                            x.coupon_held = False
                            freed_coupon["code"] = x.coupon

            freed_slots: dict = {}
            freed_coupon: dict = {}
            _mutate(db, org_id, day, ch_exp)
            _release_stock(db, org_id, freed)
            _release_slots(db, org_id, o.pickup_date, freed_slots)
            if freed_coupon:
                _release_coupon(db, org_id, freed_coupon["code"], o.phone)
        return o
    box: dict = {}

    retake: dict = {}

    def ch(doc: dict) -> None:
        for x in doc["orders"]:
            if x.id == o.id and x.status in ("aguardando", "expirado"):
                if x.status == "expirado":
                    # Pagou depois do prazo: o estoque tinha voltado; desconta de novo.
                    retake.update({line.product_id: line.qty for line in x.lines})
                    x.stock_taken = dict(retake)
                    if x.coupon and not x.coupon_held:
                        x.coupon_held = True
                        box["recoupon"] = x.coupon
                x.status = "pago"
                x.paid_at = datetime.now(UTC).isoformat()
                x.mp_payment_id = paid_id
                box["new"] = x
            if x.id == o.id:
                box["order"] = x

    _mutate(db, org_id, day, ch)
    if box.get("recoupon"):
        _take_coupon(db, org_id, None, o.phone, force_code=box["recoupon"])
    if retake:
        repo = ProductRepository(db)
        for pid, qty in retake.items():
            product = repo.get(org_id, UUID(pid))
            if product is not None and product.stock_quantity is not None:
                product.stock_quantity = max(0, product.stock_quantity - qty)
        db.commit()
        _clear_public(db, org_id)
    current: StoreWebOrder = box["order"]
    if "new" in box and not current.order_id:
        gestor_id = _create_gestor_order(db, org_id, current)

        def ch2(doc: dict) -> None:
            for x in doc["orders"]:
                if x.id == o.id:
                    x.order_id = gestor_id
                    box["order"] = x

        _mutate(db, org_id, day, ch2)
    return box["order"]


def _find(db: Session, org_id: UUID, token: str) -> tuple[str, StoreWebOrder]:
    day = _day_from_token(token)
    for o in _load(db, org_id, day):
        if secrets.compare_digest(o.token, token):
            return day, o
    raise FestivalOrderError("Pedido não encontrado.")


def get_public(db: Session, *, slug: str, token: str) -> PublicStoreWebOrder:
    org, org_id = _org_for_slug(db, slug)
    day, o = _find(db, org_id, token)
    o = _sync(db, org_id, day, o)
    settings = _load_settings(org.settings)
    courier = next((c for c in settings.couriers if c.id == o.courier_id), None)
    name = courier.name.split()[0] if courier else (o.app_name if o.courier_id == "app" else "")
    view = _view(o, settings.whatsapp, name)
    if o.order_id:
        try:
            g = OrderRepository(db).get(org_id, UUID(o.order_id))
        except ValueError:
            g = None
        view.progress = stage(g.status if g is not None else "deleted", o.courier_status)
    return view


def cancel_public(db: Session, *, slug: str, token: str) -> PublicStoreWebOrder:
    org, org_id = _org_for_slug(db, slug)
    day, o = _find(db, org_id, token)
    o = _sync(db, org_id, day, o)
    if o.status == "aguardando":
        mp = _mp_settings(db, org_id)
        if o.payment == "pix" and o.mp_order_id and mp.get("access_token"):
            mercadopago.cancel_order(mp["access_token"], o.mp_order_id)

        freed: dict = {}

        def ch(doc: dict) -> None:
            for x in doc["orders"]:
                if x.id == o.id and x.status == "aguardando":
                    x.status = "cancelado"
                    freed.update(x.stock_taken)
                    x.stock_taken = {}
                    freed_slots.update(x.limit_taken)
                    x.limit_taken = {}
                    if x.coupon_held:
                        x.coupon_held = False
                        freed_coupon["code"] = x.coupon

        freed_slots: dict = {}
        freed_coupon: dict = {}
        _mutate(db, org_id, day, ch)
        _release_stock(db, org_id, freed)
        _release_slots(db, org_id, o.pickup_date, freed_slots)
        if freed_coupon:
            _release_coupon(db, org_id, freed_coupon["code"], o.phone)
        o.status = "cancelado"
    return _view(o, _load_settings(org.settings).whatsapp)


def _find_by_gestor(
    db: Session, org_id: UUID, gestor_id: str, created_at
) -> tuple[str, StoreWebOrder] | None:
    idx = (FestivalLiveRepository(db).get(org_id, _IDX) or {}).get("m", {})
    days: list[str] = []
    if gestor_id in idx and idx[gestor_id].get("d"):
        days.append(idx[gestor_id]["d"])
    try:
        start = (
            created_at.date()
            if isinstance(created_at, datetime)
            else date.fromisoformat(str(created_at)[:10])
        )
    except (TypeError, ValueError):
        start = date.fromisoformat(today_brt())
    today = date.fromisoformat(today_brt())
    # O pedido em Pedidos nasce no dia do pedido do site ou até 2 dias depois (pagamento).
    for base in (start, today):
        for back in (0, 1, 2, -1):
            d = (base - timedelta(days=back)).isoformat()
            if d not in days:
                days.append(d)
    for day in days:
        for o in _load(db, org_id, day):
            if o.order_id == gestor_id:
                return day, o
    return None


def on_gestor_status(
    db: Session,
    *,
    organization_id: UUID,
    order_id: UUID,
    created_at,
    old_status: str,
    new_status: str,
) -> None:
    """Pedido do site mudou de status em Pedidos (ou foi excluído):
    - atualiza o índice do painel ao vivo e o que a cliente vê;
    - cancelado → devolve o estoque e a vaga do dia; reaberto → desconta de novo;
    - marcado como pago → a página da cliente passa a mostrar "pago"."""
    target = str(order_id)
    hit = _find_by_gestor(db, organization_id, target, created_at)
    if hit is None:
        return
    day, _ = hit
    _index_put(db, organization_id, target, day=day, status=new_status)
    cancelling = new_status in ("cancelled", "deleted") and old_status not in (
        "cancelled",
        "deleted",
    )
    reopening = old_status == "cancelled" and new_status not in ("cancelled", "deleted")
    box: dict = {}

    def ch(doc: dict) -> None:
        for x in doc["orders"]:
            if x.order_id != target:
                continue
            box["pickup_date"] = x.pickup_date
            box["phone"] = x.phone
            if cancelling and x.coupon_held:
                x.coupon_held = False
                box["free_coupon"] = x.coupon
            elif reopening and x.coupon and not x.coupon_held:
                x.coupon_held = True
                box["retake_coupon"] = x.coupon
            if cancelling and (x.stock_taken or x.limit_taken):
                box["free"] = dict(x.stock_taken)
                box["free_slots"] = dict(x.limit_taken)
                x.stock_returned = dict(x.stock_taken)
                x.stock_taken = {}
                x.limit_taken = {}
            elif reopening and x.stock_returned:
                box["retake"] = dict(x.stock_returned)
                x.stock_taken = dict(x.stock_returned)
                x.stock_returned = {}
            if new_status == "paid" and x.status == "a_pagar":
                x.status = "pago"
                x.paid_at = datetime.now(UTC).isoformat()

    _mutate(db, organization_id, day, ch)
    if box.get("free_coupon"):
        _release_coupon(db, organization_id, box["free_coupon"], box["phone"])
    if box.get("retake_coupon"):
        _take_coupon(db, organization_id, None, box["phone"], force_code=box["retake_coupon"])
    if box.get("free"):
        _release_stock(db, organization_id, box["free"])
    if box.get("free_slots"):
        _release_slots(db, organization_id, box["pickup_date"], box["free_slots"])
    if box.get("retake"):
        repo = ProductRepository(db)
        for pid, qty in box["retake"].items():
            product = repo.get(organization_id, UUID(pid))
            if product is not None and product.stock_quantity is not None:
                product.stock_quantity = max(0, product.stock_quantity - qty)
        db.commit()
        _clear_public(db, organization_id)


def live_orders(db: Session, *, organization_id: UUID) -> list[LiveSiteOrder]:
    """Painel ao vivo: pedidos do site em andamento + os fechados nas últimas 12h."""
    try:
        sync_recent(db, organization_id=organization_id)
    except Exception:  # noqa: BLE001 — sem Mercado Pago o painel continua funcionando
        pass
    idx = _index(db, organization_id)
    recent = (datetime.now(UTC) - timedelta(hours=12)).isoformat()
    wanted = {
        gid: e
        for gid, e in idx.items()
        if e.get("s") != "deleted" and (e.get("s") not in _CLOSED or e.get("t", "") >= recent)
    }
    docs: dict[str, list[StoreWebOrder]] = {}
    out: list[LiveSiteOrder] = []
    for gid, e in wanted.items():
        day = e.get("d")
        if not day:
            continue
        if day not in docs:
            docs[day] = _load(db, organization_id, day)
        o = next((x for x in docs[day] if x.order_id == gid), None)
        if o is None:
            continue
        st = e.get("s", "order")
        out.append(
            LiveSiteOrder(
                order_id=gid,
                status=st,
                stage=stage(st, o.courier_status),
                code=o.code,
                token=o.token,
                name=o.name,
                phone=o.phone,
                lines=o.lines,
                total=o.total,
                payment=o.payment,
                paid=o.status == "pago",
                pickup=o.pickup,
                pickup_date=o.pickup_date,
                pickup_hours=o.pickup_hours,
                notes=o.notes,
                created_at=o.created_at,
                coupon=o.coupon,
                discount=o.discount,
                fulfillment=o.fulfillment,
                zone=o.zone,
                address=o.address,
                delivery_fee=o.delivery_fee,
                courier_id=o.courier_id,
                courier_status=o.courier_status,
                tracking_url=o.tracking_url,
                app_name=o.app_name,
            )
        )
    out.sort(key=lambda x: (x.pickup_date, x.created_at))
    return out


def sync_recent(db: Session, *, organization_id: UUID) -> int:
    """Chamado ao abrir Pedidos: confere pagamentos dos últimos 2 dias (caso o
    cliente tenha fechado a página antes da confirmação). Devolve quantos
    pedidos novos entraram."""
    today = date.fromisoformat(today_brt())
    added = 0
    for back in (0, 1):
        day = (today - timedelta(days=back)).isoformat()
        for o in _load(db, organization_id, day):
            if o.status in ("aguardando", "expirado") and o.payment != "local":
                if _sync(db, organization_id, day, o).status == "pago":
                    added += 1
    return added


# ---------------------------------------------------------------- entregadores


def assign_courier(
    db: Session, *, organization_id: UUID, order_id: UUID, payload: CourierAssign
) -> LiveSiteOrder:
    """Pedidos ao vivo: manda o pedido de entrega para um entregador (ou app)."""
    settings = _load_settings(_org_settings(db, organization_id))
    cid = payload.courier_id.strip()
    if cid and cid != "app" and not any(c.id == cid and c.active for c in settings.couriers):
        raise FestivalOrderError("Entregador não encontrado.")
    g = get_order(db, organization_id=organization_id, order_id=order_id)
    hit = _find_by_gestor(db, organization_id, str(order_id), g.created_at)
    if hit is None or hit[1].fulfillment != "delivery":
        raise FestivalOrderError("Esse pedido não é de entrega.")
    day, _ = hit
    tracking = payload.tracking_url.strip()
    if tracking and not tracking.startswith("https://"):
        raise FestivalOrderError("O link de acompanhamento precisa começar com https://")

    def ch(doc: dict) -> None:
        for x in doc["orders"]:
            if x.order_id == str(order_id):
                x.courier_id = cid
                x.courier_status = "assigned" if cid else ""
                x.tracking_url = tracking if cid == "app" else ""
                x.app_name = payload.app_name.strip()[:40] if cid == "app" else ""

    _mutate(db, organization_id, day, ch)
    _index_put(db, organization_id, str(order_id), day=day, courier=cid)
    return next(
        x for x in live_orders(db, organization_id=organization_id) if x.order_id == str(order_id)
    )


def _org_settings(db: Session, org_id: UUID):
    from src.infrastructure.repositories import OrganizationRepository

    org = OrganizationRepository(db).get_by_id(org_id)
    return org.settings if org is not None else None


def _courier_by_key(settings, key: str):
    for c in settings.couriers:
        if c.active and secrets.compare_digest(c.key, key or ""):
            return c
    raise FestivalOrderError("Link de entregador inválido. Peça um novo para a loja.")


def _stop(o: StoreWebOrder, gid: str) -> CourierStop:
    return CourierStop(
        order_id=gid,
        code=o.code,
        name=o.name,
        phone=o.phone,
        address=o.address,
        zone=o.zone,
        date=o.pickup_date,
        slot=o.pickup_hours,
        lines=[
            f"{x.qty}× {x.name}" + (f" ({x.choices_text})" if x.choices_text else "")
            for x in o.lines
        ],
        to_collect=o.total if o.status == "a_pagar" else 0.0,
        status=o.courier_status or "assigned",
        notes=o.notes,
    )


def courier_route(db: Session, *, slug: str, key: str) -> CourierRoute:
    """Página do entregador: as entregas dele que ainda não terminaram (e as de hoje)."""
    org, org_id = _org_for_slug(db, slug)
    settings = _load_settings(org.settings)
    courier = _courier_by_key(settings, key)
    idx = _index(db, org_id)
    recent = (datetime.now(UTC) - timedelta(hours=12)).isoformat()
    docs: dict[str, list[StoreWebOrder]] = {}
    stops: list[CourierStop] = []
    for gid, e in idx.items():
        if e.get("c") != courier.id or e.get("s") in ("cancelled", "deleted"):
            continue
        if e.get("s") in _CLOSED and e.get("t", "") < recent:
            continue
        day = e.get("d")
        if not day:
            continue
        if day not in docs:
            docs[day] = _load(db, org_id, day)
        o = next((x for x in docs[day] if x.order_id == gid), None)
        if o is not None and o.courier_id == courier.id:
            stops.append(_stop(o, gid))
    stops.sort(key=lambda x: (x.status == "entregue", x.date, x.slot, x.code))
    pickup = next(
        (loc.address for loc in settings.locations if is_pickup_point(loc) and loc.address), ""
    )
    return CourierRoute(
        name=courier.name.split()[0],
        shop=settings.display_name or org.name,
        pickup_address=pickup,
        stops=stops,
    )


def courier_action(db: Session, *, slug: str, key: str, order_id: str, action: str) -> CourierRoute:
    """O entregador marca "saí para entrega" ou "entreguei" (cobrando, se for o caso)."""
    from src.application.orders.use_cases import update_order

    org, org_id = _org_for_slug(db, slug)
    settings = _load_settings(org.settings)
    courier = _courier_by_key(settings, key)
    _check_rate(f"entregador:{slug}:{courier.id}", 120)
    try:
        g = get_order(db, organization_id=org_id, order_id=UUID(order_id))
    except ValueError as exc:
        raise FestivalOrderError("Pedido não encontrado.") from exc
    hit = _find_by_gestor(db, org_id, order_id, g.created_at)
    if hit is None or hit[1].courier_id != courier.id:
        raise FestivalOrderError("Essa entrega não está com você.")
    day, o = hit
    if g.status in ("cancelled",):
        raise FestivalOrderError("Esse pedido foi cancelado pela loja.")
    if action == "saiu":

        def ch(doc: dict) -> None:
            for x in doc["orders"]:
                if x.order_id == order_id and x.courier_status != "entregue":
                    x.courier_status = "saiu"

        _mutate(db, org_id, day, ch)
    elif action == "entregue":
        to_collect = o.total if o.status == "a_pagar" else 0.0

        def ch2(doc: dict) -> None:
            for x in doc["orders"]:
                if x.order_id == order_id:
                    x.courier_status = "entregue"
                    x.delivered_at = datetime.now(UTC).isoformat()
                    x.collected = to_collect

        _mutate(db, org_id, day, ch2)
        if to_collect:  # recebeu na entrega: lança como pago (vai para o Financeiro)
            update_order(
                db,
                organization_id=org_id,
                order_id=g.id,
                customer_id=None,
                notes=None,
                status="paid",
            )
        if g.status not in ("delivered", "completed"):
            update_order(
                db,
                organization_id=org_id,
                order_id=g.id,
                customer_id=None,
                notes=None,
                status="delivered",
            )
    else:
        raise FestivalOrderError("Ação inválida.")
    return courier_route(db, slug=slug, key=key)


def courier_report(
    db: Session, *, organization_id: UUID, start: str, end: str
) -> list[CourierReportRow]:
    """Acerto: entregas feitas por entregador entre as datas (data da entrega)."""
    settings = _load_settings(_org_settings(db, organization_id))
    names = {c.id: c for c in settings.couriers}
    idx = _index(db, organization_id)
    docs: dict[str, list[StoreWebOrder]] = {}
    rows: dict[str, CourierReportRow] = {}
    for gid, e in idx.items():
        cid = e.get("c")
        if not cid or cid == "app" or e.get("s") not in ("delivered", "completed"):
            continue
        day = e.get("d")
        if not day:
            continue
        if day not in docs:
            docs[day] = _load(db, organization_id, day)
        o = next((x for x in docs[day] if x.order_id == gid), None)
        if o is None or o.courier_id != cid or not (start <= o.pickup_date <= end):
            continue
        c = names.get(cid)
        row = rows.setdefault(
            cid,
            CourierReportRow(
                courier_id=cid,
                name=c.name if c else "Entregador removido",
                pix=c.pix if c else "",
                deliveries=0,
                to_pay=0,
                collected=0,
                orders=[],
            ),
        )
        row.deliveries += 1
        row.to_pay = round(
            row.to_pay + (c.pay_per_delivery if c and c.pay_per_delivery else o.delivery_fee), 2
        )
        row.collected = round(row.collected + o.collected, 2)
        row.orders.append(o.code)
    return sorted(rows.values(), key=lambda x: x.name)

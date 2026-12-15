"""Cartão fidelidade (selos).

Cada pedido da cliente que foi pago ou entregue (e com valor a partir do
mínimo) vale 1 selo. Ao juntar `loyalty_goal` selos ela ganha o prêmio; a dona
marca o resgate no gestor. Os selos são contados na hora a partir dos pedidos
(não há contador para sair do lugar); só os resgates ficam guardados.
"""

import re
from datetime import UTC, datetime
from uuid import UUID

from sqlalchemy.orm import Session

from src.application.festival.use_cases import _check_rate, _org_for_slug
from src.application.store.use_cases import _load_settings
from src.domain.shared.exceptions import FestivalOrderError
from src.infrastructure.repositories import (
    CustomerRepository,
    FestivalLiveRepository,
    OrderRepository,
    OrganizationRepository,
)
from src.interfaces.http.v1.schemas import LoyaltyCard

_DOC = "FIDELIDADE"  # {"r": {customer_id: [ISO do resgate, ...]}}
COUNTED = {"paid", "production", "firing", "finishing", "packaging", "delivered", "completed"}


def _digits(phone: str | None) -> str:
    d = re.sub(r"\D", "", phone or "")
    return d[2:] if len(d) > 11 and d.startswith("55") else d


def _counts(order, settings) -> bool:
    if order.status not in COUNTED:
        return False
    if settings.loyalty_min_total and float(order.total_amount or 0) < settings.loyalty_min_total:
        return False
    if settings.loyalty_start:
        created = order.created_at
        day = created.date().isoformat() if isinstance(created, datetime) else str(created)[:10]
        if day < settings.loyalty_start:
            return False
    return True


def _card(total: int, redeemed: int, settings) -> LoyaltyCard:
    goal = settings.loyalty_goal
    earned = total // goal
    available = max(0, earned - redeemed)
    # Selos do cartão atual: o que sobra depois dos cartões completos.
    # Com prêmio esperando, o cartão aparece cheio.
    stamps = goal if available else total - earned * goal
    return LoyaltyCard(
        stamps=stamps,
        goal=goal,
        available=available,
        redeemed=redeemed,
        total=total,
        reward=settings.loyalty_reward,
    )


def _redeemed(db: Session, org_id: UUID) -> dict[str, list[str]]:
    return (FestivalLiveRepository(db).get(org_id, _DOC) or {}).get("r", {})


def _settings(db: Session, org_id: UUID):
    org = OrganizationRepository(db).get_by_id(org_id)
    return _load_settings(org.settings if org is not None else None)


def cards_for_org(db: Session, *, organization_id: UUID) -> dict[str, LoyaltyCard]:
    """Todas as clientes com pelo menos 1 selo (tela Clientes)."""
    settings = _settings(db, organization_id)
    totals: dict[str, int] = {}
    for o in OrderRepository(db).list_for_org(organization_id):
        if _counts(o, settings):
            totals[str(o.customer_id)] = totals.get(str(o.customer_id), 0) + 1
    red = _redeemed(db, organization_id)
    ids = set(totals) | set(red)
    return {cid: _card(totals.get(cid, 0), len(red.get(cid, [])), settings) for cid in ids}


def card_for_customer(db: Session, org_id: UUID, customer_id: UUID, settings) -> LoyaltyCard:
    total = sum(
        1
        for o in OrderRepository(db).list_for_customer(org_id, customer_id)
        if _counts(o, settings)
    )
    return _card(total, len(_redeemed(db, org_id).get(str(customer_id), [])), settings)


def redeem(db: Session, *, organization_id: UUID, customer_id: UUID) -> LoyaltyCard:
    settings = _settings(db, organization_id)
    if not settings.loyalty_enabled:
        raise FestivalOrderError("Ligue o cartão fidelidade em Minha Loja.")
    card = card_for_customer(db, organization_id, customer_id, settings)
    if card.available <= 0:
        raise FestivalOrderError("Essa cliente ainda não completou o cartão.")
    key = str(customer_id)

    def fn(current: dict | None):
        doc = dict(current or {})
        r = dict(doc.get("r", {}))
        r[key] = [*r.get(key, []), datetime.now(UTC).isoformat()]
        doc["r"] = r
        return doc, None

    FestivalLiveRepository(db).update(organization_id, _DOC, fn)
    return card_for_customer(db, organization_id, customer_id, settings)


def lookup_public(db: Session, *, slug: str, phone: str, client_key: str) -> LoyaltyCard:
    """A cliente consulta os selos pelo WhatsApp (sem mostrar nome nem dados)."""
    org, org_id = _org_for_slug(db, slug)
    _check_rate(f"fidelidade:{slug}:{client_key}", 30)
    settings = _load_settings(org.settings)
    if not settings.loyalty_enabled:
        raise FestivalOrderError("O cartão fidelidade não está ativo.")
    want = _digits(phone)
    if len(want) < 10:
        raise FestivalOrderError("Confira o WhatsApp com DDD.")
    customer = next(
        (c for c in CustomerRepository(db).list_for_org(org_id) if _digits(c.phone) == want), None
    )
    if customer is None:
        return LoyaltyCard(found=False, goal=settings.loyalty_goal, reward=settings.loyalty_reward)
    cid = customer.id if isinstance(customer.id, UUID) else UUID(str(customer.id))
    return card_for_customer(db, org_id, cid, settings)

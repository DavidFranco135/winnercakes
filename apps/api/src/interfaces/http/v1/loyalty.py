"""Cartão fidelidade: selos por pedido, resgate do prêmio."""

from uuid import UUID

from fastapi import APIRouter, Depends, Request, Response
from sqlalchemy.orm import Session

from src.application.store import loyalty
from src.domain.auth.roles import Role
from src.interfaces.http.dependencies import get_db, require_org_role
from src.interfaces.http.v1.checkout import _run
from src.interfaces.http.v1.schemas import LoyaltyCard, LoyaltyLookup

router = APIRouter(prefix="/organizations/{organization_id}/loyalty", tags=["loyalty"])
public_router = APIRouter(prefix="/public", tags=["public"])


@router.get(
    "", response_model=dict[str, LoyaltyCard], dependencies=[Depends(require_org_role(Role.VIEWER))]
)
def list_cards(organization_id: UUID, response: Response, db: Session = Depends(get_db)):
    return _run(lambda: loyalty.cards_for_org(db, organization_id=organization_id), response)


@router.post(
    "/{customer_id}/redeem",
    response_model=LoyaltyCard,
    dependencies=[Depends(require_org_role(Role.OPERATOR))],
)
def redeem(organization_id: UUID, customer_id: UUID, db: Session = Depends(get_db)):
    return _run(
        lambda: loyalty.redeem(db, organization_id=organization_id, customer_id=customer_id)
    )


@public_router.post("/stores/{slug}/loyalty", response_model=LoyaltyCard)
def lookup(
    slug: str,
    payload: LoyaltyLookup,
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
):
    forwarded = request.headers.get("x-forwarded-for", "")
    client = forwarded.split(",")[0].strip() or (request.client.host if request.client else "?")
    return _run(
        lambda: loyalty.lookup_public(db, slug=slug, phone=payload.phone, client_key=client),
        response,
    )

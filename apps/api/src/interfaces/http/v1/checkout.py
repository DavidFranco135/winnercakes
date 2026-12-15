"""Compra pelo site com retirada (pagamento por Pix, cartão ou na retirada)."""

from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from sqlalchemy.orm import Session

from src.application.store import checkout
from src.domain.auth.roles import Role
from src.domain.shared.exceptions import DomainError
from src.interfaces.http.dependencies import get_db, require_org_role
from src.interfaces.http.errors import as_http_exception
from src.interfaces.http.v1.schemas import (
    CouponCheck,
    CouponResult,
    CourierAssign,
    CourierReportRow,
    CourierRoute,
    LiveSiteOrder,
    PublicStoreWebOrder,
    StoreCheckoutCreate,
)

router = APIRouter(prefix="/organizations/{organization_id}/checkout", tags=["checkout"])
public_router = APIRouter(prefix="/public", tags=["public"])


def _run(fn, response: Response | None = None):
    if response is not None:
        response.headers["Cache-Control"] = "no-store"
    try:
        return fn()
    except DomainError as exc:
        raise as_http_exception(exc) from exc
    except ValueError as exc:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, str(exc)) from exc


@public_router.post("/stores/{slug}/checkout", response_model=PublicStoreWebOrder)
def create_checkout(
    slug: str, payload: StoreCheckoutCreate, request: Request, db: Session = Depends(get_db)
) -> PublicStoreWebOrder:
    forwarded = request.headers.get("x-forwarded-for", "")
    client = forwarded.split(",")[0].strip() or (request.client.host if request.client else "?")
    return _run(lambda: checkout.create(db, slug=slug, payload=payload, client_key=client))


@public_router.post("/stores/{slug}/coupon", response_model=CouponResult)
def check_coupon(
    slug: str, payload: CouponCheck, request: Request, db: Session = Depends(get_db)
) -> CouponResult:
    forwarded = request.headers.get("x-forwarded-for", "")
    client = forwarded.split(",")[0].strip() or (request.client.host if request.client else "?")
    return _run(
        lambda: checkout.check_coupon(
            db,
            slug=slug,
            code=payload.code,
            phone=payload.phone,
            subtotal=payload.subtotal,
            client_key=client,
        )
    )


@public_router.get("/stores/{slug}/checkout/{token}", response_model=PublicStoreWebOrder)
def get_checkout(slug: str, token: str, response: Response, db: Session = Depends(get_db)):
    return _run(lambda: checkout.get_public(db, slug=slug, token=token), response)


@public_router.post("/stores/{slug}/checkout/{token}/cancel", response_model=PublicStoreWebOrder)
def cancel_checkout(slug: str, token: str, db: Session = Depends(get_db)):
    return _run(lambda: checkout.cancel_public(db, slug=slug, token=token))


@router.post("/sync", dependencies=[Depends(require_org_role(Role.VIEWER))])
def sync_checkout(organization_id: UUID, db: Session = Depends(get_db)) -> dict:
    """Pedidos abre e confere pagamentos do site que ainda não entraram."""
    return {"added": _run(lambda: checkout.sync_recent(db, organization_id=organization_id))}


@router.get(
    "/live",
    response_model=list[LiveSiteOrder],
    dependencies=[Depends(require_org_role(Role.VIEWER))],
)
def live_checkout(organization_id: UUID, response: Response, db: Session = Depends(get_db)):
    """Painel ao vivo: pedidos do site em andamento."""
    return _run(lambda: checkout.live_orders(db, organization_id=organization_id), response)


@router.get("/coupons", dependencies=[Depends(require_org_role(Role.VIEWER))])
def coupon_usage(organization_id: UUID, response: Response, db: Session = Depends(get_db)) -> dict:
    """Quantas vezes cada cupom já foi usado (Minha Loja)."""
    return _run(
        lambda: {"uses": checkout.coupon_usage(db, organization_id=organization_id)}, response
    )


@router.post(
    "/{order_id}/courier",
    response_model=LiveSiteOrder,
    dependencies=[Depends(require_org_role(Role.OPERATOR))],
)
def assign_courier(
    organization_id: UUID, order_id: UUID, payload: CourierAssign, db: Session = Depends(get_db)
):
    """Manda um pedido de entrega para um entregador (ou marca que foi por app)."""
    return _run(
        lambda: checkout.assign_courier(
            db, organization_id=organization_id, order_id=order_id, payload=payload
        )
    )


@router.get(
    "/couriers/report",
    response_model=list[CourierReportRow],
    dependencies=[Depends(require_org_role(Role.VIEWER))],
)
def courier_report(
    organization_id: UUID, start: str, end: str, response: Response, db: Session = Depends(get_db)
):
    return _run(
        lambda: checkout.courier_report(db, organization_id=organization_id, start=start, end=end),
        response,
    )


@public_router.get("/stores/{slug}/courier/{key}", response_model=CourierRoute)
def courier_route(slug: str, key: str, response: Response, db: Session = Depends(get_db)):
    return _run(lambda: checkout.courier_route(db, slug=slug, key=key), response)


@public_router.post("/stores/{slug}/courier/{key}/{order_id}/{action}", response_model=CourierRoute)
def courier_action(slug: str, key: str, order_id: str, action: str, db: Session = Depends(get_db)):
    return _run(
        lambda: checkout.courier_action(db, slug=slug, key=key, order_id=order_id, action=action)
    )

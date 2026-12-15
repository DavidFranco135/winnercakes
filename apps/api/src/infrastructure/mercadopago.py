"""Cliente mínimo da API de Orders do Mercado Pago (Pix).

Só duas chamadas: criar a cobrança Pix e consultar se ela foi paga. O "pago"
vale apenas quando o próprio Mercado Pago diz que a order foi processada e
creditada — comprovante, print ou aviso do cliente nunca contam.
"""

from dataclasses import dataclass

import requests

from src.domain.shared.exceptions import PaymentProviderError

_BASE = "https://api.mercadopago.com"
_TIMEOUT = 15


@dataclass
class PixCharge:
    id: str
    pix_code: str
    pix_url: str
    status: str


@dataclass
class OrderStatus:
    status: str
    status_detail: str
    total_amount: float
    external_reference: str

    @property
    def paid(self) -> bool:
        return self.status == "processed" and self.status_detail == "accredited"

    @property
    def dead(self) -> bool:
        return self.status in {"canceled", "expired", "failed", "refunded"}


def _headers(token: str, idempotency_key: str | None = None) -> dict:
    h = {"Authorization": f"Bearer {token}", "Content-Type": "application/json"}
    if idempotency_key:
        h["X-Idempotency-Key"] = idempotency_key
    return h


def create_pix(
    token: str,
    *,
    reference: str,
    amount: float,
    payer_email: str,
    payer_name: str,
    description: str,
    idempotency_key: str,
    test_mode: bool,
) -> PixCharge:
    value = f"{amount:.2f}"
    body = {
        "type": "online",
        "external_reference": reference,
        "total_amount": value,
        "processing_mode": "automatic",
        "description": description[:120],
        "payer": {
            "email": payer_email,
            # No ambiente de teste, "APRO" faz o Mercado Pago aprovar sozinho.
            "first_name": "APRO" if test_mode else payer_name[:40],
        },
        "transactions": {
            "payments": [
                {
                    "amount": value,
                    "payment_method": {"id": "pix", "type": "bank_transfer"},
                    "expiration_time": "PT30M",
                }
            ]
        },
    }
    try:
        res = requests.post(
            f"{_BASE}/v1/orders",
            json=body,
            headers=_headers(token, idempotency_key),
            timeout=_TIMEOUT,
        )
    except requests.RequestException as exc:
        raise PaymentProviderError("Não foi possível falar com o Mercado Pago.") from exc
    if res.status_code >= 300:
        raise PaymentProviderError(f"Mercado Pago recusou a cobrança ({res.status_code}).")
    data = res.json()
    payment = ((data.get("transactions") or {}).get("payments") or [{}])[0]
    method = payment.get("payment_method") or {}
    return PixCharge(
        id=str(data.get("id", "")),
        pix_code=method.get("qr_code", "") or "",
        pix_url=method.get("ticket_url", "") or "",
        status=str(data.get("status", "")),
    )


def get_order(token: str, order_id: str) -> OrderStatus:
    try:
        res = requests.get(
            f"{_BASE}/v1/orders/{order_id}", headers=_headers(token), timeout=_TIMEOUT
        )
    except requests.RequestException as exc:
        raise PaymentProviderError("Não foi possível falar com o Mercado Pago.") from exc
    if res.status_code >= 300:
        raise PaymentProviderError(f"Mercado Pago não encontrou a cobrança ({res.status_code}).")
    data = res.json()
    try:
        total = float(data.get("total_amount") or 0)
    except (TypeError, ValueError):
        total = 0.0
    return OrderStatus(
        status=str(data.get("status", "")),
        status_detail=str(data.get("status_detail", "")),
        total_amount=total,
        external_reference=str(data.get("external_reference", "")),
    )


def cancel_order(token: str, order_id: str) -> None:
    try:
        requests.post(
            f"{_BASE}/v1/orders/{order_id}/cancel",
            headers=_headers(token, f"cancel-{order_id}"),
            timeout=_TIMEOUT,
        )
    except requests.RequestException:
        pass  # melhor esforço: a cobrança expira sozinha em 30 min


def refund_order(token: str, order_id: str) -> None:
    """Devolução total do Pix (corpo vazio = reembolso total)."""
    try:
        res = requests.post(
            f"{_BASE}/v1/orders/{order_id}/refund",
            headers=_headers(token, f"refund-{order_id}"),
            timeout=_TIMEOUT,
        )
    except requests.RequestException as exc:
        raise PaymentProviderError("Não foi possível falar com o Mercado Pago.") from exc
    if res.status_code >= 300:
        detail = ""
        try:
            detail = (res.json().get("errors") or [{}])[0].get("message", "") or res.json().get(
                "message", ""
            )
        except ValueError:
            pass
        suffix = f": {detail}" if detail else ""
        raise PaymentProviderError(f"Mercado Pago recusou a devolução ({res.status_code}){suffix}.")


# ---------------------------------------------------------------------------
# Cartão: página de pagamento do Mercado Pago (Checkout Pro). O cliente paga lá
# (cartão ou Pix) e volta para o ticket; o "pago" vem da busca do pagamento
# pela referência do pedido, nunca do retorno do navegador.
# ---------------------------------------------------------------------------


@dataclass
class Checkout:
    id: str
    url: str


def create_checkout(
    token: str,
    *,
    reference: str,
    amount: float,
    title: str,
    return_url: str,
    expires_at: str,
    idempotency_key: str,
    test_mode: bool,
) -> Checkout:
    body: dict = {
        "items": [
            {
                "title": title[:120],
                "quantity": 1,
                "unit_price": round(amount, 2),
                "currency_id": "BRL",
            }
        ],
        "external_reference": reference,
        "expires": True,
        "date_of_expiration": expires_at,
        "payment_methods": {"installments": 1},
        "statement_descriptor": "WINNERCAKES",
    }
    if return_url:
        body["back_urls"] = {"success": return_url, "pending": return_url, "failure": return_url}
        body["auto_return"] = "approved"
    try:
        res = requests.post(
            f"{_BASE}/checkout/preferences",
            json=body,
            headers=_headers(token, idempotency_key),
            timeout=_TIMEOUT,
        )
    except requests.RequestException as exc:
        raise PaymentProviderError("Não foi possível falar com o Mercado Pago.") from exc
    if res.status_code >= 300:
        raise PaymentProviderError(f"Mercado Pago recusou o pagamento ({res.status_code}).")
    data = res.json()
    url = data.get("sandbox_init_point") if test_mode else data.get("init_point")
    return Checkout(id=str(data.get("id", "")), url=str(url or data.get("init_point") or ""))


@dataclass
class PaymentFound:
    id: str
    status: str
    amount: float

    @property
    def paid(self) -> bool:
        return self.status == "approved"


def find_payment(token: str, reference: str) -> PaymentFound | None:
    """O pagamento aprovado (ou o mais recente) do pedido, pela referência."""
    try:
        res = requests.get(
            f"{_BASE}/v1/payments/search",
            params={"external_reference": reference, "sort": "date_created", "criteria": "desc"},
            headers=_headers(token),
            timeout=_TIMEOUT,
        )
    except requests.RequestException as exc:
        raise PaymentProviderError("Não foi possível falar com o Mercado Pago.") from exc
    if res.status_code >= 300:
        raise PaymentProviderError(f"Mercado Pago não respondeu ({res.status_code}).")
    results = res.json().get("results") or []
    found = [
        PaymentFound(
            id=str(r.get("id", "")),
            status=str(r.get("status", "")),
            amount=float(r.get("transaction_amount") or 0),
        )
        for r in results
        if str(r.get("external_reference", "")) == reference
    ]
    return next((p for p in found if p.paid), found[0] if found else None)


def refund_payment(token: str, payment_id: str) -> None:
    """Devolução total de um pagamento (cartão)."""
    try:
        res = requests.post(
            f"{_BASE}/v1/payments/{payment_id}/refunds",
            json={},
            headers=_headers(token, f"refund-{payment_id}"),
            timeout=_TIMEOUT,
        )
    except requests.RequestException as exc:
        raise PaymentProviderError("Não foi possível falar com o Mercado Pago.") from exc
    if res.status_code >= 300:
        raise PaymentProviderError(f"Mercado Pago recusou a devolução ({res.status_code}).")

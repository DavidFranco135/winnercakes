// Compra pelo site com retirada: o cliente paga (Pix, cartão ou na retirada)
// e escolhe onde e quando retirar. O pedido cai em Pedidos no gestor.
import { apiFetch } from "@/lib/api-client";

export type CheckoutMethod = "pix" | "cartao" | "local";

export const CHECKOUT_LABELS: Record<CheckoutMethod, string> = {
  pix: "Pix agora",
  cartao: "Cartão",
  local: "Pagar na retirada",
};

export type WebOrder = {
  token: string;
  code: string;
  name: string;
  lines: { product_id: string; name: string; qty: number; price: number; choices_text?: string }[];
  total: number;
  payment: CheckoutMethod;
  pickup: string;
  pickup_date: string;
  pickup_hours?: string;
  status: "aguardando" | "pago" | "a_pagar" | "cancelado" | "expirado";
  hold_until: string;
  paid_at: string | null;
  pix_code: string;
  pix_url: string;
  checkout_url: string;
  test_mode: boolean;
  whatsapp: string;
  coupon?: string;
  discount?: number;
  tier_discount?: number;
  tier_label?: string;
  fulfillment?: "pickup" | "delivery";
  address?: string;
  delivery_fee?: number;
  tracking_url?: string;
  courier_name?: string;
  /** Andamento depois de entrar em Pedidos. */
  progress?: Progress | null;
};

export type Progress = "recebido" | "producao" | "pronto" | "saiu" | "retirado" | "cancelado";

/** Pedido do site no painel ao vivo do gestor. */
export type LiveSiteOrder = {
  order_id: string;
  status: string;
  stage: Progress;
  code: string;
  token: string;
  name: string;
  phone: string;
  lines: { product_id: string; name: string; qty: number; price: number; choices_text?: string }[];
  total: number;
  payment: CheckoutMethod;
  paid: boolean;
  pickup: string;
  pickup_date: string;
  pickup_hours?: string;
  notes?: string;
  created_at: string;
  coupon?: string;
  discount?: number;
  fulfillment?: "pickup" | "delivery";
  zone?: string;
  address?: string;
  delivery_fee?: number;
  courier_id?: string;
  courier_status?: "" | "assigned" | "saiu" | "entregue";
  tracking_url?: string;
  app_name?: string;
};

export type CourierStop = {
  order_id: string;
  code: string;
  name: string;
  phone: string;
  address: string;
  zone: string;
  date: string;
  slot: string;
  lines: string[];
  to_collect: number;
  status: "assigned" | "saiu" | "entregue";
  notes: string;
};

export type CourierRoute = { name: string; shop: string; pickup_address: string; stops: CourierStop[] };

export type CourierReportRow = {
  courier_id: string;
  name: string;
  pix: string;
  deliveries: number;
  to_pay: number;
  collected: number;
  orders: string[];
};

export type CouponResult = { ok: boolean; code: string; discount: number; label: string; message: string };

export function checkCoupon(slug: string, code: string, phone: string, subtotal: number): Promise<CouponResult> {
  return apiFetch<CouponResult>(`/api/v1/public/stores/${encodeURIComponent(slug)}/coupon`, {
    method: "POST",
    body: JSON.stringify({ code, phone, subtotal }),
  });
}

const path = (slug: string) => `/api/v1/public/stores/${encodeURIComponent(slug)}/checkout`;

export function webOrderHref(slug: string, token: string): string {
  return `/compra?s=${encodeURIComponent(slug)}&t=${encodeURIComponent(token)}`;
}

export function createWebOrder(
  slug: string,
  body: {
    name: string;
    phone: string;
    birth_date?: string | null;
    lines: { product_id: string; qty: number; choices?: Record<string, string[]> }[];
    payment: CheckoutMethod;
    pickup: string;
    pickup_date: string;
    notes: string;
    return_url: string;
    coupon?: string;
    fulfillment?: "pickup" | "delivery";
    zone?: string;
    street?: string;
    number?: string;
    complement?: string;
    reference?: string;
    slot?: string;
  }
): Promise<WebOrder> {
  return apiFetch<WebOrder>(path(slug), { method: "POST", body: JSON.stringify(body) });
}

export function getWebOrder(slug: string, token: string): Promise<WebOrder> {
  return apiFetch<WebOrder>(`${path(slug)}/${encodeURIComponent(token)}`);
}

export function cancelWebOrder(slug: string, token: string): Promise<WebOrder> {
  return apiFetch<WebOrder>(`${path(slug)}/${encodeURIComponent(token)}/cancel`, { method: "POST" });
}

// Pedidos feitos neste aparelho (para reabrir a página do pedido).
const KEY = "loja-compras";
export function saveWebOrder(slug: string, token: string, code: string) {
  try {
    const all = (JSON.parse(localStorage.getItem(KEY) || "[]") as { slug: string; token: string; code: string; at: number }[])
      .filter((x) => x.token !== token && Date.now() - x.at < 30 * 86400000);
    localStorage.setItem(KEY, JSON.stringify([...all, { slug, token, code, at: Date.now() }].slice(-20)));
  } catch {}
}

export function savedWebOrders(slug: string): { token: string; code: string }[] {
  try {
    return (JSON.parse(localStorage.getItem(KEY) || "[]") as { slug: string; token: string; code: string; at: number }[])
      .filter((x) => x.slug === slug && Date.now() - x.at < 30 * 86400000);
  } catch {
    return [];
  }
}

export function brDate(iso: string): string {
  return iso.length === 10 ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : iso;
}

export function addDaysISO(days: number): string {
  const s = new Date().toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" });
  const [y, m, d] = s.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

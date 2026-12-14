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
};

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

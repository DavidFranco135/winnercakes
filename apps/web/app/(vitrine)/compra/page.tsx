"use client";

// Página do pedido feito pelo site com retirada: Pix (QR/copia e cola),
// cartão (link do Mercado Pago) ou "pague na retirada". Atualiza sozinha.

import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import QRCode from "qrcode";
import { ApiError } from "@/lib/api-client";
import { brDate, cancelWebOrder, getWebOrder, saveWebOrder, type Progress, type WebOrder } from "@/lib/checkout";
import { formatBRL, themeVars, whatsappLink } from "@/lib/store";
import { playChime, unlockChime } from "@/lib/chime";

function useQr(text: string | null | undefined) {
  const [url, setUrl] = useState("");
  useEffect(() => {
    if (!text) return;
    let alive = true;
    QRCode.toDataURL(text, { margin: 1, width: 520, errorCorrectionLevel: "M", color: { dark: "#1f1410", light: "#ffffff" } })
      .then((u) => alive && setUrl(u))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [text]);
  return text ? url : "";
}

function Countdown({ until }: { until: string }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  const left = Math.max(0, new Date(until).getTime() - now);
  return (
    <span className="font-semibold tabular-nums">
      {Math.floor(left / 60000)}:{String(Math.floor((left % 60000) / 1000)).padStart(2, "0")}
    </span>
  );
}

const STEPS: { key: Progress; label: string; icon: string }[] = [
  { key: "recebido", label: "Recebido", icon: "📝" },
  { key: "producao", label: "Em produção", icon: "👩‍🍳" },
  { key: "pronto", label: "Pronto para retirar", icon: "🎂" },
  { key: "retirado", label: "Retirado", icon: "🛍️" },
];

const DELIVERY_STEPS: { key: Progress; label: string; icon: string }[] = [
  { key: "recebido", label: "Recebido", icon: "📝" },
  { key: "producao", label: "Em produção", icon: "👩‍🍳" },
  { key: "saiu", label: "Saiu para entrega", icon: "🛵" },
  { key: "retirado", label: "Entregue", icon: "🏠" },
];

const STEP_TEXT: Record<Progress, string> = {
  recebido: "Recebemos seu pedido! Logo ele entra em produção.",
  producao: "Seu pedido está sendo preparado com carinho.",
  pronto: "Seu pedido está pronto! Pode vir retirar.",
  saiu: "Seu pedido saiu para entrega! 🛵",
  retirado: "Pedido retirado. Obrigada e bom apetite! 💛",
  cancelado: "Este pedido foi cancelado. Qualquer dúvida, fale com a loja no WhatsApp.",
};

function Tracker({ progress, delivery = false, courier = "" }: { progress: Progress; delivery?: boolean; courier?: string }) {
  if (progress === "cancelado") {
    return <p className="rounded-2xl bg-neutral-100 p-4 text-center text-sm text-neutral-700">{STEP_TEXT.cancelado}</p>;
  }
  const steps = delivery ? DELIVERY_STEPS : STEPS;
  // Na entrega, "pronto" ainda é a etapa de produção (esperando o entregador).
  const at = steps.findIndex((s) => s.key === (delivery && progress === "pronto" ? "producao" : progress));
  const text = delivery
    ? progress === "pronto"
      ? "Seu pedido está pronto e já vai sair para entrega."
      : progress === "saiu"
        ? `Seu pedido saiu para entrega${courier ? ` com ${courier}` : ""}! 🛵`
        : progress === "retirado"
          ? "Pedido entregue. Obrigada e bom apetite! 💛"
          : STEP_TEXT[progress]
    : STEP_TEXT[progress];
  return (
    <div className="space-y-3">
      <ol className="flex items-start justify-between gap-1">
        {steps.map((s, i) => {
          const done = i <= at;
          return (
            <li key={s.key} className="relative flex flex-1 flex-col items-center text-center">
              {i > 0 && (
                <span
                  aria-hidden
                  className={`absolute right-1/2 top-5 h-1 w-full -translate-y-1/2 rounded ${i <= at ? "bg-emerald-500" : "bg-[var(--line)]"}`}
                />
              )}
              <span
                className={`relative z-10 flex h-10 w-10 items-center justify-center rounded-full text-lg ${
                  done ? "bg-emerald-500 text-white shadow" : "bg-[var(--bg)] opacity-60 ring-1 ring-[var(--line)]"
                } ${i === at && progress !== "retirado" ? "ring-4 ring-emerald-200" : ""}`}
              >
                {s.icon}
              </span>
              <span className={`mt-1.5 text-[11px] leading-tight ${i === at ? "font-semibold" : "text-[var(--muted)]"}`}>{s.label}</span>
            </li>
          );
        })}
      </ol>
      <p className={`text-center text-sm ${progress === "pronto" || progress === "saiu" ? "font-bold text-emerald-700" : ""}`}>{text}</p>
    </div>
  );
}

function Compra() {
  const params = useSearchParams();
  const slug = params.get("s") ?? "";
  const token = params.get("t") ?? "";
  const [order, setOrder] = useState<WebOrder | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [canceling, setCanceling] = useState(false);

  const load = useCallback(async () => {
    if (!slug || !token) return;
    try {
      const o = await getWebOrder(slug, token);
      setOrder(o);
      setError(null);
      saveWebOrder(slug, token, o.code);
      return o;
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Sem conexão. Tentando de novo…");
      return null;
    }
  }, [slug, token]);

  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      const o = await load();
      // Esperando pagamento: confere a cada 4 s. Depois, só o andamento (a cada 30 s).
      const done = o && (o.progress === "retirado" || o.progress === "cancelado" || o.status === "cancelado" || o.status === "expirado");
      if (alive && !done) timer = setTimeout(tick, !o || o.status === "aguardando" ? 4000 : 30000);
    };
    tick();
    return () => {
      alive = false;
      if (timer) clearTimeout(timer);
    };
  }, [load]);

  const last = useRef<string | null>(null);
  useEffect(() => {
    if (!order) return;
    const key = `${order.status}/${order.progress ?? ""}`;
    if (last.current?.startsWith("aguardando") && order.status === "pago") playChime();
    else if (last.current && !last.current.endsWith("/pronto") && order.progress === "pronto" && order.fulfillment !== "delivery") playChime();
    else if (last.current && !last.current.endsWith("/saiu") && order.progress === "saiu") playChime();
    last.current = key;
  }, [order]);
  useEffect(() => {
    const on = () => unlockChime();
    window.addEventListener("pointerdown", on, { once: true });
    return () => window.removeEventListener("pointerdown", on);
  }, []);

  const pixQr = useQr(order?.status === "aguardando" && order.payment === "pix" ? order.pix_code : null);
  const back = "/";

  async function copyPix() {
    if (!order?.pix_code) return;
    try {
      await navigator.clipboard.writeText(order.pix_code);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      window.prompt("Copie o código Pix:", order.pix_code);
    }
  }

  async function cancel() {
    if (!window.confirm("Cancelar este pedido?")) return;
    setCanceling(true);
    try {
      setOrder(await cancelWebOrder(slug, token));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Sem conexão para cancelar agora.");
    } finally {
      setCanceling(false);
    }
  }

  if (!slug || !token) return <p className="p-10 text-center">Link de pedido incompleto.</p>;

  const notice =
    order &&
    whatsappLink(
      order.whatsapp,
      `Oi! Fiz o pedido ${order.code} pelo site (${order.lines.map((l) => `${l.qty}× ${l.name}`).join(", ")}). ` +
        (order.fulfillment === "delivery"
          ? `Entrega: ${order.address} (${order.pickup.replace(/^Entrega – /, "")}) em ${brDate(order.pickup_date)}${order.pickup_hours ? `, ${order.pickup_hours}` : ""}. `
          : `Retirada: ${order.pickup} em ${brDate(order.pickup_date)}. `) +
        (order.status === "pago"
          ? "Já está pago."
          : order.status === "a_pagar"
            ? `Vou pagar na ${order.fulfillment === "delivery" ? "entrega" : "retirada"}.`
            : "")
    );

  return (
    <div style={themeVars("vermelho", "winner")} className="min-h-screen bg-[var(--bg)] px-4 py-6 text-[var(--ink)]">
      <div className="mx-auto max-w-md space-y-5">
        <a href={back} className="text-sm text-[var(--muted)]">← Voltar para a loja</a>
        {!order && !error && <p className="py-20 text-center text-[var(--muted)]">Carregando pedido…</p>}
        {error && !order && <p className="rounded-2xl bg-red-50 p-4 text-sm text-red-700">{error}</p>}

        {order && (
          <div className="overflow-hidden rounded-[28px] border border-[var(--line)] bg-[var(--surface)] shadow-xl">
            <div
              className={`px-6 py-5 text-center ${
                order.progress === "cancelado"
                  ? "bg-neutral-200 text-neutral-700"
                  : order.status === "pago"
                  ? "bg-emerald-600 text-white"
                  : order.status === "a_pagar"
                    ? "bg-amber-500 text-white"
                    : order.status === "aguardando"
                      ? "bg-[var(--accent)] text-[var(--accent-ink)]"
                      : "bg-neutral-200 text-neutral-700"
              }`}
            >
              <p className="text-xs font-semibold uppercase tracking-[0.2em] opacity-80">Pedido</p>
              <p className="font-[family-name:var(--font-display)] text-5xl font-bold">{order.code}</p>
              <p className="mt-1 text-sm opacity-90">{order.name}</p>
            </div>
            <p className="border-b border-[var(--line)] bg-[var(--accent-soft)] px-6 py-3 text-center text-sm text-[var(--accent-text)]">
              {order.fulfillment === "delivery" ? (
                <>
                  🛵 Entrega em <b>{order.address}</b>
                  <br />
                  <span className="text-xs">{order.pickup.replace(/^Entrega – /, "")}</span>
                </>
              ) : (
                <>
                  📍 Retirar em <b>{order.pickup}</b>
                </>
              )}
              <br />📅 <b>{brDate(order.pickup_date)}</b>
              {order.pickup_hours ? <> · 🕑 <b>{order.pickup_hours}</b></> : null}
            </p>

            <div className="space-y-5 p-6">
              {order.progress && (order.status === "pago" || order.status === "a_pagar" || order.progress === "cancelado") && (
                <Tracker progress={order.progress} delivery={order.fulfillment === "delivery"} courier={order.courier_name} />
              )}
              {order.tracking_url && order.progress !== "retirado" && order.progress !== "cancelado" && (
                <a
                  href={order.tracking_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="block w-full rounded-full border border-[var(--accent)] py-3 text-center text-sm font-semibold text-[var(--accent-text)]"
                >
                  📍 Acompanhar o entregador
                </a>
              )}
              {order.status === "aguardando" && order.test_mode && (
                <p className="rounded-xl bg-amber-100 p-3 text-xs text-amber-900">MODO TESTE: nenhum dinheiro é cobrado.</p>
              )}
              {order.status === "aguardando" && order.payment === "pix" && (
                <>
                  <p className="text-center text-sm">
                    Pague o Pix para confirmar o pedido. O código vale por <Countdown until={order.hold_until} />.
                  </p>
                  {pixQr ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={pixQr} alt="QR code do Pix" className="mx-auto w-64 rounded-2xl" />
                  ) : (
                    <div className="mx-auto h-64 w-64 animate-pulse rounded-2xl bg-[var(--accent-soft)]" />
                  )}
                  <button onClick={copyPix} className="w-full rounded-full bg-[var(--accent)] py-3.5 font-semibold text-[var(--accent-ink)]">
                    {copied ? "Código copiado!" : "Copiar código Pix (copia e cola)"}
                  </button>
                  <p className="text-center text-xs text-[var(--muted)]">Esta tela muda sozinha quando o pagamento cair.</p>
                </>
              )}
              {order.status === "aguardando" && order.payment === "cartao" && (
                <>
                  <p className="text-center text-sm">
                    Pague com cartão para confirmar o pedido (vale por <Countdown until={order.hold_until} />).
                  </p>
                  {order.checkout_url && (
                    <a href={order.checkout_url} className="block w-full rounded-full bg-[var(--accent)] py-3.5 text-center font-semibold text-[var(--accent-ink)]">
                      💳 Pagar {formatBRL(order.total)} com cartão
                    </a>
                  )}
                  <p className="text-center text-xs text-[var(--muted)]">
                    Pagamento na página segura do Mercado Pago. Esta tela muda sozinha quando for aprovado.
                  </p>
                </>
              )}
              {order.status === "aguardando" && (
                <button onClick={cancel} disabled={canceling} className="w-full text-center text-sm text-[var(--muted)] underline">
                  Cancelar pedido
                </button>
              )}
              {order.status === "pago" && order.progress !== "retirado" && order.progress !== "cancelado" && (
                <p className="text-center text-lg font-bold text-emerald-700">
                  ✓ Pago! Na {order.fulfillment === "delivery" ? "entrega" : "retirada"}, diga o código <span className="whitespace-nowrap">{order.code}</span>.
                </p>
              )}
              {order.status === "a_pagar" && order.progress !== "retirado" && order.progress !== "cancelado" && (
                <p className="text-center text-lg font-bold text-amber-700">
                  ✓ Pedido feito! Pague {formatBRL(order.total)} na {order.fulfillment === "delivery" ? "entrega" : "retirada"} e diga o código {order.code}.
                </p>
              )}
              {(order.status === "pago" || order.status === "a_pagar") && order.progress !== "retirado" && notice && order.whatsapp && (
                <a
                  href={notice}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex w-full items-center justify-center gap-2 rounded-full bg-[#25d366] py-3.5 font-semibold text-white"
                >
                  Avisar a loja no WhatsApp
                </a>
              )}
              {(order.status === "expirado" || order.status === "cancelado") && (
                <div className="space-y-3 text-center">
                  <p className="text-sm">{order.status === "expirado" ? "O tempo para pagar acabou." : "Pedido cancelado."}</p>
                  <a href={back} className="inline-block rounded-full bg-[var(--accent)] px-6 py-3 text-sm font-semibold text-[var(--accent-ink)]">
                    Fazer outro pedido
                  </a>
                </div>
              )}

              <ul className="space-y-1 border-t border-[var(--line)] pt-4 text-sm">
                {order.lines.map((l) => (
                  <li key={`${l.product_id}-${l.choices_text ?? ""}`} className="flex justify-between gap-3">
                    <span>
                      {l.qty}× {l.name}
                      {l.choices_text && <span className="block text-xs text-[var(--muted)]">{l.choices_text}</span>}
                    </span>
                    <span>{formatBRL(l.qty * l.price)}</span>
                  </li>
                ))}
                {!!order.delivery_fee && (
                  <li className="flex justify-between">
                    <span>🛵 Taxa de entrega</span>
                    <span>{formatBRL(order.delivery_fee)}</span>
                  </li>
                )}
                {!!order.tier_discount && (
                  <li className="flex justify-between text-emerald-700">
                    <span>🏷️ {order.tier_label || "Desconto do pedido"}</span>
                    <span>−{formatBRL(order.tier_discount)}</span>
                  </li>
                )}
                {!!order.discount && (
                  <li className="flex justify-between text-emerald-700">
                    <span>🏷️ Cupom {order.coupon}</span>
                    <span>−{formatBRL(order.discount)}</span>
                  </li>
                )}
                <li className="flex justify-between pt-1 font-semibold">
                  <span>Total</span>
                  <span>{formatBRL(order.total)}</span>
                </li>
              </ul>
            </div>
          </div>
        )}
        {error && order && <p className="text-center text-xs text-[var(--muted)]">{error}</p>}
      </div>
    </div>
  );
}

export default function CompraPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-neutral-50" />}>
      <Compra />
    </Suspense>
  );
}

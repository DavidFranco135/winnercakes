"use client";

// "Pagar e retirar": o cliente escolhe onde e quando retirar e como pagar
// (Pix, cartão ou na retirada). O pedido vai direto para Pedidos no gestor.

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { ApiError } from "@/lib/api-client";
import {
  CHECKOUT_LABELS,
  addDaysISO,
  checkCoupon,
  createWebOrder,
  saveWebOrder,
  webOrderHref,
  type CheckoutMethod,
} from "@/lib/checkout";
import { WEEKDAY_SHORT, formatBRL, type DeliveryZone, type OrderLine, type PickupOption } from "@/lib/store";

export type DeliveryInfo = {
  zones: DeliveryZone[];
  freeAbove: number;
  weekdays: number[];
  slots: string[];
  carExtra: number;
  modes: Record<string, "car" | "pickup">;
};
import { maskPhone } from "@/lib/signup";
import type { CustomerInfo } from "./CartDrawer";

export function StoreCheckout({
  slug,
  lines,
  total,
  customer,
  onCustomer,
  methods,
  pickups,
  minDays,
  coupons = false,
  delivery = null,
  tierOff = null,
  onClose,
  onDone,
}: {
  slug: string;
  lines: OrderLine[];
  total: number;
  customer: CustomerInfo;
  onCustomer: (next: CustomerInfo) => void;
  methods: CheckoutMethod[];
  pickups: PickupOption[];
  minDays: number;
  coupons?: boolean;
  delivery?: DeliveryInfo | null;
  tierOff?: { amount: number; label: string } | null;
  onClose: () => void;
  onDone: () => void;
}) {
  const [payment, setPayment] = useState<CheckoutMethod>(methods[0]);
  const [pickup, setPickup] = useState(pickups.length === 1 ? pickups[0].label : "");
  const [day, setDay] = useState("");
  const [agree, setAgree] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [couponOpen, setCouponOpen] = useState(false);
  const [couponCode, setCouponCode] = useState("");
  const [coupon, setCoupon] = useState<{ code: string; discount: number; label: string } | null>(null);
  const [couponMsg, setCouponMsg] = useState<string | null>(null);
  const [couponBusy, setCouponBusy] = useState(false);
  const discount = coupon ? Math.min(coupon.discount, total - 0.01) : 0;
  const pickupOnly = lines.filter((l) => delivery?.modes[l.product.id] === "pickup").map((l) => l.product.name);
  const canDeliver = !!delivery && delivery.zones.length > 0;
  const [mode, setMode] = useState<"pickup" | "delivery">(pickups.length ? "pickup" : "delivery");
  const [zoneName, setZoneName] = useState("");
  const [street, setStreet] = useState(customer.street ?? "");
  const [number, setNumber] = useState(customer.number ?? "");
  const [complement, setComplement] = useState(customer.complement ?? "");
  const [reference, setReference] = useState(customer.reference ?? "");
  const [slot, setSlot] = useState(delivery?.slots.length === 1 ? delivery.slots[0] : "");
  const delivering = mode === "delivery" && canDeliver;
  const zone = delivery?.zones.find((z) => z.name === zoneName);
  const needsCar = lines.some((l) => delivery?.modes[l.product.id] === "car");
  const afterDiscount = Math.round((total - discount) * 100) / 100;
  const fee =
    delivering && zone
      ? delivery!.freeAbove && afterDiscount >= delivery!.freeAbove
        ? 0
        : Math.round((zone.fee + (needsCar ? delivery!.carExtra : 0)) * 100) / 100
      : 0;
  const pay = Math.round((afterDiscount + fee) * 100) / 100;
  const deliveryOption: PickupOption | undefined =
    delivering && zone ? { label: `Entrega – ${zone.name}`, date: "", hours: slot, weekdays: delivery!.weekdays } : undefined;
  const option = delivering ? deliveryOption : pickups.find((p) => p.label === pickup);
  const minDate = addDaysISO(minDays);
  const weekdayOf = (iso: string) => new Date(`${iso}T12:00:00`).getDay();
  const dayProblem =
    option && !option.date && day
      ? day < minDate
        ? `Retirada a partir de ${minDate.split("-").reverse().join("/")}.`
        : option.blocked_dates?.includes(day)
          ? "Nesse dia tem festival: a retirada é só lá. Escolha outro dia ou o festival."
          : option.weekdays?.length && !option.weekdays.includes(weekdayOf(day))
            ? `${delivering ? "A entrega" : "Nesse local a retirada"} é só: ${option.weekdays.map((d) => WEEKDAY_SHORT[d]).join(", ")}.`
            : ""
      : "";

  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, []);

  async function applyCoupon() {
    const code = couponCode.trim();
    if (!code || couponBusy) return;
    setCouponBusy(true);
    setCouponMsg(null);
    try {
      const r = await checkCoupon(slug, code, customer.phone ?? "", total);
      if (r.ok) setCoupon({ code: r.code, discount: r.discount, label: r.label });
      else setCoupon(null);
      setCouponMsg(r.message);
    } catch (err) {
      setCouponMsg(err instanceof ApiError ? err.message : "Sem conexão para conferir o cupom.");
    } finally {
      setCouponBusy(false);
    }
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setError(null);
    if ((customer.name ?? "").trim().length < 2) return setError("Escreva o seu nome.");
    if ((customer.phone ?? "").replace(/\D/g, "").length < 10) return setError("Confira o WhatsApp com DDD.");
    if (delivering) {
      if (pickupOnly.length) return setError(`${pickupOnly[0]} é só para retirar.`);
      if (!zone) return setError("Escolha o seu bairro.");
      if (street.trim().length < 3 || !number.trim()) return setError("Escreva a rua e o número.");
      if (delivery!.slots.length && !slot) return setError("Escolha o horário da entrega.");
    }
    if (!option) return setError(delivering ? "Escolha o seu bairro." : "Escolha onde você vai retirar.");
    if (!option.date && !day) return setError(delivering ? "Escolha o dia da entrega." : "Escolha o dia da retirada.");
    if (!option.date && dayProblem) return setError(dayProblem);
    setBusy(true);
    const notes = [
      ...lines.filter((l) => l.note.trim()).map((l) => `${l.product.name}: ${l.note.trim()}`),
      customer.extra?.trim(),
      customer.when?.trim() ? `Horário: ${customer.when.trim()}` : "",
    ]
      .filter(Boolean)
      .join(" · ")
      .slice(0, 500);
    try {
      const order = await createWebOrder(slug, {
        name: customer.name.trim(),
        phone: customer.phone ?? "",
        birth_date: customer.birth || null,
        lines: lines.map((l) => ({ product_id: l.product.id, qty: l.qty, choices: l.opts ?? {} })),
        payment,
        pickup: option.label,
        pickup_date: option.date || day,
        notes,
        coupon: coupon?.code ?? "",
        ...(delivering
          ? { fulfillment: "delivery" as const, zone: zone!.name, street, number, complement, reference, slot }
          : {}),
        return_url: `${window.location.origin}${webOrderHref(slug, "{token}").replace(encodeURIComponent("{token}"), "{token}")}`,
      });
      saveWebOrder(slug, order.token, order.code);
      if (delivering) onCustomer({ ...customer, street, number, complement, reference });
      onDone();
      // A página muda logo em seguida: apaga o carrinho guardado já, senão os
      // itens voltam ao abrir a loja de novo (e a cliente pagaria duas vezes).
      try {
        localStorage.setItem(`loja-cart-${slug}`, "[]");
      } catch {
        /* sem armazenamento */
      }
      window.location.href = payment === "cartao" && order.checkout_url ? order.checkout_url : webOrderHref(slug, order.token);
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : "Sem conexão. Tente de novo.";
      if (coupon && /cupom/i.test(msg)) setCoupon(null);
      setError(msg);
      setBusy(false);
    }
  }

  const field =
    "w-full rounded-2xl border border-[var(--line)] bg-[var(--bg)] px-4 py-3 text-sm outline-none focus:border-[var(--accent)]";

  return createPortal(
    <div
      className="fixed inset-0 z-[95] flex items-end justify-center bg-black/55 backdrop-blur-sm sm:items-center sm:p-6"
      onClick={onClose}
      onTouchStart={(e) => e.stopPropagation()}
      onTouchEnd={(e) => e.stopPropagation()}
    >
      <form
        onSubmit={submit}
        onClick={(e) => e.stopPropagation()}
        className="max-h-[92dvh] w-full max-w-md space-y-4 overflow-y-auto rounded-t-[28px] bg-[var(--surface)] p-6 text-[var(--ink)] shadow-2xl sm:rounded-[28px]"
      >
        <div className="flex items-center justify-between">
          <h3 className="font-[family-name:var(--font-display)] text-2xl font-semibold">
            {canDeliver ? (pickups.length ? "Finalizar pedido" : "Pagar e receber") : "Pagar e retirar"}
          </h3>
          <button type="button" onClick={onClose} className="text-sm text-[var(--muted)]">
            Voltar
          </button>
        </div>
        <ul className="space-y-1 text-sm">
          {lines.map((l) => (
            <li key={l.key ?? l.product.id} className="flex justify-between gap-3">
              <span>
                {l.qty}× {l.product.name}
                {l.choices && <span className="block text-xs text-[var(--muted)]">{l.choices}</span>}
              </span>
            </li>
          ))}
          {tierOff && (
            <li className="flex justify-between text-emerald-700">
              <span>🏷️ {tierOff.label}</span>
              <span>já descontado (−{formatBRL(tierOff.amount)})</span>
            </li>
          )}
          {coupon && (
            <>
              <li className="flex justify-between border-t border-[var(--line)] pt-2">
                <span>Subtotal</span>
                <span>{formatBRL(total)}</span>
              </li>
              <li className="flex justify-between text-emerald-700">
                <span>🏷️ Cupom {coupon.code} ({coupon.label})</span>
                <span>−{formatBRL(discount)}</span>
              </li>
            </>
          )}
          {delivering && zone && (
            <li className="flex justify-between">
              <span>🛵 Entrega ({zone.name}){needsCar ? " · de carro" : ""}</span>
              <span>{fee ? formatBRL(fee) : "grátis"}</span>
            </li>
          )}
          <li className="flex justify-between border-t border-[var(--line)] pt-2 font-semibold">
            <span>Total</span>
            <span>{formatBRL(pay)}</span>
          </li>
        </ul>

        <input
          value={customer.name}
          onChange={(e) => onCustomer({ ...customer, name: e.target.value })}
          placeholder="Seu nome *"
          autoComplete="name"
          maxLength={80}
          className={field}
        />
        <input
          value={customer.phone ?? ""}
          onChange={(e) => onCustomer({ ...customer, phone: maskPhone(e.target.value) })}
          placeholder="WhatsApp com DDD *"
          inputMode="tel"
          autoComplete="tel-national"
          className={field}
        />

        {canDeliver && pickups.length > 0 && (
          <div className="grid grid-cols-2 gap-2">
            {(
              [
                ["pickup", "🏪 Retirar"],
                ["delivery", "🛵 Receber em casa"],
              ] as const
            ).map(([m, label]) => (
              <button
                key={m}
                type="button"
                onClick={() => setMode(m)}
                className={`rounded-2xl border px-3 py-3 text-sm font-semibold transition ${mode === m ? "border-[var(--accent)] bg-[var(--accent-soft)]" : "border-[var(--line)]"}`}
              >
                {label}
              </button>
            ))}
          </div>
        )}

        {delivering ? (
          <div className="space-y-3">
            {pickupOnly.length > 0 && (
              <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-800">
                {pickupOnly.join(", ")} {pickupOnly.length > 1 ? "são" : "é"} só para retirar (não vai bem na entrega). Escolha
                “Retirar” ou tire do pedido.
              </p>
            )}
            <label className="block space-y-1.5">
              <span className="text-sm font-semibold">Seu bairro</span>
              <select value={zoneName} onChange={(e) => setZoneName(e.target.value)} className={field}>
                <option value="">Escolha o bairro…</option>
                {delivery!.zones.map((z) => (
                  <option key={z.name} value={z.name}>
                    {z.name} — {z.fee ? formatBRL(z.fee) : "entrega grátis"}
                  </option>
                ))}
              </select>
              <span className="block text-xs text-[var(--muted)]">
                Seu bairro não está na lista? Ainda não entregamos aí — escolha retirar ou fale com a gente no WhatsApp.
                {delivery!.freeAbove ? ` Entrega grátis acima de ${formatBRL(delivery!.freeAbove)}.` : ""}
              </span>
            </label>
            <div className="grid grid-cols-[1fr_6rem] gap-2">
              <input value={street} onChange={(e) => setStreet(e.target.value)} placeholder="Rua *" autoComplete="address-line1" maxLength={120} className={field} />
              <input value={number} onChange={(e) => setNumber(e.target.value)} placeholder="Nº *" inputMode="numeric" maxLength={20} className={field} />
            </div>
            <input value={complement} onChange={(e) => setComplement(e.target.value)} placeholder="Complemento (casa, apto, bloco)" maxLength={80} className={field} />
            <input value={reference} onChange={(e) => setReference(e.target.value)} placeholder="Ponto de referência" maxLength={120} className={field} />
          </div>
        ) : (
        <fieldset className="space-y-2">
          <legend className="mb-1.5 text-sm font-semibold">Onde você vai retirar?</legend>
          {pickups.map((p) => (
            <label
              key={p.label}
              className={`flex cursor-pointer items-start gap-3 rounded-2xl border px-4 py-3 text-sm transition ${pickup === p.label ? "border-[var(--accent)] bg-[var(--accent-soft)]" : "border-[var(--line)]"}`}
            >
              <input type="radio" name="pickup" checked={pickup === p.label} onChange={() => setPickup(p.label)} className="mt-0.5 accent-[var(--accent)]" />
              <span>
                📍 {p.label}
                {!p.date && (p.weekdays?.length || p.hours) && (
                  <span className="mt-0.5 block text-xs text-[var(--muted)]">
                    {p.weekdays?.length ? p.weekdays.map((d) => WEEKDAY_SHORT[d]).join(", ") : "Todos os dias"}
                    {p.hours ? ` · ${p.hours}` : ""}
                  </span>
                )}
              </span>
            </label>
          ))}
        </fieldset>
        )}
        {option && !option.date && (
          <label className="block space-y-1.5">
            <span className="text-sm font-semibold">{delivering ? "Dia da entrega" : "Dia da retirada"}</span>
            <input type="date" min={minDate} value={day} onChange={(e) => setDay(e.target.value)} className={field} />
            {dayProblem ? (
              <span className="block text-xs text-red-600">{dayProblem}</span>
            ) : delivering ? (
              <span className="block text-xs text-[var(--muted)]">
                Entregamos: {delivery!.weekdays.length ? delivery!.weekdays.map((d) => WEEKDAY_SHORT[d]).join(", ") : "todos os dias"}
              </span>
            ) : option.hours ? (
              <span className="block text-xs text-[var(--muted)]">Horário de retirada: {option.hours}</span>
            ) : null}
          </label>
        )}
        {delivering && delivery!.slots.length > 0 && (
          <fieldset className="space-y-2">
            <legend className="mb-1.5 text-sm font-semibold">Horário da entrega</legend>
            <div className="flex flex-wrap gap-2">
              {delivery!.slots.map((x) => (
                <button
                  key={x}
                  type="button"
                  onClick={() => setSlot(x)}
                  className={`rounded-full border px-4 py-2 text-sm transition ${slot === x ? "border-[var(--accent)] bg-[var(--accent-soft)] font-semibold" : "border-[var(--line)]"}`}
                >
                  🕑 {x}
                </button>
              ))}
            </div>
          </fieldset>
        )}

        {coupons &&
          (couponOpen || coupon ? (
            <div className="space-y-1.5">
              <div className="flex gap-2">
                <input
                  value={couponCode}
                  onChange={(e) => {
                    setCouponCode(e.target.value.toUpperCase());
                    if (coupon) setCoupon(null);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      applyCoupon();
                    }
                  }}
                  placeholder="Código do cupom"
                  autoCapitalize="characters"
                  maxLength={20}
                  className={`${field} uppercase`}
                />
                <button
                  type="button"
                  onClick={applyCoupon}
                  disabled={couponBusy || !couponCode.trim()}
                  className="shrink-0 rounded-2xl border border-[var(--accent)] px-4 text-sm font-semibold text-[var(--accent-text)] disabled:opacity-50"
                >
                  {couponBusy ? "…" : "Aplicar"}
                </button>
              </div>
              {couponMsg && (
                <p className={`text-xs ${coupon ? "text-emerald-700" : "text-red-600"}`}>{coupon ? `✓ ${couponMsg}` : couponMsg}</p>
              )}
            </div>
          ) : (
            <button type="button" onClick={() => setCouponOpen(true)} className="text-sm font-medium text-[var(--accent-text)] underline">
              🏷️ Tem cupom de desconto?
            </button>
          ))}

        <fieldset className="space-y-2">
          <legend className="mb-1.5 text-sm font-semibold">Como quer pagar?</legend>
          <div className="grid gap-2 sm:grid-cols-3">
            {methods.map((m) => (
              <label
                key={m}
                className={`flex cursor-pointer items-center justify-center gap-2 rounded-2xl border px-3 py-3 text-center text-sm font-medium transition ${payment === m ? "border-[var(--accent)] bg-[var(--accent-soft)]" : "border-[var(--line)]"}`}
              >
                <input type="radio" name="payment" checked={payment === m} onChange={() => setPayment(m)} className="sr-only" />
                {m === "pix" ? "💠" : m === "cartao" ? "💳" : delivering ? "🛵" : "🏪"}{" "}
                {m === "local" && delivering ? "Pagar na entrega" : CHECKOUT_LABELS[m]}
              </label>
            ))}
          </div>
        </fieldset>

        <label className="flex items-start gap-2 text-xs leading-relaxed text-[var(--muted)]">
          <input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} className="mt-0.5" />
          {payment === "local"
            ? delivering
              ? "Você paga ao receber (Pix ou dinheiro com o entregador). A loja confirma o pedido pelo WhatsApp."
              : "Você paga na hora de retirar. A loja confirma o pedido pelo WhatsApp."
            : "Você paga agora pelo Mercado Pago e retira no local e dia escolhidos, mostrando o código do pedido."}
        </label>
        {error && <p className="rounded-xl bg-red-50 p-3 text-sm text-red-700">{error}</p>}
        <button
          disabled={busy || !agree}
          className="w-full rounded-full bg-[var(--accent)] py-3.5 text-base font-semibold text-[var(--accent-ink)] disabled:opacity-50"
        >
          {busy
            ? "Enviando…"
            : payment === "local"
              ? `Fazer pedido · pagar ${formatBRL(pay)} na ${delivering ? "entrega" : "retirada"}`
              : payment === "cartao"
                ? `Pagar ${formatBRL(pay)} com cartão`
                : `Gerar Pix de ${formatBRL(pay)}`}
        </button>
      </form>
    </div>,
    document.querySelector(".store-fx") ?? document.body
  );
}

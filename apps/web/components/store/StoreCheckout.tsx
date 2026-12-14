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
import { WEEKDAY_SHORT, formatBRL, type OrderLine, type PickupOption } from "@/lib/store";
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
  const pay = Math.round((total - discount) * 100) / 100;
  const option = pickups.find((p) => p.label === pickup);
  const minDate = addDaysISO(minDays);
  const weekdayOf = (iso: string) => new Date(`${iso}T12:00:00`).getDay();
  const dayProblem =
    option && !option.date && day
      ? day < minDate
        ? `Retirada a partir de ${minDate.split("-").reverse().join("/")}.`
        : option.blocked_dates?.includes(day)
          ? "Nesse dia tem festival: a retirada é só lá. Escolha outro dia ou o festival."
          : option.weekdays?.length && !option.weekdays.includes(weekdayOf(day))
            ? `Nesse local a retirada é só: ${option.weekdays.map((d) => WEEKDAY_SHORT[d]).join(", ")}.`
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
    if (!option) return setError("Escolha onde você vai retirar.");
    if (!option.date && !day) return setError("Escolha o dia da retirada.");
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
        return_url: `${window.location.origin}${webOrderHref(slug, "{token}").replace(encodeURIComponent("{token}"), "{token}")}`,
      });
      saveWebOrder(slug, order.token, order.code);
      onDone();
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
          <h3 className="font-[family-name:var(--font-display)] text-2xl font-semibold">Pagar e retirar</h3>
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
        {option && !option.date && (
          <label className="block space-y-1.5">
            <span className="text-sm font-semibold">Dia da retirada</span>
            <input type="date" min={minDate} value={day} onChange={(e) => setDay(e.target.value)} className={field} />
            {dayProblem ? (
              <span className="block text-xs text-red-600">{dayProblem}</span>
            ) : option.hours ? (
              <span className="block text-xs text-[var(--muted)]">Horário de retirada: {option.hours}</span>
            ) : null}
          </label>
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
                {m === "pix" ? "💠" : m === "cartao" ? "💳" : "🏪"} {CHECKOUT_LABELS[m]}
              </label>
            ))}
          </div>
        </fieldset>

        <label className="flex items-start gap-2 text-xs leading-relaxed text-[var(--muted)]">
          <input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} className="mt-0.5" />
          {payment === "local"
            ? "Você paga na hora de retirar. A loja confirma o pedido pelo WhatsApp."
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
              ? `Fazer pedido · pagar ${formatBRL(pay)} na retirada`
              : payment === "cartao"
                ? `Pagar ${formatBRL(pay)} com cartão`
                : `Gerar Pix de ${formatBRL(pay)}`}
        </button>
      </form>
    </div>,
    document.querySelector(".store-fx") ?? document.body
  );
}

"use client";

import { useEffect, useState } from "react";
import type { OrderLine } from "@/lib/store";
import type { DiscountRules, PickupOption } from "@/lib/store";
import {
  buildOrderMessage,
  computeTotals,
  formatBRL,
  formatPercent,
  fullPriceLabel,
  hasDiscount,
  priceLabel,
  whatsappLink,
} from "@/lib/store";
import { formatCurrency } from "@/lib/format";
import { focusStyle } from "@/lib/focus";
import { useOverlayHistory } from "@/lib/use-overlay-history";
import { IconClose, IconMinus, IconPlus, IconTrash, IconWhatsapp } from "./ui";
import { IMG_WIDTH, imgSrc } from "@/lib/img";
import { maskPhone } from "@/lib/signup";
import { InstallmentsLine, ProductionEta, TrustBadges } from "./extras";
import { StoreCheckout, type DeliveryInfo } from "./StoreCheckout";
import type { CheckoutMethod } from "@/lib/checkout";

// when: para quando é a encomenda (data e horário, texto livre).
// phone/birth: entram no cadastro do cliente (Clientes no gestor) ao enviar.
export type CustomerInfo = {
  name: string;
  extra: string;
  when?: string;
  phone?: string;
  birth?: string;
  // Endereço de entrega (fica salvo neste aparelho para a próxima vez).
  street?: string;
  number?: string;
  complement?: string;
  reference?: string;
};

export function CartDrawer({
  open,
  lines,
  storeName,
  whatsapp,
  customer,
  onCustomer,
  onClose,
  onQty,
  onNote,
  onRemove,
  onClear,
  onBrowse,
  onSent,
  badges,
  productionDays,
  rules,
  checkout,
}: {
  // Compra com retirada pelo site (Pix, cartão ou pagar na retirada).
  checkout?: {
    slug: string;
    methods: CheckoutMethod[];
    pickups: PickupOption[];
    minDays: number;
    coupons?: boolean;
    delivery?: DeliveryInfo | null;
  };
  open: boolean;
  lines: OrderLine[];
  storeName: string;
  whatsapp: string;
  customer: CustomerInfo;
  onCustomer: (next: CustomerInfo) => void;
  onClose: () => void;
  onQty: (id: string, qty: number) => void;
  onNote: (id: string, note: string) => void;
  onRemove: (id: string) => void;
  onClear: () => void;
  onBrowse: () => void;
  onSent: () => void;
  badges?: string[];
  productionDays?: string;
  rules?: DiscountRules;
}) {
  useOverlayHistory(open, onClose);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = previous;
    };
  }, [open, onClose]);

  const [paying, setPaying] = useState(false);
  if (!open) return null;

  const totals = computeTotals(lines, rules);
  const total = totals.total;
  // Sem acumular, quando a faixa do pedido vale ela substitui os descontos dos produtos.
  const tierReplacesItems = !!totals.tier && !rules?.stack;
  const anyOnRequest = lines.some((l) => l.product.price_on_request);
  const canDeliver = Boolean(checkout?.delivery?.zones.length);
  const canPay = Boolean(
    checkout && checkout.methods.length && (checkout.pickups.length || canDeliver) && lines.length && !anyOnRequest
  );
  // Mesmo cálculo do servidor: preço com o desconto do produto.
  // Mesma conta do servidor: descontos dos produtos e a faixa do pedido.
  const payTotal = totals.total;
  const tierOff = totals.tier ? Math.round((totals.items - totals.total) * 100) / 100 : 0;
  const units = lines.reduce((sum, l) => sum + l.qty, 0);
  const href = whatsappLink(whatsapp, buildOrderMessage(storeName, lines, customer, rules));

  return (
    <div className="fixed inset-0 z-[80] animate-fade-in bg-black/55 backdrop-blur-sm" onClick={onClose}>
      <aside
        role="dialog"
        aria-modal="true"
        aria-label="Seu pedido"
        onClick={(e) => e.stopPropagation()}
        className="absolute inset-y-0 right-0 flex w-full max-w-md animate-drawer-in flex-col bg-[var(--surface)] text-[var(--ink)] shadow-2xl"
      >
        <header className="flex items-center justify-between border-b border-[var(--line)] px-6 py-5">
          <div>
            <h2 className="font-[family-name:var(--font-display)] text-2xl font-semibold">Seu pedido</h2>
            <p className="text-xs text-[var(--muted)]">
              {units} {units === 1 ? "item" : "itens"}
            </p>
          </div>
          <button
            onClick={onClose}
            aria-label="Fechar"
            className="flex h-10 w-10 items-center justify-center rounded-full transition hover:bg-[var(--accent-soft)]"
          >
            <IconClose className="h-5 w-5" />
          </button>
        </header>

        {lines.length === 0 ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-4 px-8 text-center">
            <div className="flex h-16 w-16 items-center justify-center rounded-full bg-[var(--accent-soft)] text-2xl">
              🛍️
            </div>
            <p className="font-medium">Seu pedido está vazio</p>
            <p className="text-sm text-[var(--muted)]">
              Escolha produtos no cardápio para montar seu pedido e enviar pelo WhatsApp.
            </p>
            <button
              onClick={() => {
                onClose();
                onBrowse();
              }}
              className="fx-btn rounded-full bg-[var(--accent)] px-6 py-3 text-sm font-semibold text-[var(--accent-ink)] transition hover:-translate-y-0.5"
            >
              Ver cardápio
            </button>
          </div>
        ) : (
          <>
            <div className="flex-1 space-y-4 overflow-y-auto px-6 py-5">
              {lines.map(({ product, qty, note, key, choices }, i) => (
                <div
                  key={key ?? product.id}
                  style={{ animationDelay: `${i * 40}ms` }}
                  className="animate-fade-up rounded-2xl border border-[var(--line)] bg-[var(--bg)] p-3"
                >
                  <div className="flex gap-3">
                    <div className="h-20 w-20 shrink-0 overflow-hidden rounded-xl bg-[var(--accent-soft)]">
                      {product.photo_urls[0] ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={imgSrc(product.photo_urls[0], IMG_WIDTH.thumb)}
                          alt=""
                          className="h-full w-full object-contain"
                          style={focusStyle(product.photo_focus, product.photo_urls[0])}
                        />
                      ) : (
                        <div className="flex h-full w-full items-center justify-center text-2xl text-[var(--accent-text)] opacity-40">
                          {product.name.slice(0, 1)}
                        </div>
                      )}
                    </div>
                    <div className="flex min-w-0 flex-1 flex-col justify-between">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="break-words text-sm font-semibold leading-snug">{product.name}</p>
                          {choices && <p className="mt-0.5 break-words text-xs leading-snug text-[var(--muted)]">{choices}</p>}
                          {product.size && (
                            <p className="break-words text-xs text-[var(--muted)]">{product.size}</p>
                          )}
                        </div>
                        <button
                          onClick={() => onRemove(key ?? product.id)}
                          aria-label="Remover"
                          className="shrink-0 rounded-lg p-1.5 text-[var(--muted)] transition hover:bg-red-500/10 hover:text-red-500"
                        >
                          <IconTrash className="h-4 w-4" />
                        </button>
                      </div>
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-1 rounded-full border border-[var(--line)] bg-[var(--surface)] p-0.5">
                          <button
                            onClick={() => onQty(key ?? product.id, qty - 1)}
                            aria-label="Diminuir"
                            className="flex h-7 w-7 items-center justify-center rounded-full transition hover:bg-[var(--accent-soft)]"
                          >
                            <IconMinus className="h-3.5 w-3.5" />
                          </button>
                          <span className="w-6 text-center text-sm font-semibold">{qty}</span>
                          <button
                            onClick={() => onQty(key ?? product.id, qty + 1)}
                            aria-label="Aumentar"
                            className="flex h-7 w-7 items-center justify-center rounded-full bg-[var(--accent)] text-[var(--accent-ink)]"
                          >
                            <IconPlus className="h-3.5 w-3.5" />
                          </button>
                        </div>
                        <p className="text-right text-sm font-semibold">
                          {tierReplacesItems && !product.price_on_request && !product.promo_excluded ? (
                            formatBRL(product.price * qty)
                          ) : (
                            <>
                              {priceLabel(product, qty)}
                              {hasDiscount(product) && (
                                <s className="block text-[11px] font-normal text-[var(--muted)]">
                                  {fullPriceLabel(product, qty)}
                                </s>
                              )}
                            </>
                          )}
                        </p>
                      </div>
                    </div>
                  </div>
                  <input
                    value={note}
                    onChange={(e) => onNote(key ?? product.id, e.target.value)}
                    maxLength={300}
                    placeholder="Observação deste item (sabor, recheio, nome no topo…)"
                    className="mt-3 w-full rounded-xl border border-[var(--line)] bg-[var(--surface)] px-3 py-2 text-xs text-[var(--ink)] outline-none transition placeholder:text-[var(--muted)] focus:border-[var(--accent)]"
                  />
                </div>
              ))}

              <div className="space-y-3 pt-2">
                <input
                  value={customer.name}
                  onChange={(e) => onCustomer({ ...customer, name: e.target.value })}
                  placeholder="Seu nome"
                  className="w-full rounded-2xl border border-[var(--line)] bg-[var(--bg)] px-4 py-3 text-sm outline-none transition placeholder:text-[var(--muted)] focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent-ring)]"
                />
                <input
                  value={customer.phone ?? ""}
                  onChange={(e) => onCustomer({ ...customer, phone: maskPhone(e.target.value) })}
                  inputMode="tel"
                  autoComplete="tel-national"
                  placeholder="Seu WhatsApp com DDD"
                  className="w-full rounded-2xl border border-[var(--line)] bg-[var(--bg)] px-4 py-3 text-sm outline-none transition placeholder:text-[var(--muted)] focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent-ring)]"
                />
                <label className="flex items-center gap-3 rounded-2xl border border-[var(--line)] bg-[var(--bg)] px-4 py-2 text-sm text-[var(--muted)]">
                  <span className="shrink-0">🎂 Aniversário</span>
                  <input
                    type="date"
                    value={customer.birth ?? ""}
                    max={new Date().toISOString().slice(0, 10)}
                    onChange={(e) => onCustomer({ ...customer, birth: e.target.value })}
                    className="min-w-0 flex-1 bg-transparent py-1 text-[var(--ink)] outline-none"
                  />
                  <span className="shrink-0 text-[11px]">opcional</span>
                </label>
                <p className="-mt-1 px-1 text-[11px] text-[var(--muted)]">
                  Com nome e WhatsApp você já fica cadastrado(a) para receber novidades e promoções.
                </p>
                <input
                  value={customer.when ?? ""}
                  onChange={(e) => onCustomer({ ...customer, when: e.target.value })}
                  maxLength={80}
                  placeholder="Para quando? (ex.: sábado 22/11, às 15h)"
                  className="w-full rounded-2xl border border-[var(--line)] bg-[var(--bg)] px-4 py-3 text-sm outline-none transition placeholder:text-[var(--muted)] focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent-ring)]"
                />
                <textarea
                  value={customer.extra}
                  onChange={(e) => onCustomer({ ...customer, extra: e.target.value })}
                  rows={3}
                  maxLength={600}
                  placeholder="Informações adicionais: sabor, tema da festa, retirada ou entrega (endereço), forma de pagamento…"
                  className="w-full resize-none rounded-2xl border border-[var(--line)] bg-[var(--bg)] px-4 py-3 text-sm outline-none transition placeholder:text-[var(--muted)] focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent-ring)]"
                />
              </div>
            </div>

            <footer className="space-y-3 border-t border-[var(--line)] bg-[var(--surface)] px-6 py-5">
              {totals.next && (
                <div className="space-y-1.5 rounded-2xl bg-[var(--accent-soft)] px-4 py-3">
                  <p className="text-xs font-medium">
                    Faltam <strong>{formatBRL(totals.next.missing)}</strong> para ganhar{" "}
                    <strong>{formatPercent(totals.next.tier.percent)} OFF</strong> no pedido
                  </p>
                  <div className="h-1.5 overflow-hidden rounded-full bg-[var(--line)]">
                    <div
                      className="h-full rounded-full bg-[var(--accent)] transition-[width] duration-500"
                      style={{
                        width: `${Math.min(100, ((totals.next.tier.min_total - totals.next.missing) / totals.next.tier.min_total) * 100)}%`,
                      }}
                    />
                  </div>
                </div>
              )}
              {totals.savings > 0 && (
                <dl className="space-y-1 text-sm">
                  <div className="flex justify-between text-[var(--muted)]">
                    <dt>Subtotal</dt>
                    <dd>{formatBRL(totals.full)}</dd>
                  </div>
                  {totals.itemSavings > 0 && (
                    <div className="flex justify-between text-[#c2372f]">
                      <dt>Descontos dos produtos</dt>
                      <dd>-{formatBRL(totals.itemSavings)}</dd>
                    </div>
                  )}
                  {totals.tier && (
                    <div className="flex justify-between gap-3 text-[#c2372f]">
                      <dt>
                        {formatPercent(totals.tier.percent)} OFF (a partir de {formatBRL(totals.tier.min_total)})
                      </dt>
                      <dd>-{formatBRL(totals.tierSavings)}</dd>
                    </div>
                  )}
                </dl>
              )}
              <div className="flex items-baseline justify-between">
                <span className="text-sm text-[var(--muted)]">Total estimado</span>
                <span className="font-[family-name:var(--font-display)] text-3xl font-semibold">
                  {anyOnRequest && total === 0 ? "A consultar" : formatCurrency(total)}
                </span>
              </div>
              {anyOnRequest && total > 0 && (
                <p className="-mt-2 text-right text-xs text-[var(--muted)]">+ itens com preço a consultar</p>
              )}
              {total > 0 && <InstallmentsLine amount={total} className="-mt-2 text-right" />}
              <ProductionEta text={productionDays} variant="inline" className="text-xs" />
              {canPay && (
                <button
                  onClick={() => setPaying(true)}
                  className="fx-btn flex h-13 w-full items-center justify-center gap-2 rounded-full bg-[var(--accent)] px-6 py-3.5 text-sm font-semibold text-[var(--accent-ink)] shadow-lg transition hover:-translate-y-0.5 hover:brightness-105"
                >
                  {canDeliver ? (checkout!.pickups.length ? "🛍️ Pagar · retirar ou receber" : "🛵 Pagar e receber em casa") : "🛍️ Pagar e retirar"}
                  <span className="text-xs font-normal opacity-85">
                    ({checkout!.methods.map((m) => (m === "pix" ? "Pix" : m === "cartao" ? "cartão" : canDeliver ? "na entrega" : "na retirada")).join(", ")})
                  </span>
                </button>
              )}
              <a
                href={href}
                target="_blank"
                rel="noopener noreferrer"
                onClick={onSent}
                className="fx-btn fx-glow-wa flex h-13 items-center justify-center gap-2 rounded-full bg-[#25d366] px-6 py-3.5 text-sm font-semibold text-white shadow-lg shadow-[#25d366]/30 transition hover:-translate-y-0.5 hover:brightness-105 active:translate-y-0"
              >
                <IconWhatsapp className="h-5 w-5" />
                Enviar pedido pelo WhatsApp
              </a>
              <button
                onClick={onClear}
                className="w-full text-center text-xs text-[var(--muted)] transition hover:text-red-500"
              >
                Limpar pedido
              </button>
              <p className="text-center text-[11px] text-[var(--muted)]">
                {canPay
                  ? canDeliver
                    ? "Pague pelo site e retire ou receba em casa, ou combine tudo pelo WhatsApp."
                    : "Pague pelo site e retire no local escolhido, ou combine tudo pelo WhatsApp."
                  : "O valor final e o prazo são confirmados com você no WhatsApp."}
              </p>
              {paying && checkout && (
                <StoreCheckout
                  slug={checkout.slug}
                  lines={lines}
                  total={payTotal}
                  customer={customer}
                  onCustomer={onCustomer}
                  methods={checkout.methods}
                  pickups={checkout.pickups}
                  coupons={!!checkout.coupons}
                  delivery={checkout.delivery ?? null}
                  tierOff={tierOff > 0 ? { amount: tierOff, label: `${totals.tier!.percent}% OFF no pedido` } : null}
                  minDays={Math.max(checkout.minDays, ...lines.map((l) => l.product.lead_days ?? 0))}
                  onClose={() => setPaying(false)}
                  onDone={onClear}
                />
              )}
              <TrustBadges badges={badges} variant="compact" className="justify-center text-[var(--muted)]" />
            </footer>
          </>
        )}
      </aside>
    </div>
  );
}
